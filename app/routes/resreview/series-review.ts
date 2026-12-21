import { sameSeriesMembers } from "~/logic/publish/series-members";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  approvePullRequest,
  getPullRequest,
  listPullRequestFiles,
  mergePullRequest,
  type GithubPullFile,
  type GithubPullRequest,
} from "~/api/github/pr-review";
import { listOpenReviewIndex } from "~/api/github/review-index";
import { ReviewerApi, type Reviewer } from "~/api/astrobox/reviewer";
import { PUBLISH_CONFIG } from "~/config/publish";
import { MAIN_RESOURCE_BRANCH } from "~/logic/publish/branch";
import {
  decodeCatalogContent,
  fetchCatalogEntries,
  getFileContent,
  type CatalogEntry,
} from "~/logic/publish/catalog";
import { getRepoFile, isGithubStatus } from "~/logic/publish/github-actions";
import type { ManifestV2 } from "~/logic/publish/manifest-loader";
import {
  extractSubmissionPathFromFilePath,
  parseSubmissionCsv,
  parseSubmissionRequestJson,
  submissionCsvPath,
  submissionRequestPath,
  type SubmissionRequest,
} from "~/logic/publish/submission-protocol";
import {
  readVisibilityFromTags,
  type ResourceVisibility,
} from "~/logic/publish/visibility";
import {
  buildResourceRawUrl,
  decodeBase64,
  isSelfApproveError,
  loadStagingPrResourcePreviews,
  runWithConcurrency,
} from "./utils";
import { reviewRepoRef } from "./source";
import type { PrResourcePreview } from "./types";

export interface ParsedReviewSeriesItem {
  resourceId: string;
  label: string;
  subtitle: string;
  image: string;
}

export interface ParsedReviewSeries {
  title: string;
  description: string;
  bundleTitle: string;
  bundleDescription: string;
  items: ParsedReviewSeriesItem[];
}

export function parseReviewSeries(
  manifest?: ManifestV2 | null,
): ParsedReviewSeries | null {
  const raw: unknown = manifest?.ext?.series;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const rawItems = Array.isArray(record.items) ? record.items : [];
  const seen = new Set<string>();
  const items: ParsedReviewSeriesItem[] = [];
  for (const item of rawItems) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const resourceId = String(obj.resourceId ?? "").trim();
    if (!resourceId) continue;
    const key = resourceId.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      resourceId,
      label: typeof obj.label === "string" ? obj.label.trim() : "",
      subtitle: typeof obj.subtitle === "string" ? obj.subtitle.trim() : "",
      image: typeof obj.image === "string" ? obj.image.trim() : "",
    });
  }
  return {
    title: typeof record.title === "string" ? record.title.trim() : "",
    description:
      typeof record.description === "string" ? record.description.trim() : "",
    bundleTitle:
      typeof record.bundleTitle === "string" ? record.bundleTitle.trim() : "",
    bundleDescription:
      typeof record.bundleDescription === "string"
        ? record.bundleDescription.trim()
        : "",
    items,
  };
}

export interface OpenSubmissionMeta {
  pull: GithubPullRequest;
  entry: CatalogEntry;
  request: SubmissionRequest;
  iconUrl: string;
  visibility: ResourceVisibility;
  /** 若该 PR 本身声明了系列成员（通过 depends_on_resources 或 manifest.ext.series），记录其去重成员 ID。 */
  seriesMemberIds: string[];
}

export interface OpenSeriesRef {
  prNumber: number;
  prTitle: string;
  headSha: string;
  seriesId: string;
  seriesName: string;
  authorLogin: string;
  memberIds: string[];
  restype: string;
}

export interface PublishedSeriesRef {
  entry: CatalogEntry;
  seriesTitle: string;
  memberIds: string[];
  repoUrl: string;
}

export interface SeriesCrossIndex {
  openByResourceId: Map<string, OpenSubmissionMeta>;
  openByPrNumber: Map<number, OpenSubmissionMeta>;
  openSeriesByChildId: Map<string, OpenSeriesRef[]>;
  publishedCatalogById: Map<string, CatalogEntry>;
  publishedSeriesByChildId: Map<string, PublishedSeriesRef[]>;
}

/** 按 (prNumber, headSha) 缓存开放 PR 的轻量提交元数据，跨 PR 跳转零重复请求。 */
const openSubmissionCache = new Map<string, OpenSubmissionMeta | null>();
/** 按已上架系列 (owner/repo@commit) 缓存其 manifest 成员列表。 */
const publishedSeriesCache = new Map<string, PublishedSeriesRef | null>();

function cacheKeyOfPull(pull: GithubPullRequest): string {
  return `${pull.number}:${pull.head?.sha ?? ""}`;
}

