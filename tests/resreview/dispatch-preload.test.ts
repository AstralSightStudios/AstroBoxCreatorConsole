import { expect, test } from "bun:test";
import type { GithubPullRequest } from "../../app/api/github/pr-review";
import type { ReviewQueueEntry } from "../../app/logic/review-assist/queue";
import type { PrResourcePreview } from "../../app/routes/resreview/types";
import {
  DispatchCache, matchesLivePull, nextCandidate, previewImages, readDispatchFiles,
} from "../../app/routes/resreview/dispatch-preload";

const pull: GithubPullRequest = {
  number: 42, title: "Test", html_url: "", state: "open",
  head: { ref: "submission", sha: "v1", repo: { full_name: "user/repo", name: "repo" } },
  base: { ref: "main", sha: "base" },
};
const snapshot = () => ({ pull, files: [], fetchedAt: Date.now() });
const entry = (number: number, rank: number, fields: Partial<ReviewQueueEntry> = {}) =>
  ({ number, headSha: "v1", author: "author", rank, tier: "normal", ...fields }) as ReviewQueueEntry;

test("predicts only the best eligible candidate without changing the queue", () => {
  const items = [
    entry(1, 1), entry(2, 2, { tier: "draft" }), entry(3, 3, { tier: "waiting_author" }),
    entry(4, 4, { stale: true }), entry(5, 5, { author: "SELF" }),
    entry(6, 6, { pull, headSha: "v2" }), entry(7, 8), entry(8, 7),
  ];
  expect(nextCandidate(items, new Set([1]), "self")?.number).toBe(8);
  expect(nextCandidate(items, new Set([1, 7, 8]), "self")).toBeUndefined();
  expect(items[0].number).toBe(1);
});

test("a preload cannot be used without a matching dispatch receipt or by another session", () => {
  const cache = new DispatchCache();
  cache.offer(snapshot());
  expect(cache.take(42)).toBeUndefined();
  cache.claim(41, "v1");
  expect(cache.take(41)).toBeUndefined();
  cache.offer(snapshot());
  cache.claim(42, "v2");
  expect(cache.take(42)).toBeUndefined();
  cache.offer(snapshot());
  cache.claim(42, "v1");
  expect(new DispatchCache().take(42)).toBeUndefined();
  expect(cache.take(42)?.pull).toBe(pull);
  expect(cache.take(42)).toBeUndefined();
});

test("expired snapshots fall back to the regular path and recent PRs are bounded", () => {
  const cache = new DispatchCache();
  cache.offer({ ...snapshot(), fetchedAt: Date.now() - 91_000 });
  cache.claim(42, "v1");
  expect(cache.take(42)).toBeUndefined();
  for (let i = 1; i <= 25; i++) cache.claim(i, "v1");
  expect(cache.recent.size).toBe(20);
  expect(cache.recent.has(25)).toBe(true);
  expect(cache.recent.has(1)).toBe(false);
});

test("closed, retargeted and updated PRs invalidate the file list and previews", () => {
  const cached = snapshot();
  expect(matchesLivePull(cached, pull)).toBe(true);
  for (const change of [
    { state: "closed" as const }, { number: 41 }, { head: { ...pull.head, sha: "v2" } },
    { base: { ...pull.base, sha: "new" } }, { base: { ref: "other" } },
    { head: { ...pull.head, repo: null } },
  ]) expect(matchesLivePull(cached, { ...pull, ...change })).toBe(false);
});

test("a hit still checks the live PR, skips file fetch", async () => {
  let checks = 0, reads = 0;
  const cached = snapshot();
  const read = (live: GithubPullRequest, hit?: typeof cached) => readDispatchFiles(
    hit, async () => { checks++; return live; }, async () => { reads++; return []; },
  );
  const result = await read(pull, cached);
  expect(result.hit).toBe(cached);
  expect(result.nextFiles).toBe(cached.files);
  expect([checks, reads]).toEqual([1, 0]);
  expect((await read({ ...pull, head: { ...pull.head, sha: "v2" } }, cached)).hit).toBeUndefined();
  expect([checks, reads]).toEqual([2, 1]);
  expect((await read(pull)).hit).toBeUndefined();
  expect([checks, reads]).toEqual([3, 2]);
});

test("media preload is limited to four distinct pinned GitHub images including ABCC short refs", () => {
  const root = "https://raw.githubusercontent.com/owner/repo/";
  const base = root + "1234abc/";
  const row = {
    coverUrl: base + "cover.png", iconUrl: base + "cover.png",
    previewUrls: [
      root + "main/a.jpg", "https://other.test/img.jpg", base + "pkg.rpk", base + "movie.mp4",
      base + "1.jpg", base + "2.webp", base + "3.avif", base + "4.png",
    ],
  } as PrResourcePreview;
  expect(previewImages([row])).toEqual(["cover.png", "1.jpg", "2.webp", "3.avif"].map(name => base + name));
});
