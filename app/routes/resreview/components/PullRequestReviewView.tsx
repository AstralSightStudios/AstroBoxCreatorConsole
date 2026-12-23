import { ReviewerPanel } from "./ReviewerPanel";
import { useCcI18n } from "~/i18n/core";
import { Tabs } from "@radix-ui/themes";
import { useState, useCallback, useMemo } from "react";
import {
  GitCommit,
  ClockCounterClockwise,
  GitDiff,
  Info,
  SealCheck,
} from "@phosphor-icons/react";
import type {
  GithubIssueComment,
  GithubPullCommit,
  GithubPullRequest,
  GithubPullFile,
} from "~/api/github/pr-review";
import { useAccountState } from "~/logic/account/store";
import { getGithubReadToken } from "~/logic/account/github-tokens";
import type { CcNoticeDeliveryStatus } from "~/logic/inbox/send";
import { deriveReviewStatus } from "~/logic/publish/review-status";
import { FileEntry } from "./FileEntry";
import { formatTime } from "../utils";
import { PullRequestSummaryCard } from "./PullRequestSummaryCard";
import { ResourceDetailTab, useReviewResourceSelection } from "./ResourceDetailTab";
import { CreationHistoryTab } from "./CreationHistoryTab";
import { RuleCheckPanel } from "./RuleCheckPanel";
import { CommentTimeline, type CommentTimelineProps } from "./CommentTimeline";
import { HistoryPanels } from "./ResourceHistoryDrawer";
import { currentHistoryRecord } from "../resource-history";
import { CommentComposer, type ReplyTarget, type EditingTarget, type NoticeDraft } from "./CommentComposer";
import { RepoFileChanges } from "./RepoFileChanges";
import { CatalogRowChanges } from "./CatalogRowChanges";
import { LoadingIndicator } from "./LoadingIndicator";
import { ResourceParentSeriesBanner } from "./ResourceParentSeriesBanner";
import { useSeriesReviewIndex } from "../series-review";
import type { ReviewPullRequest } from "../source";
import type { PrResourcePreview, RepoFileChangeInfo } from "../types";

export interface PullRequestReviewViewProps {
  reviewer?: import("~/api/astrobox/reviewer").Reviewer;
  allowDirect?: boolean;
  detailReady?: boolean;
  auditMode?: boolean;
  auditBaselineError?: string;
  focusResourceId?: string | null;
  openPull: GithubPullRequest | null;
  pulls?: ReviewPullRequest[];
  onChildPrClosed?: (prNumber: number, meta?: { createMode?: boolean }) => void;
  openStatus: ReturnType<typeof deriveReviewStatus>;
  openComments: GithubIssueComment[];
  openCommits: GithubPullCommit[];
  files: GithubPullFile[];
  resourcePreviews: PrResourcePreview[];
  repoFileChanges: RepoFileChangeInfo[];
  loadingDetail: boolean;
  generalComment: string;
  replyTarget?: ReplyTarget | null;
  editingTarget?: EditingTarget | null;
  noticeDraft?: NoticeDraft | null;
  onNoticeDraftChange?: (draft: NoticeDraft) => void;
  onGeneralCommentChange: (value: string) => void;
  onSubmitComment: (body: string) => void;
  onReply: (comment: GithubIssueComment) => void;
  onCancelReply: () => void;
  onCancelEdit: () => void;
  onDeleteComment: (comment: GithubIssueComment) => void;
  onEditComment: (comment: GithubIssueComment) => void;
  onRetryNotice?: (comment: GithubIssueComment) => void;
  noticeStatusByCommentId?: Record<number, CcNoticeDeliveryStatus>;
  checkingNoticeStatus?: boolean;
  submittingComment: boolean;
  approving: boolean;
  merging: boolean;
  closing: boolean;
  refusing: boolean;
  rollingBack: boolean;
  canRollback: boolean;
  rollbackDisabledReason?: string;
  rollbackTargetLabel: string;
  rollbackScopeLabel: string;
  canMerge: boolean;
  onApprove: () => void;
  onApproveAndMerge: () => void;
  onClose: (reason: string) => void;
  onRefuse: (reason: string) => void;
  onRollback: () => void;
  detailRefreshTick?: number;
  onRefreshDetail?: () => void;
  onCaseActionDone?: (action: string) => void;
  summaryCardRef?: React.RefObject<HTMLDivElement | null>;
}

