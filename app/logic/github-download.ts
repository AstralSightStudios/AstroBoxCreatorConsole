import { fetchReviewPackage, type packageTarget } from "~/api/astrobox/review-package";
import { invoke } from "@tauri-apps/api/core";
import { join } from "@tauri-apps/api/path";
import { open, save } from "@tauri-apps/plugin-dialog";
import { pickGithubReadIdentity } from "~/logic/account/github-tokens";
import { decryptAes256Ecb } from "~/logic/publish/decryption";
import { computePackageHash } from "~/logic/publish/package-version";
import {
  GITHUB_RAW_ACCEPT,
  isTauriRuntime,
  rawGithubUrlToApiUrl,
  toProxiedApiUrl,
} from "~/logic/github-raw";

interface AuthTarget {
  url: string;
  headers: Record<string, string>;
}

/**
 * 解析下载目标：审核入口强制 GitHub 登录，因此资源文件一律走带鉴权的
 * Contents API，不提供匿名 raw 回退。
 */
function resolveAuthTarget(rawUrl: string): AuthTarget {
  const apiUrl = rawGithubUrlToApiUrl(rawUrl);
  if (!apiUrl) throw new Error(`不是 GitHub 资源链接，无法鉴权下载：${rawUrl}`);
  const identity = pickGithubReadIdentity();
  if (!identity) throw new Error("未登录 GitHub，无法下载资源。");
  return {
    url: apiUrl,
    headers: {
      Authorization: `Bearer ${identity.token}`,
      Accept: GITHUB_RAW_ACCEPT,
    },
  };
}

/** 去掉路径与非法字符，得到可直接落盘的文件名。 */
export function safeDownloadFileName(fileName: string): string {
  const base = (fileName || "").split("/").pop() || "download";
  return base.replace(/[\\/:*?"<>|]/g, "_") || "download";
}

function triggerBlobDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Android 原生端的保存对话框返回的是 `content://` URI，Rust 侧的
 * `std::fs::write` 无法直接写入，会留下一个 0 字节的空文件。
 * 因此 Android 改为调用原生命令，由 MediaStore 直接写入系统「下载」目录。
 */
export function isAndroidRuntime(): boolean {
  return (
    isTauriRuntime() &&
    typeof navigator !== "undefined" &&
    /Android/i.test(navigator.userAgent)
  );
}

export type DownloadDecryptOptions = {
  /**
   * 按密文 SHA-256 取审核解密密钥。返回 `null` 表示服务端没登记这份密文，
   * 也就是普通明文包，按原样保存即可。
   */
  resolveKey: (encryptedFileHash: string) => Promise<string | null>;
} | {
  resolvePackage: (encryptedFileHash: string) => Promise<ReturnType<typeof packageTarget> | null>;
};

export interface DownloadFileResult {
  /** 最终写入磁盘的是否为解密后的明文。 */
  decrypted: boolean;
  /** 实际保存路径；浏览器下载时为文件名。 */
  path: string;
}

/**
 * 下载 GitHub 文件，按密文哈希匹配审核授权。分级审核使用服务端核验后的文件，
 * 内部管理入口也可沿用本地解密。
 * - Android：原生 MediaStore 写入系统「下载」目录，不弹保存框；
 * - 其他 Tauri：下载到缓存后解密，再写入用户选择的路径；
 * - 浏览器：带鉴权取回字节后解密，再触发浏览器下载。
 *
 * 返回 `null` 表示用户在桌面端取消了保存对话框。
 */
export async function downloadGithubRawFile(
  rawUrl: string,
  fileName: string,
  targetDir?: string,
  decrypt?: DownloadDecryptOptions,
): Promise<DownloadFileResult | null> {
  const target = resolveAuthTarget(rawUrl);
  const name = safeDownloadFileName(fileName);

  if (isTauriRuntime()) {
    const targetPath = isAndroidRuntime()
      ? undefined
      : targetDir
        ? await join(targetDir, name)
        : await save({ defaultPath: name });
    if (!isAndroidRuntime() && !targetPath) return null;

    const prepare = (source: AuthTarget) =>
      invoke<{ cachePath: string; sha256: string }>("prepare_review_package", { request: source });
    let prepared = await prepare(target);
    try {
      const source = decrypt && "resolvePackage" in decrypt ? await decrypt.resolvePackage(prepared.sha256) : null;
      if (source) {
        await invoke("discard_review_package", { cachePath: prepared.cachePath });
        prepared = await prepare(source);
      }
      const key = decrypt && "resolveKey" in decrypt ? await decrypt.resolveKey(prepared.sha256) : null;
      const committed = await invoke<{ path: string; decrypted: boolean }>(
        "commit_review_package",
        {
          request: {
            cachePath: prepared.cachePath,
            fileName: name,
            ...(targetPath ? { targetPath } : {}),
            ...(key ? { key } : {}),
          },
        },
      );
      return source ? { ...committed, decrypted: true } : committed;
    } catch (error) {
      await invoke("discard_review_package", {
        cachePath: prepared.cachePath,
      }).catch(() => {});
      throw error;
    }
  }

  const response = await fetch(toProxiedApiUrl(target.url), {
    headers: target.headers,
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  let bytes: Uint8Array = new Uint8Array(await response.arrayBuffer());
  let decrypted = false;
  if (decrypt) {
    const hash = await computePackageHash(new Blob([bytes as BlobPart]));
    if ("resolvePackage" in decrypt) {
      const source = await decrypt.resolvePackage(hash);
      if (source) {
        bytes = await fetchReviewPackage(source);
        decrypted = true;
      }
    } else {
      const key = await decrypt.resolveKey(hash);
      if (key) {
        bytes = await decryptAes256Ecb(bytes, key);
        decrypted = true;
      }
    }
  }
  triggerBlobDownload(new Blob([bytes as BlobPart]), name);
  return { decrypted, path: name };
}

/** 批量下载前选择一个目标目录；返回 null 表示用户取消（仅桌面 Tauri 需要）。 */
export async function pickDownloadDirectory(): Promise<string | null> {
  if (!isTauriRuntime() || isAndroidRuntime()) return null;
  const result = await open({ directory: true, multiple: false, title: "选择下载目录" });
  if (!result) return null;
  return Array.isArray(result) ? result[0] ?? null : result;
}
