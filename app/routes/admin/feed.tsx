import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ccT, useCcI18n } from "~/i18n/core";
import { Badge, Button, Code, Select, Spinner, TextField } from "@radix-ui/themes";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { FeedAdminApi, type FeedFeature, type FeedItem, type FeedJob, type FeedStatus } from "~/api/astrobox/feed";
import { AdminPage, Panel, formatDateTime, inputClass } from "~/components/admin/AdminPage";
import { Dialog } from "~/components/ScaleAwareThemes";

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function formatCount(value: number | undefined) {
  return new Intl.NumberFormat("zh-CN").format(value ?? 0);
}

function stateCount(status: FeedStatus | null, kind: string, state: string) {
  return status?.jobs.find((row) => row._id.kind === kind && row._id.state === state)?.count ?? 0;
}

function sourceCount(status: FeedStatus | null, source: string) {
  return status?.sources.filter((row) => row._id.source === source).reduce((sum, row) => sum + row.count, 0) ?? 0;
}

function featureLabel(tag: string) {
  const [, value] = tag.split(":");
  return value || tag;
}

function FeatureList({ features, empty = ccT("暂无") }: { features?: FeedFeature[] | null; empty?: string }) {
  const { t } = useCcI18n();
  if (!features?.length) return <span className="text-white/35">{empty}</span>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {features.map((feature) => (
        <span key={`${feature.tag}:${feature.source}`} className="rounded-md bg-white/10 px-2 py-1 text-xs text-white/80" title={feature.evidence}>
          {featureLabel(feature.tag)} <span className="text-white/40">{Math.round(feature.confidence * 100)}%</span>
        </span>
      ))}
    </div>
  );
}

function StatCard({ label, value, hint, tone = "text-white" }: { label: string; value: string; hint?: string; tone?: string }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-black/15 p-4">
      <div className="text-xs text-white/50">{label}</div>
      <div className={`mt-1 text-2xl font-semibold ${tone}`}>{value}</div>
      {hint && <div className="mt-1 text-xs text-white/40">{hint}</div>}
    </div>
  );
}

function ItemDetail({ item, onClose, onRefresh }: { item: FeedItem; onClose: () => void; onRefresh: () => Promise<void> }) {
  const { t } = useCcI18n();
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [hidden, setHidden] = useState(item.hidden);
  const [canonical, setCanonical] = useState(item.canonicalGroupId ?? "");
  const save = async () => {
    setSaving(true);
    try {
      await FeedAdminApi.patchItem(item.key, { hidden, canonicalGroupId: canonical.trim() });
      toast.success(t("资源修订已保存"));
      await onRefresh();
    } catch (error) { toast.error(errorMessage(error)); }
    finally { setSaving(false); }
  };
  const enrich = async () => {
    setBusy(true);
    try { await FeedAdminApi.enrich(item.key); toast.success(t("已加入详情与 AI 标注队列")); }
    catch (error) { toast.error(errorMessage(error)); }
    finally { setBusy(false); }
  };
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Content maxWidth="760px">
        <Dialog.Title className="break-all">{item.title || item.key}</Dialog.Title>
        <Dialog.Description className="break-all text-white/50">{item.key}</Dialog.Description>
        <div className="mt-4 grid gap-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label={t("来源")} value={item.source} />
            <StatCard label={t("类型")} value={item.resourceType || "--"} />
            <StatCard label={t("状态")} value={item.hidden ? "已隐藏" : item.status} />
            <StatCard label={t("版本")} value={item.version || "--"} />
          </div>
          <Panel title={t("AI 标注")}>
            <FeatureList features={item.aiFeatures} />
            {item.aiFeatures?.length > 0 && <div className="mt-3 grid gap-2">{item.aiFeatures.map((feature) => <div key={feature.tag} className="rounded-lg bg-black/20 p-2 text-xs text-white/65"><b className="text-white/85">{featureLabel(feature.tag)}</b> · {Math.round(feature.confidence * 100)}% · {feature.evidence}</div>)}</div>}
            <div className="mt-3 text-xs text-white/40">{t("模型：")}{item.ai?.model || "--"}　{t("标注时间：")}{formatDateTime(item.ai?.generatedAt)}</div>
          </Panel>
          <Panel title={t("标签与兼容性")}>
            <div className="grid gap-3 text-sm"><div><span className="text-white/45">{t("来源标签：")}</span>{item.sourceTags?.join("、") || t("暂无")}</div><div><span className="text-white/45">{t("规则标签：")}</span><FeatureList features={item.ruleFeatures} /></div><div><span className="text-white/45">{t("确认设备：")}</span>{item.manualCompatibility?.verifiedDeviceIds?.join(", ") || item.compatibility?.verifiedDeviceIds?.join(", ") || t("暂无")}</div><div><span className="text-white/45">{t("可能设备：")}</span>{item.manualCompatibility?.possibleDeviceIds?.join(", ") || item.compatibility?.possibleDeviceIds?.join(", ") || t("暂无")}</div></div>
          </Panel>
          <Panel title={t("管理员修订")}>
            <div className="grid gap-3"><label className="flex items-center gap-2 text-sm text-white/75"><input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} /> {t("隐藏此资源")}</label><label className="grid gap-1 text-sm text-white/70">{t("跨来源作品分组 ID")}<TextField.Root value={canonical} onChange={(e) => setCanonical(e.target.value)} placeholder={t("可选，例如 work:2048")} /></label></div>
          </Panel>
          <div className="flex flex-wrap justify-end gap-2"><Button variant="soft" onClick={onClose}>{t("关闭")}</Button><Button variant="soft" onClick={() => void enrich()} disabled={busy}>{busy ? <Spinner /> : t("重新标注")}</Button><Button onClick={() => void save()} disabled={saving}>{saving ? <Spinner /> : t("保存修订")}</Button></div>
        </div>
      </Dialog.Content>
    </Dialog.Root>
  );
}

