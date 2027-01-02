import { expect, mock, test } from "bun:test";
import { Theme } from "@radix-ui/themes";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { communityRepoRef, type HistoryPull } from "../../app/api/github/pr-review";
import { CATALOG_CSV_HEADER } from "../../app/logic/publish/catalog";
import type { HistoryRecord } from "../../app/routes/resreview/resource-history";

mock.module("../../app/logic/media-proxy", () => ({
  fetchProxiedMediaUrl: async (url: string) => url,
  fetchProxiedMediaBlob: async (url: string) => new Blob([url.startsWith("new") ? "new" : "old"]),
  useProxiedMediaUrl: () => "",
}));
const { parseRevisions, currentHistoryRecord, findCommitRevision, matchResourceHistory, descriptionChange, coverChanged } =
  await import("../../app/routes/resreview/resource-history");
const { HistoryPanels } = await import("../../app/routes/resreview/components/ResourceHistoryDrawer");
const { ResourceRevisionDiff } = await import("../../app/routes/resreview/components/ResourceRevisionDiff");
const { CommentTimeline } = await import("../../app/routes/resreview/components/CommentTimeline");

const row = (id: string, hash: string) =>
  [id, "同名资源", "watchface", "owner", "repo", hash, "icon.png", "cover.png", "", "", "", ""].join(",");
const legacy = (patch: string) => parseRevisions([{ filename: "index_v2.csv", patch }]).revisions;
const submitted = (mode: string, id: string, original: string | null) => parseRevisions([
  { filename: "tmp/user/repo/resource.csv", patch: "+" + CATALOG_CSV_HEADER + "\n+" + row(id, "next") },
  { filename: "tmp/user/repo/request.json", patch: "+" + JSON.stringify({
    schema_version: 1, mode, original_id: original, base_catalog_commit: "abc1234", base_entry_digest: "digest",
  }) },
]).revisions[0];

function pr(number: number, merged: boolean): HistoryPull {
  return {
    number, state: "closed", title: "同名资源", created_at: "2026-01-01", updated_at: "2026-01-02",
    pull_request: { merged_at: merged ? "2026-01-02" : null },
  };
}

test("目录更新只使用改变的行做前后对比，不计入上下文或重排行", () => {
  const changes = legacy([
    " " + row("context", "base"), "-" + row("same", "123"), "+" + row("same", "123"),
    "-" + row("target", "old"), "+" + row("target", "new"),
  ].join("\n"));
  expect(changes).toHaveLength(1);
  expect(changes[0]).toMatchObject({mode: "edit", previous: {repo_commit_hash: "old"}, next: {repo_commit_hash: "new"}});
  expect(legacy("-" + row("removed", "old"))[0].mode).toBe("delete");
});

test("新投稿以原始目录提交为基线，删除时保留旧行", () => {
  expect(submitted("edit", "new", "old")).toMatchObject({ originalId: "old", baseCommit: "abc1234", next: {id: "new"} });
  expect(submitted("create", "added", null).previous).toBeUndefined();
  const removal = submitted("delete", "old", "old");
  expect(removal.previous?.id).toBe("old");
  expect(removal.next).toBeUndefined();
});

test("单次提交以父提交的 CSV 为基线，整条 PR 保持原始目录基线", () => {
  const record = { ...submitted("edit", "new", "old"), pull: pr(1, true) };
  const revision = findCommitRevision([{
    filename: "tmp/user/repo/resource.csv",
    patch: "-" + row("intermediate", "first") + "\n+" + row("renamed", "second"),
  }], record);
  expect(revision).toMatchObject({
    mode: "edit", previous: { repo_commit_hash: "first" }, next: { repo_commit_hash: "second" },
  });
  expect(record.baseCommit).toBe("abc1234");
  expect(record.previous).toBeUndefined();
  expect(findCommitRevision([{ filename: "README.md", patch: "+text" }], record)).toBeUndefined();
});

