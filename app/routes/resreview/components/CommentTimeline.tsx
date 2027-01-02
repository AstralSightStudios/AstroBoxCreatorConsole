import { useCcI18n } from "~/i18n/core";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { HistoryNavigation } from "./HistoryNavigation";
import { DropdownMenu, AlertDialog, Button } from "~/components/ScaleAwareThemes";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  ArrowBendUpLeft,
  ArrowSquareOut,
  ArrowsClockwise,
  CaretDown,
  DotsThreeVertical,
  GitCommit,
  PencilSimple,
  Trash,
} from "@phosphor-icons/react";
import type {
  GithubIssueComment,
  GithubPullCommit,
} from "~/api/github/pr-review";
import type { CcNoticeDeliveryStatus } from "~/logic/inbox/send";
import {
  parseReviewCommentBody,
  renderCommentMarkdownHtml,
  renderCommentMarkdownInlineHtml,
  formatRelativeTime,
  isLongContent,
  type ParsedReviewComment,
} from "../utils/comment";
import {
  commitTimelineDate,
  historyNode,
  isMergeCommit,
  mergeReviewTimeline,
  type HistoryKind,
} from "../utils/timeline";

export interface CommentTimelineProps {
  comments: GithubIssueComment[];
  commits?: GithubPullCommit[];
  renderCommitChanges?: (commit: GithubPullCommit) => ReactNode;
  currentUsername?: string;
  onReply?: (comment: GithubIssueComment) => void;
  onEdit?: (comment: GithubIssueComment) => void;
  onDelete?: (comment: GithubIssueComment) => void;
  onRetryNotice?: (comment: GithubIssueComment) => void;
  noticeStatusByCommentId?: Record<number, CcNoticeDeliveryStatus>;
  checkingNoticeStatus?: boolean;
}

type NoticeBadgeState = Exclude<CcNoticeDeliveryStatus["state"], "sent">;

const NOTICE_STATE_LABEL: Record<NoticeBadgeState, string> = {
  pending: "待发送",
  unsent: "没有发送",
  unmatched: "未匹配作者",
  unverified: "未能校验",
};

const NOTICE_STATE_CLASS: Record<NoticeBadgeState, string> = {
  pending: "bg-sky-500/15 text-sky-100",
  unsent: "bg-red-500/15 text-red-100",
  unmatched: "bg-amber-500/15 text-amber-100",
  unverified: "bg-white/10 text-white/60",
};

const NOTICE_STATE_TITLE: Record<NoticeBadgeState, string> = {
  pending: "该评论对应的 AstroBox 信箱通知待补发",
  unsent: "该评论对应的 AstroBox 信箱通知未送达",
  unmatched: "未找到收件人：请确认作者已在 manifest 中绑定 AstroBox 账号",
  unverified: "未能读取 AstroBox 信箱（权限不足或网络异常），本机也没有发送记录",
};

const EMPTY_COMMITS: GithubPullCommit[] = [];

