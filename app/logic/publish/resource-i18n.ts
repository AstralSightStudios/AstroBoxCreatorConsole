import type { UploadItem } from "~/routes/resource/publish/components/shared";

export type LocalizedMedia = string | UploadItem;

export interface ResourceTranslation<Media = string> {
  name?: string;
  description?: string;
  icon?: Media;
  cover?: Media;
  preview?: Media[];
}

export type ResourceI18n<Media = string> = Record<string, ResourceTranslation<Media>>;

export const LOCALIZED_IMAGE_FIELDS = ["icon", "cover", "preview"] as const;

const LANGUAGE_TAG = /^(?:[a-z]{2,3}(?:-[a-z]{3}){0,3}|[a-z]{4,8})(?:-[a-z]{4})?(?:-[a-z]{2}|-\d{3})?((?:-[a-z0-9]{5,8}|-\d[a-z0-9]{3})*)((?:-[0-9a-wy-z](?:-[a-z0-9]{2,8})+)*)(?:-x(?:-[a-z0-9]{1,8})+)?$/i;
const LIMIT_LOCALES = 32;
const LIMIT_PREVIEWS = 16;
const utf8 = new TextEncoder();
const IMAGE_SUFFIX = /\.(?:avif|bmp|gif|jpe?g|png|svg|webp)$/i;
const GRANDFATHERED = new Set([
  "en-gb-oed", "i-ami", "i-bnn", "i-default", "i-enochian", "i-hak",
  "i-klingon", "i-lux", "i-mingo", "i-navajo", "i-pwn", "i-tao", "i-tay",
  "i-tsu", "sgn-be-fr", "sgn-be-nl", "sgn-ch-de", "art-lojban", "cel-gaulish",
  "no-bok", "no-nyn", "zh-guoyu", "zh-hakka", "zh-min", "zh-min-nan", "zh-xiang",
]);

/** Language tags accepted by the catalog, keyed case-insensitively. */
export function resourceLocaleKey(tag: string): string | undefined {
  if (tag.length > 63 || !/^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/i.test(tag)) return undefined;
  const lower = tag.toLowerCase();
  const match = LANGUAGE_TAG.exec(lower);
  if (!match) return GRANDFATHERED.has(lower) ? lower : undefined;
  const variants = match[1].split("-").slice(1);
  const extensions = match[2].split("-").filter((part) => part.length === 1);
  if (new Set(variants).size !== variants.length || new Set(extensions).size !== extensions.length) {
    return undefined;
  }
  return lower;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isLocalizedImagePath(value: unknown): value is string {
  return typeof value === "string" && value === value.trim() &&
    utf8.encode(value).length <= 512 && IMAGE_SUFFIX.test(value) &&
    !/[:\\?#%\u0000-\u001f\u007f-\u009f\p{Surrogate}]/u.test(value) &&
    value.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

const TRANSLATION_FIELDS = new Set(["name", "description", ...LOCALIZED_IMAGE_FIELDS]);

/** Validate untrusted manifest input without hiding the valid fields from reviewers. */
export function inspectResourceI18n(value: unknown): {
  translations: ResourceI18n;
  issues: string[];
} {
  const translations: ResourceI18n = {};
  if (value === undefined) return { translations, issues: [] };
  if (!isRecord(value)) {
    return { translations, issues: ["ext.i18n 必须是语言标签到翻译的映射。"] };
  }

  const issues: string[] = [];
  if (Object.keys(value).length > LIMIT_LOCALES) {
    issues.push(`最多支持 ${LIMIT_LOCALES} 种资源语言。`);
  }
  const seen = new Set<string>();
  for (const [tag, entry] of Object.entries(value)) {
    const label = `ext.i18n.${tag}`;
    const key = resourceLocaleKey(tag);
    if (!key || seen.has(key)) {
      issues.push(key ? `重复的语言标签：${tag}。` : `无效的 BCP 47 语言标签：${tag}。`);
      continue;
    }
    seen.add(key);
    if (!isRecord(entry)) {
      issues.push(`${label} 必须是对象。`);
      continue;
    }
    const translation: ResourceTranslation = {};
    for (const field of Object.keys(entry)) {
      if (!TRANSLATION_FIELDS.has(field)) issues.push(`${label}.${field} 不是支持的字段。`);
    }
    for (const field of ["name", "description"] as const) {
      const text = entry[field];
      if (text === undefined) continue;
      const limit = field === "name" ? 512 : 16384;
      if (typeof text === "string" && text.trim() && utf8.encode(text).length <= limit) {
        translation[field] = text;
      } else {
        issues.push(`${label}.${field} 必须是非空字符串，长度不能超过 ${limit} 字节。`);
      }
    }
    for (const field of ["icon", "cover"] as const) {
      const path = entry[field];
      if (path === undefined) continue;
      if (isLocalizedImagePath(path)) translation[field] = path;
      else issues.push(`${label}.${field} 必须是仓库根目录下的相对路径。`);
    }
    if (entry.preview !== undefined) {
      if (Array.isArray(entry.preview) && entry.preview.length <= LIMIT_PREVIEWS && entry.preview.every(isLocalizedImagePath)) {
        translation.preview = entry.preview;
      } else {
        issues.push(`${label}.preview 必须是仓库相对路径数组，每个语言最多 ${LIMIT_PREVIEWS} 张。`);
      }
    }
    translations[tag] = translation;
  }
  return { translations, issues };
}

export function localizedImagePaths(translations: ResourceI18n): string[] {
  const paths = new Set<string>();
  for (const { icon, cover, preview } of Object.values(translations)) {
    if (icon !== undefined) paths.add(icon);
    if (cover !== undefined) paths.add(cover);
    preview?.forEach((path) => paths.add(path));
  }
  return [...paths];
}

export function mapResourceTranslation<A, B>(
  { icon, cover, preview, ...text }: ResourceTranslation<A>,
  map: (media: A) => B,
): ResourceTranslation<B> {
  return {
    ...text,
    ...(icon === undefined ? {} : { icon: map(icon) }),
    ...(cover === undefined ? {} : { cover: map(cover) }),
    ...(preview === undefined ? {} : { preview: preview.map(map) }),
  };
}
