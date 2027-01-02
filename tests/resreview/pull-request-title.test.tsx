import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PullRequestTitle } from "../../app/routes/resreview/components/PullRequestTitle";

test("标准投稿标题显示操作和资源名，保留不识别的标题", () => {
  for (const [action, label] of [["Add new", "新增"], ["Update", "更新"], ["Delete", "删除"]]) {
    const title = "[ABCC] " + action + " resource: 逆转裁判";
    const markup = renderToStaticMarkup(<PullRequestTitle title={title} />);
    expect(markup).toContain(label);
    expect(markup).toContain("逆转裁判");
    expect(markup).not.toContain("[ABCC]");
  }
  const custom = "[ABCC] 自定义标题";
  expect(renderToStaticMarkup(<PullRequestTitle title={custom} />)).toBe(custom);
});