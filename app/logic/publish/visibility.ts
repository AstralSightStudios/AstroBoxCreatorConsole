/**
 * 资源推送流与搜索可见性声明（方案 B：双系统标记 + manifest.ext.unlisted）。
 *
 * - `public`（正常公开）：无系统标记，首页推荐、全部资源与搜索均正常展示；
 * - `searchable`（仅可搜索）：目录 tags 带 `<__UNLISTED_SEARCHABLE__>`，manifest 写
 *   `ext.unlisted = { mode: "searchable" }`。不出现在首页推荐流、全部资源默认列表与排行榜，
 *   但用户在搜索框输入关键词或 ID 可搜出，也可从已购项目或作者主页进入；
 * - `hidden`（完全隐藏）：目录 tags 带 `<__UNLISTED_HIDDEN__>`，manifest 写
 *   `ext.unlisted = { mode: "hidden" }`。首页、全部资源、排行榜与搜索均不展示，
 *   仅可通过已购项目、作者主页或直接链接进入并安装。
 */

export const UNLISTED_SEARCHABLE_TAG = "<__UNLISTED_SEARCHABLE__>";
export const UNLISTED_HIDDEN_TAG = "<__UNLISTED_HIDDEN__>";

export type ResourceVisibility = "public" | "searchable" | "hidden";

export function isUnlistedTag(tag: string): boolean {
  const trimmed = tag.trim();
  return trimmed === UNLISTED_SEARCHABLE_TAG || trimmed === UNLISTED_HIDDEN_TAG;
}

export function readVisibilityFromTags(tags: readonly string[]): ResourceVisibility {
  let searchable = false;
  for (const raw of tags) {
    const trimmed = raw.trim();
    if (trimmed === UNLISTED_HIDDEN_TAG) return "hidden";
    if (trimmed === UNLISTED_SEARCHABLE_TAG) searchable = true;
  }
  return searchable ? "searchable" : "public";
}

export function stripUnlistedTags(tags: readonly string[]): string[] {
  return tags.filter((tag) => !isUnlistedTag(tag));
}

/** 写入或移除隐藏系统标记，保留普通标签与其他系统标记（如 NSFW）的顺序。 */
export function setVisibilityTags(
  tags: readonly string[],
  mode: ResourceVisibility,
): string[] {
  const rest = stripUnlistedTags(tags);
  if (mode === "searchable") return [...rest, UNLISTED_SEARCHABLE_TAG];
  if (mode === "hidden") return [...rest, UNLISTED_HIDDEN_TAG];
  return rest;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseExtObject(extRaw: string): Record<string, unknown> | null {
  const trimmed = extRaw.trim();
  if (!trimmed) return {};
  try {
    const parsed = JSON.parse(trimmed);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function readVisibilityFromExt(extRaw: string): ResourceVisibility {
  const ext = parseExtObject(extRaw);
  const unlisted = ext?.unlisted;
  if (isRecord(unlisted)) {
    if (unlisted.mode === "hidden") return "hidden";
    if (unlisted.mode === "searchable") return "searchable";
  }
  return "public";
}

/** 同步更新 ext JSON 文本中的 `unlisted` 字段；切回 public 时删除该键。 */
export function writeVisibilityExt(
  extRaw: string,
  mode: ResourceVisibility,
): string {
  const ext = parseExtObject(extRaw);
  if (!ext) return extRaw;
  const next = { ...ext };
  if (mode === "public") {
    delete next.unlisted;
  } else {
    next.unlisted = {
      ...(isRecord(ext.unlisted) ? ext.unlisted : {}),
      mode,
    };
  }
  return Object.keys(next).length === 0 ? "{}" : JSON.stringify(next, null, 2);
}

export interface VisibilityInspection {
  mode: ResourceVisibility;
  tagMode: ResourceVisibility;
  extMode: ResourceVisibility;
  problems: string[];
}

export function formatVisibilityLabel(mode: ResourceVisibility): string {
  if (mode === "hidden") return "完全隐藏（不可搜也不进推流）";
  if (mode === "searchable") return "仅可搜索（不进推流与全部资源）";
  return "正常公开";
}

/** 核对目录系统标记与 manifest.ext.unlisted 是否成对且无冲突。 */
export function inspectVisibility(
  tags: readonly string[],
  ext: unknown,
): VisibilityInspection {
  const hasSearchable = tags.some((t) => t.trim() === UNLISTED_SEARCHABLE_TAG);
  const hasHidden = tags.some((t) => t.trim() === UNLISTED_HIDDEN_TAG);
  const tagMode: ResourceVisibility = hasHidden
    ? "hidden"
    : hasSearchable
      ? "searchable"
      : "public";

  const problems: string[] = [];
  if (hasSearchable && hasHidden) {
    problems.push(
      `目录标签不能同时包含 ${UNLISTED_SEARCHABLE_TAG} 与 ${UNLISTED_HIDDEN_TAG}`,
    );
  }

  let extMode: ResourceVisibility = "public";
  const raw = isRecord(ext) ? ext.unlisted : undefined;
  if (raw !== undefined) {
    if (!isRecord(raw)) {
      problems.push(
        'ext.unlisted 需要是一个对象，形如 { "mode": "searchable" } 或 { "mode": "hidden" }',
      );
    } else if (raw.mode === "searchable" || raw.mode === "hidden") {
      extMode = raw.mode;
    } else {
      problems.push('ext.unlisted.mode 只能为 "searchable" 或 "hidden"');
    }
  }

  if (problems.length === 0 && tagMode !== extMode) {
    if (tagMode !== "public" && extMode === "public") {
      problems.push(
        `目录标签声明了隐藏模式，但 manifest 缺少对应的 ext.unlisted.mode="${tagMode}"，请在基本信息中重新选择可见性`,
      );
    } else if (tagMode === "public" && extMode !== "public") {
      problems.push(
        `manifest 声明了 ext.unlisted.mode="${extMode}"，但目录标签缺少对应的系统标记，请在基本信息中重新选择可见性`,
      );
    } else {
      problems.push(
        `目录标签（${tagMode}）与 manifest 的 ext.unlisted.mode（${extMode}）不一致`,
      );
    }
  }

  return {
    mode: tagMode !== "public" ? tagMode : extMode,
    tagMode,
    extMode,
    problems,
  };
}
