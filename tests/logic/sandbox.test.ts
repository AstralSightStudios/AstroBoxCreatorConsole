import { expect, test } from "bun:test";

// Isolate module-level configuration just as a page reload would.
function page(embedded: boolean, query: string, user = "") {
  const run = Bun.spawnSync([process.execPath, "-e", `
    const map = new Map([["ABCC_REPO_ENV_V1", "testenv"]]);
    if (${JSON.stringify(user)}) map.set("ABCC_SANDBOX_USER", ${JSON.stringify(user)});
    globalThis.sessionStorage = {
      getItem: key => map.get(key) ?? null,
      setItem: (key, value) => map.set(key, value),
      removeItem: key => map.delete(key),
    };
    globalThis.window = { sessionStorage, location: { search: ${JSON.stringify(query)} } };
    window.parent = ${embedded} ? {} : window;
    const { sandbox, contentKey, sandboxPage } = await import("./app/config/sandbox.ts");
    const { buildRepoName } = await import("./app/config/publish.ts");
    console.log(JSON.stringify({ sandbox, key: contentKey("drafts"), repo: buildRepoName("Demo"),
      review: sandboxPage("/resreview"), series: sandboxPage("/new-resource?type=series") }));
  `]);
  expect(run.exitCode).toBe(0);
  return JSON.parse(run.stdout.toString());
}

test("standalone ignores the old public repository toggle and embed parameters", () => {
  expect(page(false, "?ab_sandbox=1")).toEqual({
    sandbox: false, key: "drafts", repo: "astrobox-resource-demo", review: true, series: true,
  });
  expect(page(false, "", "tester")).toEqual({
    sandbox: true, key: "sandbox:tester:drafts", repo: "astrobox-sandbox-demo", review: false, series: true,
  });
});

test("embedded console follows its host rather than a standalone window", () => {
  expect(page(true, "?ab_embed=1", "tester").sandbox).toBe(false);
  expect(page(true, "?ab_embed=1&ab_sandbox=1").sandbox).toBe(true);
});
