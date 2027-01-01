import { describe, expect, test } from "bun:test";
import {
  containsUrlUnsafeFilename,
  normalizeLinkUrl,
  PUBLISH_TAGS_MIN,
  validateLink,
  validatePublish,
  validatePushQuality,
} from "../../app/logic/publish/validation";
import {
  createUploadItem,
  sanitizeFileName,
} from "../../app/routes/resource/publish/components/uploadUtils";
import {
  COVER_MAX_BYTES,
  ICON_MAX_BYTES,
  PUBLISH_PREVIEWS_MIN,
} from "../../app/logic/publish/pre-publish-checks";

const image = { file: new Blob(), width: 100, height: 100 };
const coverImage = { file: new Blob(), width: 150, height: 100 };

function imageFile(name: string, size = 16, type = "image/png"): File {
  return new File([new Uint8Array(size)], name, { type });
}
const validPreviews = [
  { ...coverImage, id: "preview-1" },
  { ...coverImage, id: "preview-2" },
  { ...coverImage, id: "preview-3" },
];
const validInput = {
  itemId: "com.example.app",
  itemName: "Example",
  description: "一个示例资源，用于演示各项功能。",
  tags: ["tool", "demo", "sample"],
  authors: [{ name: "tester", bindABAccount: true }],
  previews: validPreviews,
  icon: image,
  cover: null,
  usePreviewAsCover: true,
  coverPreviewId: "preview-1",
  downloads: [{ platformId: "device", version: "1.0", file: image }],
  trialDownloads: [],
  links: [],
  enableAstroBoxCreatorFeatures: false,
};

