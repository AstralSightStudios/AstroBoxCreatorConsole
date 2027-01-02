import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient, useIsMutating } from "@tanstack/react-query";
import { Badge, IconButton } from "@radix-ui/themes";
import { ArrowClockwise, ClockCounterClockwise, DotsThree, Eye, EyeSlash, Info } from "@phosphor-icons/react";
import { Button, Dialog, DropdownMenu, Popover, TextArea } from "~/components/ScaleAwareThemes";
import { toast } from "sonner";
import { renderCommentMarkdownHtml } from "../utils/comment";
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

const panelClass = "@container flex min-w-0 flex-col gap-2.5 rounded-[14px] border border-white/10 bg-nav-item p-3 text-sm";

const MAX_DRAFT_LINES = 20;

function ReviewDraftArea({ value, onChange, placeholder, preview }: {
  value: string;
  onChange: (text: string) => void;
  placeholder: string;
  preview: boolean;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const wasPreview = useRef(false);

  // scrollHeight includes padding and soft wraps. Measure without a scrollbar
  // so removing a line can shrink the field even at the scrolling threshold.
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    if (preview) {
      wasPreview.current = true;
      return;
    }
    const resize = () => {
      const style = getComputedStyle(el);
      const limit = Math.ceil(parseFloat(style.lineHeight) * MAX_DRAFT_LINES
        + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom));
      const scrollTop = el.scrollTop;
      el.style.overflowY = "hidden";
      el.style.height = "auto";
      const height = el.scrollHeight;
      el.style.height = Math.min(limit, height) + "px";
      el.style.overflowY = height > limit ? "auto" : "hidden";
      el.scrollTop = scrollTop;
    };
    resize();
    if (wasPreview.current) {
      wasPreview.current = false;
      if (value) el.focus({ preventScroll: true });
    }
    let width = el.offsetWidth;
    const observer = new ResizeObserver(() => {
      if (el.offsetWidth === width) return;
      width = el.offsetWidth;
      resize();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [value, preview]);

  return (
    <>
      <TextArea
        ref={input}
        rows={2}
        maxLength={1500}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={placeholder}
        placeholder={placeholder}
        resize="none"
        className={preview ? "hidden!" : "min-h-14!"}
      />
      {preview && (
        <div
          role="region"
          aria-label="Markdown 预览"
          tabIndex={0}
          style={{ maxHeight: `calc(${MAX_DRAFT_LINES}lh + 12px)` }}
          className="min-h-14 overflow-auto rounded-md border border-white/10 bg-black/15 px-2 py-1.5 text-sm leading-5 select-text [overflow-wrap:anywhere] [&_:is(h1,h2,h3,h4,h5,h6)]:font-semibold [&_h1]:text-lg [&_h2]:text-base [&_code]:rounded [&_code]:bg-white/10 [&_code]:px-1 [&_pre_code]:bg-transparent [&_img]:max-w-full [&_td]:border [&_th]:border [&_td]:border-white/20 [&_th]:border-white/20 [&_td]:px-1 [&_th]:px-1"
          dangerouslySetInnerHTML={{ __html: renderCommentMarkdownHtml(value) }}
        />
      )}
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
  const historyId = useId();
  const [preview, setPreview] = useState(false);
  useEffect(() => {
    if (!text.trim()) setPreview(false);
  }, [text]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [voteReason, setVoteReason] = useState("");
  const voteReasonSyncedKeyRef = useRef("");
  const members = useMembers(actor, leader);
  const query = useReviewerCase(actor, number, head.sha);
  const polling = !!query.data?.poll;
  useEffect(() => { setHistoryOpen(polling); }, [polling]);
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
  const historyToggle = c && (
    <button
      type="button"
      className="ml-auto inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded px-1 text-xs text-white/60 hover:bg-white/5 hover:text-white aria-expanded:text-sky-300"
      aria-expanded={historyOpen}
      aria-controls={historyId}
      aria-label={`审核记录，共 ${c.history.length} 条`}
      title="审核记录"
      onClick={() => setHistoryOpen(open => !open)}
    >
      <ClockCounterClockwise size={15} />
      <span className="@max-[340px]:hidden">记录</span>
      {c.history.length}
    </button>
  );
  const history = c && (
    <div id={historyId} hidden={!historyOpen}>
      {historyOpen && <History items={[...c.history].reverse()} />}
    </div>
  );
  const editor = canDraft && (
    <div key="draft-editor" className="flex min-w-0 flex-col gap-2">
      <ReviewAssistBar
        compact
        trailing={
          <>
            <Button
              type="button"
              size="1"
              color={preview ? "blue" : "gray"}
              variant={preview ? "solid" : "soft"}
              aria-label={preview ? "返回输入" : "Markdown 预览"}
              title={preview ? "返回输入" : "Markdown 预览"}
              aria-pressed={preview}
              disabled={!text.trim()}
              onClick={() => setPreview(show => !show)}
            >
              {preview ? <EyeSlash size={14} /> : <Eye size={14} />}
              <span className="@max-[400px]:sr-only">{preview ? "返回" : "预览"}</span>
            </Button>
            {historyToggle}
          </>
        }
        context={context}
        draft={text}
        onInsert={(s) => setText((old) => [old, s].filter(Boolean).join("\n"))}
      />
      {history}
      {previousVersion && (
        <p className="px-3 py-2 text-xs text-amber-200/85" role="status">
          作者已更新投稿，已保留上一版本的草稿，请核对后再提交。
        </p>
      )}
      <ReviewDraftArea
        preview={preview}
        value={text}
        onChange={setText}
        placeholder={c?.pending && leader ? "填写否决理由" : "填写公开审核理由或公投议题…"}
      />
    </div>
  );
  if (!c) {
    return (
      <section className={panelClass}>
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
    <section className={panelClass} aria-label="审核组">
      <div className="flex flex-wrap items-center gap-1.5 @max-[336px]:gap-1">
        <Badge color="gray">{levels[actor.level]}</Badge>
        <Badge>
          {{ edit: "常规更新", sensitive: "敏感更新", create: "新增资源", manual: "需要人工核验" }[c.kind]}
        </Badge>
        {c.locked && <Badge color="amber">已锁定</Badge>}
        {c.escalated && <Badge color="amber">已请求复核</Badge>}
        {c.claim && (
          <Badge color={c.claim.mine ? "green" : "amber"}>
            {c.claim.mine ? "锁单" : (
              <>
                <UserDisplayName username={c.claim.name} /> 审核中
              </>
            )}
          </Badge>
        )}
        {c.deferred && <Badge color="gray">已退回等待作者</Badge>}
        {c.staleWarnedAt && <Badge color="amber">已发5天催办预警</Badge>}
        {c.assigned && <Badge color="gray">{c.assigned === actor.id ? "已指派给我" : "已指定审核员"}</Badge>}
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {!canDraft && historyToggle}
          <IconButton
            size="1"
            variant="ghost"
            color="gray"
            className="m-0! size-7!"
            title="刷新状态"
            aria-label="刷新状态"
            disabled={updating}
            onClick={() => onRefreshDetail ? onRefreshDetail() : void query.refetch()}
          >
            <ArrowClockwise size={16} className={refreshingDetail ? "animate-spin" : undefined} />
          </IconButton>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger>
              <IconButton size="1" variant="ghost" color="gray" className="m-0! size-7!" aria-label="更多审核操作" title="更多审核操作">
                <DotsThree size={20} weight="bold" />
              </IconButton>
            </DropdownMenu.Trigger>
            <DropdownMenu.Content align="end" size="2">
              <DropdownMenu.Label>仅审核组</DropdownMenu.Label>
              <DropdownMenu.Item
                disabled={busy || (c.escalated && !regular)}
                onSelect={() => run(c.escalated ? "resolveEscalation" : "escalate", "")}
              >
                {c.escalated ? (regular ? "完成复核" : "已请求复核") : "请求复核"}
              </DropdownMenu.Item>
              {actor.level !== "trial" && !hasAnyPending && !c.poll && (
                <DropdownMenu.Item
                  title="不新增修改意见，移出派单池。作者提交或回复后自动重新入池"
                  disabled={busy || ((c.locked || claimedByOther) && !leader)}
                  onSelect={() => run("deferToAuthor", "")}
                >
                  退回等待作者
                </DropdownMenu.Item>
              )}
              {regular && !hasAnyPending && (!c.poll || c.mayEndPoll) && (
                <DropdownMenu.Item
                  disabled={busy || (!text.trim() && !c.poll) || ((c.locked || claimedByOther) && !leader)}
                  onSelect={() => run(c.poll ? "endPoll" : "poll", c.poll ? "" : text)}
                >
                  {c.poll ? "结束公投" : "发起公投"}
                </DropdownMenu.Item>
              )}
              {leader && (
                <>
                  <DropdownMenu.Separator />
                  <DropdownMenu.Sub>
                    <DropdownMenu.SubTrigger disabled={busy || hasAnyPending}>指定审核员</DropdownMenu.SubTrigger>
                    <DropdownMenu.SubContent>
                      <DropdownMenu.RadioGroup
                        value={c.assigned || "none"}
                        onValueChange={v => run("assign", v === "none" ? "" : v)}
                      >
                        <DropdownMenu.RadioItem value="none" disabled={busy || hasAnyPending}>不指定审核员</DropdownMenu.RadioItem>
                        {members.data
                          ?.filter(m => m.level !== "removed" && m.level !== "trial")
                          .map(m => (
                            <DropdownMenu.RadioItem key={m.id} value={m.id} disabled={busy || hasAnyPending}>
                              <UserDisplayName username={m.name} />
                            </DropdownMenu.RadioItem>
                          ))}
                      </DropdownMenu.RadioGroup>
                    </DropdownMenu.SubContent>
                  </DropdownMenu.Sub>
                  <DropdownMenu.Item
                    color="amber"
                    disabled={busy || hasAnyPending}
                    onSelect={() => run(c.locked ? "unlock" : "lock", "")}
                  >
                    {c.locked ? "解除锁定" : "暂停审核"}
                  </DropdownMenu.Item>
                  {claimedByOther && (
                    <DropdownMenu.Item color="amber" disabled={busy} onSelect={() => forceRelease.mutate()}>
                      释放他人锁单
                    </DropdownMenu.Item>
                  )}
                </>
              )}
            </DropdownMenu.Content>
          </DropdownMenu.Root>
        </div>
      </div>
      {!canDraft && history}
      {identityPending && !c.allowed.includes("approve") && (
        <p role="status" className="text-xs text-amber-200/85">请在「自动检查」确认第一作者身份后再通过。</p>
      )}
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
      {queuedChangesCount > 0 && c.allowed.includes("changes") && (
        <p className="text-xs text-white/60">已有 {queuedChangesCount} 条修改意见排队中，可继续补充。</p>
      )}
      {canDraft && (
        <div className="flex flex-wrap items-center gap-2 @max-[370px]:gap-1 @max-[370px]:[&_.rt-Button]:px-2! @max-[320px]:[&_.rt-Button]:text-xs! @max-[320px]:[&_.rt-Button]:px-1.5!">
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
              variant="soft"
              aria-label="要求修改并领取下一单"
              title="要求修改并领取下一单"
              disabled={busy || !text.trim()}
              onClick={() => send("changes", labels.changes, () => onClaimAfterChanges(number, head.sha))}
            >
              修改并下一单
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
          <Popover.Root>
            <Popover.Trigger>
              <IconButton size="1" variant="ghost" color="gray" className="m-0! ml-auto! size-7!" aria-label="审核提交说明" title="审核提交说明">
                <Info size={16} />
              </IconButton>
            </Popover.Trigger>
            <Popover.Content size="1" align="end" maxWidth="260px" className="text-xs">
              审核理由和用户名将公开。提交后可在等待期间撤回。
              {onClaimAfterChanges && "「修改并下一单」会在收到提交回执后自动领取下一单。"}
            </Popover.Content>
          </Popover.Root>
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
