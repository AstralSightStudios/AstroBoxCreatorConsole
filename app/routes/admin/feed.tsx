import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Button, Code, Select, Spinner, Tabs, TextArea, TextField } from "@radix-ui/themes";
import { useCallback, useEffect, useState } from "react";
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
import {
  AUDIT_ACTION_LABELS,
  CASE_ACTION_OPTIONS,
  CASE_SEVERITY_LABELS,
  CASE_SOURCE_LABELS,
  CASE_STATUS_LABELS,
  CONTENT_KIND_LABELS,
  CONTENT_STATE_LABELS,
  GOVERNANCE_PRESETS,
  GOVERNANCE_REASON_OPTIONS,
  JOB_KIND_LABELS,
  LANE_LABELS,
  MIX_POLICY_PRESETS,
  MIX_SLOT_OPTIONS,
  POLICY_STATUS_LABELS,
  REASON_CODE_LABELS,
  RECOMMENDATION_LABELS,
  RESOURCE_TYPE_LABELS,
  RISK_LEVEL_LABELS,
  SURFACE_LABELS,
  labelOf,
} from "~/logic/feed-labels";
import { useDebouncedValue } from "~/logic/use-debounced-value";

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

function GuideCard({
  title,
  summary,
  bullets,
}: {
  title: string;
  summary: string;
  bullets: string[];
}) {
  return (
    <div className="rounded-2xl border border-cyan-400/20 bg-cyan-500/8 px-4 py-3 text-xs leading-relaxed text-white/75">
      <div className="font-semibold text-cyan-100">{title}</div>
      <p className="mt-1 text-white/70">{summary}</p>
      <ul className="mt-2 grid list-disc gap-1 pl-4 text-white/65">
        {bullets.map((line, idx) => (
          <li key={idx}>{line}</li>
        ))}
      </ul>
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
  const [reasonCode, setReasonCode] = useState("quality_metadata");
  const [reasonText, setReasonText] = useState(
    row.eligibility?.reasonText || GOVERNANCE_REASON_OPTIONS[0]!.defaultNote,
  );

  const applyPreset = (preset: (typeof GOVERNANCE_PRESETS)[number]) => {
    setState(preset.state);
    setRecommendation(preset.recommendation);
    setRiskLevel(preset.riskLevel);
    setReasonCode(preset.reasonCode);
    const matched = GOVERNANCE_REASON_OPTIONS.find((opt) => opt.code === preset.reasonCode);
    if (matched) setReasonText(matched.defaultNote);
  };

  const handleReasonChange = (code: string) => {
    setReasonCode(code);
    const matched = GOVERNANCE_REASON_OPTIONS.find((opt) => opt.code === code);
    if (matched?.defaultNote) setReasonText(matched.defaultNote);
  };

  const save = useMutation({
    mutationFn: () =>
      FeedAdminApi.transitionState(row.kind, row.id, {
        state,
        recommendation,
        riskLevel,
        reasonCode,
        reasonText: reasonText.trim() || labelOf(
          Object.fromEntries(GOVERNANCE_REASON_OPTIONS.map((o) => [o.code, o.label])),
          reasonCode,
        ),
      }),
    onSuccess: async () => {
      toast.success(t("内容治理状态已更新，约 15 秒内全站生效"));
      await queryClient.invalidateQueries({ queryKey: ["admin-feed-content"] });
      await queryClient.invalidateQueries({ queryKey: ["admin-feed-overview"] });
      await queryClient.invalidateQueries({ queryKey: ["admin-feed-audit"] });
      onClose();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Content maxWidth="600px">
        <Dialog.Title className="break-all">{t("分级治理处置")} · {row.title}</Dialog.Title>
        <Dialog.Description className="text-white/50">
          {labelOf(CONTENT_KIND_LABELS, row.kind)} · {row.id}
        </Dialog.Description>

        <div className="mt-3">
          <div className="mb-1.5 text-xs font-medium text-white/70">{t("快捷处置方案（点选自动配置下方选项）")}</div>
          <div className="grid grid-cols-2 gap-2">
            {GOVERNANCE_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyPreset(preset)}
                className="rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-left transition hover:border-cyan-400/40 hover:bg-white/5"
              >
                <div className="text-xs font-semibold text-white">{preset.label}</div>
                <div className="mt-0.5 text-[11px] text-white/50">{preset.desc}</div>
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 grid gap-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <label className="grid gap-1 text-xs text-white/70">
              {t("内容可见状态")}
              <Select.Root value={state} onValueChange={(v) => setState(v as ContentState)}>
                <Select.Trigger />
                <Select.Content>
                  <Select.Item value="active">{CONTENT_STATE_LABELS.active}</Select.Item>
                  <Select.Item value="limited">{CONTENT_STATE_LABELS.limited}</Select.Item>
                  <Select.Item value="unlisted">{CONTENT_STATE_LABELS.unlisted}</Select.Item>
                  <Select.Item value="pending_review">{CONTENT_STATE_LABELS.pending_review}</Select.Item>
                  <Select.Item value="removed">{CONTENT_STATE_LABELS.removed}</Select.Item>
                  <Select.Item value="expired">{CONTENT_STATE_LABELS.expired}</Select.Item>
                </Select.Content>
              </Select.Root>
            </label>
            <label className="grid gap-1 text-xs text-white/70">
              {t("首页推荐资格")}
              <Select.Root value={recommendation} onValueChange={(v) => setRecommendation(v as RecommendationEligibility)}>
                <Select.Trigger />
                <Select.Content>
                  <Select.Item value="eligible">{RECOMMENDATION_LABELS.eligible}</Select.Item>
                  <Select.Item value="limited">{RECOMMENDATION_LABELS.limited}</Select.Item>
                  <Select.Item value="blocked">{RECOMMENDATION_LABELS.blocked}</Select.Item>
                </Select.Content>
              </Select.Root>
            </label>
            <label className="grid gap-1 text-xs text-white/70">
              {t("风险分级")}
              <Select.Root value={riskLevel} onValueChange={(v) => setRiskLevel(v as RiskLevel)}>
                <Select.Trigger />
                <Select.Content>
                  <Select.Item value="R0">{RISK_LEVEL_LABELS.R0}</Select.Item>
                  <Select.Item value="R1">{RISK_LEVEL_LABELS.R1}</Select.Item>
                  <Select.Item value="R2">{RISK_LEVEL_LABELS.R2}</Select.Item>
                  <Select.Item value="R3">{RISK_LEVEL_LABELS.R3}</Select.Item>
                  <Select.Item value="R4">{RISK_LEVEL_LABELS.R4}</Select.Item>
                </Select.Content>
              </Select.Root>
            </label>
          </div>

          <label className="grid gap-1 text-xs text-white/70">
            {t("处置原因分类")}
            <Select.Root value={reasonCode} onValueChange={handleReasonChange}>
              <Select.Trigger />
              <Select.Content>
                {GOVERNANCE_REASON_OPTIONS.map((opt) => (
                  <Select.Item key={opt.code} value={opt.code}>
                    {opt.label}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select.Root>
          </label>

          <label className="grid gap-1 text-xs text-white/70">
            {t("给创作者看到的整改/处置说明")}
            <TextArea
              rows={3}
              value={reasonText}
              onChange={(e) => setReasonText(e.target.value)}
              placeholder={t("用人话告诉创作者原因和怎么修改可以恢复推荐")}
            />
          </label>
        </div>

        <div className="mt-3 rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-[11px] leading-relaxed text-white/55">
          {t("安全硬规则：设为「已下架/移出」「仅直链可见」「待审核」或「高风险/安全违规 (R3/R4)」时，系统会自动把推荐资格锁定为「移出推荐池」，作者推流和编辑加权都无法绕过。")}
        </div>

        <div className="mt-4 flex justify-end gap-2">
          <Button variant="soft" onClick={onClose}>{t("取消")}</Button>
          <Button disabled={save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? <Spinner /> : t("确认生效")}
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
  const [selectedAction, setSelectedAction] = useState(CASE_ACTION_OPTIONS[0]!.action);
  const [reason, setReason] = useState(CASE_ACTION_OPTIONS[0]!.defaultReason);

  const currentOpt = CASE_ACTION_OPTIONS.find((o) => o.action === selectedAction) ?? CASE_ACTION_OPTIONS[0]!;

  const handleSelectAction = (action: string) => {
    setSelectedAction(action);
    const next = CASE_ACTION_OPTIONS.find((o) => o.action === action);
    if (next) setReason(next.defaultReason);
  };

  const resolve = useMutation({
    mutationFn: () => {
      const targetState: ContentState | undefined =
        currentOpt.targetState === "keep"
          ? undefined
          : currentOpt.targetState === "block_only"
            ? "active"
            : (currentOpt.targetState as ContentState);
      const recommendation: RecommendationEligibility | undefined =
        currentOpt.targetState === "keep"
          ? undefined
          : currentOpt.targetState === "removed" || currentOpt.targetState === "block_only"
            ? "blocked"
            : currentOpt.targetState === "limited"
              ? "limited"
              : "eligible";
      return FeedAdminApi.resolveCase(policyCase.caseId, {
        status: currentOpt.status,
        action: currentOpt.action,
        reason: reason.trim() || currentOpt.label,
        targetState,
        recommendation,
        riskLevel: currentOpt.targetState === "keep" ? undefined : currentOpt.riskLevel,
      });
    },
    onSuccess: async () => {
      toast.success(t("案件已结案，内容资格与审计记录已同步更新"));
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
        <Dialog.Title>{t("处理治理案件")} · {policyCase.caseId}</Dialog.Title>
        <Dialog.Description className="text-white/50">
          {labelOf(CONTENT_KIND_LABELS, policyCase.target.kind)} · {policyCase.target.contentKey} · {t("合并反馈")} {policyCase.reportCount} {t("条")}
        </Dialog.Description>
        <div className="mt-4 grid gap-3">
          <label className="grid gap-1 text-xs text-white/70">
            {t("选择处理结论（自动联动内容状态与风险等级）")}
            <Select.Root value={selectedAction} onValueChange={handleSelectAction}>
              <Select.Trigger />
              <Select.Content>
                {CASE_ACTION_OPTIONS.map((opt) => (
                  <Select.Item key={opt.action} value={opt.action}>
                    {opt.label}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select.Root>
          </label>
          <div className="rounded-xl bg-black/20 px-3 py-2 text-xs text-white/65">
            {t("执行效果：")}
            {currentOpt.status === "actioned" ? t("标记为「已处置」（创作者可针对该结论提交版本锁定申诉）") : t("标记为「已驳回」")}
            {currentOpt.targetState === "keep"
              ? t("，保持内容原分发状态不变。")
              : currentOpt.targetState === "block_only"
                ? t("，内容详情保留但移出首页推荐池。")
                : `，${t("同步调整内容为")}「${labelOf(CONTENT_STATE_LABELS, currentOpt.targetState)} / ${labelOf(RISK_LEVEL_LABELS, currentOpt.riskLevel)}」。`}
          </div>
          <label className="grid gap-1 text-xs text-white/70">
            {t("结案说明（将记录在审计日志并展示给创作者）")}
            <TextArea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("填写具体审核依据与整改建议")} />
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
            <StatCard label={t("内容源")} value={t("AstroBox 官方")} />
            <StatCard label={t("资源类型")} value={labelOf(RESOURCE_TYPE_LABELS, item.resourceType)} />
            <StatCard label={t("状态")} value={item.hidden ? CONTENT_STATE_LABELS.hidden : labelOf(CONTENT_STATE_LABELS, item.status)} />
            <StatCard label={t("版本")} value={item.version || "--"} />
          </div>
          <Panel title={t("AI 自动标注标签")}>
            <FeatureList features={item.aiFeatures} />
            <div className="mt-3 text-xs text-white/40">{t("模型：")}{item.ai?.model || "--"}　{t("标注时间：")}{formatDateTime(item.ai?.generatedAt)}</div>
          </Panel>
          <Panel title={t("管理员修订")}>
            <p className="mb-3 text-xs leading-relaxed text-white/55">
              {t("「隐藏此资源」会将其从推荐池与探索流移除并同步治理状态；「作品去重分组名称」用于把同款多版本或多条目归为一组（例如填入相同的分组名），避免首页推荐重复展示；「重新标注」会重新触发 AI 提取标签与详情。")}
            </p>
            <div className="grid gap-3">
              <label className="flex items-center gap-2 text-sm text-white/75"><input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} /> {t("隐藏此资源（移出推荐流）")}</label>
              <label className="grid gap-1 text-sm text-white/70">{t("作品去重分组名称（可选）")}<TextField.Root value={canonical} onChange={(e) => setCanonical(e.target.value)} placeholder={t("同款作品填相同的名字即可去重，留空表示不分组")} /></label>
            </div>
          </Panel>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="soft" onClick={onClose}>{t("关闭")}</Button>
            <Button variant="soft" onClick={() => void enrich()} disabled={busy}>{busy ? <Spinner /> : t("重新 AI 标注")}</Button>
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
      <GuideCard
        title={t("Feed 观察台：只读监控与推荐排查（不会修改任何线上配置）")}
        summary={t("用来看推荐系统整体是否健康，以及查清楚「某条内容最近被推荐到了第几位、为什么被推荐」。")}
        bullets={[
          t("上方数据卡片：展示当前算法与策略版本、近 24 小时推荐次数、待处理案件数，以及近 7 天全站曝光与安装转化。"),
          t("接口响应速度：正常情况下 P95 延迟应在几百毫秒以内；如果发现响应明显变慢或隐藏/举报突增，可去「策略与实验台」检查近期改动并一键回滚。"),
          t("决策记录查询：输入资源 ID（如 astrobox:neomusic）或用户 ID，就能看到最近推荐流里它的排名、来源路数和推荐理由。"),
        ]}
      />
      {ov ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label={t("当前算法与策略")} value={ov.algorithmVersion} hint={`${ov.activePolicy.title}（第 ${ov.activePolicy.revision} 版）`} tone="text-cyan-200" />
            <StatCard label={t("24 小时推荐决策")} value={formatCount(ov.decisions24h)} hint={`${t("运行中实验")} ${ov.runningExperiments.length} ${t("个")}`} />
            <StatCard label={t("待处理治理案件")} value={formatCount(ov.governance.openCases)} hint={`${t("其中已逾期")} ${formatCount(ov.governance.overdueCases)}`} tone={ov.governance.overdueCases ? "text-red-300" : "text-emerald-300"} />
            <StatCard label={t("近 7 天曝光 / 安装")} value={`${formatCount(ov.funnel7d.impressions)} / ${formatCount(ov.funnel7d.installs)}`} hint={`${t("用户不感兴趣")} ${formatCount(ov.funnel7d.hides)} · ${t("举报")} ${formatCount(ov.funnel7d.reports)}`} />
          </div>
          <Panel title={t("接口响应速度与快照健康")}>
            <div className="grid gap-3 sm:grid-cols-3">
              {([
                ["feed", "分页推荐流 (/feed)"],
                ["ranking", "首页推荐排序 (/feed/ranking)"],
                ["following", "关注动态流 (/feed/following)"],
              ] as const).map(([ep, label]) => {
                const m = ov.metrics.latency[ep];
                return (
                  <div key={ep} className="rounded-xl bg-black/15 p-3 text-xs">
                    <div className="font-semibold text-white/85">{label}</div>
                    <div className="mt-1 text-white/65">中位耗时 {m.p50Ms}ms · P95 耗时 {m.p95Ms}ms · 峰值 {m.maxMs}ms</div>
                    <div className="mt-0.5 text-white/45">{t("启动以来请求量：")}{formatCount(m.requests)}</div>
                  </div>
                );
              })}
            </div>
            <div className="mt-3 text-xs text-white/55">
              {t("快照过期：")}{ov.metrics.snapshots.expired} · {t("筛选变化失效：")}{ov.metrics.snapshots.contextChanged} · {t("用户隐藏后刷新：")}{ov.metrics.snapshots.invalidated} · {t("已接收行为事件：")}{formatCount(ov.metrics.events.accepted)}
            </div>
          </Panel>
        </>
      ) : (
        <div className="grid min-h-[160px] place-items-center"><Spinner /></div>
      )}

      <Panel
        title={t("最近推荐决策记录")}
        action={
          <div className="flex flex-wrap gap-2">
            <TextField.Root value={contentKey} onChange={(e) => setContentKey(e.target.value)} placeholder={t("按内容标识查（如 astrobox:neomusic）")} />
            <TextField.Root value={userId} onChange={(e) => setUserId(e.target.value)} placeholder={t("按用户 ID 查")} />
            <Select.Root value={surface} onValueChange={setSurface}>
              <Select.Trigger />
              <Select.Content>
                <Select.Item value="all">{t("全部推荐场景")}</Select.Item>
                <Select.Item value="home">{SURFACE_LABELS.home}</Select.Item>
                <Select.Item value="following">{SURFACE_LABELS.following}</Select.Item>
                <Select.Item value="theme">{SURFACE_LABELS.theme}</Select.Item>
                <Select.Item value="related">{SURFACE_LABELS.related}</Select.Item>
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
                    <Badge color="blue">{labelOf(SURFACE_LABELS, d.surface)}</Badge>
                    <Badge color="gray">{d.algorithmVersion}</Badge>
                    <Badge color="indigo">{d.policyVersion}</Badge>
                    {d.experiment ? <Badge color="purple">{t("实验分桶")}：{d.experiment.id}（{d.experiment.variant}）</Badge> : null}
                    <Code variant="ghost" className="text-[11px] opacity-65">{d.decisionId}</Code>
                  </div>
                  <span className="text-white/45">{formatDateTime(d.createdAt)}</span>
                </div>
                <div className="mt-1.5 text-white/65">
                  {t("访问用户：")}{d.userId || t("未登录游客")} · {t("目标设备：")}{d.deviceIds.join("、") || t("未指定")} · {t("下发条数：")}{d.itemCount}
                </div>
                {d.matchedItem ? (
                  <div className="mt-1.5 rounded bg-white/5 px-2.5 py-1.5 text-emerald-200">
                    {d.matchedItem.key} → 第 {d.matchedItem.position} 位（{labelOf(LANE_LABELS, d.matchedItem.lane)}）· 推荐理由：{d.matchedItem.explanationCodes.map((c) => labelOf(REASON_CODE_LABELS, c)).join("、")}
                  </div>
                ) : null}
              </div>
            ))}
            {!(decisionsQuery.data?.items.length) ? (
              <div className="py-8 text-center text-sm text-white/45">{t("暂无匹配的推荐记录")}</div>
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
  const debouncedQ = useDebouncedValue(q, 350);
  const [caseStatus, setCaseStatus] = useState("active");
  const [editingRow, setEditingRow] = useState<AdminContentRow | null>(null);
  const [resolvingCase, setResolvingCase] = useState<PolicyCaseRow | null>(null);

  const contentQuery = useQuery({
    queryKey: ["admin-feed-content", kind, state, debouncedQ],
    queryFn: () => FeedAdminApi.content({ kind, state, q: debouncedQ.trim() || undefined, limit: 80 }),
  });
  const casesQuery = useQuery({
    queryKey: ["admin-feed-cases", caseStatus],
    queryFn: () => FeedAdminApi.cases({ status: caseStatus, limit: 80 }),
  });

  const syncMut = useMutation({
    mutationFn: () => FeedAdminApi.syncProjections(),
    onSuccess: async (res) => {
      toast.success(t("已同步 {1} 条 AstroBox 内容投影", [String(res.synced)]));
      await queryClient.invalidateQueries({ queryKey: ["admin-feed-content"] });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const assignMut = useMutation({
    mutationFn: (caseId: string) => FeedAdminApi.assignCase(caseId),
    onSuccess: async () => {
      toast.success(t("已认领该案件"));
      await queryClient.invalidateQueries({ queryKey: ["admin-feed-cases"] });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  return (
    <div className="grid gap-4">
      <GuideCard
        title={t("内容治理台：控制「能不能看」和「能不能上推荐」（保存后 15 秒内全站生效）")}
        summary={t("把内容是否保留与是否进入首页推荐分开控制，遇到轻微质量问题可以只「限量」或「移出推荐池」，不必直接下架。")}
        bullets={[
          t("同步内容投影（仅 admin）：把最新的 AstroBox 官方资源、插件、专题文章、活动和社区笔记同步到下方治理列表；不会覆盖已经手工设置过的限流或下架状态。"),
          t("点「分级处置」时，弹窗内已内置 4 套常用处置按钮（恢复正常、质量问题限量、仅移出推荐池、彻底下架），点一下即可自动配齐状态、推荐资格和风险等级。"),
          t("治理案件队列：多人举报同一条内容的同一类问题会自动合并为一条案件；点「处理案件」可直接选择中文结论并自动联动修改内容状态。"),
        ]}
      />
      <Panel
        title={`${t("统一内容池与推荐资格")}${contentQuery.data ? `（共 ${formatCount(contentQuery.data.total)} 条，当前显示前 ${contentQuery.data.items.length} 条）` : ""}`}
        action={
          <div className="flex flex-wrap gap-2">
            <TextField.Root value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("搜索标题或内容 ID")} />
            <Select.Root value={kind} onValueChange={setKind}>
              <Select.Trigger />
              <Select.Content>
                <Select.Item value="all">{t("全部类型")}</Select.Item>
                <Select.Item value="resource">{CONTENT_KIND_LABELS.resource}</Select.Item>
                <Select.Item value="plugin">{CONTENT_KIND_LABELS.plugin}</Select.Item>
                <Select.Item value="article">{CONTENT_KIND_LABELS.article}</Select.Item>
                <Select.Item value="event">{CONTENT_KIND_LABELS.event}</Select.Item>
                <Select.Item value="note">{CONTENT_KIND_LABELS.note}</Select.Item>
              </Select.Content>
            </Select.Root>
            <Select.Root value={state} onValueChange={setState}>
              <Select.Trigger />
              <Select.Content>
                <Select.Item value="all">{t("全部可见状态")}</Select.Item>
                <Select.Item value="active">{CONTENT_STATE_LABELS.active}</Select.Item>
                <Select.Item value="limited">{CONTENT_STATE_LABELS.limited}</Select.Item>
                <Select.Item value="unlisted">{CONTENT_STATE_LABELS.unlisted}</Select.Item>
                <Select.Item value="pending_review">{CONTENT_STATE_LABELS.pending_review}</Select.Item>
                <Select.Item value="removed">{CONTENT_STATE_LABELS.removed}</Select.Item>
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
                  <th className="px-2 py-2">{t("可见状态")}</th>
                  <th className="px-2 py-2">{t("推荐资格")}</th>
                  <th className="px-2 py-2">{t("风险等级")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {(contentQuery.data?.items ?? []).map((row) => {
                  const effState = row.eligibility?.state ?? row.state;
                  const effRec = row.eligibility?.recommendation ?? row.policy.recommendation;
                  const effRisk = row.eligibility?.riskLevel ?? row.riskLevel;
                  return (
                    <tr key={row.id} className="border-t border-white/10">
                      <td className="max-w-[260px] px-2 py-2.5">
                        <div className="truncate text-white">{row.title}</div>
                        <Code variant="ghost" className="text-xs opacity-60">{row.id}</Code>
                      </td>
                      <td className="px-2 py-2.5"><Badge color="gray">{labelOf(CONTENT_KIND_LABELS, row.kind)}</Badge></td>
                      <td className="px-2 py-2.5"><Badge color="blue">{labelOf(CONTENT_STATE_LABELS, effState)}</Badge></td>
                      <td className="px-2 py-2.5">
                        <Badge color={effRec === "eligible" ? "green" : effRec === "limited" ? "amber" : "red"}>
                          {labelOf(RECOMMENDATION_LABELS, effRec)}
                        </Badge>
                      </td>
                      <td className="px-2 py-2.5"><Badge color={effRisk === "R0" ? "gray" : "red"}>{labelOf(RISK_LEVEL_LABELS, effRisk)}</Badge></td>
                      <td className="px-2 py-2.5 text-right">
                        <Button size="1" variant="soft" onClick={() => setEditingRow(row)}>{t("分级处置")}</Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!(contentQuery.data?.items.length) ? (
              <div className="py-8 text-center text-sm text-white/45">{t("暂无匹配内容，可点击右上角「同步内容投影」刷新列表")}</div>
            ) : null}
          </div>
        )}
      </Panel>

      <Panel
        title={t("统一治理案件队列（用户举报 / 自动检查 / 创作者申诉）")}
        action={
          <Select.Root value={caseStatus} onValueChange={setCaseStatus}>
            <Select.Trigger />
            <Select.Content>
              <Select.Item value="active">{t("待处理与申诉中")}</Select.Item>
              <Select.Item value="appealed">{t("仅看创作者申诉")}</Select.Item>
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
                    <Badge color={c.severity === "critical" || c.severity === "high" ? "red" : "amber"}>
                      {t("严重度：")}{labelOf(CASE_SEVERITY_LABELS, c.severity)}
                    </Badge>
                    <Badge color="blue">{labelOf(CASE_STATUS_LABELS, c.status)}</Badge>
                    <span className="font-medium text-white">{c.target.contentKey}</span>
                    {c.overdue ? <Badge color="red">{t("已超期")}</Badge> : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <Button size="1" variant="soft" onClick={() => assignMut.mutate(c.caseId)}>{t("我来认领")}</Button>
                    <Button size="1" onClick={() => setResolvingCase(c)}>{t("处理案件")}</Button>
                  </div>
                </div>
                <div className="mt-1.5 text-white/60">
                  {t("来源：")}{labelOf(CASE_SOURCE_LABELS, c.source)} · {t("问题分类：")}{c.category} · {t("合并反馈：")}{c.reportCount} {t("条")} · {t("截止处理时间：")}{formatDateTime(c.dueAt)}
                </div>
                {c.appeal ? (
                  <div className="mt-1.5 rounded bg-cyan-500/10 px-2.5 py-1.5 text-cyan-200">
                    {t("创作者申诉")}（内容版本 v{c.appeal.contentVersion}）：{c.appeal.reason}
                  </div>
                ) : null}
              </div>
            ))}
            {!(casesQuery.data?.items.length) ? (
              <div className="py-8 text-center text-sm text-white/45">{t("当前没有需要处理的治理案件")}</div>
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

  const [policyTitle, setPolicyTitle] = useState(MIX_POLICY_PRESETS[0]!.title);
  const [slots, setSlots] = useState<MixPolicyConfig["slots"]>([...MIX_POLICY_PRESETS[0]!.slots]);
  const [maxPerAuthor, setMaxPerAuthor] = useState(String(MIX_POLICY_PRESETS[0]!.maxPerAuthor));
  const [expName, setExpName] = useState("");
  const [expSurface, setExpSurface] = useState<"home" | "theme">("home");
  const [expTraffic, setExpTraffic] = useState("10");
  const [expTemplate, setExpTemplate] = useState("community");
  const [previewResult, setPreviewResult] = useState<Awaited<ReturnType<typeof FeedAdminApi.previewPolicy>> | null>(null);

  const buildMixPolicy = (): MixPolicyConfig => ({
    surface: "home",
    slots: slots.length ? slots : ["main", "fresh", "main", "explore"],
    maxPerAuthor: Math.max(1, Number(maxPerAuthor) || 6),
    maxPerCanonicalGroup: 1,
    maxSameTagRun: 3,
    maxSameResourceTypeRun: 3,
    cooldownHours: 24,
  });

  const addSlot = (slot: MixPolicyConfig["slots"][number]) => {
    if (slots.length >= 12) {
      toast.error(t("最多只能编排 12 个循环槽位"));
      return;
    }
    setSlots((prev) => [...prev, slot]);
  };

  const removeSlot = (index: number) => {
    if (slots.length <= 1) {
      toast.error(t("至少保留 1 个槽位"));
      return;
    }
    setSlots((prev) => prev.filter((_, i) => i !== index));
  };

  const previewMut = useMutation({
    mutationFn: () => FeedAdminApi.previewPolicy({ policyId: "default-home", mixPolicy: buildMixPolicy() }),
    onSuccess: (res) => {
      setPreviewResult(res);
      toast.success(t("模拟预估完成，未对线上产生任何影响"));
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
      toast.success(t("新策略已发布，约 15 秒内全站生效"));
      await queryClient.invalidateQueries({ queryKey: ["admin-feed-policies"] });
      await queryClient.invalidateQueries({ queryKey: ["admin-feed-overview"] });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const rollbackMut = useMutation({
    mutationFn: ({ policyId, targetRevision }: { policyId: string; targetRevision: number }) =>
      FeedAdminApi.rollbackPolicy(policyId, { targetRevision, reason: "运营在控制台手动回滚策略" }),
    onSuccess: async () => {
      toast.success(t("已一键回滚至历史版本"));
      await queryClient.invalidateQueries({ queryKey: ["admin-feed-policies"] });
      await queryClient.invalidateQueries({ queryKey: ["admin-feed-overview"] });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const createExpMut = useMutation({
    mutationFn: () =>
      FeedAdminApi.createExperiment({
        name: expName.trim(),
        description:
          expTemplate === "community"
            ? "实验组在首页引入社区高质槽位"
            : expTemplate === "fresh"
              ? "实验组提升近期新品槽位比例"
              : "实验组收紧单作者头部频控上限",
        surface: expSurface,
        trafficPercent: Math.min(100, Math.max(1, Number(expTraffic) || 10)),
        variants: [
          { id: "对照组", weight: 50 },
          { id: "实验组", weight: 50 },
        ],
        activate: true,
      }),
    onSuccess: async () => {
      setExpName("");
      toast.success(t("灰度实验已启动"));
      await queryClient.invalidateQueries({ queryKey: ["admin-feed-experiments"] });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const stopExpMut = useMutation({
    mutationFn: (experimentId: string) => FeedAdminApi.stopExperiment(experimentId, "运营手动紧急止损"),
    onSuccess: async () => {
      toast.success(t("实验已紧急止损，用户将在 15 秒内恢复默认策略"));
      await queryClient.invalidateQueries({ queryKey: ["admin-feed-experiments"] });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  return (
    <div className="grid gap-4">
      <GuideCard
        title={t("策略与实验台：用点选方式编排首页内容节奏（支持先模拟再发布、随时一键回滚）")}
        summary={t("不需要手敲任何英文代码。点选预设或增删槽位即可调整首页「主路 / 新品 / 社区高质 / 探索 / 编辑精选」的穿插比例。")}
        bullets={[
          t("先点「模拟效果预览」：只做离线对比，会告诉你前 20 位内容变化比例以及有没有潜在冲突，不会影响任何线上用户。"),
          t("再点「发布并生效」（仅 admin）：发布后约 15 秒全站生效；如果数据不理想，随时在下方「历史版本」点「回滚至此版本」立即恢复。"),
          t("灰度实验：可以只放 10% 用户做 A/B 测试，发现异常点「紧急止损」立即停止分流。"),
        ]}
      />
      <Panel title={t("首页推荐混排策略配置")}>
        <div className="mb-3">
          <div className="mb-1.5 text-xs text-white/60">{t("快速套用预设方案：")}</div>
          <div className="flex flex-wrap gap-2">
            {MIX_POLICY_PRESETS.map((preset) => (
              <Button
                key={preset.id}
                size="1"
                variant="soft"
                onClick={() => {
                  setPolicyTitle(preset.title);
                  setSlots([...preset.slots]);
                  setMaxPerAuthor(String(preset.maxPerAuthor));
                }}
              >
                {preset.label}
              </Button>
            ))}
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-xs text-white/70">
            {t("本次策略说明（方便以后回滚时辨认）")}
            <TextField.Root value={policyTitle} onChange={(e) => setPolicyTitle(e.target.value)} placeholder={t("例如：春节活动期间加大新品曝光")} />
          </label>
          <label className="grid gap-1 text-xs text-white/70">
            {t("单作者刷屏上限（同一作者在推荐头部最多占几条）")}
            <TextField.Root type="number" min={1} max={50} value={maxPerAuthor} onChange={(e) => setMaxPerAuthor(e.target.value)} />
          </label>
        </div>

        <div className="mt-4 rounded-xl border border-white/10 bg-black/20 p-3">
          <div className="text-xs font-medium text-white/80">
            {t("当前循环槽位序列（每 {1} 张卡片按此顺序循环，点胶囊可移除）", [String(slots.length)])}
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {slots.map((slot, idx) => (
              <button
                key={`${slot}-${idx}`}
                type="button"
                onClick={() => removeSlot(idx)}
                title={t("点击移除此槽位")}
                className="flex items-center gap-1.5 rounded-full border border-cyan-400/30 bg-cyan-500/15 px-3 py-1 text-xs text-cyan-100 transition hover:bg-red-500/20 hover:border-red-400/40"
              >
                <span className="opacity-60">#{idx + 1}</span>
                <span>{labelOf(LANE_LABELS, slot)}</span>
                <span className="opacity-60">×</span>
              </button>
            ))}
          </div>
          <div className="mt-3 text-xs text-white/55">{t("点击下方按钮追加一个槽位：")}</div>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {MIX_SLOT_OPTIONS.map((opt) => (
              <Button key={opt.value} size="1" variant="soft" onClick={() => addSlot(opt.value)} title={opt.hint}>
                + {opt.label}
              </Button>
            ))}
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <Button variant="soft" disabled={previewMut.isPending} onClick={() => previewMut.mutate()}>
            {previewMut.isPending ? <Spinner /> : t("模拟效果预览（不影响线上）")}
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
              {t("模拟结果：参与排序的官方资源共")} {previewResult.coverage.catalogCount} {t("条 · 首页前 20 位变动")} {previewResult.coverage.changedSlots} {t("个位置（变动率")} {Math.round(previewResult.coverage.top20TurnoverRate * 100)}%）
            </div>
            {previewResult.conflicts.length > 0 ? (
              <div className="mt-2 grid gap-1">
                {previewResult.conflicts.map((c) => (
                  <div key={c.code} className={c.severity === "error" ? "text-red-300" : "text-amber-200"}>
                    [{c.severity === "error" ? t("阻断冲突") : t("风险提示")}] {c.message}
                  </div>
                ))}
              </div>
            ) : (
              <div className="mt-1 text-emerald-300">{t("冲突检测通过，可安全发布。")}</div>
            )}
          </div>
        ) : null}
      </Panel>

      <Panel title={t("策略历史版本与一键回滚")}>
        <div className="grid gap-2">
          {(policiesQuery.data?.items ?? []).map((p) => (
            <div key={`${p.policyId}:${p.revision}`} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-black/15 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Badge color={p.status === "active" ? "green" : "gray"}>{labelOf(POLICY_STATUS_LABELS, p.status)}</Badge>
                <span className="font-medium text-white">第 {p.revision} 版 · {p.title}</span>
                <span className="text-white/55">{p.mixPolicy.slots.map((s) => labelOf(LANE_LABELS, s)).join(" → ")}</span>
              </div>
              {canManage && p.status !== "active" ? (
                <Button size="1" variant="soft" color="amber" disabled={rollbackMut.isPending} onClick={() => rollbackMut.mutate({ policyId: p.policyId, targetRevision: p.revision })}>
                  {t("回滚至此版本")}
                </Button>
              ) : null}
            </div>
          ))}
          {!(policiesQuery.data?.items.length) ? (
            <div className="py-6 text-center text-xs text-white/45">{t("当前使用系统默认均衡策略，发布首个策略后将在此展示历史版本并支持一键回滚。")}</div>
          ) : null}
        </div>
      </Panel>

      <Panel title={t("灰度实验与紧急止损")}>
        {canManage ? (
          <div className="mb-3 grid gap-2 sm:grid-cols-4 sm:items-end">
            <label className="grid gap-1 text-xs text-white/70">
              {t("实验名称")}
              <TextField.Root value={expName} onChange={(e) => setExpName(e.target.value)} placeholder={t("例如：首页新增社区高质位测试")} />
            </label>
            <label className="grid gap-1 text-xs text-white/70">
              {t("生效场景")}
              <Select.Root value={expSurface} onValueChange={(v) => setExpSurface(v as "home" | "theme")}>
                <Select.Trigger />
                <Select.Content>
                  <Select.Item value="home">{SURFACE_LABELS.home}</Select.Item>
                  <Select.Item value="theme">{SURFACE_LABELS.theme}</Select.Item>
                </Select.Content>
              </Select.Root>
            </label>
            <label className="grid gap-1 text-xs text-white/70">
              {t("实验方案")}
              <Select.Root value={expTemplate} onValueChange={setExpTemplate}>
                <Select.Trigger />
                <Select.Content>
                  <Select.Item value="community">{t("引入社区高质槽位")}</Select.Item>
                  <Select.Item value="fresh">{t("提高新品曝光比例")}</Select.Item>
                  <Select.Item value="diversity">{t("收紧同作者刷屏上限")}</Select.Item>
                </Select.Content>
              </Select.Root>
            </label>
            <div className="flex items-end gap-2">
              <label className="grid flex-1 gap-1 text-xs text-white/70">
                {t("参与流量 (%)")}
                <TextField.Root type="number" min={1} max={100} value={expTraffic} onChange={(e) => setExpTraffic(e.target.value)} />
              </label>
              <Button disabled={!expName.trim() || createExpMut.isPending} onClick={() => createExpMut.mutate()}>
                {createExpMut.isPending ? <Spinner /> : t("启动实验")}
              </Button>
            </div>
          </div>
        ) : null}
        <div className="grid gap-2">
          {(expQuery.data?.items ?? []).map((exp) => (
            <div key={exp.experimentId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-black/15 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Badge color={exp.status === "running" ? "green" : exp.status === "stopped" ? "red" : "gray"}>
                  {labelOf(POLICY_STATUS_LABELS, exp.status)}
                </Badge>
                <span className="font-medium text-white">{exp.name}</span>
                <span className="text-white/55">{labelOf(SURFACE_LABELS, exp.surface)} · {exp.trafficPercent}% 流量</span>
              </div>
              {canManage && exp.status === "running" ? (
                <Button size="1" color="red" variant="soft" disabled={stopExpMut.isPending} onClick={() => stopExpMut.mutate(exp.experimentId)}>
                  {t("紧急止损")}
                </Button>
              ) : null}
            </div>
          ))}
          {!(expQuery.data?.items.length) ? (
            <div className="py-6 text-center text-xs text-white/45">{t("当前没有运行中的灰度实验")}</div>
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
    <div className="grid gap-4">
      <GuideCard
        title={t("运营追溯台：全链路操作审计（只读不可篡改）")}
        summary={t("自动记录所有治理状态修改、举报结案、创作者申诉、策略发布/回滚及实验启停，方便随时复盘。")}
        bullets={[
          t("输入内容标识（如 astrobox:neomusic）或案件编号即可按对象筛选它的完整操作历史。"),
        ]}
      />
      <Panel
        title={t("操作审计时间线")}
        action={<TextField.Root value={targetId} onChange={(e) => setTargetId(e.target.value)} placeholder={t("按内容标识或案件号筛选")} />}
      >
        {auditQuery.isPending ? (
          <Spinner />
        ) : (
          <div className="grid gap-2">
            {(auditQuery.data?.items ?? []).map((entry, idx) => (
              <div key={`${entry.requestId}-${idx}`} className="rounded-xl border border-white/10 bg-black/15 px-3 py-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge color="indigo">{labelOf(AUDIT_ACTION_LABELS, entry.action)}</Badge>
                    <Code variant="ghost">{entry.target.id}</Code>
                    <span className="text-white/65">{t("操作人：")}{entry.actorId}</span>
                  </div>
                  <span className="text-white/45">{formatDateTime(entry.createdAt)}</span>
                </div>
                {entry.reason ? <div className="mt-1 text-white/65">{t("说明：")}{entry.reason}</div> : null}
              </div>
            ))}
            {!(auditQuery.data?.items.length) ? (
              <div className="py-8 text-center text-sm text-white/45">{t("暂无操作审计记录")}</div>
            ) : null}
          </div>
        )}
      </Panel>
    </div>
  );
}

function CatalogAndWeightTab() {
  const { t } = useCcI18n();
  const [status, setStatus] = useState<FeedStatus | null>(null);
  const [jobs, setJobs] = useState<FeedJob[]>([]);
  const [selected, setSelected] = useState<FeedItem | null>(null);
  const [itemStatus, setItemStatus] = useState("");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 350);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [action, setAction] = useState("");

  const loadMeta = useCallback(async () => {
    setLoading(true);
    try {
      const [nextStatus, nextJobs] = await Promise.all([
        FeedAdminApi.status(),
        FeedAdminApi.jobs(),
      ]);
      setStatus(nextStatus);
      setJobs(nextJobs.items);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadMeta(); }, [loadMeta]);

  useEffect(() => {
    setPage(1);
  }, [itemStatus, debouncedSearch]);

  const itemsQuery = useQuery({
    queryKey: ["admin-feed-catalog-items", itemStatus, debouncedSearch.trim(), page],
    queryFn: () =>
      FeedAdminApi.items({
        source: "astrobox",
        status: itemStatus || undefined,
        q: debouncedSearch.trim() || undefined,
        page,
        limit: 50,
      }),
  });

  const aiUsed = status?.states.find((state) => state._id.startsWith("ai-budget:"))?.data?.used as number | undefined;
  const aiPending = stateCount(status, "enrich", "pending") + stateCount(status, "reviews", "pending");

  const run = async (task: "official" | "devices" | "enrichment" | "stats" | "profiles") => {
    setAction(task);
    try { await FeedAdminApi.run(task); toast.success(t("任务已加入后台队列")); await loadMeta(); }
    catch (err) { toast.error(errorMessage(err)); }
    finally { setAction(""); }
  };

  const retry = async (job: FeedJob) => {
    setAction(job._id);
    try { await FeedAdminApi.retryJob(job._id); toast.success(t("任务已重新排队")); await loadMeta(); }
    catch (err) { toast.error(errorMessage(err)); }
    finally { setAction(""); }
  };

  if (loading && !status) return <div className="grid min-h-[200px] place-items-center"><Spinner /></div>;

  const catalogItems = itemsQuery.data?.items ?? [];
  const catalogTotal = itemsQuery.data?.total ?? catalogItems.length;
  const hasMoreItems = Boolean(itemsQuery.data?.more);

  return (
    <div className="grid gap-4">
      <GuideCard
        title={t("目录、后台任务与编辑权重（仅 admin 可用）")}
        summary={t("管理 AstroBox 官方资源底层索引、AI 标签标注、用户画像重建，以及对单项内容的编辑加权/降权。")}
        bullets={[
          t("后台操作：「同步官方目录」拉取最新上架资源；「扫描 AI 标注」给未标注资源补齐兴趣标签；「刷新统计」更新热度分；「重建画像」刷新活跃用户偏好。均为后台异步执行，不影响线上访问。"),
          t("推荐权重：可对单条资源/插件/专题文章/活动加权（+1% ~ +30%）或降权（-30% ~ -1%），填 0 清除；若该内容在「内容治理台」被移出推荐池，加权不会生效。"),
          t("资源目录：支持全库实时搜索（输入资源名、ID、作者或标签即可在全部官方资源中检索并翻页），点「详情」可隐藏或重新 AI 标注。"),
        ]}
      />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label={t("官方目录资源")} value={formatCount(status ? sourceCount(status, "astrobox") : 0)} hint={t("仅 AstroBox 官方源")} />
        <StatCard label={t("AI 已标注")} value={formatCount(stateCount(status, "enrich", "done"))} hint={t("今日评论摘要 {1} / {2}", [formatCount(aiUsed), formatCount(status?.aiDailyLimit)])} tone="text-cyan-200" />
        <StatCard label={t("AI 待处理")} value={formatCount(aiPending)} hint={t("失败 {1}", [formatCount(stateCount(status, "enrich", "failed") + stateCount(status, "reviews", "failed"))])} tone={aiPending ? "text-amber-200" : "text-emerald-200"} />
        <StatCard label={t("待重建画像")} value={formatCount(status?.pendingProfiles)} hint={t("事件失败 {1}", [formatCount(status?.tracking.failedSinceStart)])} />
      </div>
      <Panel title={t("后台任务")} action={<Button size="1" variant="soft" onClick={() => { void loadMeta(); void itemsQuery.refetch(); }}>{t("刷新")}</Button>}>
        <div className="flex flex-wrap gap-2">
          {([["official", t("同步官方目录")], ["enrichment", t("扫描 AI 标注")], ["stats", t("刷新统计")], ["profiles", t("重建画像")]] as const).map(([task, label]) => (
            <Button key={task} size="2" variant="soft" onClick={() => void run(task)} disabled={!!action}>
              {action === task ? <Spinner /> : label}
            </Button>
          ))}
        </div>
        <div className="mt-3 text-xs text-white/45">
          {t("内容源：AstroBox 官方")} · {t("后台服务：")}{status?.workerEnabled ? t("运行中") : t("已关闭")} {t("· 排序算法：")}{status?.algorithmVersion}
        </div>
      </Panel>
      <WeightPanel />
      <Panel
        title={`${t("官方资源目录")}（${t("共匹配")} ${formatCount(catalogTotal)} ${t("条")} · ${t("第")} ${page} ${t("页")}）`}
        action={
          <div className="flex flex-wrap gap-2">
            <TextField.Root
              placeholder={t("全库搜索名称 / ID / 作者 / 标签")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Select.Root value={itemStatus || "all"} onValueChange={(v) => setItemStatus(v === "all" ? "" : v)}>
              <Select.Trigger />
              <Select.Content>
                <Select.Item value="all">{t("全部状态")}</Select.Item>
                <Select.Item value="active">{CONTENT_STATE_LABELS.active}</Select.Item>
                <Select.Item value="stale">{CONTENT_STATE_LABELS.stale}</Select.Item>
                <Select.Item value="unavailable">{CONTENT_STATE_LABELS.unavailable}</Select.Item>
              </Select.Content>
            </Select.Root>
          </div>
        }
      >
        {itemsQuery.isPending ? (
          <div className="grid min-h-[180px] place-items-center"><Spinner /></div>
        ) : itemsQuery.isError ? (
          <div className="py-6 text-center text-sm text-red-300">{errorMessage(itemsQuery.error)}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="text-xs text-white/45">
                <tr><th className="px-2 py-2">{t("资源")}</th><th className="px-2 py-2">{t("类型")}</th><th className="px-2 py-2">{t("AI 标签")}</th><th className="px-2 py-2">{t("状态")}</th><th /></tr>
              </thead>
              <tbody>
                {catalogItems.map((item) => (
                  <tr key={item.key} className="border-t border-white/5">
                    <td className="max-w-[280px] px-2 py-3"><div className="truncate text-white">{item.title || item.key}</div><Code variant="ghost" className="max-w-full truncate opacity-60">{item.key}</Code></td>
                    <td className="px-2 py-3"><Badge color="blue">{labelOf(RESOURCE_TYPE_LABELS, item.resourceType)}</Badge></td>
                    <td className="max-w-[260px] px-2 py-3"><FeatureList features={item.aiFeatures} /></td>
                    <td className="px-2 py-3 text-xs text-white/70">{item.hidden ? CONTENT_STATE_LABELS.hidden : labelOf(CONTENT_STATE_LABELS, item.status)}</td>
                    <td className="px-2 py-3 text-right">
                      <Button size="1" variant="soft" onClick={async () => { try { setSelected(await FeedAdminApi.item(item.key)); } catch (err) { toast.error(errorMessage(err)); } }}>{t("详情")}</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!catalogItems.length && <div className="py-10 text-center text-sm text-white/45">{t("没有匹配资源，请更换关键词或清除状态筛选")}</div>}
            <div className="mt-3 flex items-center justify-between text-xs text-white/55">
              <span>{itemsQuery.isFetching ? t("正在全库检索…") : `${t("本页展示")} ${catalogItems.length} ${t("条")}`}</span>
              <div className="flex items-center gap-2">
                <Button size="1" variant="soft" disabled={page <= 1 || itemsQuery.isFetching} onClick={() => setPage((p) => Math.max(1, p - 1))}>{t("上一页")}</Button>
                <span>{t("第")} {page} {t("页")}</span>
                <Button size="1" variant="soft" disabled={!hasMoreItems || itemsQuery.isFetching} onClick={() => setPage((p) => p + 1)}>{t("下一页")}</Button>
              </div>
            </div>
          </div>
        )}
      </Panel>
      <Panel title={t("异常 / 待处理后台任务")}>
        <div className="grid gap-2">
          {jobs.filter((job) => job.state === "failed" || job.kind === "enrich").slice(0, 20).map((job) => (
            <div key={job._id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-black/15 px-3 py-2 text-xs">
              <span className="text-white/75">{labelOf(JOB_KIND_LABELS, job.kind)} · {job.state === "failed" ? t("失败") : t("等待处理")} · {job.lastError || t("排队中")}</span>
              {job.state === "failed" && <Button size="1" variant="soft" onClick={() => void retry(job)} disabled={!!action}>{action === job._id ? <Spinner /> : t("重试")}</Button>}
            </div>
          ))}
          {!jobs.some((job) => job.state === "failed" || job.kind === "enrich") && (
            <div className="py-4 text-center text-xs text-white/45">{t("暂无异常或待处理任务")}</div>
          )}
        </div>
      </Panel>
      {selected && <ItemDetail item={selected} onClose={() => setSelected(null)} onRefresh={async () => { await loadMeta(); await itemsQuery.refetch(); setSelected(await FeedAdminApi.item(selected.key)); }} />}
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
    <Panel title={t("单项推荐权重调整")} action={<Button variant="soft" size="1" onClick={() => void rows.refetch()}>{t("刷新")}</Button>}>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Select.Root value={source} onValueChange={(v) => { setSource(v); setPage(1); }}>
          <Select.Trigger />
          <Select.Content><Select.Item value="resource">{t("资源")}</Select.Item><Select.Item value="plugin">{t("插件")}</Select.Item><Select.Item value="article">{t("专题文章")}</Select.Item><Select.Item value="event">{t("活动")}</Select.Item></Select.Content>
        </Select.Root>
        <form onSubmit={(e) => { e.preventDefault(); setQuery(String(new FormData(e.currentTarget).get("q") ?? "").trim()); setPage(1); }}>
          <TextField.Root name="q" maxLength={128} placeholder={t("输入标题或 ID 后回车搜索")} />
        </form>
        <label className="flex gap-2 text-sm"><input type="checkbox" checked={active} onChange={(e) => { setActive(e.target.checked); setPage(1); }} />{t("只看已调权内容")}</label>
      </div>
      <p className="mb-3 text-xs text-white/55">
        {t("说明：创作者推流与编辑调整相加后封顶 ±30%。编辑权重可填正数加权、负数降权、填 0 清除；若内容已被「移出推荐池」，加权不会生效。")}
      </p>
      {rows.isPending ? <Spinner /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[580px] text-left text-sm">
            <thead><tr><th>{t("内容")}</th><th>{t("创作者推流")}</th><th>{t("编辑调整")}</th><th>{t("合计")}</th><th>{t("设置编辑权重 (%)")}</th></tr></thead>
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
      description={t("专注 AstroBox 内容分发：按角色开放观察监控、内容分级治理、混排策略与实验、操作审计追溯以及目录权重维护。")}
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
