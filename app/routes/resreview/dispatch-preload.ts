import type { GithubIssueComment, GithubPullCommit, GithubPullFile, GithubPullRequest } from "~/api/github/pr-review";
import { isImmutableMediaUrl } from "~/logic/media-cache";
import type { ReviewQueueEntry } from "~/logic/review-assist/queue";
import type { PrResourcePreview } from "./types";

export const SNAPSHOT_TTL = 90_000;

export interface DispatchSnapshot {
  pull: GithubPullRequest;
  files: GithubPullFile[];
  fetchedAt: number;
  previews?: PrResourcePreview[];
  history?: { timeline: GithubIssueComment[]; commits: GithubPullCommit[]; fetchedAt: number };
}

export function nextCandidate(items: ReviewQueueEntry[], excluded: Set<number>, login?: string) {
  let best: ReviewQueueEntry | undefined;
  for (const item of items) {
    if (excluded.has(item.number) || !item.headSha || item.stale ||
        item.tier === "waiting_author" || item.tier === "draft" ||
        (login && item.author.toLowerCase() === login.toLowerCase()) ||
        (item.pull && (item.pull.state === "closed" || item.pull.head.sha !== item.headSha))) continue;
    if (!best || item.rank < best.rank) best = item;
  }
  return best;
}

// One in-memory slot per account, reviewer, repository and publish mode.
// Only a successful claim can hand it to the next detail load, once.
export class DispatchCache {
  private candidate?: DispatchSnapshot;
  private claimed?: DispatchSnapshot;
  readonly recent = new Set<number>();

  offer(snapshot: DispatchSnapshot) {
    this.candidate = snapshot;
  }

  claim(pr: number, sha: string) {
    const cached = this.candidate;
    this.candidate = undefined;
    this.claimed = cached?.pull.number === pr && cached.pull.head.sha === sha ? cached : undefined;
    this.recent.add(pr);
    if (this.recent.size > 20) this.recent.delete(this.recent.values().next().value!);
  }

  take(pr: number) {
    const result = this.claimed;
    this.claimed = undefined;
    if (result?.pull.number === pr && Date.now() - result.fetchedAt < SNAPSHOT_TTL) return result;
  }
}

export function matchesLivePull(snapshot: DispatchSnapshot, live: GithubPullRequest) {
  const { pull } = snapshot;
  return live.state === "open" && live.number === pull.number && live.head.sha === pull.head.sha &&
    !!live.base.sha && live.base.sha === pull.base.sha && live.base.ref === pull.base.ref &&
    live.head.repo?.full_name === pull.head.repo?.full_name;
}

// Misses retain parallel reads. A predicted hit skips only the file request,
// never the authoritative PR read. Return the live object for all review actions.
export async function readDispatchFiles<T extends GithubPullRequest>(
  snapshot: DispatchSnapshot | undefined,
  readPull: () => Promise<T>,
  readFiles: () => Promise<GithubPullFile[]>,
) {
  const [pull, freshFiles] = await Promise.all([readPull(), snapshot ? undefined : readFiles()]);
  const hit = snapshot && matchesLivePull(snapshot, pull) ? snapshot : undefined;
  const nextFiles = freshFiles ?? hit?.files ?? await readFiles();
  return { pull, nextFiles, hit };
}

// Avoid arbitrary external URLs, moving branches, videos and package downloads.
export function previewImages(rows: PrResourcePreview[]) {
  return [...new Set(rows.flatMap(row => [row.coverUrl, row.iconUrl, ...row.previewUrls]))]
    .filter(url => isImmutableMediaUrl(url) && /\.(?:png|jpe?g|webp|avif)$/i.test(url))
    .slice(0, 4);
}
