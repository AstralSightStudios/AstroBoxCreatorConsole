import { sandbox } from "~/config/sandbox";
import { PUBLISH_CONFIG, buildRepoName } from "~/config/publish";
import { log } from "~/logic/logging";
import { maskValue } from "~/logic/logging/mask";
import { inspectPluginInstall } from "./plugin-install";
import { getRepoTopicsForResourceType } from "./resource-type";
import {
  createBlob,
  createCommit,
  createPullRequest,
  createTree,
  createUserRepo,
  getBranchHead,
  getGitTreeFiles,
  isGithubStatus,
  updateRef,
  uploadFileToRepo,
  validateRepoName,
  setRepoTopics,
  setRepoHomepage,
  type GitBlobRef,
  type RepoInfo,
  ensureBase64,
  ensureMainResourceBranch,
} from "./github-actions";
import { MAIN_RESOURCE_BRANCH, toMainResourceRepo } from "./branch";
import type {
  AssetDescriptor,
  DownloadAssetDescriptor,
  ManifestBuildResult,
} from "./manifest";
import { prepareProtectedUploads } from "./protected-upload";
import {
  clamp01,
  createPublishProgressEmitter,
  createSpeedTracker,
  type PublishTransferProgress,
} from "./transfer-progress";
import { encryptFileWithAes256Ecb } from "./encryption";
import { submitResourceCryptoInfo } from "~/api/astrobox/resource";
import { upsertExternalAuthorization } from "~/api/astrobox/order";
import {
  clearExternalAuthorizationDraft,
  listExternalAuthorizationDrafts,
} from "~/logic/publish/external-authorization-drafts";
import { replaceWatchfaceIdInPackage } from "./watchface-id";
import {
  readCrpackThemeId,
  rewriteCrpackCorona,
  validateCrpack,
} from "./crpack-validate";
import { readPackageVersion } from "./package-version";
import { inspectResourceI18n, localizedImagePaths } from "./resource-i18n";
import { toast } from "sonner";

interface UploadManifestRequest {
  manifest: ManifestBuildResult;
  itemId: string;
  itemName: string;
  description: string;
  token: string;
  repoNameOverride?: string;
  onProgress?: (message: string) => void;
  onTransferProgress?: (progress: PublishTransferProgress) => void;
}

// Draft previews can be incomplete. Enforce the installer contract at both upload boundaries.
function assertInstaller(manifest: { item?: { restype?: string }; ext?: unknown }) {
  if (manifest.item?.restype !== "other") return;
  const issues = inspectPluginInstall(manifest.ext, true).problems;
  if (issues.length) throw new Error(issues.join("；"));
  if (manifest.ext && typeof manifest.ext === "object" && "trialDownloads" in manifest.ext) {
    throw new Error("其它类型的试用由插件提供，请移除常规试用下载。");
  }
}

function manifestLocalizedPaths(ext: { i18n?: unknown } | undefined): string[] {
  const { translations, issues } = inspectResourceI18n(ext?.i18n);
  if (issues.length) throw new Error(issues.join("\n"));
  return localizedImagePaths(translations);
}