export function clearSeriesSubmissionCache(prNumber?: number) {
  if (typeof prNumber === "number") {
    for (const key of openSubmissionCache.keys()) {
      if (key.startsWith(`${prNumber}:`)) {
        openSubmissionCache.delete(key);
      }
    }
    return;
  }
  openSubmissionCache.clear();
}

async function fetchOpenSubmissionMeta(
  pull: GithubPullRequest,
  token: string,
): Promise<OpenSubmissionMeta | null> {
  const key = cacheKeyOfPull(pull);
  if (openSubmissionCache.has(key)) {
    return openSubmissionCache.get(key) ?? null;
  }

  const repo = reviewRepoRef("resource");
  try {
    const files = await listPullRequestFiles(pull.number, repo);
    const submissionPath = files
      .map((f) => extractSubmissionPathFromFilePath(f.filename))
      .find((p): p is string => Boolean(p));
    if (!submissionPath || files.length !== 2 || files.some(file =>
      ![submissionCsvPath(submissionPath), submissionRequestPath(submissionPath)].includes(file.filename) ||
      !["added", "modified"].includes(file.status)
    )) {
      openSubmissionCache.set(key, null);
      return null;
    }

    const headOwner = pull.head?.repo?.owner?.login || "";
    const headRepo = pull.head?.repo?.name || "";
    const headRef = pull.head?.sha?.trim() || pull.head?.ref || "";
    if (!headOwner || !headRepo || !headRef) {
      openSubmissionCache.set(key, null);
      return null;
    }

    const [csvFile, reqFile] = await Promise.all([
      getFileContent(
        token,
        headOwner,
        headRepo,
        submissionCsvPath(submissionPath),
        headRef,
      ),
      getFileContent(
        token,
        headOwner,
        headRepo,
        submissionRequestPath(submissionPath),
        headRef,
      ),
    ]);

    const entry = parseSubmissionCsv(decodeCatalogContent(csvFile.content));
    const request = parseSubmissionRequestJson(
      decodeCatalogContent(reqFile.content),
    );
    const ref = entry.repo_commit_hash || MAIN_RESOURCE_BRANCH;
    const iconUrl = buildResourceRawUrl(entry, ref, entry.icon);
    const visibility = readVisibilityFromTags(
      (entry.tags || "")
        .split(";")
        .map((t) => t.trim())
        .filter(Boolean),
    );

    const memberSet = new Set<string>();
    const memberIds: string[] = [];
    for (const dep of request.depends_on_resources ?? []) {
      const clean = dep.trim();
      if (!clean || memberSet.has(clean.toLowerCase())) continue;
      memberSet.add(clean.toLowerCase());
      memberIds.push(clean);
    }

    // 若是 series 类型但 request.json 未写 depends_on_resources（如手工提交），兜底读 manifest.ext.series
    if (entry.restype === "series" && memberIds.length === 0) {
      try {
        const mfFile = await getRepoFile({
          repo: {
            owner: entry.repo_owner,
            name: entry.repo_name,
            branch: MAIN_RESOURCE_BRANCH,
          },
          path: PUBLISH_CONFIG.manifestFileName,
          tokenOverride: token,
          ref,
        });
        const parsedManifest = JSON.parse(
          decodeBase64(mfFile.content),
        ) as ManifestV2;
        const parsedSeries = parseReviewSeries(parsedManifest);
        for (const item of parsedSeries?.items ?? []) {
          const clean = item.resourceId.trim();
          if (!clean || memberSet.has(clean.toLowerCase())) continue;
          memberSet.add(clean.toLowerCase());
          memberIds.push(clean);
        }
      } catch {
        // 忽略 manifest 读取失败，仍保留基础信息
      }
    }

    const meta: OpenSubmissionMeta = {
      pull,
      entry,
      request,
      iconUrl,
      visibility,
      seriesMemberIds: memberIds,
    };
    openSubmissionCache.set(key, meta);
    return meta;
  } catch (err) {
    if (isGithubStatus(err, 404, 409, 422)) {
      openSubmissionCache.set(key, null);
    }
    return null;
  }
}

async function fetchPublishedSeriesRef(
  entry: CatalogEntry,
  token?: string,
): Promise<PublishedSeriesRef | null> {
  const ref = entry.repo_commit_hash || MAIN_RESOURCE_BRANCH;
  const key = `${entry.repo_owner}/${entry.repo_name}@${ref}`;
  if (publishedSeriesCache.has(key)) {
    return publishedSeriesCache.get(key) ?? null;
  }
  try {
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
    const manifest = JSON.parse(decodeBase64(file.content)) as ManifestV2;
    const parsed = parseReviewSeries(manifest);
    if (!parsed || parsed.items.length === 0) {
      publishedSeriesCache.set(key, null);
      return null;
    }
    const result: PublishedSeriesRef = {
      entry,
      seriesTitle: parsed.title || entry.name || entry.id,
      memberIds: parsed.items.map((it) => it.resourceId),
      repoUrl: `https://github.com/${entry.repo_owner}/${entry.repo_name}`,
    };
    publishedSeriesCache.set(key, result);
    return result;
  } catch {
    return null;
  }
}

