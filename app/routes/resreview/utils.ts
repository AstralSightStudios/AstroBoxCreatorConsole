import { inspectResourceI18n, localizedImagePaths } from "~/logic/publish/resource-i18n";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  approvePullRequest,
  compareCommits,
  createPullRequestComment,
  getCurrentGithubPermission,
  listReviewPullRequests,
  listPullRequestComments,
  listPullRequestFiles,
  listRepoFilesAtCommit,
  type GithubIssueComment,
  type GithubPullFile,
  type GithubPullRequest,
} from "~/api/github/pr-review";
import { PUBLISH_CONFIG } from "~/config/publish";
import {
  buildCcNoticeCheckTarget,
  type CcNoticeCheckTarget,
} from "~/logic/inbox/send";
import { MAIN_RESOURCE_BRANCH } from "~/logic/publish/branch";
import { getRepoFile, isGithubStatus } from "~/logic/publish/github-actions";
import {
  decodeCatalogContent,
  findCatalogEntryById,
  getFileContent,
  parseCatalogCsv,
  type CatalogEntry,
} from "~/logic/publish/catalog";
import { buildRawFileUrl } from "~/logic/publish/manifest-loader";
import type { ManifestV2 } from "~/logic/publish/manifest-loader";
import { type PrResourcePreview, type ResourcePackagePreview, CATALOG_CSV_HEADER } from "./types";
import {
  extractSubmissionPathFromFilePath,
  parseSubmissionCsv,
  parseSubmissionRequestJson,
  submissionCsvPath,
  submissionRequestPath,
  type SubmissionRequest,
} from "~/logic/publish/submission-protocol";
import { parseReviewCommentBody } from "./utils/comment";

export function isImagePath(path: string) {
  return /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i.test(path);
}

export function isVideoPath(path: string) {
  return /\.(mp4|webm|mov|m4v)$/i.test(path);
}

export function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * GitHub 不允许对自己的 PR 提交 Approve，此时返回 422，响应体 errors 为
 * `Review Can not approve your own pull request`。用于「批准并合入」流程在识别到
 * 自己审核自己的资源时跳过批准，直接合入。
 */
export function isSelfApproveError(error: unknown) {
  if (!isGithubStatus(error, 422)) return false;
  const body = (error as { body?: string }).body ?? "";
  return /approve your own/i.test(body);
}

