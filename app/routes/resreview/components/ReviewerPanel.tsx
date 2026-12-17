import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Badge, Select, Tabs } from "@radix-ui/themes";
import { Button, Dialog, TextArea } from "~/components/ScaleAwareThemes";
import { toast } from "sonner";
import { levels, ReviewerApi, type Reviewer, type Level, type ReviewEvent } from "~/api/astrobox/reviewer";
import { ReviewAssistBar, type ReviewAssistContext } from "./assist/ReviewAssistBar";

const labels: Record<string, string> = {
  opinion: "内部意见",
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
  const members = useMembers(actor, open);
  const audit = useQuery({
    queryKey: ["reviewer-audit", actor.id],
    queryFn: ReviewerApi.audit,
    enabled: open,
    retry: false,
    gcTime: 0,
  });
  const save = useMutation({
    mutationFn: () => ReviewerApi.set(username.trim(), level),
    onSuccess: () => {
      setConfirm(false);
      setUsername("");
      setLevel("trial");
      void members.refetch();
      toast.success("审核资格已更新");
    },
    onError: (e) => toast.error(e.message),
  });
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
      <Dialog.Content maxWidth="640px">
        <Dialog.Title>审核组管理</Dialog.Title>
        <Dialog.Description size="2" color="gray">
          按 AstroBox 用户名授予或撤销资格。只有 Core Dev 可以管理 Leader。
        </Dialog.Description>
        <Tabs.Root defaultValue="members" className="mt-3">
          <Tabs.List>
            <Tabs.Trigger value="members">成员</Tabs.Trigger>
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
                disabled={!username.trim() || save.isPending}
                onClick={() => (confirm ? save.mutate() : setConfirm(true))}
              >
                {confirm ? "确认变更" : "变更资格"}
              </Button>
            </div>
            {confirm && (
              <p className="mb-3 break-all text-sm text-amber-200">
                即将把 {username.trim()} 的审核资格设为「{levels[level]}」
              </p>
            )}
            {members.error?.message}
            <div className="max-h-[48vh] divide-y divide-white/10 overflow-y-auto">
              {members.data?.map((m) => (
                <div key={m.id} className="py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong>{m.name}</strong>
                    <Badge>{m.core ? "Core Dev" : levels[m.level]}</Badge>
                    {actor.level === "leader" && m.leaderBadge && <Badge color="green">{m.leaderBadge}</Badge>}
                    {m.level === "junior" && m.since && Date.now() - Date.parse(m.since) >= 604800000 && (
                      <Badge color="amber">已满 7 天，可评估晋升</Badge>
                    )}
                    {!m.core && actor.id !== m.id && (m.level !== "leader" || actor.core) && (
                      <Button
                        size="1"
                        variant="ghost"
                        className="ml-auto!"
                        onClick={() => {
                          setUsername(m.name);
                          setLevel(m.level);
                          setConfirm(false);
                        }}
                      >
                        调整
                      </Button>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-white/60">
                    仓库执行 {m.stats.success ?? 0} · 被否决 {m.stats.overruled ?? 0} · 内部意见{" "}
                    {m.stats.opinion ?? 0} · 请求复核 {m.stats.escalate ?? 0}
                  </p>
                  {!!m.history?.length && (
                    <details className="mt-1 text-xs text-white/60">
                      <summary>任职记录</summary>
                      {m.history.map((h, i) => (
                        <div key={i}>
                          {new Date(h.at).toLocaleString()} · {levels[h.level]} ·{" "}
                          {members.data.find((x) => x.id === h.by)?.name ?? "历史成员"}
                        </div>
                      ))}
                    </details>
                  )}
                </div>
              ))}
            </div>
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
    refetchInterval: (q) => (q.state.data?.pending && !q.state.error ? 20000 : false),
    refetchIntervalInBackground: false,
  });
  const act = useMutation({
    mutationFn: ({ action, value }: { action: string; value: string }) =>
      ReviewerApi.act(number, head.sha, action, value),
    onSuccess: (_, op) => {
      if (op.value === text) setText("");
      toast.success("已记录审核操作");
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
        <summary className="cursor-pointer text-white/70">内部讨论与记录 · {c.history.length}</summary>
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
          placeholder="填写内部意见或公开审核理由，提交前请确认下方操作范围"
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-white/60">仅审核组</span>
        {["opinion", "escalate", ...(regular && !p ? [c.poll ? "endPoll" : "poll"] : [])].map((k) => (
          <Button
            key={k}
            variant="soft"
            color="gray"
            size="1"
            disabled={busy || (!text.trim() && k !== "endPoll")}
            onClick={() => run(k)}
          >
            {labels[k]}
          </Button>
        ))}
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
