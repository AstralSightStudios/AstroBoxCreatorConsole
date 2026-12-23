import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowSquareOutIcon, CaretDownIcon, ClockCounterClockwiseIcon, XIcon } from "@phosphor-icons/react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Badge } from "@radix-ui/themes";
import { Button } from "~/components/ScaleAwareThemes";
import FloatingDrawer from "~/components/drawer/FloatingDrawer";
import { useCcI18n } from "~/i18n/core";
import { useAccountState } from "~/logic/account/store";
import { ReviewerApi, type Reviewer } from "~/api/astrobox/reviewer";
import { REPO_ENVS } from "~/config/repoEnv";
import {
  communityRepoRef, getPullRequest, listPullRequestCommits, listPullRequestTimeline, type GithubRepoRef,
} from "~/api/github/pr-review";
import { loadResourceHistory, type HistoryRecord } from "../resource-history";
import { CommentTimeline, type CommentTimelineProps } from "./CommentTimeline";
import { CommitChanges } from "./CommitChanges";
import { History } from "./ReviewHistory";
import { LoadingIndicator } from "./LoadingIndicator";
import { ResourceRevisionDiff } from "./ResourceRevisionDiff";
import { PullRequestTitle } from "./PullRequestTitle";
import { BackToTopButton } from "./BackToTopButton";

export interface HistoryTarget {
  id: string;
  name: string;
  owner?: string;
}

export function ResourceHistoryDrawer({ target, onClose, reviewer, loadingCatalog }: {
  target: HistoryTarget | null;
  loadingCatalog: boolean;
  onClose: () => void;
  reviewer?: Reviewer;
}) {
  const { t } = useCcI18n();
  const historyRef = useRef<HTMLDivElement>(null);
  return (
    <FloatingDrawer
      open={!!target}
      onClose={onClose}
      historyDismiss={false}
      title={t("审核历史")}
      description={target?.name || target?.id}
      sideOnDesktop
      sideWidth={860}
      maxWidth={860}
    >
      <header className="flex items-center gap-3 px-5 py-3">
        <ClockCounterClockwiseIcon size={22} />
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-semibold">{t("审核历史")} · {target?.name}</h2>
          <p className="truncate text-xs text-white/50">{target?.id}</p>
        </div>
        <Button size="2" variant="ghost" color="gray" aria-label={t("关闭")} onClick={onClose}>
          <XIcon size={18} />
        </Button>
      </header>
      <div ref={historyRef} data-review-scroll data-vaul-no-drag className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain px-4 pb-[max(1rem,var(--ui-safe-area-bottom))]">
        {target && (loadingCatalog
          ? <LoadingIndicator text={t("正在加载审核历史…")} />
          : <HistoryPanels key={target.id} target={target} reviewer={reviewer} />)}
      </div>
      <BackToTopButton scrollRef={historyRef} />
    </FloatingDrawer>
  );
}

export function HistoryPanels({ target, reviewer, current }: {
  target: HistoryTarget;
  reviewer?: Reviewer;
  current?: { record: HistoryRecord; timeline: CommentTimelineProps };
}) {
  const { t } = useCcI18n();
  const [expanded, setExpanded] = useState<number | null>(current?.record.pull.number ?? null);
  const repo = communityRepoRef();
  const account = useAccountState();
  const client = useQueryClient();
  const history = useQuery({
    queryKey: ["resource-pr-history", repo.owner, repo.name, account.github?.username, target],
    queryFn: ({ signal }) => loadResourceHistory(repo, target, client, signal),
    staleTime: 60_000,
    retry: false,
  });
  const results = history.data?.records ?? [];
  const records = current
    ? [current.record, ...results.filter((r) => r.pull.number !== current.record.pull.number)]
    : results;
  return (
    <div className="flex flex-col gap-2">
      {(history.error || history.data?.incomplete) && (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-amber-500/10 p-3 text-sm text-amber-200">
          <span className="break-all">{history.error?.message || t("部分投稿无法核对，列表可能不完整。")}</span>
          <Button size="1" variant="soft" loading={history.isFetching} onClick={() => void history.refetch()}>{t("重试")}</Button>
        </div>
      )}
      {history.isSuccess && !history.data.incomplete && !records.length && (
        <p className="py-8 text-center text-sm text-white/50">{t("未找到该资源的 PR 记录")}</p>
      )}
      {records.map((record) => {
        const { pull, mode } = record;
        const isCurrent = current?.record.pull.number === pull.number;
        const open = expanded === pull.number;
        const merged = !!pull.pull_request.merged_at;
        const closed = pull.state === "closed";
        return (
          <section key={pull.number} data-history-pr={pull.number} className="rounded-xl border border-white/10 bg-white/[0.035]">
            <button type="button" aria-expanded={open}
              className="flex w-full cursor-pointer items-center gap-3 rounded-xl p-3 text-left hover:bg-white/5"
              onClick={() => setExpanded(open ? null : pull.number)}>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold text-white/90">#{pull.number}</span>
                  {isCurrent && <Badge color="blue">{t("当前 PR")}</Badge>}
                  <Badge color={merged ? "violet" : closed ? "gray" : "green"}>
                    {merged ? t("已合入") : closed ? t("已关闭") : t("审核中")}
                  </Badge>
                  <span className="text-white/55">{mode === "create" ? t("新增") : mode === "delete" ? t("删除") : t("更新")}</span>
                  <span className="truncate text-white/50">
                    {[pull.user?.login, pull.created_at && new Date(pull.created_at).toLocaleDateString()].filter(Boolean).join(" · ")}
                  </span>
                </div>
                <div className="mt-1 break-words text-sm font-medium">
                  <PullRequestTitle title={pull.title} />
                </div>
              </div>
              <CaretDownIcon className={open ? "rotate-180" : ""} />
            </button>
            {open && (
              <PullDetails record={record} repo={repo} reviewer={reviewer}
                currentTimeline={isCurrent ? current?.timeline : undefined} />
            )}
          </section>
        );
      })}
      {history.isPending && <LoadingIndicator text={t("正在加载审核历史…")} />}
    </div>
  );
}

