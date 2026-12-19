import { githubFetch } from "~/logic/publish/github-actions";
import {
  listPullRequestTimelineWithReviews,
  listReviewPullRequests,
  mapReviewsToComments,
  type GithubPullRequest,
  type GithubRepoRef,
  type GithubIssueComment,
  type GithubPullReview,
  type PullRequestTimelineResult,
} from "./pr-review";

type Author = { login: string; avatarUrl?: string; __typename?: string };
type Connection<T> = { totalCount: number; nodes: (T | null)[] };
interface PullNode {
  id: string;
  number: number;
  title: string;
  url: string;
  updatedAt: string;
  headRefName: string;
  headRefOid: string;
  baseRefName: string;
  baseRefOid: string;
  headRepository: { name: string; nameWithOwner: string; owner: Author } | null;
  author: Author | null;
}
interface IndexPage {
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
  nodes: PullNode[];
}
interface Note {
  databaseId: number;
  author: Author | null;
  body: string;
}
interface StateNode {
  id: string;
  number: number;
  updatedAt: string;
  headRefOid: string;
  comments: Connection<Note & { createdAt: string; url: string }>;
  reviews: Connection<Note & { submittedAt?: string; state: string }>;
}

const indexQuery = `query ReviewIndex($owner:String!, $repo:String!, $cursor:String) {
  repository(owner:$owner,name:$repo) {
    pullRequests(first:100,after:$cursor,states:[OPEN],orderBy:{field:UPDATED_AT,direction:DESC}) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id number title url updatedAt headRefName headRefOid baseRefName baseRefOid
        headRepository { name nameWithOwner owner { login } }
        author { login avatarUrl __typename }
      }
    }
  }
}`;

// Only list badges / filters need these fields. Commit history belongs to the open detail.
const stateQuery = `query ReviewStates($ids:[ID!]!){
  nodes(ids:$ids) {
    ... on PullRequest {
      id number updatedAt headRefOid
      comments(last:20){totalCount nodes{databaseId body createdAt url author{login avatarUrl __typename}}}
      reviews(last:20){totalCount nodes{databaseId body submittedAt state author{login avatarUrl __typename}}}
    }
  }
}`;

async function graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const response = await githubFetch<{ data?: T; errors?: unknown[] }>(
    "https://api.github.com/graphql",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
    },
    { auth: "primary", timeoutMs: 12000, retries: 0 },
  );
  if (!response?.data || response.errors?.length) throw new Error("审核列表批量查询不可用");
  return response.data;
}

function user(actor: Author | null) {
  if (!actor) return undefined;
  // GitHub GraphQL omits the [bot] suffix that the REST tag filter expects.
  const bot = actor.__typename === "Bot" && !actor.login.endsWith("[bot]");
  return { login: bot ? actor.login + "[bot]" : actor.login, avatar_url: actor.avatarUrl };
}

export async function listOpenReviewIndex(repo: GithubRepoRef): Promise<GithubPullRequest[]> {
  const rows = new Map<number, GithubPullRequest>();
  let cursor: string | null = null;
  try {
    for (;;) {
      const response = await graphql<{ repository: { pullRequests: IndexPage } }>(indexQuery, {
        owner: repo.owner,
        repo: repo.name,
        cursor,
      });
      const page: IndexPage = response.repository.pullRequests;
      for (const n of page.nodes) {
        const head = n.headRepository;
        if (!head) continue;
        rows.set(n.number, {
          node_id: n.id,
          number: n.number,
          title: n.title,
          html_url: n.url,
          state: "open",
          user: user(n.author),
          updated_at: n.updatedAt,
          head: {
            ref: n.headRefName,
            sha: n.headRefOid,
            repo: { name: head.name, full_name: head.nameWithOwner, owner: { login: head.owner.login } },
          },
          base: { ref: n.baseRefName, sha: n.baseRefOid },
        });
      }
      if (!page.pageInfo.hasNextPage) return [...rows.values()];
      if (!page.pageInfo.endCursor || page.pageInfo.endCursor === cursor) throw new Error("GitHub 分页异常");
      cursor = page.pageInfo.endCursor;
    }
  } catch {
    return listReviewPullRequests("open", repo);
  }
}

