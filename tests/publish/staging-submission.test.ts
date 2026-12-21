import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { saveAccountState } from "../../app/logic/account/store";
import {
  createSubmissionBranch,
  findOpenSubmissionForResourceId,
  invalidateOpenSubmissionCache,
  updateSubmissionEntryOnBranch,
} from "../../app/logic/publish/staging-submission";
import type { CatalogUpdateRequest } from "../../app/logic/publish/catalog";
import { buildSubmissionCsv, buildSubmissionRequest } from "../../app/logic/publish/submission-protocol";
import { PUBLISH_CONFIG } from "../../app/config/publish";

const originalFetch = globalThis.fetch;

const TARGET_REPO = `${PUBLISH_CONFIG.targetPrRepoOwner}/${PUBLISH_CONFIG.targetPrRepoName}`;

const CATALOG_CSV = [
  "id,name,restype,repo_owner,repo_name,repo_commit_hash,icon,cover,tags,device_vendors,devices,paid_type",
  "demo-id,Demo,quick_app,sl9325,demo_astrobox_release,abc1234,icon.png,cover.png,t1,vendorA,dev1,",
].join("\n");

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

function blobResponse(text: string) {
  return jsonResponse({ content: btoa(text), encoding: "base64" });
}

function base64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

type Handler = (url: URL, init?: RequestInit) => Response | Promise<Response>;

function installFetch(handler: Handler) {
  globalThis.fetch = (async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const url = new URL(String(input));
    return await handler(url, init);
  }) as typeof fetch;
}

function stubAccount(login = "sl9325", token = "tok-123") {
  const store = new Map<string, string>();
  (globalThis as any).window = globalThis;
  (globalThis as any).localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  };
  saveAccountState({
    activeProvider: "github",
    github: {
      avatar: "",
      token,
      username: login,
      scopes: ["repo", "delete_repo"],
    },
  });
}

function buildPayload(
  intent: { mode: "create" } | { mode: "edit"; originalId: string },
): CatalogUpdateRequest {
  const itemId = intent.mode === "create" ? "brand-new-id" : "demo-id";
  return {
    repoInfo: {
      owner: "sl9325",
      name:
        intent.mode === "create"
          ? "brand-new-id_astrobox_release"
          : "demo_astrobox_release",
      branch: "main",
      commitSha: "abcdef1234567890",
    },
    iconPath: "icon.png",
    coverPath: "cover.png",
    tags: ["t1"],
    devices: [{ id: "dev1", vendor: "vendorA" }],
    itemId,
    itemName: "Demo",
    restype: "quick_app",
    paidType: "",
    intent,
  } as CatalogUpdateRequest;
}

const EDIT_REQUEST_JSON = JSON.stringify({
  schema_version: 1,
  mode: "edit",
  original_id: "demo-id",
  base_entry_digest: "deadbeef",
  base_catalog_commit: "abc1234",
});

function graphPull(number: number, ...paths: string[]) {
  return {
    number,
    title: `PR ${number}`,
    headRefOid: `head-${number}`,
    files: { nodes: paths.map((path) => ({ path })), pageInfo: { hasNextPage: false } },
  };
}

