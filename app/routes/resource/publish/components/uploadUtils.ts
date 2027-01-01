import { invoke } from "@tauri-apps/api/core";
import imageCompression from "browser-image-compression";
import {
    extensionForFormat,
    formatToMime,
    imageExtension,
    inspectImageFile,
    normalizeImageExtension,
    type ImageMeta,
} from "~/logic/publish/image-meta";
import {
    GIF_SNIFF_BYTES,
    SVG_SNIFF_BYTES,
    isGifContent,
    isRejectedUploadImageName,
    isSvgContent,
} from "~/logic/publish/pre-publish-checks";
import { isTauriRuntime } from "~/logic/update/update-checker";
import type { UploadItem } from "./shared";

/**
 * 剔除禁用格式（SVG、GIF）的图片文件，返回保留与被拒两组。
 *
 * 判定同时看文件名与文件内容：只看后缀挡不住把 `logo.svg` / `anim.gif` 改名成
 * `logo.png`，那种文件 `<img>` 能正常解码出尺寸，会一路通过宽高比校验，
 * 最终以 png 之名把禁用格式存进仓库。内容嗅探只读文件头 256 字节，
 * 不受文件大小影响。
 */
export async function partitionAllowedImages(
    files: File[],
): Promise<{ allowed: File[]; rejected: File[] }> {
    const allowed: File[] = [];
    const rejected: File[] = [];
    for (const file of files) {
        if (isRejectedUploadImageName(file.name)) {
            rejected.push(file);
            continue;
        }
        try {
            const head = new Uint8Array(
                await file.slice(0, Math.max(SVG_SNIFF_BYTES, GIF_SNIFF_BYTES)).arrayBuffer(),
            );
            if (isSvgContent(head) || isGifContent(head)) rejected.push(file);
            else allowed.push(file);
        } catch {
            // 读不到头部字节时不武断拒绝：这类文件在后续尺寸读取阶段
            // 仍会被 getImageDimensions 拦下。
            allowed.push(file);
        }
    }
    return { allowed, rejected };
}

export function getImageDimensions(file: Blob): Promise<{ width: number; height: number }> {
    return new Promise((resolve, reject) => {
        const img = new Image();
        const url = URL.createObjectURL(file);
        img.onload = () => {
            URL.revokeObjectURL(url);
            resolve({ width: img.naturalWidth, height: img.naturalHeight });
        };
        img.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error("无法读取图片尺寸"));
        };
        img.src = url;
    });
}

/**
 * 让文件后缀/MIME 与实际内容一致。
 *
 * WebKit 的 canvas 不能编码 WebP，`canvas.toDataURL("image/webp")` 会静默回退
 * PNG；如果继续沿用原文件名，就会产出“PNG 内容 + .webp 后缀”。这里按 magic
 * 识别真实格式并重命名，保证 manifest 路径和审核看到的扩展名可信。
 */
export async function normalizeImageFile(file: File, meta?: ImageMeta): Promise<File> {
    const inspected = meta ?? (await inspectImageFile(file));
    const extension = extensionForFormat(inspected.format);
    if (!extension) return file;

    const actualType = formatToMime(inspected.format) ?? file.type;
    const currentExtension = normalizeImageExtension(imageExtension(file.name));
    if (currentExtension === extension && actualType === file.type) return file;

    const dot = file.name.lastIndexOf(".");
    const base = dot > 0 ? file.name.slice(0, dot) : file.name;
    return new File([file], `${base || "image"}.${extension}`, {
        type: actualType,
    });
}

export interface CompressImageOptions {
    useWorker?: boolean;
    allowDownscale?: boolean;
}

/**
 * Compress a static image toward `targetBytes`.
 *
 * Animated images must be skipped by callers; this keeps a defensive guard so
 * animations are never silently flattened to a single frame.
 */
export async function compressImageFile(
    file: File,
    targetBytes: number,
    optionsOrUseWorker: boolean | CompressImageOptions = true,
): Promise<File> {
    const useWorker =
        typeof optionsOrUseWorker === "boolean"
            ? optionsOrUseWorker
            : (optionsOrUseWorker.useWorker ?? true);
    const allowDownscale =
        typeof optionsOrUseWorker === "boolean"
            ? false
            : (optionsOrUseWorker.allowDownscale ?? false);

    const meta = await inspectImageFile(file);
    const normalized = await normalizeImageFile(file, meta);
    if (meta.animated) return normalized;
    if (normalized.size <= targetBytes) return normalized;

    const { width, height } = await getImageDimensions(normalized);
    return runImageCompression(
        normalized,
        {
            targetBytes,
            maxWidthOrHeight: Math.max(width, height),
            alwaysKeepResolution: !allowDownscale,
            allowDownscale,
            forcedResize: false,
        },
        useWorker,
    );
}

/**
 * Resize an icon proportionally when its longest side exceeds `maxDimension`,
 * then compress toward `targetBytes`.
 */