export function PullRequestReviewView(props: PullRequestReviewViewProps) {
  const { t } = useCcI18n();
  const delegated = !!props.reviewer || !props.allowDirect;
  const {
    auditMode,
    auditBaselineError,
    focusResourceId,
    openPull,
    openStatus,
    openComments,
    openCommits,
    files,
    resourcePreviews,
    repoFileChanges,
    loadingDetail,
    generalComment,
    replyTarget,
    editingTarget,
    noticeDraft,
    onNoticeDraftChange,
    onGeneralCommentChange,
    onSubmitComment,
    onReply,
    onCancelReply,
    onCancelEdit,
    onDeleteComment,
    onEditComment,
    onRetryNotice,
    noticeStatusByCommentId,
    checkingNoticeStatus,
    submittingComment,
    approving,
    merging,
    closing,
    refusing,
    rollingBack,
    canRollback,
    rollbackDisabledReason,
    rollbackTargetLabel,
    rollbackScopeLabel,
    canMerge,
    onApprove,
    onApproveAndMerge,
    onClose,
    onRefuse,
    onRollback,
    summaryCardRef,
  } = props;

  const accountState = useAccountState();
  const githubReadToken = useMemo(
    () => getGithubReadToken() || "",
    [accountState],
  );
  const resourcePullList = useMemo(
    () => (props.pulls ?? []).filter((p) => p.source === "resource"),
    [props.pulls],
  );
  const seriesCrossQuery = useSeriesReviewIndex({
    enabled: !auditMode && Boolean(openPull),
    pulls: resourcePullList,
    token: githubReadToken,
    currentAuthorLogin: openPull?.user?.login,
  });
  const [tabValue, setTabValue] = useState("resources");
  const { resource, selector } = useReviewResourceSelection(resourcePreviews, focusResourceId);
  // 打开 PR 就启动自动检查，并在解析出归属作者后后台加载创作历史。
  // 其余标签页仍在首次访问时才加载，之后保留结果避免切换时重置或重复加载。
  const [visitedTabs, setVisitedTabs] = useState(() => new Set(["resources", "checks", "history"]));
  const handleTabChange = useCallback((value: string) => {
    setTabValue(value);
    setVisitedTabs((previous) => previous.has(value) ? previous : new Set([...previous, value]));
  }, []);
  /**
   * 自动检查 Tab 里点击图片问题行时跳到「资源信息」Tab 并高亮对应图片。
   * label 形如 `icon` / `cover` / `preview 3`。
   */
  const [imageHighlight, setImageHighlight] = useState<string | null>(null);

  const handleJumpToResourceImage = useCallback((label: string) => {
    setImageHighlight(label);
    handleTabChange("resources");
  }, [handleTabChange]);

  const clearImageHighlight = useCallback(() => setImageHighlight(null), []);

  // 提交回查看的是已经合入的历史提交，不需要再起草审核意见
  const assistContext = useMemo(
    () =>
      openPull && !auditMode
        ? {
            pull: openPull,
            resources: resourcePreviews,
            prFiles: files,
            comments: openComments,
            focusResourceId,
          }
        : null,
    [openPull, auditMode, resourcePreviews, files, openComments, focusResourceId],
  );

  const handleFileComment = useCallback((filePath: string) => {
    onGeneralCommentChange(t("> 文件: `{1}`\n\n", [filePath]));
    handleTabChange("changes");
  }, [onGeneralCommentChange, handleTabChange, t]);

  const setRef = (el: HTMLDivElement | null) => {
    if (summaryCardRef) {
      summaryCardRef.current = el;
    }
  };

  return (
    <>
      {auditMode && (
        <div className="flex items-start gap-2 rounded-[12px] border border-blue-400/20 bg-blue-500/10 px-3 py-2 text-sm text-blue-100">
          <ClockCounterClockwise
            size={18}
            weight="duotone"
            className="mt-0.5 shrink-0"
          />
          <div className="min-w-0 flex-1">
            <div>
              <span className="font-medium">{t("提交回查模式")}</span>
              <span className="text-blue-100/70">
                {" "}
                {t("· 仅展示历史提交，可把资源行回退到合入前状态。")}</span>
            </div>
            {auditBaselineError && (
              <div className="mt-1 break-words text-xs text-amber-200/90">
                {t("合入前目录读取失败：")}{auditBaselineError}
                {t("。回退时会重新读取基线。")}</div>
            )}
          </div>
        </div>
      )}
      <div ref={setRef}>
        <PullRequestSummaryCard
          readOnly={loadingDetail || !props.detailReady || (auditMode ? !props.allowDirect : delegated)}
          auditMode={auditMode}
          openPull={openPull}
          openStatus={openStatus}
          onApprove={onApprove}
          approving={approving}
          merging={merging}
          closing={closing}
          refusing={refusing}
          rollingBack={rollingBack}
          canRollback={canRollback}
          rollbackDisabledReason={rollbackDisabledReason}
          rollbackTargetLabel={rollbackTargetLabel}
          rollbackScopeLabel={rollbackScopeLabel}
          canMerge={canMerge}
          onApproveAndMerge={onApproveAndMerge}
          onClose={onClose}
          onRefuse={onRefuse}
          onRollback={onRollback}
        />
      </div>

      {!auditMode && (
        <ResourceParentSeriesBanner
          currentPrNumber={openPull?.number}
          resources={resourcePreviews}
          seriesCrossIndex={seriesCrossQuery.data}
        />
      )}

      {!auditMode && openStatus.implicitFollowUp && (
        <div className="flex items-start gap-2.5 rounded-[12px] border border-sky-400/25 bg-sky-500/10 px-4 py-2.5 text-sm text-sky-100">
          <Info size={16} weight="duotone" className="mt-0.5 shrink-0 text-sky-300" />
          <span>
            {t("作者于 {1} {2}，但未附带 FIXED 标记。", [
              formatTime(openStatus.implicitFollowUp.at),
              openStatus.implicitFollowUp.kind === "both"
                ? t("推送了新提交并回复了评论")
                : openStatus.implicitFollowUp.kind === "commit"
                  ? t("推送了新提交")
                  : t("回复了评论"),
            ])}
            {props.reviewer && props.reviewer.level !== "trial"
              ? t("如确认尚未修改到位，可点击下方「退回等待作者」将本单移回等待状态。")
              : ""}
          </span>
        </div>
      )}

      {props.reviewer && props.detailReady && assistContext && openPull?.state === "open" && (
        <ReviewerPanel
          key={`${props.reviewer.id}:${openPull.number}:${openPull.head.sha}`}
          actor={props.reviewer}
          context={assistContext}
          refreshingDetail={loadingDetail}
          onRefreshDetail={props.onRefreshDetail}
          onCaseActionDone={props.onCaseActionDone}
        />
      )}
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex min-w-0 flex-col gap-4">
          <Tabs.Root value={tabValue} onValueChange={handleTabChange}>
            <Tabs.List className="flex gap-0 overflow-x-auto border-b border-white/10">
              <Tabs.Trigger
                value="resources"
                className="px-4! py-2! text-sm! text-white/55! data-[state=active]:text-white! data-[state=active]:border-b-2! data-[state=active]:border-white! rounded-none! before:content-none! transition!"
              >
                <Info size={16} weight="duotone" className="mr-2 inline-block" style={{ verticalAlign: 'text-bottom' }} />
                {t("资源信息")}</Tabs.Trigger>
              <Tabs.Trigger
                value="checks"
                className="px-4! py-2! text-sm! text-white/55! data-[state=active]:text-white! data-[state=active]:border-b-2! data-[state=active]:border-white! rounded-none! before:content-none! transition!"
              >
                <SealCheck size={16} weight="duotone" className="mr-2 inline-block" style={{ verticalAlign: 'text-bottom' }} />
                {t("自动检查")}</Tabs.Trigger>
              <Tabs.Trigger
                value="history"
                className="px-4! py-2! text-sm! text-white/55! data-[state=active]:text-white! data-[state=active]:border-b-2! data-[state=active]:border-white! rounded-none! before:content-none! transition!"
              >
                <ClockCounterClockwise size={16} weight="duotone" className="mr-2 inline-block" style={{ verticalAlign: 'text-bottom' }} />
                {t("创作历史")}</Tabs.Trigger>
              <Tabs.Trigger
                value="files"
                className="px-4! py-2! text-sm! text-white/55! data-[state=active]:text-white! data-[state=active]:border-b-2! data-[state=active]:border-white! rounded-none! before:content-none! transition!"
              >
                <GitDiff size={16} weight="duotone" className="mr-2 inline-block" style={{ verticalAlign: 'text-bottom' }} />
                {t("改动文件")}</Tabs.Trigger>
              <Tabs.Trigger
                value="changes"
                className="px-4! py-2! text-sm! text-white/55! data-[state=active]:text-white! data-[state=active]:border-b-2! data-[state=active]:border-white! rounded-none! before:content-none! transition!"
              >
                <GitCommit size={16} weight="duotone" className="mr-2 inline-block" style={{ verticalAlign: 'text-bottom' }} />
                {t("改动历史")}</Tabs.Trigger>
            </Tabs.List>

            <Tabs.Content value="resources" forceMount={visitedTabs.has("resources") ? true : undefined} className="flex flex-col gap-3 pt-3! outline-none! data-[state=inactive]:hidden">
              {selector}
              {resource ? (
                <ResourceDetailTab
                  key={resource.entry.id}
                  resource={resource}
                  imageHighlight={imageHighlight}
                  onImageHighlightHandled={clearImageHighlight}
                  imagesEnabled={!loadingDetail}
                  seriesPrNumber={openPull?.number}
                  seriesCrossIndex={seriesCrossQuery.data}
                  seriesCrossIndexLoading={seriesCrossQuery.isLoading}
                  reviewer={props.reviewer}
                  allowDirect={props.allowDirect}
                  auditMode={auditMode}
                  onChildPrClosed={props.onChildPrClosed}
                />
              ) : loadingDetail ? (
                <LoadingIndicator text={t("正在解析资源信息")} />
              ) : (
                <p className="text-sm text-white/45">{t("没有从目录 diff 中识别到资源条目。")}</p>
              )}
            </Tabs.Content>

            <Tabs.Content value="checks" forceMount={visitedTabs.has("checks") ? true : undefined} className="pt-3! outline-none! data-[state=inactive]:hidden">
              {loadingDetail && resourcePreviews.length === 0 ? (
                <LoadingIndicator text={t("正在解析资源信息")} />
              ) : (
                <RuleCheckPanel
                  resources={resourcePreviews}
                  prFiles={files}
                  reviewer={props.reviewer}
                  pullNumber={openPull?.number}
                  headSha={openPull?.head.sha}
                  externalReloadTick={props.detailRefreshTick}
                  onJumpToResourceImage={handleJumpToResourceImage}
                />
              )}
            </Tabs.Content>

            <Tabs.Content value="history" forceMount={visitedTabs.has("history") ? true : undefined} className="pt-3! outline-none! data-[state=inactive]:hidden">
              <CreationHistoryTab
                resources={resourcePreviews}
                loadingDetail={loadingDetail}
                reviewer={props.reviewer}
                astroboxToken={accountState.astrobox?.token}
                githubToken={githubReadToken}
              />
            </Tabs.Content>

            <Tabs.Content value="files" forceMount={visitedTabs.has("files") ? true : undefined} className="pt-3! outline-none! data-[state=inactive]:hidden">
              {loadingDetail ? (
                <LoadingIndicator />
              ) : (
                <div className="flex min-w-0 flex-col gap-2">
                  {files.map((file) => (
                    <FileEntry key={file.filename} file={file} onComment={handleFileComment} />
                  ))}
                  {files.length === 0 && (
                    <p className="text-sm text-white/45">{t("暂无文件信息")}</p>
                  )}
                </div>
              )}
              {resourcePreviews.some((r) => r.request) && (
                <div className="mt-6 flex flex-col gap-3">
                  <CatalogRowChanges resources={resourcePreviews} onFileComment={handleFileComment} />
                </div>
              )}
              {repoFileChanges.length > 0 && (
                <div className="mt-6 flex flex-col gap-3">
                  <h3 className="text-sm font-semibold text-white">{t("创作者资源发布仓库文件修改")}</h3>
                  <RepoFileChangesTab repoFileChanges={repoFileChanges} onFileComment={handleFileComment} />
                </div>
              )}
            </Tabs.Content>

            <Tabs.Content value="changes" forceMount={visitedTabs.has("changes") ? true : undefined} className="pt-3! outline-none! data-[state=inactive]:hidden">
              <div className="flex flex-col gap-4">
                {selector}
                {!delegated && <CommentComposer
                  avatarUrl={accountState.github?.avatar}
                  username={accountState.github?.username}
                  value={generalComment}
                  onChange={onGeneralCommentChange}
                  onSubmit={onSubmitComment}
                  submitting={submittingComment}
                  replyTarget={replyTarget}
                  onCancelReply={onCancelReply}
                  editingTarget={editingTarget}
                  onCancelEdit={onCancelEdit}
                  noticeDraft={noticeDraft}
                  onNoticeDraftChange={onNoticeDraftChange}
                  assist={assistContext}
                />}
                {loadingDetail || !openPull ? (
                  <LoadingIndicator className="py-6" />
                ) : (
                  <ResourceHistoryTab
                    pull={openPull}
                    files={files}
                    resource={resource}
                    reviewer={props.reviewer}
                    timeline={{
                      comments: openComments,
                      commits: openCommits,
                      currentUsername: accountState.github?.username,
                      onReply: delegated ? undefined : onReply,
                      onEdit: delegated ? undefined : onEditComment,
                      onDelete: delegated ? undefined : onDeleteComment,
                      onRetryNotice: delegated ? undefined : onRetryNotice,
                      noticeStatusByCommentId,
                      checkingNoticeStatus,
                    }}
                  />
                )}
              </div>
            </Tabs.Content>
          </Tabs.Root>
        </div>

      </div>
    </>
  );
}

