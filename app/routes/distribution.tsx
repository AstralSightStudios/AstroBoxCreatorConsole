import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Button, Code, Select, Spinner, Tabs, TextArea, TextField } from "@radix-ui/themes";
import { useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import {
  CreatorFeedApi,
  type ContentKind,
  type CreatorContentDetail,
  type CreatorContentRow,
  type PolicyCaseRow,
} from "~/api/astrobox/feed";
import { Panel, formatDateTime } from "~/components/admin/AdminPage";
import { Dialog } from "~/components/ScaleAwareThemes";
import { useCcI18n } from "~/i18n/core";
import { useAccountState } from "~/logic/account/store";
import {
  CASE_SEVERITY_LABELS,
  CASE_STATUS_LABELS,
  CONTENT_KIND_LABELS,
  CONTENT_STATE_LABELS,
  HINT_SEVERITY_LABELS,
  LANE_LABELS,
  RECOMMENDATION_LABELS,
  RISK_LEVEL_LABELS,
  SURFACE_LABELS,
  labelOf,
} from "~/logic/feed-labels";

function fmtNum(value: number | undefined) {
  return new Intl.NumberFormat("zh-CN").format(value ?? 0);
}

function fmtPct(value: number | undefined) {
  return `${Math.round((value ?? 0) * 1000) / 10}%`;
}

function recColor(rec: string): "green" | "amber" | "red" {
  if (rec === "eligible") return "green";
  if (rec === "limited") return "amber";
  return "red";
}

function StatBox({ label, value, hint, tone = "text-white" }: { label: string; value: string; hint?: string; tone?: string }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-black/15 p-4">
      <div className="text-xs text-white/50">{label}</div>
      <div className={`mt-1 text-2xl font-semibold ${tone}`}>{value}</div>
      {hint ? <div className="mt-1 text-xs text-white/45">{hint}</div> : null}
    </div>
  );
}