/** 并发受限地执行异步任务，避免一次性打爆 GitHub API（限流/超时）。 */
export async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workerCount = Math.max(1, Math.min(limit, items.length));
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await run(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

export function makeNeedFixId() {
  return Math.random().toString(36).slice(2, 8);
}

/** 一条审核通知及其挂载的 GitHub 评论。 */
export interface CcNoticeTargetPlan {
  target: CcNoticeCheckTarget;
  commentId: number;
}

/**
 * 按 PR 时间线推导需要检测送达状态的审核通知。
 * 只有能落到具体评论上的通知才需要检测（状态与重发入口都挂在评论上）：
 * - 每条 NEEDFIX 评论 → 一条 review-changes-requested（按 tagId 区分）
 * - 最新一条 CLOSE / REFUSE 标签评论 → review-closed / review-refused（无 tagId）
 *
 * review-approved 不在此列：它是合入时发出的 PR 级通知，既没有对应评论，
 * 发送时 PR 已合入且审核者会跳离详情页，没有可挂载状态的位置。它失败时由
 * logic/inbox/use-inbox 的 flushCcNoticeQueue 在启动/切回前台时自动补发。
 */
export function buildCcNoticeCheckPlan(
  prNumber: number,
  comments: GithubIssueComment[],
): {
  targets: CcNoticeCheckTarget[];
  commentIdByKey: Record<string, number>;
} {
  const planned: CcNoticeTargetPlan[] = [];
  const latestByTagType: Record<string, GithubIssueComment> = {};

  for (const comment of comments) {
    // 没有评论 ID 就无法把状态回填到评论上，这类评论不参与检测。
    if (typeof comment.id !== "number") continue;
    const parsed = parseReviewCommentBody(comment.body || "");
    if (parsed.tagType === "NEEDFIX" && parsed.tagId) {
      const target = buildCcNoticeCheckTarget({
        prNumber,
        subtype: "review-changes-requested",
        tagId: parsed.tagId,
        content: parsed.content,
      });
      planned.push({ target, commentId: comment.id });
      continue;
    }
    if (parsed.tagType === "CLOSE" || parsed.tagType === "REFUSE") {
      // 同一条 PR 可能多次关闭/拒绝，只跟踪最新一条对应的通知。
      if (
        !latestByTagType[parsed.tagType] ||
        (comment.created_at || "") >=
          (latestByTagType[parsed.tagType].created_at || "")
      ) {
        latestByTagType[parsed.tagType] = comment;
      }
    }
  }

  for (const [tagType, subtype] of [
    ["CLOSE", "review-closed"],
    ["REFUSE", "review-refused"],
  ] as const) {
    const comment = latestByTagType[tagType];
    if (typeof comment?.id !== "number") continue;
    planned.push({
      target: buildCcNoticeCheckTarget({
        prNumber,
        subtype,
        content: parseReviewCommentBody(comment.body || "").content,
      }),
      commentId: comment.id,
    });
  }

  const commentIdByKey: Record<string, number> = {};
  for (const { target, commentId } of planned) {
    commentIdByKey[target.key] = commentId;
  }

  return {
    targets: planned.map((item) => item.target),
    commentIdByKey,
  };
}

export function formatTime(value?: string) {
  if (!value) return "--";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

export function decodeBase64(content?: string) {
  if (!content) return "";
  return new TextDecoder().decode(
    Uint8Array.from(atob(content.replace(/\s/g, "")), (c) => c.charCodeAt(0)),
  );
}

function isCatalogFile(filename?: string) {
  if (!filename) return false;
  return (
    filename === PUBLISH_CONFIG.catalogFilePath ||
    filename.endsWith(`/${PUBLISH_CONFIG.catalogFilePath}`)
  );
}

function parseCatalogEntryRow(row: string) {
  return parseCatalogCsv(`${CATALOG_CSV_HEADER}\n${row}`)[0];
}

function extractCatalogEntriesFromPatch(patch?: string) {
  if (!patch) return [];

  const byId = new Map<string, CatalogEntry>();
  for (const line of patch.split(/\r?\n/)) {
    if (!line.startsWith("+") || line.startsWith("+++")) continue;

    const row = line.slice(1).trim();
    if (!row || row === CATALOG_CSV_HEADER) continue;

    const parsed = parseCatalogEntryRow(row);
    if (parsed) byId.set(parsed.id, parsed);
  }

  return Array.from(byId.values());
}

function extractOldCatalogEntriesFromPatch(patch?: string) {
  if (!patch) return [];

  const byId = new Map<string, CatalogEntry>();
  for (const line of patch.split(/\r?\n/)) {
    if (!line.startsWith("-") || line.startsWith("---")) continue;
    const row = line.slice(1).trim();
    if (!row || row === CATALOG_CSV_HEADER) continue;
    const parsed = parseCatalogEntryRow(row);
    if (parsed) byId.set(parsed.id, parsed);
  }
  return Array.from(byId.values());
}

function extractOldCatalogEntriesFromFiles(files: GithubPullFile[]) {
  const byId = new Map<string, CatalogEntry>();
  for (const file of files) {
    if (!isCatalogFile(file.filename)) continue;
    for (const entry of extractOldCatalogEntriesFromPatch(file.patch)) {
      byId.set(entry.id, entry);
    }
  }
  return Array.from(byId.values());
}

export function extractCatalogEntriesFromFiles(files: GithubPullFile[]) {
  const oldById = new Map<string, CatalogEntry>();
  const newById = new Map<string, CatalogEntry>();
  for (const file of files) {
    if (!isCatalogFile(file.filename)) continue;
    for (const entry of extractOldCatalogEntriesFromPatch(file.patch)) {
      oldById.set(entry.id, entry);
    }
    for (const entry of extractCatalogEntriesFromPatch(file.patch)) {
      newById.set(entry.id, entry);
    }
  }
  // 只预览真正「新增」或「内容有变化」的目录行；纯重排/移动且内容一致的行
  // 不再逐个拉取 manifest，避免整文件重写型 PR 触发上百次 GitHub 请求。
  const changed: CatalogEntry[] = [];
  for (const [id, entry] of newById) {
    const old = oldById.get(id);
    if (!old || canonicalEntryKey(old) !== canonicalEntryKey(entry)) {
      changed.push(entry);
    }
  }
  return changed;
}

function canonicalEntryKey(entry: CatalogEntry): string {
  return JSON.stringify([
    entry.id,
    entry.name,
    entry.restype,
    entry.repo_owner,
    entry.repo_name,
    entry.repo_commit_hash,
    entry.icon,
    entry.cover,
    entry.tags,
    entry.device_vendors,
    entry.devices,
    entry.paid_type,
  ]);
}

/**
 * AstroBox 的 `resolve_repo_asset_url` 对绝对地址原样使用，只有相对路径才拼到
 * 仓库 Raw 根上。CDN 图、Base64 图、外链图都是合法写法，不能一律拼接。
 */
export function isAbsoluteAssetUrl(path: string): boolean {
  const value = (path || "").trim();
  return (
    value.startsWith("http://") ||
    value.startsWith("https://") ||
    value.startsWith("data:") ||
    value.startsWith("blob:") ||
    value.startsWith("tauri:") ||
    value.startsWith("/")
  );
}

export function buildResourceRawUrl(entry: CatalogEntry, ref: string, path?: string) {
  const cleanPath = (path || "").trim();
  if (!cleanPath) return "";
  if (isAbsoluteAssetUrl(cleanPath)) return cleanPath;
  return buildRawFileUrl(entry.repo_owner, entry.repo_name, ref, cleanPath);
}

export function getManifestReferencedFiles(manifest?: ManifestV2): string[] {
  if (!manifest?.item) return [];
  const files = new Set<string>();
  files.add(PUBLISH_CONFIG.manifestFileName);
  const addPath = (path?: string) => {
    const value = (path || "").trim();
    // 绝对地址不是仓库文件，不能拿去仓库文件树里比对存在性。
    if (value && !isAbsoluteAssetUrl(value)) files.add(value);
  };
  addPath(manifest.item.icon);
  addPath(manifest.item.cover);
  for (const p of manifest.item.preview ?? []) {
    addPath(p);
  }
  localizedImagePaths(inspectResourceI18n(manifest.ext?.i18n).translations).forEach(addPath);
  for (const info of Object.values(manifest.downloads ?? {})) {
    addPath((info as { file_name?: string })?.file_name);
  }
  const trialDownloads = manifest.ext?.trialDownloads as
    | Record<string, { file_name?: string }>
    | undefined;
  for (const info of Object.values(trialDownloads ?? {})) {
    addPath(info.file_name);
  }
  return Array.from(files);
}

function collectPackages(
  entry: CatalogEntry,
  ref: string,
  manifest?: ManifestV2,
): ResourcePackagePreview[] {
  if (!manifest) return [];

  const packages: ResourcePackagePreview[] = [];
  Object.entries(manifest.downloads ?? {}).forEach(([deviceId, info]) => {
    const record = info as {
      file_name?: string;
      version?: string;
      versionCode?: unknown;
      updatelogs?: unknown;
    };
    const fileName = record.file_name || "";
    if (!fileName) return;
    packages.push({
      kind: "正式包",
      deviceId,
      version: record.version || "",
      fileName,
      url: buildResourceRawUrl(entry, ref, fileName),
      versionCode:
        typeof record.versionCode === "number" &&
        Number.isFinite(record.versionCode)
          ? Math.trunc(record.versionCode)
          : undefined,
      updateLogs: Array.isArray(record.updatelogs)
        ? record.updatelogs.filter(
            (log): log is { version: string; content: string } =>
              Boolean(log) && typeof log === "object",
          )
        : undefined,
    });
  });

  const trialDownloads = manifest.ext?.trialDownloads as
    | Record<
        string,
        {
          version?: string;
          file_name?: string;
          versionCode?: unknown;
          updatelogs?: unknown;
        }
      >
    | undefined;
  Object.entries(trialDownloads ?? {}).forEach(([deviceId, info]) => {
    const fileName = info.file_name || "";
    if (!fileName) return;
    packages.push({
      kind: "试用包",
      deviceId,
      version: info.version || "",
      fileName,
      url: buildResourceRawUrl(entry, ref, fileName),
      versionCode:
        typeof info.versionCode === "number" &&
        Number.isFinite(info.versionCode)
          ? Math.trunc(info.versionCode)
          : undefined,
      updateLogs: Array.isArray(info.updatelogs)
        ? info.updatelogs.filter(
            (log): log is { version: string; content: string } =>
              Boolean(log) && typeof log === "object",
          )
        : undefined,
    });
  });

  return packages;
}

async function fetchManifest(entry: CatalogEntry, token: string) {
  const ref = entry.repo_commit_hash || MAIN_RESOURCE_BRANCH;
  const file = await getRepoFile({
    repo: {
      owner: entry.repo_owner,
      name: entry.repo_name,
      branch: MAIN_RESOURCE_BRANCH,
    },
    path: PUBLISH_CONFIG.manifestFileName,
    tokenOverride: token,
    ref,
  });
  return JSON.parse(decodeBase64(file.content)) as ManifestV2;
}

/**
 * 从目录 diff 的「被删除行」反推本次提交顶替掉的原资源 ID。
 *
 * 旧式直提 index_v2.csv 的 PR 没有 request.json，只能看 diff。编辑允许改
 * 资源 ID，此时 diff 呈现为一行 `-旧ID` + 一行 `+新ID`，两行无法按 ID 关联；
 * 只在「整个 diff 只删了一行」这种无歧义的情况下才认定它们是同一个资源，
 * 拿不准就返回 undefined（比例判定退回到按 ID 匹配的原位编辑逻辑）。
 */
export function deriveOriginalId(entry: CatalogEntry, removedEntries: CatalogEntry[]): string | undefined {
  const sameId = removedEntries.find((item) => item.id.trim() === entry.id.trim());
  if (sameId) return sameId.id.trim();
  if (removedEntries.length === 1) return removedEntries[0].id.trim();
  return undefined;
}

/** 单个资源行解析完成后立即回调，便于页面边加载边展示。 */
export type PreviewProgress = (
  preview: PrResourcePreview,
  index: number,
) => void;

export async function loadPrResourcePreviews(
  files: GithubPullFile[],
  token: string,
  onPreview?: PreviewProgress,
): Promise<PrResourcePreview[]> {
  const entries = extractCatalogEntriesFromFiles(files);
  const removedEntries = extractOldCatalogEntriesFromFiles(files);
  const MAX_PREVIEWS = 40;
  return runWithConcurrency(
    entries.map((entry, index) => ({ entry, index })),
    6,
    async ({ entry, index }) => {
      const ref = entry.repo_commit_hash || MAIN_RESOURCE_BRANCH;
      const originalId = deriveOriginalId(entry, removedEntries);
      let preview: PrResourcePreview;
      if (index >= MAX_PREVIEWS) {
        preview = {
          entry,
          originalId,
          ref,
          manifestError: `变更条目过多，已跳过 manifest 拉取（共 ${entries.length} 项，仅处理前 ${MAX_PREVIEWS} 项）`,
          iconUrl: buildResourceRawUrl(entry, ref, entry.icon),
          coverUrl: buildResourceRawUrl(entry, ref, entry.cover),
          previewUrls: [],
          packages: [],
        } satisfies PrResourcePreview;
      } else {
        try {
          const manifest = await fetchManifest(entry, token);
          const iconPath = manifest.item?.icon || entry.icon;
          const coverPath = manifest.item?.cover || entry.cover;
          preview = {
            entry,
            originalId,
            ref,
            manifest,
            iconUrl: buildResourceRawUrl(entry, ref, iconPath),
            coverUrl: buildResourceRawUrl(entry, ref, coverPath),
            previewUrls: (manifest.item?.preview ?? [])
              .map((path: string) => buildResourceRawUrl(entry, ref, path))
              .filter(Boolean),
            packages: collectPackages(entry, ref, manifest),
          } satisfies PrResourcePreview;
        } catch (err) {
          preview = {
            entry,
            originalId,
            ref,
            manifestError: getErrorMessage(err),
            iconUrl: buildResourceRawUrl(entry, ref, entry.icon),
            coverUrl: buildResourceRawUrl(entry, ref, entry.cover),
            previewUrls: [],
            packages: [],
          } satisfies PrResourcePreview;
        }
      }
      onPreview?.(preview, index);
      return preview;
    },
  );
}

export interface StagingPreviewOptions {
  /** 指定目录基线；回查模式传入 PR 合入前的目录行。传空数组表示明确没有基线。 */
  baseEntries?: CatalogEntry[];
  /** 没有显式 baseEntries 时是否回退到默认分支当前目录。 */
  allowDefaultBase?: boolean;
  /** 单个资源行解析完成后回调，便于详情页边加载边展示。 */
  onPreview?: PreviewProgress;
}

function predictSubmissionAction(request: SubmissionRequest): string {
  if (request.mode === "create") {
    return "新增资源，将追加到目录末尾";
  }
  if (request.mode === "delete") {
    return "删除资源，将从目录中移除";
  }
  return "更新资源，将由仓库 Action 根据包内容判断原位替换或移尾";
}

export async function loadStagingPrResourcePreviews(
  files: GithubPullFile[],
  token: string,
  openPull: GithubPullRequest,
  options?: StagingPreviewOptions,
): Promise<PrResourcePreview[]> {
  const submissionPaths = Array.from(
    new Set(
      files
        .map((file) => extractSubmissionPathFromFilePath(file.filename))
        .filter((path): path is string => Boolean(path)),
    ),
  );
  if (submissionPaths.length === 0) return [];

  // 普通模式基准行取目标仓库默认分支上「最新」的 index_v2.csv：合入时 Action
  // 应用的是当前目录，而非 PR 创建时刻的 base.sha；回查模式则由调用方传入
  // PR 合入前的基线，避免把后续状态误当成提交前状态。
  const basePromise: Promise<CatalogEntry[]> = options?.baseEntries
    ? Promise.resolve(options.baseEntries)
    : options?.allowDefaultBase === false
      ? Promise.resolve([])
      : getFileContent(
          token,
          PUBLISH_CONFIG.targetPrRepoOwner,
          PUBLISH_CONFIG.targetPrRepoName,
          PUBLISH_CONFIG.catalogFilePath,
          PUBLISH_CONFIG.defaultBranch,
        )
          .then((file) => parseCatalogCsv(decodeCatalogContent(file.content)))
          .catch(() => []);

  const headOwner = openPull.head.repo?.owner?.login || "";
  const headRepo = openPull.head.repo?.name || "";
  // PR 合入后 head 分支可能被删除；优先用不可变的 head.sha 读取提交文件。
  const headRef = openPull.head.sha?.trim() || openPull.head.ref;
  const fallbackRef = openPull.merge_commit_sha?.trim();
  const fallbackOwner = PUBLISH_CONFIG.targetPrRepoOwner;
  const fallbackRepo = PUBLISH_CONFIG.targetPrRepoName;

  const readSubmissionFile = async (path: string) => {
    const candidates: Array<{ owner: string; repo: string; ref: string }> = [];
    if (headOwner && headRepo && headRef) {
      candidates.push({ owner: headOwner, repo: headRepo, ref: headRef });
    }
    // fork 被删除时，合入提交仍保存在目标仓库历史里，可以从中读取 tmp 文件。
    if (fallbackRef) {
      candidates.push({
        owner: fallbackOwner,
        repo: fallbackRepo,
        ref: fallbackRef,
      });
    }

    let lastError: unknown;
    for (const candidate of candidates) {
      try {
        return await getFileContent(
          token,
          candidate.owner,
          candidate.repo,
          path,
          candidate.ref,
        );
      } catch (error) {
        lastError = error;
        if (!isGithubStatus(error, 404, 409, 422)) throw error;
      }
    }
    throw lastError ?? new Error("无法读取 PR 提交文件，且没有可用的合入提交兜底。");
  };

  const { onPreview } = options ?? {};

  return runWithConcurrency(
    submissionPaths.map((submissionPath, index) => ({ submissionPath, index })),
    4,
    async ({ submissionPath, index }) => {
      const [entry, request] = await Promise.all([
        readSubmissionFile(submissionCsvPath(submissionPath)).then((file) =>
          parseSubmissionCsv(decodeCatalogContent(file.content)),
        ),
        readSubmissionFile(submissionRequestPath(submissionPath)).then((file) =>
          parseSubmissionRequestJson(decodeCatalogContent(file.content)),
        ),
      ]);
      // Both the catalog and manifest may be large. Never chain these reads.
      const [baseEntries, manifestResult] = await Promise.all([
        request.original_id ? basePromise : Promise.resolve([]),
        fetchManifest(entry, token).then(
          (manifest) => ({ manifest }),
          (error) => ({ error }),
        ),
      ]);
      const baseEntry = request.original_id
        ? findCatalogEntryById(baseEntries, request.original_id)
        : undefined;
      const ref = entry.repo_commit_hash || MAIN_RESOURCE_BRANCH;

      let preview: PrResourcePreview;
      try {
        if ("error" in manifestResult) throw manifestResult.error;
        const { manifest } = manifestResult;
        const iconPath = manifest.item?.icon || entry.icon;
        const coverPath = manifest.item?.cover || entry.cover;
        preview = {
          entry,
          baseEntry,
          originalId: request.original_id || undefined,
          ref,
          request,
          predictedAction: predictSubmissionAction(request),
          manifest,
          iconUrl: buildResourceRawUrl(entry, ref, iconPath),
          coverUrl: buildResourceRawUrl(entry, ref, coverPath),
          previewUrls: (manifest.item?.preview ?? [])
            .map((path: string) => buildResourceRawUrl(entry, ref, path))
            .filter(Boolean),
          packages: collectPackages(entry, ref, manifest),
        } satisfies PrResourcePreview;
      } catch (err) {
        preview = {
          entry,
          baseEntry,
          originalId: request.original_id || undefined,
          ref,
          request,
          predictedAction: predictSubmissionAction(request),
          manifestError: getErrorMessage(err),
          iconUrl: buildResourceRawUrl(entry, ref, entry.icon),
          coverUrl: buildResourceRawUrl(entry, ref, entry.cover),
          previewUrls: [],
          packages: [],
        } satisfies PrResourcePreview;
      }
      onPreview?.(preview, index);
      return preview;
    },
  );
}

export async function openAllPackages(packages: ResourcePackagePreview[]) {
  for (const item of packages) {
    if (!item.url) continue;
    await openUrl(item.url);
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
}

export {
  approvePullRequest,
  compareCommits,
  createPullRequestComment,
  getCurrentGithubPermission,
  listReviewPullRequests,
  listPullRequestComments,
  listPullRequestFiles,
  listRepoFilesAtCommit,
  type GithubIssueComment,
  type GithubPullFile,
  type GithubPullRequest,
};

export { extractOldCatalogEntriesFromFiles };