interface PreparedAsset {
  path: string;
  base64Content: string;
  size: number;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "-";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function prepareFileAsset(
  asset: AssetDescriptor,
): Promise<PreparedAsset | null> {
  if (asset.skipUpload || !asset.file) return null;
  const buffer = await asset.file.arrayBuffer();
  if (buffer.byteLength === 0) {
    throw new Error(`文件 ${asset.path} 内容为空，拒绝上传空文件。`);
  }
  return {
    path: asset.path,
    base64Content: ensureBase64(buffer),
    size: buffer.byteLength,
  };
}

async function prepareTextAsset(
  path: string,
  text: string,
): Promise<PreparedAsset> {
  return {
    path,
    base64Content: ensureBase64(text),
    size: new TextEncoder().encode(text).byteLength,
  };
}

/**
 * 仓库里一条路径只能有一个 blob，这里按路径去重。
 *
 * 多台设备共用同一个包体时，manifest 会给它们同一条路径（内容相同，覆盖也无害），
 * 但资产列表里仍是多份，逐份上传就是白建一次 blob、白白 base64 一遍大包。
 * `taken` 由调用方在整次发布内共享，manifest 本体仍按设备逐条记录 file_name。
 */
async function prepareFileAssets(
  assets: AssetDescriptor[],
  taken: Set<string>,
): Promise<PreparedAsset[]> {
  const prepared: PreparedAsset[] = [];
  for (const asset of assets) {
    if (taken.has(asset.path)) continue;
    const item = await prepareFileAsset(asset);
    if (!item) continue;
    taken.add(asset.path);
    prepared.push(item);
  }
  return prepared;
}

async function applyWatchfaceId(
  assets: DownloadAssetDescriptor[],
  id: string,
  onProgress?: (message: string) => void,
) {
  // 按路径复用：路径就是仓库里 blob 的身份。多台设备共用同一个包体时各行路径
  // 相同（草稿恢复后 File 对象不同，但字节一致），按 File 复用会白做一遍。
  const files = new Map<string, File>();
  for (const asset of assets) {
    if (asset.skipUpload) continue;
    let updated = files.get(asset.path);
    if (!updated) {
      const info = await readPackageVersion(asset.file);
      if (info.identity === id) {
        // 导入时已按资源 ID 改写过了，原样上传。
        updated = asset.file;
      } else {
        onProgress?.(`写入表盘 ID ${id}：${asset.path}`);
        updated = await replaceWatchfaceIdInPackage(asset.file, id);
      }
      files.set(asset.path, updated);
    }
    asset.file = updated;
  }
}

/**
 * 改写 CRPack 包内 `corona.json` 的 themeId。
 *
 * 顺序要点：先按包内原 themeId 做结构校验（放行「格式合法但与资源 id 不同」的
 * 情况，这正是要改写的），改写后再按目标 id 复验——themeId 变长会推高每条 TSV
 * 规则的开销，可能从「不超」变成「超」。
 *
 * 正常路径下包内 themeId 在导入时就已改成资源 ID（new.tsx
 * validateSelectedPackage），这里只在两者仍不一致时兜底改写——例如创作者
 * 导入包体之后才改资源 ID。兜底改写不再弹提示：那属于创作者主动改 ID，
 * 且发布流程本身会展示包体路径。
 */
async function applyResPackThemeId(
  assets: DownloadAssetDescriptor[],
  themeId: string,
  onProgress?: (message: string) => void,
) {
  // 同 applyWatchfaceId：按路径复用，避免共用包体被重复改写校验。
  const files = new Map<string, File>();
  for (const asset of assets) {
    if (asset.skipUpload) continue;
    let updated = files.get(asset.path);
    if (!updated) {
      const bytes = new Uint8Array(await asset.file.arrayBuffer());
      const original = readCrpackThemeId(bytes);
      // 结构校验按包内原 themeId 判定，themeId 不一致不算错，那正是要改的。
      const gate = original && validateCrpack(bytes, original).length === 0 ? original : undefined;
      const structural = validateCrpack(bytes, gate);
      if (structural.length > 0) {
        throw new Error(`资源包 ${asset.path} 校验未通过：\n${structural.join("\n")}`);
      }

      if (original === themeId) {
        // 导入时已按资源 ID 改写过了，原样上传：再压一次会产生与行内不同的
        // 字节，商店侧算出的 sha256 与创作者本地看到的包对不上。
        updated = asset.file;
      } else {
        onProgress?.(`写入资源包 themeId ${themeId}：${asset.path}`);
        const rewritten = rewriteCrpackCorona(bytes, { themeId });
        const after = validateCrpack(rewritten, themeId);
        if (after.length > 0) {
          throw new Error(
            `资源包 ${asset.path} 写入 themeId「${themeId}」后校验未通过：\n${after.join("\n")}`,
          );
        }
        updated = new File([rewritten as BlobPart], asset.file.name, {
          type: asset.file.type || "application/octet-stream",
          lastModified: asset.file.lastModified,
        });
      }
      files.set(asset.path, updated);
    }
    asset.file = updated;
  }
}

async function encryptDownloadAssets(
  downloadAssets: DownloadAssetDescriptor[],
  onProgress?: (message: string) => void,
): Promise<Map<string, { hash: string; key: string }>> {
  const encryptionInfoMap = new Map<string, { hash: string; key: string }>();
  const encryptedByPath = new Map<
    string,
    {
      encryptedFile: File;
      hash: string;
      key: string;
      sizeBefore: number;
      sizeAfter: number;
      platformIds: string[];
    }
  >();

  for (const asset of downloadAssets) {
    if (asset.skipUpload || !asset.encryptOnUpload || asset.cryptoVersion === 2) continue;

    const packageKey = asset.path.trim();
    const cached = encryptedByPath.get(packageKey);
    if (cached) {
      asset.file = cached.encryptedFile;
      cached.platformIds.push(asset.platformId);
      encryptionInfoMap.set(asset.platformId, {
        hash: cached.hash,
        key: cached.key,
      });
      onProgress?.(
        `复用加密包体 ${asset.platformId}：${packageKey}，hash ${cached.hash.slice(0, 12)}…`,
      );
      continue;
    }

    onProgress?.(`加密包体 ${asset.platformId}（AES-256-ECB）`);
    const originalSize = asset.file.size;
    const encrypted = await encryptFileWithAes256Ecb(asset.file);
    if (!encrypted.encryptedFile || encrypted.encryptedFile.size === 0) {
      throw new Error(
        `设备 ${asset.platformId} 加密失败：输出文件为空。原始文件不会被上传。`,
      );
    }

    asset.file = encrypted.encryptedFile;
    encryptionInfoMap.set(asset.platformId, {
      hash: encrypted.encryptedHash,
      key: encrypted.keyBase64,
    });
    encryptedByPath.set(packageKey, {
      encryptedFile: encrypted.encryptedFile,
      hash: encrypted.encryptedHash,
      key: encrypted.keyBase64,
      sizeBefore: originalSize,
      sizeAfter: encrypted.encryptedFile.size,
      platformIds: [asset.platformId],
    });
    onProgress?.(
      `已加密 ${asset.platformId}：${originalSize} → ${encrypted.encryptedFile.size} 字节`,
    );
    // 密钥经脱敏后随事件落盘（前4后4），完整密钥只提交给服务端，绝不入日志。
    log.info("publish/encrypt", `包体加密完成 ${asset.platformId}`, {
      data: {
        platformId: asset.platformId,
        path: packageKey,
        sizeBefore: originalSize,
        sizeAfter: encrypted.encryptedFile.size,
        sha256: encrypted.encryptedHash,
        keyMasked: maskValue(encrypted.keyBase64),
      },
    });
  }

  return encryptionInfoMap;
}

function isEmptyRepoError(error: unknown): boolean {
  // Empty repo: GitHub returns 404 (branch not found) or 409 ("Git Repository is empty")
  return isGithubStatus(error, 404, 409);
}

/** Append `wallpaper/wallpaper.json` + its assets to the upload list. */
async function appendWallpaperAssets(
  allAssets: PreparedAsset[],
  manifest: ManifestBuildResult,
  onProgress?: (msg: string) => void,
) {
  if (!manifest.wallpaperConfigJson) return;
  allAssets.push(
    await prepareTextAsset(
      manifest.wallpaperConfigPath || "wallpaper/wallpaper.json",
      manifest.wallpaperConfigJson,
    ),
  );
  for (const asset of manifest.wallpaperAssets) {
    if (asset.skipUpload) continue;
    const prepared = await prepareFileAsset(asset);
    if (prepared) allAssets.push(prepared);
  }
  onProgress?.(
    `壁纸配置与 ${manifest.wallpaperAssets.length} 个素材文件已加入上传队列`,
  );
}

interface BatchUploadProgressHooks {
  emit: (progress: PublishTransferProgress, force?: boolean) => void;
  range: [number, number];
}

function lerpRange(range: [number, number], fraction: number): number {
  return range[0] + (range[1] - range[0]) * clamp01(fraction);
}

/**
 * Resolve all assets to base64, handle encryption pre-processing,
 * then upload everything in a single Git Data API commit.
 */
async function batchUpload(
  repo: RepoInfo,
  allAssets: PreparedAsset[],
  message: string,
  token: string,
  localizedPaths: string[],
  onProgress?: (msg: string) => void,
  transfer?: BatchUploadProgressHooks,
): Promise<string> {
  const validAssets = allAssets.filter(Boolean) as PreparedAsset[];
  if (validAssets.length === 0) return "";
  const totalBytesAll = validAssets.reduce((sum, asset) => sum + asset.size, 0);

  // 1. Get current branch head — MUST happen before blob creation
  //    because GitHub Git Data API requires at least one commit to exist.
  onProgress?.("获取仓库状态...");
  transfer?.emit({
    phase: "github-upload",
    phaseProgress: 0.02,
    overallProgress: lerpRange(transfer.range, 0.02),
    label: "正在连接 GitHub 仓库",
    detail: `${repo.owner}/${repo.name}`,
    loadedBytes: 0,
    totalBytes: totalBytesAll,
    currentItem: 0,
    totalItems: validAssets.length,
  });
  let parentCommitSha: string;
  let baseTreeSha: string;
  let isEmptyRepo = false;
  try {
    const head = await getBranchHead(repo, token);
    parentCommitSha = head.commitSha;
    baseTreeSha = head.treeSha;
  } catch (error) {
    if (!isEmptyRepoError(error)) {
      throw error;
    }
    isEmptyRepo = true;
    parentCommitSha = "";
    baseTreeSha = "";
  }

  // Localized images must be uploaded in this batch or already present in its base tree.
  if (localizedPaths.length > 0) {
    const uploadingPaths = new Set(validAssets.map(({ path }) => path));
    const existingPaths = localizedPaths.filter((path) => !uploadingPaths.has(path));
    if (existingPaths.length > 0) {
      const tree = isEmptyRepo ? undefined : await getGitTreeFiles(repo, baseTreeSha, token);
      const missing = existingPaths.filter((path) => !tree?.paths.has(path));
      if (missing.length > 0) {
        const prefix = tree?.truncated ? "仓库文件树不完整，无法确认多语言图片" : "仓库中缺少多语言图片";
        throw new Error(`${prefix}：${missing.join("、")}`);
      }
    }
  }

  // 2. Handle empty repo: use Contents API for the first file to initialize the repo,
  //    then Git Data API for the rest.
  if (isEmptyRepo) {
    onProgress?.("仓库为空，使用 Contents API 初始化...");
    const firstAsset = validAssets[0];
    const remainingAssets = validAssets.slice(1);
    const firstWeight =
      totalBytesAll > 0 ? (firstAsset.size / totalBytesAll) * 0.88 : 0.2;
    const initSpeed = createSpeedTracker();

    // Upload first file via Contents API (creates initial commit automatically)
    await uploadFileToRepo({
      token,
      repo,
      path: firstAsset.path,
      content: firstAsset.base64Content,
      message: `init: initialize repository with ${firstAsset.path}`,
      onUploadProgress: (loaded, total) => {
        if (!transfer) return;
        const fileRatio = total > 0 ? Math.min(0.95, clamp01(loaded / total)) : 0;
        const uploadedBytes = Math.round(firstAsset.size * fileRatio);
        transfer.emit({
          phase: "github-upload",
          phaseProgress: 0.03 + firstWeight * fileRatio,
          overallProgress: lerpRange(transfer.range, 0.03 + firstWeight * fileRatio),
          label: `正在初始化仓库并上传文件 (1/${validAssets.length})`,
          detail: firstAsset.path,
          loadedBytes: uploadedBytes,
          totalBytes: totalBytesAll,
          bytesPerSecond: initSpeed.sample(uploadedBytes),
          currentItem: 1,
          totalItems: validAssets.length,
        });
      },
    });

    if (remainingAssets.length === 0) {
      transfer?.emit({
        phase: "github-upload",
        phaseProgress: 1,
        overallProgress: transfer.range[1],
        label: "仓库文件上传完成",
        loadedBytes: totalBytesAll,
        totalBytes: totalBytesAll,
        currentItem: 1,
        totalItems: 1,
      }, true);
      return ""; // Only one file, done
    }

    // Now the repo has a commit — proceed with Git Data API for remaining files
    onProgress?.(
      `仓库已初始化，批量上传剩余 ${remainingAssets.length} 个文件...`,
    );
    const head = await getBranchHead(repo, token);
    parentCommitSha = head.commitSha;
    baseTreeSha = head.treeSha;

    // Fall through to the normal Git Data API flow below with remaining assets
    return await batchUploadGitData(
      repo,
      remainingAssets,
      message,
      token,
      parentCommitSha,
      baseTreeSha,
      onProgress,
      transfer
        ? {
            emit: transfer.emit,
            range: [
              lerpRange(transfer.range, 0.03 + firstWeight),
              transfer.range[1],
            ],
            initialUploadedBytes: firstAsset.size,
            grandTotalBytes: totalBytesAll,
            initialCompletedCount: 1,
            grandTotalCount: validAssets.length,
          }
        : undefined,
    );
  }

  // 3. Non-empty repo: use Git Data API for all files
  onProgress?.(`批量上传 ${validAssets.length} 个文件 (Git Data API)...`);
  return await batchUploadGitData(
    repo,
    validAssets,
    message,
    token,
    parentCommitSha,
    baseTreeSha,
    onProgress,
    transfer
      ? {
          emit: transfer.emit,
          range: transfer.range,
          initialUploadedBytes: 0,
          grandTotalBytes: totalBytesAll,
          initialCompletedCount: 0,
          grandTotalCount: validAssets.length,
        }
      : undefined,
  );
}

/**
 * Git Data API batch upload (blobs → tree → commit → update ref).
 * Requires a non-empty repo with at least one existing commit.
 */
async function batchUploadGitData(
  repo: RepoInfo,
  assets: PreparedAsset[],
  message: string,
  token: string,
  parentCommitSha: string,
  baseTreeSha: string,
  onProgress?: (msg: string) => void,
  transfer?: BatchUploadProgressHooks & {
    initialUploadedBytes: number;
    grandTotalBytes: number;
    initialCompletedCount: number;
    grandTotalCount: number;
  },
): Promise<string> {
  // 1. Create blobs with low concurrency. GitHub 明确要求写请求避免并发，
  //    高并发 POST /git/blobs 会触发二级速率限制（secondary rate limit）。
  const totalBytes = assets.reduce((sum, asset) => sum + asset.size, 0);
  const grandTotalBytes = Math.max(1, transfer?.grandTotalBytes ?? totalBytes);
  const grandTotalCount = transfer?.grandTotalCount ?? assets.length;
  onProgress?.(
    `创建 ${assets.length} 个文件的 blob（共 ${formatBytes(totalBytes)}）...`,
  );
  const BLOB_CONCURRENCY = 2;
  const blobRefs: GitBlobRef[] = new Array(assets.length);
  const inFlightBytes = new Map<number, number>();
  const uploadSpeed = createSpeedTracker();
  let completedBytes = transfer?.initialUploadedBytes ?? 0;
  let nextIndex = 0;
  let completed = 0;
  let activePath = assets[0]?.path ?? "";

  const emitBlobTransfer = (force = false) => {
    if (!transfer) return;
    let inFlight = 0;
    for (const value of inFlightBytes.values()) inFlight += value;
    const aggregateLoaded = Math.min(grandTotalBytes, completedBytes + inFlight);
    const localLoaded = Math.max(0, aggregateLoaded - transfer.initialUploadedBytes);
    const localRatio = totalBytes > 0 ? clamp01(localLoaded / totalBytes) : 1;
    // 0 ~ 0.90 给 blob 上传，0.90 ~ 1.0 给 tree / commit / ref
    const phaseProgress = 0.02 + localRatio * 0.88;
    const doneCount = transfer.initialCompletedCount + completed;
    const displayCount = Math.min(grandTotalCount, doneCount + (inFlightBytes.size > 0 ? 1 : 0));
    transfer.emit(
      {
        phase: "github-upload",
        phaseProgress,
        overallProgress: lerpRange(transfer.range, phaseProgress),
        label: `正在上传文件至 GitHub 仓库 (${displayCount}/${grandTotalCount})`,
        detail: activePath,
        loadedBytes: aggregateLoaded,
        totalBytes: grandTotalBytes,
        bytesPerSecond: uploadSpeed.sample(aggregateLoaded),
        currentItem: displayCount,
        totalItems: grandTotalCount,
      },
      force,
    );
  };

  emitBlobTransfer(true);

  const worker = async () => {
    while (true) {
      const i = nextIndex++;
      if (i >= assets.length) return;
      const current = assets[i]!;
      activePath = current.path;
      inFlightBytes.set(i, 0);
      emitBlobTransfer();
      let receivedXhrProgress = false;
      const startedAt = Date.now();
      // 嵌入 AstroBox 模式走宿主代理时无 XHR 字节事件；超过 600ms 未收到事件则启用平滑渐进估算（封顶单片 85%），避免进度条静止
      const fallbackTimer = transfer
        ? setInterval(() => {
            if (receivedXhrProgress) return;
            const elapsedSec = (Date.now() - startedAt) / 1000;
            if (elapsedSec < 0.6) return;
            const estRatio = 0.85 * (1 - Math.exp(-(elapsedSec - 0.5) / 6));
            inFlightBytes.set(i, Math.round(current.size * estRatio));
            activePath = current.path;
            emitBlobTransfer();
          }, 250)
        : null;
      let sha: string;
      try {
        sha = await createBlob(
          repo,
          current.base64Content,
          token,
          (loaded, total) => {
            receivedXhrProgress = true;
            const ratio = total > 0 ? Math.min(0.95, clamp01(loaded / total)) : 0;
            inFlightBytes.set(i, Math.round(current.size * ratio));
            activePath = current.path;
            emitBlobTransfer();
          },
        );
      } finally {
        if (fallbackTimer) clearInterval(fallbackTimer);
      }
      inFlightBytes.delete(i);
      completedBytes += current.size;
      blobRefs[i] = {
        sha,
        path: current.path,
        mode: "100644",
        type: "blob",
      };
      completed++;
      onProgress?.(
        `已上传 blob ${completed}/${assets.length}（${current.path}，${formatBytes(current.size)}，${sha.slice(0, 7)}）`,
      );
      emitBlobTransfer(true);
    }
  };
  await Promise.all(
    Array.from(
      { length: Math.min(BLOB_CONCURRENCY, assets.length) },
      () => worker(),
    ),
  );

  // 2. Create tree
  onProgress?.("创建 tree...");
  transfer?.emit(
    {
      phase: "github-upload",
      phaseProgress: 0.92,
      overallProgress: lerpRange(transfer.range, 0.92),
      label: "正在提交仓库文件树...",
      detail: `${assets.length} 个文件`,
      loadedBytes: grandTotalBytes,
      totalBytes: grandTotalBytes,
      currentItem: grandTotalCount,
      totalItems: grandTotalCount,
      indeterminatePulse: true,
    },
    true,
  );
  const treeSha = await createTree(repo, baseTreeSha, blobRefs, token);

  // 3. Create commit
  onProgress?.("创建 commit...");
  transfer?.emit(
    {
      phase: "github-upload",
      phaseProgress: 0.96,
      overallProgress: lerpRange(transfer.range, 0.96),
      label: "正在创建提交记录...",
      detail: `${repo.owner}/${repo.name}`,
      loadedBytes: grandTotalBytes,
      totalBytes: grandTotalBytes,
      currentItem: grandTotalCount,
      totalItems: grandTotalCount,
      indeterminatePulse: true,
    },
    true,
  );
  const commitSha = await createCommit(
    repo,
    message,
    treeSha,
    parentCommitSha,
    token,
  );

  // 4. Update ref
  onProgress?.("更新分支引用...");
  transfer?.emit(
    {
      phase: "github-upload",
      phaseProgress: 0.99,
      overallProgress: lerpRange(transfer.range, 0.99),
      label: "正在更新分支引用...",
      detail: commitSha.slice(0, 7),
      loadedBytes: grandTotalBytes,
      totalBytes: grandTotalBytes,
      currentItem: grandTotalCount,
      totalItems: grandTotalCount,
      indeterminatePulse: true,
    },
    true,
  );
  await updateRef(repo, commitSha, token);
  onProgress?.(
    `提交完成：${commitSha.slice(0, 7)}（${assets.length} 个文件，共 ${formatBytes(totalBytes)}）`,
  );
  transfer?.emit(
    {
      phase: "github-upload",
      phaseProgress: 1,
      overallProgress: transfer.range[1],
      label: "仓库文件提交完成",
      detail: `${commitSha.slice(0, 7)} · ${formatBytes(totalBytes)}`,
      loadedBytes: grandTotalBytes,
      totalBytes: grandTotalBytes,
      currentItem: grandTotalCount,
      totalItems: grandTotalCount,
    },
    true,
  );

  return commitSha;
}

function checkResourceTarget(name: string) {
  if (sandbox !== /^astrobox-sandbox-/i.test(name)) {
    throw new Error("测试资源须使用 astrobox-sandbox- 前缀的独立仓库，正式资源不能使用此前缀。");
  }
}

export async function uploadManifestAndAssets({
  manifest,
  itemId,
  itemName,
  description,
  token,
  repoNameOverride,
  onProgress,
  onTransferProgress,
}: UploadManifestRequest): Promise<RepoInfo & { commitSha: string }> {
  const emitter = createPublishProgressEmitter(onTransferProgress);
  const parsedManifest = JSON.parse(manifest.manifestJson) as {
    item?: { id?: string; restype?: string };
    ext?: { i18n?: unknown };
  };
  assertInstaller(parsedManifest);
  const localizedPaths = manifestLocalizedPaths(parsedManifest.ext);
  const repoName =
    repoNameOverride || buildRepoName(itemId || itemName || "resource");

  checkResourceTarget(repoName);
  if (repoNameOverride) {
    const nameError = validateRepoName(repoNameOverride);
    if (nameError) {
      throw new Error(`自定义仓库名无效：${nameError}`);
    }
  }

  const hasV2Uploads = manifest.downloadAssets.some(
    (asset) => asset.encryptOnUpload && asset.cryptoVersion === 2 && !asset.skipUpload,
  );
  const protectRange: [number, number] = hasV2Uploads ? [0.06, 0.56] : [0.06, 0.06];
  const githubRange: [number, number] = hasV2Uploads ? [0.58, 0.92] : [0.1, 0.94];
  const registerRange: [number, number] = hasV2Uploads ? [0.92, 0.99] : [0.94, 0.99];

  emitter.emit(
    {
      phase: "preparing",
      phaseProgress: 0.2,
      overallProgress: 0.02,
      label: `正在创建发布仓库 ${repoName}`,
      indeterminatePulse: true,
    },
    true,
  );
  onProgress?.(`创建仓库 ${repoName}`);
  const repo = await createUserRepo(
    repoName,
    `AstroBox resource of ${itemName}`,
    token,
  );
  const normalizedRepo: RepoInfo = toMainResourceRepo({
    owner: repo.owner,
    name: repo.name,
    branch: repo.branch,
    htmlUrl: repo.htmlUrl,
  });
  await ensureMainResourceBranch(normalizedRepo, token);

  // Set repository topics based on resource type
  const resourceTopics = sandbox ? ["astrobox-sandbox"] : getRepoTopicsForResourceType(parsedManifest.item?.restype);
  try {
    await setRepoTopics(normalizedRepo, resourceTopics, token);
    log.info("publish/topics", `仓库 topics 已设置: ${resourceTopics.join(", ")}`, {
      data: { repo: `${normalizedRepo.owner}/${normalizedRepo.name}`, topics: resourceTopics, restype: parsedManifest.item?.restype },
    });
  } catch (error) {
    log.warn("publish/topics", `设置仓库 topics 失败（不阻塞流程）: ${String(error)}`, {
      data: { repo: `${normalizedRepo.owner}/${normalizedRepo.name}` },
    });
  }

  // Set repository homepage (Website URL in GitHub About section)
  const resourceId = parsedManifest.item?.id?.trim();
  if (!sandbox && resourceId) {
    const homepage = `https://abox.run/open?source=resv2&id=${encodeURIComponent(resourceId)}&provider=OfficialV2`;
    try {
      await setRepoHomepage(normalizedRepo, homepage, token);
      log.info("publish/homepage", `仓库 homepage 已设置: ${homepage}`, {
        data: { repo: `${normalizedRepo.owner}/${normalizedRepo.name}`, homepage },
      });
    } catch (error) {
      log.warn("publish/homepage", `设置仓库 homepage 失败（不阻塞流程）: ${String(error)}`, {
        data: { repo: `${normalizedRepo.owner}/${normalizedRepo.name}` },
      });
    }
  }

  const downloadAssets = manifest.downloadAssets.map((asset) => ({ ...asset }));
  const trialDownloadAssets = manifest.trialDownloadAssets.map((asset) => ({ ...asset }));
  if (parsedManifest.item?.restype === "watchface") {
    await applyWatchfaceId(downloadAssets, itemId.trim(), onProgress);
    await applyWatchfaceId(trialDownloadAssets, itemId.trim(), onProgress);
  }
  if (parsedManifest.item?.restype === "res_pack") {
    // 不做归一化：表单已校验过格式，这里必须原样使用，
    // 否则 CSV id 与包内 themeId 会悄悄分叉。
    const themeId = itemId.trim();
    // 必须早于 encryptDownloadAssets：商店侧 sha256 是从改写后的包体算的。
    await applyResPackThemeId(downloadAssets, themeId, onProgress);
    await applyResPackThemeId(trialDownloadAssets, themeId, onProgress);
  }
  const protectedUploads = await prepareProtectedUploads(
    manifest.manifestJson,
    downloadAssets,
    onProgress,
    trialDownloadAssets,
    {
      protectRange,
      registerRange,
      onTransferProgress: (p) => emitter.emit(p),
    },
  );
  const encryptionInfoMap = await encryptDownloadAssets(downloadAssets, onProgress);

  // --- Prepare all assets as base64 ---
  onProgress?.("准备文件...");
  emitter.emit(
    {
      phase: "preparing",
      phaseProgress: 0.85,
      overallProgress: hasV2Uploads ? 0.57 : 0.08,
      label: "正在打包并校验待上传文件...",
      indeterminatePulse: true,
    },
    true,
  );
  const allAssets: PreparedAsset[] = [];
  const takenPaths = new Set<string>();

  allAssets.push(
    ...(await prepareFileAssets(manifest.previewAssets, takenPaths)),
    ...(await prepareFileAssets(manifest.localizedAssets ?? [], takenPaths)),
    ...(await prepareFileAssets(manifest.seriesItemAssets ?? [], takenPaths)),
  );

  if (manifest.iconAsset) {
    allAssets.push(
      ...(await prepareFileAssets([manifest.iconAsset], takenPaths)),
    );
  }

  if (manifest.coverAsset) {
    allAssets.push(
      ...(await prepareFileAssets([manifest.coverAsset], takenPaths)),
    );
  }

  allAssets.push(
    await prepareTextAsset(
      PUBLISH_CONFIG.manifestFileName,
      protectedUploads.json,
    ),
  );

  allAssets.push(...(await prepareFileAssets(downloadAssets, takenPaths)));
  allAssets.push(...(await prepareFileAssets(trialDownloadAssets, takenPaths)));

  await appendWallpaperAssets(allAssets, manifest, onProgress);

  // --- Single commit upload ---
  onProgress?.(`批量上传 ${allAssets.length} 个文件...`);
  const commitSha = await batchUpload(
    normalizedRepo,
    allAssets,
    `publish: ${itemName || itemId || "resource"}`,
    token,
    localizedPaths,
    onProgress,
    {
      emit: (p, force) => emitter.emit(p, force),
      range: githubRange,
    },
  );

  // --- Submit encryption keys (after commit exists) ---
  for (const [platformId, info] of encryptionInfoMap) {
    onProgress?.(`提交加密密钥 ${platformId}`);
    try {
      await submitResourceCryptoInfo({
        id: itemId,
        deviceId: platformId,
        hash: info.hash,
        key: info.key,
        repoOwner: normalizedRepo.owner,
        repoName: normalizedRepo.name,
        commitSha,
      });
      log.info("publish/crypto", `加密信息已提交服务端 ${platformId}`, {
        data: {
          platformId,
          sha256: info.hash,
          keyMasked: maskValue(info.key),
          commitSha,
        },
      });
    } catch (error) {
      log.error("publish/crypto", `加密信息提交失败 ${platformId}: ${String(error)}`, {
        data: { platformId, keyMasked: maskValue(info.key), commitSha },
      });
      throw error;
    }
  }

  await protectedUploads.register(normalizedRepo, commitSha);
  await registerExternalAuthorizationDrafts(itemId, normalizedRepo, commitSha, onProgress);

  emitter.emit(
    {
      phase: "done",
      phaseProgress: 1,
      overallProgress: 1,
      label: "全部文件上传并登记完成",
      detail: `${normalizedRepo.owner}/${normalizedRepo.name} @ ${commitSha.slice(0, 7)}`,
    },
    true,
  );

  return { ...normalizedRepo, commitSha };
}

export async function upsertManifestAndAssets({
  manifest,
  repo,
  token,
  onProgress,
  onTransferProgress,
}: {
  manifest: ManifestBuildResult;
  repo: RepoInfo;
  token: string;
  onProgress?: (message: string) => void;
  onTransferProgress?: (progress: PublishTransferProgress) => void;
}): Promise<RepoInfo & { commitSha: string }> {
  const emitter = createPublishProgressEmitter(onTransferProgress);
  const parsedManifest = JSON.parse(manifest.manifestJson) as {
    item?: { id?: string; name?: string; restype?: string };
    ext?: { i18n?: unknown };
  };
  assertInstaller(parsedManifest);
  const localizedPaths = manifestLocalizedPaths(parsedManifest.ext);
  const itemId = parsedManifest.item?.id?.trim() || "";
  const itemName = parsedManifest.item?.name?.trim() || "";
  if (!itemId) {
    throw new Error("缺少资源 ID，无法保存加密文件密钥。");
  }
  checkResourceTarget(repo.name);
  const hasV2Uploads = manifest.downloadAssets.some(
    (asset) => asset.encryptOnUpload && asset.cryptoVersion === 2 && !asset.skipUpload,
  );
  const protectRange: [number, number] = hasV2Uploads ? [0.06, 0.56] : [0.06, 0.06];
  const githubRange: [number, number] = hasV2Uploads ? [0.58, 0.92] : [0.1, 0.94];
  const registerRange: [number, number] = hasV2Uploads ? [0.92, 0.99] : [0.94, 0.99];

  emitter.emit(
    {
      phase: "preparing",
      phaseProgress: 0.2,
      overallProgress: 0.02,
      label: `正在检查发布仓库 ${repo.owner}/${repo.name}`,
      indeterminatePulse: true,
    },
    true,
  );
  const targetRepo: RepoInfo = toMainResourceRepo({
    ...repo,
    branch: repo.branch || MAIN_RESOURCE_BRANCH,
  });
  await ensureMainResourceBranch(targetRepo, token);

  // Ensure repository topics are set based on resource type (idempotent - safe to call on update)
  const resourceTopics = sandbox ? ["astrobox-sandbox"] : getRepoTopicsForResourceType(parsedManifest.item?.restype);
  try {
    await setRepoTopics(targetRepo, resourceTopics, token);
    log.info("publish/topics", `仓库 topics 已确保: ${resourceTopics.join(", ")}`, {
      data: { repo: `${targetRepo.owner}/${targetRepo.name}`, topics: resourceTopics, restype: parsedManifest.item?.restype },
    });
  } catch (error) {
    log.warn("publish/topics", `设置仓库 topics 失败（不阻塞流程）: ${String(error)}`, {
      data: { repo: `${targetRepo.owner}/${targetRepo.name}` },
    });
  }

  // Ensure repository homepage is set (idempotent - safe to call on update)
  if (!sandbox && itemId) {
    const homepage = `https://abox.run/open?source=resv2&id=${encodeURIComponent(itemId)}&provider=OfficialV2`;
    try {
      await setRepoHomepage(targetRepo, homepage, token);
      log.info("publish/homepage", `仓库 homepage 已确保: ${homepage}`, {
        data: { repo: `${targetRepo.owner}/${targetRepo.name}`, homepage },
      });
    } catch (error) {
      log.warn("publish/homepage", `设置仓库 homepage 失败（不阻塞流程）: ${String(error)}`, {
        data: { repo: `${targetRepo.owner}/${targetRepo.name}` },
      });
    }
  }

  const downloadAssets = manifest.downloadAssets.map((asset) => ({ ...asset }));
  const trialDownloadAssets = manifest.trialDownloadAssets.map((asset) => ({ ...asset }));
  if (parsedManifest.item?.restype === "watchface") {
    await applyWatchfaceId(downloadAssets, itemId, onProgress);
    await applyWatchfaceId(trialDownloadAssets, itemId, onProgress);
  }
  if (parsedManifest.item?.restype === "res_pack") {
    // 不做归一化：表单已校验过格式，这里必须原样使用，
    // 否则 CSV id 与包内 themeId 会悄悄分叉。
    const themeId = itemId.trim();
    await applyResPackThemeId(downloadAssets, themeId, onProgress);
    await applyResPackThemeId(trialDownloadAssets, themeId, onProgress);
  }
  const protectedUploads = await prepareProtectedUploads(
    manifest.manifestJson,
    downloadAssets,
    onProgress,
    trialDownloadAssets,
    {
      protectRange,
      registerRange,
      onTransferProgress: (p) => emitter.emit(p),
    },
  );
  const encryptionInfoMap = await encryptDownloadAssets(downloadAssets, onProgress);

  // --- Prepare all assets ---
  onProgress?.("准备文件...");
  emitter.emit(
    {
      phase: "preparing",
      phaseProgress: 0.85,
      overallProgress: hasV2Uploads ? 0.57 : 0.08,
      label: "正在打包并校验待上传文件...",
      indeterminatePulse: true,
    },
    true,
  );
  const allAssets: PreparedAsset[] = [];

  for (const asset of manifest.previewAssets) {
    const prepared = await prepareFileAsset(asset);
    if (prepared) allAssets.push(prepared);
  }

  allAssets.push(
    ...(await prepareFileAssets(manifest.localizedAssets ?? [], new Set(allAssets.map(({ path }) => path)))),
    ...(await prepareFileAssets(
      (manifest.seriesItemAssets ?? []).filter((asset) => !asset.skipUpload),
      new Set(allAssets.map(({ path }) => path)),
    )),
  );

  if (manifest.iconAsset && !manifest.iconAsset.skipUpload) {
    const prepared = await prepareFileAsset(manifest.iconAsset);
    if (prepared) allAssets.push(prepared);
  }

  if (manifest.coverAsset && !manifest.coverAsset.skipUpload) {
    const prepared = await prepareFileAsset(manifest.coverAsset);
    if (prepared) allAssets.push(prepared);
  }

  allAssets.push(
    await prepareTextAsset(
      PUBLISH_CONFIG.manifestFileName,
      protectedUploads.json,
    ),
  );

  for (const asset of downloadAssets) {
    if (asset.skipUpload) continue;
    const prepared = await prepareFileAsset(asset);
    if (prepared) allAssets.push(prepared);
  }

  for (const asset of trialDownloadAssets) {
    if (asset.skipUpload) continue;
    const prepared = await prepareFileAsset(asset);
    if (prepared) allAssets.push(prepared);
  }

  await appendWallpaperAssets(allAssets, manifest, onProgress);

  // --- Single commit upload ---
  onProgress?.(`批量更新 ${allAssets.length} 个文件...`);
  const commitSha = await batchUpload(
    targetRepo,
    allAssets,
    `update: ${itemName || itemId || "resource"}`,
    token,
    localizedPaths,
    onProgress,
    {
      emit: (p, force) => emitter.emit(p, force),
      range: githubRange,
    },
  );

  // --- Submit encryption keys ---
  for (const [platformId, info] of encryptionInfoMap) {
    onProgress?.(`提交加密密钥 ${platformId}`);
    try {
      await submitResourceCryptoInfo({
        id: itemId,
        deviceId: platformId,
        hash: info.hash,
        key: info.key,
        repoOwner: targetRepo.owner,
        repoName: targetRepo.name,
        commitSha,
      });
      log.info("publish/crypto", `加密信息已提交服务端 ${platformId}`, {
        data: {
          platformId,
          sha256: info.hash,
          keyMasked: maskValue(info.key),
          commitSha,
        },
      });
    } catch (error) {
      log.error("publish/crypto", `加密信息提交失败 ${platformId}: ${String(error)}`, {
        data: { platformId, keyMasked: maskValue(info.key), commitSha },
      });
      throw error;
    }
  }

  await protectedUploads.register(targetRepo, commitSha);
  await registerExternalAuthorizationDrafts(itemId, targetRepo, commitSha, onProgress);

  emitter.emit(
    {
      phase: "done",
      phaseProgress: 1,
      overallProgress: 1,
      label: "仓库更新与登记完成",
      detail: `${targetRepo.owner}/${targetRepo.name} @ ${commitSha.slice(0, 7)}`,
    },
    true,
  );

  return { ...targetRepo, commitSha };
}

export async function submitPullRequest({
  repo,
  token,
  title,
  body,
}: {
  repo: RepoInfo;
  token: string;
  title: string;
  body?: string;
}) {
  return createPullRequest({
    token,
    baseOwner: PUBLISH_CONFIG.targetPrRepoOwner,
    baseRepo: PUBLISH_CONFIG.targetPrRepoName,
    baseBranch: PUBLISH_CONFIG.defaultBranch,
    headOwner: repo.owner,
    headRepo: repo.name,
    headBranch: repo.branch,
    title,
    body,
  });
}

export type { RepoInfo } from "./github-actions";

// 未上架资源在编辑器里暂存的自有网站授权配置，需要 commit 存在后带所有权证明登记。
// 登记失败直接抛出，让发布流程明确展示失败，而不是让作者误以为保护已生效。
async function registerExternalAuthorizationDrafts(
  itemId: string,
  repo: { owner: string; name: string },
  commitSha: string,
  onProgress?: (message: string) => void,
) {
  for (const draft of listExternalAuthorizationDrafts(itemId)) {
    onProgress?.(`登记自有网站授权 ${draft.deviceId}`);
    try {
      await upsertExternalAuthorization({
        ...draft,
        repoOwner: repo.owner,
        repoName: repo.name,
        commitSha,
      });
      clearExternalAuthorizationDraft(draft.resourceId, draft.deviceId);
      log.info("publish/external-auth", `自有网站授权已登记 ${draft.deviceId}`, {
        data: { deviceId: draft.deviceId, commitSha },
      });
    } catch (error) {
      log.error(
        "publish/external-auth",
        `自有网站授权登记失败 ${draft.deviceId}: ${String(error)}`,
        { data: { deviceId: draft.deviceId, commitSha } },
      );
      throw new Error(
        `自有网站授权登记失败（${draft.deviceId}）：${(error as Error)?.message || String(error)}`,
      );
    }
  }
}