export function CommentTimeline({
  comments,
  commits = EMPTY_COMMITS,
  renderCommitChanges,
  currentUsername,
  onReply,
  onEdit,
  onDelete,
  onRetryNotice,
  noticeStatusByCommentId,
  checkingNoticeStatus,
}: CommentTimelineProps) {
  const { t } = useCcI18n();
  const [collapsedState, setCollapsedState] = useState<Record<string, boolean>>({});
  const [deleteTarget, setDeleteTarget] = useState<GithubIssueComment | null>(null);
  const timelineRef = useRef<HTMLDivElement>(null);
  const [filters, setFilters] = useState<HistoryKind[]>(() =>
    renderCommitChanges ? ["commit", "NEEDFIX", "FIXED"] : [],
  );
  const previousFilters = useRef(filters);

  useLayoutEffect(() => {
    // 只在主动更改筛选后定位，首次打开、异步加载和手动滚动都不抢位置。
    if (previousFilters.current === filters) return;
    previousFilters.current = filters;
    const panel = timelineRef.current?.closest<HTMLElement>("[data-history-pr]");
    const area = panel?.closest<HTMLElement>("[data-review-scroll]");
    if (!panel || !area?.clientHeight) return;
    const viewport = area.getBoundingClientRect();
    if (!viewport.height) return;
    const scale = viewport.height / area.clientHeight;
    const top = area.scrollTop + (panel.getBoundingClientRect().top - viewport.top) / scale;
    // 末尾 PR 只剩少量记录时，也为标题对齐顶部留出滚动空间。
    const missing = top + area.clientHeight - area.scrollHeight;
    if (missing > 0) panel.style.minHeight = Math.ceil(panel.offsetHeight + missing) + "px";
    area.scrollTo({ top, behavior: "instant" });
    return () => { panel.style.removeProperty("min-height"); };
  }, [filters]);

  const parsedMap = useMemo(() => {
    const next = new Map<string, ParsedReviewComment>();
    for (const comment of comments) {
      next.set(String(comment.id), parseReviewCommentBody(comment.body || ""));
    }
    return next;
  }, [comments]);

  const allEntries = useMemo(
    () => mergeReviewTimeline(comments, commits).map((entry) => historyNode(entry, parsedMap)),
    [comments, commits, parsedMap],
  );
  const timelineEntries = useMemo(
    () => filters.length ? allEntries.filter((entry) => filters.includes(entry.category)) : allEntries,
    [allEntries, filters],
  );

  useEffect(() => {
    setCollapsedState((prev) => {
      const next: Record<string, boolean> = {};
      for (const comment of comments) {
        const key = String(comment.id);
        next[key] = prev[key] ?? isLongContent(parsedMap.get(key));
      }
      return next;
    });
  }, [comments, parsedMap]);

  const parsedOf = (comment: GithubIssueComment): ParsedReviewComment =>
    parsedMap.get(String(comment.id)) || {
      tagType: "",
      tagId: "",
      replyTarget: "",
      replyExcerpt: "",
      content: comment.body || "",
    };

  const getTagBadgeClass = (tagType: ParsedReviewComment["tagType"]): string => {
    if (tagType === "NEEDFIX") return "bg-amber-500/15 text-amber-100";
    if (tagType === "FIXED") return "bg-emerald-500/15 text-emerald-100";
    if (tagType === "CLOSE") return "bg-red-500/15 text-red-100";
    if (tagType === "REOPEN") return "bg-sky-500/15 text-sky-100";
    if (tagType === "REFUSE") return "bg-purple-500/15 text-purple-100";
    return "bg-white/10 text-white/60";
  };

  const getReplyTargetId = (replyTarget: string): number | null => {
    const match = replyTarget.match(/#(\d+)/);
    if (!match) return null;
    const id = Number(match[1]);
    return Number.isFinite(id) ? id : null;
  };

  const scrollToReplyTarget = async (replyTarget: string): Promise<void> => {
    const id = getReplyTargetId(replyTarget);
    if (!id) return;
    const selector = `[data-comment-card-id="${id}"]`;
    for (let i = 0; i < 8; i += 1) {
      const element = timelineRef.current?.querySelector(selector);
      if (element instanceof HTMLElement) {
        element.scrollIntoView({ behavior: "smooth", block: "center" });
        element.style.transition = "background-color 0.3s ease";
        let tick = 0;
        const pulse = setInterval(() => {
          element.style.backgroundColor = tick % 2 === 0 ? "rgba(255, 255, 255, 0.12)" : "rgba(255, 255, 255, 0.02)";
          tick += 1;
          if (tick >= 6) {
            clearInterval(pulse);
            element.style.backgroundColor = "";
          }
        }, 400);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 80));
    }
  };

  const isCollapsed = (comment: GithubIssueComment): boolean =>
    collapsedState[String(comment.id)] ?? isLongContent(parsedMap.get(String(comment.id)));

  const toggleCollapsed = (comment: GithubIssueComment): void => {
    const key = String(comment.id);
    setCollapsedState((prev) => ({
      ...prev,
      [key]: !isCollapsed(comment),
    }));
  };

  if (comments.length === 0 && commits.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-white/10 px-3 py-3 text-sm text-white/45">
        {t("暂无评论")}</div>
    );
  }

  const showNavigation = !!renderCommitChanges && allEntries.length > 0;
  return (
    <div className={showNavigation ? "relative min-w-0" : "contents"}>
    <div ref={timelineRef} className="relative min-w-0 space-y-4">
      {timelineEntries.length ? (
        <div className="pointer-events-none absolute bottom-5 top-5 hidden w-px bg-white/10 sm:block" style={{ left: "19px" }} />
      ) : (
        <div className="flex min-h-28 flex-wrap items-center justify-center gap-2 rounded-lg border border-dashed border-white/10 p-3 text-sm text-white/55">
          {t("没有符合筛选条件的记录")}
          <Button size="1" variant="soft" color="gray" onClick={() => setFilters([])}>{t("清除筛选")}</Button>
        </div>
      )}

      {timelineEntries.map((entry) => {
        if (entry.kind === "commit") {
          return (
            <CommitTimelineItem key={entry.key} commit={entry.commit}>
              {renderCommitChanges?.(entry.commit)}
            </CommitTimelineItem>
          );
        }
        const comment = entry.comment;
        const parsed = parsedOf(comment);
        const longContent = isLongContent(parsed);
        const collapsed = isCollapsed(comment);
        const hasReplyTarget = Boolean(getReplyTargetId(parsed.replyTarget));
        // NEEDFIX / CLOSE / REFUSE 三种标签各自对应一种信箱通知，只有存在
        // 对应通知的标签才显示送达状态；其余标签（如 FIXED/REOPEN）不发通知。
        const noticeSubtype =
          parsed.tagType === "NEEDFIX" && parsed.tagId
            ? "review-changes-requested"
            : parsed.tagType === "CLOSE"
              ? "review-closed"
              : parsed.tagType === "REFUSE"
                ? "review-refused"
                : null;
        const noticeStatus = noticeSubtype
          ? noticeStatusByCommentId?.[comment.id]
          : undefined;

        return (
          <div
            key={entry.key}
            className="relative flex items-start gap-0 sm:gap-3"
            data-comment-id={String(comment.id)}
          >
            {comment.user?.avatar_url ? (
              <img
                src={comment.user.avatar_url}
                className="relative z-10 hidden h-10 w-10 shrink-0 rounded-full object-cover sm:block"
                loading="lazy"
                alt={comment.user.login}
              />
            ) : (
              <div className="relative z-10 hidden h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-xs text-white/50 sm:flex">
                {comment.user?.login?.[0]?.toUpperCase() ?? "?"}
              </div>
            )}

            <div data-comment-card-id={String(comment.id)} className="relative z-10 min-w-0 flex-1 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2.5 text-sm">
              <div className="mb-2.5 border-b border-white/10 pb-2 text-xs text-white/45">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex min-w-0 items-center gap-2">
                    {comment.user?.avatar_url ? (
                      <img
                        src={comment.user.avatar_url}
                        className="h-5 w-5 shrink-0 rounded-full object-cover sm:hidden"
                        loading="lazy"
                        alt={comment.user.login}
                      />
                    ) : null}
                    <span className="truncate font-medium text-white">{comment.user?.login || "unknown"}</span>
                    <span className="hidden shrink-0 sm:inline">{formatRelativeTime(comment.created_at)}</span>
                    {/* 桌面端：送达状态跟在时间后面 */}
                    {noticeStatus && noticeStatus.state !== "sent" ? (
                      <span
                        className={`hidden shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium sm:inline-flex ${
                          NOTICE_STATE_CLASS[noticeStatus.state]
                        }`}
                        title={t(NOTICE_STATE_TITLE[noticeStatus.state])}
                      >
                        {t(NOTICE_STATE_LABEL[noticeStatus.state])}
                      </span>
                    ) : null}
                    {noticeSubtype && checkingNoticeStatus && !noticeStatus ? (
                      <span className="hidden shrink-0 items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-medium text-white/60 sm:inline-flex">
                        {t("检测中")}</span>
                    ) : null}
                  </span>
                  {/* 手机端：送达状态靠右排在「详情」按钮前 */}
                  {noticeStatus && noticeStatus.state !== "sent" ? (
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium sm:hidden ${
                        NOTICE_STATE_CLASS[noticeStatus.state]
                      }`}
                      title={t(NOTICE_STATE_TITLE[noticeStatus.state])}
                    >
                      {t(NOTICE_STATE_LABEL[noticeStatus.state])}
                    </span>
                  ) : null}
                  {noticeSubtype && checkingNoticeStatus && !noticeStatus ? (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-medium text-white/60 sm:hidden">
                      {t("检测中")}</span>
                  ) : null}
                  <DropdownMenu.Root>
                    <DropdownMenu.Trigger>
                      <button
                        type="button"
                        className="inline-flex h-6 items-center justify-center gap-1 rounded-md border border-white/10 bg-white/5 px-2 text-[11px] leading-none text-white/60 hover:bg-white/10 active:scale-95 transition-transform"
                      >
                        <DotsThreeVertical size={14} weight="bold" />
                        <span>{t("详情")}</span>
                      </button>
                    </DropdownMenu.Trigger>
                    <DropdownMenu.Content side="bottom" align="end" sideOffset={6} className="min-w-[150px]">
                      {onReply ? (
                        <DropdownMenu.Item onSelect={() => onReply(comment)} className="gap-2">
                          <ArrowBendUpLeft size={14} />
                          {t("回复")}</DropdownMenu.Item>
                      ) : null}
                      {hasReplyTarget ? (
                        <DropdownMenu.Item
                          onSelect={() => void scrollToReplyTarget(parsed.replyTarget)}
                          className="gap-2"
                        >
                          <ArrowSquareOut size={14} />
                          {t("定位到原评论")}</DropdownMenu.Item>
                      ) : null}
                      {onEdit && comment.user?.login === currentUsername ? (
                        <DropdownMenu.Item
                          onSelect={() => onEdit(comment)}
                          className="gap-2"
                        >
                          <PencilSimple size={14} />
                          {t("编辑")}</DropdownMenu.Item>
                      ) : null}
                      {onDelete && comment.user?.login === currentUsername ? (
                        <DropdownMenu.Item
                          onSelect={() => setDeleteTarget(comment)}
                          className="gap-2 text-red-400"
                        >
                          <Trash size={14} />
                          {t("删除")}</DropdownMenu.Item>
                      ) : null}
                      {onRetryNotice && noticeSubtype && noticeStatus ? (
                        <>
                          <DropdownMenu.Separator />
                          <DropdownMenu.Item
                            onSelect={() => onRetryNotice(comment)}
                            disabled={noticeStatus.state === "unmatched"}
                            className="gap-2"
                            title={
                              noticeStatus.state === "unmatched"
                                ? t(NOTICE_STATE_TITLE.unmatched)
                                : undefined
                            }
                          >
                            <ArrowsClockwise size={14} />
                            {t("重试发送 AstroBox 信箱")}</DropdownMenu.Item>
                        </>
                      ) : null}
                      {comment.html_url ? (
                        <DropdownMenu.Separator />
                      ) : null}
                      {comment.html_url ? (
                        <DropdownMenu.Item
                          onSelect={() => {
                            openUrl(comment.html_url!).catch(() => {
                              window.open(comment.html_url!, "_blank", "noopener,noreferrer");
                            });
                          }}
                          className="gap-2"
                        >
                          <ArrowSquareOut size={14} />
                          {t("打开评论")}</DropdownMenu.Item>
                      ) : null}
                    </DropdownMenu.Content>
                  </DropdownMenu.Root>
                </div>
                <div className="mt-0.5 pl-0 text-white/40 sm:hidden">
                  {formatRelativeTime(comment.created_at)}
                </div>
              </div>

              {parsed.replyTarget ? (
                <div className="mb-2 rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-2 text-xs text-white/50">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-medium text-white/70">{t("回复")} {parsed.replyTarget}</div>
                    {hasReplyTarget ? (
                      <button
                        type="button"
                        className="hidden h-5 items-center justify-center gap-1 whitespace-nowrap rounded-full px-1.5 text-[11px] text-white/60 hover:bg-white/10 hover:text-white/80 active:scale-95 transition-transform sm:inline-flex"
                        onClick={() => void scrollToReplyTarget(parsed.replyTarget)}
                      >
                        <ArrowSquareOut size={12} />
                        {t("定位")}</button>
                    ) : null}
                  </div>
                  {parsed.replyExcerpt ? (
                    <div
                      className="mt-1 break-words"
                      dangerouslySetInnerHTML={{ __html: renderCommentMarkdownHtml(parsed.replyExcerpt) }}
                    />
                  ) : null}
                  {hasReplyTarget ? (
                    <div className="mt-1.5 flex justify-end sm:hidden">
                      <button
                        type="button"
                        className="inline-flex h-5 items-center justify-center gap-1 whitespace-nowrap rounded-full px-1.5 text-[11px] text-white/60 hover:bg-white/10 hover:text-white/80 active:scale-95 transition-transform"
                        onClick={() => void scrollToReplyTarget(parsed.replyTarget)}
                      >
                        <ArrowSquareOut size={12} />
                        {t("定位")}</button>
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div
                data-comment-content-id={String(comment.id)}
                className={`pt-0.5 break-words text-white/80 ${collapsed ? "max-h-36 overflow-hidden" : ""}`}
              >
                {parsed.tagId ? (
                  <span
                    className={`mr-1 inline-flex items-center rounded-md px-2 py-0.5 text-xs ${getTagBadgeClass(parsed.tagType)}`}
                  >
                    {parsed.tagType || "COMMENT"} · {parsed.tagId}
                  </span>
                ) : null}
                <span
                  className="align-middle"
                  dangerouslySetInnerHTML={{ __html: renderCommentMarkdownInlineHtml(parsed.content) }}
                />
              </div>

              {longContent ? (
                <button
                  type="button"
                  className="mt-2 rounded-md px-1.5 py-0.5 text-xs text-white/50 hover:bg-white/10 hover:text-white/70 active:scale-95 transition-transform"
                  onClick={() => toggleCollapsed(comment)}
                >
                  {collapsed ? t("展开") : t("收起")}
                </button>
              ) : null}

              {collapsed && longContent ? (
                <div className="pointer-events-none absolute bottom-8 left-0 right-0 h-10 bg-gradient-to-t from-white/[0.03] to-transparent" />
              ) : null}
            </div>
          </div>
        );
      })}
    </div>

      {showNavigation && (
        <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-6">
          <HistoryNavigation timelineRef={timelineRef} entries={timelineEntries} allEntries={allEntries}
            filters={filters} onFilterChange={setFilters} />
        </div>
      )}
      <AlertDialog.Root open={deleteTarget !== null} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}>
        <AlertDialog.Content className="max-w-[400px]">
          <AlertDialog.Title>{t("删除评论")}</AlertDialog.Title>
          <AlertDialog.Description size="2">
            {t("确定要删除这条评论吗？此操作不可撤销。")}</AlertDialog.Description>
          <div className="mt-4 flex justify-end gap-3">
            <AlertDialog.Cancel>
              <Button variant="soft" size="2">{t("取消")}</Button>
            </AlertDialog.Cancel>
            <AlertDialog.Action>
              <Button
                color="red"
                size="2"
                onClick={() => {
                  if (deleteTarget) {
                    onDelete?.(deleteTarget);
                    setDeleteTarget(null);
                  }
                }}
              >
                {t("删除")}</Button>
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Root>
    </div>
  );
}

function CommitTimelineItem({ commit, children }: { commit: GithubPullCommit; children?: ReactNode }) {
  const { t } = useCcI18n();
  const message = (commit.commit.message || "").replace(/\r\n/g, "\n").trim();
  const lines = message.split("\n");
  const shortSha = commit.sha.slice(0, 7);
  const title = lines[0]?.trim() || shortSha;
  const body = lines.slice(1).join("\n").trim();
  const isLong = !children && (message.length > 360 || lines.length > 8);
  const [expanded, setExpanded] = useState(!isLong);
  const [changesOpen, setChangesOpen] = useState(() => !isMergeCommit(commit));

  const author =
    commit.author?.login || commit.commit.author?.name || "unknown";
  const avatarUrl = commit.author?.avatar_url;
  const at = commitTimelineDate(commit);
  const absoluteTime =
    at && !Number.isNaN(new Date(at).getTime())
      ? new Date(at).toLocaleString()
      : "";

  const openCommit = () => {
    if (!commit.html_url) return;
    openUrl(commit.html_url).catch(() => {
      window.open(commit.html_url!, "_blank", "noopener,noreferrer");
    });
  };

  return (
    <div
      className="relative flex items-start gap-0 sm:gap-3"
      data-commit-id={commit.sha}
    >
      <div className="relative z-10 hidden h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.06] text-white/60 sm:flex">
        <GitCommit size={18} weight="duotone" />
      </div>

      <div className="relative z-10 min-w-0 flex-1 rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2.5 text-sm">
        <div className="mb-2 border-b border-white/10 pb-2 text-xs text-white/45">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex min-w-0 items-center gap-2">
              {avatarUrl ? (
                <img
                  src={avatarUrl}
                  className="h-5 w-5 shrink-0 rounded-full object-cover sm:hidden"
                  loading="lazy"
                  alt={author}
                />
              ) : (
                <GitCommit size={14} className="shrink-0 sm:hidden" />
              )}
              <span className="truncate font-medium text-white">{author}</span>
              <span className="hidden shrink-0 sm:inline" title={absoluteTime || undefined}>
                {formatRelativeTime(at, "committed")}
              </span>
              <button
                type="button"
                onClick={openCommit}
                className="shrink-0 rounded-md px-1 py-0.5 font-mono text-[11px] text-sky-200 hover:bg-white/10 hover:text-sky-100 active:scale-95 transition"
                title={t("在 GitHub 查看提交")}
              >
                {shortSha}
              </button>
            </span>
            <button
              type="button"
              onClick={openCommit}
              className="inline-flex h-6 shrink-0 items-center justify-center gap-1 rounded-md border border-white/10 bg-white/5 px-2 text-[11px] leading-none text-white/60 hover:bg-white/10 active:scale-95 transition-transform"
              title={t("在 GitHub 查看提交")}
            >
              <ArrowSquareOut size={12} />
              <span className="hidden sm:inline">{t("查看提交")}</span>
            </button>
          </div>
          <div className="mt-0.5 sm:hidden">
            {formatRelativeTime(at, "committed")}
          </div>
        </div>

        <div
          className={`${
            expanded ? "" : "max-h-36 overflow-hidden"
          }`}
        >
          <button
            type="button"
            onClick={children ? () => setChangesOpen((open) => !open) : openCommit}
            aria-expanded={children ? changesOpen : undefined}
            className="block w-full cursor-pointer text-left"
            title={children ? undefined : t("在 GitHub 查看提交")}
          >
            <span className="flex items-center justify-between gap-2 font-medium text-white/85 hover:text-white">
              <span className="min-w-0 whitespace-pre-wrap break-words">{title}</span>
              {children && (
                <CaretDown className={`shrink-0 transition-transform ${changesOpen ? "rotate-180" : ""}`} />
              )}
            </span>
            {body && (!children || changesOpen) ? (
              <span className="mt-1 block whitespace-pre-wrap break-words text-white/60">
                {body}
              </span>
            ) : null}
          </button>
        </div>

        {children && changesOpen && <div className="mt-3">{children}</div>}
        {isLong ? (
          <button
            type="button"
            className="mt-2 rounded-md px-1.5 py-0.5 text-xs text-white/50 hover:bg-white/10 hover:text-white/70 active:scale-95 transition"
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? t("收起") : t("展开")}
          </button>
        ) : null}

        {!expanded && isLong ? (
          <div className="pointer-events-none absolute bottom-8 left-0 right-0 h-10 bg-gradient-to-t from-white/[0.02] to-transparent" />
        ) : null}
      </div>
    </div>
  );
}
