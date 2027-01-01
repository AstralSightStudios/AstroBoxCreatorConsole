import { describe, expect, test } from "bun:test";
import { validatePublish } from "../../app/logic/publish/validation";

const image = { file: new Blob(), width: 100, height: 100 };
const coverImage = { file: new Blob(), width: 150, height: 100 };

describe("other 类型无包体", () => {
  test("下载元数据没有包体时不报缺少包体", () => {
    const result = validatePublish({
      itemId: "com.example.other",
      itemName: "Example",
      description: "一个由插件接管安装的其它类型资源。",
      tags: ["tool", "plugin", "demo"],
      authors: [{ name: "tester", bindABAccount: true }],
      resourceType: "other",
      previews: [
        { ...coverImage, id: "p1" },
        { ...coverImage, id: "p2" },
        { ...coverImage, id: "p3" },
      ],
      icon: image,
      cover: null,
      usePreviewAsCover: true,
      coverPreviewId: "p1",
      downloads: [{ platformId: "device", version: "1.0", file: null }],
      trialDownloads: [],
      links: [],
      enableAstroBoxCreatorFeatures: false,
      ext: { pluginInstall: { plugin: "install-helper", fallback: "block" } },
    });
    expect(result.errors.join(" ")).not.toContain("缺少包体");
  });
});