test("审核历史默认只显示普通提交、NEEDFIX 和 FIXED，普通时间线不筛选", () => {
  const comments = [
    { id: 1, body: "[ABCC_NEEDFIX_abc] 请修改封面" },
    { id: 2, body: "[ABCC_FIXED_abc] 已修改封面" },
    { id: 3, body: "普通评论" },
  ];
  const commits = [
    { sha: "first", commit: { message: "first" } },
    { sha: "second", commit: { message: "Merge files into one" }, parents: [{ sha: "first" }] },
    { sha: "third", commit: { message: "同步主分支" }, parents: [{ sha: "second" }, { sha: "main" }] },
    { sha: "fourth", commit: { message: "Merge 851dcca into astrobox-submit-1797687799840" } },
  ];
  const history = renderToStaticMarkup(
    <Theme>
      <CommentTimeline comments={comments} commits={commits} renderCommitChanges={(commit) => <div>diff-{commit.sha}</div>} />
    </Theme>,
  );
  expect(history.match(/data-node-index=/g)).toHaveLength(4);
  expect(history).toContain("diff-first");
  expect(history).toContain("diff-second");
  expect(history).not.toContain('data-commit-id="third"');
  expect(history).not.toContain('data-commit-id="fourth"');
  expect(history).toContain('data-comment-id="1"');
  expect(history).toContain('data-comment-id="2"');
  expect(history).not.toContain('data-comment-id="3"');
  const regular = renderToStaticMarkup(<Theme><CommentTimeline comments={comments} commits={commits} /></Theme>);
  expect(regular).toContain('data-comment-id="3"');
  expect(regular).toContain('data-commit-id="third"');
  expect(regular).not.toContain("data-node-index=");
});

test("追溯已合入的 ID 变更，保留未合入的投稿，排除同名作品和未合入的旧 ID", () => {
  const records: HistoryRecord[] = [
    { pull: pr(1, true), ...submitted("create", "old", null) },
    { pull: pr(2, true), ...submitted("create", "other", null) },
    { pull: pr(3, true), ...submitted("edit", "new", "old") },
    { pull: pr(4, false), ...submitted("edit", "new", "other") },
    { pull: { ...pr(5, false), state: "open" }, ...submitted("edit", "new", "new") },
  ];
  expect(matchResourceHistory("NEW", records).map((r) => r.pull.number)).toEqual([5, 4, 3, 1]);
});

test("简介对比保留共同前后文，不拆开 emoji", () => {
  expect(descriptionChange("新版😀完成", "新版😁完成")).toEqual({
    prefix: "新版", suffix: "完成", removed: "😀", added: "😁",
  });
  expect(descriptionChange("", "新内容").added).toBe("新内容");
  expect(descriptionChange("相同", "相同").removed).toBe("");
});

test("封面路径相同但文件改变，以及跨版本复用相同图片", async () => {
  expect(await coverChanged("old/cover.png", "new/cover.png")).toBe(true);
  expect(await coverChanged("old/cover.png", "same/cover.png")).toBe(false);
});

test("改动历史用两次提交各自的 manifest 显示版本和简介增删", () => {
  const client = new QueryClient();
  const revision = legacy("-" + row("demo", "before") + "\n+" + row("demo", "after"))[0];
  for (const [hash, description, version] of [["before", "原有功能", "1.0"], ["after", "新增功能", "2.0"]]) {
    client.setQueryData(["history-manifest", "owner", "repo", hash], {
      item: { name: "作品", description, cover: "cover.png" },
      downloads: { watch: { version } },
    });
  }
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <ResourceRevisionDiff record={{ pull: pr(2, true), ...revision }} repo={communityRepoRef()} />
    </QueryClientProvider>,
  );
  expect(html).toContain("1.0 · before");
  expect(html).toContain("2.0 · after");
  expect(html).toContain("原有</del>");
  expect(html).toContain("新增</ins>");
  client.clear();
});

test("抽屉首次渲染时所有 PR 收起，不挂载改动历史或时间线", () => {
  const repo = communityRepoRef();
  const client = new QueryClient();
  const target = {id: "resource", name: "同名资源", owner: "user"};
  client.setQueryData(["resource-pr-history", repo.owner, repo.name, undefined, target], {
    records: [pr(2, false), pr(1, true)].map((pull) => ({pull, mode: "edit"})), incomplete: false,
  });
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}><HistoryPanels target={target} /></QueryClientProvider>,
  );
  expect(html.match(/aria-expanded="false"/g)).toHaveLength(2);
  expect(html).not.toContain("评论与提交");
  expect(html).not.toContain("改动历史");
  client.clear();
});