describe("publish validation", () => {
  test("简介为空时拦截发布并说明它参与算法与推流", () => {
    for (const description of ["", "   ", "\n\t "]) {
      const joined = validatePublish({ ...validInput, description }).errors.join();
      expect(joined).toContain("请填写资源简介");
      expect(joined).toContain("参与算法与推流");
    }
  });

  test("标签数量不足时拦截发布并说明它参与搜索与推流", () => {
    // 下限为 3：恰好 3 个通过，2 个拦截
    expect(PUBLISH_TAGS_MIN).toBe(3);
    expect(
      validatePublish({ ...validInput, tags: ["a", "b", "c"] }).errors,
    ).toEqual([]);
    const joined = validatePublish({ ...validInput, tags: ["a", "b"] }).errors.join();
    expect(joined).toContain("标签数量不足");
    expect(joined).toContain("参与搜索与推流");
    expect(joined).toContain("与资源功能贴合");
    expect(
      validatePublish({ ...validInput, tags: [] }).errors.join(),
    ).toContain("标签数量不足");
  });

  test("空白标签不计入有效数量", () => {
    // 3 个有效标签 + 若干空白段：空白不算数也不影响通过
    expect(
      validatePushQuality("简介", ["a", " ", "b", "", "  ", "c"]),
    ).toEqual([]);
    // 去掉 c 后只剩 2 个有效标签，应拦截
    expect(validatePushQuality("简介", ["a", " ", "b", ""])).toHaveLength(1);
  });

  test("敏感内容标记不算标签", () => {
    // 2 个真正的标签 + 系统标记：仍然不够 3 个
    expect(validatePushQuality("简介", ["a", "b", "<__NSFW__>"])).toHaveLength(1);
    expect(validatePushQuality("简介", ["a", "b", "c", "<__NSFW__>"])).toEqual([]);
  });

  test("敏感内容的标记与原因必须成对", () => {
    const nsfwIssues = (tags: string[], ext: unknown) =>
      validatePublish({ ...validInput, tags, ext }).issues.filter((issue) => issue.field === "nsfw");

    expect(nsfwIssues(["a", "b", "c"], {})).toEqual([]);
    expect(nsfwIssues(["a", "b", "c", "<__NSFW__>"], { nsfw: { reason: "含血腥画面" } })).toEqual([]);

    const noReason = nsfwIssues(["a", "b", "c", "<__NSFW__>"], {});
    expect(noReason).toHaveLength(1);
    expect(noReason[0].message).toContain("没有填写原因");
    expect(nsfwIssues(["a", "b", "c", "<__NSFW__>"], { nsfw: { reason: "   " } })).toHaveLength(1);

    const noTag = nsfwIssues(["a", "b", "c"], { nsfw: { reason: "含血腥画面" } });
    expect(noTag).toHaveLength(1);
    expect(noTag[0].message).toContain("客户端不会模糊封面");
  });

  test("第一个作者必须有用户名且关联 AstroBox 账号", () => {
    const emptyNameIssues = validatePublish({
      ...validInput,
      authors: [{ name: "   ", bindABAccount: true }],
    }).issues;
    expect(
      emptyNameIssues.find((issue) => issue.field === "authors")?.message,
    ).toContain("第一个作者的 AstroBox 用户名");

    const unboundIssues = validatePublish({
      ...validInput,
      authors: [{ name: "tester", bindABAccount: false }],
    }).issues;
    expect(
      unboundIssues.find((issue) => issue.field === "authors")?.message,
    ).toContain("必须关联 AstroBox 账号");

    expect(
      validatePublish({ ...validInput, authors: [] }).errors.join(),
    ).toContain("请至少添加一个作者");
  });

  test("预览图少于下限时拦截发布", () => {
    expect(PUBLISH_PREVIEWS_MIN).toBe(3);
    for (const count of [0, 1, 2]) {
      const previews = Array.from({ length: count }, (_, index) => ({
        ...coverImage,
        id: `preview-${index + 1}`,
      }));
      const issues = validatePublish({
        ...validInput,
        previews,
        coverPreviewId: previews[0]?.id ?? null,
      }).issues;
      const previewIssue = issues.find((issue) => issue.field === "previews");
      expect(previewIssue?.message).toContain(`至少上传 ${PUBLISH_PREVIEWS_MIN} 张预览图`);
    }
    // 恰好 3 张通过
    expect(validatePublish(validInput).errors).toEqual([]);
  });

  test("bypasses minimum preview count silently when allowFewerPreviews is enabled", () => {
    for (const count of [0, 1, 2]) {
      const previews = Array.from({ length: count }, (_, index) => ({
        ...coverImage,
        id: `preview-${index + 1}`,
      }));
      expect(
        validatePublish({
          ...validInput,
          usePreviewAsCover: false,
          cover: coverImage,
          previews,
          allowFewerPreviews: true,
        }).errors,
      ).toEqual([]);
    }
  });

  test("表盘、模块与资源包只需一张预览图", () => {
    const singlePreview = [{ ...coverImage, id: "preview-1" }];
    // 发布页实际提交的形态：预览图与封面是两份独立素材（usePreviewAsCover=false）。
    const independentCover = {
      ...coverImage,
      id: "cover",
      name: "cover.png",
      file: imageFile("cover.png", 16),
    };
    const independentPreview = {
      ...coverImage,
      id: "p-1",
      name: "shot-1.png",
      file: imageFile("shot-1.png", 16),
    };
    for (const resourceType of ["watchface", "canopus", "res_pack"] as const) {
      expect(
        validatePublish({
          ...validInput,
          resourceType,
          previews: singlePreview,
          coverPreviewId: "preview-1",
        }).issues.filter((issue) => issue.field === "previews"),
      ).toEqual([]);
      expect(
        validatePublish({
          ...validInput,
          resourceType,
          usePreviewAsCover: false,
          coverPreviewId: null,
          cover: independentCover,
          previews: [independentPreview],
        }).issues.filter((issue) => issue.field === "previews"),
      ).toEqual([]);
      const emptyIssue = validatePublish({
        ...validInput,
        resourceType,
        previews: [],
        coverPreviewId: null,
      }).issues.find((issue) => issue.field === "previews");
      expect(emptyIssue?.message).toContain("至少上传 1 张");
    }
    // 快应用仍要求三张。
    const quickAppIssue = validatePublish({
      ...validInput,
      resourceType: "quick_app",
      previews: singlePreview,
      coverPreviewId: "preview-1",
    }).issues.find((issue) => issue.field === "previews");
    expect(quickAppIssue?.message).toContain("至少上传 3 张");
  });

  test("复用封面的预览图不占用最低数量名额", () => {
    const coverFile = imageFile("cover.png", 16);
    const reused = { ...coverImage, id: "p-reused", name: "cover.png", file: coverFile };
    const cover = { ...coverImage, name: "cover.png", file: coverFile };
    const base = {
      ...validInput,
      usePreviewAsCover: false,
      coverPreviewId: null,
      cover,
    };
    const independentPreviews = [
      { ...coverImage, id: "p-2", name: "shot-2.png", file: imageFile("shot-2.png", 16) },
      { ...coverImage, id: "p-3", name: "shot-3.png", file: imageFile("shot-3.png", 16) },
    ];

    const blocked = validatePublish({
      ...base,
      previews: [reused, ...independentPreviews],
    }).issues;
    const previewIssue = blocked.find((issue) => issue.field === "previews");
    expect(previewIssue?.message).toContain(`至少上传 ${PUBLISH_PREVIEWS_MIN} 张预览图`);
    expect(previewIssue?.message).toContain("复用封面文件，不计入");

    // 再补一张独立预览图后满足下限。
    expect(
      validatePublish({
        ...base,
        previews: [
          reused,
          ...independentPreviews,
          { ...coverImage, id: "p-4", name: "shot-4.png", file: imageFile("shot-4.png", 16) },
        ],
      }).errors,
    ).toEqual([]);
  });

  test("预览图逐张问题携带 previewId，便于定位到单张图片", () => {
    const oversized = {
      ...coverImage,
      id: "preview-oversized",
      imageMeta: { format: "gif" as const, animated: true, frames: 601 },
    };
    const issues = validatePublish({
      ...validInput,
      previews: [oversized, ...validPreviews.slice(0, 2)],
    }).issues;
    const previewIssue = issues.find((issue) => issue.field === "previews");
    expect(previewIssue?.previewId).toBe("preview-oversized");
  });

  test("预览图采用 600KB / 1MB 单一硬门槛", () => {
    const maxStatic = {
      id: "preview-max-static",
      name: "max-static.webp",
      file: imageFile("max-static.webp", 600 * 1024),
      width: 800,
      height: 600,
      imageMeta: { format: "webp" as const, animated: false },
    };
    const maxAnimated = {
      id: "preview-max-anim",
      name: "max-anim.webp",
      file: imageFile("max-anim.webp", 1024 * 1024),
      width: 400,
      height: 400,
      imageMeta: {
        format: "webp" as const,
        animated: true,
        frames: 200,
        durationMs: 3000,
        peakFps: 60,
      },
    };
    expect(
      validatePublish({
        ...validInput,
        previews: [maxStatic, maxAnimated, validPreviews[0]],
      }).errors,
    ).toEqual([]);

    const failStatic = {
      ...maxStatic,
      id: "preview-fail-static",
      file: imageFile("fail-static.webp", 600 * 1024 + 1),
    };
    const blocked = validatePublish({
      ...validInput,
      previews: [failStatic, ...validPreviews.slice(0, 2)],
    });
    expect(blocked.issues.some((issue) => issue.previewId === "preview-fail-static")).toBe(true);

    const failAnimated = {
      ...maxAnimated,
      id: "preview-fail-anim",
      file: imageFile("fail-anim.webp", 1024 * 1024 + 1),
    };
    expect(
      validatePublish({
        ...validInput,
        previews: [failAnimated, ...validPreviews.slice(0, 2)],
      }).issues.some((issue) => issue.previewId === "preview-fail-anim"),
    ).toBe(true);
  });

  test("新增 GIF 被拒绝，编辑回填的既有 GIF 不自动删除", () => {
    const gif = {
      id: "preview-gif",
      name: "anim.gif",
      file: imageFile("anim.gif", 16, "image/gif"),
      width: 400,
      height: 400,
      imageMeta: {
        format: "gif" as const,
        animated: true,
        frames: 20,
        durationMs: 1000,
        peakFps: 20,
      },
    };
    expect(
      validatePublish({
        ...validInput,
        previews: [gif, ...validPreviews.slice(0, 2)],
      }).errors.join(" "),
    ).toContain("GIF 动图已禁用");

    expect(
      validatePublish({
        ...validInput,
        previews: [
          { ...gif, source: "existing" as const, skipUpload: true },
          ...validPreviews.slice(0, 2),
        ],
      }).errors,
    ).toEqual([]);
  });

  test("图标 100KB 硬门槛", () => {
    expect(
      validatePublish({
        ...validInput,
        icon: {
          ...image,
          name: "icon.webp",
          file: imageFile("icon.webp", ICON_MAX_BYTES + 1),
          imageMeta: { format: "webp", animated: false },
        },
      }).errors.join(" "),
    ).toContain("100 KB");
  });

  test("简介与标签同时不合规时两条错误都给出", () => {
    const issues = validatePushQuality("", ["only-one"]);
    expect(issues).toHaveLength(2);
    expect(issues.map((issue) => issue.message).join()).toContain("请填写资源简介");
    expect(issues.map((issue) => issue.message).join()).toContain("标签数量不足");
    // 字段归属决定滚动闪烁的落点
    expect(issues.map((issue) => issue.field)).toEqual(["description", "tags"]);
  });

  test("每条校验项都带字段归属，供滚动闪烁定位", () => {
    expect(validatePushQuality("", []).map((issue) => issue.field)).toEqual([
      "description",
      "tags",
    ]);
    const cases: Array<[Parameters<typeof validatePublish>[0], string]> = [
      [{ ...validInput, itemName: " " }, "itemName"],
      [{ ...validInput, itemId: "" }, "itemId"],
      [{ ...validInput, resourceType: "res_pack", itemId: "Bad Id" }, "itemId"],
      [{ ...validInput, icon: null }, "icon"],
      [{ ...validInput, previews: [] }, "previews"],
      [{ ...validInput, cover: null, usePreviewAsCover: false }, "cover"],
      [{ ...validInput, downloads: [] }, "downloads"],
      [
        {
          ...validInput,
          downloads: [{ platformId: "", version: "", file: null }],
        },
        "downloads",
      ],
      [
        {
          ...validInput,
          trialDownloads: [{ platformId: "d", version: "", file: null }],
        },
        "trialDownloads",
      ],
      [{ ...validInput, links: [{ icon: "i", title: "t", url: "http://x" }] }, "links"],
      // 加密一致性错误落在 ext 的开关上，不是下载行
      [
        {
          ...validInput,
          downloads: [
            {
              platformId: "device",
              version: "1.0",
              file: image,
              encryptOnUpload: true,
            },
          ],
        },
        "creatorFeatures",
      ],
    ];
    for (const [input, field] of cases) {
      const issues = validatePublish(input).issues;
      expect(issues.length).toBeGreaterThan(0);
      expect(issues[0].field).toBe(field as never);
    }
  });

  test("开了 ext 开关但既无加密也无付费映射时拦截", () => {
    // 已确认下载配置里没有付费平台映射，且没有任何设备开加密 → 拦截
    const blocked = validatePublish({
      ...validInput,
      enableAstroBoxCreatorFeatures: true,
      hasPaidPlatformMapping: false,
    }).errors.join();
    expect(blocked).toContain("多请求一次拿不到内容的购买信息");
    expect(
      validatePublish({
        ...validInput,
        enableAstroBoxCreatorFeatures: true,
        hasPaidPlatformMapping: false,
      }).issues.some((issue) => issue.field === "creatorFeatures"),
    ).toBe(true);

    // 有加密包体 → 放行
    expect(
      validatePublish({
        ...validInput,
        enableAstroBoxCreatorFeatures: true,
        hasPaidPlatformMapping: false,
        downloads: [
          {
            platformId: "device",
            version: "1.0",
            file: image,
            encryptOnUpload: true,
          },
        ],
      }).errors,
    ).toEqual([]);

    // 有付费平台映射 → 放行
    expect(
      validatePublish({
        ...validInput,
        enableAstroBoxCreatorFeatures: true,
        hasPaidPlatformMapping: true,
      }).errors,
    ).toEqual([]);

    // 开关关着 → 本条不适用
    expect(
      validatePublish({
        ...validInput,
        hasPaidPlatformMapping: false,
      }).errors,
    ).toEqual([]);
  });

  test("付费映射尚未查出时不拦截（fail-open）", () => {
    expect(
      validatePublish({
        ...validInput,
        enableAstroBoxCreatorFeatures: true,
      }).errors,
    ).toEqual([]);
    expect(
      validatePublish({
        ...validInput,
        enableAstroBoxCreatorFeatures: true,
        hasPaidPlatformMapping: undefined,
      }).errors,
    ).toEqual([]);
  });

  test("资源 ID 格式不合规时拦截发布（按资源类型）", () => {
    // 资源包：只允许小写字母、数字、下划线、连字符
    expect(
      validatePublish({ ...validInput, resourceType: "res_pack", itemId: "My Theme" })
        .errors.join(),
    ).toContain("小写字母");
    expect(
      validatePublish({ ...validInput, resourceType: "res_pack", itemId: "奶蛙" })
        .errors.join(),
    ).toContain("小写字母");
    expect(
      validatePublish({ ...validInput, resourceType: "res_pack", itemId: "a".repeat(65) })
        .errors.join(),
    ).toContain("最长");
    expect(
      validatePublish({ ...validInput, resourceType: "res_pack", itemId: "my-theme" })
        .errors,
    ).toEqual([]);

    // 表盘与模块沿用各自既有规则
    expect(
      validatePublish({ ...validInput, resourceType: "watchface", itemId: "123456789012" })
        .errors.join(),
    ).toContain("9798");
    // 模块不再强制 canopus_ 前缀，仅校验模块名字符集
    expect(
      validatePublish({ ...validInput, resourceType: "canopus", itemId: "bluetooth" })
        .errors,
    ).toEqual([]);
    expect(
      validatePublish({ ...validInput, resourceType: "canopus", itemId: "蓝牙.音频" })
        .errors.join(),
    ).toContain("仅支持");
  });

  test("资源包与模块类型只接受小米设备", () => {
    const vivoRow = {
      platformId: "vivowgt2",
      version: "1.0.0",
      file: image,
      vendor: "vivo",
    };
    const xiaomiRow = {
      platformId: "xmb10",
      version: "1.0.0",
      file: image,
      vendor: "xiaomi",
    };

    for (const resourceType of ["res_pack", "canopus"] as const) {
      const vivoResult = validatePublish({
        ...validInput,
        resourceType,
        itemId: resourceType === "res_pack" ? "my-theme" : "bluetooth",
        downloads: [vivoRow],
      });
      expect(vivoResult.errors.join()).toContain("仅支持小米设备");
      expect(vivoResult.errors.join()).toContain("vivowgt2");

      expect(
        validatePublish({
          ...validInput,
          resourceType,
          itemId: resourceType === "res_pack" ? "my-theme" : "bluetooth",
          downloads: [xiaomiRow],
        }).errors,
      ).toEqual([]);
    }

    // 快应用与表盘仍然允许 vivo。
    expect(
      validatePublish({
        ...validInput,
        resourceType: "quick_app",
        downloads: [vivoRow],
      }).errors,
    ).toEqual([]);
  });

  test("试用下载里的非小米设备同样被拦截", () => {
    const result = validatePublish({
      ...validInput,
      resourceType: "res_pack",
      itemId: "my-theme",
      trialDownloads: [
        { platformId: "vivowgt2", version: "1.0.0", file: image, vendor: "vivo" },
      ],
    });
    expect(result.issues.map((issue) => issue.field)).toContain("trialDownloads");
    expect(result.errors.join()).toContain("试用下载");
  });

  test("未指定资源类型时不对 ID 做格式校验", () => {
    expect(validatePublish(validInput).errors).toEqual([]);
  });

  test("accepts complete input and rejects required fields and rows", () => {
    expect(validatePublish(validInput).errors).toEqual([]);
    const result = validatePublish({
      ...validInput,
      itemId: "",
      itemName: "",
      previews: [],
      icon: { ...image, width: 100, height: 90 },
      downloads: [{ platformId: "", version: "", file: null }],
      trialDownloads: [{ platformId: "device", version: "", file: null }],
    });
    expect(result.errors.join(" ")).toContain("资源名称");
    expect(result.errors.join(" ")).toContain("资源 ID");
    expect(result.errors.join(" ")).toContain("正方形");
    expect(result.errors.join(" ")).toContain("预览图");
    expect(result.errors.join(" ")).toContain("正式下载第 1 行");
    expect(result.errors.join(" ")).toContain("试用下载第 1 行");
  });

  test("rejects cover with wrong aspect ratio or over the size limit", () => {
    const wrongRatioPreview = validatePublish({
      ...validInput,
      previews: [
        { ...image, id: "preview" },
        { ...coverImage, id: "preview-2" },
        { ...coverImage, id: "preview-3" },
      ],
      coverPreviewId: "preview",
    });
    expect(wrongRatioPreview.errors.join(" ")).toContain("3:2");

    const wrongRatioUpload = validatePublish({
      ...validInput,
      usePreviewAsCover: false,
      coverPreviewId: null,
      cover: image,
    });
    expect(wrongRatioUpload.errors.join(" ")).toContain("3:2");

    // 两位小数口径：1499×1000 比值 1.499，四舍五入后为 1.50，允许提交。
    const roundedCover = validatePublish({
      ...validInput,
      usePreviewAsCover: false,
      coverPreviewId: null,
      cover: { ...coverImage, width: 1499, height: 1000 },
    });
    expect(roundedCover.errors).toEqual([]);

    // 但 151×100 比值 1.51，第二位小数已经偏离，仍要拦下。
    const nearMiss = validatePublish({
      ...validInput,
      usePreviewAsCover: false,
      coverPreviewId: null,
      cover: { ...coverImage, width: 151 },
    });
    expect(nearMiss.errors.join(" ")).toContain("3:2");
    expect(nearMiss.errors.join(" ")).toContain("151×100");

    const oversized = validatePublish({
      ...validInput,
      usePreviewAsCover: false,
      coverPreviewId: null,
      cover: { ...coverImage, file: new Blob([new Uint8Array(COVER_MAX_BYTES + 1)]) },
    });
    expect(oversized.errors.join(" ")).toContain("600 KB");
    expect(oversized.errors.join(" ")).toContain("601 KB");

    const hugeCover = validatePublish({
      ...validInput,
      usePreviewAsCover: false,
      coverPreviewId: null,
      cover: { ...coverImage, file: new Blob([new Uint8Array(2 * 1024 * 1024)]) },
    });
    expect(hugeCover.errors.join(" ")).toContain("2.00 MB");

    const unreadable = validatePublish({
      ...validInput,
      usePreviewAsCover: false,
      coverPreviewId: null,
      cover: { file: new Blob() },
    });
    expect(unreadable.errors.join(" ")).toContain("无法读取");
  });

  test("rejects animated icon and cover", () => {
    const animatedMeta = { format: "gif" as const, animated: true };
    const animatedIcon = validatePublish({
      ...validInput,
      icon: { ...image, imageMeta: animatedMeta },
    });
    expect(animatedIcon.errors.join(" ")).toContain("图标不支持动图");

    const animatedCover = validatePublish({
      ...validInput,
      usePreviewAsCover: false,
      coverPreviewId: null,
      cover: { ...coverImage, imageMeta: animatedMeta },
    });
    expect(animatedCover.errors.join(" ")).toContain("封面不支持动图");
  });

  test("reports invalid links without blocking publishing", () => {
    expect(validateLink({ icon: "", title: "", url: "" })).toBeNull();
    expect(validateLink({ icon: "Link", title: "", url: "" })).toContain("标题、网址");
    expect(validateLink({ icon: "", title: "Site", url: "https://example.com" })).toContain("图标");
    expect(validateLink({ icon: "Link", title: "Site", url: "http://example.com" })).toContain("HTTPS");
    expect(validateLink({ icon: "Link", title: "Site", url: "https://example.com" })).toBeNull();
    expect(validateLink({ icon: "Link", title: "Site", url: "`https://example.com`" })).toBeNull();
    expect(normalizeLinkUrl("`https://example.com`")).toBe("https://example.com");
    const result = validatePublish({
      ...validInput,
      links: [{ icon: "Link", title: "Site", url: "http://example.com" }],
    });
    expect(result.errors.join(" ")).toContain("外部链接填写不完整");
    expect(result.linkErrors[0]).toContain("HTTPS");
  });

  test("rejects SVG images regardless of where they entered the form", () => {
    // 上传入口已拦过一道，这里覆盖草稿恢复 / 编辑模式从仓库回填的存量 SVG
    const svgIcon = validatePublish({ ...validInput, icon: { ...image, name: "icon.svg" } });
    expect(svgIcon.errors.join(" ")).toContain("SVG");
    expect(svgIcon.errors.join(" ")).toContain("图标「icon.svg」");
    expect(svgIcon.issues.some((issue) => issue.field === "icon")).toBe(true);

    const svgPreview = validatePublish({
      ...validInput,
      previews: [
        { ...coverImage, id: "p1", name: "media/shot-1.png" },
        { ...coverImage, id: "p2", name: "media/shot-2.svg" },
        { ...coverImage, id: "p3", name: "media/shot-3.png" },
      ],
      coverPreviewId: "p1",
    });
    expect(svgPreview.errors.join(" ")).toContain("预览图 2「media/shot-2.svg」");
    expect(svgPreview.errors.join(" ")).not.toContain("shot-1.png");
    // 字段归属决定滚动闪烁的落点，指向第一张出问题的图
    expect(svgPreview.issues.some((issue) => issue.field === "previews")).toBe(true);

    // 位图不受影响（coverPreviewId 要跟着指向新的 preview id）
    expect(
      validatePublish({
        ...validInput,
        icon: { ...image, name: "media/icon.png" },
        previews: [
          { ...coverImage, id: "p1", name: "media/shot-1.png" },
          { ...coverImage, id: "p2", name: "media/shot-2.png" },
          { ...coverImage, id: "p3", name: "media/shot-3.png" },
        ],
        coverPreviewId: "p1",
      }).errors,
    ).toEqual([]);
  });

  test("rejects referenced filenames containing URL-unsafe characters", () => {
    const result = validatePublish({
      ...validInput,
      previews: [
        { ...coverImage, id: "p1", name: "20260817111124#2.png" },
        { ...coverImage, id: "p2", name: "clean.png" },
        { ...coverImage, id: "p3", name: "clean-2.png" },
      ],
      downloads: [
        { platformId: "device", version: "1.0", file: image, existingFileName: "pkg?1.bin" },
      ],
    });
    const joined = result.errors.join(" ");
    expect(joined).toContain("重命名后重新上传");
    expect(joined).toContain("预览图 1「20260817111124#2.png」");
    expect(joined).toContain("正式包「pkg?1.bin」");
    expect(joined).not.toContain("clean.png");

    const clean = validatePublish({
      ...validInput,
      previews: [
        { ...coverImage, id: "p2", name: "clean.png" },
        { ...coverImage, id: "p3", name: "clean-2.png" },
        { ...coverImage, id: "p4", name: "clean-3.png" },
      ],
      cover: null,
      usePreviewAsCover: true,
      coverPreviewId: "p2",
    });
    expect(clean.errors.filter((e) => e.includes("重命名"))).toEqual([]);
  });

  test("requires enableAstroBoxCreatorFeatures when a download row is encrypted", () => {
    const encryptedRow = {
      platformId: "device",
      version: "1.0",
      file: image,
      encryptOnUpload: true,
    };

    // 加密上传但未开启开关：拦截，并点名具体设备
    const blocked = validatePublish({
      ...validInput,
      downloads: [encryptedRow],
      enableAstroBoxCreatorFeatures: false,
    });
    const joined = blocked.errors.join(" ");
    expect(joined).toContain("启用购买与资源加密相关功能");
    expect(joined).toContain("device");
    expect(joined).toContain("不解密");

    // 加密上传且已开启开关：放行
    const allowed = validatePublish({
      ...validInput,
      downloads: [encryptedRow],
      enableAstroBoxCreatorFeatures: true,
    });
    expect(allowed.errors).toEqual([]);

    // 未加密且未开启开关：与本次改动无关，不产生提示
    expect(validatePublish(validInput).errors).toEqual([]);

    // encryptOnUpload 为 false / undefined 均视为未加密
    expect(
      validatePublish({
        ...validInput,
        downloads: [{ ...encryptedRow, encryptOnUpload: false }],
      }).errors,
    ).toEqual([]);

    // 多设备加密时列出全部设备标识
    const multi = validatePublish({
      ...validInput,
      downloads: [
        encryptedRow,
        { platformId: "device2", version: "1.0", file: image, encryptOnUpload: true },
      ],
      enableAstroBoxCreatorFeatures: false,
    }).errors.join(" ");
    expect(multi).toContain("device、device2");

    // 试用包体不支持加密上传，即便误带 encryptOnUpload 也不参与判断
    expect(
      validatePublish({
        ...validInput,
        trialDownloads: [encryptedRow],
        enableAstroBoxCreatorFeatures: false,
      }).errors,
    ).toEqual([]);
  });
});

