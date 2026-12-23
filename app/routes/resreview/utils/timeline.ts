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

/** 优先按父提交数量识别合并，仅在缺少父提交信息时匹配常见的合并标题。 */
export function isMergeCommit(commit: GithubPullCommit): boolean {
  if (commit.parents) return commit.parents.length > 1;
  return /^Merge (?:pull request #|(?:remote-tracking )?branch |.+ into )/i.test(commit.commit.message?.trimStart() ?? "");
}

export const historyKinds = ["commit", "merge", "NEEDFIX", "FIXED", "comment"] as const;
export type HistoryKind = typeof historyKinds[number];
export type HistoryNode = ReviewTimelineEntry & { category: HistoryKind; title: string };

export function historyNode(
  entry: ReviewTimelineEntry,
  parsed: ReadonlyMap<string, { tagType: string; content: string }>,
): HistoryNode {
  if (entry.kind === "commit") {
    const title = entry.commit.commit.message?.trim().split(/\r?\n/, 1)[0] || entry.commit.sha.slice(0, 7);
    return { ...entry, category: isMergeCommit(entry.commit) ? "merge" : "commit", title };
  }
  const info = parsed.get(String(entry.comment.id));
  const tag = info?.tagType;
  const category = tag === "NEEDFIX" || tag === "FIXED" ? tag : "comment";
  const title = info?.content.trim().split(/\r?\n/, 1)[0] || tag || entry.comment.user?.login || "#" + entry.comment.id;
  return { ...entry, category, title };
}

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