function installGraphqlScan(
  pulls: ReturnType<typeof graphPull>[],
  readBlob: (expression: string) => string | null,
  fallback?: Handler,
) {
  const requests = { lists: 0, blobBatches: [] as number[], other: [] as string[] };
  installFetch((url, init) => {
    const path = url.pathname;
    if (path === "/graphql") {
      const { query } = JSON.parse(String(init?.body)) as { query: string };
      if (query.includes("OpenSubmissionPulls")) {
        requests.lists++;
        const pullRequests = { nodes: pulls, pageInfo: { hasNextPage: false } };
        return jsonResponse({ data: { repository: { pullRequests } } });
      }
      if (query.includes("OpenSubmissionBlobs")) {
        const fields = [...query.matchAll(/(f\d+):\s*object\(expression:\s*"([^"]+)"\)/g)];
        requests.blobBatches.push(fields.length);
        const repository = Object.fromEntries(fields.map(([, key, expression]) => {
          const text = readBlob(expression);
          return [key, text === null ? null : { text }];
        }));
        const errors = Object.values(repository).includes(null)
          ? [{ message: "Missing blob" }]
          : undefined;
        return jsonResponse({ data: { repository }, errors });
      }
    }
    if (path === `/repos/${PUBLISH_CONFIG.upstreamRepoOwner}/${PUBLISH_CONFIG.upstreamRepoName}/contents/${PUBLISH_CONFIG.catalogFilePath}`) {
      return jsonResponse({ content: base64Utf8(CATALOG_CSV), sha: "csv-sha" });
    }
    if (
      path === `/repos/${PUBLISH_CONFIG.upstreamRepoOwner}/${PUBLISH_CONFIG.upstreamRepoName}/git/ref/heads/${PUBLISH_CONFIG.defaultBranch}`
    ) {
      return jsonResponse({ object: { sha: "upstream-head" } });
    }
    requests.other.push(`${init?.method ?? "GET"} ${path}`);
    return fallback?.(url, init) ?? jsonResponse({ message: "unexpected request" }, 404);
  });
  return requests;
}

beforeEach(() => {
  stubAccount();
});

afterEach(() => {
  invalidateOpenSubmissionCache();
  globalThis.fetch = originalFetch;
});

describe("createSubmissionBranch 重复提交守卫", () => {
  test("79 个开放 PR 的 148 份提交文件只需 4 次查询，最后一批仍能拦截跨用户冲突", async () => {
    const pulls = Array.from({ length: 79 }, (_, index) => {
      const number = index + 1;
      if (number <= 5) return graphPull(number, "README.md");
      const dir = `tmp/other/repo-${number}`;
      return graphPull(number, `${dir}/resource.csv`, `${dir}/request.json`);
    });
    const requests = installGraphqlScan(pulls, (expression) => {
      if (expression === "head-79:tmp/other/repo-79/request.json") {
        return EDIT_REQUEST_JSON.replace("demo-id", " Demo-ID ");
      }
      const content = expression.endsWith(".json") ? EDIT_REQUEST_JSON : CATALOG_CSV;
      return content.replace("demo-id", "other-id");
    });
    await expect(createSubmissionBranch(buildPayload({ mode: "edit", originalId: "demo-id" })))
      .rejects.toThrow("PR #79");
    expect(requests).toEqual({ lists: 1, blobBatches: [50, 50, 48], other: [] });
  });

  test("同路径提交即使文件损坏也直接拦截，无需读取 blob", async () => {
    const requests = installGraphqlScan(
      [graphPull(88, "tmp/sl9325/brand-new-id_astrobox_release/request.json")],
      () => "broken json",
    );
    await expect(createSubmissionBranch(buildPayload({ mode: "create" })))
      .rejects.toThrow("路径 tmp/sl9325/brand-new-id_astrobox_release 已有未处理的提交（PR #88）");
    expect(requests).toEqual({ lists: 1, blobBatches: [], other: [] });
  });

  test("GraphQL 缺失一个 blob 时只回退读取对应的 PR", async () => {
    const requests = installGraphqlScan(
      [graphPull(91, "tmp/a/x/resource.csv"), graphPull(92, "tmp/b/y/resource.csv")],
      (expression) => expression.startsWith("head-91:") ? CATALOG_CSV.replace("demo-id", "other-id") : null,
      (url) => {
        if (url.pathname.endsWith("/pulls/92/files")) {
          return jsonResponse([{ filename: "tmp/b/y/resource.csv", sha: "csv-92" }]);
        }
        if (url.pathname.endsWith("/git/blobs/csv-92")) return blobResponse(CATALOG_CSV);
        return jsonResponse({}, 404);
      },
    );
    await expect(createSubmissionBranch(buildPayload({ mode: "edit", originalId: "demo-id" })))
      .rejects.toThrow("PR #92");
    expect(requests).toEqual({
      lists: 1,
      blobBatches: [2],
      other: [`GET /repos/${TARGET_REPO}/pulls/92/files`, `GET /repos/${TARGET_REPO}/git/blobs/csv-92`],
    });
  });

  test("管理页预检未命中后，提交仍重新查询并拦截新增 PR", async () => {
    // 管理页可能处于 GraphQL 失败后的冷却期，两种预检路径都返回空列表。
    installGraphqlScan([], () => null, () => jsonResponse([]));
    expect(await findOpenSubmissionForResourceId("tok-123", "demo-id")).toBeNull();
    const requests = installGraphqlScan([graphPull(93, "tmp/b/y/resource.csv")], () => CATALOG_CSV);
    expect(await findOpenSubmissionForResourceId("tok-123", "demo-id")).toBeNull();
    await expect(createSubmissionBranch(buildPayload({ mode: "edit", originalId: "demo-id" })))
      .rejects.toThrow("PR #93");
    expect(requests).toEqual({ lists: 1, blobBatches: [1], other: [] });
  });

  test("edit 模式存在同路径未处理请求时抛错，且不发起建分支请求", async () => {
    const calls: Array<{ url: string; method?: string }> = [];
    installFetch((url, init) => {
      calls.push({ url: url.pathname + url.search, method: init?.method });
      const path = url.pathname;
      if (path === "/graphql") return jsonResponse({}, 404);
      if (path.endsWith("/contents/index_v2.csv")) {
        return jsonResponse({ content: base64Utf8(CATALOG_CSV), sha: "csv-sha" });
      }
      if (path.endsWith("/git/ref/heads/main")) {
        return jsonResponse({ object: { sha: "upstream-head" } });
      }
      if (path === `/repos/${TARGET_REPO}/pulls`) {
        return jsonResponse([{ number: 668, title: "[ABCC] Update resource: Demo" }]);
      }
      if (path === `/repos/${TARGET_REPO}/pulls/668/files`) {
        return jsonResponse([
          {
            filename: "tmp/sl9325/demo_astrobox_release/request.json",
            sha: "req-blob",
          },
        ]);
      }
      if (path === `/repos/${TARGET_REPO}/git/blobs/req-blob`) {
        return blobResponse(EDIT_REQUEST_JSON);
      }
      throw new Error(`unexpected fetch: ${init?.method ?? "GET"} ${path}`);
    });

    try {
      await createSubmissionBranch(buildPayload({ mode: "edit", originalId: "demo-id" }));
      throw new Error("should have thrown");
    } catch (error) {
      expect(String(error)).toContain("PR #668");
      expect(String(error)).toContain("tmp/sl9325/demo_astrobox_release");
    }
    // 不允许走到建分支（POST git/refs）
    expect(calls.some((call) => call.url.endsWith("/git/refs"))).toBe(false);
  });

  test("create 模式同路径查重行为保持", async () => {
    installFetch((url, init) => {
      const path = url.pathname;
      if (path === "/graphql") return jsonResponse({}, 404);
      if (path.endsWith("/contents/index_v2.csv")) {
        return jsonResponse({ content: base64Utf8(CATALOG_CSV), sha: "csv-sha" });
      }
      if (path.endsWith("/git/ref/heads/main")) {
        return jsonResponse({ object: { sha: "upstream-head" } });
      }
      if (path === `/repos/${TARGET_REPO}/pulls`) {
        return jsonResponse([{ number: 700, title: "old submission" }]);
      }
      if (path === `/repos/${TARGET_REPO}/pulls/700/files`) {
        return jsonResponse([
          {
            filename: "tmp/sl9325/brand-new-id_astrobox_release/resource.csv",
            sha: "csv-blob",
          },
        ]);
      }
      if (path === `/repos/${TARGET_REPO}/git/blobs/csv-blob`) {
        return blobResponse("brand-new-id,Broken,row");
      }
      throw new Error(`unexpected fetch: ${init?.method ?? "GET"} ${path}`);
    });

    try {
      await createSubmissionBranch(buildPayload({ mode: "create" }));
      throw new Error("should have thrown");
    } catch (error) {
      expect(String(error)).toContain("已有未处理的提交");
      expect(String(error)).toContain("PR #700");
    }
  });

  test("跨用户开放 PR 指向同一资源 ID 时抛错并带上 PR 号与标题", async () => {
    installFetch((url, init) => {
      const path = url.pathname;
      if (path === "/graphql") return jsonResponse({}, 404);
      if (path.endsWith("/contents/index_v2.csv")) {
        return jsonResponse({ content: base64Utf8(CATALOG_CSV), sha: "csv-sha" });
      }
      if (path.endsWith("/git/ref/heads/main")) {
        return jsonResponse({ object: { sha: "upstream-head" } });
      }
      if (path === `/repos/${TARGET_REPO}/pulls`) {
        return jsonResponse([{ number: 770, title: "[ABCC] 别人的提交" }]);
      }
      if (path === `/repos/${TARGET_REPO}/pulls/770/files`) {
        return jsonResponse([
          {
            filename: "tmp/someone-else/x_astrobox_release/request.json",
            sha: "other-req",
          },
        ]);
      }
      if (path === `/repos/${TARGET_REPO}/git/blobs/other-req`) {
        return blobResponse(
          EDIT_REQUEST_JSON.replace('"demo-id"', '" Demo-ID "'),
        );
      }
      throw new Error(`unexpected fetch: ${init?.method ?? "GET"} ${path}`);
    });

    try {
      await createSubmissionBranch(buildPayload({ mode: "edit", originalId: "demo-id" }));
      throw new Error("should have thrown");
    } catch (error) {
      expect(String(error)).toContain("PR #770");
      expect(String(error)).toContain("[ABCC] 别人的提交");
    }
  });

  test("查重不单凭删除申请的 original_id 拦截，仍校验其 CSV", async () => {
    const requests = installGraphqlScan(
      [
        graphPull(101, "tmp/a/del-demo/request.json"),
        graphPull(102, "tmp/b/del-demo/request.json", "tmp/b/del-demo/resource.csv"),
      ],
      (expression) => expression.endsWith(".json")
        ? EDIT_REQUEST_JSON.replace('"edit"', '"delete"')
        : CATALOG_CSV,
    );
    await expect(createSubmissionBranch(buildPayload({ mode: "edit", originalId: "demo-id" })))
      .rejects.toThrow("PR #102");
    expect(requests.other).toEqual([]);
  });

  test("文件列表被截断时补查下一页的同路径提交", async () => {
    const pull = graphPull(103, "README.md");
    pull.files.pageInfo.hasNextPage = true;
    const pages: string[] = [];
    installGraphqlScan([pull], () => null, (url) => {
      if (!url.pathname.endsWith("/pulls/103/files")) return jsonResponse({}, 404);
      const page = url.searchParams.get("page")!;
      pages.push(page);
      return page === "1"
        ? jsonResponse(Array.from({ length: 100 }, (_, i) => ({ filename: `doc-${i}` })))
        : jsonResponse([{ filename: "tmp/sl9325/demo_astrobox_release/resource.csv" }]);
    });
    await expect(createSubmissionBranch(buildPayload({ mode: "edit", originalId: "demo-id" })))
      .rejects.toThrow("已有未处理的提交（PR #103）");
    expect(pages).toEqual(["1", "2"]);
  });

  test("REST 补查限制并发，文件列表请求失败后停止分配新任务", async () => {
    const pulls = Array.from({ length: 10 }, (_, i) => graphPull(i + 1, "tmp/x/y/resource.csv"));
    const { promise, resolve } = Promise.withResolvers<void>();
    const requests = installGraphqlScan(pulls, () => null, async (url) => {
      if (url.pathname.endsWith("/pulls/1/files")) return jsonResponse({ message: "files failed" }, 404);
      await promise;
      return jsonResponse([]);
    });
    try {
      await expect(createSubmissionBranch(buildPayload({ mode: "create" })))
        .rejects.toThrow("files failed");
    } finally {
      resolve();
      await Bun.sleep(0);
    }
    expect(requests.other).toHaveLength(4);
  });

  test("同步后 fork 仍落后时中止，不允许基于旧提交写入", async () => {
    const fork = `/repos/sl9325/${PUBLISH_CONFIG.upstreamRepoName}`;
    const requests = installGraphqlScan([], () => null, (url) => {
      if (url.pathname === `/repos/${TARGET_REPO}/forks`) {
        return jsonResponse({ owner: { login: "sl9325" }, name: PUBLISH_CONFIG.upstreamRepoName });
      }
      if (url.pathname === `${fork}/git/ref/heads/main`) {
        return jsonResponse({ object: { sha: "old-head" } });
      }
      return jsonResponse({});
    });
    await expect(createSubmissionBranch(buildPayload({ mode: "create" })))
      .rejects.toThrow("未能同步到上游最新提交");
    expect(requests.other).toContain(`PATCH ${fork}/git/refs/heads/main`);
    expect(requests.other.some((call) => call.startsWith(`POST ${fork}/git/`))).toBe(false);
  });

  test("非法 JSON/CSV 兼容跳过，新分支直接指向含两份文本的提交", async () => {
    const calls: string[] = [];
    const writes = new Map<string, unknown>();
    installFetch((url, init) => {
      calls.push(`${init?.method ?? "GET"} ${url.pathname}`);
      if (init?.body) writes.set(url.pathname, JSON.parse(String(init.body)));
      const path = url.pathname;
      // 冲突扫描阶段
      if (path === "/graphql") return jsonResponse({}, 404);
      if (path.endsWith("/contents/index_v2.csv")) {
        return jsonResponse({ content: base64Utf8(CATALOG_CSV), sha: "csv-sha" });
      }
      if (path === `/repos/${TARGET_REPO}/git/ref/heads/main`) {
        return jsonResponse({ object: { sha: "upstream-head" } });
      }
      if (path === `/repos/${TARGET_REPO}/pulls`) {
        return jsonResponse([{ number: 775, title: "legacy junk" }]);
      }
      if (path === `/repos/${TARGET_REPO}/pulls/775/files`) {
        return jsonResponse([
          { filename: "tmp/legacy/x/request.json", sha: "junk-json" },
          { filename: "tmp/legacy/y/resource.csv", sha: "junk-csv" },
        ]);
      }
      if (path === `/repos/${TARGET_REPO}/git/blobs/junk-json`) {
        return blobResponse("not json {{{");
      }
      if (path === `/repos/${TARGET_REPO}/git/blobs/junk-csv`) {
        return blobResponse("\u0000\u0001broken");
      }
      // fork 与分支创建阶段
      if (path === `/repos/${PUBLISH_CONFIG.upstreamRepoOwner}/${PUBLISH_CONFIG.upstreamRepoName}/forks`) {
        return jsonResponse({
          owner: { login: "sl9325" },
          name: PUBLISH_CONFIG.upstreamRepoName,
          default_branch: PUBLISH_CONFIG.defaultBranch,
        });
      }
      if (
        path === `/repos/sl9325/${PUBLISH_CONFIG.upstreamRepoName}/git/ref/heads/${PUBLISH_CONFIG.defaultBranch}` ||
        path === `/repos/sl9325/${PUBLISH_CONFIG.upstreamRepoName}/git/refs/heads/main`
      ) {
        return jsonResponse({ object: { sha: "upstream-head" } });
      }
      if (path === `/repos/sl9325/${PUBLISH_CONFIG.upstreamRepoName}/merge-upstream`) {
        return jsonResponse({});
      }
      if (/\/git\/refs\/heads\/astrobox-submit-\d+/.test(path)) {
        if (init?.method === "PATCH") return jsonResponse({});
        return jsonResponse({ object: { sha: "upstream-head" } });
      }
      if (path === `/repos/sl9325/${PUBLISH_CONFIG.upstreamRepoName}/git/refs`) {
        return jsonResponse({}, 201);
      }
      if (path === `/repos/sl9325/${PUBLISH_CONFIG.upstreamRepoName}/git/commits/upstream-head`) {
        return jsonResponse({ tree: { sha: "tree-0" } });
      }
      if (path === `/repos/sl9325/${PUBLISH_CONFIG.upstreamRepoName}/git/blobs`) {
        return jsonResponse({ sha: "extra-blob" }, 201);
      }
      if (path === `/repos/sl9325/${PUBLISH_CONFIG.upstreamRepoName}/git/trees`) {
        return jsonResponse({ sha: "tree-1" }, 201);
      }
      if (path === `/repos/sl9325/${PUBLISH_CONFIG.upstreamRepoName}/git/commits`) {
        return jsonResponse({ sha: "submit-commit" }, 201);
      }
      throw new Error(`unexpected fetch: ${init?.method ?? "GET"} ${path}`);
    });

    const stages: string[] = [];
    const payload = buildPayload({ mode: "edit", originalId: "demo-id" });
    payload.itemName = "示例应用";
    const result = await createSubmissionBranch(payload, (stage) => stages.push(stage));
    expect(stages).toEqual(["catalog", "conflicts", "fork", "commit"]);
    expect(result.branch).toMatch(/^astrobox-submit-\d+$/);
    expect(result.forkOwner).toBe("sl9325");
    expect(result.entry.id).toBe("demo-id");
    expect(result.submissionPath).toBe("tmp/sl9325/demo_astrobox_release");

    const git = `/repos/${result.forkOwner}/${result.forkRepo}/git`;
    expect(calls.slice(calls.indexOf(`POST /repos/${TARGET_REPO}/forks`))).toEqual([
      `POST /repos/${TARGET_REPO}/forks`,
      `GET ${git}/ref/heads/main`,
      `POST /repos/${result.forkOwner}/${result.forkRepo}/merge-upstream`,
      `GET /repos/${TARGET_REPO}/git/ref/heads/main`,
      `GET ${git}/ref/heads/main`,
      `GET ${git}/commits/upstream-head`,
      `POST ${git}/trees`,
      `POST ${git}/commits`,
      `POST ${git}/refs`,
    ]);
    expect(writes.get(`${git}/trees`)).toEqual({
      base_tree: "tree-0",
      tree: [
        { path: `${result.submissionPath}/resource.csv`, type: "blob", mode: "100644", content: buildSubmissionCsv(result.entry) },
        { path: `${result.submissionPath}/request.json`, type: "blob", mode: "100644", content: buildSubmissionRequest(result.request) },
      ],
    });
    expect(writes.get(`${git}/commits`)).toMatchObject({ tree: "tree-1", parents: ["upstream-head"] });
    expect(writes.get(`${git}/refs`)).toEqual({ ref: `refs/heads/${result.branch}`, sha: "submit-commit" });

    // 修改已有 PR 仍从该分支读取 HEAD，且只更新已有引用。
    calls.length = 0;
    await updateSubmissionEntryOnBranch({
      token: "tok-123",
      owner: result.forkOwner,
      repo: result.forkRepo,
      branch: result.branch,
      entry: result.entry,
      submissionPath: result.submissionPath,
      request: result.request,
    });
    expect(calls).toEqual([
      `GET ${git}/refs/heads/${result.branch}`,
      `GET ${git}/commits/upstream-head`,
      `POST ${git}/trees`,
      `POST ${git}/commits`,
      `PATCH ${git}/refs/heads/${result.branch}`,
    ]);
  });
});
