import { ApiError, sendApiRequest } from "~/api/astrobox/request";
import { ensureBase64 } from "./github-actions";
import type { DownloadAssetDescriptor } from "./manifest";
import {
  clamp01,
  createSpeedTracker,
  estimateLegacyV2ResponseBytes,
  estimateV2EncryptedBytes,
  formatTransferBytes,
  resolveV2ChunkSize,
  yieldToPaint,
  type PublishTransferProgress,
} from "./transfer-progress";

export interface ProtectedUploadCapabilities {
  quickApp: boolean;
  watchface?: boolean;
  chunkedPublish?: boolean;
  maxChunkBytes?: number;
}

export interface ProtectedUploadOptions {
  onTransferProgress?: (progress: PublishTransferProgress) => void;
  /** 将 V2 加密保护阶段映射到整体发布进度的区间，默认 [0, 0.92] */
  protectRange?: [number, number];
  /** 将 V2 登记阶段映射到整体发布进度的区间，默认 [0.92, 1] */
  registerRange?: [number, number];
  /** 仅用于单测覆盖重试等待时间 */
  retryDelayMs?: number;
}

export function getProtectedUploadCapabilities() {
  return sendApiRequest<ProtectedUploadCapabilities>("/resource/v2/capabilities", "GET");
}

export async function requireProtectedUpload(kind: string): Promise<ProtectedUploadCapabilities> {
  const capabilities = await getProtectedUploadCapabilities();
  if (!(kind === "quick_app" ? capabilities.quickApp : kind === "watchface" && capabilities.watchface)) {
    throw new Error("当前服务节点尚未开启 V2，原包未上传。");
  }
  return capabilities;
}

type Registration = { hash: string; receipt: string; devices: string[] };

const MAX_CHUNK_RETRIES = 3;
const MIN_RETRY_CHUNK_BYTES = 16 * 1024;
const MAX_COMPLETE_429_RETRIES = 4;
const MAX_DOWNLOAD_RETRIES = 3;

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

function toHex(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  return Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join("");
}

function decodeBase64ToBytes(encoded: string): Uint8Array<ArrayBuffer> {
  const decoded = atob(encoded);
  const buffer = new ArrayBuffer(decoded.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < decoded.length; i++) {
    bytes[i] = decoded.charCodeAt(i);
  }
  return bytes;
}

