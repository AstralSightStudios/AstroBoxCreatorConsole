import MarkdownIt from "markdown-it";

const inlineMarks = { bold: "**", italic: "*", code: "`" };
const lineMarks = { heading: "## ", quote: "> ", list: "- " };
export type DescriptionFormat = keyof typeof inlineMarks | keyof typeof lineMarks | "ordered";

export function formatDescription(
  value: string,
  start: number,
  end: number,
  format: DescriptionFormat,
  placeholder: string,
) {
  if (format === "bold" || format === "italic" || format === "code") {
    const mark = inlineMarks[format];
    const selected = value.slice(start, end);
    const before = value.slice(0, start);
    const after = value.slice(end);
    const wrapped = before.endsWith(mark) && after.startsWith(mark)
      && !(format === "italic" && before.endsWith("**") && after.startsWith("**")
        && !(before.endsWith("***") && after.startsWith("***")));
    if (wrapped) {
      return {
        value: before.slice(0, -mark.length) + selected + after.slice(mark.length),
        start: start - mark.length,
        end: end - mark.length,
      };
    }
    const content = selected || placeholder;
    return {
      value: before + mark + content + mark + after,
      start: start + mark.length,
      end: start + mark.length + content.length,
    };
  }

  // 选区在下一行行首结束时，只处理已选中的行。
  const first = value.slice(0, start).lastIndexOf("\n") + 1;
  const last = value.indexOf("\n", end > start && value[end - 1] === "\n" ? end - 1 : end);
  const lines = value.slice(first, last < 0 ? value.length : last).split("\n");
  const prefix = (index: number) => format === "ordered" ? `${index + 1}. ` : lineMarks[format];
  const remove = lines.every((line, index) => line.startsWith(prefix(index)));
  const block = lines.map((line, index) => remove
    ? line.slice(prefix(index).length)
    : prefix(index) + line
  ).join("\n");
  const cursor = start + (remove ? -prefix(0).length : prefix(0).length);
  return {
    value: value.slice(0, first) + block + (last < 0 ? "" : value.slice(last)),
    start: start === end ? Math.max(first, cursor) : first,
    end: start === end ? Math.max(first, cursor) : first + block.length,
  };
}

const markdown = new MarkdownIt({ html: false, breaks: true, linkify: true });
// 预览只展示排版，避免加载外部图片或从发布表单跳转到外链。
markdown.renderer.rules.link_open = () => '<span class="text-amber-200 underline underline-offset-2">';
markdown.renderer.rules.link_close = () => "</span>";
markdown.renderer.rules.image = (tokens, index) =>
  `[${markdown.utils.escapeHtml(tokens[index].content)}]`;

export function renderDescriptionPreview(value: string) {
  return markdown.render(value);
}
