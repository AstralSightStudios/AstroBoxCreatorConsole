import { ReviewerApi, type ServerReviewCheckResponse } from "~/api/astrobox/reviewer";
import { ReviewAssistApi } from "~/api/astrobox/review";
import type { GithubPullFile } from "~/api/github/pr-review";
import { ccT } from "~/i18n/core";
import { runResourceRuleChecks, withKernReview, type ResourceRuleCheckResult } from "./rule-checks";
import { buildRuleCheckCacheKey } from "./rule-check-cache";
import type { PrResourcePreview } from "./types";

export type ServerCheckMeta = Pick<ServerReviewCheckResponse, "computedAt" | "cached" | "trigger">;
type Outcome = { result: ResourceRuleCheckResult; serverMeta?: ServerCheckMeta };
type Input = {
  prFiles: GithubPullFile[];
  token: string;
  astroboxToken?: string;
};

export async function readServerChecks(pr: number, sha: string, reviewer: boolean, force = false) {
  const api = reviewer ? ReviewerApi : ReviewAssistApi;
  try {
    const response = force ? await api.refreshChecks(pr, sha) : await api.checks(pr, sha);
    if (!response?.resources?.length) return undefined;
    if (response.pr !== pr || response.sha !== sha) throw new Error(ccT("版本已变更"));
    return response;
  } catch (error) {
    // 服务端不支持此投稿或未提供检查结果。权限、网络等其他错误仍交给前台处理。
    const status = (error as { status?: number } | null)?.status;
    if (status === 404 || status === 422 || status === 501) return undefined;
    throw error;
  }
}

export async function resolveRuleCheck(
  preview: PrResourcePreview,
  input: Input,
  response?: ServerReviewCheckResponse,
  forceFresh = false,
  onLocal?: () => void,
): Promise<Outcome> {
  if (response) {
    const id = (preview.manifest?.item?.id || preview.entry.id || "").trim();
    const picked = response.resources?.find(item => item.resourceId === id)?.result;
    if (picked) {
      const { computedAt, cached, trigger } = response;
      return { result: await withKernReview(preview, picked), serverMeta: { computedAt, cached, trigger } };
    }
  }
  if (!input.token) throw new Error(ccT("未登录 GitHub"));
  onLocal?.();
  return { result: await runResourceRuleChecks({ preview, ...input, forceFresh }) };
}

// 仅成功领取且通过实时 head、base 核对的快照才会把同一份文件列表交给面板。
// 预检不写全局缓存，未命中的候选随文件列表一起释放。
type Pending = Promise<Outcome | undefined>;
const pending = new WeakMap<GithubPullFile[], { tasks: Map<string, Pending>; expires: number }>();

function taskKey(pr: number, sha: string, resource: PrResourcePreview, input: Input) {
  return pr + "@" + sha + "\n" +
    buildRuleCheckCacheKey(resource, input.prFiles, input.token, input.astroboxToken);
}

export function findPreloadedCheck(
  pr: number, sha: string, resource: PrResourcePreview, prFiles: GithubPullFile[],
  tokens: string[], astroboxToken?: string,
) {
  const batch = pending.get(prFiles);
  if (!batch || Date.now() >= batch.expires) return;
  for (const token of tokens) {
    const task = batch.tasks.get(taskKey(pr, sha, resource, { prFiles, token, astroboxToken }));
    if (task) return { token, task };
  }
}

export async function preloadRuleChecks(
  pr: number, sha: string, resources: PrResourcePreview[], input: Input,
  expires: number, current: () => boolean, onLocal: () => void,
) {
  if (!resources.length || !current()) return true;
  const tasks = new Map<string, Pending>();
  pending.set(input.prFiles, { tasks, expires });
  // 一单一次 GET，多资源逐个补查。接单时可直接等待已开始的任务。
  let server: Promise<ServerReviewCheckResponse | undefined> | undefined;
  let ready = true;
  for (const resource of resources) {
    if (!current()) return false;
    const key = taskKey(pr, sha, resource, input);
    server ??= input.astroboxToken && /^[a-f0-9]{40}$/.test(sha)
      ? readServerChecks(pr, sha, true) : Promise.resolve(undefined);
    const task = server.then(response => {
      if (!current()) return;
      return resolveRuleCheck(resource, input, response, false, onLocal);
    }).catch(() => undefined);
    tasks.set(key, task);
    const value = await task;
    if (!value || value.result.cacheable === false) {
      tasks.delete(key);
      ready = false;
    }
  }
  return ready;
}