describe("publish validation: 资源强制更新", () => {
  const forceIssues = (ext: unknown) =>
    validatePublish({ ...validInput, ext }).issues.filter((issue) => issue.field === "forceUpdate");

  test("没有声明或声明合法时不拦截", () => {
    expect(forceIssues(undefined)).toEqual([]);
    expect(forceIssues({})).toEqual([]);
    expect(forceIssues({ forceUpdate: { version: "1.0", strategy: "prompt", reason: "修复闪退" } })).toEqual([]);
    expect(forceIssues({ forceUpdate: { version: "1.0", strategy: "silent" } })).toEqual([]);
  });

  test("写法有误会拦截，并落到 forceUpdate 字段", () => {
    const missingVersion = forceIssues({ forceUpdate: { strategy: "prompt" } });
    expect(missingVersion).toHaveLength(1);
    expect(missingVersion[0]?.message).toContain("资源强制更新设置有误");

    expect(forceIssues({ forceUpdate: { version: "1.0", strategy: "force" } })).toHaveLength(1);
    expect(forceIssues({ forceUpdate: "silent" })).toHaveLength(1);
  });

  test("绑定的版本对不上下载项只是警告，不拦截发布", () => {
    expect(forceIssues({ forceUpdate: { version: "0.9", strategy: "silent" } })).toEqual([]);
  });
});