function ContentDetailDialog({
  row,
  onClose,
}: {
  row: CreatorContentRow;
  onClose: () => void;
}) {
  const { t } = useCcI18n();
  const detailQuery = useQuery<CreatorContentDetail>({
    queryKey: ["creator-feed-detail", row.kind, row.id],
    queryFn: () => CreatorFeedApi.contentDetail(row.kind, row.id),
  });
  const detail = detailQuery.data;

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Content maxWidth="780px">
        <Dialog.Title className="break-all">{row.title}</Dialog.Title>
        <Dialog.Description className="text-white/55">
          {row.contentKey} · v{row.versionLabel || row.version}
        </Dialog.Description>
        {detailQuery.isPending ? (
          <div className="grid min-h-[240px] place-items-center">
            <Spinner />
          </div>
        ) : detailQuery.isError ? (
          <div className="py-6 text-sm text-red-300">{String(detailQuery.error)}</div>
        ) : detail ? (
          <div className="mt-4 grid max-h-[70vh] gap-4 overflow-y-auto pr-1">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <StatBox label={t("可见状态")} value={labelOf(CONTENT_STATE_LABELS, detail.eligibility.state)} />
              <StatBox
                label={t("推荐资格")}
                value={labelOf(RECOMMENDATION_LABELS, detail.eligibility.recommendation)}
                tone={
                  detail.eligibility.recommendation === "eligible"
                    ? "text-emerald-300"
                    : detail.eligibility.recommendation === "limited"
                      ? "text-amber-300"
                      : "text-red-300"
                }
              />
              <StatBox label={t("风险等级")} value={labelOf(RISK_LEVEL_LABELS, detail.eligibility.riskLevel)} />
              <StatBox label={t("30天安装")} value={fmtNum(detail.funnel30d.installs)} hint={`${t("曝光")} ${fmtNum(detail.funnel30d.impressions)}`} />
            </div>

            <Panel title={t("各场景可见性与原因")}>
              <div className="flex flex-wrap gap-2">
                {Object.entries(detail.eligibility.surfaces ?? {}).map(([surface, ok]) => (
                  <Badge key={surface} color={ok ? "green" : "gray"}>
                    {labelOf(SURFACE_LABELS, surface)}：{ok ? t("可见") : t("不可见")}
                  </Badge>
                ))}
              </div>
              {detail.eligibility.reasonText ? (
                <p className="mt-2 text-xs text-white/65">{t("说明：")}{detail.eligibility.reasonText}</p>
              ) : null}
              {detail.eligibility.expiresAt ? (
                <p className="mt-1 text-xs text-white/50">{t("预计解除时间：")}{formatDateTime(detail.eligibility.expiresAt)}</p>
              ) : null}
            </Panel>

            <Panel title={t("近 30 天分发漏斗与来源占比")}>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <StatBox label={t("曝光")} value={fmtNum(detail.funnel30d.impressions)} />
                <StatBox label={t("详情打开")} value={fmtNum(detail.funnel30d.opens)} hint={`${t("打开率")} ${fmtPct(detail.funnel30d.openRate)}`} />
                <StatBox label={t("下载完成")} value={fmtNum(detail.funnel30d.downloads)} hint={`${t("下载率")} ${fmtPct(detail.funnel30d.downloadRate)}`} />
                <StatBox label={t("安装成功")} value={fmtNum(detail.funnel30d.installs)} hint={`${t("安装率")} ${fmtPct(detail.funnel30d.installRate)}`} />
              </div>
              {detail.laneMix.length > 0 ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  {detail.laneMix.map((lane) => (
                    <Badge key={lane.lane} color="indigo">
                      {labelOf(LANE_LABELS, lane.lane)} · {fmtPct(lane.ratio)} ({fmtNum(lane.count)})
                    </Badge>
                  ))}
                </div>
              ) : null}
            </Panel>

            <Panel title={t("改进建议")}>
              {detail.hints.length === 0 ? (
                <p className="text-sm text-emerald-300/80">{t("当前内容质量与分发健康度良好，暂无改进项。")}</p>
              ) : (
                <div className="grid gap-2">
                  {detail.hints.map((hint) => (
                    <div key={hint.code} className="rounded-xl border border-white/10 bg-black/20 p-3 text-xs">
                      <div className="flex items-center gap-2 font-medium text-white">
                        <Badge color={hint.severity === "high" ? "red" : hint.severity === "warn" ? "amber" : "blue"}>
                          {labelOf(HINT_SEVERITY_LABELS, hint.severity)}
                        </Badge>
                        <span>{hint.title}</span>
                      </div>
                      <p className="mt-1 text-white/65">{hint.suggestion}</p>
                    </div>
                  ))}
                </div>
              )}
            </Panel>

            <Panel title={t("近期推荐决策样本")}>
              {detail.recentDecisions.length === 0 ? (
                <p className="text-xs text-white/45">{t("暂无近期推荐决策记录。")}</p>
              ) : (
                <div className="grid gap-2">
                  {detail.recentDecisions.slice(0, 10).map((d) => (
                    <div key={d.decisionId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-black/20 px-3 py-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge color="gray">{labelOf(SURFACE_LABELS, d.surface)}</Badge>
                        {d.lane ? <Badge color="indigo">{labelOf(LANE_LABELS, d.lane)}</Badge> : null}
                        {d.position ? <span className="text-white/65">第 {d.position} 位</span> : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-white/60">
                        {d.reasons.map((r) => (
                          <span key={r.code} className="rounded bg-white/10 px-1.5 py-0.5">{r.text}</span>
                        ))}
                        <span>{formatDateTime(d.createdAt)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          </div>
        ) : null}
        <div className="mt-4 flex justify-end">
          <Button variant="soft" onClick={onClose}>{t("关闭")}</Button>
        </div>
      </Dialog.Content>
    </Dialog.Root>
  );
}

function AppealDialog({
  policyCase,
  onClose,
}: {
  policyCase: PolicyCaseRow;
  onClose: () => void;
}) {
  const { t } = useCcI18n();
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [evidenceUrl, setEvidenceUrl] = useState("");
  const version = policyCase.target.version ?? 1;

  const submit = useMutation({
    mutationFn: () =>
      CreatorFeedApi.appealCase(policyCase.caseId, {
        contentVersion: version,
        reason: reason.trim(),
        evidence: evidenceUrl.trim() ? [{ type: "uri", uri: evidenceUrl.trim() }] : undefined,
      }),
    onSuccess: async () => {
      toast.success(t("申诉已提交并锁定内容版本"));
      await queryClient.invalidateQueries({ queryKey: ["creator-feed-cases"] });
      onClose();
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : String(err)),
  });

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Content maxWidth="520px">
        <Dialog.Title>{t("提交分发申诉")}</Dialog.Title>
        <Dialog.Description className="text-white/55">
          {policyCase.caseId} · {policyCase.target.title || policyCase.target.contentKey} (v{version})
        </Dialog.Description>
        <div className="mt-4 grid gap-3">
          <label className="grid gap-1 text-sm text-white/75">
            {t("申诉理由与整改说明")}
            <TextArea
              rows={4}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t("请说明已完成的内容修改或误判依据（至少 4 个字）")}
            />
          </label>
          <label className="grid gap-1 text-sm text-white/75">
            {t("补充证据链接（可选）")}
            <TextField.Root
              value={evidenceUrl}
              onChange={(e) => setEvidenceUrl(e.target.value)}
              placeholder="https://..."
            />
          </label>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="soft" onClick={onClose}>{t("取消")}</Button>
          <Button
            disabled={reason.trim().length < 4 || submit.isPending}
            onClick={() => submit.mutate()}
          >
            {submit.isPending ? <Spinner /> : t("提交申诉")}
          </Button>
        </div>
      </Dialog.Content>
    </Dialog.Root>
  );
}

export default function CreatorDistributionPage() {
  const { t } = useCcI18n();
  const navigate = useNavigate();
  const accountState = useAccountState();
  const [period, setPeriod] = useState<"7d" | "30d">("7d");
  const [kindFilter, setKindFilter] = useState("all");
  const [stateFilter, setStateFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [selectedContent, setSelectedContent] = useState<CreatorContentRow | null>(null);
  const [appealTarget, setAppealTarget] = useState<PolicyCaseRow | null>(null);

  const overviewQuery = useQuery({
    queryKey: ["creator-feed-overview", period],
    queryFn: () => CreatorFeedApi.overview(period),
    enabled: Boolean(accountState.astrobox),
  });
  const contentQuery = useQuery({
    queryKey: ["creator-feed-content", kindFilter, stateFilter, search],
    queryFn: () => CreatorFeedApi.content({ kind: kindFilter, state: stateFilter, q: search || undefined, limit: 100 }),
    enabled: Boolean(accountState.astrobox),
  });
  const casesQuery = useQuery({
    queryKey: ["creator-feed-cases"],
    queryFn: () => CreatorFeedApi.cases("all"),
    enabled: Boolean(accountState.astrobox),
  });

  if (!accountState.astrobox) {
    return (
      <div className="grid h-full place-items-center px-6">
        <div className="max-w-md rounded-2xl border border-white/10 bg-nav-item p-6 text-center">
          <h1 className="text-xl font-semibold text-white">{t("内容分发工作台")}</h1>
          <p className="mt-2 text-sm text-white/60">{t("请先登录 AstroBox 账号以查看你的内容分发状态、漏斗与申诉记录。")}</p>
        </div>
      </div>
    );
  }

  const ov = overviewQuery.data;

  return (
    <div className="h-full overflow-y-auto px-2 py-5">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3 px-1">
          <div>
            <h1 className="text-xl font-semibold text-white">{t("内容分发工作台")}</h1>
            <p className="text-sm text-white/60">
              {t("统一查看资源、文章、活动与笔记的推荐资格、曝光到安装漏斗、改进建议与申诉进度。")}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Select.Root value={period} onValueChange={(v) => setPeriod(v as "7d" | "30d")}>
              <Select.Trigger />
              <Select.Content>
                <Select.Item value="7d">{t("近 7 天")}</Select.Item>
                <Select.Item value="30d">{t("近 30 天")}</Select.Item>
              </Select.Content>
            </Select.Root>
            <Button variant="soft" onClick={() => navigate("/boost")}>{t("推广管理")}</Button>
          </div>
        </div>

        <Tabs.Root defaultValue="overview">
          <div className="mb-3 rounded-2xl border border-cyan-400/20 bg-cyan-500/8 px-4 py-3 text-xs leading-relaxed text-white/75">
            <div className="font-semibold text-cyan-100">{t("使用说明：如何看懂内容分发数据")}</div>
            <p className="mt-1 text-white/70">
              {t("「可推荐 (eligible)」表示正常参与首页个性化与新品/探索推荐；「限量 (limited)」表示存在待改进的质量或轻微风险提示，仅在主路限量展示；「未进入推荐池 (blocked)」表示已被限流或下架。点击任意内容的「分发详情」可查看改进建议与近期推荐原因；若收到处置结论，可在「反馈与申诉」修改后按版本号发起申诉。")}
            </p>
          </div>
          <Tabs.List>
            <Tabs.Trigger value="overview">{t("分发总览")}</Tabs.Trigger>
            <Tabs.Trigger value="content">{t("内容池")} ({contentQuery.data?.total ?? 0})</Tabs.Trigger>
            <Tabs.Trigger value="cases">{t("反馈与申诉")} ({casesQuery.data?.items.length ?? 0})</Tabs.Trigger>
          </Tabs.List>

          <Tabs.Content value="overview" className="mt-4 grid gap-4">
            {overviewQuery.isPending ? (
              <div className="grid min-h-[240px] place-items-center"><Spinner /></div>
            ) : ov ? (
              <>
                {ov.alerts.length > 0 ? (
                  <div className="grid gap-2">
                    {ov.alerts.map((alert) => (
                      <div
                        key={alert.code}
                        className={`rounded-xl border px-4 py-3 text-sm ${
                          alert.severity === "high"
                            ? "border-red-400/30 bg-red-500/10 text-red-100"
                            : "border-amber-400/30 bg-amber-500/10 text-amber-100"
                        }`}
                      >
                        {alert.message}
                      </div>
                    ))}
                  </div>
                ) : null}

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <StatBox label={t("可推荐内容")} value={fmtNum(ov.summary.eligibleCount)} hint={`${t("总内容")} ${fmtNum(ov.summary.totalCount)}`} tone="text-emerald-300" />
                  <StatBox label={t("限量 / 受限")} value={`${fmtNum(ov.summary.limitedCount)} / ${fmtNum(ov.summary.blockedCount)}`} hint={`${t("待审")} ${fmtNum(ov.summary.pendingReviewCount)}`} tone={ov.summary.blockedCount ? "text-amber-300" : "text-white"} />
                  <StatBox label={t("生效推广")} value={fmtNum(ov.summary.activePromotions)} hint={t("所有推广已通过资格检查")} />
                  <StatBox label={t("活跃案件")} value={fmtNum(ov.summary.openCases)} hint={`${t("举报")} ${fmtNum(ov.funnel.reports)}`} />
                </div>

                <Panel title={t("曝光到安装完整漏斗")}>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <StatBox label={t("推荐曝光")} value={fmtNum(ov.funnel.impressions)} hint={ov.definitions.impressions} />
                    <StatBox label={t("详情打开")} value={fmtNum(ov.funnel.opens)} hint={`${t("曝光→打开")} ${fmtPct(ov.funnel.openRate)}`} />
                    <StatBox label={t("下载完成")} value={fmtNum(ov.funnel.downloads)} hint={`${t("打开→下载")} ${fmtPct(ov.funnel.downloadRate)}`} />
                    <StatBox label={t("安装成功")} value={fmtNum(ov.funnel.installs)} hint={`${t("下载→安装")} ${fmtPct(ov.funnel.installRate)} · ${t("失败率")} ${fmtPct(ov.funnel.installFailureRate)}`} tone="text-cyan-200" />
                  </div>
                </Panel>

                <div className="grid gap-4 lg:grid-cols-2">
                  <Panel title={t("推荐来源池占比")}>
                    {ov.laneMix.length === 0 ? (
                      <p className="text-sm text-white/45">{t("当前周期暂无足够曝光数据。")}</p>
                    ) : (
                      <div className="grid gap-2">
                        {ov.laneMix.map((lane) => (
                          <div key={lane.lane} className="flex items-center justify-between rounded-xl bg-black/15 px-3 py-2 text-sm">
                            <span className="font-medium text-white/85">{labelOf(LANE_LABELS, lane.lane)}</span>
                            <span className="text-white/65">{fmtPct(lane.ratio)} ({fmtNum(lane.count)})</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </Panel>
                  <Panel title={t("设备兼容覆盖")}>
                    {ov.deviceCoverage.length === 0 ? (
                      <p className="text-sm text-white/45">{t("尚未检测到已验证的设备兼容信息。")}</p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {ov.deviceCoverage.slice(0, 24).map((dev) => (
                          <Badge key={dev.deviceId} color="blue">{dev.deviceId} · {dev.count}</Badge>
                        ))}
                      </div>
                    )}
                  </Panel>
                </div>
              </>
            ) : null}
          </Tabs.Content>

          <Tabs.Content value="content" className="mt-4">
            <Panel
              title={t("我的内容分发状态")}
              action={
                <div className="flex flex-wrap gap-2">
                  <TextField.Root
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={t("搜索标题或内容 ID")}
                  />
                  <Select.Root value={kindFilter} onValueChange={setKindFilter}>
                    <Select.Trigger />
                    <Select.Content>
                      <Select.Item value="all">{t("全部类型")}</Select.Item>
                      <Select.Item value="resource">{t("资源")}</Select.Item>
                      <Select.Item value="article">{t("文章")}</Select.Item>
                      <Select.Item value="event">{t("活动")}</Select.Item>
                      <Select.Item value="note">{t("笔记")}</Select.Item>
                    </Select.Content>
                  </Select.Root>
                  <Select.Root value={stateFilter} onValueChange={setStateFilter}>
                    <Select.Trigger />
                    <Select.Content>
                      <Select.Item value="all">{t("全部状态")}</Select.Item>
                      <Select.Item value="eligible">{t("可推荐")}</Select.Item>
                      <Select.Item value="limited">{t("限量")}</Select.Item>
                      <Select.Item value="blocked">{t("未进入推荐池")}</Select.Item>
                      <Select.Item value="pending_review">{t("待审")}</Select.Item>
                    </Select.Content>
                  </Select.Root>
                </div>
              }
            >
              {contentQuery.isPending ? (
                <div className="grid min-h-[200px] place-items-center"><Spinner /></div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[760px] text-left text-sm">
                    <thead className="text-xs text-white/45">
                      <tr>
                        <th className="px-2 py-2">{t("内容")}</th>
                        <th className="px-2 py-2">{t("类型")}</th>
                        <th className="px-2 py-2">{t("状态 / 资格")}</th>
                        <th className="px-2 py-2">{t("7日 曝光/打开/安装")}</th>
                        <th className="px-2 py-2">{t("建议 / 案件")}</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {(contentQuery.data?.items ?? []).map((row) => (
                        <tr key={row.contentKey} className="border-t border-white/10">
                          <td className="max-w-[260px] px-2 py-3">
                            <div className="truncate font-medium text-white">{row.title}</div>
                            <Code variant="ghost" className="text-xs">{row.contentKey}</Code>
                          </td>
                          <td className="px-2 py-3"><Badge color="gray">{labelOf(CONTENT_KIND_LABELS, row.kind)}</Badge></td>
                          <td className="px-2 py-3">
                            <div className="flex flex-wrap gap-1.5">
                              <Badge color="blue">{labelOf(CONTENT_STATE_LABELS, row.state)}</Badge>
                              <Badge color={recColor(row.recommendation)}>{labelOf(RECOMMENDATION_LABELS, row.recommendation)}</Badge>
                              {row.riskLevel !== "R0" ? <Badge color="red">{labelOf(RISK_LEVEL_LABELS, row.riskLevel)}</Badge> : null}
                            </div>
                          </td>
                          <td className="px-2 py-3 text-xs text-white/75">
                            {fmtNum(row.funnel7d.impressions)} / {fmtNum(row.funnel7d.opens)} / {fmtNum(row.funnel7d.installs)}
                          </td>
                          <td className="px-2 py-3 text-xs text-white/65">
                            {row.hintCount} {t("条建议")} · {row.openCaseCount} {t("起案件")}
                          </td>
                          <td className="px-2 py-3 text-right">
                            <Button size="1" variant="soft" onClick={() => setSelectedContent(row)}>
                              {t("分发详情")}
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!(contentQuery.data?.items.length) ? (
                    <div className="py-10 text-center text-sm text-white/45">{t("暂无符合条件的内容")}</div>
                  ) : null}
                </div>
              )}
            </Panel>
          </Tabs.Content>

          <Tabs.Content value="cases" className="mt-4">
            <Panel title={t("举报摘要、审核结果与申诉")}>
              {casesQuery.isPending ? (
                <div className="grid min-h-[180px] place-items-center"><Spinner /></div>
              ) : !(casesQuery.data?.items.length) ? (
                <div className="py-10 text-center text-sm text-white/45">{t("当前没有关联的风险或举报案件。")}</div>
              ) : (
                <div className="grid gap-3">
                  {casesQuery.data.items.map((c) => (
                    <div key={c.caseId} className="rounded-xl border border-white/10 bg-black/15 p-4 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Code variant="ghost">{c.caseId}</Code>
                          <span className="font-medium text-white">{c.target.title || c.target.contentKey}</span>
                          <Badge color={c.severity === "critical" || c.severity === "high" ? "red" : "amber"}>
                            {t("严重度：")}{labelOf(CASE_SEVERITY_LABELS, c.severity)}
                          </Badge>
                          <Badge color="blue">{labelOf(CASE_STATUS_LABELS, c.status)}</Badge>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-white/50">{t("预计响应：")}{formatDateTime(c.dueAt)}</span>
                          {c.canAppeal ? (
                            <Button size="1" onClick={() => setAppealTarget(c)}>{t("提交申诉")}</Button>
                          ) : null}
                        </div>
                      </div>
                      <div className="mt-2 text-xs text-white/65">
                        {t("分类：")}{c.category} · {t("合并反馈：")}{c.reportCount}
                        {c.decision ? ` · ${t("处理结论：")}${c.decision.action} (${c.decision.reason})` : ""}
                      </div>
                      {c.appeal ? (
                        <div className="mt-2 rounded-lg bg-white/5 px-3 py-2 text-xs text-cyan-200">
                          {t("已提交申诉")} (v{c.appeal.contentVersion})：{c.appeal.reason}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          </Tabs.Content>
        </Tabs.Root>

        {selectedContent ? (
          <ContentDetailDialog row={selectedContent} onClose={() => setSelectedContent(null)} />
        ) : null}
        {appealTarget ? (
          <AppealDialog policyCase={appealTarget} onClose={() => setAppealTarget(null)} />
        ) : null}
      </div>
    </div>
  );
}
