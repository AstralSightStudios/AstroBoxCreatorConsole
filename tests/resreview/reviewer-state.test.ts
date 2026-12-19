import { expect, test } from "bun:test";
import { QueryClient } from "@tanstack/react-query";
import type { ReviewCase, Reviewer } from "../../app/api/astrobox/reviewer";
import {
  changeDraft,
  clearSentDraft,
  getPendingItems,
  MAX_PENDING_CHANGES,
  missingChangesReason,
  needsCaseRetry,
  reviewDraftKey,
  type ReviewDraft,
} from "../../app/routes/resreview/reviewerState";

const actor: Reviewer = { id: "r", name: "R", level: "regular", core: false };
const base: ReviewCase = {
  kind: "edit", allowed: [], execute: true, conflict: false, escalated: false,
  locked: false, assigned: "", poll: false, votes: [], history: [],
};

test("refreshing the case keeps the draft across revisions and isolates PRs and reviewers", async () => {
  const client = new QueryClient();
  const key = reviewDraftKey(actor.id, 42);
  const text = "请补充描述\n并更新截图";
  client.setQueryData(key, changeDraft(undefined, "v1", text));
  await client.invalidateQueries({ queryKey: ["reviewer-case", actor.id, 42] });
  const draft = client.getQueryData<ReviewDraft>(key)!;
  expect(draft).toEqual({ text, sha: "v1" });
  expect(changeDraft(draft, "v2", (old) => old || "撤回的旧内容")).toBe(draft);
  expect(changeDraft(draft, "v2", (old) => old + "。")).toEqual({ text: text + "。", sha: "v2" });
  expect(client.getQueryData(reviewDraftKey("other", 42))).toBeUndefined();
  expect(client.getQueryData(reviewDraftKey(actor.id, 43))).toBeUndefined();
  client.clear();
});

test("late delivery only clears the exact submitted draft", () => {
  const sent = changeDraft(undefined, "v1", "first");
  const next = changeDraft(sent, "v2", "second");
  expect(clearSentDraft(next, sent)).toBe(next);
  expect(clearSentDraft(changeDraft(next, "v2", "first"), sent)?.text).toBe("first");
  expect(clearSentDraft(sent, sent)?.text).toBe("");
});

test("retry missing decisions and transient GitHub reads without granting permission", () => {
  expect(needsCaseRetry(base, actor)).toBe(true);
  expect(needsCaseRetry({ ...base, kind: "manual", message: "读取 GitHub 投稿失败（HTTP 502）" }, actor)).toBe(true);
  expect(needsCaseRetry({ ...base, kind: "manual", message: "索引已变化" }, actor)).toBe(false);
  expect(base.allowed).toEqual([]);
  const unverified: ReviewCase = { ...base, allowed: ["changes", "reject"] };
  expect(needsCaseRetry(unverified, actor)).toBe(false);
  expect(missingChangesReason(unverified, actor)).toBe("");
});

test("do not retry a real restriction as a missing decision", () => {
  for (const patch of [{ locked: true }, { poll: true }, { conflict: true }, { assigned: "other" }, { execute: false }]) {
    const review = { ...base, ...patch };
    expect(needsCaseRetry(review, actor)).toBe(false);
    expect(missingChangesReason(review, actor)).toBeTruthy();
  }
  expect(needsCaseRetry(base, { ...actor, level: "trial" })).toBe(false);
  expect(needsCaseRetry({ ...base, kind: "create" }, { ...actor, level: "junior" })).toBe(false);
});

test("queued changes keep changes available until queue cap or terminal decision", () => {
  const item = (id: string, action: "changes" | "approve" = "changes") => ({
    id,
    action,
    state: "waiting" as const,
    due: Date.now() + 30_000,
    name: "R",
    mine: true,
    reason: `理由 ${id}`,
  });
  const queuedCase: ReviewCase = {
    ...base,
    allowed: ["changes"],
    pending: item("1"),
    pendingList: [item("1"), item("2")],
  };
  expect(getPendingItems(queuedCase)).toHaveLength(2);
  expect(missingChangesReason(queuedCase, actor)).toBe("");
  expect(needsCaseRetry(queuedCase, actor)).toBe(false);

  const terminalCase: ReviewCase = {
    ...base,
    allowed: [],
    pending: item("a", "approve"),
    pendingList: [item("a", "approve")],
  };
  expect(missingChangesReason(terminalCase, actor)).toContain("终审决定");
  expect(needsCaseRetry(terminalCase, actor)).toBe(false);

  const fullCase: ReviewCase = {
    ...base,
    allowed: [],
    pendingList: Array.from({ length: MAX_PENDING_CHANGES }, (_, i) => item(String(i))),
  };
  expect(missingChangesReason(fullCase, actor)).toContain("上限");
});
