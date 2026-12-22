import { expect, mock, test } from "bun:test";
import { QueryClient } from "@tanstack/react-query";
import * as github from "../../app/logic/publish/github-actions";

const requests: URL[] = [];
const row = "demo,作品,watchface,alice,watch,abc1234,icon.png,cover.png,,,,";
const api = async (address: string) => {
  const url = new URL(address);
  requests.push(url);
  const page = Number(url.searchParams.get("page"));
  if (url.pathname === "/search/issues") {
    const author = url.searchParams.get("q")?.includes("author:alice");
    const numbers = !author ? [101] : page === 1 ? Array.from({ length: 100 }, (_, i) => 101 - i) : [1];
    return {
      total_count: author ? 101 : 1,
      incomplete_results: false,
      items: numbers.map((number) => ({
        number, title: "作品", updated_at: "2026-01-01", state: "closed", pull_request: { merged_at: null },
      })),
    };
  }
  if (url.pathname.endsWith("/files")) {
    if (url.pathname.endsWith("/101/files") && page === 1) {
      return Array.from({ length: 100 }, () => ({ filename: "README.md" }));
    }
    if (url.pathname.endsWith("/99/files")) throw new Error("unavailable");
    const matches = /\/(101|1)\/files$/.test(url.pathname);
    return [{ filename: "index_v2.csv", patch: "+" + (matches ? row : row.replace("demo,", "different,")) }];
  }
  throw new Error(address);
};
mock.module("../../app/logic/publish/github-actions", () => ({ ...github, githubFetch: api }));
const { loadResourceHistory } = await import("../../app/routes/resreview/resource-history");

test("历史查询翻完 PR 和文件分页，搜索命中去重，单条失败不吞掉其他记录", async () => {
  const client = new QueryClient();
  const repo = { owner: "org", name: "catalog", defaultBranch: "main" };
  const target = { id: "demo", name: "作品", owner: "alice" };
  const result = await loadResourceHistory(repo, target, client, new AbortController().signal);
  expect(result.records.map((r) => r.pull.number)).toEqual([101, 1]);
  expect(result.incomplete).toBe(true);
  const firstPull = requests.filter((url) => url.pathname.endsWith("/101/files"));
  expect(firstPull.map((url) => url.searchParams.get("page"))).toEqual(["1", "2"]);
  expect(requests.filter((url) => url.pathname === "/search/issues")).toHaveLength(4);
  client.clear();
});
