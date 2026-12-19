import { useCcI18n } from "~/i18n/core";
import type { GithubIssueComment, GithubPullRequest } from "~/api/github/pr-review";
import {
  type NeedFixAuthorStat,
  type ReviewState,
} from "~/logic/publish/review-status";
import { Check, PuzzlePiece, UserCircle } from "@phosphor-icons/react";
import { motion } from "framer-motion";
import { PrStatusBadge, ReviewStatusBadge } from "./StatusBadges";
import { CommentIcon } from "./icons";
import { formatTime } from "../utils";
import type { ReviewSource } from "../source";
import { deadlineLabel, priorityLabels, type ReviewQueueEntry } from "~/logic/review-assist/queue";
interface PullRequestCardProps {
  pull: GithubPullRequest;
  source: ReviewSource;
  status?: ReviewState;
  comments: GithubIssueComment[];
  /** 该 PR 上发送 NEEDFIX / CHANGES_REQUESTED 的负责审核者分布。 */
  reviewers: NeedFixAuthorStat[];
  priority?: ReviewQueueEntry;
  hint?: string;
  now?: number;
  /** 选择模式：底部审核栏左侧留出复选框格，点击卡片勾选而非进入详情。 */
  selectable?: boolean;
  selected?: boolean;
  onClick: () => void;
  onToggleSelect?: () => void;
  onOpenReviewers: () => void;
}

function ReviewerAvatar({ reviewer }: { reviewer: NeedFixAuthorStat }) {
  if (reviewer.avatar_url) {
    return (
      <img
        src={reviewer.avatar_url}
        className="h-6 w-6 shrink-0 rounded-full object-cover ring-2 ring-nav-item"
        loading="lazy"
        alt={reviewer.login}
      />
    );
  }
  return (
    <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/10 text-[10px] font-medium text-white/70 ring-2 ring-nav-item">
      {reviewer.login.slice(0, 1).toUpperCase()}
    </span>
  );
}