describe("publish validation: 插件接管安装", () => {
  const pluginIssues = (ext: unknown) =>
    validatePublish({ ...validInput, ext }).issues.filter((issue) => issue.field === "pluginInstall");

  test("没有声明或声明合法时不拦截", () => {
    expect(pluginIssues(undefined)).toEqual([]);
    expect(pluginIssues({})).toEqual([]);
    expect(pluginIssues({ pluginInstall: { plugin: "my-plugin" } })).toEqual([]);
    expect(pluginIssues({ pluginInstall: { plugin: "my-plugin", fallback: "download", data: { sku: "a" } } })).toEqual([]);
  });

  test("写法有误会拦截（客户端会整体忽略），并落到 pluginInstall 字段", () => {
    const noPlugin = pluginIssues({ pluginInstall: {} });
    expect(noPlugin).toHaveLength(1);
    expect(noPlugin[0]?.message).toContain("插件接管安装设置有误");

    expect(pluginIssues({ pluginInstall: { plugin: "a/b" } })).toHaveLength(1);
    expect(pluginIssues({ pluginInstall: { plugin: "p", fallback: "retry" } })).toHaveLength(1);
    expect(pluginIssues({ pluginInstall: { plugin: "p", data: "x".repeat(16 * 1024) } })).toHaveLength(1);
    expect(pluginIssues({ pluginInstall: "my-plugin" })).toHaveLength(1);
  });
});

