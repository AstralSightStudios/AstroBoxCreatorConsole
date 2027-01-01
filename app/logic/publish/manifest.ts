import { PUBLISH_CONFIG } from "~/config/publish";
import type { ManifestCanopusMeta } from "./canopus-package";
import type { ResourceType } from "./resource-type";
import { canOmitDownloadPackage } from "./plugin-install";
import { mapResourceTranslation, type LocalizedMedia, type ResourceI18n } from "./resource-i18n";
import { extensionForFormat } from "./image-meta";

export type { ManifestCanopusMeta };

export interface BasicAuthor {
    name: string;
    bindABAccount: boolean;
}

export interface BasicLink {
    icon: string;
    title: string;
    url: string;
}

export interface UploadAssetInput {
    id?: string;
    name: string;
    file: File;
    pathOverride?: string;
    skipUpload?: boolean;
}

export interface DownloadUploadInput {
    platformId: string;
    version: string;
    file: UploadAssetInput | null;
    /** 草稿恢复后可能只保留仓库路径，不再持有占位 File。 */
    existingFileName?: string;
    pathOverride?: string;
    skipUpload?: boolean;
    encryptOnUpload?: boolean;
    cryptoVersion?: 1 | 2;
    existingV2Hash?: string;
    versionCode?: number;
    updatelogs?: ManifestUpdateLogEntry[];
    /** 导入包体时算好的内容哈希，用于判定多台设备是否共用同一个包体。 */
    packageHash?: string;
    /** 原生 Canopus 包体需要手环提供什么；其他资源类型不写。 */
    canopus?: ManifestCanopusMeta;
}

export interface ManifestUpdateLogEntry {
    version: string;
    content: string;
}

export interface ManifestDownloadInfo {
    version: string;
    file_name: string;
    versionCode?: number;
    updatelogs?: ManifestUpdateLogEntry[];
    canopus?: ManifestCanopusMeta;
}

export interface ManifestBundledResource {
    type: string;
    /** resource 类型：目录资源 ID；plugin 类型：插件仓库 index.json 中的 manifest.name */
    id?: string;
    /** 兼容旧 manifest：历史版本曾把插件名写进 name，现统一读取 id */
    name?: string;
}

export type BundledResourceMode = "required" | "recommend";

export type BundledResourceType = "resource" | "plugin";

export interface BundledResourceEntry
    extends Omit<ManifestBundledResource, "type"> {
    mode: BundledResourceMode;
    type: BundledResourceType;
}

export interface ManifestExtObject extends Record<string, unknown> {
    i18n?: ResourceI18n;
    enableAstroBoxCreatorFeatures?: boolean;
    trialDownloads?: Record<string, ManifestDownloadInfo>;
    bundledResources?: {
        required?: ManifestBundledResource[];
        recommended?: ManifestBundledResource[];
    };
    wallpaperGenerator?: {
        configUrl: string;
    };
    /** 模块（canopus）资源要求的最低 Canopus 管理器版本："x.y.z" 或表盘 versionCode，见 canopus-manager.ts。 */
    canopusManager?: { minVersion?: string | number };
    /** 同系列多样式/模式作品配置（跨表盘、快应用、模块等任意类型绑定）。 */
    series?: ManifestSeriesConfig;
}

export interface ManifestSeriesItem {
    resourceId: string;
    label?: string;
    subtitle?: string;
    /** 可选 1:1 型号展示图（相对路径，位于当前资源仓库 media/series/ 下）。 */
    image?: string;
}

export interface ManifestSeriesConfig {
    title?: string;
    description?: string;
    bundleTitle?: string;
    bundleDescription?: string;
    items: ManifestSeriesItem[];
}

export interface SeriesItemUploadInput {
    id?: string;
    resourceId: string;
    label?: string;
    subtitle?: string;
    image?: UploadAssetInput | null;
}

export interface SeriesBuildInput {
    enabled: boolean;
    title?: string;
    description?: string;
    bundleTitle?: string;
    bundleDescription?: string;
    items: SeriesItemUploadInput[];
}

