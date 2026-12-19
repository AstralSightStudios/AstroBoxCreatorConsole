import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Badge, Select, Tabs } from "@radix-ui/themes";
import { Button, Dialog, TextArea } from "~/components/ScaleAwareThemes";
import { toast } from "sonner";
import {
  levels,
  ReviewerApi,
  type Reviewer,
  type Level,
  type ReviewEvent,
} from "~/api/astrobox/reviewer";
import { ReviewOperations } from "./ReviewOperations";
import { ReviewAssistBar, type ReviewAssistContext } from "./assist/ReviewAssistBar";
import { getPendingItems, missingChangesReason } from "../reviewerState";
import { useReviewDecision } from "../useReviewDecision";
import { useReviewerCase } from "../useReviewerCase";

const labels: Record<string, string> = {
  verifyAuthor: "已忽略第一作者身份问题",
  revokeAuthor: "已撤销忽略",
  resolveEscalation: "完成复核",
  report: "登记事故",
  resolve: "处理完成",
  void: "撤销登记",
  escalate: "请求复核",
  deferToAuthor: "退回等待作者",
  staleWarn: "5天未跟进预警",
  staleClose: "超7天自动关闭",
  poll: "发起公投",
  endPoll: "结束公投",
  vote: "投票",
  assign: "指定审核员",
  lock: "暂停审核",
  unlock: "解除锁定",
  approve: "通过",
  reject: "拒绝",
  changes: "要求修改",
  abstain: "保留意见",
  cancel: "撤销",
  veto: "否决并锁定",
  expedite: "立即执行",
  cancelled: "已撤销",
  overruled: "被否决",
  outdated: "版本已更新",
  expired: "已过期",
  sent: "提交仓库校验",
  executing: "仓库执行中",
  success: "仓库已执行",
  failure: "执行失败",
  partial: "部分成功，请核对仓库",
};
function History({ items }: { items: (ReviewEvent & { pr?: number })[] }) {
  return (
    <div className="max-h-64 overflow-y-auto divide-y divide-white/10">
      {items.length === 0 && <p className="text-sm text-white/60">暂无记录</p>}
      {items.map((item, i) => (
        <div key={i} className="py-2 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            {item.pr && <span>#{item.pr}</span>}
            <strong>{item.name}</strong>
            <span>{labels[item.action] ?? item.action}</span>
            <span className="text-xs text-white/50">
              {levels[item.level]} · {item.sha.slice(0, 8)} · {new Date(item.at).toLocaleString()}
            </span>
          </div>
          <div className="whitespace-pre-wrap break-all">
            {["vote", "success", "partial"].includes(item.action)
              ? (labels[item.text] ?? item.text)
              : item.text}
          </div>
        </div>
      ))}
    </div>
  );
}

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
export function ReviewTeam({ actor }: { actor: Reviewer }) {
  const [open, setOpen] = useState(false);
  const [username, setUsername] = useState("");
  const [level, setLevel] = useState<Level>("trial");
  const [confirm, setConfirm] = useState(false);
  const members = useMembers(actor, open && actor.level === "leader", true);
  const audit = useQuery({
    queryKey: ["reviewer-audit", actor.id],
    queryFn: ReviewerApi.audit,
    enabled: open && actor.level === "leader",
    retry: false,
    gcTime: 0,
  });
  const save = useMutation({
    mutationFn: () => ReviewerApi.set(username.trim(), level),
    onSuccess: (result) => {
      setConfirm(false);
      setUsername("");
      setLevel("trial");
      void members.refetch();
      toast.success(
        result.invited
          ? "邀请已生成，请对方前往 PR 审核页确认"
          : result.withdrawn
            ? "邀请已撤回"
            : "审核资格已更新",
      );
    },
    onError: (e) => toast.error(e.message),
  });
  const target = members.data?.find((m) => m.name === username.trim());
  const inviting = level !== "removed" && (!target || target.level === "removed");
  if (actor.level !== "leader") return null;
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        setConfirm(false);
      }}
    >
      <Dialog.Trigger>
        <Button variant="soft" color="gray">
          审核组管理
        </Button>
      </Dialog.Trigger>
      <Dialog.Content maxWidth="850px">
        <Dialog.Title>审核组管理</Dialog.Title>
        <Dialog.Description size="2" color="gray">
          新成员须在 PR 审核页接受邀请。已有成员的等级变更立即生效，只有 Core Dev 可以管理 Leader。
        </Dialog.Description>
        <Tabs.Root defaultValue="members" className="mt-3">
          <Tabs.List>
            <Tabs.Trigger value="members">成员</Tabs.Trigger>
            <Tabs.Trigger value="ops">统计与追溯</Tabs.Trigger>
            <Tabs.Trigger value="audit">最近操作</Tabs.Trigger>
          </Tabs.List>
          <Tabs.Content value="members">
            <div className="my-4 flex flex-wrap items-center gap-2">
              <input
                className="min-w-0 flex-1 rounded-lg bg-white/10 px-3 py-2 text-sm"
                placeholder="准确的 AstroBox 用户名"
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value);
                  setConfirm(false);
                }}
              />
              <Select.Root
                value={level}
                onValueChange={(v) => {
                  setLevel(v as Level);
                  setConfirm(false);
                }}
              >
                <Select.Trigger />
                <Select.Content>
                  {Object.entries(levels)
                    .filter(([k]) => k !== "leader" || actor.core)
                    .map(([k, v]) => (
                      <Select.Item key={k} value={k}>
                        {v}
                      </Select.Item>
                    ))}
                </Select.Content>
              </Select.Root>
              <Button
                disabled={
                  !username.trim() ||
                  save.isPending ||
                  members.isLoading ||
                  !!members.error ||
                  (inviting && !!target?.invitation)
                }
                onClick={() => (confirm ? save.mutate() : setConfirm(true))}
              >
                {confirm ? "确认" : inviting ? "发出邀请" : target?.invitation ? "撤回邀请" : "变更资格"}
              </Button>
            </div>
            {confirm && (
              <p className="mb-3 break-all text-sm text-amber-200">
                {inviting
                  ? `邀请 ${username.trim()} 成为${levels[level]}，邀请 7 天后过期`
                  : target?.invitation
                    ? `撤回 ${username.trim()} 的邀请`
                    : `将 ${username.trim()} 的资格设为「${levels[level]}」`}
              </p>
            )}
            {members.error?.message}
            <div className="max-h-[48vh] divide-y divide-white/10 overflow-y-auto">
              {members.data?.map((m) => (
                <div key={m.id} className="py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong>{m.name}</strong>
                    <Badge>
                      {m.core
                        ? "Core Dev"
                        : m.invitation
                          ? "待接受 · " + levels[m.invitation.level]
                          : levels[m.level]}
                    </Badge>
                    {m.invitation && (
                      <span className="text-xs text-white/60">
                        {new Date(m.invitation.expires).toLocaleString()} 到期
                      </span>
                    )}
                    {actor.level === "leader" && m.leaderBadge && (
                      <Badge color="green">{m.leaderBadge}</Badge>
                    )}
                    {!m.core &&
                      actor.id !== m.id &&
                      ((m.invitation?.level ?? m.level) !== "leader" || actor.core) && (
                        <Button
                          size="1"
                          variant="ghost"
                          className="ml-auto!"
                          onClick={() => {
                            setUsername(m.name);
                            setLevel(m.invitation ? "removed" : m.level === "removed" ? "trial" : m.level);
                            setConfirm(false);
                          }}
                        >
                          {m.invitation ? "撤回邀请" : m.level === "removed" ? "重新邀请" : "调整"}
                        </Button>
                      )}
                  </div>
                  <p className="mt-1 text-xs text-white/60">
                    仓库执行 {m.stats.success ?? 0} · 被否决 {m.stats.overruled ?? 0} · 投票操作{" "}
                    {m.stats.vote ?? 0} · 请求复核 {m.stats.escalate ?? 0}
                  </p>
                  {(!!m.history?.length || !!m.invitations?.length) && (
                    <details className="mt-1 text-xs text-white/60">
                      <summary>邀请与任职记录</summary>
                      {m.invitations?.map((h, i) => (
                        <div key={"i" + i}>
                          {new Date(h.at).toLocaleString()} ·{" "}
                          {
                            (
                              {
                                invite: "发出邀请",
                                accept: "接受邀请",
                                decline: "拒绝邀请",
                                withdraw: "撤回邀请",
                              } as Record<string, string>
                            )[h.action]
                          }{" "}
                          · {levels[h.level]} · {members.data.find((x) => x.id === h.by)?.name ?? "历史成员"}
                        </div>
                      ))}
                      {m.history?.map((h, i) => (
                        <div key={i}>
                          {new Date(h.at).toLocaleString()} · {levels[h.level]} ·{" "}
                          {members.data.find((x) => x.id === h.by)?.name ??
                            (h.by === "system:production-bootstrap" ? "生产初始化" : "历史成员")}
                        </div>
                      ))}
                    </details>
                  )}
                </div>
              ))}
            </div>
          </Tabs.Content>
          <Tabs.Content value="ops">
            <ReviewOperations actor={actor} members={members.data ?? []} />
          </Tabs.Content>
          <Tabs.Content value="audit">
            {audit.error?.message}
            <History items={audit.data ?? []} />
          </Tabs.Content>
        </Tabs.Root>
        <div className="mt-4 flex justify-end">
          <Dialog.Close>
            <Button variant="soft" color="gray">
              完成
            </Button>
          </Dialog.Close>
        </div>
      </Dialog.Content>
    </Dialog.Root>
  );
}

