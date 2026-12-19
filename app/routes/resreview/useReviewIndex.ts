import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  indexRevision,
  listOpenReviewIndex,
  loadIndexTimelines,
  type TimelineIndex,
} from "~/api/github/review-index";
import {
  getCurrentGithubPermission,
  hasCommunityRepoManagePermission,
  type GithubPullRequest,
} from "~/api/github/pr-review";
import { reviewRepoRef, type ReviewSource } from "./source";

const EMPTY: GithubPullRequest[] = [];
const NONE: TimelineIndex = {};
const gcTime = 5 * 60_000;

export function useReviewAccess(source: ReviewSource, account: string, signedIn: boolean) {
  const repo = reviewRepoRef(source);
  const query = useQuery({
    queryKey: ["review-access", account, repo.owner, repo.name],
    queryFn: () => getCurrentGithubPermission(repo).then((r) => r.permission),
    enabled: signedIn,
    retry: false,
    staleTime: 30_000,
    gcTime,
  });
  return {
    allowed: signedIn && !query.error && hasCommunityRepoManagePermission(query.data ?? ""),
    loading: query.isLoading,
    error: query.error,
  };
}

// The list and detail routes remount independently. React Query preserves the last
// list across that boundary and deduplicates requests already in flight.
export function useReviewIndex(source: ReviewSource, account: string, enabled: boolean, detail: boolean) {
  const client = useQueryClient();
  const repo = reviewRepoRef(source);
  const scope = ["review-index", account, repo.owner, repo.name, source];
  const rows = useQuery({
    queryKey: [...scope, "open"],
    queryFn: () => listOpenReviewIndex(repo),
    enabled,
    gcTime,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnMount: detail ? false : "always",
  });
  const pulls = enabled ? (rows.data ?? EMPTY) : EMPTY;
  const versions = useMemo(() => pulls.map(indexRevision).sort().join("|"), [pulls]);
  const recentKey = [...scope, "recent"];
  const timelineKey = [...scope, "states", versions];
  const [partial, setPartial] = useState<{ at: string; data: TimelineIndex }>();
  const at = JSON.stringify(timelineKey);
  const states = useQuery({
    queryKey: timelineKey,
    queryFn: async ({ signal }) => {
      const old = client.getQueryState<TimelineIndex>(recentKey);
      const previous = old?.data && Date.now() - old.dataUpdatedAt < gcTime ? old.data : NONE;
      const result = await loadIndexTimelines(
        repo,
        pulls,
        previous,
        (data) => setPartial({ at, data }),
        () => signal.aborted,
      );
      if (!signal.aborted) {
        client.setQueryData(recentKey, result);
        setPartial(undefined);
      }
      return result;
    },
    enabled: enabled && pulls.length > 0,
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 0,
    gcTime,
    refetchOnMount: !detail,
  });
  const recent = client.getQueryData<TimelineIndex>(recentKey);
  const timelines = useMemo(() => {
    const latest = partial?.at === at ? partial.data : states.data;
    return Object.fromEntries(
      pulls.flatMap((p) => {
        const item = latest?.[p.number] ?? recent?.[p.number];
        return item?.revision === indexRevision(p) ? [[p.number, item.data] as const] : [];
      }),
    );
  }, [at, partial, pulls, recent, states.data]);

  async function refresh(force = false) {
    if (!enabled) return;
    if (force) {
      client.removeQueries({ queryKey: recentKey, exact: true });
      setPartial(undefined);
    }
    const next = await rows.refetch({ cancelRefetch: false });
    if (
      next.data &&
      next.data.map(indexRevision).sort().join("|") === versions &&
      pulls.length &&
      (force || Object.keys(timelines).length !== pulls.length)
    ) {
      await states.refetch();
    }
  }
  function removeClosed(number: number) {
    client.setQueryData<GithubPullRequest[]>([...scope, "open"], (old) => old?.filter(p => p.number !== number));
  }

  return {
    removeClosed,
    pulls,
    timelines,
    refresh,
    loading: enabled && rows.isLoading,
    updating: enabled && (rows.isFetching || states.isFetching),
    error: enabled ? rows.error : null,
  };
}