function extractReceivedBytesFromConflict(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const data = error.data as { receivedBytes?: unknown } | undefined;
  const value = Number(data?.receivedBytes);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function isRetryableNetworkOrRateError(error: unknown): boolean {
  if (error instanceof ApiError) {
    if (error.status === undefined) return true;
    return error.status === 408 || error.status === 429 || (error.status >= 500 && error.status < 600);
  }
  return true;
}

function lerp(range: [number, number], fraction: number): number {
  return range[0] + (range[1] - range[0]) * clamp01(fraction);
}

interface PackageSliceContext {
  packageIndex: number;
  packageCount: number;
  deviceLabel: string;
  fileName: string;
  sliceRange: [number, number];
  onTransferProgress?: (progress: PublishTransferProgress) => void;
  progress?: (message: string) => void;
  retryDelayMs: number;
}

/**
 * 在服务端 KMS 加密等待期间平滑推进区间内进度（渐进收敛至 0.92，绝不提前冲到 100%），
 * 避免页面在加密阶段静态不动。
 */
function startServerEncryptTicker(
  onTick: (subFraction: number) => void,
): () => void {
  const startedAt = Date.now();
  let stopped = false;
  const timer = setInterval(() => {
    if (stopped) return;
    const elapsedSec = (Date.now() - startedAt) / 1000;
    const eased = 0.92 * (1 - Math.exp(-elapsedSec / 2.8));
    onTick(eased);
  }, 140);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

async function protectPackageChunked(params: {
  id: string;
  kind: string;
  rawBytes: Uint8Array;
  rawSha256: string;
  serverMaxChunkBytes?: number;
  ctx: PackageSliceContext;
}): Promise<{ bytes: Uint8Array<ArrayBuffer>; hash: string; receipt: string }> {
  const { id, kind, rawBytes, rawSha256, serverMaxChunkBytes, ctx } = params;
  const { packageIndex, packageCount, deviceLabel, fileName, sliceRange, onTransferProgress, retryDelayMs } = ctx;
  const totalBytes = rawBytes.byteLength;
  const itemPrefix = packageCount > 1 ? ` (${packageIndex + 1}/${packageCount})` : "";

  // 阶段权重：上传 0~0.46，服务端加密 0.46~0.58，下载密文 0.58~0.95，本地校验 0.95~1.0
  const UPLOAD_END = 0.46;
  const ENCRYPT_END = 0.58;
  const DOWNLOAD_END = 0.95;

  const uploadSpeed = createSpeedTracker();
  const emitUpload = (loaded: number, detail?: string) => {
    const safeLoaded = Math.max(0, Math.min(totalBytes, loaded));
    const ratio = totalBytes > 0 ? safeLoaded / totalBytes : 1;
    onTransferProgress?.({
      phase: "v2-upload",
      phaseProgress: ratio,
      overallProgress: lerp(sliceRange, ratio * UPLOAD_END),
      label: `正在上传包体至 V2 加密服务${itemPrefix}`,
      detail: detail ?? `${deviceLabel} · ${fileName}`,
      loadedBytes: safeLoaded,
      totalBytes,
      bytesPerSecond: uploadSpeed.sample(safeLoaded),
      currentItem: packageIndex + 1,
      totalItems: packageCount,
    });
  };

  emitUpload(0, `${deviceLabel} · 初始化分片上传`);
  const init = await sendApiRequest<{
    uploadId: string;
    chunkSize?: number;
    maxChunkSize?: number;
  }>("/resource/v2/publish/init", "POST", undefined, {
    id,
    kind,
    size: totalBytes,
    sha256: rawSha256,
  });

  const maxChunk = Math.min(
    serverMaxChunkBytes ?? 512 * 1024,
    init.maxChunkSize ?? 512 * 1024,
  );
  let chunkSize = resolveV2ChunkSize(totalBytes, maxChunk);
  if (init.chunkSize && Number.isSafeInteger(init.chunkSize) && init.chunkSize > 0) {
    chunkSize = Math.min(chunkSize, init.chunkSize);
  }
  let offset = 0;
  let uploadCompleted = false;

  try {
    uploadSpeed.reset(0);
    while (offset < totalBytes) {
      const end = Math.min(offset + chunkSize, totalBytes);
      // 必须传入与当前分片等长的独立 ArrayBuffer（不能传 .subarray() 视图）：
      // Axios 默认 transformRequest 会对 ArrayBufferView 直接返回 `data.buffer`，
      // 忽略 byteOffset/byteLength，导致把整个原包发给分片接口并触发 413 payload_too_large。
      const chunkBuffer = rawBytes.slice(offset, end).buffer;
      const chunkLen = chunkBuffer.byteLength;
      const chunkStart = offset;
      let attempts = 0;

      while (true) {
        try {
          const res = await sendApiRequest<{ receivedBytes: number; totalBytes: number }>(
            `/resource/v2/publish/chunk/${init.uploadId}?offset=${chunkStart}`,
            "PUT",
            undefined,
            chunkBuffer,
            {
              headers: { "Content-Type": "application/octet-stream" },
              timeout: 60_000,
              onUploadProgress: (event) => {
                // 单片内核发送缓冲可能先报 100%，在服务端 ACK 前上限锁定在单片 85%，防止进度虚高后卡住
                const chunkTotal = event.total && event.total > 0 ? event.total : chunkLen;
                const subRatio = Math.min(0.85, clamp01(event.loaded / chunkTotal));
                emitUpload(chunkStart + Math.round(chunkLen * subRatio));
              },
            },
          );
          offset =
            Number.isSafeInteger(res.receivedBytes) && res.receivedBytes > chunkStart
              ? res.receivedBytes
              : end;
          emitUpload(offset);
          break;
        } catch (error) {
          // 代理可能比应用层更早拒绝请求。保留会话和已确认的偏移，重新切片后再发。
          if (error instanceof ApiError && error.status === 413 && chunkLen > MIN_RETRY_CHUNK_BYTES) {
            chunkSize = Math.max(MIN_RETRY_CHUNK_BYTES, Math.floor(chunkLen / 2));
            emitUpload(chunkStart, `${deviceLabel} · 分片过大，改用 ${formatTransferBytes(chunkSize)} 重试`);
            break;
          }
          const serverReceived = extractReceivedBytesFromConflict(error);
          if (serverReceived !== null) {
            offset = serverReceived;
            emitUpload(offset, `${deviceLabel} · 同步断点续传进度`);
            break;
          }
          attempts += 1;
          if (attempts > MAX_CHUNK_RETRIES || !isRetryableNetworkOrRateError(error)) {
            throw error;
          }
          emitUpload(
            chunkStart,
            `${deviceLabel} · 网络波动，重试分片 (${attempts}/${MAX_CHUNK_RETRIES})`,
          );
          await sleep(retryDelayMs * attempts);
        }
      }
    }

    // 阶段 2b：服务端 KMS 加密保护
    let encryptSubProgress = 0;
    const emitEncrypt = (sub: number, detail?: string) => {
      encryptSubProgress = Math.max(encryptSubProgress, clamp01(sub));
      onTransferProgress?.({
        phase: "v2-encrypt",
        phaseProgress: encryptSubProgress,
        overallProgress: lerp(
          sliceRange,
          UPLOAD_END + (ENCRYPT_END - UPLOAD_END) * encryptSubProgress,
        ),
        label: `服务端正在执行 V2 加密保护${itemPrefix}`,
        detail: detail ?? `${deviceLabel} · ${fileName}`,
        currentItem: packageIndex + 1,
        totalItems: packageCount,
        indeterminatePulse: true,
      });
    };

    emitEncrypt(0.05);
    const stopTicker = startServerEncryptTicker((sub) => emitEncrypt(sub));
    let completed: {
      hash: string;
      receipt: string;
      downloadId: string;
      encryptedSize: number;
    };
    try {
      let completeAttempt = 0;
      while (true) {
        try {
          completed = await sendApiRequest<{
            hash: string;
            receipt: string;
            downloadId: string;
            encryptedSize: number;
          }>(`/resource/v2/publish/complete/${init.uploadId}`, "POST", undefined, undefined, {
            timeout: 120_000,
          });
          uploadCompleted = true;
          break;
        } catch (error) {
          const isBusy = error instanceof ApiError && error.status === 429;
          completeAttempt += 1;
          if (!isBusy || completeAttempt > MAX_COMPLETE_429_RETRIES) {
            throw error;
          }
          emitEncrypt(
            encryptSubProgress,
            `${deviceLabel} · 加密服务排队中，正在重试 (${completeAttempt}/${MAX_COMPLETE_429_RETRIES})`,
          );
          await sleep(retryDelayMs * (completeAttempt + 1));
        }
      }
    } finally {
      stopTicker();
    }
    emitEncrypt(1);

    // 阶段 2c：下载原始二进制 V2 加密包体（带精确 Content-Length 与重试）
    const expectedDownloadBytes =
      completed.encryptedSize > 0
        ? completed.encryptedSize
        : estimateV2EncryptedBytes(totalBytes);
    const downloadSpeed = createSpeedTracker();
    const emitDownload = (loaded: number, total: number, detail?: string) => {
      const safeTotal = total > 0 ? total : expectedDownloadBytes;
      const safeLoaded = Math.max(0, Math.min(safeTotal, loaded));
      const ratio = safeTotal > 0 ? safeLoaded / safeTotal : 1;
      onTransferProgress?.({
        phase: "v2-download",
        phaseProgress: ratio,
        overallProgress: lerp(
          sliceRange,
          ENCRYPT_END + (DOWNLOAD_END - ENCRYPT_END) * ratio,
        ),
        label: `正在下载 V2 加密包体${itemPrefix}`,
        detail: detail ?? `${deviceLabel} · ${fileName}`,
        loadedBytes: safeLoaded,
        totalBytes: safeTotal,
        bytesPerSecond: downloadSpeed.sample(safeLoaded),
        currentItem: packageIndex + 1,
        totalItems: packageCount,
      });
    };

    emitDownload(0, expectedDownloadBytes);
    let encryptedBuffer: ArrayBuffer;
    let dlAttempt = 0;
    while (true) {
      try {
        downloadSpeed.reset(0);
        encryptedBuffer = await sendApiRequest<ArrayBuffer>(
          `/resource/v2/publish/result/${completed.downloadId}`,
          "GET",
          undefined,
          undefined,
          {
            responseType: "arraybuffer",
            timeout: 120_000,
            onDownloadProgress: (event) => {
              const total =
                event.total && event.total > 0 ? event.total : expectedDownloadBytes;
              emitDownload(event.loaded, total);
            },
          },
        );
        emitDownload(encryptedBuffer.byteLength, encryptedBuffer.byteLength);
        break;
      } catch (error) {
        dlAttempt += 1;
        if (dlAttempt > MAX_DOWNLOAD_RETRIES || !isRetryableNetworkOrRateError(error)) {
          throw error;
        }
        emitDownload(
          0,
          expectedDownloadBytes,
          `${deviceLabel} · 下载中断，重试 (${dlAttempt}/${MAX_DOWNLOAD_RETRIES})`,
        );
        await sleep(retryDelayMs * dlAttempt);
      }
    }

    // 主动通知服务端清理加密临时文件（不阻塞主流程）
    void sendApiRequest(
      `/resource/v2/publish/result/${completed.downloadId}`,
      "DELETE",
    ).catch(() => undefined);

    return {
      bytes: new Uint8Array(encryptedBuffer),
      hash: completed.hash,
      receipt: completed.receipt,
    };
  } catch (error) {
    if (!uploadCompleted) {
      void sendApiRequest(`/resource/v2/publish/session/${init.uploadId}`, "DELETE").catch(
        () => undefined,
      );
    }
    throw error;
  }
}

async function protectPackageLegacy(params: {
  id: string;
  kind: string;
  rawBuffer: ArrayBuffer;
  ctx: PackageSliceContext;
}): Promise<{ bytes: Uint8Array<ArrayBuffer>; hash: string; receipt: string }> {
  const { id, kind, rawBuffer, ctx } = params;
  const { packageIndex, packageCount, deviceLabel, fileName, sliceRange, onTransferProgress, retryDelayMs } = ctx;
  const rawBytes = rawBuffer.byteLength;
  const itemPrefix = packageCount > 1 ? ` (${packageIndex + 1}/${packageCount})` : "";
  const estimatedUploadTotal = Math.ceil(rawBytes / 3) * 4 + 128;
  const estimatedDownloadTotal = estimateLegacyV2ResponseBytes(rawBytes);

  const UPLOAD_END = 0.46;
  const ENCRYPT_END = 0.58;
  const DOWNLOAD_END = 0.95;

  onTransferProgress?.({
    phase: "v2-upload",
    phaseProgress: 0,
    overallProgress: lerp(sliceRange, 0),
    label: `正在准备上传 V2 包体${itemPrefix}`,
    detail: `${deviceLabel} · ${fileName}（${formatTransferBytes(rawBytes)}）`,
    loadedBytes: 0,
    totalBytes: rawBytes,
    currentItem: packageIndex + 1,
    totalItems: packageCount,
  });
  await yieldToPaint();

  const payload = { id, kind, data: ensureBase64(rawBuffer) };
  let attempt = 0;

  while (true) {
    const uploadSpeed = createSpeedTracker();
    const downloadSpeed = createSpeedTracker();
    let stopEncryptTicker: (() => void) | null = null;
    const clearEncryptTicker = () => {
      if (stopEncryptTicker) {
        stopEncryptTicker();
        stopEncryptTicker = null;
      }
    };
    let enteredDownload = false;

    try {
      const result = await sendApiRequest<{ data: string; receipt: string; hash: string }>(
        "/resource/v2/publish",
        "POST",
        undefined,
        payload,
        {
          timeout: 120_000,
          onUploadProgress: (event) => {
            const total = event.total && event.total > 0 ? event.total : estimatedUploadTotal;
            const ratio = clamp01(event.loaded / total);
            // XHR 在上传发完后到收到首字节响应之间是服务端 KMS 加密阶段
            if (ratio >= 0.995 && !enteredDownload) {
              if (!stopEncryptTicker) {
                stopEncryptTicker = startServerEncryptTicker((sub) => {
                  onTransferProgress?.({
                    phase: "v2-encrypt",
                    phaseProgress: sub,
                    overallProgress: lerp(
                      sliceRange,
                      UPLOAD_END + (ENCRYPT_END - UPLOAD_END) * sub,
                    ),
                    label: `服务端正在执行 V2 加密保护${itemPrefix}`,
                    detail: `${deviceLabel} · ${fileName}`,
                    currentItem: packageIndex + 1,
                    totalItems: packageCount,
                    indeterminatePulse: true,
                  });
                });
              }
              onTransferProgress?.({
                phase: "v2-encrypt",
                phaseProgress: 0.05,
                overallProgress: lerp(sliceRange, UPLOAD_END),
                label: `服务端正在执行 V2 加密保护${itemPrefix}`,
                detail: `${deviceLabel} · ${fileName}`,
                currentItem: packageIndex + 1,
                totalItems: packageCount,
                indeterminatePulse: true,
              });
              return;
            }
            const displayLoaded = Math.round(rawBytes * ratio);
            onTransferProgress?.({
              phase: "v2-upload",
              phaseProgress: ratio,
              overallProgress: lerp(sliceRange, ratio * UPLOAD_END),
              label: `正在上传包体至 V2 加密服务${itemPrefix}`,
              detail: `${deviceLabel} · ${fileName}`,
              loadedBytes: displayLoaded,
              totalBytes: rawBytes,
              bytesPerSecond: uploadSpeed.sample(displayLoaded),
              currentItem: packageIndex + 1,
              totalItems: packageCount,
            });
          },
          onDownloadProgress: (event) => {
            if (!enteredDownload) {
              enteredDownload = true;
              clearEncryptTicker();
              downloadSpeed.reset(0);
            }
            const total =
              event.total && event.total > 0 ? event.total : estimatedDownloadTotal;
            const ratio = clamp01(event.loaded / total);
            onTransferProgress?.({
              phase: "v2-download",
              phaseProgress: ratio,
              overallProgress: lerp(
                sliceRange,
                ENCRYPT_END + (DOWNLOAD_END - ENCRYPT_END) * ratio,
              ),
              label: `正在下载 V2 加密包体${itemPrefix}`,
              detail: `${deviceLabel} · ${fileName}`,
              loadedBytes: Math.min(event.loaded, total),
              totalBytes: total,
              bytesPerSecond: downloadSpeed.sample(event.loaded),
              currentItem: packageIndex + 1,
              totalItems: packageCount,
            });
          },
        },
      );
      clearEncryptTicker();

      await yieldToPaint();
      const bytes = decodeBase64ToBytes(result.data);
      return { bytes, hash: result.hash, receipt: result.receipt };
    } catch (error) {
      clearEncryptTicker();
      const isBusy = error instanceof ApiError && error.status === 429;
      attempt += 1;
      if (!isBusy || attempt > MAX_COMPLETE_429_RETRIES) {
        throw error;
      }
      onTransferProgress?.({
        phase: "v2-encrypt",
        phaseProgress: 0.1,
        overallProgress: lerp(sliceRange, 0.05),
        label: `加密服务排队中，正在重试${itemPrefix}`,
        detail: `${deviceLabel} · 第 ${attempt}/${MAX_COMPLETE_429_RETRIES} 次重试`,
        currentItem: packageIndex + 1,
        totalItems: packageCount,
        indeterminatePulse: true,
      });
      await sleep(retryDelayMs * (attempt + 1));
    }
  }
}

// 仅处理服务返回的发布产物。登记凭据不写入 manifest、草稿或发布日志。
export async function prepareProtectedUploads(
  json: string,
  assets: DownloadAssetDescriptor[],
  progress?: (message: string) => void,
  trials: DownloadAssetDescriptor[] = [],
  options?: ProtectedUploadOptions,
) {
  const manifest = JSON.parse(json);
  const { id, restype } = manifest.item;
  const markers: Record<string, string> = Object.create(null);
  const registrations = new Map<string, Registration & { file: File }>();
  const paths = new Map<string, number>();
  const fingerprints = new Map<string, boolean>();
  const hasUpload = assets.some((a) => a.encryptOnUpload && a.cryptoVersion === 2 && !a.skipUpload);
  const protectRange: [number, number] = options?.protectRange ?? [0, 0.92];
  const registerRange: [number, number] = options?.registerRange ?? [0.92, 1];
  const retryDelayMs = options?.retryDelayMs ?? 900;
  let capabilities: ProtectedUploadCapabilities | null = null;

  if (hasUpload) {
    capabilities = await requireProtectedUpload(restype);
    for (const asset of [...assets, ...trials]) {
      if (asset.skipUpload || !asset.file.size) continue;
      const v2 = !!asset.encryptOnUpload && asset.cryptoVersion === 2;
      const fingerprint = ensureBase64(
        await crypto.subtle.digest("SHA-256", await asset.file.arrayBuffer()),
      );
      if (fingerprints.has(fingerprint) && fingerprints.get(fingerprint) !== v2) {
        throw new Error("请勿将同一份 V2 内容同时作为试用包、普通包或 V1 发布。");
      }
      fingerprints.set(fingerprint, v2);
    }
  }

  for (const asset of assets) {
    const version = asset.encryptOnUpload ? asset.cryptoVersion ?? 1 : 0;
    if (
      paths.has(asset.path) &&
      paths.get(asset.path) !== version &&
      (version === 2 || paths.get(asset.path) === 2)
    ) {
      throw new Error("共用同一个文件的设备必须使用相同的加密设置。");
    }
    paths.set(asset.path, version);
  }

  // 预先统计需要上传加密的独立包体数量与总大小，用于按字节权重精确切分进度区间
  const uniqueUploadSizes = new Map<string, number>();
  for (const asset of assets) {
    if (paths.get(asset.path) !== 2 || asset.skipUpload) continue;
    if (!uniqueUploadSizes.has(asset.path)) {
      uniqueUploadSizes.set(asset.path, Math.max(1, asset.file.size));
    }
  }
  const uniquePackageCount = uniqueUploadSizes.size;
  const totalUniqueBytes = Array.from(uniqueUploadSizes.values()).reduce((sum, n) => sum + n, 0);
  let consumedBytes = 0;
  let processedPackageIndex = 0;

  for (const asset of assets) {
    if (paths.get(asset.path) !== 2) continue;
    if (trials.some((trial) => trial.path === asset.path)) {
      throw new Error("V2 包体不能与试用包共用路径。");
    }
    if (!/^downloads\/[^/\\]+$/.test(asset.path)) {
      throw new Error("V2 包体必须位于 downloads 目录。");
    }
    if (!["quick_app", "watchface"].includes(restype) || manifest.ext?.pluginInstall) {
      throw new Error("该安装方式暂不支持 V2。");
    }
    let hash = asset.existingV2Hash;
    if (!asset.skipUpload) {
      let entry = registrations.get(asset.path);
      if (!entry) {
        if (!asset.file.size || asset.file.size > 32 * 1024 * 1024) {
          throw new Error("V2 包体不能为空或超过 32 MiB。");
        }
        const pkgSize = Math.max(1, asset.file.size);
        const startRatio = totalUniqueBytes > 0 ? consumedBytes / totalUniqueBytes : 0;
        const endRatio = totalUniqueBytes > 0 ? (consumedBytes + pkgSize) / totalUniqueBytes : 1;
        const sliceRange: [number, number] = [
          lerp(protectRange, startRatio),
          lerp(protectRange, endRatio),
        ];
        const pkgIndex = processedPackageIndex;
        processedPackageIndex += 1;
        consumedBytes += pkgSize;

        progress?.(
          `正在保护包体 ${asset.platformId}（${formatTransferBytes(asset.file.size)}）`,
        );

        const rawBuffer = await asset.file.arrayBuffer();
        const rawBytes = new Uint8Array(rawBuffer);
        const ctx: PackageSliceContext = {
          packageIndex: pkgIndex,
          packageCount: uniquePackageCount,
          deviceLabel: asset.platformId,
          fileName: asset.file.name || asset.path,
          sliceRange,
          onTransferProgress: options?.onTransferProgress,
          progress,
          retryDelayMs,
        };

        let protectedPkg: { bytes: Uint8Array<ArrayBuffer>; hash: string; receipt: string };
        if (capabilities?.chunkedPublish) {
          const rawSha256 = toHex(await crypto.subtle.digest("SHA-256", rawBuffer));
          protectedPkg = await protectPackageChunked({
            id,
            kind: restype,
            rawBytes,
            rawSha256,
            serverMaxChunkBytes: capabilities.maxChunkBytes,
            ctx,
          });
        } else {
          protectedPkg = await protectPackageLegacy({
            id,
            kind: restype,
            rawBuffer,
            ctx,
          });
        }

        const itemPrefix =
          uniquePackageCount > 1 ? ` (${pkgIndex + 1}/${uniquePackageCount})` : "";
        options?.onTransferProgress?.({
          phase: "v2-verify",
          phaseProgress: 0.5,
          overallProgress: lerp(sliceRange, 0.97),
          label: `正在校验 V2 加密包体${itemPrefix}`,
          detail: `${asset.platformId} · ${asset.file.name || asset.path}`,
          currentItem: pkgIndex + 1,
          totalItems: uniquePackageCount,
        });

        const digest = new Uint8Array(
          await crypto.subtle.digest("SHA-256", protectedPkg.bytes),
        );
        if (
          !protectedPkg.bytes.length ||
          !protectedPkg.receipt ||
          toHex(digest) !== protectedPkg.hash
        ) {
          throw new Error("V2 包体校验失败，已停止发布。");
        }

        options?.onTransferProgress?.({
          phase: "v2-verify",
          phaseProgress: 1,
          overallProgress: sliceRange[1],
          label: `V2 包体保护完成${itemPrefix}`,
          detail: `${asset.platformId} · ${formatTransferBytes(protectedPkg.bytes.byteLength)}`,
          currentItem: pkgIndex + 1,
          totalItems: uniquePackageCount,
        });
        progress?.(
          `包体保护完成 ${asset.platformId}（${formatTransferBytes(protectedPkg.bytes.byteLength)}，SHA-256 ${protectedPkg.hash.slice(0, 8)}）`,
        );

        entry = {
          file: new File([protectedPkg.bytes], asset.file.name),
          devices: [],
          hash: protectedPkg.hash,
          receipt: protectedPkg.receipt,
        };
        registrations.set(asset.path, entry);
      }
      entry.devices.push(asset.platformId);
      asset.file = entry.file;
      hash = entry.hash;
    }
    if (!hash || !/^[a-f0-9]{64}$/.test(hash)) {
      throw new Error("请重新选择原包后再迁移至 V2。");
    }
    manifest.downloads[asset.platformId].sha256 = hash;
    markers[asset.platformId] = hash;
  }

  const previous = manifest.ext?.resourceCryptoV2;
  if (previous) delete manifest.ext.resourceCryptoV2;
  if (Object.keys(markers).length) {
    manifest.ext ??= {};
    manifest.ext.enableAstroBoxCreatorFeatures = true;
    manifest.ext.resourceCryptoV2 = markers;
  }

  return {
    json: previous || Object.keys(markers).length ? JSON.stringify(manifest, null, 2) : json,
    hasProtectedUploads: registrations.size > 0,
    async register(repo: { owner: string; name: string }, commitSha: string) {
      const items = Array.from(registrations.values());
      for (let i = 0; i < items.length; i++) {
        const { devices, hash, receipt } = items[i]!;
        const startRatio = items.length > 0 ? i / items.length : 0;
        const endRatio = items.length > 0 ? (i + 1) / items.length : 1;
        const itemPrefix = items.length > 1 ? ` (${i + 1}/${items.length})` : "";
        progress?.(`正在登记 V2 包体${itemPrefix}`);
        options?.onTransferProgress?.({
          phase: "v2-register",
          phaseProgress: startRatio,
          overallProgress: lerp(registerRange, startRatio),
          label: `正在登记 V2 加密凭据${itemPrefix}`,
          detail: devices.join("、"),
          currentItem: i + 1,
          totalItems: items.length,
          indeterminatePulse: true,
        });
        await sendApiRequest("/resource/v2/register", "POST", undefined, {
          id,
          devices,
          hash,
          receipt,
          repoOwner: repo.owner,
          repoName: repo.name,
          commitSha,
        });
        options?.onTransferProgress?.({
          phase: "v2-register",
          phaseProgress: endRatio,
          overallProgress: lerp(registerRange, endRatio),
          label: `V2 加密凭据登记完成${itemPrefix}`,
          detail: devices.join("、"),
          currentItem: i + 1,
          totalItems: items.length,
        });
      }
    },
  };
}