export function PullRequestCard({
  pull,
  source,
  status,
  comments,
  reviewers,
  priority,
  hint,
  now = Date.now(),
  selectable = false,
  selected = false,
  onClick,
  onToggleSelect,
  onOpenReviewers,
}: PullRequestCardProps) {
  const { t } = useCcI18n();
  const prBadgeState: "open" | "closed" | "merged" =
    pull.state === "closed"
      ? pull.merged_at
        ? "merged"
        : "closed"
      : "open";

  const reviewerContent = (
    <>
      <span className="shrink-0 text-xs font-medium text-white/45">{t("负责审核")}</span>
      {reviewers.length > 0 ? (
        <span className="flex min-w-0 items-center">
          <span className="flex items-center -space-x-2">
            {reviewers.slice(0, 5).map((reviewer) => (
              <ReviewerAvatar key={reviewer.login} reviewer={reviewer} />
            ))}
          </span>
          {reviewers.length > 5 && (
            <span className="ml-1.5 shrink-0 text-xs text-white/45">
              +{reviewers.length - 5}
            </span>
          )}
        </span>
      ) : (
        <span className="truncate text-xs text-white/35">{t("暂无负责审核者")}</span>
      )}
    </>
  );

  return (
    <div
      className={`flex h-full min-w-0 flex-col overflow-hidden rounded-[14px] border transition-colors ${
        selectable && selected
          ? "border-white/30 bg-white/[0.05]"
          : "border-white/10 bg-nav-item"
      }`}
    >
      <motion.button
        layoutId={`pr-item-${source}#${pull.number}`}
        layout
        transition={{ type: "spring", stiffness: 350, damping: 30, mass: 0.85 }}
        type="button"
        onClick={selectable ? onToggleSelect : onClick}
        className="flex w-full min-w-0 flex-1 flex-col gap-3 px-4 py-4 text-left transition-colors hover:bg-nav-item-hover"
      >
        <div className="min-w-0">
          <h2 className="line-clamp-2 text-base font-semibold text-white">
            {pull.title}
            <span className="ml-1.5 text-[12px] font-medium text-white/40">#{pull.number}</span>
          </h2>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-white/50">
            <PrStatusBadge state={prBadgeState} />
            <span className="inline-flex min-w-0 items-center gap-2">
              {pull.user?.avatar_url ? (
                <img
                  src={pull.user.avatar_url}
                  className="h-5 w-5 shrink-0 rounded-full object-cover"
                  loading="lazy"
                  alt={pull.user.login}
                />
              ) : (
                <UserCircle size={14} weight="duotone" className="shrink-0" />
              )}
              <span className="truncate font-medium text-white">{pull.user?.login}</span>
              <span className="shrink-0">· {formatTime(pull.updated_at)}</span>
            </span>
          </div>
        </div>
        {priority && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className={`rounded-full px-2.5 py-1 ${priority.tier === "overdue" ? "bg-red-500/15 text-red-200" : priority.tier === "due_soon" ? "bg-amber-500/15 text-amber-100" : priority.tier === "priority" ? "bg-emerald-500/15 text-emerald-100" : "bg-white/5 text-white/60"}`}>
              {priorityLabels[priority.tier]}
            </span>
            {priority.deadlineAt && priority.tier !== "draft" && <span className="text-white/60">{deadlineLabel(priority.deadlineAt, now)}</span>}
          </div>
        )}
        <div className="mt-auto flex items-center justify-end gap-2">
          {source === "plugin" && (
            <span className="inline-flex items-center gap-1 rounded-full bg-violet-500/15 px-2.5 py-1 text-xs font-medium text-violet-100">
              <PuzzlePiece size={12} weight="fill" />
              {t("插件")}</span>
          )}
          {hint && <span className="text-xs font-medium text-amber-200">{hint}</span>}
          {status ? <ReviewStatusBadge state={status} /> : <span className="text-xs text-white/50">状态待更新</span>}
          {(comments.length ?? 0) > 0 && (
            <span className="inline-flex items-center gap-1 text-xs text-white/45">
              <CommentIcon className="h-3.5 w-3.5 text-white/45" />
              {comments.length}
            </span>
          )}
        </div>
      </motion.button>

      {priority && (
        <details className="border-t border-white/10 px-4 py-2 text-xs text-white/60">
          <summary className="cursor-pointer py-1">{t("排序依据")}{priority.stale ? t(" · 当前版本待分析") : ""}</summary>
          <ul className="mt-2 space-y-1 pl-4 list-disc">
            {priority.reasons.map((reason, index) => <li key={index}>{reason}</li>)}
          </ul>
          {priority.assessment?.summary && <p className="mt-2 leading-relaxed">{priority.assessment.summary}</p>}
          {priority.assessment?.signals.map(signal => (
            <blockquote key={signal.kind} className="mt-2 border-l-2 border-white/20 pl-2">{signal.reason}：「{signal.quote}」</blockquote>
          ))}
          {(priority.authorEvidence ?? []).map((evidence, index) => (
            <p key={`${evidence.number}-${index}`} className="mt-2">
              <a href={evidence.url} target="_blank" rel="noreferrer" className="underline">PR #{evidence.number}</a>
              {" · "}{evidence.reason}：「{evidence.quote}」
            </p>
          ))}
          {priority.stale && <p className="mt-2 text-white/40">{t("后台按变化与预算分批分析；48 小时答复时限持续计算。")}</p>}
        </details>
      )}

      {/*
        底部审核栏与卡片正文同属一个容器，用横向分割线连接（不再留空隙）。
        多选模式下在审核栏左侧切出复选框格，用纵向分割线隔开复选框与审核栏。
      */}
      {selectable ? (
        <div className="flex h-11 shrink-0 items-stretch border-t border-white/10">
          <button
            type="button"
            aria-label={selected ? t("取消选择该 PR") : t("选择该 PR")}
            aria-pressed={selected}
            onClick={onToggleSelect}
            className="flex w-12 shrink-0 items-center justify-center border-r border-white/10 transition-colors hover:bg-nav-item-hover"
          >
            <span
              aria-hidden="true"
              className={`flex h-5 w-5 items-center justify-center rounded-[6px] border transition-colors ${
                selected
                  ? "border-white/70 bg-white text-neutral-900"
                  : "border-white/30 bg-transparent text-transparent"
              }`}
            >
              <Check size={13} weight="bold" />
            </span>
          </button>
          <button
            type="button"
            onClick={onOpenReviewers}
            className="flex min-w-0 flex-1 items-center justify-between gap-3 px-4 text-left transition-colors hover:bg-nav-item-hover"
          >
            {reviewerContent}
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={onOpenReviewers}
          className="flex h-11 w-full min-w-0 shrink-0 items-center justify-between gap-3 border-t border-white/10 px-4 text-left transition-colors hover:bg-nav-item-hover"
        >
          {reviewerContent}
        </button>
      )}
    </div>
  );
}
