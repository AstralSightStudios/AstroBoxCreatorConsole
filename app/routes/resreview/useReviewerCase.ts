import { useQuery } from "@tanstack/react-query";
import { needsCaseRetry } from "./reviewerState";
import { ReviewerApi, type ReviewCase, type Reviewer } from "~/api/astrobox/reviewer";

export function reviewerCaseKey(
  actorId: string | undefined,
  pr: number | undefined,
  sha: string | undefined,
) {
  return ["reviewer-case", actorId, pr, sha] as const;
}

// Use the same read policy for dispatch prefetch, the panel and automatic checks.
// Retry reads only. In particular, a stale SHA (409) needs a fresh PR, not a replay.
export async function readReviewerCase(actor: Reviewer, pr: number, sha: string) {
  try {
    const result = await ReviewerApi.read(pr, sha);
    if (!needsCaseRetry(result, actor)) return result;
  } catch (error) {
    const status = (error as { status?: number })?.status;
    if (status && status < 500) throw error;
  }
  await new Promise((resolve) => setTimeout(resolve, 750));
  return ReviewerApi.read(pr, sha);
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
    queryFn: () => readReviewerCase(actor!, pr!, sha!),
    enabled: !!actor && !!pr && !!sha,
    retry: false,
    staleTime: 10_000,
    gcTime: 0,
    refetchInterval: (q) =>
      (q.state.data?.pending ||
        q.state.data?.poll ||
        q.state.data?.locked ||
        (q.state.data?.claim && !q.state.data.claim.mine) ||
        (q.state.data?.assigned && q.state.data.assigned !== actor?.id) ||
        (q.state.data?.identity?.matched && !q.state.data.identity.verifiedBy)) &&
      !q.state.error
        ? 30000
        : false,
    refetchIntervalInBackground: false,
  });
}
