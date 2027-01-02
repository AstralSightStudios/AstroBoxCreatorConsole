import { beforeEach, expect, mock, test } from "bun:test";
import type { PrResourcePreview } from "../../app/routes/resreview/types";
import type { ServerReviewCheckResponse } from "../../app/api/astrobox/reviewer";
import type { ResourceRuleCheckResult } from "../../app/routes/resreview/rule-checks";

const sha = "a".repeat(40);
const result: ResourceRuleCheckResult = { checks: [], packageChecks: [], imageSizes: [] };
const response: ServerReviewCheckResponse = {
  pr: 42, sha, cached: true, trigger: "worker", engineVersion: 1, computedAt: "2027-01-03", durationMs: 50,
  resources: [{ resourceId: "one", result }],
};
const resource = (id: string) => ({
  entry: { id }, packages: [], reviewScope: { pr: 42, sha, canReadPackage: true },
}) as unknown as PrResourcePreview;
const one = resource("one");
const two = resource("two");
const input = () => ({ prFiles: [], token: "reader", astroboxToken: "account" });
const calls: string[] = [];
const checks = mock(async () => response);
mock.module("../../app/api/astrobox/reviewer", () => ({ ReviewerApi: { checks } }));
mock.module("../../app/api/astrobox/review", () => ({ ReviewAssistApi: {} }));
mock.module("../../app/routes/resreview/rule-checks", () => ({
  withKernReview: async (_: unknown, value: ResourceRuleCheckResult) => value,
  runResourceRuleChecks: async ({ preview }: {preview: PrResourcePreview}) => {
    calls.push(preview.entry.id + ":" + preview.reviewScope?.pr);
    return result;
  },
}));
const { preloadRuleChecks, findPreloadedCheck } = await import("../../app/routes/resreview/rule-check-loader");
const find = (data: ReturnType<typeof input>, row = one) =>
  findPreloadedCheck(42, sha, row, data.prFiles, ["other", "reader"], "account");
const run = (data: ReturnType<typeof input>, rows = [one], current = () => true, expires = Date.now() + 90000) =>
  preloadRuleChecks(42, sha, rows, data, expires, current, () => calls.push("local"));

beforeEach(() => {
  calls.length = 0;
  checks.mockClear();
});

test("同一单只拉取一次，保留预检来源，只给缺结果的资源做本地检查", async () => {
  const data = input();
  const running = run(data, [one, two]);
  const pending = find(data);
  expect(pending?.token).toBe("reader");
  expect(await running).toBe(true);
  expect(checks).toHaveBeenCalledTimes(1);
  expect(checks).toHaveBeenCalledWith(42, sha);
  expect(calls).toEqual(["local", "two:42"]);
  expect((await pending?.task)?.serverMeta?.trigger).toBe("worker");
  expect((await find(data, two)?.task)?.serverMeta).toBeUndefined();
});

test("无检查记录或接口不支持时在本地检查", async () => {
  checks.mockResolvedValueOnce({ ...response, resources: [] });
  await run(input());
  for (const status of [404, 422, 501]) {
    checks.mockRejectedValueOnce({ status });
    expect(await run(input())).toBe(true);
  }
  expect(calls).toEqual(Array(4).fill(["local", "one:42"]).flat());
});

test("异常和版本不一致不会写入结果或启动本地检查，取消后不再补查", async () => {
  for (const status of [403, 500]) {
    const data = input();
    checks.mockRejectedValueOnce({ status });
    expect(await run(data)).toBe(false);
    expect(find(data)).toBeUndefined();
  }
  checks.mockResolvedValueOnce({ ...response, sha: "b".repeat(40) });
  expect(await run(input())).toBe(false);
  let active = true;
  const pending = run(input(), [two], () => active);
  active = false;
  expect(await pending).toBe(false);
  expect(calls).toEqual([]);
});

test("限定同一快照、版本、权限及账号，过期和不可缓存的结果不复用", async () => {
  const data = input();
  await run(data);
  expect(find(input())).toBeUndefined();
  expect(findPreloadedCheck(42, "other", one, data.prFiles, ["reader"], "account")).toBeUndefined();
  expect(findPreloadedCheck(42, sha, one, data.prFiles, ["reader"], "other")).toBeUndefined();
  expect(findPreloadedCheck(42, sha, one, data.prFiles, ["other"], "account")).toBeUndefined();
  expect(find(data, { ...one, reviewScope: undefined })).toBeUndefined();
  await run(data, [one], () => true, Date.now() - 1);
  expect(find(data)).toBeUndefined();
  checks.mockResolvedValueOnce({ ...response, resources: [{ resourceId: "one", result: { ...result, cacheable: false } }] });
  expect(await run(data)).toBe(false);
  expect(find(data)).toBeUndefined();
});