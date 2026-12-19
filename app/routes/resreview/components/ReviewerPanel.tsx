import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Badge, Select, Tabs } from "@radix-ui/themes";
import { Button, Dialog, TextArea } from "~/components/ScaleAwareThemes";
import { toast } from "sonner";
import {
  levels,
  ReviewerApi,
  type Reviewer,
  type Level,
  type ReviewEvent,
  type AuthorIdentity,
} from "~/api/astrobox/reviewer";
import { ReviewOperations } from "./ReviewOperations";
import { ReviewAssistBar, type ReviewAssistContext } from "./assist/ReviewAssistBar";

const labels: Record<string, string> = {
  verifyAuthor: "已核验第一作者",
  revokeAuthor: "已撤销作者核验",
  resolveEscalation: "完成复核",
  report: "登记事故",
  resolve: "处理完成",
  void: "撤销登记",
  escalate: "请求复核",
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

function useMembers(actor: Reviewer, enabled: boolean) {
  return useQuery({
    queryKey: ["reviewer-members", actor.id],
    queryFn: ReviewerApi.members,
    enabled,
    retry: false,
    gcTime: 0,
  });
}
export function ReviewTeam({ actor }: { actor: Reviewer }) {
  const [open, setOpen] = useState(false);
  const [username, setUsername] = useState("");
  const [level, setLevel] = useState<Level>("trial");
  const [confirm, setConfirm] = useState(false);
  const members = useMembers(actor, open && actor.level === "leader");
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

function AuthorCheck({
  identity,
  busy,
  onConfirm,
}: {
  identity: AuthorIdentity;
  busy: boolean;
  onConfirm: (action: "verifyAuthor" | "revokeAuthor", version: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const verified = !!identity.verifiedBy;
  const canAct = verified ? identity.canRevoke : identity.canVerify;
  const fields = [
    ["投稿 GitHub", "@" + identity.submitter],
    ["关联的 AstroBox 账号", identity.linkedAccount ? "@" + identity.linkedAccount : "未找到绑定"],
    ["本次第一作者", identity.author ? "@" + identity.author : "未填写"],
    ...(identity.original || identity.previous
      ? [
          ["原第一作者", identity.previous ? "@" + identity.previous : "未填写"],
          ["当前作品归属", identity.original ? "@" + identity.original : "未查到"],
        ]
      : []),
  ];
  return (
    <div className="min-w-0 rounded-xl border border-white/10 bg-white/[0.025] p-3">
      <div className="flex flex-wrap items-center gap-2">
        <strong>第一作者身份</strong>
        <Badge color={verified ? "green" : "amber"}>
          {verified ? "已核验" : identity.matched ? "待核验" : "未匹配"}
        </Badge>
      </div>
      <p className="mt-1 text-xs leading-relaxed text-white/65">{identity.reason}</p>
      <dl className="my-3 grid min-w-0 gap-x-4 gap-y-2 sm:grid-cols-2">
        {fields.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-white/50">{label}</dt>
            <dd className="break-all font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 flex-1 basis-44 break-words text-xs text-white/60">
          {verified
            ? `${identity.verifiedBy} 已核验此版本 · ${new Date(identity.verifiedAt!).toLocaleString()}`
            : identity.matched
              ? "核对作者身份或代投授权后，按原审核等级处理投稿。"
              : "请让作者修正清单或账号绑定后重新提交。"}
        </span>
        {canAct && (
          <Button
            size="2"
            color={verified ? "gray" : "green"}
            variant={verified ? "soft" : "solid"}
            disabled={busy}
            onClick={() => setOpen(true)}
          >
            {verified ? "撤销核验" : "核验第一作者"}
          </Button>
        )}
      </div>
      <Dialog.Root open={open && canAct} onOpenChange={setOpen}>
        <Dialog.Content maxWidth="440px">
          <Dialog.Title>{verified ? "撤销第一作者核验" : "核验第一作者身份"}</Dialog.Title>
          <Dialog.Description className="break-words">
            {verified
              ? "撤销后，审核组需要重新核验此版本才能通过投稿。"
              : `请确认 GitHub @${identity.submitter} 有权以 AstroBox @${identity.author} 的身份提交此作品。核验仅对当前版本生效，不会自动通过投稿或修改账号绑定。`}
          </Dialog.Description>
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <Dialog.Close>
              <Button color="gray" variant="soft">
                取消
              </Button>
            </Dialog.Close>
            <Button
              color={verified ? "red" : "green"}
              disabled={busy}
              onClick={() => {
                setOpen(false);
                onConfirm(verified ? "revokeAuthor" : "verifyAuthor", identity.version);
              }}
            >
              {verified ? "确认撤销" : "确认已核验"}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Root>
    </div>
  );
}

export function ReviewerPanel({ actor, context }: { actor: Reviewer; context: ReviewAssistContext }) {
  const { number, head } = context.pull;
  const leader = actor.level === "leader",
    regular = leader || actor.level === "regular";
  const [text, setText] = useState("");
  const [confirm, setConfirm] = useState("");
  const members = useMembers(actor, leader);
  const query = useQuery({
    queryKey: ["reviewer-case", actor.id, number, head.sha],
    queryFn: () => ReviewerApi.read(number, head.sha),
    retry: false,
    gcTime: 0,
    refetchInterval: (q) =>
      (q.state.data?.pending ||
        q.state.data?.poll ||
        (q.state.data?.identity?.matched && !q.state.data.identity.verifiedBy)) &&
      !q.state.error
        ? 30000
        : false,
    refetchIntervalInBackground: false,
  });
  const act = useMutation({
    mutationFn: ({
      action,
      value,
      identityVersion,
    }: {
      action: string;
      value: string;
      identityVersion?: string;
    }) => ReviewerApi.act(number, head.sha, action, value, identityVersion),
    onSuccess: (_, op) => {
      if (op.value === text) setText("");
      toast.success(
        op.action === "verifyAuthor"
          ? "第一作者已核验"
          : op.action === "revokeAuthor"
            ? "已撤销核验"
            : "已记录审核操作",
      );
    },
    onError: (e) => toast.error(e.message),
    onSettled: () => {
      setConfirm("");
      void query.refetch();
    },
  });
  const c = query.data;
  if (!c || query.error)
    return (
      <div className="flex items-center gap-2 text-sm text-white/60">
        {query.error?.message ?? "正在核对投稿归属和变更范围…"}
        {query.error && (
          <Button size="1" variant="ghost" onClick={() => void query.refetch()}>
            重试
          </Button>
        )}
      </div>
    );
  const busy = act.isPending || query.isFetching;
  const run = (action: string, value = text) => act.mutate({ action, value });
  const p = c.pending;
  const choices = ["approve", "changes", "reject", "abstain"];
  return (
    <section className="flex flex-col gap-3 rounded-[14px] border border-white/10 bg-nav-item p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <strong>审核组</strong>
        <Badge color="gray">{levels[actor.level]}</Badge>
        <Badge>
          {{ edit: "常规更新", sensitive: "敏感更新", create: "新增资源", manual: "需要人工核验" }[c.kind]}
        </Badge>
        {c.locked && <Badge color="amber">已锁定</Badge>}
        {c.assigned && <Badge color="gray">{c.assigned === actor.id ? "已指派给我" : "已指定审核员"}</Badge>}
        <Button
          size="1"
          variant="ghost"
          color="gray"
          className="ml-auto!"
          disabled={busy}
          onClick={() => void query.refetch()}
        >
          刷新状态
        </Button>
      </div>
      {(!c.execute || c.message || c.conflict) && (
        <p className="text-amber-200/80">
          {c.message ||
            (c.conflict ? "存在利益冲突或 GitHub 绑定异常，请交由其他审核员处理。" : "当前仅开放内部协作。")}
        </p>
      )}
      {c.identity && (
        <AuthorCheck
          key={c.identity.version + ":" + c.identity.verifiedAt}
          identity={c.identity}
          busy={busy}
          onConfirm={(action, identityVersion) => act.mutate({ action, value: "", identityVersion })}
        />
      )}
      {c.execute && !p && !c.conflict && !c.message && !c.allowed.includes("approve") && (
        <p className="text-xs text-white/65">
          {c.locked && !leader
            ? "审核已暂停，需 Leader 解锁。"
            : c.assigned && c.assigned !== actor.id && !leader
              ? "这份投稿已指派给其他审核员。"
              : c.poll
                ? "公投结束后可以继续审批。"
                : actor.level === "trial"
                  ? "试用审核可核验身份，投稿由上级审核员审批。"
                  : actor.level === "junior" && c.kind !== "edit"
                    ? "此类投稿需普通审核或 Leader 审批。"
                    : c.identity?.matched
                      ? "完成身份核验后即可使用「通过」。"
                      : ""}
        </p>
      )}
      {p && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg bg-white/5 p-3">
          {p.name} · {labels[p.action]} ·{" "}
          {p.state === "waiting" ? "预计 " + new Date(p.due).toLocaleString() + " 提交仓库" : labels[p.state]}
          {p.state !== "executing" && (
            <>
              {(p.mine || leader) && (
                <Button size="1" disabled={busy} onClick={() => run("cancel", "")}>
                  撤销
                </Button>
              )}
              {leader && (
                <Button size="1" color="red" disabled={busy || !text.trim()} onClick={() => run("veto")}>
                  填写理由后否决
                </Button>
              )}
              {leader && p.state === "waiting" && p.action === "approve" && (
                <Button size="1" disabled={busy} onClick={() => setConfirm("expedite")}>
                  立即执行
                </Button>
              )}
            </>
          )}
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
              disabled={busy || !c.poll || actor.level === "trial"}
              onClick={() => run("vote", v)}
            >
              {labels[v]} {c.votes.filter((x) => x.choice === v).length}
            </Button>
          ))}
        </div>
      )}
      {(regular || c.allowed.length > 0) && (
        <div className="overflow-hidden rounded-lg border border-white/10">
          <ReviewAssistBar
            context={context}
            draft={text}
            onInsert={(s) => setText((old) => [old, s].filter(Boolean).join("\n"))}
          />
          <TextArea
            rows={3}
            maxLength={1500}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={p && leader ? "填写否决理由" : "填写公开审核理由或公投议题，提交前请核对操作范围"}
          />
        </div>
      )}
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
        {regular && !p && (!c.poll || c.mayEndPoll) && (
          <Button
            variant="soft"
            color="gray"
            size="1"
            disabled={busy || (!text.trim() && !c.poll) || (c.locked && !leader)}
            onClick={() => run(c.poll ? "endPoll" : "poll", c.poll ? "" : text)}
          >
            {c.poll ? "结束公投" : "发起公投"}
          </Button>
        )}
        {leader && (
          <>
            <Button
              size="1"
              variant="soft"
              color="amber"
              disabled={busy || !!p}
              onClick={() => run(c.locked ? "unlock" : "lock", "")}
            >
              {c.locked ? "解除锁定" : "暂停审核"}
            </Button>
            <Select.Root
              value={c.assigned || "none"}
              disabled={busy || !!p}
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
      {!!c.allowed.length && (
        <div className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-3">
          <span className="mr-auto text-xs text-white/60">公开至 GitHub</span>
          {c.allowed.map((k) => (
            <Button
              key={k}
              variant={k === "approve" ? "solid" : "soft"}
              color={k === "reject" ? "red" : k === "approve" ? "green" : "gray"}
              disabled={busy || (k !== "approve" && !text.trim())}
              onClick={() => setConfirm(k)}
            >
              {labels[k]}
            </Button>
          ))}
        </div>
      )}
      <Dialog.Root
        open={!!confirm}
        onOpenChange={(open) => {
          if (!open) setConfirm("");
        }}
      >
        <Dialog.Content maxWidth="460px">
          <Dialog.Title>
            确认{labels[confirm]} #{number}
          </Dialog.Title>
          <Dialog.Description>
            将由仓库核验提交 {head.sha.slice(0, 10)} 并公开审核结果和审核员用户名。
          </Dialog.Description>
          {confirm !== "expedite" && (
            <p className="my-3 whitespace-pre-wrap break-all">{text || "未填写附加理由"}</p>
          )}
          <div className="mt-4 flex justify-end gap-2">
            <Dialog.Close>
              <Button variant="soft" color="gray">
                返回
              </Button>
            </Dialog.Close>
            <Button disabled={busy} onClick={() => run(confirm, confirm === "expedite" ? "" : text)}>
              确认{labels[confirm]}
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