function normalizeBundledList(
    list: unknown,
    mode: BundledResourceMode,
    seen: Set<string>,
): BundledResourceEntry[] {
    if (!Array.isArray(list)) return [];
    const result: BundledResourceEntry[] = [];
    for (const item of list) {
        if (!item || typeof item !== "object") continue;
        const raw = item as { type?: unknown; id?: unknown; name?: unknown };
        const rawType = String(raw.type ?? "resource").trim();
        if (rawType === "plugin") {
            const pluginName =
                String(raw.name ?? raw.id ?? "").trim();
            if (!pluginName || seen.has(`plugin:${pluginName}`)) continue;
            seen.add(`plugin:${pluginName}`);
            result.push({ mode, type: "plugin", id: pluginName, name: pluginName });
            continue;
        }
        const id = String(raw.id ?? "").trim();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const name = String(raw.name ?? "").trim();
        result.push({
            mode,
            type: "resource",
            id,
            ...(name ? { name } : {}),
        });
    }
    return result;
}

/** 解析 manifest ext 中的 bundledResources。 */
export function normalizeBundledResources(
    value: unknown,
): BundledResourceEntry[] {
    const container = value as
        | { required?: unknown; recommended?: unknown; recommend?: unknown }
        | undefined
        | null;
    const seen = new Set<string>();
    const required = normalizeBundledList(container?.required, "required", seen);
    // 规范字段是 recommended；recommend 为 AstroBox-NG 不接受的历史拼写，仅作读取兼容。
    const recommend = normalizeBundledList(
        container?.recommended ?? container?.recommend,
        "recommend",
        seen,
    );
    return [...required, ...recommend];
}

export interface ManifestWallpaperInput {
    configJson: string;
    configUrl: string;
    assets: Array<{
        path: string;
        file?: File;
        skipUpload?: boolean;
    }>;
}

export interface ManifestBuildInput {
    itemId: string;
    itemName: string;
    description: string;
    resourceType: ResourceType;
    previews: UploadAssetInput[];
    icon: UploadAssetInput | null;
    cover: UploadAssetInput | null;
    usePreviewAsCover: boolean;
    coverPreviewId: string | null;
    authors: BasicAuthor[];
    links: BasicLink[];
    downloads: DownloadUploadInput[];
    trialDownloads: DownloadUploadInput[];
    bundledResources?: BundledResourceEntry[];
    ext: ManifestExtObject;
    resourceI18n?: ResourceI18n<LocalizedMedia>;
    enableAstroBoxCreatorFeatures: boolean;
    wallpaper?: ManifestWallpaperInput;
    series?: SeriesBuildInput;
}

export interface AssetDescriptor {
    path: string;
    file: File;
    skipUpload?: boolean;
}

export interface DownloadAssetDescriptor extends AssetDescriptor {
    platformId: string;
    version: string;
    encryptOnUpload?: boolean;
    cryptoVersion?: 1 | 2;
    existingV2Hash?: string;
    versionCode?: number;
    updatelogs?: ManifestUpdateLogEntry[];
    canopus?: ManifestCanopusMeta;
}

export interface ManifestBuildResult {
    manifestJson: string;
    previewAssets: AssetDescriptor[];
    localizedAssets?: AssetDescriptor[];
    resourceI18n?: ResourceI18n;
    iconAsset?: AssetDescriptor;
    coverAsset?: AssetDescriptor;
    downloadAssets: DownloadAssetDescriptor[];
    trialDownloadAssets: DownloadAssetDescriptor[];
    iconPath: string;
    coverPath: string;
    previewPaths: string[];
    wallpaperConfigJson?: string;
    wallpaperConfigPath?: string;
    wallpaperAssets: AssetDescriptor[];
    seriesItemAssets?: AssetDescriptor[];
}

