import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Button, Code, Select, Spinner, Tabs, TextArea, TextField } from "@radix-ui/themes";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  FeedAdminApi,
  type AdminContentRow,
  type ContentState,
  type FeedFeature,
  type FeedItem,
  type FeedJob,
  type FeedStatus,
  type MixPolicyConfig,
  type PolicyCaseRow,
  type RecommendationEligibility,
  type RiskLevel,
} from "~/api/astrobox/feed";
import { AdminPage, Panel, formatDateTime } from "~/components/admin/AdminPage";
import { Dialog } from "~/components/ScaleAwareThemes";
import { ccT, useCcI18n } from "~/i18n/core";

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

function StateTransitionDialog({
  row,
  onClose,
}: {
  row: AdminContentRow;
  onClose: () => void;
}) {
  const { t } = useCcI18n();
  const queryClient = useQueryClient();
  const [state, setState] = useState<ContentState>(row.eligibility?.state ?? row.state);
  const [recommendation, setRecommendation] = useState<RecommendationEligibility>(
    row.eligibility?.recommendation ?? row.policy.recommendation,
  );
  const [riskLevel, setRiskLevel] = useState<RiskLevel>(row.eligibility?.riskLevel ?? row.riskLevel);
  const [reasonCode, setReasonCode] = useState("manual_governance");
  const [reasonText, setReasonText] = useState(row.eligibility?.reasonText ?? "");

  const save = useMutation({
    mutationFn: () =>
      FeedAdminApi.transitionState(row.kind, row.id, {
        state,
        recommendation,
        riskLevel,
        reasonCode: reasonCode.trim() || "manual_governance",
        reasonText: reasonText.trim() || undefined,
      }),
    onSuccess: async () => {
      toast.success(t("内容治理状态已更新并写入审计"));
      await queryClient.invalidateQueries({ queryKey: ["admin-feed-content"] });
      await queryClient.invalidateQueries({ queryKey: ["admin-feed-overview"] });
      await queryClient.invalidateQueries({ queryKey: ["admin-feed-audit"] });
      onClose();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Content maxWidth="560px">
        <Dialog.Title className="break-all">{t("分级治理处置")} · {row.title}</Dialog.Title>
        <Dialog.Description className="text-white/50">{row.id}</Dialog.Description>
        <div className="mt-4 grid gap-3">
          <div className="grid grid-cols-3 gap-2">
            <label className="grid gap-1 text-xs text-white/70">
              {t("内容状态")}
              <Select.Root value={state} onValueChange={(v) => setState(v as ContentState)}>
                <Select.Trigger />
                <Select.Content>
                  <Select.Item value="active">active</Select.Item>
                  <Select.Item value="limited">limited</Select.Item>
                  <Select.Item value="unlisted">unlisted</Select.Item>
                  <Select.Item value="pending_review">pending_review</Select.Item>
                  <Select.Item value="removed">removed</Select.Item>
                  <Select.Item value="expired">expired</Select.Item>
                </Select.Content>
              </Select.Root>
            </label>
            <label className="grid gap-1 text-xs text-white/70">
              {t("推荐资格")}
              <Select.Root value={recommendation} onValueChange={(v) => setRecommendation(v as RecommendationEligibility)}>
                <Select.Trigger />
                <Select.Content>
                  <Select.Item value="eligible">eligible</Select.Item>
                  <Select.Item value="limited">limited</Select.Item>
                  <Select.Item value="blocked">blocked</Select.Item>
                </Select.Content>
              </Select.Root>
            </label>
            <label className="grid gap-1 text-xs text-white/70">
              {t("风险分级")}
              <Select.Root value={riskLevel} onValueChange={(v) => setRiskLevel(v as RiskLevel)}>
                <Select.Trigger />
                <Select.Content>
                  <Select.Item value="R0">R0 (正常)</Select.Item>
                  <Select.Item value="R1">R1 (质量限制)</Select.Item>
                  <Select.Item value="R2">R2 (待复核)</Select.Item>
                  <Select.Item value="R3">R3 (高风险)</Select.Item>
                  <Select.Item value="R4">R4 (安全移除)</Select.Item>
                </Select.Content>
              </Select.Root>
            </label>
          </div>
          <label className="grid gap-1 text-xs text-white/70">
            {t("规则/原因码")}
            <TextField.Root value={reasonCode} onChange={(e) => setReasonCode(e.target.value)} />
          </label>
          <label className="grid gap-1 text-xs text-white/70">
            {t("处置说明（对创作者可见）")}
            <TextArea rows={3} value={reasonText} onChange={(e) => setReasonText(e.target.value)} placeholder={t("请填写清晰的改进或处置理由")} />
          </label>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="soft" onClick={onClose}>{t("取消")}</Button>
          <Button disabled={save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? <Spinner /> : t("确认变更")}
          </Button>
        </div>
      </Dialog.Content>
    </Dialog.Root>
  );
}

function CaseResolveDialog({
  policyCase,
  onClose,
}: {
  policyCase: PolicyCaseRow;
  onClose: () => void;
}) {
  const { t } = useCcI18n();
  const queryClient = useQueryClient();
  const [resolutionStatus, setResolutionStatus] = useState<"actioned" | "dismissed">("actioned");
  const [action, setAction] = useState("limit_distribution");
  const [targetState, setTargetState] = useState<string>("limited");
  const [riskLevel, setRiskLevel] = useState<RiskLevel>("R1");
  const [reason, setReason] = useState("");

  const resolve = useMutation({
    mutationFn: () =>
      FeedAdminApi.resolveCase(policyCase.caseId, {
        status: resolutionStatus,
        action,
        reason: reason.trim() || action,
        targetState: targetState !== "keep" ? (targetState as ContentState) : undefined,
        recommendation:
          targetState === "removed"
            ? "blocked"
            : targetState === "limited"
              ? "limited"
              : targetState === "active"
                ? "eligible"
                : undefined,
        riskLevel: targetState !== "keep" ? riskLevel : undefined,
      }),
    onSuccess: async () => {
      toast.success(t("案件已结案并同步内容资格与审计"));
      await queryClient.invalidateQueries({ queryKey: ["admin-feed-cases"] });
      await queryClient.invalidateQueries({ queryKey: ["admin-feed-content"] });
      await queryClient.invalidateQueries({ queryKey: ["admin-feed-overview"] });
      await queryClient.invalidateQueries({ queryKey: ["admin-feed-audit"] });
      onClose();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Content maxWidth="560px">
        <Dialog.Title>{t("结案处置")} · {policyCase.caseId}</Dialog.Title>
        <Dialog.Description className="text-white/50">
          {policyCase.target.contentKey} · {policyCase.category} · {t("合并反馈")} {policyCase.reportCount}
        </Dialog.Description>
        <div className="mt-4 grid gap-3">
          <div className="grid grid-cols-3 gap-2">
            <label className="grid gap-1 text-xs text-white/70">
              {t("案件结论")}
              <Select.Root value={resolutionStatus} onValueChange={(v) => setResolutionStatus(v as "actioned" | "dismissed")}>
                <Select.Trigger />
                <Select.Content>
                  <Select.Item value="actioned">{t("确认处置")}</Select.Item>
                  <Select.Item value="dismissed">{t("驳回/无违规")}</Select.Item>
                </Select.Content>
              </Select.Root>
            </label>
            <label className="grid gap-1 text-xs text-white/70">
              {t("联动内容状态")}
              <Select.Root value={targetState} onValueChange={setTargetState}>
                <Select.Trigger />
                <Select.Content>
                  <Select.Item value="keep">{t("不改变")}</Select.Item>
                  <Select.Item value="active">{t("恢复正常 (active)")}</Select.Item>
                  <Select.Item value="limited">{t("限量分发 (limited)")}</Select.Item>
                  <Select.Item value="removed">{t("移出/下架 (removed)")}</Select.Item>
                </Select.Content>
              </Select.Root>
            </label>
            <label className="grid gap-1 text-xs text-white/70">
              {t("风险等级")}
              <Select.Root value={riskLevel} onValueChange={(v) => setRiskLevel(v as RiskLevel)}>
                <Select.Trigger />
                <Select.Content>
                  <Select.Item value="R0">R0</Select.Item>
                  <Select.Item value="R1">R1</Select.Item>
                  <Select.Item value="R2">R2</Select.Item>
                  <Select.Item value="R3">R3</Select.Item>
                  <Select.Item value="R4">R4</Select.Item>
                </Select.Content>
              </Select.Root>
            </label>
          </div>
          <label className="grid gap-1 text-xs text-white/70">
            {t("处置动作码")}
            <TextField.Root value={action} onChange={(e) => setAction(e.target.value)} />
          </label>
          <label className="grid gap-1 text-xs text-white/70">
            {t("结案说明")}
            <TextArea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("请记录审核依据与整改建议")} />
          </label>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="soft" onClick={onClose}>{t("取消")}</Button>
          <Button disabled={resolve.isPending} onClick={() => resolve.mutate()}>
            {resolve.isPending ? <Spinner /> : t("确认结案")}
          </Button>
        </div>
      </Dialog.Content>
    </Dialog.Root>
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
            <div className="mt-3 text-xs text-white/40">{t("模型：")}{item.ai?.model || "--"}　{t("标注时间：")}{formatDateTime(item.ai?.generatedAt)}</div>
          </Panel>
          <Panel title={t("管理员修订")}>
            <div className="grid gap-3">
              <label className="flex items-center gap-2 text-sm text-white/75"><input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} /> {t("隐藏此资源")}</label>
              <label className="grid gap-1 text-sm text-white/70">{t("跨来源作品分组 ID")}<TextField.Root value={canonical} onChange={(e) => setCanonical(e.target.value)} placeholder={t("可选，例如 work:2048")} /></label>
            </div>
          </Panel>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="soft" onClick={onClose}>{t("关闭")}</Button>
            <Button variant="soft" onClick={() => void enrich()} disabled={busy}>{busy ? <Spinner /> : t("重新标注")}</Button>
            <Button onClick={() => void save()} disabled={saving}>{saving ? <Spinner /> : t("保存修订")}</Button>
          </div>
        </div>
      </Dialog.Content>
    </Dialog.Root>
  );
}

function ObservatoryTab() {
  const { t } = useCcI18n();
  const [contentKey, setContentKey] = useState("");
  const [userId, setUserId] = useState("");
  const [surface, setSurface] = useState("all");

  const overviewQuery = useQuery({
    queryKey: ["admin-feed-overview"],
    queryFn: () => FeedAdminApi.overview(),
  });
  const decisionsQuery = useQuery({
    queryKey: ["admin-feed-decisions", contentKey, userId, surface],
    queryFn: () =>
      FeedAdminApi.decisions({
        contentKey: contentKey.trim() || undefined,
        userId: userId.trim() || undefined,
        surface: surface === "all" ? undefined : surface,
        limit: 30,
      }),
  });

  const ov = overviewQuery.data;
  return (
    <div className="grid gap-4">
      {ov ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label={t("算法与策略")} value={ov.algorithmVersion} hint={`${ov.activePolicy.version} (r${ov.activePolicy.revision})`} tone="text-cyan-200" />
            <StatCard label={t("24h 决策数")} value={formatCount(ov.decisions24h)} hint={`${t("运行实验")} ${ov.runningExperiments.length}`} />
            <StatCard label={t("待处理案件")} value={formatCount(ov.governance.openCases)} hint={`${t("逾期")} ${formatCount(ov.governance.overdueCases)}`} tone={ov.governance.overdueCases ? "text-red-300" : "text-emerald-300"} />
            <StatCard label={t("7日 曝光 / 安装")} value={`${formatCount(ov.funnel7d.impressions)} / ${formatCount(ov.funnel7d.installs)}`} hint={`${t("隐藏")} ${formatCount(ov.funnel7d.hides)} · ${t("举报")} ${formatCount(ov.funnel7d.reports)}`} />
          </div>
          <Panel title={t("端到端延迟与快照观测")}>
            <div className="grid gap-3 sm:grid-cols-3">
              {(["feed", "ranking", "following"] as const).map((ep) => {
                const m = ov.metrics.latency[ep];
                return (
                  <div key={ep} className="rounded-xl bg-black/15 p-3 text-xs">
                    <div className="font-semibold uppercase text-white/80">/{ep}</div>
                    <div className="mt-1 text-white/65">P50: {m.p50Ms}ms · P95: {m.p95Ms}ms · Max: {m.maxMs}ms</div>
                    <div className="mt-0.5 text-white/45">{t("请求量：")}{formatCount(m.requests)}</div>
                  </div>
                );
              })}
            </div>
            <div className="mt-3 text-xs text-white/55">
              {t("快照过期：")}{ov.metrics.snapshots.expired} · {t("上下文变更：")}{ov.metrics.snapshots.contextChanged} · {t("反馈失效：")}{ov.metrics.snapshots.invalidated} · {t("已接收事件：")}{formatCount(ov.metrics.events.accepted)}
            </div>
          </Panel>
        </>
      ) : (
        <div className="grid min-h-[160px] place-items-center"><Spinner /></div>
      )}

      <Panel
        title={t("Feed 决策样本追踪")}
        action={
          <div className="flex flex-wrap gap-2">
            <TextField.Root value={contentKey} onChange={(e) => setContentKey(e.target.value)} placeholder={t("内容 key（如 astrobox:demo）")} />
            <TextField.Root value={userId} onChange={(e) => setUserId(e.target.value)} placeholder={t("用户 ID")} />
            <Select.Root value={surface} onValueChange={setSurface}>
              <Select.Trigger />
              <Select.Content>
                <Select.Item value="all">{t("全部场景")}</Select.Item>
                <Select.Item value="home">home</Select.Item>
                <Select.Item value="following">following</Select.Item>
                <Select.Item value="theme">theme</Select.Item>
                <Select.Item value="related">related</Select.Item>
              </Select.Content>
            </Select.Root>
          </div>
        }
      >
        {decisionsQuery.isPending ? (
          <Spinner />
        ) : (
          <div className="grid gap-2">
            {(decisionsQuery.data?.items ?? []).map((d) => (
              <div key={d.decisionId} className="rounded-xl border border-white/10 bg-black/15 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Code variant="ghost">{d.decisionId}</Code>
                    <Badge color="blue">{d.surface}</Badge>
                    <Badge color="gray">{d.algorithmVersion}</Badge>
                    <Badge color="indigo">{d.policyVersion}</Badge>
                    {d.experiment ? <Badge color="purple">{d.experiment.id}:{d.experiment.variant}</Badge> : null}
                  </div>
                  <span className="text-white/45">{formatDateTime(d.createdAt)}</span>
                </div>
                <div className="mt-1.5 text-white/65">
                  {t("用户：")}{d.userId || t("匿名")} · {t("设备：")}{d.deviceIds.join(", ") || "--"} · {t("条数：")}{d.itemCount}
                </div>
                {d.matchedItem ? (
                  <div className="mt-1.5 rounded bg-white/5 px-2 py-1 text-emerald-200">
                    {d.matchedItem.key} → #{d.matchedItem.position} ({d.matchedItem.lane}) · {d.matchedItem.explanationCodes.join(", ")}
                  </div>
                ) : null}
              </div>
            ))}
            {!(decisionsQuery.data?.items.length) ? (
              <div className="py-8 text-center text-sm text-white/45">{t("暂无匹配决策样本")}</div>
            ) : null}
          </div>
        )}
      </Panel>
    </div>
  );
}

function GovernanceTab({ canManageCatalog }: { canManageCatalog: boolean }) {
  const { t } = useCcI18n();
  const queryClient = useQueryClient();
  const [kind, setKind] = useState("all");
  const [state, setState] = useState("all");
  const [q, setQ] = useState("");
  const [caseStatus, setCaseStatus] = useState("active");
  const [editingRow, setEditingRow] = useState<AdminContentRow | null>(null);
  const [resolvingCase, setResolvingCase] = useState<PolicyCaseRow | null>(null);

  const contentQuery = useQuery({
    queryKey: ["admin-feed-content", kind, state, q],
    queryFn: () => FeedAdminApi.content({ kind, state, q: q || undefined, limit: 80 }),
  });
  const casesQuery = useQuery({
    queryKey: ["admin-feed-cases", caseStatus],
    queryFn: () => FeedAdminApi.cases({ status: caseStatus, limit: 80 }),
  });

  const syncMut = useMutation({
    mutationFn: () => FeedAdminApi.syncProjections(),
    onSuccess: async (res) => {
      toast.success(t("已同步 {1} 条内容投影", [String(res.synced)]));
      await queryClient.invalidateQueries({ queryKey: ["admin-feed-content"] });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const assignMut = useMutation({
    mutationFn: (caseId: string) => FeedAdminApi.assignCase(caseId),
    onSuccess: async () => {
      toast.success(t("已认领案件"));
      await queryClient.invalidateQueries({ queryKey: ["admin-feed-cases"] });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  return (
    <div className="grid gap-4">
      <Panel
        title={t("统一内容池与推荐资格")}
        action={
          <div className="flex flex-wrap gap-2">
            <TextField.Root value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("搜索标题或 contentKey")} />
            <Select.Root value={kind} onValueChange={setKind}>
              <Select.Trigger />
              <Select.Content>
                <Select.Item value="all">{t("全部类型")}</Select.Item>
                <Select.Item value="resource">{t("资源")}</Select.Item>
                <Select.Item value="plugin">{t("插件")}</Select.Item>
                <Select.Item value="article">{t("文章")}</Select.Item>
                <Select.Item value="event">{t("活动")}</Select.Item>
                <Select.Item value="note">{t("笔记")}</Select.Item>
              </Select.Content>
            </Select.Root>
            <Select.Root value={state} onValueChange={setState}>
              <Select.Trigger />
              <Select.Content>
                <Select.Item value="all">{t("全部状态")}</Select.Item>
                <Select.Item value="active">active</Select.Item>
                <Select.Item value="limited">limited</Select.Item>
                <Select.Item value="unlisted">unlisted</Select.Item>
                <Select.Item value="pending_review">pending_review</Select.Item>
                <Select.Item value="removed">removed</Select.Item>
              </Select.Content>
            </Select.Root>
            {canManageCatalog ? (
              <Button size="2" variant="soft" disabled={syncMut.isPending} onClick={() => syncMut.mutate()}>
                {syncMut.isPending ? <Spinner /> : t("同步内容投影")}
              </Button>
            ) : null}
          </div>
        }
      >
        {contentQuery.isPending ? (
          <Spinner />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[740px] text-left text-sm">
              <thead className="text-xs text-white/45">
                <tr>
                  <th className="px-2 py-2">{t("内容")}</th>
                  <th className="px-2 py-2">{t("类型")}</th>
                  <th className="px-2 py-2">{t("状态")}</th>
                  <th className="px-2 py-2">{t("推荐资格")}</th>
                  <th className="px-2 py-2">{t("风险")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {(contentQuery.data?.items ?? []).map((row) => (
                  <tr key={row.id} className="border-t border-white/10">
                    <td className="max-w-[260px] px-2 py-2.5">
                      <div className="truncate text-white">{row.title}</div>
                      <Code variant="ghost" className="text-xs">{row.id}</Code>
                    </td>
                    <td className="px-2 py-2.5"><Badge color="gray">{row.kind}</Badge></td>
                    <td className="px-2 py-2.5"><Badge color="blue">{row.eligibility?.state ?? row.state}</Badge></td>
                    <td className="px-2 py-2.5">
                      <Badge color={(row.eligibility?.recommendation ?? row.policy.recommendation) === "eligible" ? "green" : (row.eligibility?.recommendation ?? row.policy.recommendation) === "limited" ? "amber" : "red"}>
                        {row.eligibility?.recommendation ?? row.policy.recommendation}
                      </Badge>
                    </td>
                    <td className="px-2 py-2.5"><Badge color={row.riskLevel === "R0" ? "gray" : "red"}>{row.riskLevel}</Badge></td>
                    <td className="px-2 py-2.5 text-right">
                      <Button size="1" variant="soft" onClick={() => setEditingRow(row)}>{t("分级处置")}</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!(contentQuery.data?.items.length) ? (
              <div className="py-8 text-center text-sm text-white/45">{t("暂无投影内容，可点击「同步内容投影」生成")}</div>
            ) : null}
          </div>
        )}
      </Panel>

      <Panel
        title={t("统一治理案件队列（举报 / 自动检查 / 申诉）")}
        action={
          <Select.Root value={caseStatus} onValueChange={setCaseStatus}>
            <Select.Trigger />
            <Select.Content>
              <Select.Item value="active">{t("待处理与申诉")}</Select.Item>
              <Select.Item value="appealed">{t("仅看申诉")}</Select.Item>
              <Select.Item value="actioned">{t("已处置")}</Select.Item>
              <Select.Item value="dismissed">{t("已驳回")}</Select.Item>
              <Select.Item value="all">{t("全部案件")}</Select.Item>
            </Select.Content>
          </Select.Root>
        }
      >
        {casesQuery.isPending ? (
          <Spinner />
        ) : (
          <div className="grid gap-2">
            {(casesQuery.data?.items ?? []).map((c) => (
              <div key={c.caseId} className="rounded-xl border border-white/10 bg-black/15 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Code variant="ghost">{c.caseId}</Code>
                    <span className="font-medium text-white">{c.target.contentKey}</span>
                    <Badge color={c.severity === "critical" || c.severity === "high" ? "red" : "amber"}>{c.severity}</Badge>
                    <Badge color="blue">{c.status}</Badge>
                    {c.overdue ? <Badge color="red">{t("已逾期")}</Badge> : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <Button size="1" variant="soft" onClick={() => assignMut.mutate(c.caseId)}>{t("认领")}</Button>
                    <Button size="1" onClick={() => setResolvingCase(c)}>{t("结案处置")}</Button>
                  </div>
                </div>
                <div className="mt-1.5 text-white/60">
                  {t("来源：")}{c.source} · {t("分类：")}{c.category} · {t("合并举报数：")}{c.reportCount} · SLA：{formatDateTime(c.dueAt)}
                </div>
                {c.appeal ? (
                  <div className="mt-1.5 rounded bg-cyan-500/10 px-2 py-1 text-cyan-200">
                    {t("创作者申诉")} (v{c.appeal.contentVersion})：{c.appeal.reason}
                  </div>
                ) : null}
              </div>
            ))}
            {!(casesQuery.data?.items.length) ? (
              <div className="py-8 text-center text-sm text-white/45">{t("暂无匹配的治理案件")}</div>
            ) : null}
          </div>
        )}
      </Panel>

      {editingRow ? <StateTransitionDialog row={editingRow} onClose={() => setEditingRow(null)} /> : null}
      {resolvingCase ? <CaseResolveDialog policyCase={resolvingCase} onClose={() => setResolvingCase(null)} /> : null}
    </div>
  );
}

function PolicyExperimentTab({ canManage }: { canManage: boolean }) {
  const { t } = useCcI18n();
  const queryClient = useQueryClient();
  const policiesQuery = useQuery({
    queryKey: ["admin-feed-policies"],
    queryFn: () => FeedAdminApi.policies(),
  });
  const expQuery = useQuery({
    queryKey: ["admin-feed-experiments"],
    queryFn: () => FeedAdminApi.experiments(),
  });

  const [policyTitle, setPolicyTitle] = useState("首页推荐混排策略");
  const [slotsText, setSlotsText] = useState("main,fresh,main,explore");
  const [maxPerAuthor, setMaxPerAuthor] = useState("6");
  const [expName, setExpName] = useState("");
  const [expTraffic, setExpTraffic] = useState("10");
  const [previewResult, setPreviewResult] = useState<Awaited<ReturnType<typeof FeedAdminApi.previewPolicy>> | null>(null);

  const buildMixPolicy = (): MixPolicyConfig => ({
    surface: "home",
    slots: slotsText
      .split(",")
      .map((s) => s.trim())
      .filter((s): s is MixPolicyConfig["slots"][number] =>
        ["main", "personalized", "fresh", "community", "explore", "editorial"].includes(s),
      ),
    maxPerAuthor: Math.max(1, Number(maxPerAuthor) || 6),
    maxPerCanonicalGroup: 1,
    maxSameTagRun: 3,
    maxSameResourceTypeRun: 3,
    cooldownHours: 24,
  });

  const previewMut = useMutation({
    mutationFn: () => FeedAdminApi.previewPolicy({ policyId: "default-home", mixPolicy: buildMixPolicy() }),
    onSuccess: (res) => {
      setPreviewResult(res);
      toast.success(t("已完成 Dry-Run 影响预估"));
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const publishMut = useMutation({
    mutationFn: () =>
      FeedAdminApi.publishPolicy({
        policyId: "default-home",
        title: policyTitle.trim() || "首页推荐策略",
        mixPolicy: buildMixPolicy(),
        activate: true,
      }),
    onSuccess: async () => {
      toast.success(t("策略新版本已发布生效"));
      await queryClient.invalidateQueries({ queryKey: ["admin-feed-policies"] });
      await queryClient.invalidateQueries({ queryKey: ["admin-feed-overview"] });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const rollbackMut = useMutation({
    mutationFn: ({ policyId, targetRevision }: { policyId: string; targetRevision: number }) =>
      FeedAdminApi.rollbackPolicy(policyId, { targetRevision, reason: "emergency_rollback_from_console" }),
    onSuccess: async () => {
      toast.success(t("已回滚到目标策略版本"));
      await queryClient.invalidateQueries({ queryKey: ["admin-feed-policies"] });
      await queryClient.invalidateQueries({ queryKey: ["admin-feed-overview"] });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const createExpMut = useMutation({
    mutationFn: () =>
      FeedAdminApi.createExperiment({
        name: expName.trim(),
        surface: "home",
        trafficPercent: Math.min(100, Math.max(1, Number(expTraffic) || 10)),
        variants: [
          { id: "control", weight: 50 },
          { id: "treatment", weight: 50 },
        ],
        activate: true,
      }),
    onSuccess: async () => {
      setExpName("");
      toast.success(t("实验已创建并启动"));
      await queryClient.invalidateQueries({ queryKey: ["admin-feed-experiments"] });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const stopExpMut = useMutation({
    mutationFn: (experimentId: string) => FeedAdminApi.stopExperiment(experimentId, "manual_stop_from_console"),
    onSuccess: async () => {
      toast.success(t("实验已紧急止损停止"));
      await queryClient.invalidateQueries({ queryKey: ["admin-feed-experiments"] });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  return (
    <div className="grid gap-4">
      <Panel title={t("策略编辑、影响预估与发布")}>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="grid gap-1 text-xs text-white/70">
            {t("策略标题")}
            <TextField.Root value={policyTitle} onChange={(e) => setPolicyTitle(e.target.value)} />
          </label>
          <label className="grid gap-1 text-xs text-white/70">
            {t("混排槽位序列 (逗号分隔)")}
            <TextField.Root value={slotsText} onChange={(e) => setSlotsText(e.target.value)} placeholder="main,fresh,community,explore" />
          </label>
          <label className="grid gap-1 text-xs text-white/70">
            {t("单作者频控上限")}
            <TextField.Root type="number" min={1} max={50} value={maxPerAuthor} onChange={(e) => setMaxPerAuthor(e.target.value)} />
          </label>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="soft" disabled={previewMut.isPending} onClick={() => previewMut.mutate()}>
            {previewMut.isPending ? <Spinner /> : t("Dry-Run 影响预估")}
          </Button>
          {canManage ? (
            <Button disabled={publishMut.isPending} onClick={() => publishMut.mutate()}>
              {publishMut.isPending ? <Spinner /> : t("发布并生效")}
            </Button>
          ) : (
            <span className="self-center text-xs text-white/45">{t("仅 admin 可发布或回滚全局策略")}</span>
          )}
        </div>
        {previewResult ? (
          <div className="mt-4 rounded-xl border border-white/10 bg-black/20 p-3 text-xs">
            <div className="font-medium text-white">
              {t("预估结果：目录")} {previewResult.coverage.catalogCount} · Top20 {t("变动槽位")} {previewResult.coverage.changedSlots} ({Math.round(previewResult.coverage.top20TurnoverRate * 100)}%)
            </div>
            {previewResult.conflicts.length > 0 ? (
              <div className="mt-2 grid gap-1">
                {previewResult.conflicts.map((c) => (
                  <div key={c.code} className={c.severity === "error" ? "text-red-300" : "text-amber-200"}>
                    [{c.severity}] {c.message}
                  </div>
                ))}
              </div>
            ) : (
              <div className="mt-1 text-emerald-300">{t("无规则冲突")}</div>
            )}
          </div>
        ) : null}
      </Panel>

      <Panel title={t("策略历史版本与一键回滚")}>
        <div className="grid gap-2">
          {(policiesQuery.data?.items ?? []).map((p) => (
            <div key={`${p.policyId}:${p.revision}`} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-black/15 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Code variant="ghost">{p.version}</Code>
                <span className="font-medium text-white">{p.title}</span>
                <Badge color={p.status === "active" ? "green" : "gray"}>{p.status}</Badge>
                <span className="text-white/50">{p.mixPolicy.slots.join(" → ")}</span>
              </div>
              {canManage && p.status !== "active" ? (
                <Button size="1" variant="soft" color="amber" disabled={rollbackMut.isPending} onClick={() => rollbackMut.mutate({ policyId: p.policyId, targetRevision: p.revision })}>
                  {t("回滚至此版本")}
                </Button>
              ) : null}
            </div>
          ))}
          {!(policiesQuery.data?.items.length) ? (
            <div className="py-6 text-center text-xs text-white/45">{t("当前使用内置默认策略，发布首个修订后可在此查看和回滚。")}</div>
          ) : null}
        </div>
      </Panel>

      <Panel title={t("灰度实验与紧急止损")}>
        {canManage ? (
          <div className="mb-3 flex flex-wrap items-end gap-2">
            <label className="grid gap-1 text-xs text-white/70">
              {t("新实验名称")}
              <TextField.Root value={expName} onChange={(e) => setExpName(e.target.value)} placeholder="home-community-slot-v1" />
            </label>
            <label className="grid gap-1 text-xs text-white/70">
              {t("流量比例 (%)")}
              <TextField.Root type="number" min={1} max={100} className="w-24" value={expTraffic} onChange={(e) => setExpTraffic(e.target.value)} />
            </label>
            <Button disabled={!expName.trim() || createExpMut.isPending} onClick={() => createExpMut.mutate()}>
              {createExpMut.isPending ? <Spinner /> : t("启动实验")}
            </Button>
          </div>
        ) : null}
        <div className="grid gap-2">
          {(expQuery.data?.items ?? []).map((exp) => (
            <div key={exp.experimentId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-black/15 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Code variant="ghost">{exp.experimentId}</Code>
                <span className="font-medium text-white">{exp.name}</span>
                <Badge color={exp.status === "running" ? "green" : exp.status === "stopped" ? "red" : "gray"}>{exp.status}</Badge>
                <span className="text-white/55">{exp.surface} · {exp.trafficPercent}%</span>
              </div>
              {canManage && exp.status === "running" ? (
                <Button size="1" color="red" variant="soft" disabled={stopExpMut.isPending} onClick={() => stopExpMut.mutate(exp.experimentId)}>
                  {t("紧急止损")}
                </Button>
              ) : null}
            </div>
          ))}
          {!(expQuery.data?.items.length) ? (
            <div className="py-6 text-center text-xs text-white/45">{t("暂无实验记录")}</div>
          ) : null}
        </div>
      </Panel>
    </div>
  );
}

function AuditTab() {
  const { t } = useCcI18n();
  const [targetId, setTargetId] = useState("");
  const auditQuery = useQuery({
    queryKey: ["admin-feed-audit", targetId],
    queryFn: () => FeedAdminApi.audit({ targetId: targetId.trim() || undefined, limit: 80 }),
  });

  return (
    <Panel
      title={t("统一运营与治理审计时间线")}
      action={<TextField.Root value={targetId} onChange={(e) => setTargetId(e.target.value)} placeholder={t("按目标 ID 筛选")} />}
    >
      {auditQuery.isPending ? (
        <Spinner />
      ) : (
        <div className="grid gap-2">
          {(auditQuery.data?.items ?? []).map((entry, idx) => (
            <div key={`${entry.requestId}-${idx}`} className="rounded-xl border border-white/10 bg-black/15 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge color="indigo">{entry.action}</Badge>
                  <Code variant="ghost">{entry.target.kind}:{entry.target.id}</Code>
                  <span className="text-white/65">{entry.actorId} ({entry.actorRole})</span>
                </div>
                <span className="text-white/45">{formatDateTime(entry.createdAt)}</span>
              </div>
              {entry.reason ? <div className="mt-1 text-white/65">{t("原因：")}{entry.reason}</div> : null}
            </div>
          ))}
          {!(auditQuery.data?.items.length) ? (
            <div className="py-8 text-center text-sm text-white/45">{t("暂无审计日志")}</div>
          ) : null}
        </div>
      )}
    </Panel>
  );
}

function CatalogAndWeightTab() {
  const { t } = useCcI18n();
  const [status, setStatus] = useState<FeedStatus | null>(null);
  const [items, setItems] = useState<FeedItem[]>([]);
  const [jobs, setJobs] = useState<FeedJob[]>([]);
  const [selected, setSelected] = useState<FeedItem | null>(null);
  const [source, setSource] = useState("");
  const [itemStatus, setItemStatus] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [action, setAction] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [nextStatus, nextItems, nextJobs] = await Promise.all([
        FeedAdminApi.status(),
        FeedAdminApi.items({ source: source || undefined, status: itemStatus || undefined, limit: 100 }),
        FeedAdminApi.jobs(),
      ]);
      setStatus(nextStatus);
      setItems(nextItems.items);
      setJobs(nextJobs.items);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setLoading(false);
    }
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

  if (loading && !status) return <div className="grid min-h-[200px] place-items-center"><Spinner /></div>;

  return (
    <div className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label={t("目录资源")} value={formatCount(status ? sourceCount(status, "astrobox") + sourceCount(status, "bandbbs") : 0)} hint={t("官方 {1} · BandBBS {2}", [formatCount(sourceCount(status, "astrobox")), formatCount(sourceCount(status, "bandbbs"))])} />
        <StatCard label={t("AI 标注")} value={formatCount(stateCount(status, "enrich", "done"))} hint={t("今日 {1} / {2}", [formatCount(aiUsed), formatCount(status?.aiDailyLimit)])} tone="text-cyan-200" />
        <StatCard label={t("AI 待处理")} value={formatCount(aiPending)} hint={t("失败 {1}", [formatCount(stateCount(status, "enrich", "failed") + stateCount(status, "reviews", "failed"))])} tone={aiPending ? "text-amber-200" : "text-emerald-200"} />
        <StatCard label={t("待重建画像")} value={formatCount(status?.pendingProfiles)} hint={t("事件失败 {1}", [formatCount(status?.tracking.failedSinceStart)])} />
      </div>
      <Panel title={t("后台操作")} action={<Button size="1" variant="soft" onClick={() => void load()}>{t("刷新")}</Button>}>
        <div className="flex flex-wrap gap-2">
          {([["bandbbs", t("继续 BandBBS 同步")], ["enrichment", t("扫描 AI 标注")], ["official", t("同步官方目录")], ["stats", t("刷新统计")], ["profiles", t("重建画像")]] as const).map(([task, label]) => (
            <Button key={task} size="2" variant="soft" onClick={() => void run(task)} disabled={!!action}>
              {action === task ? <Spinner /> : label}
            </Button>
          ))}
        </div>
      </Panel>
      <WeightPanel />
      <Panel
        title={t("资源目录")}
        action={
          <div className="flex flex-wrap gap-2">
            <TextField.Root placeholder={t("搜索 key / 标题 / 标签")} value={search} onChange={(e) => setSearch(e.target.value)} />
            <Select.Root value={source || "all"} onValueChange={(v) => setSource(v === "all" ? "" : v)}>
              <Select.Trigger />
              <Select.Content><Select.Item value="all">{t("全部来源")}</Select.Item><Select.Item value="astrobox">{t("官方")}</Select.Item><Select.Item value="bandbbs">BandBBS</Select.Item></Select.Content>
            </Select.Root>
            <Select.Root value={itemStatus || "all"} onValueChange={(v) => setItemStatus(v === "all" ? "" : v)}>
              <Select.Trigger />
              <Select.Content><Select.Item value="all">{t("全部状态")}</Select.Item><Select.Item value="active">active</Select.Item><Select.Item value="stale">stale</Select.Item><Select.Item value="unavailable">unavailable</Select.Item></Select.Content>
            </Select.Root>
          </div>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="text-xs text-white/45">
              <tr><th className="px-2 py-2">{t("资源")}</th><th className="px-2 py-2">{t("来源")}</th><th className="px-2 py-2">{t("AI 标签")}</th><th className="px-2 py-2">{t("状态")}</th><th /></tr>
            </thead>
            <tbody>
              {filteredItems.map((item) => (
                <tr key={item.key} className="border-t border-white/5">
                  <td className="max-w-[280px] px-2 py-3"><div className="truncate text-white">{item.title || item.key}</div><Code variant="ghost" className="max-w-full truncate">{item.key}</Code></td>
                  <td className="px-2 py-3"><Badge color={item.source === "bandbbs" ? "orange" : "blue"}>{item.source}</Badge></td>
                  <td className="max-w-[260px] px-2 py-3"><FeatureList features={item.aiFeatures} /></td>
                  <td className="px-2 py-3 text-xs text-white/60">{item.hidden ? "hidden" : item.status}</td>
                  <td className="px-2 py-3 text-right">
                    <Button size="1" variant="soft" onClick={async () => { try { setSelected(await FeedAdminApi.item(item.key)); } catch (err) { toast.error(errorMessage(err)); } }}>{t("详情")}</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel title={t("失败 / 待处理任务")}>
        <div className="grid gap-2">
          {jobs.filter((job) => job.state === "failed" || job.kind === "enrich").slice(0, 20).map((job) => (
            <div key={job._id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-black/15 px-3 py-2 text-xs">
              <span className="font-mono text-white/70">{job.kind} · {job.state} · {job.lastError || t("等待处理")}</span>
              {job.state === "failed" && <Button size="1" variant="soft" onClick={() => void retry(job)} disabled={!!action}>{action === job._id ? <Spinner /> : t("重试")}</Button>}
            </div>
          ))}
        </div>
      </Panel>
      {selected && <ItemDetail item={selected} onClose={() => setSelected(null)} onRefresh={async () => { await load(); setSelected(await FeedAdminApi.item(selected.key)); }} />}
    </div>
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
    onError: (err) => toast.error(errorMessage(err)),
  });
  return (
    <Panel title={t("推荐权重")} action={<Button variant="soft" size="1" onClick={() => void rows.refetch()}>{t("刷新")}</Button>}>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Select.Root value={source} onValueChange={(v) => { setSource(v); setPage(1); }}>
          <Select.Trigger />
          <Select.Content><Select.Item value="resource">{t("资源")}</Select.Item><Select.Item value="plugin">{t("插件")}</Select.Item><Select.Item value="article">{t("专题文章")}</Select.Item><Select.Item value="event">{t("活动")}</Select.Item></Select.Content>
        </Select.Root>
        <form onSubmit={(e) => { e.preventDefault(); setQuery(String(new FormData(e.currentTarget).get("q") ?? "").trim()); setPage(1); }}>
          <TextField.Root name="q" maxLength={128} placeholder={t("输入标题或 ID 后回车")} />
        </form>
        <label className="flex gap-2 text-sm"><input type="checkbox" checked={active} onChange={(e) => { setActive(e.target.checked); setPage(1); }} />{t("只看有权重调整的内容")}</label>
      </div>
      {rows.isPending ? <Spinner /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[580px] text-left text-sm">
            <thead><tr><th>{t("内容")}</th><th>{t("创作者推流")}</th><th>{t("编辑调整")}</th><th>{t("合计")}</th><th>{t("编辑权重 (%)")}</th></tr></thead>
            <tbody>{rows.data?.items.map((row) => <tr key={row.key} className="border-t border-white/10">
              <td className="max-w-56 py-3"><div className="truncate">{row.title}</div><div className="truncate text-xs opacity-55">{row.key}</div></td>
              <td><Badge color="indigo">{percent(row.creator)}</Badge></td>
              <td><Badge color={row.editor < 0 ? "red" : "teal"}>{percent(row.editor)}</Badge></td>
              <td className="font-semibold">{percent(row.total)}</td>
              <td><form className="flex items-center gap-2" key={row.editor} onSubmit={(e) => {
                e.preventDefault();
                save.mutate({ key: row.key, value: Number(new FormData(e.currentTarget).get("percent")) });
              }}>
                <TextField.Root name="percent" type="number" required min={-30} max={30} step={1} className="w-20" defaultValue={Math.round(row.editor * 100)} aria-label={row.title} />
                <Button size="1" disabled={save.isPending}>{t("应用")}</Button>
              </form></td>
            </tr>)}</tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

export default function AdminFeedPage() {
  const { t } = useCcI18n();
  const overviewQuery = useQuery({
    queryKey: ["admin-feed-overview"],
    queryFn: () => FeedAdminApi.overview(),
  });
  const caps = overviewQuery.data?.capabilities;

  return (
    <AdminPage
      title={t("Feed 运营与治理工作台")}
      description={t("按角色能力开放：Feed 观察台、内容分级治理、策略与实验中心、运营审计追溯以及目录权重维护。")}
      requiredRoles={["admin", "moderator"]}
      error={overviewQuery.isError ? errorMessage(overviewQuery.error) : ""}
      onRetry={() => void overviewQuery.refetch()}
    >
      <Tabs.Root defaultValue="observatory">
        <Tabs.List>
          <Tabs.Trigger value="observatory">{t("Feed 观察台")}</Tabs.Trigger>
          <Tabs.Trigger value="governance">{t("内容治理台")}</Tabs.Trigger>
          <Tabs.Trigger value="policies">{t("策略与实验台")}</Tabs.Trigger>
          <Tabs.Trigger value="audit">{t("运营追溯台")}</Tabs.Trigger>
          {caps?.manageCatalog !== false ? <Tabs.Trigger value="catalog">{t("目录与权重")}</Tabs.Trigger> : null}
        </Tabs.List>

        <Tabs.Content value="observatory" className="mt-4">
          <ObservatoryTab />
        </Tabs.Content>
        <Tabs.Content value="governance" className="mt-4">
          <GovernanceTab canManageCatalog={Boolean(caps?.manageCatalog)} />
        </Tabs.Content>
        <Tabs.Content value="policies" className="mt-4">
          <PolicyExperimentTab canManage={Boolean(caps?.managePolicies)} />
        </Tabs.Content>
        <Tabs.Content value="audit" className="mt-4">
          <AuditTab />
        </Tabs.Content>
        {caps?.manageCatalog !== false ? (
          <Tabs.Content value="catalog" className="mt-4">
            <CatalogAndWeightTab />
          </Tabs.Content>
        ) : null}
      </Tabs.Root>
    </AdminPage>
  );
}