export async function compressIconImage(
    file: File,
    targetBytes: number,
    maxDimension: number,
    useWorker = true,
): Promise<File> {
    const meta = await inspectImageFile(file);
    const normalized = await normalizeImageFile(file, meta);
    if (meta.animated) return normalized;

    const { width, height } = await getImageDimensions(normalized);
    const longestSide = Math.max(width, height);
    if (longestSide <= maxDimension) {
        return compressImageFile(normalized, targetBytes, useWorker);
    }
    return runImageCompression(
        normalized,
        {
            targetBytes,
            maxWidthOrHeight: maxDimension,
            maxDimension,
            alwaysKeepResolution: true,
            allowDownscale: false,
            forcedResize: true,
        },
        useWorker,
    );
}

interface ImageCompressionOptions {
    targetBytes: number;
    maxWidthOrHeight: number;
    maxDimension?: number;
    alwaysKeepResolution: boolean;
    allowDownscale: boolean;
    forcedResize: boolean;
}

interface RustCompressImageResponse {
    dataBase64: string;
    mimeType: string;
    width: number;
    height: number;
}

function bytesToBase64(bytes: Uint8Array): string {
    const chunkSize = 0x8000;
    let binary = "";
    for (let i = 0; i < bytes.length; i += chunkSize) {
        const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
        binary += String.fromCharCode(...chunk);
    }
    return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
    const binary = atob(base64);
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
}

function replaceFileExtension(name: string, ext: string): string {
    const dot = name.lastIndexOf(".");
    const base = dot > 0 ? name.slice(0, dot) : name;
    return `${base || "image"}.${ext}`;
}

async function compressWithRustWebp(
    file: File,
    options: ImageCompressionOptions,
): Promise<File> {
    const inputBytes = new Uint8Array(await file.arrayBuffer());
    const result = await invoke<RustCompressImageResponse>("compress_image_to_webp", {
        request: {
            dataBase64: bytesToBase64(inputBytes),
            targetBytes: options.targetBytes,
            maxDimension: options.maxDimension ?? null,
            allowDownscale: options.allowDownscale,
        },
    });
    const outputBytes = base64ToBytes(result.dataBase64);
    if (!options.forcedResize && outputBytes.byteLength >= file.size) {
        return file;
    }
    const compressedFile = new File([outputBytes], replaceFileExtension(file.name, "webp"), {
        type: result.mimeType || "image/webp",
    });
    return normalizeImageFile(compressedFile);
}

async function runImageCompression(
    file: File,
    options: ImageCompressionOptions,
    useWorker: boolean,
): Promise<File> {
    if (isTauriRuntime()) {
        try {
            return await compressWithRustWebp(file, options);
        } catch (error) {
            console.warn(
                "rust webp compression failed, falling back to browser canvas",
                error,
            );
        }
    }
    return runBrowserImageCompression(file, options, useWorker);
}

async function runBrowserImageCompression(
    file: File,
    options: ImageCompressionOptions,
    useWorker: boolean,
): Promise<File> {
    try {
        const compressed = await imageCompression(file, {
            maxSizeMB: Math.max(0.01, options.targetBytes / (1024 * 1024)),
            maxWidthOrHeight: options.maxWidthOrHeight,
            alwaysKeepResolution: options.alwaysKeepResolution,
            initialQuality: 0.95,
            preserveExif: false,
            fileType: file.type || "image/jpeg",
            useWebWorker: useWorker,
        });
        if (!options.forcedResize && compressed.size >= file.size) {
            return file;
        }
        const compressedFile = new File([compressed], file.name, {
            type: compressed.type,
        });
        // WebKit falls back to PNG when asked for WebP; normalize by magic bytes.
        return normalizeImageFile(compressedFile);

    } catch (error) {
        if (useWorker) {
            console.warn(
                "image compression worker failed, falling back to main thread",
                error,
            );
            return runBrowserImageCompression(file, options, false);
        }
        throw error;
    }
}

const URL_UNSAFE_FILENAME_PATTERN = /[#?%]/g;

export function containsUrlUnsafeFilename(name: string): boolean {
    return /[#?%]/.test(name);
}

export function sanitizeFileName(name: string): string {
    return name.replace(URL_UNSAFE_FILENAME_PATTERN, "-");
}

function ensureSafeFileName(file: File): File {
    if (!containsUrlUnsafeFilename(file.name)) return file;
    return new File([file], sanitizeFileName(file.name), { type: file.type });
}

export const createUploadItem = (rawFile: File): UploadItem => {
    const file = ensureSafeFileName(rawFile);
    return {
        id: crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36),
        name: file.name,
        url: URL.createObjectURL(file),
        file,
        source: "upload",
    };
};

export const createImageUploadItem = async (file: File): Promise<UploadItem> => ({
    ...createUploadItem(file),
    ...(await getImageDimensions(file)),
});

export const createExistingUploadItem = (
    name: string,
    url: string,
    pathOverride?: string,
): UploadItem => ({
    id: crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36),
    name,
    url,
    file: new File([new Uint8Array()], name),
    pathOverride,
    skipUpload: true,
    source: "existing",
});

export const revokeUrl = (item: UploadItem | null | undefined) => {
    if (item?.url?.startsWith("blob:")) {
        URL.revokeObjectURL(item.url);
    }
};