function buildDownloadInfo(
    row: Pick<DownloadUploadInput, "version" | "versionCode" | "updatelogs" | "canopus">,
    fileName: string,
): ManifestDownloadInfo {
    const entry: ManifestDownloadInfo = {
        version: row.version.trim(),
        file_name: fileName,
    };
    const versionCode = normalizeVersionCode(row.versionCode);
    if (versionCode !== undefined) entry.versionCode = versionCode;
    const updatelogs = normalizeUpdateLogs(row.updatelogs);
    if (updatelogs) entry.updatelogs = updatelogs;
    if (row.canopus) entry.canopus = row.canopus;
    return entry;
}

function buildDownloadsObject(
    assets: DownloadAssetDescriptor[],
): Record<string, ManifestDownloadInfo> {
    return Object.fromEntries(
        assets.map((asset) => [asset.platformId, buildDownloadInfo(asset, asset.path)]),
    );
}

/** 将未知来源的更新日志归一化为 { version, content }[]，空条目丢弃。 */
function normalizeUpdateLogs(value: unknown): ManifestUpdateLogEntry[] | undefined {
    if (!Array.isArray(value)) return undefined;
    const logs: ManifestUpdateLogEntry[] = [];
    for (const entry of value) {
        if (!entry || typeof entry !== "object") continue;
        const raw = entry as { version?: unknown; content?: unknown };
        const version = String(raw.version ?? "").trim();
        const content = String(raw.content ?? "").trim();
        if (!version && !content) continue;
        logs.push({ version, content });
    }
    return logs.length > 0 ? logs : undefined;
}

/** 归一化数字版本号：非法值（非有限数）视为未提供；0（0.0.0）为合法值。 */
function normalizeVersionCode(value: unknown): number | undefined {
    if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
    const code = Math.trunc(value);
    return code >= 0 ? code : undefined;
}

function mediaAssetFingerprint(file: File): string {
    return `${file.name}|${file.size}|${file.type}`;
}

/**
 * 仓库已有媒体按路径去重。
 *
 * 编辑页会先放一个空的占位 File，再异步下载图片；此时同名文件的大小/类型
 * 都相同，按文件指纹去重会把两张不同图片误判成同一张。existing 资产本身
 * 不会重新上传，用 pathOverride 作为指纹才可靠。
 */
function assetFingerprint(asset: AssetDescriptor): string {
    return asset.skipUpload
        ? `existing:${asset.path}`
        : mediaAssetFingerprint(asset.file);
}

function reuseDuplicateAsset(
    asset: AssetDescriptor,
    seen: Map<string, AssetDescriptor>,
): AssetDescriptor {
    const fingerprint = assetFingerprint(asset);
    const existing = seen.get(fingerprint);
    if (existing) {
        return { ...asset, path: existing.path, skipUpload: true };
    }
    seen.set(fingerprint, asset);
    return asset;
}

/** 在扩展名前追加设备 ID，避免同名包体互相覆盖。 */
function withPlatformSuffix(fileName: string, platformId: string): string {
    const dotIndex = fileName.lastIndexOf(".");
    if (dotIndex <= 0) return `${fileName}-${platformId}`;
    return `${fileName.slice(0, dotIndex)}-${platformId}${fileName.slice(dotIndex)}`;
}

/**
 * 包体内容指纹，用来判断多台设备是否共用同一个包体。
 *
 * 只认两种能证明「字节完全一致」的依据：导入时算好的哈希，或同一个 File 对象。
 * 绝不像媒体那样退回「文件名 + 大小 + 类型」——包体常常就叫 app.rpk，
 * 不同文件夹里的同名包体大小也未必不同，按元数据猜会把两个不同的包当成同一个，
 * 那正是追加设备 ID 想解决的问题。这里拿不到依据时退化为按行独立处理，
 * 宁可多传一份，也不冒险共用路径。
 */
function createPackageFingerprinter(): (row: DownloadUploadInput) => string {
    const identityIds = new Map<File, string>();
    return (row) => {
        const hash = row.packageHash?.trim();
        if (hash) return `hash:${hash}`;
        const file = row.file?.file;
        if (file && typeof file === "object") {
            let id = identityIds.get(file);
            if (!id) {
                id = `file:${identityIds.size}`;
                identityIds.set(file, id);
            }
            return id;
        }
        return `row:${row.platformId}`;
    };
}

