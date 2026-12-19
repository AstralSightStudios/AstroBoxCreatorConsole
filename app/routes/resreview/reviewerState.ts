import type { ReviewCase, ReviewPendingItem, Reviewer } from "~/api/astrobox/reviewer";

export const MAX_PENDING_CHANGES = 15;

export function getPendingItems(
  c: Pick<ReviewCase, "pending" | "pendingList"> | null | undefined,
): ReviewPendingItem[] {
  if (Array.isArray(c?.pendingList)) return c.pendingList;
  return c?.pending ? [c.pending] : [];
}

export function reviewDraftKey(actorId: string, pr: number) {
  return ["reviewer-draft", actorId, pr] as const;
}

export interface ReviewDraft {
  text: string;
  sha: string;
}

export function changeDraft(old: ReviewDraft | undefined, sha: string, value: string | ((prev: string) => string)) {
  const previous = old?.text ?? "";
  const text = typeof value === "string" ? value : value(previous);
  return old && text === previous ? old : { text, sha };
}

// A completed request for a previous revision must not erase a newer draft.
export function clearSentDraft(current: ReviewDraft | undefined, sent: ReviewDraft) {
  return current === sent ? { text: "", sha: sent.sha } : current;
}

export function missingChangesReason(c: ReviewCase, actor: Reviewer) {
  if (c.allowed.includes("changes")) return "";
  if (c.message) return c.message;
  if (c.conflict) return "存在利益冲突或 GitHub 绑定异常，请交由其他审核员处理。";
  if (!c.execute) return "当前仅开放内部协作。";
  const pendingItems = getPendingItems(c);
  if (pendingItems.some((item) => item.action !== "changes")) {
    return "已有终审决定，执行结束或撤回后才能再次提交。";
  }
  if (pendingItems.filter((item) => item.action === "changes").length >= MAX_PENDING_CHANGES) {
    return "待发送的修改意见已达队列上限，请等待部分执行完成或撤回后再继续。";
  }
  if (pendingItems.length > 0) return "已有审核决定，执行结束或撤回后才能再次提交。";
  if (c.poll) return "公投结束后可以继续审批。";
  if (actor.level !== "leader") {
    if (c.locked) return "审核已暂停，需 Leader 解锁。";
    if (c.claim && !c.claim.mine) {
      return `这份投稿正由 ${c.claim.name} 锁定审核中（预计 ${new Date(c.claim.expiresAt).toLocaleTimeString()} 无操作后自动释放）。`;
    }
    if (c.assigned && c.assigned !== actor.id) return "这份投稿已指派给其他审核员。";
  }
  if (actor.level === "trial") return "试用审核无终审权，投稿由上级审核员审批；如处于公投中可参与投票。";
  if (c.kind === "manual") return "投稿需要人工核验，请联系 Leader。";
  if (actor.level === "junior" && c.kind !== "edit") return "此类投稿需普通审核或 Leader 审批。";
  return "";
}

// Some transient GitHub read failures are returned as a successful manual case.
// Never infer a grant locally. Re-read once if the server sent no usable decision.
export function needsCaseRetry(c: ReviewCase, actor: Reviewer) {
  if (c.allowed.includes("changes") || getPendingItems(c).length > 0 || c.poll || !c.execute || c.conflict) return false;
  return !missingChangesReason(c, actor) || /^读取 GitHub 投稿失败（HTTP (404|5\d\d)）/.test(c.message ?? "");
}