function PullDetails({ record, repo, reviewer, currentTimeline }: {
  record: HistoryRecord;
  repo: GithubRepoRef;
  reviewer?: Reviewer;
  currentTimeline?: CommentTimelineProps;
}) {
  const { t } = useCcI18n();
  const [showDiff, setShowDiff] = useState(true);
  const [showEvents, setShowEvents] = useState(false);
  const { pull } = record;
  const url = `https://github.com/${repo.owner}/${repo.name}/pull/${pull.number}`;
  const official = repo.owner === REPO_ENVS.official.owner && repo.name === REPO_ENVS.official.repoName;
  const events = useQuery({
    queryKey: ["history-review-events", reviewer?.id, reviewer?.level, pull.number, pull.updated_at],
    enabled: official && !!reviewer && showEvents,
    queryFn: async () => {
      if (reviewer?.level === "leader") return ReviewerApi.trace(pull.number);
      const pr = await getPullRequest(pull.number, repo);
      return (await ReviewerApi.read(pull.number, pr.head.sha)).history;
    },
    retry: false,
    gcTime: 0,
  });
  const timeline = useQuery({
    queryKey: ["resource-pr-timeline", repo.owner, repo.name, pull.number, pull.updated_at],
    enabled: !currentTimeline,
    queryFn: async () => {
      const [comments, commits] = await Promise.allSettled([
        listPullRequestTimeline(pull.number, repo), listPullRequestCommits(pull.number, repo),
      ]);
      return {
        comments: comments.status === "fulfilled" ? comments.value : [],
        commits: commits.status === "fulfilled" ? commits.value : [],
        incomplete: comments.status === "rejected" || commits.status === "rejected",
      };
    },
    staleTime: 60_000,
    retry: false,
  });
  const content = currentTimeline ?? timeline.data;
  return (
    <div className="flex flex-col gap-3 border-t border-white/10 p-3">
      <div className="rounded-lg border border-white/10 bg-black/20">
        <button type="button" aria-expanded={showDiff} onClick={() => setShowDiff(!showDiff)}
          className="flex w-full cursor-pointer items-center justify-between p-3 text-left text-sm font-semibold">
          {t("改动历史")}<CaretDownIcon className={showDiff ? "rotate-180" : ""} />
        </button>
        {showDiff && <ResourceRevisionDiff repo={repo} record={record} />}
      </div>
      {official && reviewer && (
        <div className="rounded-lg border border-white/10 bg-black/20">
          <button type="button" aria-expanded={showEvents} onClick={() => setShowEvents(!showEvents)}
            className="flex w-full cursor-pointer items-center justify-between p-3 text-left text-sm font-semibold">
            {t("审核记录")}<CaretDownIcon className={showEvents ? "rotate-180" : ""} />
          </button>
          {showEvents && (
            <div className="px-3 pb-3">
              {events.isPending && <LoadingIndicator className="py-3" />}
              {events.error && (
                <button type="button" className="text-xs text-amber-200" onClick={() => void events.refetch()}>
                  {t("审核记录暂不可用")} · {t("重试")}
                </button>
              )}
              {events.data && <History items={[...events.data].reverse()} scrollable={false} />}
            </div>
          )}
        </div>
      )}
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{t("评论与提交")}</h3>
        <Button size="1" variant="soft" color="gray"
          onClick={() => void openUrl(url).catch(() => window.open(url, "_blank", "noopener,noreferrer"))}>
          GitHub <ArrowSquareOutIcon />
        </Button>
      </div>
      {!currentTimeline && timeline.isPending && <LoadingIndicator className="py-3" />}
      {!currentTimeline && (timeline.error || timeline.data?.incomplete) && (
        <button type="button" className="text-sm text-amber-200" onClick={() => void timeline.refetch()}>{t("加载失败，点击重试")}</button>
      )}
      {content && (
        <CommentTimeline
          {...content}
          renderCommitChanges={(commit) => (
            <CommitChanges repo={repo} sha={commit.sha} record={record} />
          )}
        />
      )}
    </div>
  );
}
