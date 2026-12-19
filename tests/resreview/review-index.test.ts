import { afterAll, beforeEach, expect, mock, test } from "bun:test";
import type { GithubRepoRef } from "../../app/api/github/pr-review";
import { deriveReviewStatus, filterReviewTagComments } from "../../app/logic/publish/review-status";
import { derivePluginReviewStatus } from "../../app/logic/publish/plugin-review-status";

const original = { ...(await import("../../app/logic/publish/github-actions")) };
const calls: string[] = [];
let request: (url: string, body: any) => unknown;
mock.module("../../app/logic/publish/github-actions", () => ({
  ...original,
  githubFetch: async (url: string, init: RequestInit) => {
    const body = init.body ? JSON.parse(String(init.body)) : null;
    calls.push(body?.query.split("(")[0] ?? url);
    return request(url, body);
  },
}));
afterAll(() => {
  mock.module("../../app/logic/publish/github-actions", () => original);
});
const { listOpenReviewIndex, loadIndexTimelines, indexRevision } = await import(
  "../../app/api/github/review-index"
);
const repo: GithubRepoRef = { owner: "Studio", name: "Catalog", defaultBranch: "main" };
const note = {
  databaseId: 6666666666,
  author: { login: "github-actions", __typename: "Bot" },
  body: "[ABCC_NEEDFIX_abc] fix",
  createdAt: "2026-06-02",
  url: "url",
};
const node = (n: number) => ({
  number: n,
  id: "id-" + n,
  title: "Pull " + n,
  url: "url",
  updatedAt: "2026-06-02",
  headRefName: "change",
  headRefOid: "123",
  baseRefName: "main",
  baseRefOid: "def",
  headRepository: { name: "Catalog", nameWithOwner: "User/Catalog", owner: { login: "User" } },
  author: { login: "User" },
  comments: { nodes: [note], totalCount: 1 },
  reviews: {
    nodes: [
      {
        databaseId: n,
        state: "CHANGES_REQUESTED",
        author: { login: "member" },
        body: "rev",
        submittedAt: "2026-06-01",
      },
    ],
    totalCount: 1,
  },
});
const page = (nodes: unknown[], endCursor: string | null = null) => ({
  data: { repository: { pullRequests: { nodes, pageInfo: { hasNextPage: !!endCursor, endCursor } } } },
});
const batch = (rows: Awaited<ReturnType<typeof listOpenReviewIndex>>, previous = {}) =>
  loadIndexTimelines(
    repo,
    rows,
    previous,
    () => {},
    () => false,
  );
beforeEach(() => {
  calls.length = 0;
});
test("69 open PRs require one index and one state query, commits are detail-only", async () => {
  const nodes = Array.from({ length: 69 }, (_, i) => node(i + 1));
  request = (_, body) => (body.query.includes("ReviewIndex") ? page(nodes) : { data: { nodes } });
  const rows = await listOpenReviewIndex(repo);
  const index = await batch(rows);
  expect(rows.length).toBe(69);
  expect(calls).toEqual(["query ReviewIndex", "query ReviewStates"]);
  expect(Object.keys(index).length).toBe(69);
  const { timeline, reviews } = index[1].data;
  expect(timeline[0].user?.login).toBe("github-actions[bot]");
  expect(deriveReviewStatus(filterReviewTagComments(timeline, new Set(), "User")).state).toBe(
    "changes_requested",
  );
  expect(derivePluginReviewStatus(reviews, new Set(["member"]))).toBe("changes_requested");
  expect(await batch(rows, index)).toEqual(index);
  expect(calls.length).toBe(2);
  const changed = { ...rows[1], head: { ...rows[1].head, sha: "new" } };
  let sent: string[] = [];
  request = (_, body) => {
    sent = body.variables.ids;
    return { data: { nodes: [{ ...node(2), headRefOid: "new" }] } };
  };
  const next = await batch([changed, ...rows.slice(2)], index);
  expect(sent).toEqual(["id-2"]);
  expect(next[1]).toBeUndefined();
  expect(next[2].revision).toBe(indexRevision(changed));
});
test("pagination filters deleted forks, deduplicates PRs and preserves empty repositories", async () => {
  request = (_, body) =>
    body.variables.cursor
      ? page([node(2), node(3)])
      : page([{ ...node(1), headRepository: null }, node(2)], "next");
  expect((await listOpenReviewIndex(repo)).map((p) => p.number)).toEqual([2, 3]);
  request = () => page([]);
  expect(await listOpenReviewIndex(repo)).toEqual([]);
});
test("only an incomplete connection falls back to REST; no missing review is accepted as empty", async () => {
  request = (url, body) => {
    if (!body) return [];
    return body.query.includes("ReviewIndex")
      ? page([node(1), node(2)])
      : { data: { nodes: [node(1), { ...node(2), comments: { nodes: [], totalCount: 21 } }] } };
  };
  const rows = await listOpenReviewIndex(repo);
  const result = await batch(rows);
  expect(calls).toHaveLength(4);
  expect(calls.slice(2).every((c) => c.includes("/2/"))).toBe(true);
  expect(result[2].data.timeline).toHaveLength(0);
  request = () => {
    throw new Error("offline");
  };
  const failed = await batch(rows);
  expect(failed).toEqual({});
});
test("REST fallback serves clients without GraphQL and cancellation stops subsequent requests", async () => {
  request = (_, body) =>
    body
      ? { errors: [{ message: "graphql unavailable" }] }
      : [{ number: 1, head: { sha: "a", repo: { name: "Repo" } } }];
  const rows = await listOpenReviewIndex(repo);
  expect(rows).toHaveLength(1);
  expect(calls[1]).toContain("/pulls?state=open");
  await loadIndexTimelines(
    repo,
    rows,
    {},
    () => {},
    () => true,
  );
  expect(calls.length).toBe(2);
});
