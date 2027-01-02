import { describe, expect, test } from "bun:test";
import { formatDescription, renderDescriptionPreview } from "../../app/logic/publish/description-markdown";
import { buildManifest } from "../../app/logic/publish/manifest";

describe("资源简介 Markdown", () => {
  test("保留选区并可取消格式", () => {
    const bold = formatDescription("支持离线使用", 2, 4, "bold", "");
    expect(bold).toEqual({ value: "支持**离线**使用", start: 4, end: 6 });
    expect(formatDescription(bold.value, bold.start, bold.end, "bold", "")).toEqual({
      value: "支持离线使用", start: 2, end: 4,
    });
  });

  test("未选中文字时选中占位文本", () => {
    expect(formatDescription("简介", 2, 2, "italic", "示例")).toEqual({
      value: "简介*示例*", start: 3, end: 5,
    });
  });

  test("列表以整行为单位，不影响选区结束处的下一行", () => {
    const numbered = formatDescription("一行\n二行\n三行", 1, 6, "ordered", "");
    expect(numbered.value).toBe("1. 一行\n2. 二行\n三行");
    expect(formatDescription(numbered.value, numbered.start, numbered.end, "ordered", "").value)
      .toBe("一行\n二行\n三行");
    expect(formatDescription("说明", 1, 1, "quote", "")).toEqual({
      value: "> 说明", start: 3, end: 3,
    });
    expect(formatDescription("\n内容", 0, 0, "heading", "").value).toBe("## \n内容");
  });

  test("预览格式化文本，清单保留 Markdown 源文", () => {
    const description = "## 功能\n\n- **离线**\n- `示例`";
    const html = renderDescriptionPreview(description);
    expect(html).toContain("<h2>功能</h2>");
    expect(html).toContain("<ul>");
    expect(html).toContain("<strong>离线</strong>");
    expect(html).toContain("<code>示例</code>");
    const result = buildManifest({
      itemId: "demo", itemName: "Demo", description, resourceType: "canopus",
      previews: [], icon: null, cover: null, usePreviewAsCover: false, coverPreviewId: null,
      authors: [], links: [], downloads: [], trialDownloads: [], ext: {},
      enableAstroBoxCreatorFeatures: false,
    });
    expect(JSON.parse(result.manifestJson).item.description).toBe(description);
  });

  test("预览转义 HTML，不加载远程图片或创建跳转链接", () => {
    const html = renderDescriptionPreview(
      '<script>alert(1)</script>\n![<img>](https://example.com/a.png) [地址](https://example.com)',
    );
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("地址");
    expect(html).not.toMatch(/<(script|img|a)\b/i);
    expect(renderDescriptionPreview(" \n ")).toBe("");
  });
});
