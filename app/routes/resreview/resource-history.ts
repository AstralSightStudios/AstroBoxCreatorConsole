import type { QueryClient } from "@tanstack/react-query";
import {
  listPullRequestFiles, searchHistoryPulls,
  type GithubPullFile, type GithubPullRequest, type GithubRepoRef, type HistoryPull,
} from "~/api/github/pr-review";
import { PUBLISH_CONFIG } from "~/config/publish";
import { getGithubReadToken } from "~/logic/account/github-tokens";
import { fetchProxiedMediaBlob } from "~/logic/media-proxy";
import {
  CATALOG_CSV_HEADER, decodeCatalogContent, findCatalogEntryById, getFileContent,
  getRepoFileBytes, parseCatalogCsv, type CatalogEntry,
} from "~/logic/publish/catalog";
import {
  extractSubmissionPathFromFilePath, parseSubmissionRequestJson, submissionCsvPath,
  submissionRequestPath, type SubmissionMode,
} from "~/logic/publish/submission-protocol";
import { diffCatalogEntries } from "./catalog-diff";
import type { PrResourcePreview } from "./types";
import { runWithConcurrency } from "./utils";

export interface ResourceRevision {
  mode: SubmissionMode;
  submissionPath?: string;
  previous?: CatalogEntry;
  next?: CatalogEntry;
  originalId?: string;
  baseCommit?: string;
}

export interface HistoryRecord extends ResourceRevision {
  pull: HistoryPull;
}

const normalize = (id?: string | null) => id?.trim().toLowerCase() || "";

function lines(patch: string, prefix: "+" | "-") {
  return patch.split(/\r?\n/)
    .filter((line) => line.startsWith(prefix) && !line.startsWith(prefix.repeat(3)))
    .map((line) => line.slice(1))
    .filter((line) => line.trim() !== CATALOG_CSV_HEADER)
    .join("\n");
}

/** 只认 diff 中真正改变的行，避免命中上下文、同名作品或整表重排。 */
export function parseRevisions(
  files: Pick<GithubPullFile, "filename" | "patch">[],
  scope: "pull" | "commit" = "pull",
) {
  const revisions: ResourceRevision[] = [];
  let incomplete = false;
  for (const file of files) {
    const path = extractSubmissionPathFromFilePath(file.filename);
    const staged = path && file.filename === submissionCsvPath(path);
    if (!staged && file.filename !== PUBLISH_CONFIG.catalogFilePath) continue;
    if (!file.patch) {
      incomplete = true;
      continue;
    }
    const rows = (sign: "+" | "-") => parseCatalogCsv(CATALOG_CSV_HEADER + "\n" + lines(file.patch!, sign));
    const added = rows("+");
    if (staged) {
      const request = files.find((f) => f.filename === submissionRequestPath(path));
      if (!added.length) continue;
      const next = added[0];
      // 同一投稿后续提交只修改 CSV 时，删除行就是父提交中的资源快照。
      // request.json 的基线指向整条 PR 的起点，不能用于这些增量对比。
      if (scope === "commit") {
        const previous = rows("-")[0];
        if (previous) {
          if (diffCatalogEntries(previous, next).length) {
            revisions.push({ mode: "edit", submissionPath: path, originalId: previous.id, previous, next });
          }
          continue;
        }
      }
      try {
        const meta = parseSubmissionRequestJson(lines(request?.patch ?? "", "+"));
        revisions.push({
          mode: meta.mode,
          submissionPath: path,
          originalId: meta.original_id ?? undefined,
          baseCommit: meta.base_catalog_commit ?? undefined,
          next: meta.mode === "delete" ? undefined : next,
          previous: meta.mode === "delete" ? next : undefined,
        });
      } catch {
        // request.json 不完整时仍保留能核实的投稿，不把未知基线当成首次提交。
        incomplete = true;
        revisions.push({ mode: "edit", submissionPath: path, next });
      }
      continue;
    }
    const removed = rows("-");
    const remaining = new Map(removed.map((r) => [normalize(r.id), r]));
    for (const next of added) {
      const previous = remaining.get(normalize(next.id)) ??
        (added.length === 1 && removed.length === 1 ? removed[0] : undefined);
      if (previous) {
        remaining.delete(normalize(previous.id));
        if (!diffCatalogEntries(previous, next).length) continue;
      }
      revisions.push({ mode: previous ? "edit" : "create", previous, next, originalId: previous?.id });
    }
    for (const previous of remaining.values()) {
      revisions.push({ mode: "delete", previous, originalId: previous.id });
    }
  }
  return { revisions, incomplete };
}

/** 一个提交可能同时改动多件作品，只给正在查看的作品展示封面和简介对比。 */
export function findCommitRevision(files: Pick<GithubPullFile, "filename" | "patch">[], record: HistoryRecord) {
  const { revisions } = parseRevisions(files, "commit");
  const ids = new Set([record.originalId, record.previous?.id, record.next?.id].map(normalize).filter(Boolean));
  return revisions.find((revision) => !!record.submissionPath && revision.submissionPath === record.submissionPath)
    ?? revisions.find((revision) => ids.has(normalize(revision.originalId)) || ids.has(normalize(revision.next?.id)));
}