describe("publish validation: 插件接管免上传包体", () => {
  const pluginExt = { pluginInstall: { plugin: "Azki Server", data: { rid: "114514" }, fallback: "block" } };
  const metadataOnly = [{ platformId: "device", version: "1.0", file: null }];

  test("合法 block 声明允许每台设备仅填写版本", () => {
    expect(validatePublish({ ...validInput, downloads: metadataOnly, ext: pluginExt }).errors).toEqual([]);
    expect(validatePublish({ ...validInput, downloads: metadataOnly, ext: { pluginInstall: { plugin: "other" } } }).errors).toEqual([]);
  });

  test("没有设备行、设备未选或版本为空仍会拦截", () => {
    for (const downloads of [[], [{ platformId: "", version: "1.0", file: null }], [{ platformId: "device", version: " ", file: null }]]) {
      expect(validatePublish({ ...validInput, downloads, ext: pluginExt }).issues.some((issue) => issue.field === "downloads")).toBe(true);
    }
  });

  test("download 兜底及非法声明不能免包体，已有包体的正常下载兜底不受影响", () => {
    for (const pluginInstall of [
      { plugin: "p", fallback: "download" },
      { plugin: "a/b", fallback: "block" },
      { plugin: "p", data: "x".repeat(16 * 1024) },
    ]) {
      expect(validatePublish({ ...validInput, downloads: metadataOnly, ext: { pluginInstall } }).errors.join()).toContain("缺少包体");
    }
    expect(validatePublish({ ...validInput, ext: { pluginInstall: { plugin: "p", fallback: "download" } } }).errors).toEqual([]);
  });

  test("试用包仍然必须上传文件", () => {
    const issues = validatePublish({ ...validInput, downloads: metadataOnly, trialDownloads: metadataOnly, ext: pluginExt }).issues;
    expect(issues).toEqual([{ field: "trialDownloads", message: "试用下载第 1 行缺少包体。" }]);
  });
});

