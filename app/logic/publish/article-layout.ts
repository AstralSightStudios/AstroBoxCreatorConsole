export type ArticleMediaKind = "image" | "video" | "cover" | "emoji" | "sticker";

// 只在完整选中已有图片指令时复用媒体，避免误替换普通正文。
export function selectedArticleImage(selection: string) {
  return /^(?:::media|::sticker|:emoji)\{id="((?:ugc|uga):[0-9a-f-]{36})"\}$/.exec(selection)?.[1];
}

export function insertArticleMedia(
  body: string, start: number, end: number, kind: Exclude<ArticleMediaKind, "cover">, id: string,
) {
  let before = body.slice(0, start);
  let after = body.slice(end);
  const tag = kind === "emoji" ? ":emoji" : kind === "sticker" ? "::sticker" : "::media";
  const directive = tag + '{id="' + id + '"}';
  if (kind === "emoji") {
    // 将独占一行的图片改回行内时，收回插入块时补的分隔空行。
    if (start !== end && body.startsWith("::", start)) {
      before = before.replace(/\n\n$/, "");
      after = after.replace(/^\n\n/, "");
    }
    if (before.endsWith(":")) before += " ";
  } else {
    if (before && !before.endsWith("\n")) before += "\n\n";
    after = "\n\n" + after.replace(/^\n{1,2}/, "");
  }
  const value = before + directive + after;
  return { value, caret: before.length + directive.length + (kind === "emoji" ? 0 : 2) };
}
