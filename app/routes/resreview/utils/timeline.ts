import type {
  GithubIssueComment,
  GithubPullCommit,
} from "~/api/github/pr-review";

export type ReviewTimelineEntry =
  | {
      kind: "comment";
      key: string;
      at: string;
      comment: GithubIssueComment;
    }
  | {
      kind: "commit";
      key: string;
      at: string;
      commit: GithubPullCommit;
    };

/**
 * commit 时间优先取 committer date，其次 author date。
 * committer date 更接近提交进入仓库的时间，避免 amend / rebase 后
 * 作者时间过早，把 commit 插到不正确的评论区间。
 */
export function commitTimelineDate(commit: GithubPullCommit): string {
  return (
    commit.commit.committer?.date ||
    commit.commit.author?.date ||
    ""
  );
}

/**
 * 把评论与 commit 合并成一条时间线。现有评论区按最新在上展示，
 * 这里保持同样的倒序；同一秒内评论优先于 commit。
 */
export function mergeReviewTimeline(
  comments: GithubIssueComment[],
  commits: GithubPullCommit[],
): ReviewTimelineEntry[] {
  const entries: ReviewTimelineEntry[] = [
    ...comments.map((comment) => ({
      kind: "comment" as const,
      key: `comment-${comment.id}`,
      at: comment.created_at || "",
      comment,
    })),
    ...commits.map((commit) => ({
      kind: "commit" as const,
      key: `commit-${commit.sha}`,
      at: commitTimelineDate(commit),
      commit,
    })),
  ];

  return entries.sort((a, b) => {
    if (a.at !== b.at) return b.at.localeCompare(a.at);
    if (a.kind !== b.kind) return a.kind === "comment" ? -1 : 1;
    return a.key.localeCompare(b.key);
  });
}
