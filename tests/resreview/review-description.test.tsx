import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ReviewDescription } from "../../app/routes/resreview/components/ReviewDescription";

test("资源描述默认预览 Markdown，外链可识别且不会加载远程图片", () => {
  const text = "## 说明\n\n- **重点**\n- [示例](https://example.com)\n![封面](https://example.com/a.png)\n<script>test</script>";
  const markup = renderToStaticMarkup(<ReviewDescription text={text} />);
  expect(markup).toContain('aria-pressed="true"');
  expect(markup).toContain("<h2>说明</h2>");
  expect(markup).toContain("<strong>重点</strong>");
  expect(markup).toContain("含链接");
  expect(markup).not.toMatch(/<(script|img|a|textarea)\b/i);
});

test("空资源描述保留占位符，隐藏预览开关", () => {
  const markup = renderToStaticMarkup(<ReviewDescription text="  " />);
  expect(markup).toContain(">-<");
  expect(markup).not.toContain("aria-pressed");
});
