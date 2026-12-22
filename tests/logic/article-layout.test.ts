import { test } from "bun:test";
import assert from "node:assert/strict";
import { insertArticleMedia, selectedArticleImage } from "../../app/logic/publish/article-layout";

const id = "uga:11111111-1111-1111-1111-111111111111";
const inline = `:emoji{id="${id}"}`;
const block = `::sticker{id="${id}"}`;

test("inline emoji stays at the caret and supports adjacent emoji", () => {
  const first = insertArticleMedia("前后", 1, 1, "emoji", id);
  assert.equal(first.value, "前" + inline + "后");
  const second = insertArticleMedia(first.value, first.caret, first.caret, "emoji", id);
  assert.equal(second.value, "前" + inline + inline + "后");
  assert.equal(second.value.slice(second.caret), "后");
});

test("switches between inline, own line and normal image without duplicating media or blank lines", () => {
  const first = insertArticleMedia("前后", 1, 1, "sticker", id);
  assert.equal(first.value, "前\n\n" + block + "\n\n后");
  assert.equal(first.value.slice(first.caret), "后");
  const image = insertArticleMedia(first.value, 3, 3 + block.length, "image", id);
  assert.equal(image.value, `前\n\n::media{id="${id}"}\n\n后`);
  const result = insertArticleMedia(first.value, 3, 3 + block.length, "emoji", id);
  assert.equal(result.value, "前" + inline + "后");
  assert.equal(selectedArticleImage(block), id);
  assert.equal(selectedArticleImage(inline), id);
  assert.equal(selectedArticleImage("other" + block), undefined);
  assert.equal(selectedArticleImage(inline.replace("uga:", "ugv:")), undefined);
});