async function buildSeriesCrossIndex(options: {
  pulls: GithubPullRequest[];
  token: string;
  currentAuthorLogin?: string;
}): Promise<SeriesCrossIndex> {
  const { token, currentAuthorLogin } = options;
  const repo = reviewRepoRef("resource");

  const [openPulls, catalogResult] = await Promise.all([
    options.pulls.length > 0
      ? Promise.resolve(options.pulls)
      : listOpenReviewIndex(repo).catch(() => [] as GithubPullRequest[]),
    fetchCatalogEntries({ token: token || undefined }).catch(() => ({
      entries: [] as CatalogEntry[],
    })),
  ]);

  const publishedCatalogById = new Map<string, CatalogEntry>();
  const publishedSeriesEntries: CatalogEntry[] = [];
  for (const entry of catalogResult.entries) {
    const idKey = entry.id.trim().toLowerCase();
    if (!idKey) continue;
    publishedCatalogById.set(idKey, entry);
    if (entry.restype === "series") {
      publishedSeriesEntries.push(entry);
    }
  }

  // 同作者 PR 排前面，确保联合送审场景最快命中
  const authorLower = currentAuthorLogin?.trim().toLowerCase() || "";
  const sortedPulls = [...openPulls].sort((a, b) => {
    const aSame = a.user?.login?.toLowerCase() === authorLower ? 0 : 1;
    const bSame = b.user?.login?.toLowerCase() === authorLower ? 0 : 1;
    return aSame - bSame;
  });

  const [openMetas, publishedSeriesRefs] = await Promise.all([
    token
      ? runWithConcurrency(sortedPulls, 6, (pull) =>
          fetchOpenSubmissionMeta(pull, token),
        )
      : Promise.resolve([] as Array<OpenSubmissionMeta | null>),
    runWithConcurrency(publishedSeriesEntries, 4, (entry) =>
      fetchPublishedSeriesRef(entry, token || undefined),
    ),
  ]);

  const openByResourceId = new Map<string, OpenSubmissionMeta>();
  const openByPrNumber = new Map<number, OpenSubmissionMeta>();
  const openSeriesByChildId = new Map<string, OpenSeriesRef[]>();

  for (const meta of openMetas) {
    if (!meta || meta.request.mode === "delete") continue;
    const idKey = meta.entry.id.trim().toLowerCase();
    if (idKey && !openByResourceId.has(idKey)) {
      openByResourceId.set(idKey, meta);
    }
    openByPrNumber.set(meta.pull.number, meta);

    if (meta.seriesMemberIds.length > 0) {
      const seriesRef: OpenSeriesRef = {
        prNumber: meta.pull.number,
        prTitle: meta.pull.title,
        headSha: meta.pull.head?.sha ?? "",
        seriesId: meta.entry.id,
        seriesName: meta.entry.name || meta.entry.id,
        authorLogin: meta.pull.user?.login ?? "",
        memberIds: meta.seriesMemberIds,
        restype: meta.entry.restype,
      };
      for (const childId of meta.seriesMemberIds) {
        const childKey = childId.trim().toLowerCase();
        if (!childKey || childKey === idKey) continue;
        const list = openSeriesByChildId.get(childKey) ?? [];
        if (!list.some((existing) => existing.prNumber === seriesRef.prNumber)) {
          list.push(seriesRef);
          openSeriesByChildId.set(childKey, list);
        }
      }
    }
  }

  const publishedSeriesByChildId = new Map<string, PublishedSeriesRef[]>();
  for (const ref of publishedSeriesRefs) {
    if (!ref) continue;
    for (const childId of ref.memberIds) {
      const childKey = childId.trim().toLowerCase();
      if (!childKey) continue;
      const list = publishedSeriesByChildId.get(childKey) ?? [];
      if (!list.some((existing) => existing.entry.id === ref.entry.id)) {
        list.push(ref);
        publishedSeriesByChildId.set(childKey, list);
      }
    }
  }

  return {
    openByResourceId,
    openByPrNumber,
    openSeriesByChildId,
    publishedCatalogById,
    publishedSeriesByChildId,
  };
}