export function ReviewerPanel({
  actor,
  context,
  refreshingDetail,
  onRefreshDetail,
  onCaseActionDone,
}: {
  actor: Reviewer;
  context: ReviewAssistContext;
  refreshingDetail?: boolean;
  onRefreshDetail?: () => void;
  onCaseActionDone?: (action: string) => void;
}) {
  const { number, head } = context.pull;
  const queryClient = useQueryClient();
  const leader = actor.level === "leader",
    regular = leader || actor.level === "regular";
  const { text, setText, previousVersion, send, withdraw, pending } = useReviewDecision(actor, number, head.sha);
  const [confirm, setConfirm] = useState(false);
  const members = useMembers(actor, leader);
  const query = useReviewerCase(actor, number, head.sha);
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
    }: {
      action: string;
      value: string;
      identityVersion?: string;
      decisionId?: string;
    }) => ReviewerApi.act(number, head.sha, action, value, identityVersion, decisionId),
    onSuccess: (_, op) => {
      if (["poll", "veto"].includes(op.action)) setText((draft) => draft === op.value ? "" : draft);
      toast.success(
        op.action === "verifyAuthor"
          ? "已忽略第一作者身份问题"
          : op.action === "revokeAuthor"
            ? "已撤销忽略，通过按钮已禁用"
            : op.action === "deferToAuthor"
              ? "已退回等待作者并释放锁单"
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
      <TextArea
        rows={3}
        maxLength={1500}
        value={text}
        onChange={(e) => setText(e.target.value)}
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
  const updating = pending || act.isPending || forceRelease.isPending || !!refreshingDetail;
  const busy = updating || !!query.error;
  const reason = query.error
    ? `审核状态未能更新，请刷新后再提交。${query.error.message}`
    : missingChangesReason(c, actor);
  const missingChanges = canDraft && !c.allowed.includes("changes");
  const run = (action: string, value = text, decisionId?: string) => act.mutate({ action, value, decisionId });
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
            {c.claim.mine ? "我已锁单" : `${c.claim.name} 审核中`}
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
                  {item.name} · {labels[item.action]} ·{" "}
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
      {(c.poll || c.votes.length > 0) && (
        <div className="flex flex-wrap items-center gap-2">
          {c.poll ? "公投中" : "公投已结束"}
          {choices.map((v) => (
            <Button
              size="1"
              key={v}
              variant={c.votes.some((x) => x.id === actor.id && x.choice === v) ? "solid" : "soft"}
              disabled={busy || !c.poll}
              onClick={() => run("vote", v)}
            >
              {labels[v]} {c.votes.filter((x) => x.choice === v).length}
            </Button>
          ))}
        </div>
      )}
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
                      {m.name}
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