/**
 * 生成正式 / 试用包体的仓库路径。
 *
 * 追加设备 ID 后缀只为解决「不同文件夹里的同名包体互相覆盖」。多台设备共用同一个
 * 包体时它反而有害：同一份字节会按设备名重复入库、重复上传，加密还会因为路径不同
 * 而各生成一份密钥与密文。所以这里按内容指纹分组，组内共用一条路径；
 * 只有内容不同的同名包体才追加设备 ID 另起一条。
 *
 * 显式指定路径（编辑模式沿用仓库旧路径）视为已占用，新包体不会覆盖它。
 * 注意这里只分配路径，不置 skipUpload：共用路径的每一行仍要各自走加密与
 * 密钥提交，上传去重放在提交阶段按路径做。
 */
function buildDownloadAssets(
    rows: DownloadUploadInput[],
    dir: string,
    allowEncrypt: boolean,
): DownloadAssetDescriptor[] {
    const fingerprintOf = createPackageFingerprinter();
    const sharedPathByFingerprint = new Map<string, string>();
    const claimedFileNames = new Set<string>();
    const dirPrefix = `${dir}/`;

    return rows
        .filter((row) => row.platformId.trim() && row.file)
        .map((row) => {
            const platformId = row.platformId.trim();
            const override = row.file?.pathOverride || row.pathOverride;
            let path = override;
            if (path) {
                if (path.startsWith(dirPrefix)) {
                    claimedFileNames.add(path.slice(dirPrefix.length));
                }
            } else {
                const fingerprint = fingerprintOf(row);
                const shared = sharedPathByFingerprint.get(fingerprint);
                if (shared) {
                    path = shared;
                } else {
                    const fileName = claimedFileNames.has(row.file!.name)
                        ? withPlatformSuffix(row.file!.name, platformId)
                        : row.file!.name;
                    path = `${dirPrefix}${fileName}`;
                    claimedFileNames.add(fileName);
                    sharedPathByFingerprint.set(fingerprint, path);
                }
            }

            return {
                platformId,
                version: row.version.trim(),
                path,
                file: row.file!.file,
                skipUpload: row.file?.skipUpload ?? row.skipUpload,
                encryptOnUpload: allowEncrypt ? row.encryptOnUpload : false,
                cryptoVersion: row.cryptoVersion,
                existingV2Hash: row.existingV2Hash,
                versionCode: normalizeVersionCode(row.versionCode),
                updatelogs: normalizeUpdateLogs(row.updatelogs),
                canopus: row.canopus,
            };
        });
}