export function useSeriesReviewIndex(options: {
  enabled: boolean;
  pulls: GithubPullRequest[];
  token: string;
  currentAuthorLogin?: string;
}) {
  const pullSignature = options.pulls
    .map((p) => `${p.number}:${p.head?.sha ?? ""}`)
    .sort()
    .join("|");
  return useQuery({
    queryKey: [
      "resreview-series-cross-index",
      pullSignature,
      options.currentAuthorLogin?.toLowerCase(),
      options.token ? "authed" : "anon",
    ],
    queryFn: () =>
      buildSeriesCrossIndex({
        pulls: options.pulls,
        token: options.token,
        currentAuthorLogin: options.currentAuthorLogin,
      }),
    enabled: options.enabled,
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

export interface LoadedChildPrDetail {
  files: GithubPullFile[];
  previews: PrResourcePreview[];
}

export async function loadChildPrDetail(
  pull: GithubPullRequest,
  token: string,
): Promise<LoadedChildPrDetail> {
  const repo = reviewRepoRef("resource");
  const files = await listPullRequestFiles(pull.number, repo);
  const previews = await loadStagingPrResourcePreviews(files, token, pull);
  return { files, previews };
}

export type ChildPrApproveResult =
  | { kind: "queued"; prNumber: number; receiptId: string; due: number }
  | { kind: "merged"; prNumber: number; skippedApprove: boolean };

// 已发布资源的普通更新和同 ID 的其他投稿只能进入独立审核流程。
export function canApproveSeriesChild(
  parent: OpenSubmissionMeta | undefined,
  child: OpenSubmissionMeta,
  members: string[],
) {
  const author = parent?.pull.user?.login?.toLowerCase();
  return Boolean(parent && author && parent.pull.number !== child.pull.number &&
    parent.entry.restype === "series" && child.entry.restype !== "series" &&
    parent.request.mode !== "delete" && child.request.mode === "create" &&
    child.pull.user?.login?.toLowerCase() === author &&
    child.pull.head?.sha && parent.pull.head?.sha &&
    members.includes(child.entry.id) &&
    sameSeriesMembers(members, parent.request.depends_on_resources ?? []));
}

/**
 * 在系列联动快审中批准（或直接合入）单个子型号 PR。
 * - 委托审核组（reviewer）：走 ReviewerApi.act(pr, sha, "approve", "")，遵守全部服务端权限与锁单/撤回策略；
 * - 直接管理权限（allowDirect && !reviewer）：走 GitHub Approve + Merge（处理本人 PR 跳过 approve）。
 */
export async function approveChildPullRequest(options: {
  parent: OpenSubmissionMeta;
  child: OpenSubmissionMeta;
  members: string[];
  reviewer?: Reviewer;
  allowDirect?: boolean;
  currentGithubLogin?: string;
}): Promise<ChildPrApproveResult> {
  const { child, parent, members, reviewer, allowDirect, currentGithubLogin } = options;
  if (!canApproveSeriesChild(parent, child, members)) throw new Error("请单独审核此 PR");
  const pull = child.pull;
  const repo = reviewRepoRef("resource");
  await Promise.all([parent.pull, pull].map(async expected => {
    const latest = await getPullRequest(expected.number, repo);
    if (latest.state !== "open" || latest.head.sha !== expected.head.sha ||
        latest.user?.login?.toLowerCase() !== expected.user?.login?.toLowerCase()) {
      throw new Error(`PR #${expected.number} 已变化，请刷新后重新审核`);
    }
  }));
  const sha = pull.head?.sha?.trim();
  if (!sha) {
    throw new Error(`PR #${pull.number} 缺少提交哈希，请刷新后重试`);
  }

  if (reviewer) {
    const res = await ReviewerApi.act(pull.number, sha, "approve", "");
    if (!res.receipt) {
      throw new Error(`PR #${pull.number} 未收到审核队列回执，请进入该 PR 检查`);
    }
    return {
      kind: "queued",
      prNumber: pull.number,
      receiptId: res.receipt.id,
      due: res.receipt.due,
    };
  }

  if (!allowDirect) {
    throw new Error("当前账号无直接批准权限，请进入子 PR 页面查看");
  }

  const myLogin = currentGithubLogin?.trim().toLowerCase() ?? "";
  const authorLogin = pull.user?.login?.trim().toLowerCase() ?? "";
  let skippedApprove = Boolean(myLogin && authorLogin && myLogin === authorLogin);

  if (!skippedApprove) {
    try {
      await approvePullRequest(pull.number, undefined, repo, sha);
    } catch (err) {
      if (isSelfApproveError(err)) {
        skippedApprove = true;
      } else {
        throw err;
      }
    }
  }

  await mergePullRequest(pull.number, repo, { sha });
  clearSeriesSubmissionCache(pull.number);
  return { kind: "merged", prNumber: pull.number, skippedApprove };
}

export function useInvalidateSeriesCrossIndex() {
  const queryClient = useQueryClient();
  return (prNumber?: number) => {
    clearSeriesSubmissionCache(prNumber);
    void queryClient.invalidateQueries({
      queryKey: ["resreview-series-cross-index"],
    });
    for (const name of ["reviewer-hub", "reviewer-overview", "reviewer-audit"]) {
      void queryClient.invalidateQueries({ queryKey: [name] });
    }
  };
}