function ResourceHistoryTab({ pull, files, resource, reviewer, timeline }: {
  pull: GithubPullRequest;
  files: GithubPullFile[];
  resource?: PrResourcePreview;
  reviewer?: PullRequestReviewViewProps["reviewer"];
  timeline: CommentTimelineProps;
}) {
  const { t } = useCcI18n();
  const record = useMemo(() => currentHistoryRecord(pull, files, resource), [pull, files, resource]);
  const entry = record?.next ?? record?.previous;
  if (!record || !entry?.id) {
    return (
      <>
        <p className="text-sm text-white/45">{t("没有从目录 diff 中识别到资源条目。")}</p>
        <CommentTimeline {...timeline} />
      </>
    );
  }
  // 改 ID 的投稿合入前，历史记录仍归属于原资源。
  const id = (!pull.merged_at && record.originalId) || entry.id;
  const name = entry.name || entry.id;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-baseline gap-x-2 break-all">
        <bdi className="text-sm font-medium">{name}</bdi>
        <bdi className="text-xs text-white/50">{entry.id}</bdi>
      </div>
      <HistoryPanels
        key={entry.id}
        target={{ id, name, owner: entry.repo_owner }}
        reviewer={reviewer}
        current={{ record, timeline }}
      />
    </div>
  );
}

