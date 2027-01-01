import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { GithubPullFile } from "../../app/api/github/pr-review";
import { FileEntry } from "../../app/routes/resreview/components/FileEntry";

test("tmp CSV 文件改动保持原始 diff 横向预览", () => {
  const file = {
    filename: "tmp/owner/repo/resource.csv",
    status: "added",
    additions: 2,
    deletions: 0,
    changes: 2,
    patch: "@@ -0,0 +1,2 @@\n+id,name,tags\n+demo,Demo,a;b;c",
  } as GithubPullFile;

  const html = renderToStaticMarkup(<FileEntry file={file} />);

  expect(html).toContain("id,name,tags");
  expect(html).toContain("demo,Demo,a;b;c");
  expect(html).not.toContain("<table");
  expect(html).not.toContain("当前目录");
  expect(html).not.toContain("本次提交");
});
