import { describe, expect, test } from "bun:test";
import { orderReviewFiles, orderReviewPaths } from "../../app/routes/resreview/file-order";

describe("PR 改动文件顺序", () => {
  test("manifest_v2.json 始终排在第一位", () => {
    expect(
      orderReviewPaths([
        "preview.webp",
        "request.json",
        "manifest_v2.json",
        "icon.webp",
      ]),
    ).toEqual([
      "manifest_v2.json",
      "preview.webp",
      "request.json",
      "icon.webp",
    ]);
  });

  test("带目录的 manifest 也优先，其余保持原顺序", () => {
    const files = [
      { filename: "assets/cover.webp", id: 1 },
      { filename: "nested/manifest_v2.json", id: 2 },
      { filename: "assets/icon.webp", id: 3 },
    ];
    expect(orderReviewFiles(files).map((file) => file.id)).toEqual([2, 1, 3]);
  });
});