function RepoFileChangesTab({ repoFileChanges, onFileComment }: { repoFileChanges: RepoFileChangeInfo[]; onFileComment?: (path: string) => void }) {
  const { t } = useCcI18n();
  const [activeIdx, setActiveIdx] = useState(0);
  const safeActiveIdx = Math.min(activeIdx, Math.max(0, repoFileChanges.length - 1));
  const change = repoFileChanges[safeActiveIdx];

  if (!change) return null;

  if (repoFileChanges.length === 1) {
    return (
      <RepoFileChanges
        owner={change.owner}
        repo={change.repo}
        commitHash={change.commitHash}
        baseCommitHash={change.baseCommitHash}
        manifest={change.manifest}
        isNew={change.isNew}
        onFileComment={onFileComment}
      />
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-1">
        {repoFileChanges.map((r, i) => (
          <button
            key={r.entryId}
            onClick={() => setActiveIdx(i)}
            className={`rounded-md px-3 py-1.5 text-sm transition ${
              i === safeActiveIdx
                ? "bg-white/15 text-white"
                : "bg-white/[0.04] text-white/55 hover:bg-white/10 hover:text-white/80"
            }`}
          >
            {r.resourceName}
            <span className={`ml-1.5 text-xs ${r.isNew ? "text-emerald-300" : "text-amber-300"}`}>
              {r.isNew ? t("（初次提交）") : t("（更新）")}
            </span>
          </button>
        ))}
      </div>
      <RepoFileChanges
        key={change.entryId}
        owner={change.owner}
        repo={change.repo}
        commitHash={change.commitHash}
        baseCommitHash={change.baseCommitHash}
        manifest={change.manifest}
        isNew={change.isNew}
        onFileComment={onFileComment}
      />
    </div>
  );
}
