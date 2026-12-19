import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Badge, Select } from "@radix-ui/themes";
import { Button, TextArea } from "~/components/ScaleAwareThemes";
import { toast } from "sonner";
import { isTauri } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  ReviewerApi,
  type Incident,
  type Member,
  type Reviewer,
  type ReportItem,
  type IncidentInput,
  type Activity,
} from "~/api/astrobox/reviewer";
import { UserDisplayName } from "~/components/UserDisplayName";

const stateNames: Record<string, string> = {
  approve: "通过",
  changes: "要求修改",
  reject: "拒绝",
  pending: "等待执行",
  success: "执行成功",
  partial: "部分成功",
  failure: "执行失败",
  expired: "过期",
  overruled: "被否决",
  cancelled: "已撤销",
  outdated: "版本已更新",
  sent: "已提交仓库",
  executing: "仓库执行中",
  veto: "否决",
  expedite: "提前执行",
  cancel: "撤销",
  report: "登记",
  resolve: "处理完成",
  void: "撤销登记",
  create: "新增",
  edit: "常规更新",
  sensitive: "敏感更新",
};
const incidentNames = { complaint: "有效投诉", rollback: "已回退", other: "其他事故" };
const dateAt = (offset: number) =>
  new Date(Date.now() + 8 * 3600000 + offset * 86400000).toISOString().slice(0, 10);
const time = (v: string | number) =>
  new Date(v).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false });
const inputStyle = "min-w-0 rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-sm";
const rate = (s: Activity) =>
  s.approve + s.reject ? Math.round((100 * s.approve) / (s.approve + s.reject)) + "%" : "—";