export function indexRevision(p: GithubPullRequest) {
  return [p.number, p.head.sha, p.updated_at ?? ""].join(":");
}

function complete<T extends Note>(items: Connection<T>): items is { totalCount: number; nodes: T[] } {
  return (
    Array.isArray(items.nodes) &&
    items.totalCount === items.nodes.length &&
    items.nodes.every((n) => n && Number.isSafeInteger(n.databaseId))
  );
}

function toTimeline(n: StateNode, repo: GithubRepoRef): PullRequestTimelineResult | undefined {
  if (!n.comments || !n.reviews || !complete(n.comments) || !complete(n.reviews)) return;
  const comments: GithubIssueComment[] = n.comments.nodes.map((c) => ({
    id: c.databaseId,
    created_at: c.createdAt,
    user: user(c.author),
    body: c.body,
    html_url: c.url,
  }));
  const reviews: GithubPullReview[] = n.reviews.nodes.map((r) => ({
    id: r.databaseId,
    state: r.state,
    user: user(r.author),
    body: r.body,
    submitted_at: r.submittedAt,
  }));
  return {
    reviews,
    timeline: [...comments, ...mapReviewsToComments(reviews, n.number, repo)].sort((a, b) =>
      (b.created_at ?? "").localeCompare(a.created_at ?? ""),
    ),
  };
}

export type TimelineIndex = Record<
  number,
  { revision: string; fetchedAt: number; data: PullRequestTimelineResult }
>;

// Report partial batches as they arrive, including the REST fallback for older GitHub clients.
export async function loadIndexTimelines(
  repo: GithubRepoRef,
  pulls: GithubPullRequest[],
  previous: TimelineIndex,
  publish: (rows: TimelineIndex) => void,
  cancelled: () => boolean,
): Promise<TimelineIndex> {
  const result: TimelineIndex = {};
  const missing: GithubPullRequest[] = [];
  for (const p of pulls) {
    const prior = previous[p.number];
    if (p.updated_at && prior?.revision === indexRevision(p) && Date.now() - prior.fetchedAt < 5 * 60_000)
      result[p.number] = prior;
    else missing.push(p);
  }
  if (!missing.length) return result;
  const fallback: GithubPullRequest[] = [];
  const save = (p: GithubPullRequest, data: PullRequestTimelineResult) => {
    result[p.number] = { revision: indexRevision(p), fetchedAt: Date.now(), data };
  };
  for (let start = 0; start < missing.length; start += 75) {
    if (cancelled()) return result;
    const batch = missing.slice(start, start + 75);
    try {
      const ids = batch.map((p) => p.node_id).filter(Boolean);
      const nodes = ids.length
        ? (await graphql<{ nodes: (StateNode | null)[] }>(stateQuery, { ids })).nodes
        : [];
      const byId = new Map(nodes.flatMap((n) => (n ? [[n.id, n] as const] : [])));
      for (const p of batch) {
        const n = p.node_id && byId.get(p.node_id);
        const data =
          n &&
          n.number === p.number &&
          n.updatedAt === p.updated_at &&
          n.headRefOid === p.head.sha &&
          toTimeline(n, repo);
        if (data) save(p, data);
        else fallback.push(p);
      }
    } catch {
      fallback.push(...batch.filter((p) => !result[p.number]));
    }
    if (!cancelled() && (fallback.length || start + 75 < missing.length)) publish({ ...result });
  }
  let pos = 0,
    completed = 0;
  await Promise.all(
    Array.from({ length: Math.min(4, fallback.length) }, async () => {
      while (pos < fallback.length && !cancelled()) {
        const p = fallback[pos++];
        try {
          save(p, await listPullRequestTimelineWithReviews(p.number, repo));
          completed++;
          if (!cancelled() && (completed === 1 || completed % 6 === 0)) publish({ ...result });
        } catch {
          // Missing records stay unknown. Never treat an unreadable review as "waiting".
        }
      }
    }),
  );
  return result;
}
