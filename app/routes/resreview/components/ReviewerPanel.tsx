import { useEffect, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient, useIsMutating } from "@tanstack/react-query";
import { Badge, Select } from "@radix-ui/themes";
import { Button, Dialog, TextArea } from "~/components/ScaleAwareThemes";
import { toast } from "sonner";
import { useUiScaleViewport } from "~/components/UiScaleContext";
import {
  levels,
  ReviewerApi,
  type Reviewer,
} from "~/api/astrobox/reviewer";
import { ReviewAssistBar, type ReviewAssistContext } from "./assist/ReviewAssistBar";
import { getPendingItems, missingChangesReason } from "../reviewerState";
import { useReviewDecision } from "../useReviewDecision";
import { useReviewerCase } from "../useReviewerCase";
import { History, labels } from "./ReviewHistory";
import { UserDisplayName } from "~/components/UserDisplayName";

function useMembers(actor: Reviewer, enabled: boolean, fresh = false) {
  return useQuery({
    queryKey: ["reviewer-members", actor.id],
    queryFn: ReviewerApi.members,
    enabled,
    retry: false,
    staleTime: fresh ? 0 : 60_000,
    gcTime: 60_000,
  });
}

const MIN_DRAFT_HEIGHT = 72;

function ReviewDraftArea({ value, onChange, placeholder }: {
  value: string;
  onChange: (text: string) => void;
  placeholder: string;
}) {
  const { factor, logicalHeight } = useUiScaleViewport();
  const [height, setHeight] = useState(MIN_DRAFT_HEIGHT);
  const drag = useRef<{ id: number; y: number; height: number } | null>(null);
  const maxHeight = Math.max(160, Math.floor(logicalHeight * 0.6));
  const visibleHeight = Math.min(height, maxHeight);
  const resize = (next: number) =>
    setHeight(Math.max(MIN_DRAFT_HEIGHT, Math.min(maxHeight, Math.round(next))));

  return (
    <>
      <TextArea
        rows={3}
        maxLength={1500}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        resize="none"
        style={{ height: visibleHeight }}
      />
      <div
        role="separator"
        tabIndex={0}
        aria-label="调整审核回复框高度"
        aria-valuemin={MIN_DRAFT_HEIGHT}
        aria-valuemax={maxHeight}
        aria-valuenow={visibleHeight}
        title="上下拖动调整回复框高度"
        className="flex h-7 cursor-ns-resize touch-none select-none items-center justify-center text-white/40 hover:bg-white/5 hover:text-white/70 focus-visible:outline-offset-[-2px]"
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { id: event.pointerId, y: event.clientY, height: visibleHeight };
        }}
        onPointerMove={(event) => {
          const start = drag.current;
          if (start?.id !== event.pointerId) return;
          resize(start.height + (event.clientY - start.y) / factor);
        }}
        onLostPointerCapture={() => { drag.current = null; }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") resize(visibleHeight + 20);
          else if (event.key === "ArrowUp") resize(visibleHeight - 20);
          else if (event.key === "Home") resize(MIN_DRAFT_HEIGHT);
          else if (event.key === "End") resize(maxHeight);
          else return;
          event.preventDefault();
        }}
      >
        <span className="h-1 w-10 rounded-full bg-current" />
      </div>
    </>
  );
}

