import { useQuery, useQueryClient } from "@tanstack/react-query";
import { readReviewerCase, reviewerCaseKey } from "./useReviewerCase";
import { useReviewAccess, useReviewIndex } from "./useReviewIndex";
import { ReviewerApi, levels } from "~/api/astrobox/reviewer";
import { ReviewInvitation } from "./components/ReviewerPanel";
import { useCcI18n, ccT } from "~/i18n/core";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button, Dialog, DropdownMenu, TextArea } from "~/components/ScaleAwareThemes";
import { motion, AnimatePresence, LayoutGroup } from "framer-motion";
import {
  ArrowClockwiseIcon,
  ArrowLeft,
  CheckSquare,
  DotsThree,
  FunnelSimple,
  MagnifyingGlass,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import { useLocation, useNavigate, useSearchParams, Link } from "react-router";
import { useSetHeaderActions } from "~/layout/header-actions";
import { useNavVisibility } from "~/layout/nav-visibility-context";
import { useAccountState, getAstroboxToken } from "~/logic/account/store";
import { getGithubReadToken } from "~/logic/account/github-tokens";
import {
  sendCcNotice,
  findSentCcNotice,
  revokeCcNotice,
  inspectCcNotices,
  getCcNoticeOutcome,
  type CcNoticeDeliveryStatus,
  type CcNoticePayload,
} from "~/logic/inbox/send";
import {
  addCcNoticeFailures,
  clearCcNoticeFailures,
  loadCcNoticeFailures,
  removeCcNoticeFailure,
  type CcNoticeFailure,
} from "~/logic/inbox/batch-failures";
import type { CcNoticeSubtype } from "~/logic/inbox/types";

/** notifyCc 的三态：发送成功 / 找不到收件人（根本没发）/ 发送失败。 */
type CcNoticeSendResult = "sent" | "skipped" | "failed";
import { authorQueryKey, resolveAuthorProStatuses } from "./owner-pro";
import { clearRuleCheckCache } from "./rule-check-cache";
import { resetPaidRatioCaches } from "./utils/paid-ratio";
import { useRepoEnv } from "~/config/repoEnv";
import { useReviewMode } from "~/config/publishMode";
import {
  isPendingOnlyState,
  usePendingOnlyFilter,
} from "~/config/reviewQuickFilter";
import {
  deriveReviewStatus,
  filterReviewTagComments,
  resolveLatestTagAction,
  type ReviewState,
  type ReviewStatusResult,
} from "~/logic/publish/review-status";
import { derivePluginReviewStatus } from "~/logic/publish/plugin-review-status";
import {
  getPullRequest,
  listPullRequestTimeline,
  listPullRequestTimelineWithReviews,
  listPullRequestCommits,
  listPullRequestFiles,
  approvePullRequest,
  mergePullRequest,
  closePullRequest,
  reopenPullRequest,
  requestChangesPullRequest,
  createPullRequestComment,
  deletePullRequestComment,
  deletePullRequestReview,
  updatePullRequestComment,
  updatePullRequestReview,
  listOrganizationMembers,
  type GithubIssueComment,
  type GithubPullCommit,
  type GithubPullRequest,
  type GithubPullReview,
  type GithubRepoRef,
} from "~/api/github/pr-review";
import {
  mergePreparedPluginPullRequest,
  preparePluginPullRequestForMerge,
} from "~/api/github/plugin-pr-review";
import { NG_PLUGIN_REPO_CONFIG } from "~/config/pluginRepo";
import {
  parseReviewSource,
  reviewPullKey,
  reviewPullKeyOf,
  reviewRepoRef,
  type ReviewPullRequest,
  type ReviewSource,
} from "./source";
import { COMMUNITY_REPO_CONFIG } from "~/config/community";
import { PullRequestCard } from "./components/PullRequestCard";
import { useReviewQueue } from "./components/assist/useReviewQueue";
import { currentQueueEntry, missingQueuePulls, sortReviewQueue, withSubmitterName, matchingSubmitterName } from "~/logic/review-assist/queue";
import ReviewFilterDrawer from "./components/ReviewFilterDrawer";
import BatchNoticeFailuresDrawer from "./components/BatchNoticeFailuresDrawer";
import { AuditLookupDialog } from "./components/AuditLookupDialog";
import { DispatchBanner, type DispatchBannerHandle } from "./components/DispatchBanner";
import { DispatchPreloadBar } from "./components/DispatchPreloadBar";
import { DispatchCache, readDispatchFiles } from "./dispatch-preload";
import { PullRequestReviewWorkspace } from "./components/PullRequestReviewWorkspace";
import { BackToTopButton } from "./components/BackToTopButton";
import { ReviewDispatchHub } from "./components/ReviewDispatchHub";
import {
  loadCatalogRollbackBaseline,
  rollbackCatalogRowsForPr,
} from "~/logic/publish/catalog-rollback";
import {
  buildCcNoticeCheckPlan,
  loadPrResourcePreviews,
  loadStagingPrResourcePreviews,
  getErrorMessage,
  isSelfApproveError,
  extractOldCatalogEntriesFromFiles,
  runWithConcurrency,
  formatTime,
} from "./utils";
import type { ManifestV2 } from "~/logic/publish/manifest-loader";
import type { CatalogEntry } from "~/logic/publish/catalog";
import { hasSubmissionFiles } from "~/logic/publish/submission-protocol";
import { parseReviewCommentBody } from "./utils/comment";
import type { PrResourcePreview } from "./types";
import { ReviewAccessMessage, PRReviewPageSkeleton } from "./components/ReviewAccessMessage";

function buildPrUrl(number: number): string {
  return `https://github.com/${COMMUNITY_REPO_CONFIG.owner}/${COMMUNITY_REPO_CONFIG.name}/pull/${number}`;
}

const CC_NOTICE_TITLES: Record<CcNoticeSubtype, (name: string) => string> = {
  "review-changes-requested": (name) => ccT("《{1}》提交需要修改", [name]),
  "review-approved": (name) => ccT("《{1}》资源提交已通过审核", [name]),
  "review-refused": (name) => ccT("《{1}》资源提交被拒绝", [name]),
  "review-closed": (name) => ccT("《{1}》资源提交PR已被关闭", [name]),
};

// 服务端 /admin/inbox 要求 title/body 均非空（minLength: 1），
// 审核人未填写具体意见时用默认正文兜底；已通过（合入）的正文单独拼接。
const CC_NOTICE_BODIES: Record<
  Exclude<CcNoticeSubtype, "review-approved">,
  string
> = {
  "review-changes-requested":
    "审核人要求对本次提交进行修改，请查看 PR 中的修改意见。",
  "review-refused": "你的资源提交未通过审核。",
  "review-closed": "你的资源提交已被关闭。",
};

/**
 * 解析当前 PR 中「声明已绑定 AstroBox 账号」的作者（manifest.item.author 里
 * bindABAccount 为 true 的 name，约定为 AstroBox 用户名），按用户名精确反查真实 userId。
 */
async function resolveRecipientUserIds(
  previews: PrResourcePreview[],
  astroboxToken: string | undefined,
): Promise<{ userIds: string[]; resourceName: string; resourceId: string }> {
  const boundNames = new Set<string>();
  let resourceName = "";
  let resourceId = "";
  for (const preview of previews) {
    if (!resourceName) {
      resourceName = preview.entry.name || "";
      resourceId = preview.entry.id || "";
    }
    const authors = preview.manifest?.item.author ?? [];
    for (const author of authors) {
      if (author.bindABAccount && author.name?.trim()) {
        boundNames.add(author.name.trim());
      }
    }
  }
  if (boundNames.size === 0) {
    return { userIds: [], resourceName, resourceId };
  }
  const statuses = await resolveAuthorProStatuses(
    Array.from(boundNames),
    astroboxToken,
  );
  const userIds = new Set<string>();
  for (const name of boundNames) {
    const status = statuses[name];
    if (status?.state === "found") userIds.add(status.user.userId);
  }
  return { userIds: Array.from(userIds), resourceName, resourceId };
}

const emptyMembers = new Set<string>();

export default function ResourceReviewPage() {
  const account = useAccountState();
  const env = useRepoEnv();
  // Keep transient editors, pending requests and selections local to the signed-in pair.
  return <ReviewPage key={JSON.stringify([env.id, account.github?.username, account.astrobox?.username])} />;
}

function ReviewPage() {
  const { t } = useCcI18n();
  const accountState = useAccountState();
  const env = useRepoEnv();
  const publishMode = useReviewMode();
  const setHeaderActions = useSetHeaderActions();
  const { isDesktop } = useNavVisibility();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const queryClient = useQueryClient();
  const signedIn = !!accountState.github?.token;
  const accountKey = JSON.stringify([accountState.github?.username, accountState.astrobox?.username, env.id]);
  const resourceAccess = useReviewAccess("resource", accountKey, signedIn);
  const pluginAccess = useReviewAccess("plugin", accountKey, signedIn);
  const permissionError = [resourceAccess.error, pluginAccess.error]
    .filter(Boolean)
    .map(getErrorMessage)
    .join("；");
  const members = useQuery({
    queryKey: ["review-members", accountKey, env.owner],
    queryFn: () => listOrganizationMembers(env.owner),
    enabled: signedIn,
    retry: false,
    staleTime: 5 * 60_000,
  });
  const orgMembers = members.data ?? emptyMembers;
  const [detailComments, setCommentsByPr] = useState<Record<string, GithubIssueComment[]>>({});
  const [commitsByPr, setCommitsByPr] = useState<Record<string, GithubPullCommit[]>>({});
  const [detailReviews, setPluginReviewsByKey] = useState<
    Record<string, GithubPullReview[]>
  >({});
  const prParam = searchParams.get("pr");
  const openNumber = prParam && /^\d+$/.test(prParam) ? Number(prParam) : null;
  const openSource = parseReviewSource(searchParams.get("source"));
  const dispatchMode =
    openSource === "resource" &&
    searchParams.get("dispatch") === "1" &&
    openNumber !== null;
  const auditMode =
    openSource === "resource" &&
    searchParams.get("audit") === "1" &&
    openNumber !== null;
  const auditResourceId = auditMode
    ? searchParams.get("resource")?.trim() || null
    : null;
  const viewMode: "hub" | "resource_list" | "plugin_list" | "detail" =
    openNumber !== null
      ? "detail"
      : pathname === "/resreview/list"
        ? "resource_list"
        : pathname === "/resreview/plugins"
          ? "plugin_list"
          : "hub";
  const [completedDispatchAction, setCompletedDispatchAction] = useState<string | null>(null);
  const [detailPull, setDetailPull] = useState<ReviewPullRequest | null>(null);
  const [detailError, setDetailError] = useState("");
  const [auditBaselineError, setAuditBaselineError] = useState("");
  const [auditDialogOpen, setAuditDialogOpen] = useState(false);
  const [files, setFiles] = useState<import("~/api/github/pr-review").GithubPullFile[]>([]);
  const [resourcePreviews, setResourcePreviews] = useState<PrResourcePreview[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const [restore] = useState(() =>
    queryClient.getQueryData<{
      state: ReviewState | "all";
      sort: boolean;
      top: number;
    }>(["review-list-position", accountKey, pathname]),
  );
  const restored = useRef(false);
  const [stateFilter, setStateFilter] = useState<ReviewState | "all">(restore?.state ?? "all");
  const [pendingOnly, setPendingOnly] = usePendingOnlyFilter();
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false);
  const [generalComment, setGeneralComment] = useState("");
  const [replyTarget, setReplyTarget] = useState<import("./components/CommentComposer").ReplyTarget | null>(null);
  const [editingTarget, setEditingTarget] = useState<import("./components/CommentComposer").EditingTarget | null>(null);
  const [noticeDraft, setNoticeDraft] = useState<import("./components/CommentComposer").NoticeDraft | null>(null);
  const [noticeStatusByCommentId, setNoticeStatusByCommentId] = useState<
    Record<number, CcNoticeDeliveryStatus>
  >({});
  const [checkingNoticeStatus, setCheckingNoticeStatus] = useState(false);
  const [noticeStatusTick, setNoticeStatusTick] = useState(0);
  const [rotate, setRotate] = useState(0);
  const [detailRotate, setDetailRotate] = useState(0);
  const [detailRefreshTick, setDetailRefreshTick] = useState(0);
  const [isWorkbenchSidebarCollapsed, setIsWorkbenchSidebarCollapsed] =
    useState(true);
  const [refreshTick, setRefreshTick] = useState(0);
  const [submittingComment, setSubmittingComment] = useState(false);
  const [approving, setApproving] = useState(false);
  const [merging, setMerging] = useState(false);
  const [closing, setClosing] = useState(false);
  const [refusing, setRefusing] = useState(false);
  const [requestingChanges, setRequestingChanges] = useState(false);
  const [rollingBack, setRollingBack] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [bulkClosing, setBulkClosing] = useState(false);
  const [bulkCloseDialogOpen, setBulkCloseDialogOpen] = useState(false);
  const [bulkCloseReason, setBulkCloseReason] = useState("");
  const [bulkProgress, setBulkProgress] = useState({ done: 0, total: 0 });
  const [batchFailures, setBatchFailures] = useState<CcNoticeFailure[]>(() =>
    loadCcNoticeFailures(),
  );
  const [failuresDrawerOpen, setFailuresDrawerOpen] = useState(false);
  const [retryingNumbers, setRetryingNumbers] = useState<Set<number>>(new Set());
  const loadDetailRef = useRef<number>(0);
  /**
   * 仅供详情切换复用完整时间线。列表的批量状态不参与审批。
   */
  const timelineCacheRef = useRef(
    new Map<
      string,
      {
        updatedAt: string;
        sha: string;
        comments: GithubIssueComment[];
        reviews: GithubPullReview[];
        commits: GithubPullCommit[];
        commitsFailed?: boolean;
        fetchedAt: number;
      }
    >(),
  );

  const delegated = useQuery({
    queryKey: ["reviewer-me", accountKey],
    enabled: env.id === "official" && !!accountState.astrobox?.token,
    queryFn: ReviewerApi.me, retry: false, gcTime: 60_000, refetchOnMount: "always",
  });
  const actor = env.id === "official" && accountState.astrobox?.token && !delegated.error
    ? delegated.data?.actor : null;
  const dispatchBanner = useRef<DispatchBannerHandle>(null);
  const packageAccess = actor && !auditMode && !accountState.astrobox?.roles?.some(r => r === "admin" || r === "moderator")
    ? actor.level === "regular" || actor.level === "leader" : undefined;
  const dispatchCache = useMemo(() => new DispatchCache(), [
    accountKey, env.owner, env.repoName, actor?.id, actor?.level, publishMode, packageAccess,
    accountState.github?.token, accountState.astrobox?.token,
  ]);
  const direct = resourceAccess.allowed;
  const canReviewResource = signedIn && (direct || !!actor);
  const canReviewPlugin = pluginAccess.allowed;
  const canReview = canReviewResource || canReviewPlugin;
  const reviewQueue = useReviewQueue(canReviewResource && env.id === "official" && !auditMode, `${env.owner}/${env.repoName}`);
  const [intelligentSort, setIntelligentSort] = useState(restore?.sort ?? true);
  const resourceListEnabled =
    !auditMode &&
    (viewMode === "hub" ||
      viewMode === "resource_list" ||
      (viewMode === "detail" && openSource === "resource" && isDesktop && !dispatchMode));
  const pluginListEnabled =
    !auditMode &&
    (viewMode === "hub" ||
      viewMode === "plugin_list" ||
      (viewMode === "detail" && openSource === "plugin" && isDesktop));
  const resources = useReviewIndex("resource", accountKey, canReviewResource && resourceListEnabled, viewMode === "detail");
  const plugins = useReviewIndex("plugin", accountKey, canReviewPlugin && pluginListEnabled, viewMode === "detail");
  const [reviewsExpanded, setReviewsExpanded] = useState(() => {
    try {
      return localStorage.getItem("review-active-expanded") !== "false";
    } catch {
      return true;
    }
  });
  const dispatchHub = useQuery({
    queryKey: ["reviewer-hub", actor?.id, refreshTick],
    queryFn: ReviewerApi.hub,
    enabled: !!actor && canReviewResource && env.id === "official" && viewMode === "hub",
    retry: false,
    staleTime: 0,
    refetchInterval: reviewsExpanded ? 10_000 : 30_000,
    refetchIntervalInBackground: false,
  });
  const loadingPulls =
    viewMode === "resource_list"
      ? resources.updating
      : viewMode === "plugin_list"
        ? plugins.updating
        : resources.updating || plugins.updating || dispatchHub.isFetching;
  const checkingPermission = resourceAccess.loading || pluginAccess.loading || delegated.isLoading;
  const queuePreview = resources.loading && reviewQueue.available && (viewMode === "hub" || viewMode === "resource_list");
  const { pulls, resourcePulls, pluginPulls, commentsByPr, pluginReviewsByKey, unknown } = useMemo(() => {
    const commentsByPr: Record<string, GithubIssueComment[]> = {};
    const pluginReviewsByKey: Record<string, GithubPullReview[]> = {};
    const unknown = new Set<string>();
    const pulls: ReviewPullRequest[] = [];
    const resourcePulls: ReviewPullRequest[] = [];
    const pluginPulls: ReviewPullRequest[] = [];
    const resourceRows = queuePreview
      ? (reviewQueue.data?.items.flatMap((e) => (e.pull?.head.repo ? [e.pull] : [])) ?? [])
      : resources.pulls;
    for (const source of ["resource", "plugin"] as const) {
      const index = source === "resource" ? resources : plugins;
      for (const pull of source === "resource" ? resourceRows : plugins.pulls) {
        const key = reviewPullKeyOf(source, pull.number);
        const entry = index.timelines[pull.number];
        const detail = key === reviewPullKeyOf(openSource, openNumber ?? -1);
        const raw = (detail ? detailComments[key] : undefined) ?? entry?.timeline;
        const comments =
          raw && source === "resource" ? filterReviewTagComments(raw, orgMembers, pull.user?.login) : raw;
        if (source === "resource" && comments?.some((c) => /^\s*\[ABCC_REFUSE\]/i.test(c.body || "")))
          continue;
        if (!comments || members.isLoading || !!members.error) unknown.add(key);
        commentsByPr[key] = comments ?? [];
        if (source === "plugin")
          pluginReviewsByKey[key] = (detail ? detailReviews[key] : undefined) ?? entry?.reviews ?? [];
        const item = withSubmitterName({ ...pull, source }, reviewQueue.entries);
        pulls.push(item);
        if (source === "resource") resourcePulls.push(item);
        else pluginPulls.push(item);
      }
    }
    return { pulls, resourcePulls, pluginPulls, commentsByPr, pluginReviewsByKey, unknown };
  }, [
    resources.pulls,
    plugins.pulls,
    resources.timelines,
    plugins.timelines,
    queuePreview,
    reviewQueue.data,
    reviewQueue.entries,
    members.isLoading,
    members.error,
    orgMembers,
    detailComments,
    detailReviews,
    openNumber,
    openSource,
  ]);
  const resourceNumbers = resources.pulls.map((p) => p.number).slice(0, 500);
  const overview = useQuery({
    queryKey: ["reviewer-overview", actor?.id, resourceNumbers, refreshTick],
    queryFn: () => ReviewerApi.overview(resourceNumbers),
    enabled: !!actor && viewMode === "resource_list" && !!resourceNumbers.length,
    retry: false,
    gcTime: 0,
  });
  const reviewHints = new Map(overview.data?.map((c) => [c.pr, c]));
  const isInitialLoading =
    (!canReview && checkingPermission && !delegated.data?.invitation) ||
    (viewMode === "detail" && !detailPull && !detailError && (members.isLoading || delegated.isLoading)) ||
    (viewMode === "resource_list" && !resourcePulls.length && resources.loading && !queuePreview) ||
    (viewMode === "plugin_list" && !pluginPulls.length && plugins.loading) ||
    (viewMode === "detail" &&
      !(openSource === "resource" ? canReviewResource : canReviewPlugin) &&
      checkingPermission);
  const openKey =
    openNumber !== null ? reviewPullKeyOf(openSource, openNumber) : "";
  const listedPull =
    pulls.find(
      (pull) => pull.number === openNumber && pull.source === openSource,
    ) || null;
  // Never swap the SHA under an already rendered review when the queue refreshes.
  const openPull = useMemo(() =>
    detailPull?.number === openNumber && detailPull.source === openSource
      ? withSubmitterName(detailPull, reviewQueue.entries) : listedPull,
    [detailPull, openNumber, openSource, listedPull, reviewQueue.entries],
  );
  const openComments = openKey ? detailComments[openKey] ?? commentsByPr[openKey] ?? [] : [];
  const openCommits = openKey ? commitsByPr[openKey] ?? [] : [];
  const openLastCommitAt = useMemo(() => {
    let latestMs = 0;
    for (const c of openCommits) {
      const dateStr = c.commit?.committer?.date || c.commit?.author?.date;
      if (!dateStr) continue;
      const ms = Date.parse(dateStr);
      if (Number.isFinite(ms) && ms > latestMs) latestMs = ms;
    }
    return latestMs > 0 ? new Date(latestMs).toISOString() : null;
  }, [openCommits]);
  const openCaseDeferredAt =
    openSource === "resource" && openNumber !== null && openPull?.head.sha && actor
      ? queryClient.getQueryData<import("~/api/astrobox/reviewer").ReviewCase>(
          reviewerCaseKey(actor.id, openNumber, openPull.head.sha),
        )?.deferred?.at ?? reviewHints.get(openNumber)?.deferredAt ?? null
      : null;
  const openStatus: ReviewStatusResult =
    openSource === "plugin"
      ? {
          state: derivePluginReviewStatus(
            detailReviews[openKey] ?? pluginReviewsByKey[openKey] ?? [],
            orgMembers,
          ),
          items: [],
        }
      : deriveReviewStatus(openComments, {
          prAuthor: openPull?.user?.login,
          lastCommitAt: openLastCommitAt,
          deferredAt: openCaseDeferredAt,
        });
  const { statusByKey, implicitFollowUpByKey } = useMemo(() => {
    const map: Record<string, ReviewState> = {};
    const implicitMap: Record<string, boolean> = {};
    for (const pull of pulls) {
      const key = reviewPullKey(pull);
      if (unknown.has(key)) continue;
      if (pull.source === "plugin") {
        map[key] = derivePluginReviewStatus(pluginReviewsByKey[key] ?? [], orgMembers);
      } else {
        const hint = reviewHints.get(pull.number);
        const queueEntry = reviewQueue.available ? currentQueueEntry(pull, reviewQueue.entries) : undefined;
        const result = deriveReviewStatus(commentsByPr[key] ?? [], {
          prAuthor: pull.user?.login,
          lastCommitAt: queueEntry?.waitingSince ?? null,
          deferredAt: hint?.sha === pull.head.sha ? hint.deferredAt : null,
        });
        map[key] = result.state;
        if (result.implicitFollowUp) implicitMap[key] = true;
      }
    }
    return { statusByKey: map, implicitFollowUpByKey: implicitMap };
  }, [pulls, commentsByPr, pluginReviewsByKey, orgMembers, unknown, overview.data, reviewQueue.available, reviewQueue.entries]);
  const rollbackPreviews = useMemo(() => {
    if (!auditResourceId) return resourcePreviews;
    const needle = auditResourceId.trim().toLowerCase();
    return resourcePreviews.filter((preview) =>
      [preview.entry.id, preview.originalId, preview.request?.originalId].some(
        (value) => value?.trim().toLowerCase() === needle,
      ),
    );
  }, [auditResourceId, resourcePreviews]);

  const reviewModeForOpenPr =
    openSource === "plugin"
      ? "legacy"
      : publishMode === "staging" || hasSubmissionFiles(files)
        ? "staging"
        : "legacy";

  const repoFileChanges = useMemo(() => {
    if (openSource === "plugin") return [];
    if (files.length === 0 || resourcePreviews.length === 0) return [];
    if (reviewModeForOpenPr === "staging") {
      return resourcePreviews.map((preview) => {
        const oldEntry = preview.baseEntry;
        const isNew = !oldEntry || !oldEntry.repo_commit_hash;
        return {
          entryId: preview.entry.id,
          resourceName: preview.entry.name,
          isNew,
          owner: preview.entry.repo_owner,
          repo: preview.entry.repo_name,
          commitHash: preview.entry.repo_commit_hash || preview.ref,
          baseCommitHash: isNew ? undefined : oldEntry!.repo_commit_hash,
          manifest: preview.manifest,
        };
      });
    }
    const oldEntries = extractOldCatalogEntriesFromFiles(files);
    const oldById = new Map<string, CatalogEntry>();
    for (const entry of oldEntries) oldById.set(entry.id, entry);

    return resourcePreviews.map((preview) => {
      const oldEntry = oldById.get(preview.entry.id);
      const isNew = !oldEntry || !oldEntry.repo_commit_hash;
      return {
        entryId: preview.entry.id,
        resourceName: preview.entry.name,
        isNew,
        owner: preview.entry.repo_owner,
        repo: preview.entry.repo_name,
        commitHash: preview.entry.repo_commit_hash || preview.ref,
        baseCommitHash: isNew ? undefined : oldEntry!.repo_commit_hash,
        manifest: preview.manifest,
      };
    });
  }, [files, resourcePreviews, reviewModeForOpenPr, openSource]);

  /**
   * 同时读取评论时间线与 PR commits。commit 请求失败时回退旧缓存，
   * 不能因为它导致整个评论时间线加载失败；commitsFailed 会让下一次刷新重试。
   */
  const fetchTimelineBundle = async (
    source: ReviewSource,
    number: number,
    repo: GithubRepoRef,
    fallbackCommits: GithubPullCommit[] = [],
  ): Promise<{
    timeline: GithubIssueComment[];
    reviews: GithubPullReview[];
    commits: GithubPullCommit[];
    commitsFailed: boolean;
  }> => {
    const [timelineResult, commitsResult] = await Promise.all([
      source === "plugin"
        ? listPullRequestTimelineWithReviews(number, repo)
        : listPullRequestTimeline(number, repo).then((timeline) => ({
            timeline,
            reviews: [] as GithubPullReview[],
          })),
      listPullRequestCommits(number, repo).then(
        (commits) => ({ commits, failed: false }),
        () => ({ commits: fallbackCommits, failed: true }),
      ),
    ]);
    return {
      ...timelineResult,
      commits: commitsResult.commits,
      commitsFailed: commitsResult.failed,
    };
  };

  const loadPulls = async (force = false) => {
    await Promise.all([resources.refresh(force), plugins.refresh(force)]);
  };

  // A newly synchronized priority snapshot may contain new PRs, but the first
  // snapshot often arrives during page load and must not restart that same fetch.
  const lastSync = useRef(reviewQueue.data?.syncedAt);
  useEffect(() => {
    const syncedAt = reviewQueue.data?.syncedAt;
    const previous = lastSync.current;
    lastSync.current = syncedAt;
    if (previous && syncedAt && previous !== syncedAt && !openNumber && !resources.updating) {
      void resources.refresh();
    }
  }, [reviewQueue.data?.syncedAt]);

  const handleRefreshList = () => {
    if (members.error) void members.refetch();
    // 手动刷新强制重新拉取时间线，不受 updated_at 缓存影响。
    timelineCacheRef.current.clear();
    void loadPulls(true);
    if (reviewQueue.isEnabled) void reviewQueue.refetch();
    if (viewMode === "hub" && actor && env.id === "official") void dispatchHub.refetch();
    setRotate((prev) => prev + 360);
    setRefreshTick((prev) => prev + 1);
  };

  const returnToList = (source: ReviewSource = openSource) => {
    if (source === "plugin") {
      navigate("/resreview/plugins", { replace: true });
    } else if (dispatchMode) {
      navigate("/resreview", { replace: true });
    } else {
      navigate("/resreview/list", { replace: true });
    }
  };

  useEffect(() => {
    setCompletedDispatchAction(null);
  }, [openNumber, openSource, detailPull?.head.sha]);

  useEffect(() => {
    setDetailRefreshTick(0);
  }, [openNumber, openSource]);

  useEffect(() => {
    setSelectMode(false);
    setSelectedKeys(new Set());
  }, [viewMode]);
  /** 快速筛选接管审核状态：开启时清空抽屉里的单状态选择，避免叠加出空列表。 */
  const togglePendingOnly = (enabled: boolean) => {
    setPendingOnly(enabled);
    if (enabled) setStateFilter("all");
  };

  /**
   * 处理评论里携带的 REFUSE / CLOSE / REOPEN 标签副作用。
   * 回查模式只读取历史提交，不能因为历史标签再次改变 PR 状态。
   */
  const applyCommentTagActions = async (
    source: ReviewSource,
    number: number,
    comments: GithubIssueComment[],
  ) => {
    if (source !== "resource" || auditMode || !direct || actor) return;
    const repo = reviewRepoRef(source);
    const refuseComment = comments.find((comment) =>
      /^\s*\[ABCC_REFUSE\]/i.test(comment.body || ""),
    );
    if (refuseComment) {
      const fresh = await getPullRequest(number, repo);
      if (fresh.state === "open") {
        await closePullRequest(number, repo);
        toast.success(t("检测到 REFUSE 标签，PR 已关闭并拒绝。"));
        resources.removeClosed(number);
        returnToList("resource");
      }
      return;
    }
    // 同一 PR 可能同时存在 CLOSE 与 REOPEN 评论（例如关闭后又被创作者重开），
    // 只以最新一条标签为准，避免 CLOSE/REOPEN 互相触发形成循环。
    const latestAction = resolveLatestTagAction(comments);
    if (!latestAction) return;
    const fresh = await getPullRequest(number, repo);
    if (latestAction === "reopen") {
      if (fresh.state === "closed" && !fresh.merged_at) {
        await reopenPullRequest(number, repo);
        toast.success(t("检测到 REOPEN 标签，PR 已重新打开。"));
        await loadPulls();
      }
    } else if (fresh.state === "open") {
      await closePullRequest(number, repo);
      toast.success(t("检测到 CLOSE 标签，PR 已关闭。"));
      await loadPulls();
    }
  };

  /**
   * 只刷新评论时间线，不重新解析 PR 详情。
   *
   * 评论的增删改不会改变 PR 的文件列表与资源预览；若复用 loadDetail，它会先清空
   * files / resourcePreviews 再重新拉取，导致「资源信息」Tab 重置、自动检查
   * 因输入引用变化而整块重跑。这里沿用 loadDetail 的时间线缓存结构，只更新评论
   * 与 commit（commit 可能刚好在评论操作前后推送）。
   */
  const refreshTimeline = async (source: ReviewSource, number: number) => {
    const key = reviewPullKeyOf(source, number);
    const repo = reviewRepoRef(source);
    const pull =
      pulls.find(
        (item) => item.number === number && item.source === source,
      ) ??
      (detailPull?.number === number && detailPull.source === source
        ? detailPull
        : null);
    const previous = timelineCacheRef.current.get(key);
    timelineCacheRef.current.delete(key);

    const result = await fetchTimelineBundle(
      source,
      number,
      repo,
      previous?.commits,
    );
    timelineCacheRef.current.set(key, {
      updatedAt: pull?.updated_at || "",
      sha: pull?.head.sha ?? "",
      comments: result.timeline,
      reviews: result.reviews,
      commits: result.commits,
      commitsFailed: result.commitsFailed,
      fetchedAt: Date.now(),
    });
    setCommitsByPr((prev) => ({ ...prev, [key]: result.commits }));

    if (source === "plugin") {
      setCommentsByPr((prev) => ({ ...prev, [key]: result.timeline }));
      setPluginReviewsByKey((prev) => ({ ...prev, [key]: result.reviews }));
      return;
    }

    const nextComments = filterReviewTagComments(
      result.timeline,
      orgMembers,
      pull?.user?.login,
    );
    setCommentsByPr((prev) => ({ ...prev, [key]: nextComments }));
    await applyCommentTagActions(source, number, nextComments);
  };

  const prefetchCase = (pr: number, sha: string, staleTime = 0) => {
    if (!actor || auditMode) return;
    void queryClient.prefetchQuery({
      queryKey: reviewerCaseKey(actor.id, pr, sha),
      queryFn: () => readReviewerCase(actor, pr, sha),
      retry: false,
      gcTime: 30_000,
      staleTime,
    });
  };

  const loadDetail = async (source: ReviewSource, number: number) => {
    const callId = ++loadDetailRef.current;
    setLoadingDetail(true);
    setDetailError("");
    setAuditBaselineError("");
    setFiles([]);
    setResourcePreviews([]);
    const key = reviewPullKeyOf(source, number);
    const repo = reviewRepoRef(source);
    try {
      // Revalidate the open PR even when the list has a snapshot. Start independent
      // reads together, but never use the list SHA to enable review actions.
      const snapshot = dispatchMode && !auditMode && source === "resource" && actor
        ? dispatchCache.take(number) : undefined;
      const { pull, nextFiles, hit } = await readDispatchFiles(
        snapshot,
        () => getPullRequest(number, repo).then((fetched) => ({ ...fetched, source })),
        () => listPullRequestFiles(number, repo),
      );
      if (callId !== loadDetailRef.current) return;
      setDetailPull(pull);
      setFiles(nextFiles);
      if (source === "resource" && actor && !auditMode && pull.state === "open") {
        // Reuse a dispatch prefetch only if the live head still matches.
        prefetchCase(number, pull.head.sha, dispatchMode ? 10_000 : 0);
      }

      // 回查模式要还原 PR 合入前的目录状态；普通模式仍然看当前默认分支。
      const baselinePromise =
        auditMode && source === "resource" && pull
          ? loadCatalogRollbackBaseline(pull).catch((err) => {
              if (callId === loadDetailRef.current) {
                setAuditBaselineError(getErrorMessage(err));
              }
              return null;
            })
          : Promise.resolve(null);
      const updatedAt = pull?.updated_at || "";
      if (hit?.history && updatedAt && hit.pull.updated_at === updatedAt) {
        timelineCacheRef.current.set(key, {
          updatedAt, sha: pull.head.sha, comments: hit.history.timeline, reviews: [],
          commits: hit.history.commits, fetchedAt: hit.history.fetchedAt,
        });
      }
      const cachedTimeline = timelineCacheRef.current.get(key);
      // 列表里的 updated_at 可能已经过时；详情打开时超过 30 秒就重新拉取。
      const timelineFresh =
        cachedTimeline &&
        cachedTimeline.updatedAt === updatedAt && cachedTimeline.sha === pull.head.sha &&
        !cachedTimeline.commitsFailed &&
        Date.now() - cachedTimeline.fetchedAt < 30_000;
      const timelinePromise: Promise<{
        timeline: GithubIssueComment[];
        reviews: GithubPullReview[];
        commits: GithubPullCommit[];
      }> = timelineFresh
        ? Promise.resolve({
            timeline: cachedTimeline.comments,
            reviews: cachedTimeline.reviews,
            commits: cachedTimeline.commits ?? [],
          })
        : fetchTimelineBundle(source, number, repo, cachedTimeline?.commits).then(
            (result) => {
              if (callId !== loadDetailRef.current) return result;
              timelineCacheRef.current.set(key, {
                updatedAt,
                sha: pull.head.sha,
                comments: result.timeline,
                reviews: result.reviews,
                commits: result.commits,
                commitsFailed: result.commitsFailed,
                fetchedAt: Date.now(),
              });
              return result;
            },
          );
      const timelineReady = timelinePromise.then((timelineResult) => {
        if (callId !== loadDetailRef.current) return [];
        const nextComments =
          source === "plugin"
            ? timelineResult.timeline
            : filterReviewTagComments(
                timelineResult.timeline,
                orgMembers,
                pull?.user?.login,
              );
        // 文件列表与评论不依赖资源 manifest，先落状态：资源信息还在解析时，
        // 「改动文件」「改动历史」等标签页已经可以展示内容。
        setCommentsByPr((prev) => ({ ...prev, [key]: nextComments }));
        setCommitsByPr((prev) => ({ ...prev, [key]: timelineResult.commits }));
        if (source === "plugin") {
          setPluginReviewsByKey((prev) => ({
            ...prev,
            [key]: timelineResult.reviews,
          }));
        }
        return nextComments;
      });
      const previewsReady = async () => {
        const baseline = await baselinePromise;
        if (callId !== loadDetailRef.current) return;
        // 资源行解析完成一个就先展示一个，不必等全部 manifest 都返回。
        const reviewScope = source === "resource" && packageAccess !== undefined
          ? { pr: number, sha: pull.head.sha, canReadPackage: packageAccess }
          : undefined;
        const scoped = (preview: PrResourcePreview) => reviewScope ? { ...preview, reviewScope } : preview;
        if (hit?.previews) {
          setResourcePreviews(hit.previews.map(scoped));
          return;
        }
        const previewSlots: Array<PrResourcePreview | undefined> = [];
        const publishPreview = (preview: PrResourcePreview, index: number) => {
          if (callId !== loadDetailRef.current) return;
          previewSlots[index] = scoped(preview);
          setResourcePreviews(
            previewSlots.filter(
              (item): item is PrResourcePreview => Boolean(item),
            ),
          );
        };
        const readToken = getGithubReadToken() || "";
        const nextResourcePreviews =
          source === "resource" &&
          (publishMode === "staging" || hasSubmissionFiles(nextFiles))
            ? await loadStagingPrResourcePreviews(
                nextFiles,
                readToken,
                pull,
                auditMode
                  ? {
                      baseEntries: baseline?.entries ?? [],
                      allowDefaultBase: false,
                      onPreview: publishPreview,
                    }
                  : { onPreview: publishPreview },
              )
            : source === "resource"
              ? await loadPrResourcePreviews(
                  nextFiles,
                  readToken,
                  publishPreview,
                )
              : [];
        if (callId !== loadDetailRef.current) return;
        setResourcePreviews(nextResourcePreviews.map((preview, index) => previewSlots[index] ?? scoped(preview)));
      };
      const [nextComments] = await Promise.all([timelineReady, previewsReady()]);
      if (callId !== loadDetailRef.current) return;
      // 资源行已经就绪，先结束 loading 再执行标签副作用；图片等展示资源
      // 由 loadingDetail 关闭后再开始请求，避免和收尾请求抢带宽。
      setLoadingDetail(false);

      // 回查只读取历史提交，不能因为历史评论里的 REFUSE/CLOSE/REOPEN 标签
      // 再次改变 PR 状态；这些副作用只在普通资源审核模式执行。
      await applyCommentTagActions(source, number, nextComments);
    } catch (err) {
      if (callId === loadDetailRef.current) {
        const message = getErrorMessage(err);
        setDetailError(message);
        toast.error(message);
      }
    } finally {
      if (callId === loadDetailRef.current) {
        setLoadingDetail(false);
      }
    }
  };

  const canOpenDetail = openSource === "resource" ? canReviewResource : canReviewPlugin;
  useEffect(() => {
    setGeneralComment("");
    setReplyTarget(null);
    setEditingTarget(null);
    setNoticeDraft(null);
    setDetailError("");
    if (openNumber) {
      if (canOpenDetail && !members.isLoading && !delegated.isLoading) {
        void loadDetail(openSource, openNumber);
      }
    } else {
      loadDetailRef.current += 1;
      setDetailPull(null);
      setAuditBaselineError("");
      setFiles([]);
      setResourcePreviews([]);
      setLoadingDetail(false);
    }
    return () => { loadDetailRef.current += 1; };
  }, [openNumber, openSource, accountState.github?.token, publishMode, orgMembers, auditMode, canOpenDetail, members.isLoading, delegated.isLoading, actor?.id, actor?.level]);

  // 检测当前 PR 的审核通知（NEEDFIX / 关闭 / 拒绝）是否送达 AstroBox 信箱，
  // 结果按评论回填：送达状态与重发入口都挂在对应评论上，PR 概览不再单独展示。
  useEffect(() => {
    if (!openNumber || openSource !== "resource" || actor) {
      setCheckingNoticeStatus(false);
      setNoticeStatusByCommentId({});
      return;
    }
    const comments = detailComments[openKey] ?? [];
    const plan = buildCcNoticeCheckPlan(openNumber, comments);
    if (plan.targets.length === 0) {
      setNoticeStatusByCommentId({});
      return;
    }

    let cancelled = false;
    setCheckingNoticeStatus(true);
    void (async () => {
      try {
        const { userIds } = await resolveRecipientUserIds(
          resourcePreviews,
          getAstroboxToken(),
        );
        const statuses = await inspectCcNotices({
          prNumber: openNumber,
          userIds,
          targets: plan.targets,
        });
        if (cancelled) return;
        const byComment: Record<number, CcNoticeDeliveryStatus> = {};
        for (const [key, commentId] of Object.entries(
          plan.commentIdByKey,
        ) as [string, number][]) {
          const status = statuses.get(key);
          if (status) byComment[commentId] = status;
        }
        setNoticeStatusByCommentId(byComment);
      } catch {
        if (!cancelled) {
          setNoticeStatusByCommentId({});
        }
      } finally {
        if (!cancelled) setCheckingNoticeStatus(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    openNumber,
    openSource,
    openKey,
    detailComments,
    resourcePreviews,
    accountState.astrobox?.token,
    noticeStatusTick,
    actor?.id,
  ]);

  const activeListSource: ReviewSource =
    viewMode === "plugin_list" || (viewMode === "detail" && openSource === "plugin")
      ? "plugin"
      : "resource";

  const resourcePendingCount = useMemo(() => {
    if (!resourcePulls.length) return 0;
    let knownCount = 0;
    let pendingCount = 0;
    for (const pull of resourcePulls) {
      const key = reviewPullKey(pull);
      if (unknown.has(key)) continue;
      knownCount += 1;
      if (isPendingOnlyState(statusByKey[key])) pendingCount += 1;
    }
    return knownCount === 0 ? null : pendingCount;
  }, [resourcePulls, statusByKey, unknown]);

  const visiblePulls = useMemo(() => {
    const basePulls = activeListSource === "plugin" ? pluginPulls : resourcePulls;
    const list =
      activeListSource === "plugin"
        ? [...basePulls].sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""))
        : sortReviewQueue(basePulls, reviewQueue.entries, intelligentSort && reviewQueue.available);
    if (pendingOnly) {
      return list.filter((pull) =>
        !unknown.has(reviewPullKey(pull)) && isPendingOnlyState(statusByKey[reviewPullKey(pull)]),
      );
    }
    if (stateFilter === "all") return list;
    return list.filter((pull) => {
      const status = statusByKey[reviewPullKey(pull)];
      return status === stateFilter;
    });
  }, [activeListSource, pluginPulls, resourcePulls, stateFilter, pendingOnly, statusByKey, unknown, intelligentSort, reviewQueue.available, reviewQueue.entries]);

  useLayoutEffect(() => {
    if ((viewMode === "resource_list" || viewMode === "plugin_list") && visiblePulls.length && listRef.current && !restored.current && restore) {
      listRef.current.scrollTop = restore.top;
      restored.current = true;
      queryClient.removeQueries({ queryKey: ["review-list-position", accountKey, pathname], exact: true });
    }
  }, [viewMode, visiblePulls.length, restore, queryClient, accountKey, pathname]);

  const refreshDetail = () => {
    if (!openNumber) return;
    timelineCacheRef.current.delete(reviewPullKeyOf(openSource, openNumber));
    clearRuleCheckCache();
    resetPaidRatioCaches();
    void queryClient.invalidateQueries({ queryKey: authorQueryKey });
    if (actor) {
      void queryClient.invalidateQueries({
        queryKey: ["reviewer-case", actor.id, openNumber],
        // loadDetail revalidates once the current head is known.
        refetchType: "none",
      });
      void queryClient.invalidateQueries({ queryKey: ["reviewer-hub"] });
    }
    setDetailRefreshTick((prev) => prev + 1);
    setDetailRotate((prev) => prev + 360);
    void loadDetail(openSource, openNumber);
  };

  const deleteComment = async (comment: GithubIssueComment) => {
    if (!openNumber || !comment.id) return;
    const repo = reviewRepoRef(openSource);
    try {
      if (comment.pull_review_id) {
        await deletePullRequestReview(openNumber, comment.pull_review_id, repo);
      } else {
        await deletePullRequestComment(comment.id, repo);
      }
      await refreshTimeline(openSource, openNumber);
      toast.success(t("评论已删除"));
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const editComment = (comment: GithubIssueComment) => {
    if (openSource === "plugin") {
      setGeneralComment(comment.body || "");
      setEditingTarget({ comment });
      setNoticeDraft(null);
      setReplyTarget(null);
      return;
    }
    const parsed = parseReviewCommentBody(comment.body || "");
    setGeneralComment(parsed.content);
    const sentRecord =
      parsed.tagType === "NEEDFIX" && parsed.tagId && openNumber
        ? findSentCcNotice({
            subtype: "review-changes-requested",
            prNumber: openNumber,
            tagId: parsed.tagId,
          })
        : null;
    setEditingTarget({
      comment,
      ...(sentRecord
        ? {
            ccNotice: {
              bulkId: sentRecord.bulkId,
              title: sentRecord.payload.title,
              body: sentRecord.payload.body,
              tagId: parsed.tagId,
            },
          }
        : {}),
    });
    setNoticeDraft(
      sentRecord
        ? { enabled: true, title: sentRecord.payload.title, body: sentRecord.payload.body }
        : null,
    );
    setReplyTarget(null);
  };

  const submitComment = async (body: string) => {
    if (!openNumber || !body || submittingComment) return;
    const number = openNumber;
    const repo = reviewRepoRef(openSource);
    setSubmittingComment(true);
    try {
      if (openSource === "plugin") {
        if (editingTarget) {
          if (editingTarget.comment.pull_review_id) {
            await updatePullRequestReview(
              number,
              editingTarget.comment.pull_review_id,
              body,
              repo,
            );
          } else {
            await updatePullRequestComment(editingTarget.comment.id, body, repo);
          }
        } else {
          await createPullRequestComment(number, body, repo);
        }
        setGeneralComment("");
        setReplyTarget(null);
        setEditingTarget(null);
        await refreshTimeline("plugin", number);
        toast.success(editingTarget ? t("评论已更新") : t("评论已发送"));
        return;
      }

      const isNewNeedFix =
        !editingTarget && /^\s*\[ABCC_NEEDFIX/i.test(body.trim());
      if (editingTarget) {
        if (editingTarget.comment.pull_review_id) {
          await updatePullRequestReview(
            number,
            editingTarget.comment.pull_review_id,
            body,
            repo,
          );
        } else {
          await updatePullRequestComment(editingTarget.comment.id, body, repo);
        }
      } else if (isNewNeedFix) {
        await requestChangesPullRequest(number, body, repo);
      } else {
        await createPullRequestComment(number, body, repo);
      }
      setGeneralComment("");
      setReplyTarget(null);
      setEditingTarget(null);
      await refreshTimeline(openSource, number);
      let resentNotice = false;
      if (editingTarget?.ccNotice && noticeDraft?.enabled) {
        // 编辑的是 NEEDFIX 评论且此前已发送过审核通知：撤回旧通知后按草稿重发。
        const updated = parseReviewCommentBody(body);
        if (updated.tagType === "NEEDFIX" && updated.tagId) {
          // 传 userIds：本机没有发送记录时（换设备/清过缓存）也能从服务端
          // 恢复撤回句柄。撤回失败会抛出，外层 catch 提示并中止下面的重发，
          // 避免出现"旧的还在、新的又来一份"。
          const { userIds } = await resolveRecipientUserIds(
            resourcePreviews,
            getAstroboxToken(),
          );
          await revokeCcNotice({
            subtype: "review-changes-requested",
            prNumber: number,
            tagId: editingTarget.ccNotice.tagId,
            userIds,
          });
          void notifyCc({
            subtype: "review-changes-requested",
            prNumber: number,
            tagId: updated.tagId,
            content: updated.content,
            titleOverride: noticeDraft.title,
            bodyOverride: noticeDraft.body,
          });
          resentNotice = true;
        }
        setNoticeDraft(null);
      }
      if (isNewNeedFix) {
        const parsed = parseReviewCommentBody(body);
        void notifyCc({
          subtype: "review-changes-requested",
          prNumber: number,
          tagId: parsed.tagId || undefined,
          content: parsed.content,
        });
      }
      toast.success(
        editingTarget
          ? resentNotice
            ? t("评论已更新，审核通知已撤回重发")
            : t("评论已更新")
          : isNewNeedFix
            ? t("评论已发送，PR 已标记为需要修改")
            : t("评论已发送"),
      );
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSubmittingComment(false);
    }
  };

  const approve = async () => {
    if (!openNumber || approving) return;
    const number = openNumber;
    const repo = reviewRepoRef(openSource);
    setApproving(true);
    try {
      await approvePullRequest(number, undefined, repo);
      toast.success(t("已提交 GitHub approve"), { duration: 4000 });
      timelineCacheRef.current.delete(reviewPullKeyOf(openSource, number));
      void loadDetail(openSource, number).catch(() => {
        // 刷新时间线失败不影响 approve 已成功的提示。
      });
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setApproving(false);
    }
  };

  const merge = async () => {
    if (!openNumber || merging) return;
    const number = openNumber;
    const repo = reviewRepoRef(openSource);
    setMerging(true);
    try {
      if (!openPull?.head.sha) throw new Error("请先重新加载投稿");
      await mergePullRequest(number, repo, { sha: openPull.head.sha });
      // staging 提交协议 request.json 直接带 mode；legacy 退回用目录旧条目启发式。
      // delete 也走同一列表，但不能按 create 通知服务端。
      const protocolModes = resourcePreviews
        .map((preview) => preview.request?.mode)
        .filter(
          (mode): mode is "create" | "edit" | "delete" =>
            mode === "create" || mode === "edit" || mode === "delete",
        );
      const isCreateMode =
        protocolModes.length > 0
          ? protocolModes.every((mode) => mode === "create")
          : repoFileChanges.length === 0 ||
            repoFileChanges.every((change) => change.isNew);
      void notifyCc({
        subtype: "review-approved",
        prNumber: number,
        createMode: isCreateMode,
      });
      toast.success(t("PR 已合入，仓库 Action 将自动应用资源请求。"), { duration: 4000 });
      resources.removeClosed(number);
      if (openNumber === number) {
        returnToList("resource");
      }
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setMerging(false);
    }
  };

  const rollback = async () => {
    if (!openPull || rollingBack) return;
    if (rollbackPreviews.length === 0) {
      toast.error(
        auditResourceId
          ? `当前 PR 未包含资源 ID「${auditResourceId}」，无法回退。`
          : ccT("没有解析到可回退的资源行。"),
      );
      return;
    }
    setRollingBack(true);
    try {
      const result = await rollbackCatalogRowsForPr({
        pull: openPull,
        previews: rollbackPreviews,
        resourceId: auditResourceId ?? undefined,
      });
      if (result.plan.changes.length === 0) {
        toast.message(t("目录已处于回退后的状态，无需写入。"));
      } else {
        toast.success(
          t("已回退 {1} 个资源行", [result.plan.changes.length]),
          {
            description: result.commitUrl || undefined,
            duration: 6000,
          },
        );
      }
      if (openNumber) {
        timelineCacheRef.current.delete(
          reviewPullKeyOf("resource", openNumber),
        );
        await loadDetail("resource", openNumber);
      }
    } catch (err) {
      toast.error(getErrorMessage(err), { duration: 8000 });
    } finally {
      setRollingBack(false);
    }
  };

  const openAuditPull = (number: number, resourceId?: string) => {
    const nextResourceId = resourceId?.trim() || null;
    const sameAuditTarget =
      auditMode &&
      number === openNumber &&
      nextResourceId === auditResourceId;
    const params = new URLSearchParams({
      pr: String(number),
      audit: "1",
    });
    if (nextResourceId) params.set("resource", nextResourceId);
    setAuditDialogOpen(false);

    // 同一个 PR 再查一次时 URL 不变，路由 effect 不会重跑；显式重新加载。
    if (sameAuditTarget) {
      setDetailError("");
      setResourcePreviews([]);
      timelineCacheRef.current.delete(reviewPullKeyOf("resource", number));
      void loadDetail("resource", number);
      return;
    }
    navigate(`/resreview/detail?${params.toString()}`);
  };

  // 批准与合入合并为单一步骤：先提交 GitHub Approve，成功后再执行合入。
  // GitHub 不允许批准自己的 PR（返回 422），此类情况跳过批准直接合入。
  const approveAndMerge = async () => {
    if (!openNumber || approving || merging) return;
    const number = openNumber;
    const repo = reviewRepoRef(openSource);
    const token = accountState.github?.token || "";
    const myLogin = accountState.github?.username?.trim().toLowerCase() ?? "";
    const authorLogin = openPull?.user?.login?.trim().toLowerCase() ?? "";
    const isOwnPull = Boolean(myLogin && authorLogin && myLogin === authorLogin);

    // 插件 PR：prepare 只分析 index.txt 冲突，不修改作者分支；approve 之后
    // 再在官方仓库侧生成双父合并提交，避免写作者 fork 时 404，也不会触发
    // “Dismiss stale approvals”。
    if (openSource === "plugin") {
      setMerging(true);
      try {
        const prepared = await preparePluginPullRequestForMerge({
          number,
          repo,
          token,
        });
        let skippedApprove = isOwnPull;
        if (!isOwnPull) {
          setApproving(true);
          let approved = false;
          try {
            await approvePullRequest(number, undefined, repo);
            approved = true;
          } catch (err) {
            if (isSelfApproveError(err)) {
              approved = true;
              skippedApprove = true;
            } else {
              toast.error(getErrorMessage(err));
            }
          } finally {
            setApproving(false);
          }
          if (!approved) return;
        }
        if (skippedApprove) {
          toast.message(t("当前合入本人 PR，已跳过 approve"));
        }
        const result = await mergePreparedPluginPullRequest({
          number,
          repo,
          token,
          prepared,
        });
        toast.success(
          result.resolved
            ? t("PR 已合入，已自动解决 index.txt 冲突（追加 {1} 行）", [result.appendedLines.length])
            : t("PR 已合入"),
          { duration: 4000 },
        );
        plugins.removeClosed(number);
        returnToList("plugin");
      } catch (err) {
        toast.error(getErrorMessage(err));
      } finally {
        setMerging(false);
        setApproving(false);
      }
      return;
    }

    let skippedApprove = isOwnPull;
    if (!isOwnPull) {
      setApproving(true);
      let approved = false;
      try {
        await approvePullRequest(number, undefined, repo);
        approved = true;
      } catch (err) {
        // 兜底：即便未能预先识别作者身份，只要 GitHub 明确因「不能批准自己的 PR」
        // 而拒绝，也跳过批准继续合入，而不是中断整个流程。
        if (isSelfApproveError(err)) {
          approved = true;
          skippedApprove = true;
        } else {
          toast.error(getErrorMessage(err));
        }
      } finally {
        setApproving(false);
      }
      if (!approved) return;
      timelineCacheRef.current.delete(reviewPullKeyOf(openSource, number));
    }
    if (skippedApprove) {
      toast.message(t("当前合入本人 PR，已跳过 approve"));
    }
    await merge();
  };

  const closePr = async (reason: string) => {
    if (!openNumber || closing) return;
    const number = openNumber;
    const repo = reviewRepoRef(openSource);
    setClosing(true);
    let closed = false;
    try {
      if (openSource === "plugin") {
        await createPullRequestComment(
          number,
          reason || t("该插件提交已被审核成员关闭。"),
          repo,
        );
      }

      await closePullRequest(number, repo);
      closed = true;
      timelineCacheRef.current.delete(reviewPullKeyOf(openSource, number));

      if (openSource === "plugin") {
        toast.success(t("PR 已关闭，并已记录普通评论。"));
      } else {
        const commentBody = reason
          ? `[ABCC_CLOSE] ${reason}`
          : t("[ABCC_CLOSE] 该 PR 已由审核成员关闭。");
        try {
          await createPullRequestComment(number, commentBody, repo);
          toast.success(t("PR 已关闭，并已记录 CLOSE 标签评论。"));
        } catch (commentErr) {
          // PR 已经关闭，评论失败只提示；不能停留在仍可重复关闭的详情页。
          toast.error(
            `PR 已关闭，但关闭原因评论写入失败：${getErrorMessage(commentErr)}`,
          );
        }
        void notifyCc({
          subtype: "review-closed",
          prNumber: number,
          content: reason,
          senderNote: reason,
        });
      }
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      if (closed) {
        // 先移除确认关闭的项目，列表页重新挂载时统一核对服务器状态。
        (openSource === "plugin" ? plugins : resources).removeClosed(number);
        if (openNumber === number) {
          returnToList(openSource);
        }
      }
      setClosing(false);
    }
  };

  /** 插件 PR：提交 GitHub REQUEST_CHANGES review，不使用 ABCC 标签。 */
  const requestPluginChanges = async (body: string) => {
    if (!openNumber || openSource !== "plugin" || requestingChanges) return;
    const number = openNumber;
    const repo = reviewRepoRef("plugin");
    setRequestingChanges(true);
    try {
      await requestChangesPullRequest(number, body, repo);
      toast.success(t("已提交 GitHub 要求修改"));
      // REQUEST_CHANGES 只新增 review 评论，不影响 PR 文件列表；只刷新时间线，
      // 避免「插件信息」与「自动检查」两个 Tab 被重置重跑。
      await refreshTimeline("plugin", number);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setRequestingChanges(false);
    }
  };

  const refusePr = async (reason: string) => {
    if (!openNumber || refusing) return;
    const number = openNumber;
    const repo = reviewRepoRef(openSource);
    setRefusing(true);
    try {
      await closePullRequest(number, repo);
      const commentBody = reason
        ? `[ABCC_REFUSE] ${reason}`
        : t("[ABCC_REFUSE] 该 PR 已被审核成员拒绝。");
      await createPullRequestComment(number, commentBody, repo);
      void notifyCc({
        subtype: "review-refused",
        prNumber: number,
        content: reason,
        senderNote: reason,
      });
      toast.success(t("PR 已拒绝，不再显示在审核列表中。"));
      resources.removeClosed(number);
      returnToList("resource");
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setRefusing(false);
    }
  };

  const sendNoticeForPreviews = async (
    params: {
      subtype: CcNoticeSubtype;
      prNumber: number;
      tagId?: string;
      content?: string;
      senderNote?: string;
      createMode?: boolean;
      titleOverride?: string;
      bodyOverride?: string;
      force?: boolean;
    },
    previews: PrResourcePreview[],
  ): Promise<{
    status: "sent" | "skipped" | "queued";
    payload?: CcNoticePayload;
  }> => {
    const { userIds, resourceName, resourceId } = await resolveRecipientUserIds(
      previews,
      getAstroboxToken(),
    );
    // 作者没有在 manifest 里声明绑定 AstroBox 账号，或按名称匹配不到账号，
    // 通知压根发不出去，单独返回 skipped 供调用方提示，不要和发送失败混淆。
    if (userIds.length === 0) return { status: "skipped" };
    const payload: CcNoticePayload = {
      subtype: params.subtype,
      tagId: params.tagId,
      content: params.content,
      senderNote: params.senderNote,
      prNumber: params.prNumber,
      prUrl: buildPrUrl(params.prNumber),
      resourceId: resourceId || undefined,
      resourceName: resourceName || undefined,
      deepLink: `/resreview?pr=${params.prNumber}`,
      userIds,
      title:
        params.titleOverride?.trim() ||
        (params.subtype === "review-approved"
          ? params.createMode === false
            ? t("《{1}》资源更新已通过审核", [resourceName])
            : CC_NOTICE_TITLES["review-approved"](resourceName)
          : CC_NOTICE_TITLES[params.subtype](resourceName)),
      body:
        params.bodyOverride?.trim() ||
        (params.subtype === "review-approved"
          ? t("您的《{1}》资源提交已通过审核并加入官方源索引，随后可于 AstroBox 刷新查看。", [resourceName])
          : params.content?.trim() ||
            params.senderNote?.trim() ||
            CC_NOTICE_BODIES[params.subtype]),
    };
    await sendCcNotice(payload, { force: params.force });
    // 不看 sendCcNotice 的布尔值：它把「幂等命中（已发过）」和「发送失败」都返回 false，
    // 必须读落盘记录才能区分「已送达」与「已入待补发队列」。
    const outcome = getCcNoticeOutcome({
      subtype: params.subtype,
      prNumber: params.prNumber,
      tagId: params.tagId,
    });
    return { status: outcome === "sent" ? "sent" : "queued", payload };
  };

  const notifyCc = async (params: {
    subtype: CcNoticeSubtype;
    prNumber: number;
    tagId?: string;
    content?: string;
    senderNote?: string;
    createMode?: boolean;
    titleOverride?: string;
    bodyOverride?: string;
    force?: boolean;
  }): Promise<CcNoticeSendResult> => {
    // 插件 PR 没有 ABCC 账号绑定字段，不发送 AstroBox 信箱通知。
    if (openSource === "plugin") return "skipped";
    const { status } = await sendNoticeForPreviews(params, resourcePreviews);
    if (status === "skipped") return "skipped";
    return status === "sent" ? "sent" : "failed";
  };

  const retryCcNoticeFor = async (params: {
    subtype: CcNoticeSubtype;
    tagId?: string;
    content?: string;
    senderNote?: string;
  }) => {
    if (!openNumber) return;
    const result = await notifyCc({
      subtype: params.subtype,
      prNumber: openNumber,
      tagId: params.tagId,
      content: params.content,
      senderNote: params.senderNote,
      force: true,
    });
    if (result === "sent") {
      toast.success(t("AstroBox 信箱通知已重新发送"));
      setNoticeStatusTick((prev) => prev + 1);
      return;
    }
    if (result === "skipped") {
      toast.error(ccT("未找到收件人，请确认作者已在 manifest 中绑定 AstroBox 账号"));
      return;
    }
    toast.error(ccT("重新发送失败，请稍后重试"));
  };

  const retryCcNotice = async (comment: GithubIssueComment) => {
    if (openSource !== "resource") {
      toast.error(ccT("插件 PR 没有关联的 AstroBox 信箱通知"));
      return;
    }
    const parsed = parseReviewCommentBody(comment.body || "");
    if (parsed.tagType === "NEEDFIX" && parsed.tagId) {
      await retryCcNoticeFor({
        subtype: "review-changes-requested",
        tagId: parsed.tagId,
        content: parsed.content,
      });
      return;
    }
    if (parsed.tagType === "CLOSE" || parsed.tagType === "REFUSE") {
      await retryCcNoticeFor({
        subtype: parsed.tagType === "CLOSE" ? "review-closed" : "review-refused",
        content: parsed.content,
        senderNote: parsed.content,
      });
      return;
    }
    toast.error(ccT("该评论没有对应的 AstroBox 信箱通知"));
  };

  const enterSelectMode = () => {
    setSelectMode(true);
    setSelectedKeys(new Set());
  };

  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedKeys(new Set());
    setBulkCloseReason("");
  };

  const toggleSelect = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  // 批量为每个资源 PR 加载 files + 预览，用于解析 AstroBox 收件人（与详情页同一套逻辑）。
  const loadPreviewsForBatch = async (
    number: number,
    pull: GithubPullRequest,
  ): Promise<PrResourcePreview[]> => {
    const token = getGithubReadToken() || "";
    const nextFiles = await listPullRequestFiles(
      number,
      reviewRepoRef("resource"),
    );
    return publishMode === "staging" || hasSubmissionFiles(nextFiles)
      ? loadStagingPrResourcePreviews(nextFiles, token, pull)
      : loadPrResourcePreviews(nextFiles, token);
  };

  const bulkClose = async (reason: string) => {
    if (bulkClosing) return;
    // 选中是显式动作，即便之后切换了状态筛选也要照常关闭，故基于 pulls 而非 visiblePulls。
    const targets = pulls.filter((pull) =>
      selectedKeys.has(reviewPullKey(pull)),
    );
    if (targets.length === 0) return;
    setBulkClosing(true);
    setBulkProgress({ done: 0, total: targets.length });

    const newFailures: CcNoticeFailure[] = [];
    const closeErrors: Array<{ source: ReviewSource; number: number }> = [];
    let closedCount = 0;
    let skippedCount = 0;
    let noticeErrorCount = 0;

    try {
      await runWithConcurrency(targets, 3, async (pull) => {
        const number = pull.number;
        const repo = reviewRepoRef(pull.source);
        try {
          // 关闭前复查状态：跨设备/并发场景下已被关闭的 PR 直接跳过，避免重复评论。
          const fresh = await getPullRequest(number, repo);
          if (fresh.state !== "open") {
            skippedCount += 1;
            return;
          }
          await closePullRequest(number, repo);
          if (pull.source === "plugin") {
            await createPullRequestComment(
              number,
              reason || t("该插件提交已被审核成员关闭。"),
              repo,
            );
            closedCount += 1;
            return;
          }
          const commentBody = reason
            ? `[ABCC_CLOSE] ${reason}`
            : t("[ABCC_CLOSE] 该 PR 已由审核成员关闭。");
          await createPullRequestComment(number, commentBody, repo);
          closedCount += 1;

          // PR 已关闭成功后，通知失败不应算作「关闭失败」，单独捕获。
          try {
            const previews = await loadPreviewsForBatch(number, fresh);
            const { status, payload } = await sendNoticeForPreviews(
              {
                subtype: "review-closed",
                prNumber: number,
                content: reason,
                senderNote: reason,
              },
              previews,
            );
            // 作者未绑定账号（skipped）按通过处理；只有入待补发队列才算失败。
            if (status === "queued" && payload) {
              newFailures.push({
                subtype: "review-closed",
                prNumber: number,
                title: pull.title,
                error: t("AstroBox 信箱通知发送失败，可重试补发。"),
                payload,
                failedAt: new Date().toISOString(),
              });
            }
          } catch (noticeErr) {
            noticeErrorCount += 1;
            console.error("批量关闭通知发送异常", number, noticeErr);
          }
        } catch (err) {
          closeErrors.push({ source: pull.source, number });
          console.error("批量关闭 PR 失败", number, err);
        } finally {
          setBulkProgress((prev) => ({ ...prev, done: prev.done + 1 }));
        }
      });

      if (newFailures.length > 0) {
        addCcNoticeFailures(newFailures);
        setBatchFailures(loadCcNoticeFailures());
      }
      await loadPulls();
      exitSelectMode();

      if (closedCount > 0) {
        toast.success(
          newFailures.length > 0
            ? t("已关闭 {1} 个 PR，{2} 条通知发送失败", [closedCount, newFailures.length])
            : t("已关闭 {1} 个 PR", [closedCount]),
          { duration: 4000 },
        );
      }
      if (skippedCount > 0) {
        toast.message(t("{1} 个 PR 已是关闭状态，已跳过", [skippedCount]));
      }
      if (noticeErrorCount > 0) {
        toast.error(`${noticeErrorCount} 条通知发送异常，请检查网络或稍后重试`);
      }
      if (closeErrors.length > 0) {
        toast.error(
          `有 ${closeErrors.length} 个 PR 关闭失败：${closeErrors
            .map((item) => `${item.source === "plugin" ? "插件 " : ""}#${item.number}`)
            .join("、")}`,
        );
      }
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setBulkClosing(false);
      setBulkCloseDialogOpen(false);
      setBulkProgress({ done: 0, total: 0 });
    }
  };

  const ignoreBatchFailure = (item: CcNoticeFailure) => {
    removeCcNoticeFailure(item);
    setBatchFailures(loadCcNoticeFailures());
  };

  const ignoreAllBatchFailures = () => {
    clearCcNoticeFailures();
    setBatchFailures([]);
    setFailuresDrawerOpen(false);
  };

  const retryBatchFailure = async (item: CcNoticeFailure) => {
    const key = { subtype: item.subtype, prNumber: item.prNumber };
    setRetryingNumbers((prev) => new Set(prev).add(item.prNumber));
    try {
      // 先复查一手记录：之前是假阳性（其实已发/已被队列补发成功）的直接移出，不重发。
      const before = getCcNoticeOutcome({ ...key, tagId: item.payload.tagId });
      if (before !== "sent") {
        await sendCcNotice(item.payload, { force: true });
      }
      const after = getCcNoticeOutcome({ ...key, tagId: item.payload.tagId });
      if (after === "sent") {
        removeCcNoticeFailure(item);
        setBatchFailures(loadCcNoticeFailures());
        toast.success(t("#{1} 关闭通知已发送", [item.prNumber]));
      } else {
        toast.error(`#${item.prNumber} 通知发送失败，请稍后重试`);
      }
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setRetryingNumbers((prev) => {
        const next = new Set(prev);
        next.delete(item.prNumber);
        return next;
      });
    }
  };

  const topbarActions = null;
  const rollbackDisabledReason = !openPull
    ? t("PR 尚未加载完成。")
    : !openPull.merged_at
      ? t("仅已合入的 PR 支持回退。")
      : loadingDetail
        ? t("正在解析资源行。")
        : rollbackPreviews.length === 0
          ? auditResourceId
            ? t("当前 PR 未包含资源 ID「{1}」。", [auditResourceId])
            : t("没有解析到可回退的资源行。")
          : "";
  const rollbackTargetLabel = auditResourceId
    ? t("回退该资源")
    : rollbackPreviews.length > 1
      ? t("回退全部")
      : t("回退");
  const rollbackScopeLabel = auditResourceId
    ? t("资源 ID {1}", [auditResourceId])
    : t("{1} 个资源行", [rollbackPreviews.length]);
  const showDetailError = Boolean(openNumber && !loadingDetail && detailError);

  useLayoutEffect(() => {
    setHeaderActions(topbarActions);
    return () => setHeaderActions(null);
  }, [setHeaderActions, stateFilter, loadingPulls, rotate, openNumber, loadingDetail, detailRotate]);

  if (!accountState.github?.token) {
    return <ReviewAccessMessage title={t("PR审核")} text={t("请先在侧边栏登录 GitHub 账号。")} />;
  }

  if (isInitialLoading) {
    return <PRReviewPageSkeleton />;
  }

  if (env.id==="official" && accountState.astrobox?.token && delegated.data?.invitation && !delegated.error) {
    return <ReviewInvitation invite={delegated.data.invitation} onDone={()=>void delegated.refetch()}/>;
  }

  const hasCurrentRouteAccess =
    viewMode === "detail"
      ? openSource === "resource"
        ? canReviewResource
        : canReviewPlugin
      : viewMode === "resource_list"
        ? canReviewResource
        : viewMode === "plugin_list"
          ? canReviewPlugin
          : canReview;

  if (!canReview || !hasCurrentRouteAccess) {
    return (
      <ReviewAccessMessage
        title={t("PR审核")}
        text={t("请登录有审核资格的 AstroBox 账号，或使用有 {1}/{2} 或 {3}/{4} 管理权限的 GitHub 账号。{5}", [env.owner, env.repoName, NG_PLUGIN_REPO_CONFIG.owner, NG_PLUGIN_REPO_CONFIG.name, permissionError ? ` ${permissionError}` : ""])}
      />
    );
  }

  const handleSelectPull = (pull: ReviewPullRequest) => {
    if (listRef.current && (viewMode === "resource_list" || viewMode === "plugin_list")) {
      queryClient.setQueryData(["review-list-position", accountKey, pathname], {
        state: stateFilter,
        sort: intelligentSort,
        top: listRef.current.scrollTop,
      });
    }
    const params = new URLSearchParams({ pr: String(pull.number) });
    if (pull.source === "plugin") params.set("source", "plugin");
    navigate(`/resreview/detail?${params.toString()}`);
  };

  const handleSelectSidebar = (pull: ReviewPullRequest) => {
    handleSelectPull(pull);
  };

  const handleOpenDispatchedPr = (pr: number, sha: string) => {
    // Start the server check before mounting the detail route and loading GitHub files.
    dispatchCache.claim(pr, sha);
    prefetchCase(pr, sha);
    setCompletedDispatchAction(null);
    navigate(`/resreview/detail?pr=${pr}&dispatch=1`);
  };

  const handleOpenResourcePr = (pr: number) => {
    setCompletedDispatchAction(null);
    navigate(`/resreview/detail?pr=${pr}`);
  };

  const isPluginList = viewMode === "plugin_list";
  const canBulkManageCurrentList = isPluginList ? canReviewPlugin : direct && !actor;
  const activeListError = isPluginList ? plugins.error : resources.error;
  const activeUnknownCount = (isPluginList ? pluginPulls : resourcePulls).filter((p) =>
    unknown.has(reviewPullKey(p)),
  ).length;
  const showDispatchBanner =
    viewMode === "detail" &&
    openSource === "resource" &&
    env.id === "official" &&
    !auditMode &&
    !!actor &&
    !!openPull &&
    openPull.state === "open" &&
    !!openPull.head.sha;

  return (
    <div className="relative h-full overflow-hidden">
      <AnimatePresence mode="popLayout">
        {viewMode === "detail" ? (
          <motion.div
            key="workbench"
            className="absolute inset-0 px-2 pb-3"
          >
            {showDetailError ? (
              <div className="grid h-full place-items-center px-4">
                <div className="w-full max-w-lg rounded-[14px] border border-red-400/20 bg-nav-item p-5 text-center">
                  <WarningCircle
                    size={28}
                    weight="duotone"
                    className="mx-auto text-red-300"
                  />
                  <h2 className="mt-2 text-lg font-semibold text-white">
                    {t("无法打开 PR #")}{openNumber}
                  </h2>
                  <p className="mt-2 break-words text-sm text-white/60">
                    {detailError}
                  </p>
                  <div className="mt-4 flex flex-wrap justify-center gap-2">
                    <Button variant="soft" color="gray" onClick={refreshDetail}>
                      {t("重试")}</Button>
                    <Button
                      variant="soft"
                      color="gray"
                      onClick={() => returnToList(openSource)}
                    >
                      <ArrowLeft size={15} />
                      {dispatchMode ? t("返回派单大厅") : t("返回审核列表")}</Button>
                    {auditMode && (
                      <Button onClick={() => setAuditDialogOpen(true)}>
                        {t("重新回查")}</Button>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <LayoutGroup>
                <PullRequestReviewWorkspace
                  reviewer={actor ?? undefined}
                  allowDirect={direct}
                  detailReady={!detailError && detailPull?.number === openNumber && detailPull?.source === openSource}
                  detailRefreshTick={detailRefreshTick}
                  onRefreshDetail={refreshDetail}
                  topBanner={
                    showDispatchBanner && actor && openPull ? (
                      <DispatchBanner
                        key={`${actor.id}:${openNumber}:${openPull.head.sha}`}
                        ref={dispatchBanner}
                        actor={actor}
                        pr={openNumber!}
                        sha={openPull.head.sha}
                        dispatchMode={dispatchMode}
                        completedAction={completedDispatchAction}
                        onClaimNext={handleOpenDispatchedPr}
                        onExitHub={() => navigate("/resreview", { replace: true })}
                      />
                    ) : undefined
                  }
                  onClaimAfterChanges={dispatchMode && showDispatchBanner
                    ? (pr, sha) => dispatchBanner.current?.afterChanges(pr, sha) : undefined}
                  preloadStatus={
                    dispatchMode && showDispatchBanner && actor && actor.level !== "trial" && openPull &&
                    detailPull?.number === openNumber && (
                      <DispatchPreloadBar
                        key={`${actor.id}:${openNumber}:${openPull.head.sha}`}
                        cache={dispatchCache}
                        astroboxToken={accountState.astrobox?.token}
                        packageAccess={packageAccess}
                        actor={actor}
                        pr={openPull.number}
                        sha={openPull.head.sha}
                        desktop={isDesktop}
                        staging={publishMode === "staging"}
                        ready={!loadingDetail && !detailError}
                        login={accountState.github?.username}
                        items={reviewQueue.available ? reviewQueue.data?.items : undefined}
                        unavailable={[
                          ...(dispatchHub.data?.activeReviews ?? []).map(item => item.pr),
                          ...(dispatchHub.data?.polls ?? []).map(item => item.pr),
                        ]}
                      />
                    )
                  }
                  onCaseActionDone={(action) => {
                    if (dispatchMode || openSource === "resource") {
                      setCompletedDispatchAction(action);
                    }
                  }}
                  onChildPrClosed={(childPrNumber, meta) => {
                    resources.removeClosed(childPrNumber);
                    void notifyCc({
                      subtype: "review-approved",
                      prNumber: childPrNumber,
                      createMode: meta?.createMode,
                    });
                  }}
                  isDesktop={isDesktop}
                  auditMode={auditMode}
                  auditBaselineError={auditBaselineError}
                  showSwitcher={!auditMode && !dispatchMode}
                  focusResourceId={auditResourceId}
                  pulls={visiblePulls}
                  openKey={openKey}
                  openNumber={openNumber!}
                  openPull={openPull}
                  openComments={openComments}
                  openCommits={openCommits}
                  openStatus={openStatus}
                  statusByKey={statusByKey}
                  files={files}
                  resourcePreviews={resourcePreviews}
                  repoFileChanges={repoFileChanges}
                  loadingDetail={loadingDetail || detailPull?.number!==openNumber || detailPull?.source!==openSource}
                  loadingPulls={loadingPulls}
                  generalComment={generalComment}
                  replyTarget={replyTarget}
                  editingTarget={editingTarget}
                  isSwitcherCollapsed={isWorkbenchSidebarCollapsed}
                  submittingComment={submittingComment}
                  approving={approving}
                  merging={merging}
                  closing={closing}
                  refusing={refusing}
                  requestingChanges={requestingChanges}
                  rollingBack={rollingBack}
                  canRollback={!rollbackDisabledReason}
                  rollbackDisabledReason={rollbackDisabledReason}
                  rollbackTargetLabel={rollbackTargetLabel}
                  rollbackScopeLabel={rollbackScopeLabel}
                  canMerge={
                    openSource === "plugin" ||
                    reviewModeForOpenPr === "staging"
                  }
                  onToggleSwitcher={() => setIsWorkbenchSidebarCollapsed((prev) => !prev)}
                  onSelectPull={handleSelectSidebar}
                  onRefreshList={handleRefreshList}
                  onGeneralCommentChange={setGeneralComment}
                  onSubmitComment={submitComment}
                  onReply={(comment) => { setReplyTarget({ comment }); setEditingTarget(null); }}
                  onCancelReply={() => setReplyTarget(null)}
                  onCancelEdit={() => { setEditingTarget(null); setNoticeDraft(null); }}
                  onDeleteComment={deleteComment}
                  onEditComment={editComment}
                  onRetryNotice={retryCcNotice}
                  noticeStatusByCommentId={noticeStatusByCommentId}
                  checkingNoticeStatus={checkingNoticeStatus}
                  noticeDraft={noticeDraft}
                  onNoticeDraftChange={setNoticeDraft}
                  onApprove={approve}
                  onApproveAndMerge={approveAndMerge}
                  onRequestChanges={requestPluginChanges}
                  onClose={closePr}
                  onRefuse={refusePr}
                  onRollback={rollback}
                />
              </LayoutGroup>
            )}
          </motion.div>
        ) : viewMode === "hub" ? (
          <motion.div
            key="hub"
            className="absolute inset-0"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.22, 0.61, 0.36, 1] }}
          >
            <ReviewDispatchHub
              envOwner={env.owner}
              envRepoName={env.repoName}
              isOfficialEnv={env.id === "official"}
              actor={actor ?? null}
              canReviewResource={canReviewResource}
              canReviewPlugin={canReviewPlugin}
              resourceCount={resourcePulls.length}
              resourcePendingCount={resourcePendingCount}
              resourceLoading={resources.loading && !queuePreview}
              pluginCount={pluginPulls.length}
              pluginLoading={plugins.loading}
              hub={dispatchHub.data}
              reviewsExpanded={reviewsExpanded}
              onToggleReviews={() => {
                setReviewsExpanded(!reviewsExpanded);
                if (!reviewsExpanded) void dispatchHub.refetch({ cancelRefetch: false });
                try {
                  localStorage.setItem("review-active-expanded", String(!reviewsExpanded));
                } catch { /* Keep the current preference in memory. */ }
              }}
              submitterName={dispatchHub.data?.activeClaim
                ? matchingSubmitterName(reviewQueue.entries.get(dispatchHub.data.activeClaim.pr), dispatchHub.data.activeClaim.sha, dispatchHub.data.activeClaim.author)
                : undefined}
              hubLoading={dispatchHub.isLoading}
              hubError={(dispatchHub.error as Error | null) ?? null}
              refreshing={loadingPulls}
              batchFailureCount={batchFailures.length}
              onRefresh={handleRefreshList}
              onOpenResourceList={() => navigate("/resreview/list")}
              onOpenPluginList={() => navigate("/resreview/plugins")}
              onOpenAuditDialog={() => setAuditDialogOpen(true)}
              onOpenFailuresDrawer={() => setFailuresDrawerOpen(true)}
              onOpenDispatchedPr={handleOpenDispatchedPr}
              onOpenResourcePr={handleOpenResourcePr}
            />
          </motion.div>
        ) : (
          <motion.div
            key={viewMode}
            className="absolute inset-0 px-2 pb-3"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25, ease: [0.22, 0.61, 0.36, 1] }}
          >
            <div className="flex h-full flex-col gap-2">
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-0.5 text-sm text-white/60">
                  {activeListError && (
                    <span className="text-amber-200">
                      {isPluginList
                        ? `插件列表更新失败：${getErrorMessage(activeListError)}`
                        : `资源列表更新失败：${getErrorMessage(activeListError)}`}
                    </span>
                  )}
                  {!loadingPulls && activeUnknownCount > 0 && (
                    <span className="text-amber-200">部分审核状态未能加载，请刷新重试。</span>
                  )}
                  <span>
                    {t("目标仓库：")}
                    {isPluginList
                      ? `${NG_PLUGIN_REPO_CONFIG.owner}/${NG_PLUGIN_REPO_CONFIG.name}`
                      : `${env.owner}/${env.repoName}`}
                    {loadingPulls && (
                      <span role="status" className="ml-2 text-xs">
                        {!isPluginList && queuePreview ? "正在核对最新投稿…" : "更新中…"}
                      </span>
                    )}
                  </span>
                  {!isPluginList && reviewQueue.message && (
                    <span className="text-amber-200/80">{reviewQueue.message}</span>
                  )}
                  {!isPluginList && reviewQueue.available && (
                    <span>
                      {intelligentSort ? t("资源按答复时限与提交表现排序") : t("资源按最近更新时间排序")}{" "}
                      {t("· 48 小时内答复")}
                      {reviewQueue.data?.syncedAt ? t(" · 同步于 {1}", [formatTime(reviewQueue.data.syncedAt)]) : ""}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center justify-end gap-3">
                  {!isPluginList && actor && <span className="text-sm text-white/60">{levels[actor.level]}</span>}
                  {!isPluginList && actor?.level === "leader" && (
                    <Button variant="soft" color="gray" asChild>
                      <Link to="/review-team">{t("审核组管理")}</Link>
                    </Button>
                  )}
                  {selectMode && canBulkManageCurrentList ? (
                    <>
                      <span className="shrink-0 text-sm text-white/70">
                        {t("已选")} {selectedKeys.size} {t("项")}</span>
                      <Button
                        color="red"
                        className="shrink-0"
                        disabled={selectedKeys.size === 0 || bulkClosing}
                        onClick={() => setBulkCloseDialogOpen(true)}
                      >
                        {bulkClosing ? t("关闭中...") : t("批量关闭")}
                      </Button>
                      <Button
                        variant="ghost"
                        color="gray"
                        className="shrink-0"
                        disabled={bulkClosing}
                        onClick={exitSelectMode}
                      >
                        {t("取消")}</Button>
                    </>
                  ) : (
                    <>
                      <Button
                        variant="ghost"
                        color="gray"
                        className="shrink-0"
                        disabled={loadingPulls}
                        onClick={handleRefreshList}
                      >
                        <motion.div
                          animate={{ rotate: loadingPulls ? 360 : 0 }}
                          transition={{
                            duration: 0.7,
                            ease: "easeInOut",
                            repeat: loadingPulls ? Infinity : 0,
                          }}
                          style={{ display: "flex" }}
                        >
                          <ArrowClockwiseIcon size={15} />
                        </motion.div>
                        {t("刷新")}</Button>
                      <DropdownMenu.Root>
                        <DropdownMenu.Trigger>
                          <Button
                            variant="soft"
                            color="gray"
                            className="shrink-0 px-2!"
                            aria-label={t("更多操作")}
                            title={t("更多操作")}
                          >
                            <DotsThree size={18} weight="bold" />
                          </Button>
                        </DropdownMenu.Trigger>
                        <DropdownMenu.Content align="end">
                          <DropdownMenu.Item
                            className="gap-2"
                            onSelect={() => setFilterDrawerOpen(true)}
                          >
                            <FunnelSimple size={15} />
                            {t("筛选")}</DropdownMenu.Item>
                          <DropdownMenu.CheckboxItem
                            className="gap-2"
                            checked={pendingOnly}
                            onCheckedChange={togglePendingOnly}
                          >
                            {t("只看待审核和已修复待审核")}</DropdownMenu.CheckboxItem>
                          {!isPluginList && reviewQueue.available && (
                            <DropdownMenu.Item onSelect={() => setIntelligentSort(value => !value)}>
                              {intelligentSort ? t("改按最近更新排序") : t("使用智能优先级排序")}
                            </DropdownMenu.Item>
                          )}
                          {!isPluginList && (
                            <>
                              <DropdownMenu.Separator />
                              <DropdownMenu.Item
                                className="gap-2"
                                onSelect={() => setAuditDialogOpen(true)}
                              >
                                <MagnifyingGlass size={15} />
                                {t("提交回查")}</DropdownMenu.Item>
                            </>
                          )}
                          <DropdownMenu.Separator />
                          <DropdownMenu.Item
                            className="gap-2"
                            disabled={
                              !canBulkManageCurrentList ||
                              loadingPulls ||
                              (!isPluginList && queuePreview) ||
                              activeUnknownCount > 0 ||
                              !!activeListError ||
                              visiblePulls.length === 0
                            }
                            onSelect={enterSelectMode}
                          >
                            <CheckSquare size={15} />
                            {t("批量管理")}</DropdownMenu.Item>
                        </DropdownMenu.Content>
                      </DropdownMenu.Root>
                    </>
                  )}
                </div>
                {pendingOnly && (
                  <button
                    type="button"
                    onClick={() => togglePendingOnly(false)}
                    className="flex w-full items-center gap-2 rounded-[12px] border border-sky-300/30 bg-sky-300/10 px-3 py-2 text-left text-sm text-sky-100 transition-colors hover:bg-sky-300/15"
                  >
                    <FunnelSimple size={16} className="shrink-0" />
                    <span className="min-w-0 flex-1 truncate">
                      {t("正在筛选：待审核、已修复待审核 · 点击取消")}
                    </span>
                    <X size={14} className="shrink-0" />
                  </button>
                )}
                {!isPluginList && batchFailures.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setFailuresDrawerOpen(true)}
                    className="flex w-full items-center gap-2 rounded-[12px] border border-amber-300/30 bg-amber-300/10 px-3 py-2 text-left text-sm text-amber-100 transition-colors hover:bg-amber-300/15"
                  >
                    <WarningCircle
                      size={16}
                      weight="duotone"
                      className="shrink-0"
                    />
                    <span className="min-w-0 flex-1 truncate">
                      {batchFailures.length} {t("条关闭通知未成功发送 · 查看")}</span>
                  </button>
                )}
              </div>

              <section className="relative flex min-h-0 flex-1 flex-col">
                <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden py-3 no-scrollbar">
                  {visiblePulls.length === 0 ? (
                    <div className="py-16 text-center text-sm text-white/45">{loadingPulls ? t("正在加载审核列表") : t("暂无 PR")}</div>
                  ) : (
                    <LayoutGroup>
                      <div className="grid min-w-0 grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
                        {visiblePulls.map((pull) => {
                          const key = reviewPullKey(pull);
                          const info = actor && pull.source === "resource" ? reviewHints.get(pull.number) : null;
                          const hint = [
                            ...(info
                              ? [
                                  info.locked && "已锁定",
                                  info.sha === pull.head.sha &&
                                    info.claim &&
                                    (info.claim.mine ? "锁单" : `${info.claim.name} 审核中`),
                                  info.assigned === "mine" && "指派给我",
                                  info.sha === pull.head.sha && info.escalated && "待复核",
                                  info.sha === pull.head.sha && info.poll && "公投中",
                                  info.sha === pull.head.sha && info.pending && "等待执行",
                                  info.sha === pull.head.sha && info.staleWarnedAt && "已发催办预警",
                                ]
                              : []),
                            implicitFollowUpByKey[key] && "作者已跟进(未标FIXED)",
                          ]
                            .filter(Boolean)
                            .join(" · ");
                          const comments = commentsByPr[key] ?? [];
                          return (
                            <PullRequestCard
                              hint={hint}
                              key={key}
                              pull={pull}
                              source={pull.source}
                              status={statusByKey[key]}
                              comments={comments}
                              priority={pull.source === "resource" && reviewQueue.available ? currentQueueEntry(pull, reviewQueue.entries) : undefined}
                              now={reviewQueue.now}
                              selectable={selectMode}
                              selected={selectedKeys.has(key)}
                              onClick={() => handleSelectPull(pull)}
                              onToggleSelect={() => toggleSelect(key)}
                            />
                          );
                        })}
                      </div>
                    </LayoutGroup>
                  )}
                </div>
                <BackToTopButton scrollRef={listRef} />
              </section>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <ReviewFilterDrawer
        open={filterDrawerOpen}
        onClose={() => setFilterDrawerOpen(false)}
        stateFilter={stateFilter}
        pendingOnly={pendingOnly}
        onStateFilterChange={setStateFilter}
      />
      <BatchNoticeFailuresDrawer
        open={failuresDrawerOpen}
        onClose={() => setFailuresDrawerOpen(false)}
        failures={batchFailures}
        retryingNumbers={retryingNumbers}
        onRetry={(item) => void retryBatchFailure(item)}
        onIgnore={ignoreBatchFailure}
        onIgnoreAll={ignoreAllBatchFailures}
      />
      <Dialog.Root
        open={bulkCloseDialogOpen}
        onOpenChange={(open) => {
          if (!bulkClosing) setBulkCloseDialogOpen(open);
        }}
      >
        <Dialog.Content className="max-w-[420px]">
          <Dialog.Title>{t("批量关闭")} {selectedKeys.size} {t("个 PR")}</Dialog.Title>
          <Dialog.Description size="2" className="text-white/60">
            {t("将逐一关闭选中的 PR。资源 PR 以 CLOSE 标签评论记录原因并发送 AstroBox 信箱通知；插件 PR 只记录普通评论，不发送通知。")}</Dialog.Description>
          <label className="mt-3 block text-sm text-white/70">
            {t("关闭原因（可选）")}</label>
          <TextArea
            className="mt-1.5 min-h-[100px] resize-y border border-white/10 bg-black/20 text-sm text-white/80 outline-none placeholder:text-white/30"
            placeholder={t("例如：该批提交不符合资源规范，请按审核意见修改后重新打开。")}
            value={bulkCloseReason}
            onChange={(e) => setBulkCloseReason(e.target.value)}
            disabled={bulkClosing}
            radius="large"
          />
          <div className="mt-4 flex justify-end gap-2">
            <Button
              variant="soft"
              color="gray"
              disabled={bulkClosing}
              onClick={() => setBulkCloseDialogOpen(false)}
            >
              {t("取消")}</Button>
            <Button
              color="red"
              disabled={bulkClosing}
              onClick={() => void bulkClose(bulkCloseReason.trim())}
            >
              {bulkClosing
                ? t("关闭中 {1}/{2}", [bulkProgress.done, bulkProgress.total])
                : t("确认关闭")}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Root>
      <AuditLookupDialog
        open={auditDialogOpen}
        onOpenChange={setAuditDialogOpen}
        onOpenPull={openAuditPull}
      />
    </div>
  );
}