describe("publish validation: 模块的最低 Canopus 管理器版本", () => {
  const canopusIssues = (resourceType: "canopus" | "watchface", ext: unknown) =>
    validatePublish({ ...validInput, resourceType, ext }).issues.filter((issue) => issue.field === "canopusManager");

  test("没填或写得对：不拦截", () => {
    expect(canopusIssues("canopus", {})).toEqual([]);
    expect(canopusIssues("canopus", { canopusManager: { minVersion: "2.0.3" } })).toEqual([]);
    expect(canopusIssues("canopus", { canopusManager: { minVersion: 131075 } })).toEqual([]);
  });

  test("模块资源写错会拦截（客户端会静默当成不限），并落到 canopusManager 字段", () => {
    for (const bad of ["2", "1.256.0", "v", "2.0.3-beta"]) {
      const issues = canopusIssues("canopus", { canopusManager: { minVersion: bad } });
      expect(issues).toHaveLength(1);
      expect(issues[0]?.message).toContain("Canopus 管理器版本要求有误");
    }
    expect(canopusIssues("canopus", { canopusManager: {} })).toHaveLength(1);
    expect(canopusIssues("canopus", { canopusManager: "2.0.3" })).toHaveLength(1);
  });

  test("其它类型的资源表单里没有这一项，残留的值不拦截", () => {
    expect(canopusIssues("watchface", { canopusManager: { minVersion: "oops" } })).toEqual([]);
  });
});