export default function AdminFeedPage() {
  const { t } = useCcI18n();
  const [status, setStatus] = useState<FeedStatus | null>(null);
  const [items, setItems] = useState<FeedItem[]>([]);
  const [jobs, setJobs] = useState<FeedJob[]>([]);
  const [selected, setSelected] = useState<FeedItem | null>(null);
  const [source, setSource] = useState("");
  const [itemStatus, setItemStatus] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [action, setAction] = useState("");

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const [nextStatus, nextItems, nextJobs] = await Promise.all([FeedAdminApi.status(), FeedAdminApi.items({ source: source || undefined, status: itemStatus || undefined, limit: 100 }), FeedAdminApi.jobs()]);
      setStatus(nextStatus); setItems(nextItems.items); setJobs(nextJobs.items);
    } catch (err) { setError(errorMessage(err)); }
    finally { setLoading(false); }
  }, [source, itemStatus]);
  useEffect(() => { void load(); }, [load]);

  const filteredItems = useMemo(() => {
    const value = search.trim().toLowerCase();
    return value ? items.filter((item) => `${item.key} ${item.title} ${item.sourceTags?.join(" ")}`.toLowerCase().includes(value)) : items;
  }, [items, search]);
  const aiUsed = status?.states.find((state) => state._id.startsWith("ai-budget:"))?.data?.used as number | undefined;
  const aiPending = stateCount(status, "enrich", "pending") + stateCount(status, "reviews", "pending");
  const run = async (task: "official" | "devices" | "bandbbs" | "enrichment" | "stats" | "profiles") => {
    setAction(task);
    try { await FeedAdminApi.run(task); toast.success(t("任务已加入队列")); await load(); }
    catch (err) { toast.error(errorMessage(err)); }
    finally { setAction(""); }
  };
  const retry = async (job: FeedJob) => {
    setAction(job._id);
    try { await FeedAdminApi.retryJob(job._id); toast.success(t("任务已重新排队")); await load(); }
    catch (err) { toast.error(errorMessage(err)); }
    finally { setAction(""); }
  };
  return (
    <AdminPage title={t("Feed 管理")} description={t("仅 admin 可访问。查看目录、AI 标注、同步进度和画像后台任务。")} requiredRoles={["admin"]} loading={loading} error={error} onRetry={() => void load()}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><StatCard label={t("目录资源")} value={formatCount(status ? sourceCount(status, "astrobox") + sourceCount(status, "bandbbs") : 0)} hint={t("官方 {1} · BandBBS {2}", [formatCount(sourceCount(status, "astrobox")), formatCount(sourceCount(status, "bandbbs"))])} /><StatCard label={t("AI 标注")} value={formatCount(stateCount(status, "enrich", "done"))} hint={t("今日 {1} / {2}", [formatCount(aiUsed), formatCount(status?.aiDailyLimit)])} tone="text-cyan-200" /><StatCard label={t("AI 待处理")} value={formatCount(aiPending)} hint={t("失败 {1}", [formatCount(stateCount(status, "enrich", "failed") + stateCount(status, "reviews", "failed"))])} tone={aiPending ? "text-amber-200" : "text-emerald-200"} /><StatCard label={t("待重建画像")} value={formatCount(status?.pendingProfiles)} hint={t("事件失败 {1}", [formatCount(status?.tracking.failedSinceStart)])} /></div>
      <Panel title={t("后台操作")} action={<Button size="1" variant="soft" onClick={() => void load()}>{t("刷新")}</Button>}>
        <div className="flex flex-wrap gap-2">{([ ["bandbbs", t("继续 BandBBS 同步")], ["enrichment", t("扫描 AI 标注")], ["official", t("同步官方目录")], ["stats", t("刷新统计")], ["profiles", t("重建画像")] ] as const).map(([task, label]) => <Button key={task} size="2" variant="soft" onClick={() => void run(task)} disabled={!!action}>{action === task ? <Spinner /> : label}</Button>)}</div>
        <div className="mt-3 text-xs text-white/45">BandBBS：{status?.bandbbsConfigured ? t("已配置") : t("未配置")} · worker：{status?.workerEnabled ? t("运行中") : t("关闭")} {t("· 算法：")}{status?.algorithmVersion}</div>
      </Panel>
      <WeightPanel />
      <Panel title={t("资源目录")} action={<div className="flex flex-wrap gap-2"><TextField.Root placeholder={t("搜索 key / 标题 / 标签")} value={search} onChange={(e) => setSearch(e.target.value)} /><Select.Root value={source || "all"} onValueChange={(v) => setSource(v === "all" ? "" : v)}><Select.Trigger placeholder={t("来源")} /><Select.Content><Select.Item value="all">{t("全部来源")}</Select.Item><Select.Item value="astrobox">{t("官方")}</Select.Item><Select.Item value="bandbbs">BandBBS</Select.Item></Select.Content></Select.Root><Select.Root value={itemStatus || "all"} onValueChange={(v) => setItemStatus(v === "all" ? "" : v)}><Select.Trigger placeholder={t("状态")} /><Select.Content><Select.Item value="all">{t("全部状态")}</Select.Item><Select.Item value="active">active</Select.Item><Select.Item value="stale">stale</Select.Item><Select.Item value="unavailable">unavailable</Select.Item></Select.Content></Select.Root></div>}>
        <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm"><thead className="text-xs text-white/45"><tr><th className="px-2 py-2">{t("资源")}</th><th className="px-2 py-2">{t("来源")}</th><th className="px-2 py-2">{t("AI 标签")}</th><th className="px-2 py-2">{t("兼容设备")}</th><th className="px-2 py-2">{t("状态")}</th><th /></tr></thead><tbody>{filteredItems.map((item) => <tr key={item.key} className="border-t border-white/5"><td className="max-w-[280px] px-2 py-3"><div className="truncate text-white">{item.title || item.key}</div><Code variant="ghost" className="max-w-full truncate">{item.key}</Code></td><td className="px-2 py-3"><Badge color={item.source === "bandbbs" ? "orange" : "blue"}>{item.source}</Badge></td><td className="max-w-[260px] px-2 py-3"><FeatureList features={item.aiFeatures} /></td><td className="px-2 py-3 text-xs text-white/60">{item.compatibility?.verifiedDeviceIds?.join(", ") || item.compatibility?.possibleDeviceIds?.join(", ") || "--"}</td><td className="px-2 py-3 text-xs text-white/60">{item.hidden ? "hidden" : item.status}</td><td className="px-2 py-3 text-right"><Button size="1" variant="soft" onClick={async () => { try { setSelected(await FeedAdminApi.item(item.key)); } catch (err) { toast.error(errorMessage(err)); } }}>{t("详情")}</Button></td></tr>)}</tbody></table>{!filteredItems.length && <div className="py-12 text-center text-sm text-white/40">{t("没有匹配资源")}</div>}</div>
      </Panel>
      <Panel title={t("失败 / 待处理任务")}><div className="grid gap-2">{jobs.filter((job) => job.state === "failed" || job.kind === "enrich").slice(0, 20).map((job) => <div key={job._id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-black/15 px-3 py-2 text-xs"><span className="font-mono text-white/70">{job.kind} · {job.state} · {job.lastError || t("等待处理")}</span>{job.state === "failed" && <Button size="1" variant="soft" onClick={() => void retry(job)} disabled={!!action}>{action === job._id ? <Spinner /> : t("重试")}</Button>}</div>)}{!jobs.some((job) => job.state === "failed" || job.kind === "enrich") && <div className="text-sm text-white/40">{t("暂无异常任务")}</div>}</div></Panel>
      {selected && <ItemDetail item={selected} onClose={() => setSelected(null)} onRefresh={async () => { await load(); setSelected(await FeedAdminApi.item(selected.key)); }} />}
    </AdminPage>
  );
}

function percent(value: number) {
  return (value > 0 ? "+" : "") + Math.round(value * 100) + "%";
}

function WeightPanel() {
  const { t } = useCcI18n();
  const client = useQueryClient();
  const [page, setPage] = useState(1);
  const [source, setSource] = useState("resource");
  const [active, setActive] = useState(false);
  const [q, setQuery] = useState("");
  const rows = useQuery({
    queryKey: ["admin-weights", source, page, q, active],
    queryFn: () => FeedAdminApi.weights({ source, page, q, active: String(active) }),
  });
  const save = useMutation({
    mutationFn: ({ key, value }: { key: string; value: number }) => FeedAdminApi.setWeight(key, value),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["admin-weights"] });
      toast.success(t("编辑权重已更新"));
    },
    onError: err => toast.error(errorMessage(err)),
  });
  return <Panel title={t("推荐权重")} action={<Button variant="soft" size="1" onClick={() => void rows.refetch()}>{t("刷新")}</Button>}>
    <div className="mb-3 flex flex-wrap items-center gap-3">
      <Select.Root value={source} onValueChange={v => { setSource(v); setPage(1); }}>
        <Select.Trigger />
        <Select.Content><Select.Item value="resource">{t("资源")}</Select.Item><Select.Item value="plugin">{t("插件")}</Select.Item><Select.Item value="article">{t("专题文章")}</Select.Item><Select.Item value="event">{t("活动")}</Select.Item></Select.Content>
      </Select.Root>
      <form onSubmit={e => { e.preventDefault(); setQuery(String(new FormData(e.currentTarget).get("q") ?? "").trim()); setPage(1); }}>
        <TextField.Root name="q" maxLength={128} placeholder={t("输入标题或 ID 后回车")} />
      </form>
      <label className="flex gap-2 text-sm"><input type="checkbox" checked={active} onChange={e => { setActive(e.target.checked); setPage(1); }} />{t("只看有权重调整的内容")}</label>
    </div>
    <p className="mb-3 text-xs opacity-65">{t("创作者推流与编辑调整相加，单项合计限制在 ±30%。编辑调整可填负值，填 0 清除。其他按标签、设备等匹配的规则另计。")}</p>
    {rows.isError && <p>{rows.error.message}</p>}
    {rows.isPending ? <Spinner /> : <div className="overflow-x-auto">
      <table className="w-full min-w-[580px] text-left text-sm">
        <thead><tr><th>{t("内容")}</th><th>{t("创作者推流")}</th><th>{t("编辑调整")}</th><th>{t("合计")}</th><th>{t("编辑权重 (%)")}</th></tr></thead>
        <tbody>{rows.data?.items.map(row => <tr key={row.key} className="border-t border-white/10">
          <td className="max-w-56 py-3"><div className="truncate">{row.title}</div><div className="truncate text-xs opacity-55">{row.key}</div></td>
          <td><Badge color="indigo">{percent(row.creator)}</Badge></td>
          <td><Badge color={row.editor < 0 ? "red" : "teal"}>{percent(row.editor)}</Badge></td>
          <td className="font-semibold">{percent(row.total)}</td>
          <td><form className="flex items-center gap-2" key={row.editor} onSubmit={e => {
            e.preventDefault();
            save.mutate({ key: row.key, value: Number(new FormData(e.currentTarget).get("percent")) });
          }}>
            <TextField.Root name="percent" type="number" required min={-30} max={30} step={1} className="w-20" defaultValue={Math.round(row.editor * 100)} aria-label={row.title} />
            <Button size="1" disabled={save.isPending}>{t("应用")}</Button>
          </form></td>
        </tr>)}</tbody>
      </table>
      {!rows.data?.items.length && <div className="p-5 text-center opacity-60">{t("没有匹配资源")}</div>}
    </div>}
    <div className="mt-3 flex items-center justify-end gap-3">
      <Button size="1" variant="soft" disabled={page === 1} onClick={() => setPage(page - 1)}>{t("上一页")}</Button>
      {page}
      <Button size="1" variant="soft" disabled={!rows.data?.more} onClick={() => setPage(page + 1)}>{t("下一页")}</Button>
    </div>
  </Panel>;
}
