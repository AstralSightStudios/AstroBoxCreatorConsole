import { describe, expect, test } from "bun:test";
import type {
  GithubIssueComment,
  GithubPullCommit,
} from "../../app/api/github/pr-review";
import {
  commitTimelineDate,
  mergeReviewTimeline,
} from "../../app/routes/resreview/utils/timeline";

function comment(id: number, createdAt: string): GithubIssueComment {
  return {
    id,
    body: `comment ${id}`,
    created_at: createdAt,
  };
}

function commit(
  sha: string,
  committerDate?: string,
  authorDate?: string,
): GithubPullCommit {
  return {
    sha,
    commit: {
      message: `commit ${sha}`,
      committer: committerDate ? { date: committerDate } : null,
      author: authorDate ? { name: "author", date: authorDate } : null,
    },
  };
}

describe("mergeReviewTimeline", () => {
  test("评论与 commit 按时间倒序交错", () => {
    const entries = mergeReviewTimeline(
      [comment(1, "2026-01-01T10:00:00Z"), comment(3, "2026-01-01T12:00:00Z")],
      [commit("b", "2026-01-01T11:00:00Z")],
    );

    expect(entries.map((entry) => entry.key)).toEqual([
      "comment-3",
      "commit-b",
      "comment-1",
    ]);
  });

  test("同一时间戳时评论排在 commit 前面", () => {
    const entries = mergeReviewTimeline(
      [comment(1, "2026-01-01T10:00:00Z")],
      [commit("a", "2026-01-01T10:00:00Z")],
    );

    expect(entries.map((entry) => entry.key)).toEqual(["comment-1", "commit-a"]);
  });

  test("缺少 committer date 时回退 author date", () => {
    const entries = mergeReviewTimeline(
      [comment(1, "2026-01-01T08:00:00Z"), comment(2, "2026-01-01T12:00:00Z")],
      [commit("a", undefined, "2026-01-01T10:00:00Z")],
    );

    expect(entries.map((entry) => entry.key)).toEqual([
      "comment-2",
      "commit-a",
      "comment-1",
    ]);
  });

  test("只有 commit 时也能生成时间线", () => {
    const entries = mergeReviewTimeline(
      [],
      [commit("a", "2026-01-01T10:00:00Z"), commit("b", "2026-01-01T11:00:00Z")],
    );

    expect(entries.map((entry) => entry.key)).toEqual(["commit-b", "commit-a"]);
  });

  test("缺少时间的条目排在最后", () => {
    const entries = mergeReviewTimeline(
      [comment(1, "2026-01-01T10:00:00Z")],
      [commit("unknown")],
    );

    expect(entries.map((entry) => entry.key)).toEqual([
      "comment-1",
      "commit-unknown",
    ]);
  });

  test("空数组返回空时间线", () => {
    expect(mergeReviewTimeline([], [])).toEqual([]);
  });
});

describe("commitTimelineDate", () => {
  test("优先使用 committer date，然后回退 author date", () => {
    expect(
      commitTimelineDate(
        commit("a", "2026-01-01T11:00:00Z", "2026-01-01T10:00:00Z"),
      ),
    ).toBe("2026-01-01T11:00:00Z");
    expect(
      commitTimelineDate(commit("b", undefined, "2026-01-01T10:00:00Z")),
    ).toBe("2026-01-01T10:00:00Z");
    expect(commitTimelineDate(commit("c"))).toBe("");
  });
});