describe("filename sanitization", () => {
  test("detects URL-unsafe characters", () => {
    expect(containsUrlUnsafeFilename("a#b.png")).toBe(true);
    expect(containsUrlUnsafeFilename("a?b.png")).toBe(true);
    expect(containsUrlUnsafeFilename("100%.png")).toBe(true);
    expect(containsUrlUnsafeFilename("Frame 6-2 1.png")).toBe(false);
  });

  test("sanitizeFileName replaces unsafe characters with dashes", () => {
    expect(sanitizeFileName("20260817111124#2.png")).toBe("20260817111124-2.png");
    expect(sanitizeFileName("a?b%c.png")).toBe("a-b-c.png");
    expect(sanitizeFileName("clean.png")).toBe("clean.png");
  });

  test("createUploadItem keeps safe filenames untouched", () => {
    const item = createUploadItem(new File([new Uint8Array([1])], "shot3.png"));
    expect(item.name).toBe("shot3.png");
    expect(containsUrlUnsafeFilename(item.name)).toBe(false);
  });
});

test("其它类型必须完全由插件接管，可以只提供设备和版本", () => {
  const input = { ...validInput, resourceType: "other" as const, downloads: [{ platformId: "device", version: "1.0" }] };
  for (const ext of [{}, { pluginInstall: { plugin: "a/b" } }, { pluginInstall: { plugin: "installer", fallback: "download" } }]) {
    expect(validatePublish({ ...input, ext }).errors.join()).toContain("插件接管安装");
  }
  const ext = { pluginInstall: { plugin: "installer", fallback: "block" } };
  expect(validatePublish({ ...input, ext }).errors).toEqual([]);
  expect(validatePublish({ ...input, ext, trialDownloads: validInput.downloads }).errors.join()).toContain("试用由插件");
});