test("内嵌改动历史置顶并默认展开当前 PR，去重后其他 PR 仍收起", () => {
  const repo = communityRepoRef();
  const client = new QueryClient();
  const target = { id: "demo", name: "同名资源", owner: "owner" };
  const record = currentHistoryRecord({
    number: 3, title: "当前标题", html_url: "", state: "open",
    head: { ref: "branch", sha: "head" }, base: { ref: "main" },
  }, [{
    filename: "index_v2.csv", status: "modified", additions: 1, deletions: 1, changes: 2,
    patch: "-" + row("demo", "before") + "\n+" + row("demo", "after"),
  }])!;
  expect(record.previous?.repo_commit_hash).toBe("before");
  expect(record.next?.repo_commit_hash).toBe("after");
  client.setQueryData(["resource-pr-history", repo.owner, repo.name, undefined, target], {
    records: [pr(4, true), pr(3, false)].map((pull) => ({ pull, mode: "edit" })), incomplete: false,
  });
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <HistoryPanels target={target} current={{ record, timeline: { comments: [] } }} />
    </QueryClientProvider>,
  );
  const panels = [...html.matchAll(/<section[^>]*><button[^>]*aria-expanded="(true|false)"/g)];
  expect(panels.map((match) => match[1])).toEqual(["true", "false"]);
  expect(html).toContain("评论与提交");
  expect(html).toContain("当前 PR");
  expect(html).toContain("当前标题");
  expect(html.indexOf("当前标题")).toBeLessThan(html.indexOf("同名资源"));
  client.clear();
});

const { CommitChanges } = await import("../../app/routes/resreview/components/CommitChanges");
const { SnapshotContent } = await import("../../app/routes/resreview/components/CommitSnapshot");
const { manifestChanges } = await import("../../app/routes/resreview/components/SnapshotDetails");

test("详情快照逐项比较设备、数组和扩展，保留空值与删除项", () => {
  const changes = manifestChanges(
    { downloads: { watch: { version: "1", size: 0 } }, links: ["旧"], ext: { a: false } },
    { downloads: { watch: { version: "2", size: 0 } }, links: [], ext: { b: null } },
  );
  expect(changes).toEqual([
    { path: "downloads.watch.version", before: "1", after: "2" },
    { path: "links[0]", before: "旧", after: undefined },
    { path: "ext.a", before: "false", after: undefined },
    { path: "ext.b", before: undefined, after: "null" },
  ]);
  expect(manifestChanges({ a: 1, b: 2 }, { b: 2, a: 1 })).toEqual([]);
});

test("卡片仅保留快照按钮，抽屉按当前提交定位作品并列出全部文件", () => {
  const repo = communityRepoRef();
  const client = new QueryClient();
  const files = [{
    filename: "index_v2.csv", status: "modified", additions: 2, deletions: 2, changes: 4,
    patch: ["-" + row("other", "x"), "+" + row("other", "y"), "-" + row("demo", "before"),
      "+" + row("demo", "after").replace("cover.png", "next.png")].join("\n"),
  }, { filename: "extra.bin", status: "added", additions: 0, deletions: 0, changes: 0 }];
  const record = { ...submitted("edit", "demo", "demo"), pull: pr(1, true) };
  const revision = findCommitRevision(files, record);
  client.setQueryData(["history-commit-files", repo.owner, repo.name, "commit42"], files);
  for (const hash of ["before", "after"]) {
    client.setQueryData(["history-manifest", "owner", "repo", hash], {
      item: { name: "作品", description: hash, cover: "cover.png" },
      downloads: { watch: { version: hash } },
    });
  }
  const props = { repo, sha: "commit42", record };
  const render = (body: React.ReactNode) =>
    renderToStaticMarkup(<Theme><QueryClientProvider client={client}>{body}</QueryClientProvider></Theme>);
  const summary = render(<CommitChanges {...props} />);
  expect(summary).toContain("详情快照");
  expect(summary).toContain("改动文件");
  expect(summary).not.toContain("提交版本");
  expect(summary).not.toContain("封面路径");
  expect(summary).not.toContain("清单变更");
  const snapshot = render(<SnapshotContent {...props} files={files} revision={revision} />);
  for (const label of ["封面路径", "提交版本", "downloads.watch.version", "extra.bin", "index_v2.csv", "资源仓库改动", "other", "demo"]) {
    expect(snapshot).toContain(label);
  }
  const noRevision = render(<SnapshotContent {...props} files={files.slice(1)} />);
  expect(noRevision).toContain("extra.bin");
  expect(noRevision).not.toContain("清单变更");
  const unknownBase = render(<ResourceRevisionDiff record={{ ...record, next: revision?.next,
    previous: undefined, baseCommit: undefined }} repo={repo} variant="snapshot" />);
  expect(unknownBase).not.toContain("目录变更");
  client.clear();
});
