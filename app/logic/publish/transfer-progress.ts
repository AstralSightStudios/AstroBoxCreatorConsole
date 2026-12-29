export type PublishTransferPhase =
  | "preparing"
  | "v2-upload"
  | "v2-encrypt"
  | "v2-download"
  | "v2-verify"
  | "github-upload"
  | "v2-register"
  | "finalizing"
  | "done";

export interface PublishTransferProgress {
  phase: PublishTransferPhase;
  /** 整体单调递增进度，范围 [0, 1] */
  overallProgress: number;
  /** 当前阶段进度，范围 [0, 1] */
  phaseProgress: number;
  /** 主阶段标题 */
  label: string;
  /** 次级说明（文件名、设备名、重试状态等） */
  detail?: string;
  /** 当前传输字节数（上传/下载阶段提供） */
  loadedBytes?: number;
  /** 当前传输总字节数（上传/下载阶段提供） */
  totalBytes?: number;
  /** 平滑估算速率（B/s） */
  bytesPerSecond?: number;
  /** 当前处理序号（如第 1 个包 / 第 3 个文件） */
  currentItem?: number;
  /** 当前阶段总项数 */
  totalItems?: number;
  /** 当前阶段是否处于服务端异步等待（用于进度条微弱光效提示活跃） */
  indeterminatePulse?: boolean;
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

/**
 * 按包体大小自适应选择 V2 上传分片大小：
 * 既避免小包（如 150 KiB 表盘）单片瞬间跳满 100% 闪现，也避免 32 MiB 大包请求过多。
 */
export function resolveV2ChunkSize(
  totalBytes: number,
  serverMaxChunkBytes = 512 * 1024,
): number {
  const maxChunk = Math.max(
    16 * 1024,
    Math.min(512 * 1024, Math.floor(serverMaxChunkBytes || 512 * 1024)),
  );
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) return Math.min(64 * 1024, maxChunk);

  let target: number;
  if (totalBytes <= 64 * 1024) {
    target = Math.max(16 * 1024, Math.ceil(totalBytes / 4));
  } else if (totalBytes <= 256 * 1024) {
    target = 64 * 1024;
  } else if (totalBytes <= 1024 * 1024) {
    target = 128 * 1024;
  } else if (totalBytes <= 4 * 1024 * 1024) {
    target = 256 * 1024;
  } else {
    target = 512 * 1024;
  }
  return Math.min(maxChunk, Math.max(16 * 1024, Math.min(target, totalBytes)));
}

/** 与服务端 v2-kms.ts 保持一致：ABX2 24 字节头 + 每 64 KiB 分块 16 字节 GCM tag。 */
export function estimateV2EncryptedBytes(rawBytes: number): number {
  if (!Number.isFinite(rawBytes) || rawBytes <= 0) return 0;
  return rawBytes + 24 + 16 * Math.ceil(rawBytes / 65536);
}

/** 旧版 JSON /resource/v2/publish 响应体估算大小（用于无 Content-Length 时平滑下载进度）。 */
export function estimateLegacyV2ResponseBytes(rawBytes: number): number {
  const encryptedBytes = estimateV2EncryptedBytes(rawBytes);
  return Math.ceil(encryptedBytes / 3) * 4 + 180;
}

export function formatTransferBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "-";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatTransferSpeed(bytesPerSecond?: number): string {
  if (!bytesPerSecond || !Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) {
    return "";
  }
  if (bytesPerSecond < 1024) return `${Math.round(bytesPerSecond)} B/s`;
  if (bytesPerSecond < 1024 * 1024) return `${(bytesPerSecond / 1024).toFixed(1)} KB/s`;
  return `${(bytesPerSecond / (1024 * 1024)).toFixed(2)} MB/s`;
}

/**
 * EWMA 速率估算器：避免分片边界或瞬时突发造成速度剧烈抖动。
 */
export function createSpeedTracker(nowFn: () => number = () => Date.now()) {
  let lastLoaded = 0;
  let lastTime = nowFn();
  let smoothedBps = 0;

  return {
    reset(initialLoaded = 0) {
      lastLoaded = Math.max(0, initialLoaded);
      lastTime = nowFn();
      smoothedBps = 0;
    },
    sample(loaded: number): number | undefined {
      const now = nowFn();
      const dtMs = now - lastTime;
      const dBytes = loaded - lastLoaded;
      if (dBytes <= 0) {
        return smoothedBps > 0 ? smoothedBps : undefined;
      }
      if (dtMs >= 120) {
        const instant = (dBytes * 1000) / dtMs;
        smoothedBps = smoothedBps > 0 ? smoothedBps * 0.65 + instant * 0.35 : instant;
        lastLoaded = loaded;
        lastTime = now;
      }
      return smoothedBps > 0 ? smoothedBps : undefined;
    },
  };
}

/**
 * 整体发布进度协调器：
 * - 将整个发布流程映射到 [0, 1]，确保整体进度严格单调不回退；
 * - 对高频字节事件按 minEmitIntervalMs 节流，阶段切换/完成事件立即发出。
 */
export function createPublishProgressEmitter(
  sink?: (progress: PublishTransferProgress) => void,
  options?: { minEmitIntervalMs?: number; nowFn?: () => number },
) {
  const minInterval = options?.minEmitIntervalMs ?? 60;
  const nowFn = options?.nowFn ?? (() => Date.now());
  let maxOverall = 0;
  let lastEmitAt = 0;
  let lastPhase: PublishTransferPhase | null = null;
  let lastLabel = "";

  return {
    emit(
      next: Omit<PublishTransferProgress, "overallProgress"> & { overallProgress: number },
      force = false,
    ) {
      if (!sink) return;
      const overall = Math.max(maxOverall, clamp01(next.overallProgress));
      const now = nowFn();
      const phaseChanged = next.phase !== lastPhase || next.label !== lastLabel;
      const reachedEnd = overall >= 0.999 || next.phase === "done";
      if (!force && !phaseChanged && !reachedEnd && now - lastEmitAt < minInterval) {
        return;
      }
      maxOverall = overall;
      lastEmitAt = now;
      lastPhase = next.phase;
      lastLabel = next.label;
      sink({
        ...next,
        overallProgress: overall,
        phaseProgress: clamp01(next.phaseProgress),
      });
    },
    currentOverall(): number {
      return maxOverall;
    },
  };
}

export function yieldToPaint(): Promise<void> {
  if (typeof requestAnimationFrame === "function") {
    return new Promise((resolve) => requestAnimationFrame(() => resolve()));
  }
  return new Promise((resolve) => setTimeout(resolve, 0));
}
