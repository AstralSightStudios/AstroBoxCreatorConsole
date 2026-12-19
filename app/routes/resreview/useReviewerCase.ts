import { useQuery } from "@tanstack/react-query";
import { ReviewerApi, type ReviewCase, type Reviewer } from "~/api/astrobox/reviewer";

export function reviewerCaseKey(
  actorId: string | undefined,
  pr: number | undefined,
  sha: string | undefined,
) {
  return ["reviewer-case", actorId, pr, sha] as const;
}

/**
 * 审核组对某个 PR 的权威判定。审核组面板与自动检查 Tab 共用同一 queryKey，
 * 只读一次，避免两处身份核验状态不一致。
 */
export function useReviewerCase(
  actor: Reviewer | undefined,
  pr: number | undefined,
  sha: string | undefined,
) {
  return useQuery<ReviewCase>({
    queryKey: reviewerCaseKey(actor?.id, pr, sha),
    queryFn: () => ReviewerApi.read(pr!, sha!),
    enabled: !!actor && !!pr && !!sha,
    retry: false,
    staleTime: 10_000,
    gcTime: 0,
    refetchInterval: (q) =>
      (q.state.data?.pending ||
        q.state.data?.poll ||
        (q.state.data?.identity?.matched && !q.state.data.identity.verifiedBy)) &&
      !q.state.error
        ? 30000
        : false,
    refetchIntervalInBackground: false,
  });
}
