import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@radix-ui/themes";
import { Button } from "~/components/ScaleAwareThemes";
import { toast } from "sonner";
import {
  ArrowClockwiseIcon,
  CaretRight,
  Clock,
  FolderOpen,
  Gavel,
  MagnifyingGlass,
  Play,
  PuzzlePiece,
  Users,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import { motion } from "framer-motion";
import {
  levels,
  ReviewerApi,
  type DispatchHub,
  type Reviewer,
} from "~/api/astrobox/reviewer";
import { Link } from "react-router";
import { useCcI18n } from "~/i18n/core";
import { formatTime } from "../utils";
import { NG_PLUGIN_REPO_CONFIG } from "~/config/pluginRepo";

const CHOICE_LABELS: Record<string, string> = {
  approve: "通过",
  changes: "要求修改",
  reject: "拒绝",
  abstain: "保留意见",
};

function formatCountdown(expiresAt: string, now: number): string {
  const diff = Math.max(0, Date.parse(expiresAt) - now);
  const totalSeconds = Math.floor(diff / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export interface ReviewDispatchHubProps {
  envOwner: string;
  envRepoName: string;
  isOfficialEnv: boolean;
  actor: Reviewer | null;
  canReviewResource: boolean;
  canReviewPlugin: boolean;
  resourceCount: number;
  resourcePendingCount: number | null;
  resourceLoading: boolean;
  pluginCount: number;
  pluginLoading: boolean;
  hub: DispatchHub | undefined;
  reviewsExpanded: boolean;
  onToggleReviews: () => void;
  submitterName?: string;
  hubLoading: boolean;
  hubError: Error | null;
  refreshing: boolean;
  batchFailureCount: number;
  onRefresh: () => void;
  onOpenResourceList: () => void;
  onOpenPluginList: () => void;
  onOpenAuditDialog: () => void;
  onOpenFailuresDrawer: () => void;
  onOpenDispatchedPr: (pr: number, sha: string) => void;
  onOpenResourcePr: (pr: number) => void;
}

export function ReviewDispatchHub({
  envOwner,
  envRepoName,
  isOfficialEnv,
  actor,
  canReviewResource,
  canReviewPlugin,
  resourceCount,
  resourcePendingCount,
  resourceLoading,
  pluginCount,
  pluginLoading,
  hub,
  reviewsExpanded,
  onToggleReviews,
  submitterName,
  hubLoading,
  hubError,
  refreshing,
  batchFailureCount,
  onRefresh,
  onOpenResourceList,
  onOpenPluginList,
  onOpenAuditDialog,
  onOpenFailuresDrawer,
  onOpenDispatchedPr,
  onOpenResourcePr,
}: ReviewDispatchHubProps) {
  const { t } = useCcI18n();
  const queryClient = useQueryClient();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!hub?.activeClaim) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hub?.activeClaim?.pr, hub?.activeClaim?.expiresAt]);

  const claimMutation = useMutation({
    mutationFn: () => ReviewerApi.claimNext(),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({
        queryKey: ["reviewer-hub"],
        refetchType: result.task ? "none" : "active",
      });
      void queryClient.invalidateQueries({ queryKey: ["reviewer-overview"] });
      if (!result.task) {
        toast.message(result.reason || t("当前暂无可领取的审核单"));
        return;
      }
      if (result.task.reused) {
        toast.message(t("继续审核你当前锁定的 PR #{1}", [result.task.pr]));
      }
      onOpenDispatchedPr(result.task.pr, result.task.sha);
    },
    onError: (err: Error) => {
      toast.error(err.message);
    },
  });

  const releaseMutation = useMutation({
    mutationFn: (pr: number) => ReviewerApi.releaseClaim(pr, false),
    onSuccess: () => {
      toast.success(t("已释放该审单，已重新进入公共派单池"));
      void queryClient.invalidateQueries({ queryKey: ["reviewer-hub"] });
      void queryClient.invalidateQueries({ queryKey: ["reviewer-overview"] });
    },
    onError: (err: Error) => {
      toast.error(err.message);
    },
  });

  const activeClaim = hub?.activeClaim ?? null;
  const activeExpired = activeClaim ? Date.parse(activeClaim.expiresAt) <= now : false;
  const reviews = hub?.activeReviews;
  const polls = hub?.polls ?? [];
  const unvotedCount = polls.filter((p) => !p.myChoice).length;

  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto px-2 pb-6 no-scrollbar">
      {/* 顶部工具栏 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-0.5 text-sm text-white/60">
          <div className="flex flex-wrap items-center gap-2">
            <span>
              {t("目标仓库：")}
              {envOwner}/{envRepoName}
            </span>
            {actor && <Badge color="gray">{levels[actor.level]}</Badge>}
          </div>
          {hub?.pool.syncedAt && (
            <span className="text-xs text-white/45">
              {t("派单池同步于 {1}", [formatTime(hub.pool.syncedAt)])}
              {hub.pool.stale ? t(" · 数据略旧，正在等待刷新") : ""}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {actor?.level === "leader" && (
            <Button variant="soft" color="gray" asChild>
              <Link to="/review-team">{t("审核组管理")}</Link>
            </Button>
          )}
          {canReviewResource && (
            <Button variant="soft" color="gray" onClick={onOpenAuditDialog}>
              <MagnifyingGlass size={15} />
              {t("提交回查")}
            </Button>
          )}
          <Button
            variant="ghost"
            color="gray"
            disabled={refreshing}
            onClick={onRefresh}
          >
            <motion.div
              animate={{ rotate: refreshing ? 360 : 0 }}
              transition={{
                duration: 0.7,
                ease: "easeInOut",
                repeat: refreshing ? Infinity : 0,
              }}
              style={{ display: "flex" }}
            >
              <ArrowClockwiseIcon size={15} />
            </motion.div>
            {t("刷新")}
          </Button>
        </div>
      </div>

      {batchFailureCount > 0 && (
        <button
          type="button"
          onClick={onOpenFailuresDrawer}
          className="flex w-full items-center gap-2 rounded-[12px] border border-amber-300/30 bg-amber-300/10 px-3 py-2 text-left text-sm text-amber-100 transition-colors hover:bg-amber-300/15"
        >
          <WarningCircle size={16} weight="duotone" className="shrink-0" />
          <span className="min-w-0 flex-1 truncate">
            {batchFailureCount} {t("条关闭通知未成功发送 · 查看")}
          </span>
        </button>
      )}

      {/* 派单主工作区 */}
      {canReviewResource && (
        <section className="rounded-[16px] border border-white/10 bg-nav-item p-5">
          {actor && isOfficialEnv ? (
            hubError ? (
              <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-amber-200">
                <span>{t("无法加载派单信息：{1}", [hubError.message])}</span>
                <Button size="2" variant="soft" color="gray" onClick={onRefresh}>
                  {t("重试")}
                </Button>
              </div>
            ) : activeClaim && !activeExpired ? (
              <div className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Badge color="green">{t("正在审核中")}</Badge>
                    <span className="inline-flex items-center gap-1 text-xs text-amber-200">
                      <Clock size={14} />
                      {t("剩余 {1} 无操作自动释放", [formatCountdown(activeClaim.expiresAt, now)])}
                    </span>
                  </div>
                  <span className="text-xs text-white/45">
                    #{activeClaim.pr} · {activeClaim.sha.slice(0, 8)}
                  </span>
                </div>
                <div>
                  <h2 className="text-lg font-semibold text-white">
                    {activeClaim.title}
                  </h2>
                  {activeClaim.author && (
                    <p className="mt-1 text-sm text-white/55">
                      {t("提交者：{1}", [submitterName || activeClaim.author])}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="3"
                    onClick={() => onOpenDispatchedPr(activeClaim.pr, activeClaim.sha)}
                  >
                    <Play size={16} weight="fill" />
                    {t("继续审核")}
                  </Button>
                  <Button
                    size="3"
                    variant="soft"
                    color="gray"
                    disabled={releaseMutation.isPending}
                    onClick={() => releaseMutation.mutate(activeClaim.pr)}
                  >
                    <X size={15} />
                    {t("释放此单")}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-semibold text-white">
                      {t("资源审核派单")}
                    </h2>
                    {hub && (
                      <Badge color="gray">
                        {t("待派单 {1}", [hub.pool.eligible])}
                      </Badge>
                    )}
                    {hub && hub.pool.overdue > 0 && (
                      <Badge color="red">
                        {t("已超时 {1}", [hub.pool.overdue])}
                      </Badge>
                    )}
                    {hub && hub.pool.dueSoon > 0 && (
                      <Badge color="amber">
                        {t("即将超时 {1}", [hub.pool.dueSoon])}
                      </Badge>
                    )}
                    {hub && hub.pool.claimed > 0 && (
                      <Badge color="sky">
                        {t("审核中 {1}", [hub.pool.claimed])}
                      </Badge>
                    )}
                  </div>
                  {actor.level === "trial" ? (
                    <p className="text-sm text-white/60">
                      {t("试用审核无终审权，暂不支持领取独占派单。你可以参与下方的公投投票，或进入资源 PR 列表浏览并请求复核。")}
                    </p>
                  ) : hub && !hub.canDispatch ? (
                    <p className="text-sm text-amber-200/80">
                      {t("当前未开启审核执行模式，派单暂不可用，请通过下方资源 PR 列表查看。")}
                    </p>
                  ) : (
                    <p className="text-sm text-white/55">
                      {t("每次自动分配 1 个待审 PR 并锁定，15 分钟无操作自动释放（活跃操作自动续期）；作者修复后的提交也会重新进入公共派单池。")}
                    </p>
                  )}
                </div>
                {actor.level !== "trial" && (
                  <div className="shrink-0">
                    <Button
                      size="3"
                      disabled={
                        hubLoading ||
                        claimMutation.isPending ||
                        !hub?.canDispatch
                      }
                      onClick={() => claimMutation.mutate()}
                    >
                      <Play size={16} weight="fill" />
                      {claimMutation.isPending ? t("正在派单…") : t("开始审核")}
                    </Button>
                  </div>
                )}
              </div>
            )
          ) : (
            <div className="flex flex-col gap-1.5">
              <h2 className="text-base font-semibold text-white">
                {t("审核工作台")}
              </h2>
              <p className="text-sm text-white/55">
                {isOfficialEnv
                  ? t("当前以 GitHub 仓库维护者身份访问，自动派单仅面向 AstroBox 审核组成员开放；请通过下方列表入口浏览并处理 PR。")
                  : t("当前处于非官方测试仓库环境，请通过下方列表入口浏览并处理 PR。")}
              </p>
            </div>
          )}
        </section>
      )}

      {/* 子页面入口：资源 PR 列表 & 插件 PR 列表（入口前显示数目） */}
      <section className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {canReviewResource && (
          <button
            type="button"
            onClick={onOpenResourceList}
            className="group flex items-center gap-4 rounded-[14px] border border-white/10 bg-nav-item px-4 py-4 text-left transition-colors hover:border-white/20 hover:bg-nav-item-hover"
          >
            <div className="flex h-12 min-w-12 shrink-0 items-center justify-center rounded-[12px] bg-sky-500/15 px-3 text-lg font-bold tabular-nums text-sky-200">
              {resourceLoading && resourceCount === 0 ? "…" : resourceCount}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <FolderOpen size={16} weight="duotone" className="shrink-0 text-sky-300" />
                <span className="truncate text-base font-semibold text-white">
                  {t("资源 PR 列表")}
                </span>
              </div>
              <p className="mt-1 truncate text-xs text-white/50">
                {envOwner}/{envRepoName}
                {resourcePendingCount !== null
                  ? t(" · {1} 待审/已修复", [resourcePendingCount])
                  : ""}
              </p>
            </div>
            <CaretRight
              size={18}
              className="shrink-0 text-white/35 transition-transform group-hover:translate-x-0.5 group-hover:text-white/70"
            />
          </button>
        )}

        {canReviewPlugin && (
          <button
            type="button"
            onClick={onOpenPluginList}
            className="group flex items-center gap-4 rounded-[14px] border border-white/10 bg-nav-item px-4 py-4 text-left transition-colors hover:border-white/20 hover:bg-nav-item-hover"
          >
            <div className="flex h-12 min-w-12 shrink-0 items-center justify-center rounded-[12px] bg-violet-500/15 px-3 text-lg font-bold tabular-nums text-violet-200">
              {pluginLoading && pluginCount === 0 ? "…" : pluginCount}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <PuzzlePiece size={16} weight="duotone" className="shrink-0 text-violet-300" />
                <span className="truncate text-base font-semibold text-white">
                  {t("插件 PR 列表")}
                </span>
              </div>
              <p className="mt-1 truncate text-xs text-white/50">
                {NG_PLUGIN_REPO_CONFIG.owner}/{NG_PLUGIN_REPO_CONFIG.name}
              </p>
            </div>
            <CaretRight
              size={18}
              className="shrink-0 text-white/35 transition-transform group-hover:translate-x-0.5 group-hover:text-white/70"
            />
          </button>
        )}
      </section>

      {actor && isOfficialEnv && (
        <section className="shrink-0 rounded-[16px] border border-white/10 bg-nav-item">
          <button
            type="button"
            className="flex w-full items-center gap-2 rounded-[16px] px-5 py-4 text-left hover:bg-white/[0.03]"
            aria-expanded={reviewsExpanded}
            aria-controls="active-reviews"
            onClick={onToggleReviews}
          >
            <Users size={18} weight="duotone" className="shrink-0 text-sky-300" />
            <span className="text-base font-semibold text-white">{t("实时审核情况")}</span>
            <Badge color="gray">{hubError ? "—" : reviews?.length ?? "…"}</Badge>
            <span className="ml-auto text-xs text-white/50">
              {reviewsExpanded && !hubError && t("每 10 秒更新")}
            </span>
            <CaretRight size={16} className={`shrink-0 text-white/60 transition-transform ${reviewsExpanded ? "rotate-90" : ""}`} />
          </button>
          <div id="active-reviews" hidden={!reviewsExpanded} className="px-5 pb-4">
            {hubError ? (
              <p className="text-sm text-amber-200">{t("暂时无法获取审核情况，请刷新重试。")}</p>
            ) : !reviews ? (
              <p className="text-sm text-white/50">{hubLoading ? t("正在加载…") : t("暂无审核数据")}</p>
            ) : reviews.length === 0 ? (
              <p className="text-sm text-white/50">{t("目前没有审核员锁定资源。")}</p>
            ) : (
              <ul className="divide-y divide-white/10">
                {reviews.map((review) => (
                  <li key={review.pr}>
                    <button
                      type="button"
                      className="group flex w-full items-center gap-3 rounded-lg py-3 text-left hover:bg-white/[0.04]"
                      onClick={() => review.mine && activeClaim?.pr === review.pr
                        ? onOpenDispatchedPr(review.pr, activeClaim.sha)
                        : onOpenResourcePr(review.pr)}
                    >
                      <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:gap-4">
                        <span className="flex min-w-0 items-center gap-1.5 text-sm sm:w-1/4">
                          <bdi className="truncate text-sky-200" title={review.reviewer}>{review.reviewer}</bdi>
                          {review.mine && <Badge color="sky">{t("我")}</Badge>}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2">
                            <bdi className="truncate text-sm font-medium text-white" title={review.resource}>{review.resource}</bdi>
                            <span className="shrink-0 text-xs text-white/45">#{review.pr}</span>
                          </span>
                          {review.author && <span className="block truncate text-xs text-white/55">{t("作者 · {1}", [review.author])}</span>}
                        </span>
                      </div>
                      <span className="shrink-0 text-xs tabular-nums text-white/50">
                        {t("{1} 领取", [new Date(review.claimedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })])}
                      </span>
                      <CaretRight size={15} className="shrink-0 text-white/35 group-hover:text-white/75" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      {/* 进行中的公投（常驻区，多人并发投票不占派单锁） */}
      {actor && isOfficialEnv && (
        <section className="flex flex-col gap-3 rounded-[16px] border border-white/10 bg-nav-item p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Gavel size={18} weight="duotone" className="text-amber-300" />
              <h2 className="text-base font-semibold text-white">
                {t("进行中的公投")}
              </h2>
              <Badge color="gray">{polls.length}</Badge>
              {unvotedCount > 0 && (
                <Badge color="amber">{t("待你投票 · {1}", [unvotedCount])}</Badge>
              )}
            </div>
            <span className="text-xs text-white/45">
              {t("所有审核员（含试用审核）均可参与投票，不占用派单锁定")}
            </span>
          </div>

          {hubLoading && !hub ? (
            <p className="py-4 text-center text-sm text-white/45">{t("正在加载公投状态…")}</p>
          ) : polls.length === 0 ? (
            <p className="py-3 text-sm text-white/45">
              {t("当前暂无进行中的公投。")}
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
              {polls.map((poll) => (
                <button
                  key={poll.pr}
                  type="button"
                  onClick={() => onOpenResourcePr(poll.pr)}
                  className={`flex flex-col gap-2.5 rounded-[12px] border p-4 text-left transition-colors ${
                    poll.myChoice
                      ? "border-white/10 bg-white/[0.03] hover:bg-white/[0.06]"
                      : "border-amber-300/30 bg-amber-400/[0.06] hover:bg-amber-400/[0.1]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="line-clamp-1 text-sm font-semibold text-white">
                        {poll.title}
                        <span className="ml-1.5 text-xs font-normal text-white/45">
                          #{poll.pr}
                        </span>
                      </div>
                      <div className="mt-0.5 text-xs text-white/50">
                        {poll.startedBy ? t("由 {1} 发起", [poll.startedBy]) : t("审核组公投")}
                        {poll.startedAt ? ` · ${formatTime(poll.startedAt)}` : ""}
                      </div>
                    </div>
                    {poll.myChoice ? (
                      <Badge color="green" className="shrink-0">
                        {t("已投：{1}", [CHOICE_LABELS[poll.myChoice] ?? poll.myChoice])}
                      </Badge>
                    ) : (
                      <Badge color="amber" className="shrink-0">
                        {t("待投票")}
                      </Badge>
                    )}
                  </div>
                  {poll.topic && (
                    <p className="line-clamp-2 text-xs leading-relaxed text-white/75">
                      {poll.topic}
                    </p>
                  )}
                  <div className="mt-auto flex flex-wrap items-center gap-2 text-xs text-white/55">
                    <span>{t("通过 {1}", [poll.votes.approve])}</span>
                    <span>·</span>
                    <span>{t("修改 {1}", [poll.votes.changes])}</span>
                    <span>·</span>
                    <span>{t("拒绝 {1}", [poll.votes.reject])}</span>
                    <span>·</span>
                    <span>{t("保留 {1}", [poll.votes.abstain])}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