function Trace({ actor, item, refresh }: { actor: Reviewer; item: ReportItem; refresh: () => void }) {
  const [kind, setKind] = useState<Incident>("complaint");
  const [reason, setReason] = useState("");
  const trace = useQuery({
    queryKey: ["review-trace", actor.id, item.pr],
    queryFn: () => ReviewerApi.trace(item.pr),
    retry: false,
    gcTime: 0,
  });
  const history = trace.data?.filter((h) => h.decision === item.decision) ?? [];
  const latest = history.filter((h) => h.incident === kind).at(-1)?.action;
  const record = useMutation({
    mutationFn: (action: IncidentInput["action"]) =>
      ReviewerApi.incident(item.pr, { action, text: reason.trim(), incident: kind, decision: item.decision }),
    onSuccess: () => {
      setReason("");
      toast.success("已记入事故记录");
      refresh();
    },
    onError: (e) => toast.error(e.message),
    onSettled: () => void trace.refetch(),
  });
  const busy = record.isPending || trace.isFetching || !reason.trim();
  return (
    <div className="mt-2 rounded-xl bg-white/5 p-3 text-sm">
      <Button
        variant="ghost"
        size="1"
        onClick={() => {
          const url = "https://github.com/AstralSightStudios/AstroBox-Repo/pull/" + item.pr;
          if (isTauri()) void openUrl(url).catch(() => toast.error("无法打开 GitHub"));
          else window.open(url, "_blank", "noopener,noreferrer");
        }}
      >
        查看 GitHub 投稿 ↗
      </Button>
      <p className="my-2 break-all text-xs text-white/60">
        {item.sha} · {item.decision}
      </p>
      {trace.isLoading ? "正在加载记录…" : trace.error?.message}
      {history.map((h, i) => (
        <div className="border-l border-white/15 py-1 pl-3" key={i}>
          <div>
            <UserDisplayName username={h.name} /> · {h.incident && incidentNames[h.incident]}
            {stateNames[h.action] ?? h.action} <span className="text-xs text-white/55">{time(h.at)}</span>
          </div>
          {h.text && (
            <div className="whitespace-pre-wrap break-all text-white/70">
              {["success", "partial"].includes(h.action) ? stateNames[h.text] : h.text}
            </div>
          )}
        </div>
      ))}
      {trace.data && ["success", "partial"].includes(item.state) && (
        <div className="mt-3 space-y-2 border-t border-white/10 pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <strong>事故追溯</strong>
            <Select.Root
              value={kind}
              onValueChange={(v) => {
                setKind(v as Incident);
                setReason("");
              }}
            >
              <Select.Trigger />
              <Select.Content>
                {Object.entries(incidentNames).map(([id, name]) => (
                  <Select.Item key={id} value={id}>
                    {name}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select.Root>
            <span className="text-xs text-white/60">仅作登记，不会修改 PR 或资源索引</span>
          </div>
          <TextArea
            rows={2}
            maxLength={1500}
            placeholder="填写核实依据、关联链接或处理结果"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="flex flex-wrap justify-end gap-2">
            {latest === "report" || latest === "resolve" ? (
              <>
                <Button
                  size="1"
                  color="gray"
                  variant="soft"
                  disabled={busy}
                  onClick={() => record.mutate("void")}
                >
                  撤销错误登记
                </Button>
                {latest === "report" && (
                  <Button size="1" disabled={busy} onClick={() => record.mutate("resolve")}>
                    标记已处理
                  </Button>
                )}
              </>
            ) : (
              <Button size="1" disabled={busy} onClick={() => record.mutate("report")}>
                确认登记
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function ReviewOperations({ actor, members }: { actor: Reviewer; members: Member[] }) {
  const [from, setFrom] = useState(() => dateAt(-29));
  const [through, setThrough] = useState(() => dateAt(0));
  const [person, setPerson] = useState("all");
  const [status, setStatus] = useState("all");
  const [pr, setPr] = useState("");
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState("");
  const params = new URLSearchParams({ from, through, page: String(page), status });
  if (person !== "all") params.set("reviewer", person);
  if (pr) params.set("pr", pr);
  const args = params.toString();
  const valid = !!from && !!through && through >= from;
  const query = useQuery({
    queryKey: ["review-report", actor.id, args],
    queryFn: () => ReviewerApi.report(args),
    enabled: valid && actor.level === "leader",
    gcTime: 0,
    retry: false,
  });
  const reset = () => {
    setPage(1);
    setExpanded("");
  };
  const r = query.data;
  const rows = r?.rows ?? [];
  const total = (k: "completed" | "overruled" | "open" | "failed" | "partial") =>
    rows.reduce((sum, row) => sum + row[k], 0);
  if (actor.level !== "leader") return null;
  return (
    <div className="mt-3 min-w-0 space-y-3 pr-1 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <input
          aria-label="开始日期"
          type="date"
          className={inputStyle}
          value={from}
          onChange={(e) => {
            setFrom(e.target.value);
            reset();
          }}
        />
        <span className="text-white/50">至</span>
        <input
          aria-label="结束日期"
          type="date"
          className={inputStyle}
          value={through}
          onChange={(e) => {
            setThrough(e.target.value);
            reset();
          }}
        />
        <Select.Root
          value={person}
          onValueChange={(v) => {
            setPerson(v);
            reset();
          }}
        >
          <Select.Trigger />
          <Select.Content>
            <Select.Item value="all">全部成员</Select.Item>
            {members.map((m) => (
              <Select.Item key={m.id} value={m.id}>
                <UserDisplayName username={m.name} />
              </Select.Item>
            ))}
          </Select.Content>
        </Select.Root>
        <input
          inputMode="numeric"
          aria-label="按投稿编号查找"
          placeholder="PR 编号"
          className={inputStyle + " w-24"}
          value={pr}
          onChange={(e) => {
            setPr(e.target.value.replace(/\D/g, "").slice(0, 9));
            reset();
          }}
        />
        <Button
          size="1"
          color="gray"
          variant="soft"
          disabled={query.isFetching || !valid}
          onClick={() => void query.refetch()}
        >
          刷新
        </Button>
      </div>
      {!valid ? "请选择有效的日期范围" : query.isLoading ? "正在统计…" : query.error?.message}
      {r && (
        <>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            {[
              ["执行成功", total("completed")],
              ["被否决", total("overruled")],
              ["执行异常", total("failed") + total("partial")],
              ["待处理事故", total("open")],
            ].map(([k, v]) => (
              <div key={k} className="rounded-xl bg-white/5 px-3 py-2">
                <div className="text-xs text-white/60">{k}</div>
                <strong className="text-xl tabular-nums">{v}</strong>
              </div>
            ))}
          </div>
          <div className="text-xs leading-relaxed text-white/60">
            按北京时间统计提交决定的日期及后续结果。通过率只计执行成功的通过与拒绝。耗时从 PR
            创建算至提交该决定，不含缓冲期。
          </div>
          {rows.map((s) => (
            <details key={s.id} className="rounded-xl border border-white/10 p-3">
              <summary className="cursor-pointer break-words">
                <strong><UserDisplayName username={s.name} /></strong> · {s.prs} 个投稿 · 通过率 {rate(s)} · 平均{" "}
                {s.averageHours === null ? "—" : s.averageHours.toFixed(1) + " 小时"}
              </summary>
              <div className="mt-2 space-y-1 text-xs leading-relaxed text-white/65">
                <p>
                  通过 {s.approve} · 要求修改 {s.changes} · 拒绝 {s.reject} · 有耗时记录 {s.timed}
                </p>
                <p>
                  新增 {s.create} · 常规更新 {s.edit} · 敏感更新 {s.sensitive}
                </p>
                <p>
                  发起公投 {s.polls} · 参与公投 {s.votes} · 请求复核 {s.escalations}
                </p>
                <p>
                  被否决 {s.overruled} · 撤销或版本变化 {s.cancelled} · 失败或超时 {s.failed} · 部分成功{" "}
                  {s.partial}
                </p>
                <p>
                  有效投诉 {s.complaint} · 已回退 {s.rollback} · 其他事故 {s.other} · 待处理 {s.open}
                </p>
              </div>
            </details>
          ))}
          {r.periodLabel && (
            <details className="rounded-xl bg-white/5 p-3">
              <summary className="cursor-pointer">
                {r.periodLabel} · {r.periods.length} 人
              </summary>
              <p className="mt-2 text-xs text-white/60">
                按日期和成员筛选，重叠任期只算一次。{r.coreSince && "Core Dev 记录始于 " + time(r.coreSince)}
              </p>
              {r.periods.map((m) => (
                <div key={m.id} className="mt-2">
                  <strong><UserDisplayName username={m.name} /></strong> · {m.hours.toFixed(2)} 小时
                  {m.periods.map((p) => (
                    <p key={p.from} className="text-xs text-white/60">
                      {time(p.from)} — {time(p.to)}
                    </p>
                  ))}
                </div>
              ))}
            </details>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong>审核决定 · {r.total}</strong>
            <Select.Root
              value={status}
              onValueChange={(v) => {
                setStatus(v);
                reset();
              }}
            >
              <Select.Trigger />
              <Select.Content>
                {Object.entries({
                  all: "全部决定",
                  issues: "已登记事故",
                  open: "待处理事故",
                  exceptions: "执行异常或被否决",
                }).map(([k, v]) => (
                  <Select.Item key={k} value={k}>
                    {v}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select.Root>
          </div>
          {r.items.length === 0 && <p className="py-3 text-center text-white/60">当前范围内暂无审核决定</p>}
          {r.items.map((d) => (
            <div key={d.decision} className="border-t border-white/10 pt-2">
              <button
                type="button"
                className="flex w-full flex-wrap items-center gap-2 text-left"
                aria-expanded={expanded === d.decision}
                onClick={() => setExpanded(expanded === d.decision ? "" : d.decision)}
              >
                <strong>#{d.pr}</strong>
                <span className="min-w-0 flex-1 truncate">{d.title || d.resource || d.sha.slice(0, 10)}</span>
                <Badge color={d.state === "success" ? "green" : "gray"}>{stateNames[d.state]}</Badge>
                <span className="text-xs text-white/60">{expanded === d.decision ? "收起" : "追溯"}</span>
                <div className="flex w-full flex-wrap gap-2 text-xs text-white/60">
                  <UserDisplayName username={d.name} /> · {stateNames[d.action]} · {time(d.at)} {d.kind && stateNames[d.kind]}
                  {d.issues.map((i) => (
                    <Badge key={i.kind} color={i.closed ? "gray" : "amber"}>
                      {incidentNames[i.kind]} · {i.closed ? "已处理" : "待处理"}
                    </Badge>
                  ))}
                </div>
              </button>
              {expanded === d.decision && (
                <Trace actor={actor} item={d} refresh={() => void query.refetch()} />
              )}
            </div>
          ))}
          {r.total > 25 && (
            <div className="flex items-center justify-end gap-2">
              <Button size="1" variant="soft" disabled={page === 1} onClick={() => setPage(page - 1)}>
                上一页
              </Button>
              {page}/{Math.ceil(r.total / 25)}
              <Button
                size="1"
                variant="soft"
                disabled={page * 25 >= r.total}
                onClick={() => setPage(page + 1)}
              >
                下一页
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