/** 当前 PR 直接使用审核页的快照，即使搜索尚未收录或目录里还没有这件作品也可追溯。 */
export function currentHistoryRecord(
  pull: GithubPullRequest, files: GithubPullFile[], resource?: PrResourcePreview,
): HistoryRecord | undefined {
  const { revisions } = parseRevisions(files);
  const matched = resource
    ? revisions.find((r) => normalize(r.next?.id ?? r.previous?.id) === normalize(resource.entry.id))
    : revisions.length === 1 ? revisions[0] : undefined;
  const entry = resource?.entry ?? matched?.next ?? matched?.previous;
  if (!entry) return;
  const originalId = resource?.originalId || resource?.request?.originalId || matched?.originalId;
  const mode = resource?.request?.mode ?? matched?.mode ?? (originalId ? "edit" : "create");
  return {
    ...matched,
    mode,
    originalId,
    next: mode === "delete" ? undefined : entry,
    previous: mode === "delete" ? entry : matched?.previous ?? (matched?.baseCommit ? undefined : resource?.baseEntry),
    pull: {
      number: pull.number, title: pull.title, state: pull.state ?? "open", user: pull.user,
      created_at: pull.created_at ?? "", updated_at: pull.updated_at ?? pull.head.sha,
      pull_request: { merged_at: pull.merged_at },
    },
  };
}

export function matchResourceHistory(id: string, records: HistoryRecord[]) {
  const ids = new Set([normalize(id)]);
  const ordered = [...records].sort((a, b) => b.pull.number - a.pull.number);
  // 改 ID 的 PR 合入后才把旧 ID 视为本作品的历史，未合入的改名申请不改变归属。
  const matched = new Map<number, HistoryRecord>();
  for (const record of ordered) {
    const original = normalize(record.originalId);
    const next = normalize(record.next?.id);
    if (!ids.has(next) && !ids.has(original)) continue;
    matched.set(record.pull.number, record);
    if (record.pull.pull_request.merged_at && ids.has(next) && original) ids.add(original);
  }
  return [...matched.values()];
}

export async function loadResourceHistory(
  repo: GithubRepoRef, resource: { id: string; name: string; owner?: string },
  client: QueryClient, signal: AbortSignal,
) {
  const terms = new Set<string>();
  if (resource.owner && /^[\w-]+$/.test(resource.owner)) terms.add("author:" + resource.owner);
  for (const value of [resource.id, resource.name]) {
    const term = value?.replace(/["\\\r\n]/g, " ").trim();
    if (term) terms.add(`"${term.slice(0, 120)}" in:${value === resource.id ? "title,body" : "title"}`);
  }
  const searches = await Promise.allSettled([...terms].map((term) => searchHistoryPulls(repo, term, signal)));
  const candidates = new Map<number, HistoryPull>();
  let incomplete = !resource.owner;
  for (const result of searches) {
    if (result.status === "rejected") { incomplete = true; continue; }
    incomplete ||= result.value.incomplete;
    for (const pull of result.value.pulls) candidates.set(pull.number, pull);
  }
  if (searches.length && searches.every((r) => r.status === "rejected")) throw searches[0].reason;
  const revisions = await runWithConcurrency([...candidates.values()], 4, async (pull) => {
    signal.throwIfAborted();
    try {
      // 同一创作者不同卡片复用已核对过的 PR，避免重复读取文件列表。
      const result = await client.fetchQuery({
        queryKey: ["resource-pr-files", repo.owner, repo.name, pull.number, pull.updated_at],
        queryFn: async () => parseRevisions(await listPullRequestFiles(pull.number, repo)),
        staleTime: (query) => query.state.data?.incomplete ? 0 : 5 * 60_000, retry: false,
      });
      incomplete ||= result.incomplete;
      return result.revisions.map((revision) => ({ ...revision, pull }));
    } catch {
      incomplete = true;
      return [];
    }
  });
  return { records: matchResourceHistory(resource.id, revisions.flat()), incomplete };
}

/** 新协议按投稿声明的目录快照取基线，不使用今天的目录或相邻的未合入 PR。 */
export async function readPreviousEntry(repo: GithubRepoRef, revision: ResourceRevision) {
  if (revision.previous || revision.mode === "create") return revision.previous;
  const { baseCommit, originalId } = revision;
  if (!baseCommit || !originalId) return undefined;
  const token = getGithubReadToken();
  if (!token) throw new Error("未登录 GitHub");
  const path = PUBLISH_CONFIG.catalogFilePath;
  const file = await getFileContent(token, repo.owner, repo.name, path, baseCommit);
  const csv = file.content ? decodeCatalogContent(file.content) : new TextDecoder().decode(
    await getRepoFileBytes({ token, owner: repo.owner, repo: repo.name, path, ref: baseCommit }),
  );
  return findCatalogEntryById(parseCatalogCsv(csv), originalId);
}

/** 按 Unicode 码点定位简介的变化区间，保留两端没有变化的正文。 */
export function descriptionChange(before: string, after: string) {
  const a = Array.from(before);
  const b = Array.from(after);
  let start = 0, end = 0;
  const limit = Math.min(a.length, b.length);
  while (start < limit && a[start] === b[start]) start++;
  while (end < limit - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return {
    prefix: a.slice(0, start).join(""), suffix: a.slice(a.length - end).join(""),
    removed: a.slice(start, a.length - end).join(""), added: b.slice(start, b.length - end).join(""),
  };
}

/** 不同 commit 的同路径图片可能被覆盖，也可能完全没改。复用预览缓存比较实际文件。 */
export async function coverChanged(before: string, after: string) {
  if (before === after) return false;
  if (!before || !after) return true;
  const [oldBlob, newBlob] = await Promise.all([before, after].map((url) => fetchProxiedMediaBlob(url)));
  if (oldBlob.size !== newBlob.size) return true;
  const [a, b] = await Promise.all([oldBlob, newBlob].map(async (blob) => new Uint8Array(await blob.arrayBuffer())));
  return a.some((value, i) => value !== b[i]);
}