export function buildManifest(input: ManifestBuildInput): ManifestBuildResult {
    const mediaDir = PUBLISH_CONFIG.mediaDirectory.replace(/\/+$/, "");
    const downloadsDir = PUBLISH_CONFIG.downloadsDirectory.replace(/\/+$/, "");
    const trialDownloadsDir = PUBLISH_CONFIG.trialDownloadsDirectory.replace(
        /\/+$/,
        "",
    );

    const seenAssets = new Map<string, AssetDescriptor>();
    const previewAssets: AssetDescriptor[] = input.previews.map((item) =>
        reuseDuplicateAsset(
            {
                path: item.pathOverride || `${mediaDir}/${item.name}`,
                file: item.file,
                skipUpload: item.skipUpload,
            },
            seenAssets,
        ),
    );
    const previewPathMap = new Map<string | undefined, string>();
    input.previews.forEach((item) => {
        previewPathMap.set(
            item.id ?? item.name,
            item.pathOverride || `${mediaDir}/${item.name}`,
        );
    });
    const previewPaths = Array.from(
        new Set(previewAssets.map((asset) => asset.path)),
    );

    const iconAsset = input.icon
        ? reuseDuplicateAsset(
              {
                  path: input.icon.pathOverride || `${mediaDir}/${input.icon.name}`,
                  file: input.icon.file,
                  skipUpload: input.icon.skipUpload,
              },
              seenAssets,
          )
        : undefined;

    const coverAsset =
        !input.usePreviewAsCover && input.cover
            ? reuseDuplicateAsset(
                  {
                      path: input.cover.pathOverride || `${mediaDir}/${input.cover.name}`,
                      file: input.cover.file,
                      skipUpload: input.cover.skipUpload,
                  },
                  seenAssets,
              )
            : undefined;

    const coverPath = input.usePreviewAsCover
        ? previewPathMap.get(input.coverPreviewId ?? input.previews[0]?.id) || ""
        : coverAsset?.path || "";

    const downloadAssets = buildDownloadAssets(input.downloads, downloadsDir, true);

    const trialDownloadAssets = buildDownloadAssets(
        input.trialDownloads,
        trialDownloadsDir,
        false,
    );

    const downloadsObject = buildDownloadsObject(downloadAssets);
    if (input.resourceType === "other" || canOmitDownloadPackage(input.ext)) {
        for (const row of input.downloads) {
            const platformId = row.platformId.trim();
            if (!platformId || row.file) continue;
            // 客户端仍依赖设备下载条目启用安装按钮，file_name 必须是字符串。
            // 无包体时只写元数据，不创建占位文件，也不加入上传列表。
            downloadsObject[platformId] = buildDownloadInfo(row, row.pathOverride || row.existingFileName || "");
        }
    }
    const trialDownloadsObject = buildDownloadsObject(trialDownloadAssets);
    const ext: ManifestExtObject = { ...input.ext };
    const localizedAssets: AssetDescriptor[] = [];
    if (input.resourceI18n !== undefined) {
        delete ext.i18n;
        const entries = Object.entries(input.resourceI18n);
        if (entries.length > 0) {
            ext.i18n = Object.fromEntries(entries.map(([locale, translation]) => [
                locale,
                mapResourceTranslation(translation, (media) => {
                    if (typeof media === "string") return media;
                    const extension = media.imageMeta ? extensionForFormat(media.imageMeta.format) : null;
                    const path = `${mediaDir}/i18n/${media.id}.${extension ?? "img"}`;
                    localizedAssets.push({ path, file: media.file });
                    return path;
                }),
            ]));
        }
    }

    if (input.enableAstroBoxCreatorFeatures) {
        ext.enableAstroBoxCreatorFeatures = true;
    } else {
        delete ext.enableAstroBoxCreatorFeatures;
    }

    if (Object.keys(trialDownloadsObject).length > 0) {
        ext.trialDownloads = trialDownloadsObject;
    } else {
        delete ext.trialDownloads;
    }

    const bundledEntries: BundledResourceEntry[] = [];
    const seenBundledIds = new Set<string>();
    for (const item of input.bundledResources ?? []) {
        const isPlugin = item.type === "plugin";
        const identifier = String(
            (isPlugin ? item.name ?? item.id : item.id) ?? "",
        ).trim();
        if (!identifier || seenBundledIds.has(identifier)) continue;
        seenBundledIds.add(identifier);
        const trimmedName = item.name?.trim();
        bundledEntries.push({
            mode: item.mode === "recommend" ? "recommend" : "required",
            type: isPlugin ? "plugin" : "resource",
            id: identifier,
            ...(trimmedName ? { name: trimmedName } : {}),
        });
    }
    delete ext.bundledResources;
    if (input.resourceType !== "series" && bundledEntries.length > 0) {
        ext.bundledResources = {};
        // AstroBox-NG 的 ManifestBundledResourceV2 只有 type/id/provider：
        // 插件名与资源 ID 一律写入 id，写 name 会被 NG 直接丢弃。
        const toManifestEntry = ({ type, id }: BundledResourceEntry) => ({
            type,
            id,
        });
        const required = bundledEntries
            .filter((item) => item.mode === "required")
            .map(toManifestEntry);
        const recommend = bundledEntries
            .filter((item) => item.mode === "recommend")
            .map(toManifestEntry);
        if (required.length > 0) {
            ext.bundledResources.required = required;
        }
        if (recommend.length > 0) {
            ext.bundledResources.recommended = recommend;
        }
    }

    const seriesItemAssets: AssetDescriptor[] = [];
    delete ext.series;
    if (input.resourceType === "series" && input.series !== undefined) {
        if (input.series.enabled) {
            const seenSeriesIds = new Set<string>();
            const seriesItems: ManifestSeriesItem[] = [];
            input.series.items.forEach((rawItem, idx) => {
                const rid = rawItem.resourceId.trim();
                if (!rid || seenSeriesIds.has(rid)) return;
                seenSeriesIds.add(rid);
                let imagePath = "";
                if (rawItem.image) {
                    const safeBase = rawItem.image.name.replace(/[^a-zA-Z0-9._-]/g, "_") || `model_${idx + 1}.webp`;
                    const asset = reuseDuplicateAsset(
                        {
                            path:
                                rawItem.image.pathOverride ||
                                `${mediaDir}/series/${idx + 1}_${safeBase}`,
                            file: rawItem.image.file,
                            skipUpload: rawItem.image.skipUpload,
                        },
                        seenAssets,
                    );
                    seriesItemAssets.push(asset);
                    imagePath = asset.path;
                }
                const label = rawItem.label?.trim() || "";
                const subtitle = rawItem.subtitle?.trim() || "";
                seriesItems.push({
                    resourceId: rid,
                    ...(label ? { label } : {}),
                    ...(subtitle ? { subtitle } : {}),
                    ...(imagePath ? { image: imagePath } : {}),
                });
            });
            if (seriesItems.length > 0) {
                const title = input.series.title?.trim() || "";
                const description = input.series.description?.trim() || "";
                const bundleTitle = input.series.bundleTitle?.trim() || "";
                const bundleDescription = input.series.bundleDescription?.trim() || "";
                ext.series = {
                    ...(title ? { title } : {}),
                    ...(description ? { description } : {}),
                    ...(bundleTitle ? { bundleTitle } : {}),
                    ...(bundleDescription ? { bundleDescription } : {}),
                    items: seriesItems,
                };
            }
        }
    }

    let wallpaperConfigJson: string | undefined;
    let wallpaperConfigPath: string | undefined;
    const wallpaperAssets: AssetDescriptor[] = [];
    if (input.wallpaper && input.wallpaper.configJson.trim()) {
        wallpaperConfigJson = input.wallpaper.configJson;
        wallpaperConfigPath = "wallpaper/wallpaper.json";
        ext.wallpaperGenerator = { configUrl: input.wallpaper.configUrl };
        const seen = new Set<string>();
        for (const asset of input.wallpaper.assets) {
            if (!asset.file || asset.skipUpload) continue;
            if (seen.has(asset.path)) continue;
            seen.add(asset.path);
            wallpaperAssets.push({ path: asset.path, file: asset.file });
        }
    } else {
        delete ext.wallpaperGenerator;
    }

    const manifest = {
        item: {
            id: input.itemId.trim(),
            restype: input.resourceType,
            name: input.itemName.trim(),
            description: input.description.trim(),
            preview: previewPaths,
            icon: iconAsset?.path || "",
            cover: coverPath,
            author: input.authors
                .filter((a) => a.name.trim())
                .map((a) => ({
                    name: a.name.trim(),
                    bindABAccount: a.bindABAccount,
                })),
        },
        links: input.links
            .filter((link) => link.title.trim() || link.url.trim() || link.icon.trim())
            .map((link) => ({
                title: link.title.trim(),
                url: link.url.trim(),
                icon: link.icon.trim(),
            })),
        downloads: downloadsObject,
        ext,
    };

    return {
        manifestJson: JSON.stringify(manifest, null, 2),
        previewAssets,
        localizedAssets,
        resourceI18n: ext.i18n,
        iconAsset,
        coverAsset,
        downloadAssets,
        trialDownloadAssets,
        iconPath: iconAsset?.path || "",
        coverPath,
        previewPaths,
        wallpaperConfigJson,
        wallpaperConfigPath,
        wallpaperAssets,
        seriesItemAssets,
    };
}
