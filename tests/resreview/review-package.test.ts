import { afterAll, afterEach, expect, mock, test } from "bun:test";

let native = false;
const commands: { cmd: string; request?: any }[] = [];
const originalFetch = globalThis.fetch;

const original0 = { ...(await import("../../app/logic/account/store")) };
mock.module("../../app/logic/account/store", () => ({
  ...original0,
  getAstroboxToken: () => "test-session",
}));
const original1 = { ...(await import("../../app/config/abserver")) };
mock.module("../../app/config/abserver", () => ({
  ...original1,
  getAstroboxServerUrl: () => "https://review.example",
}));
const original2 = { ...(await import("../../app/logic/account/github-tokens")) };
mock.module("../../app/logic/account/github-tokens", () => ({
  ...original2,
  pickGithubReadIdentity: () => ({ token: "test-github" }),
}));
const original3 = { ...(await import("../../app/logic/github-raw")) };
mock.module("../../app/logic/github-raw", () => ({
  ...original3,
  GITHUB_RAW_ACCEPT: "raw",
  isTauriRuntime: () => native,
  rawGithubUrlToApiUrl: () => "https://api.github.com/example",
  toProxiedApiUrl: (s: string) => s,
}));
const original4 = { ...(await import("@tauri-apps/plugin-dialog")) };
mock.module("@tauri-apps/plugin-dialog", () => ({
  ...original4,
  save: async () => "out.bin",
  open: async () => null,
}));
const original5 = { ...(await import("@tauri-apps/api/path")) };
mock.module("@tauri-apps/api/path", () => ({
  ...original5,
  join: async (...parts: string[]) => parts.join("/"),
}));
const original6 = { ...(await import("@tauri-apps/api/core")) };
mock.module("@tauri-apps/api/core", () => ({
  ...original6,
  invoke: async (cmd: string, args: any) => {
    commands.push({ cmd, request: args.request });
    if (cmd === "prepare_review_package")
      return {
        cachePath: args.request.url.includes("review.example") ? "verified" : "original",
        sha256: "a".repeat(64),
      };
    if (cmd === "commit_review_package") return { decrypted: false, path: "out.bin" };
  },
}));
const { fetchReviewPackage, packageTarget } = await import("../../app/api/astrobox/review-package");
const { downloadGithubRawFile } = await import("../../app/logic/github-download");
const scope = { pr: 41, sha: "f".repeat(40), canReadPackage: true };
const resolvePackage = async (hash: string) =>
  packageTarget(scope, "resource", "apps/表 盘.bin", "正式包", hash);
afterEach(() => {
  native = false;
  globalThis.fetch = originalFetch;

  commands.length = 0;
});
test("review scope includes the exact path, kind and version and rejects lower tiers", async () => {
  const t = await resolvePackage("a".repeat(64));
  const url = new URL(t.url);
  expect(url.searchParams.get("file")).toBe("apps/表 盘.bin");
  expect(url.searchParams.get("kind")).toBe("full");
  expect(url.searchParams.get("sha")).toBe(scope.sha);
  expect(url.searchParams.has("token")).toBe(false);
  expect(() => packageTarget({ ...scope, canReadPackage: false }, "id", "a", "试用包", "a")).toThrow(
    "普通审核",
  );
});
test("a native save commits only the verified replacement without a raw key", async () => {
  native = true;
  const result = await downloadGithubRawFile("raw", "out.bin", undefined, { resolvePackage });
  expect(result?.decrypted).toBe(true);
  expect(commands.map((c) => c.cmd)).toEqual([
    "prepare_review_package",
    "discard_review_package",
    "prepare_review_package",
    "commit_review_package",
  ]);
  expect(commands[2].request.headers).toEqual({ "X-AstroBox-Token": "test-session" });
  expect(commands[3].request.cachePath).toBe("verified");
  expect(commands[3].request).not.toHaveProperty("key");
});
test("ordinary packages use the original download", async () => {
  native = true;
  const r = await downloadGithubRawFile("raw", "out.bin", undefined, { resolvePackage: async () => null });
  expect(r?.decrypted).toBe(false);
  expect(commands[1].request.cachePath).toBe("original");
});
test("failed verification never saves the encrypted file", async () => {
  native = true;
  await expect(
    downloadGithubRawFile("raw", "out.bin", undefined, {
      resolvePackage: async () => {
        throw Error("denied");
      },
    }),
  ).rejects.toThrow("denied");
  expect(commands.map((c) => c.cmd)).toEqual(["prepare_review_package", "discard_review_package"]);
});
test("browser checks use binary bytes and surface permission failures", async () => {
  const target = await resolvePackage("a".repeat(64));
  globalThis.fetch = Object.assign(
    async () =>
      new Response(new Uint8Array([4, 5]), { headers: { "Content-Type": "application/octet-stream" } }),
    { preconnect: originalFetch.preconnect },
  );
  expect(await fetchReviewPackage(target)).toEqual(new Uint8Array([4, 5]));
  globalThis.fetch = Object.assign(
    async () => Response.json({ message: "permission changed" }, { status: 403 }),
    { preconnect: originalFetch.preconnect },
  );
  await expect(fetchReviewPackage(target)).rejects.toThrow("permission changed");
});

afterAll(() => {
  mock.module("../../app/logic/account/store", () => original0);
  mock.module("../../app/config/abserver", () => original1);
  mock.module("../../app/logic/account/github-tokens", () => original2);
  mock.module("../../app/logic/github-raw", () => original3);
  mock.module("@tauri-apps/plugin-dialog", () => original4);
  mock.module("@tauri-apps/api/path", () => original5);
  mock.module("@tauri-apps/api/core", () => original6);
});
