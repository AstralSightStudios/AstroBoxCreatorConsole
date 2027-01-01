import { describe, expect, test } from "bun:test";
import {
  changedCatalogFields,
  diffCatalogEntries,
  splitSemicolonTokens,
} from "../../app/routes/resreview/catalog-diff";
import type { CatalogEntry } from "../../app/logic/publish/catalog";

function entry(overrides: Partial<CatalogEntry> = {}): CatalogEntry {
  return {
    id: "demo",
    name: "Demo",
    restype: "watchface",
    repo_owner: "o",
    repo_name: "r",
    repo_commit_hash: "abc1234",
    icon: "media/icon.png",
    cover: "media/cover.png",
    tags: "a;b",
    device_vendors: "V",
    devices: "d1",
    paid_type: "",
    ...overrides,
  };
}

describe("diffCatalogEntries", () => {
  test("新增资源（无基线）只列出非空字段", () => {
    const changes = diffCatalogEntries(
      undefined,
      entry({ cover: "", paid_type: "" }),
    );
    const fields = changes.map((change) => change.field);
    expect(fields).not.toContain("cover");
    expect(fields).toContain("id");
    expect(fields).toContain("tags");
  });

  test("只保留真正变化的字段", () => {
    const base = entry();
    const next = entry({ repo_commit_hash: "def5678", tags: "a;b;c" });
    const changes = diffCatalogEntries(base, next);
    expect(changes.map((change) => change.field)).toEqual([
      "repo_commit_hash",
      "tags",
    ]);
    const tags = changes.find((change) => change.field === "tags")!;
    expect(tags.oldValue).toBe("a;b");
    expect(tags.newValue).toBe("a;b;c");
  });

  test("paid_type 的 free 与空串视为等价", () => {
    const changes = diffCatalogEntries(
      entry({ paid_type: "free" }),
      entry({ paid_type: "" }),
    );
    expect(changes).toHaveLength(0);
  });

  test("完全一致时无变化", () => {
    expect(diffCatalogEntries(entry(), entry())).toHaveLength(0);
  });

  test("列表型目录字段只调整顺序或空白时不算修改", () => {
    const base = entry({
      tags: "a;b",
      device_vendors: "V1;V2",
      devices: "d1;d2",
    });
    const next = entry({
      tags: " b ; a ",
      device_vendors: "V2;V1",
      devices: "d2;d1",
    });
    expect(diffCatalogEntries(base, next)).toHaveLength(0);
  });

  test("列表型目录字段增删元素仍显示修改", () => {
    const changes = diffCatalogEntries(
      entry({ devices: "d1;d2" }),
      entry({ devices: "d2;d3" }),
    );
    expect(changes).toEqual([
      {
        field: "devices",
        oldValue: "d1;d2",
        newValue: "d2;d3",
      },
    ]);
  });
});

describe("splitSemicolonTokens", () => {
  test("拆分并去除空白与空 token", () => {
    expect(splitSemicolonTokens(" a ; b ;; c ")).toEqual(["a", "b", "c"]);
  });

  test("空串返回空数组", () => {
    expect(splitSemicolonTokens("")).toEqual([]);
  });
});

describe("changedCatalogFields", () => {
  test("CSV 预览只保留变化列并维持目录列顺序", () => {
    const changed = new Set(
      diffCatalogEntries(entry(), entry({ tags: "a;b;c", icon: "media/new.png" })).map(
        (change) => change.field,
      ),
    );
    expect(changedCatalogFields(changed)).toEqual(["icon", "tags"]);
  });
});