export function ReviewerPanel({
  actor,
  context,
  refreshingDetail,
  onRefreshDetail,
  onCaseActionDone,
  onClaimAfterChanges,
}: {
  actor: Reviewer;
  context: ReviewAssistContext;
  refreshingDetail?: boolean;
  onRefreshDetail?: () => void;
  onCaseActionDone?: (action: string) => void;
  onClaimAfterChanges?: (pr: number, sha: string) => void;
}) {
  const { number, head } = context.pull;
  const queryClient = useQueryClient();
  const leader = actor.level === "leader",
    regular = leader || actor.level === "regular";
  const { text, setText, previousVersion, send, withdraw, pending } = useReviewDecision(actor, number, head.sha);
  const dispatching = useIsMutating({ mutationKey: ["review-dispatch", actor.id, number] }) > 0;
  const [confirm, setConfirm] = useState(false);
  const [voteReason, setVoteReason] = useState("");
  const voteReasonSyncedKeyRef = useRef("");
  const members = useMembers(actor, leader);
  const query = useReviewerCase(actor, number, head.sha);
  const myVote = query.data?.votes.find((v) => v.id === actor.id);
  const pollKey = `${number}:${head.sha}`;
  useEffect(() => {
    setVoteReason("");
    voteReasonSyncedKeyRef.current = "";
  }, [pollKey]);
  useEffect(() => {
    if (!query.data || voteReasonSyncedKeyRef.current === pollKey) return;
    voteReasonSyncedKeyRef.current = pollKey;
    if (myVote?.reason) setVoteReason(myVote.reason);
  }, [pollKey, query.data, myVote?.reason]);
  const forceRelease = useMutation({
    mutationFn: () => ReviewerApi.releaseClaim(number, false),
    onSuccess: () => {
      toast.success("已释放该派单锁定");
      void queryClient.invalidateQueries({ queryKey: ["reviewer-hub"] });
      void queryClient.invalidateQueries({ queryKey: ["reviewer-overview"] });
      void query.refetch();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const act = useMutation({
    mutationFn: ({
      action,
      value,
      identityVersion,
      decisionId,
      reason,
    }: {
      action: string;
      value: string;
      identityVersion?: string;
      decisionId?: string;
      reason?: string;
    }) => ReviewerApi.act(number, head.sha, action, value, identityVersion, decisionId, reason),
    onSuccess: (_, op) => {
      if (["poll", "veto"].includes(op.action)) setText((draft) => draft === op.value ? "" : draft);
      toast.success(
        op.action === "verifyAuthor"
          ? "已忽略第一作者身份问题"
          : op.action === "revokeAuthor"
            ? "已撤销忽略，通过按钮已禁用"
            : op.action === "deferToAuthor"
              ? "已退回等待作者并释放锁单"
              : op.action === "vote"
                ? "已提交公投投票"
                : "已记录审核操作",
      );
      void queryClient.invalidateQueries({ queryKey: ["reviewer-hub"] });
      void queryClient.invalidateQueries({ queryKey: ["reviewer-overview"] });
      if (["poll", "escalate", "deferToAuthor"].includes(op.action)) {
        onCaseActionDone?.(op.action);
      }
    },
    onError: (e) => toast.error(e.message),
    onSettled: () => {
      setConfirm(false);
      void query.refetch();
    },
  });
  const c = query.data;
  const canDraft = regular || actor.level === "junior";
  const editor = canDraft && (
    <div key="draft-editor" className="overflow-hidden rounded-lg border border-white/10">
      <ReviewAssistBar
        context={context}
        draft={text}
        onInsert={(s) => setText((old) => [old, s].filter(Boolean).join("\n"))}
      />
      {previousVersion && (
        <p className="px-3 py-2 text-xs text-amber-200/85" role="status">
          作者已更新投稿，已保留上一版本的草稿，请核对后再提交。
        </p>
      )}
      <ReviewDraftArea
        value={text}
        onChange={setText}
        placeholder={c?.pending && leader ? "填写否决理由" : "填写公开审核理由或公投议题，提交前请核对操作范围"}
      />
    </div>
  );
  if (!c) {
    return (
      <section className="flex flex-col gap-3 rounded-[14px] border border-white/10 bg-nav-item p-4 text-sm">
        <div role="status" className="flex items-center gap-2 text-white/60">
          {query.error?.message ?? "正在核对投稿归属和变更范围…"}
          {query.error && (
            <Button
              size="1"
              variant="ghost"
              disabled={query.isFetching || refreshingDetail}
              onClick={() => onRefreshDetail ? onRefreshDetail() : void query.refetch()}
            >
              重试
            </Button>
          )}
        </div>
        {editor}
        {canDraft && <Button variant="soft" color="gray" className="self-end" disabled>要求修改</Button>}
      </section>
    );
  }
  // 后台轮询刷新不应禁用决定按钮：服务端在 act 时会重新核验版本与权限，
  // 否则未核验身份时的 30 秒轮询会让「要求修改 / 拒绝」周期性变灰。
  const updating = pending || dispatching || act.isPending || forceRelease.isPending || !!refreshingDetail;
  const busy = updating || !!query.error;
  const reason = query.error
    ? `审核状态未能更新，请刷新后再提交。${query.error.message}`
    : missingChangesReason(c, actor);
  const missingChanges = canDraft && !c.allowed.includes("changes");
  const run = (action: string, value = text, decisionId?: string, voteReasonText?: string) =>
    act.mutate({ action, value, decisionId, reason: voteReasonText });
  const pendingItems = getPendingItems(c);
  const hasAnyPending = pendingItems.length > 0;
  const queuedChangesCount = pendingItems.filter((item) => item.action === "changes").length;
  const approvePending = pendingItems.find((item) => item.action === "approve" && item.state === "waiting");
  const choices = ["approve", "changes", "reject", "abstain"];
  const claimedByOther = !!c.claim && !c.claim.mine;
  // 「通过」被禁用的唯一原因是否是身份未确认：锁定、指派、公投、待执行决定另有提示，
  // 不能借身份问题的名义展示，也不能反过来影响要求修改/拒绝。
  const canActOnCase =
    !hasAnyPending && !c.poll && !c.conflict &&
    (leader || (!c.locked && !claimedByOther && (!c.assigned || c.assigned === actor.id)));
  const identityPending = !!c.identity && !c.identity.verifiedBy && regular && canActOnCase;
  return (
    <section className="flex flex-col gap-3 rounded-[14px] border border-white/10 bg-nav-item p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <strong>审核组</strong>
        <Badge color="gray">{levels[actor.level]}</Badge>
        <Badge>
          {{ edit: "常规更新", sensitive: "敏感更新", create: "新增资源", manual: "需要人工核验" }[c.kind]}
        </Badge>
        {c.locked && <Badge color="amber">已锁定</Badge>}
        {c.claim && (
          <Badge color={c.claim.mine ? "green" : "amber"}>
            {c.claim.mine ? "我已锁单" : (
              <>
                <UserDisplayName username={c.claim.name} /> 审核中
              </>
            )}
          </Badge>
        )}
        {c.deferred && <Badge color="gray">已退回等待作者</Badge>}
        {c.staleWarnedAt && <Badge color="amber">已发5天催办预警</Badge>}
        {c.assigned && <Badge color="gray">{c.assigned === actor.id ? "已指派给我" : "已指定审核员"}</Badge>}
        <Button
          size="1"
          variant="ghost"
          color="gray"
          className="ml-auto!"
          disabled={updating}
          onClick={() => {
            if (onRefreshDetail) onRefreshDetail();
            else void query.refetch();
          }}
        >
          刷新状态
        </Button>
      </div>
      {(reason || missingChanges) && (
        <p role="status" className="text-xs text-amber-200/85">
          {reason || (query.isFetching ? "正在更新审核权限…" : "未获取到审核权限，请刷新状态后重试。")}
        </p>
      )}
      {hasAnyPending && (
        <div className="flex flex-col gap-2 rounded-lg bg-white/5 p-3">
          {pendingItems.length > 1 && (
            <div className="text-xs font-medium text-white/75">
              待执行队列 · {pendingItems.length} 条（将依次提交仓库）
            </div>
          )}
          {pendingItems.map((item, idx) => (
            <div
              key={item.id}
              className="flex flex-wrap items-center gap-2 rounded-md bg-white/[0.03] px-2.5 py-2"
            >
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                <span>
                  {pendingItems.length > 1 ? `#${idx + 1} · ` : ""}
                  <UserDisplayName username={item.name} /> · {labels[item.action]} ·{" "}
                  {item.state === "waiting"
                    ? "预计 " + new Date(item.due).toLocaleTimeString() + " 提交仓库"
                    : labels[item.state]}
                </span>
                {item.reason && (
                  <span
                    className="max-w-[360px] truncate text-xs text-white/60"
                    title={item.reason}
                  >
                    「{item.reason.replace(/\s+/g, " ")}」
                  </span>
                )}
              </div>
              {item.state !== "executing" && (
                <div className="flex flex-wrap items-center gap-2">
                  {(item.mine || leader) && (
                    <Button
                      size="1"
                      disabled={act.isPending || !item.id}
                      onClick={() => withdraw(item.id)}
                    >
                      撤回
                    </Button>
                  )}
                  {leader && (
                    <Button
                      size="1"
                      color="red"
                      disabled={busy || !text.trim()}
                      onClick={() => run("veto", text, item.id)}
                    >
                      填写理由后否决
                    </Button>
                  )}
                  {leader && item.state === "waiting" && item.action === "approve" && (
                    <Button size="1" disabled={busy} onClick={() => setConfirm(true)}>
                      立即执行
                    </Button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      <details open={c.poll || undefined}>
        <summary className="cursor-pointer text-white/70">审核记录 · {c.history.length}</summary>
        <History items={[...c.history].reverse()} />
      </details>
      {(c.poll || c.votes.length > 0) && (() => {
        const latestPollEntry = [...c.history].reverse().find((h) => h.action === "poll");
        const choiceColor = (choice: string): "green" | "amber" | "red" | "gray" =>
          choice === "approve" ? "green" : choice === "changes" ? "amber" : choice === "reject" ? "red" : "gray";
        return (
          <div className="flex flex-col gap-2.5 rounded-lg border border-white/10 bg-white/[0.03] p-3">
            <div className="flex flex-wrap items-center gap-2">
              <strong className="text-white/90">{c.poll ? "公投中" : "公投已结束"}</strong>
              <Badge color="gray">{c.votes.length} 票</Badge>
              {latestPollEntry?.name && (
                <span className="text-xs text-white/55">
                  由 {latestPollEntry.name} 发起
                </span>
              )}
            </div>
            {latestPollEntry?.text && (
              <div className="rounded-md bg-white/[0.04] px-2.5 py-2 text-xs whitespace-pre-wrap break-words text-white/80">
                <span className="text-white/55">议题：</span>
                {latestPollEntry.text}
              </div>
            )}
            {c.poll && (
              <TextArea
                rows={2}
                maxLength={1000}
                value={voteReason}
                onChange={(e) => setVoteReason(e.target.value)}
                disabled={busy}
                placeholder="可选：填写你的投票理由（仅审核组内部可见），再点击下方选项投票或更新理由"
              />
            )}
            <div className="flex flex-wrap items-center gap-2">
              {choices.map((v) => {
                const selected = c.votes.some((x) => x.id === actor.id && x.choice === v);
                return (
                  <Button
                    size="1"
                    key={v}
                    color={selected ? choiceColor(v) : "gray"}
                    variant={selected ? "solid" : "soft"}
                    disabled={busy || !c.poll}
                    onClick={() => run("vote", v, undefined, voteReason)}
                  >
                    {labels[v]} {c.votes.filter((x) => x.choice === v).length}
                  </Button>
                );
              })}
              {c.poll && myVote && (
                <span className="text-xs text-white/55">
                  已投「{labels[myVote.choice] ?? myVote.choice}」，修改理由后点击任意选项可更新
                </span>
              )}
            </div>
            {c.votes.length > 0 && (
              <div className="flex flex-col gap-1.5 border-t border-white/10 pt-2">
                {c.votes.map((v) => (
                  <div
                    key={v.id}
                    className="flex flex-col gap-1 rounded-md bg-white/[0.03] px-2.5 py-1.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <strong className="text-white/90">{v.name || "审核员"}</strong>
                      {v.level && <Badge color="gray">{levels[v.level]}</Badge>}
                      <Badge color={choiceColor(v.choice)}>{labels[v.choice] ?? v.choice}</Badge>
                      {v.at && (
                        <span className="text-white/45">{new Date(v.at).toLocaleString()}</span>
                      )}
                    </div>
                    {v.reason ? (
                      <p className="whitespace-pre-wrap break-words text-white/80">{v.reason}</p>
                    ) : (
                      <p className="text-white/40">未填写投票理由</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })()}
      {editor}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-white/60">仅审核组</span>
        <Button
          variant="soft"
          color="gray"
          size="1"
          disabled={busy || (c.escalated && !regular)}
          onClick={() => run(c.escalated ? "resolveEscalation" : "escalate", "")}
        >
          {c.escalated ? (regular ? "完成复核" : "已请求复核") : "请求复核"}
        </Button>
        {actor.level !== "trial" && !hasAnyPending && !c.poll && (
          <Button
            variant="soft"
            color="gray"
            size="1"
            title="不新增修改意见，直接将此 PR 移出派单池并保持等待作者状态；作者下次提交或回复后会自动重新入池"
            disabled={busy || ((c.locked || claimedByOther) && !leader)}
            onClick={() => run("deferToAuthor", "")}
          >
            退回等待作者
          </Button>
        )}
        {regular && !hasAnyPending && (!c.poll || c.mayEndPoll) && (
          <Button
            variant="soft"
            color="gray"
            size="1"
            disabled={busy || (!text.trim() && !c.poll) || ((c.locked || claimedByOther) && !leader)}
            onClick={() => run(c.poll ? "endPoll" : "poll", c.poll ? "" : text)}
          >
            {c.poll ? "结束公投" : "发起公投"}
          </Button>
        )}
        {leader && (
          <>
            {claimedByOther && (
              <Button
                size="1"
                variant="soft"
                color="amber"
                disabled={busy}
                onClick={() => forceRelease.mutate()}
              >
                释放他人锁单
              </Button>
            )}
            <Button
              size="1"
              variant="soft"
              color="amber"
              disabled={busy || hasAnyPending}
              onClick={() => run(c.locked ? "unlock" : "lock", "")}
            >
              {c.locked ? "解除锁定" : "暂停审核"}
            </Button>
            <Select.Root
              value={c.assigned || "none"}
              disabled={busy || hasAnyPending}
              onValueChange={(v) => run("assign", v === "none" ? "" : v)}
            >
              <Select.Trigger variant="soft" color="gray" />
              <Select.Content>
                <Select.Item value="none">不指定审核员</Select.Item>
                {members.data
                  ?.filter((m) => m.level !== "removed" && m.level !== "trial")
                  .map((m) => (
                    <Select.Item key={m.id} value={m.id}>
                      <UserDisplayName username={m.name} />
                    </Select.Item>
                  ))}
              </Select.Content>
            </Select.Root>
          </>
        )}
      </div>
      {canDraft && (
        <div className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-3">
          <span className="mr-auto text-xs text-white/60">
            {queuedChangesCount > 0 && c.allowed.includes("changes")
              ? `已有 ${queuedChangesCount} 条修改意见排队中，可继续连续提交要求修改`
              : "将公开审核理由及用户名 · 提交后可撤回"}
          </span>
          {c.allowed.map((k) => (
            <Button
              key={k}
              variant={k === "approve" ? "solid" : "soft"}
              color={k === "reject" ? "red" : k === "approve" ? "green" : "gray"}
              disabled={busy || (k !== "approve" && !text.trim())}
              onClick={() => send(k, labels[k])}
            >
              {labels[k]}
            </Button>
          ))}
          {onClaimAfterChanges && actor.level !== "trial" && c.allowed.includes("changes") &&
            (c.claim?.mine && c.claim.sha === head.sha || pendingItems.some(item => item.mine && item.action === "changes")) && (
            <Button
              color="amber"
              disabled={busy || !text.trim()}
              onClick={() => send("changes", labels.changes, () => onClaimAfterChanges(number, head.sha))}
            >
              要求修改并领取下一单
            </Button>
          )}
          {missingChanges && (
            <Button variant="soft" color="gray" disabled title={reason || "尚未取得审核权限"}>
              要求修改
            </Button>
          )}
          {identityPending && !c.allowed.includes("approve") && (
            <Button
              variant="soft"
              color="gray"
              disabled
              title="请前往「自动检查」完成第一作者身份确认后再通过"
            >
              通过
            </Button>
          )}
        </div>
      )}
      <Dialog.Root open={confirm} onOpenChange={setConfirm}>
        <Dialog.Content maxWidth="460px">
          <Dialog.Title>立即执行通过决定 #{number}</Dialog.Title>
          <Dialog.Description>
            将跳过剩余等待时间，仓库开始执行后无法撤回。
          </Dialog.Description>
          <div className="mt-4 flex justify-end gap-2">
            <Dialog.Close>
              <Button variant="soft" color="gray">
                返回
              </Button>
            </Dialog.Close>
            <Button disabled={busy || !approvePending} onClick={() => {
              setConfirm(false);
              run("expedite", "", approvePending?.id);
            }}>
              确认立即执行
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Root>
    </section>
  );
}

export function ReviewInvitation({
  invite,
  onDone,
}: {
  invite: import("~/api/astrobox/reviewer").Invitation;
  onDone: () => void;
}) {
  const reply = useMutation({
    mutationFn: (accept: boolean) => ReviewerApi.respond(invite.token, accept),
    onSuccess: (_, accept) => {
      toast.success(accept ? "已加入审核组" : "已拒绝邀请");
      onDone();
    },
    onError: (e) => {
      toast.error(e.message);
      onDone();
    },
  });
  return (
    <div className="mx-auto mt-12 max-w-md rounded-2xl border border-white/10 bg-nav-item p-5">
      <h2 className="text-lg font-semibold">审核组邀请</h2>
      <p className="mt-3 break-words text-sm">
        {invite.from} 邀请你成为 AstroBox 资源{levels[invite.level]}。
      </p>
      <p className="my-3 text-sm text-white/60">
        邀请有效期至 {new Date(invite.expires).toLocaleString()}。接受后即可在此查看投稿。
      </p>
      <div className="flex justify-end gap-3">
        <Button variant="soft" color="gray" disabled={reply.isPending} onClick={() => reply.mutate(false)}>
          拒绝
        </Button>
        <Button disabled={reply.isPending} onClick={() => reply.mutate(true)}>
          接受邀请
        </Button>
      </div>
    </div>
  );
}
