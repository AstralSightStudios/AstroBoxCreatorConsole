import { sameSeriesMembers, seriesMemberError } from "~/logic/publish/series-members";
import { buildRuleCheckCacheKey } from "./rule-check-cache";
import { isAbsoluteAssetUrl } from "./utils";
import { inspectResourceI18n, localizedImagePaths } from "~/logic/publish/resource-i18n";
import { PUBLISH_CONFIG } from "~/config/publish";
import { fetchProxiedMediaBlob, fetchRawMediaBlob } from "~/logic/media-proxy";
import { mapWithConcurrency } from "./utils/concurrency";
import { isImmutableMediaUrl } from "~/logic/media-cache";
import { listRepoFileSizesAtCommit, type GithubPullFile } from "~/api/github/pr-review";
import {
  loadDeviceOptions,
  loadDeviceTokenResolver,
  type DeviceTokenResolver,
} from "~/logic/devices/catalog";
import {
  isLinkIconUrl,
  resolveAstroboxPhosphorIcon,
} from "~/logic/publish/phosphor-link-icon";
import {
  authorLabel,
  resolveAuthorProStatuses,
  hasCreatorPro,
  vipTierLabel,
} from "./owner-pro";
import {
  collectBoundAuthorNames,
  collectUnboundAuthorNames,
} from "~/logic/publish/author-match";
import type { PrResourcePreview, RuleCheckItem } from "./types";
import { CATALOG_CSV_HEADER } from "./types";
import type { ManifestV2 } from "~/logic/publish/manifest-loader";
import { fetchManifestForCatalogEntry } from "~/logic/publish/manifest-loader";
import { normalizeBundledResources } from "~/logic/publish/manifest";
import { inspectIndexCsvRow } from "~/logic/catalog/index-v2";
import {
  inspectBundledResourcesStructure,
  inspectDownloadsStructure,
  inspectManifestStructure,
  inspectRuntimeConstraints,
  type ManifestSchemaIssue,
} from "~/logic/publish/manifest-schema";
import { normalizeLinkUrl } from "~/logic/publish/validation";
import {
  extractSubmissionPathFromFilePath,
  submissionCsvPath,
} from "~/logic/publish/submission-protocol";
import { inspectForceUpdate } from "~/logic/publish/force-update";
import {
  checkPluginInstallMarket,
  describePluginInstallMarketIssue,
  inspectPluginInstall,
} from "~/logic/publish/plugin-install";
import { formatCanopusManagerVersion, inspectCanopusManager } from "~/logic/publish/canopus-manager";
import {
  canopusEntryProblems,
  isTarArchive,
  readCanopusPackage,
} from "~/logic/publish/canopus-package";
import {
  formatResourceType,
  isDeviceVendorSupportedByResourceType,
  isXiaomiOnlyResourceType,
} from "~/logic/publish/resource-type";
import {
  BANNED_IMAGE_NOTICE,
  COVER_MAX_BYTES,
  ICON_MAX_BYTES,
  PREVIEW_ANIMATED_MAX_BYTES,
  PREVIEW_STATIC_MAX_BYTES,
  SVG_SNIFF_BYTES,
  getAnimatedPreviewIssues,
  hasCoverRatio,
  isBannedImageName,
  isGifImageName,
  isSvgContent,
  publishPreviewsMin,
} from "~/logic/publish/pre-publish-checks";
import { countIndependentPreviewUrls } from "~/logic/publish/preview-reuse";
import { findTextLinks } from "~/logic/publish/description-links";
import {
  extensionForFormat,
  imageExtension,
  inspectImageBytes,
  normalizeImageExtension,
  type ImageFormat,
  type ImageMeta,
} from "~/logic/publish/image-meta";
import {
  WATCHFACE_MAGIC,
  ZIP_MAGIC,
  compareWatchfaceVersion,
  computePackageHash,
  findMissingVersionCodes,
  findWatchfaceVersionMismatches,
  readPackageVersion,
} from "~/logic/publish/package-version";
import {
  describeRpkDebug,
  detectRpkDebug,
  type RpkDebugVerdict,
} from "~/logic/publish/rpk-signature";
import { fetchCatalogEntries } from "~/logic/publish/catalog";
import {
  fetchNgPluginIndex,
  ngPluginDisplayName,
} from "~/logic/publish/plugin-repo";
import { ReviewerApi } from "~/api/astrobox/reviewer";
import { AdminApi } from "~/api/astrobox/admin";
import { decryptReviewPackage, readScopedPackage, requestReviewRpk } from "./package-decrypt";
import { inspectKernRpk, kernCheck, type KernInspection, type KernFile } from "./kern-check";
import {
  checkPaidFreeRatioForAuthor,
  isPaidEntry,
  pickRatioAuthorName,
  type PaidRatioResult,
} from "./utils/paid-ratio";
import {
  describeLockedDevice,
  evaluateDeviceGates,
  findUnpaidSkuDevices,
  partitionPendingManifestSkus,
} from "./utils/purchase-gate";
import { inspectResPack } from "~/logic/publish/crpack-validate";
import { hasClearNsfwCover, inspectNsfw } from "~/logic/publish/nsfw";
import { formatVisibilityLabel, inspectVisibility } from "~/logic/publish/visibility";
import {
  findEnabledPaidSkus,
  findPaidTypeMismatch,
  type PaidTypeMismatch,
  type PaidTypeSku,
} from "~/logic/publish/paid-type-consistency";
import {
  judgePackageDisplayName,
  summarizeDisplayNameCheck,
  type DisplayNameKind,
  type DisplayNameObservation,
} from "~/logic/publish/package-display-name";

// ---------------------------------------------------------------------------
// 类型
// ---------------------------------------------------------------------------

export type DetectedPackageType =
  | "watchface"
  | "quick_app"
  | "canopus"
  | "firmware"
  | "abp"
  | "zip"
  | "binary"
  | "encrypted"
  | "unknown";

export interface PackageCheckResult {
  fileName: string;
  devices: string[];
  kind: "正式包" | "试用包";
  url: string;
  sizeBytes?: number;
  /** manifest downloads 声明的版本号，多设备不一致时以「、」并列。 */
  version?: string;
  /** manifest downloads 声明的 versionCode，多设备不一致时以「、」并列。 */
  versionCode?: string;
  /** 「更新包体 versionCode 已递增」检查按设备给出的问题清单，逐条展示供人工核对。 */
  versionCodeNotes?: string[];
  /** 小米表盘包内 offset 4..6 读出的版本（major.minor.patch），用于核对 manifest。 */
  binVersion?: string;
  /** 小米表盘包内版本派生的 versionCode。 */
  binVersionCode?: number;
  /** 表盘包内版本与 manifest 声明的 versionCode 是否一致。 */
  versionMatch?: "match" | "mismatch" | "skipped";
  /** 版本核对结论或跳过原因，逐包展示供人工核对。 */
  versionNote?: string;
  detectedType: DetectedPackageType;
  effectiveCategory: "watchface" | "quick_app" | "canopus" | "other";
  typeMatch: "match" | "mismatch" | "inconclusive";
  detectedId?: string;
  idMatch: "match" | "mismatch" | "skipped";
  error?: string;
  skipped?: boolean;
  /** 命中服务端加密文件密钥，内容为密文，跳过类型/内嵌 ID 校验。 */
  encrypted?: boolean;
  /** 加密判定依据是完整内容哈希精确匹配（true）还是「头部非已知包体」兜底（false）。 */
  encryptedByHash?: boolean;
  /** 已解密，下面的各项校验针对明文。 */
  decrypted?: boolean;
  /** 解密使用的加密版本（1 = V1 AES-ECB，2 = V2 ABX2 KMS）。 */
  cryptoVersion?: 1 | 2;
  /** 认出是加密包体但没能解开的原因（没有审核角色、密钥对不上等）。 */
  decryptError?: string;
  /** 快应用 rpk 的 debug 调试包判定结论；非快应用包体不产出。 */
  debugVerdict?: RpkDebugVerdict;
  /** 包内实际展示名（快应用 name / 表盘名 / 资源包 name）。 */
  contentName?: string;
  /** 展示名的读取位置，例如「表盘文件头」「manifest.json」。 */
  contentNameSource?: string;
  /** 包内名称与资源名是否一致。对不上只警告，不作为不通过。 */
  nameMatch?: "match" | "mismatch" | "skipped";
  /** 读不到包内名称时的原因。 */
  nameNote?: string;
  /** CRPack 校验未通过的明细，逐条展示供人工核对。 */
  resPackErrors?: string[];
  /** CRPack 结构摘要（清单名 / 规则数 / TSV 实算字节 / 版本），仅展示不单独判不通过。 */
  resPackSummary?: string[];
  /** 原生 Canopus 包体与条目声明不一致的明细；空数组表示已核对且相符。 */
  canopusProblems?: string[];
}

export interface ImageSizeInfo {
  label: string;
  path: string;
  url: string;
  sizeBytes?: number;
  overLimit?: "warn" | "fail";
  width?: number;
  height?: number;
  ratio?: number;
  /** icon 应为 1:1，cover 宽/高保留两位小数应为 1.50；preview 无固定要求故为 undefined。 */
  ratioValid?: boolean;
  /** 命中禁用格式（SVG）。审核明细行据此标红，跳转按钮也会亮起。 */
  bannedFormat?: boolean;
  /** 图片格式不合规原因：新增 GIF、非 WebP 动图等。 */
  formatIssue?: "gif" | "animated-not-webp";
  /** 按文件头识别的真实格式。 */
  format?: ImageFormat;
  /** 动图标记与容器内的帧信息。 */
  animated?: boolean;
  frames?: number;
  durationMs?: number;
  peakFps?: number;
  /** 文件被截断后解析，帧数/时长可能不完整。 */
  partial?: boolean;
  /** 扩展名与实际内容不一致（例如 PNG 装 .webp）。 */
  formatMismatch?: boolean;
  /** 动图帧率/帧数/时长超限。 */
  timingLimit?: "warn" | "fail";
}

export interface ResourceRuleCheckResult {
  checks: RuleCheckItem[];
  kernReview?: "checked" | "not_required";
  cacheable?: boolean;
  packageChecks: PackageCheckResult[];
  imageSizes: ImageSizeInfo[];
  repoTruncated?: boolean;
  paidRatioChecks?: PaidRatioResult[];
}

// ---------------------------------------------------------------------------
// URL 校验（移植自 AstroBooox）
// ---------------------------------------------------------------------------

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local")) return true;
  if (host.startsWith("127.") || host.startsWith("10.") || host.startsWith("192.168.")) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(host)) return true;
  return false;
}

function normalizeUrlLikeText(input: string): string {
  let next = input.trim();
  if (!next) return "";
  next = next
    .replace(/\\u003a/gi, ":")
    .replace(/\\u002f/gi, "/")
    .replace(/\\u003f/gi, "?")
    .replace(/\\u0026/gi, "&")
    .replace(/\\u003d/gi, "=")
    .replace(/\\x3a/gi, ":")
    .replace(/\\x2f/gi, "/")
    .replace(/\\x3f/gi, "?")
    .replace(/\\x26/gi, "&")
    .replace(/\\x3d/gi, "=");
  next = next.replace(/\\\//g, "/");
  next = next.replace(/^https?:\\\\\/\\\\\//i, (m) => (m.toLowerCase().startsWith("https") ? "https://" : "http://"));
  next = next.replace(/^https?:\\\/\\\//i, (m) => (m.toLowerCase().startsWith("https") ? "https://" : "http://"));
  next = next.replace(/^https?:\\\\/i, (m) => (m.toLowerCase().startsWith("https") ? "https://" : "http://"));
  next = next.replace(/^\\+['"`<]+/, "");
  next = next.replace(/[>'"`]+\\*$/g, "");
  next = next.replace(/^['"`<]+|[>'"`]+$/g, "");
  next = next.replace(/[),.;]+$/g, "");
  if (/^raw\.githubusercontent\.com\//i.test(next)) next = `https://${next}`;
  return next;
}

function extractUrlCandidate(value: string): string {
  const raw = normalizeUrlLikeText(value);
  if (!raw) return "";
  const markdownMatch = raw.match(/!?\[[^\]]*]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/i);
  if (markdownMatch?.[1]) return normalizeUrlLikeText(markdownMatch[1]);
  const angleWrapped = raw.match(/^<\s*([^>\s]+)\s*>$/i);
  if (angleWrapped?.[1]) return normalizeUrlLikeText(angleWrapped[1]);
  const directUrl = raw.match(/(?:https?:\/\/|raw\.githubusercontent\.com\/)[^\s<>"'`]+/i);
  if (directUrl?.[0]) return normalizeUrlLikeText(directUrl[0]);
  return raw;
}

function parseUrlCandidate(raw: string): URL | null {
  const candidate = extractUrlCandidate(raw);
  if (!candidate) return null;
  for (const value of [candidate, encodeURI(candidate), candidate.replace(/\\/g, "")]) {
    try {
      return new URL(value);
    } catch {
      continue;
    }
  }
  return null;
}

function isGithubRawLikeUrl(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  if (host === "raw.githubusercontent.com" || host === "raw.github.com") return true;
  if (host !== "github.com") return false;
  const parts = url.pathname.split("/").filter(Boolean).map((p) => p.toLowerCase());
  if (parts.length < 4) return false;
  if (parts[2] === "raw") return true;
  if (parts[2] === "blob" && url.searchParams.get("raw") === "1") return true;
  return false;
}

function checkPublicUrl(raw: string): { ok: boolean; reason: string } {
  const candidate = extractUrlCandidate(raw);
  if (!candidate) return { ok: false, reason: "缺少链接" };
  const url = parseUrlCandidate(candidate);
  if (!url) return { ok: false, reason: "链接格式无效" };
  if (!/^https?:$/.test(url.protocol)) return { ok: false, reason: "链接协议不是 http/https" };
  if (isPrivateHost(url.hostname)) return { ok: false, reason: "链接使用了私有域名/内网地址" };
  return { ok: true, reason: "链接格式正常" };
}

function checkRawGithubUrl(raw: string): { ok: boolean; reason: string } {
  const base = checkPublicUrl(raw);
  if (!base.ok) return base;
  const url = parseUrlCandidate(raw);
  if (!url) return { ok: false, reason: "链接格式无效" };
  if (!isGithubRawLikeUrl(url)) return { ok: false, reason: "不是 GitHub Raw 链接" };
  return { ok: true, reason: "Raw 链接格式正确" };
}

// ---------------------------------------------------------------------------
// 零宽字符检测
// ---------------------------------------------------------------------------

// U+200B ZERO WIDTH SPACE / U+200C ZWNJ / U+200D ZWJ / U+2060 WORD JOINER / U+FEFF BOM
const ZERO_WIDTH_CHARS = ["\u200b", "\u200c", "\u200d", "\u2060", "\ufeff"];

function containsZeroWidth(value: string): boolean {
  return ZERO_WIDTH_CHARS.some((ch) => value.includes(ch));
}

function isCatalogFile(filename?: string): boolean {
  if (!filename) return false;
  return (
    filename === PUBLISH_CONFIG.catalogFilePath ||
    filename.endsWith(`/${PUBLISH_CONFIG.catalogFilePath}`)
  );
}

/** 扫描 PR 改动中资源目录行（index_v2.csv 或提交用 resource.csv）是否包含零宽字符。 */
export function scanCsvPatchForZeroWidth(files: GithubPullFile[]): string[] {
  const hits: string[] = [];
  for (const file of files) {
    if (!isCatalogRowFile(file.filename)) continue;
    if (!file.patch) continue;
    for (const line of file.patch.split(/\r?\n/)) {
      if (!line.startsWith("+") || line.startsWith("+++")) continue;
      const row = line.slice(1);
      if (!row.trim() || row.trim().toLowerCase().startsWith("id,")) continue;
      if (containsZeroWidth(row)) hits.push(row);
    }
  }
  return hits;
}

// ---------------------------------------------------------------------------
// 乱码检测
// ---------------------------------------------------------------------------

const REPLACEMENT_CHAR = "\uFFFD";

/** 检测字符串是否含乱码特征：替换字符 U+FFFD、连续问号、或 Latin-1 乱码段。 */
function containsGarbledText(value: string): boolean {
  // 1. UTF-8 解码失败产生的替换字符
  if (value.includes(REPLACEMENT_CHAR)) return true;
  // 2. 连续 4+ 个问号（CJK 字符丢失为 ?）
  if (/\?{4,}/.test(value)) return true;
  // 3. UTF-8 字节被按 Latin-1 解码产生的乱码段（连续 4+ 个 0xC0-0xFF 字符）
  if (/[\u00C0-\u00FF]{4,}/.test(value)) return true;
  return false;
}

function isTextFileForGarbledCheck(filename?: string): boolean {
  if (!filename) return false;
  return isCatalogFile(filename) || filename.endsWith(".json") || filename.endsWith(".csv");
}

/** 扫描 PR 改动中 CSV/JSON 新增行是否包含乱码，返回命中的行内容。 */
export function scanPatchForGarbled(files: GithubPullFile[]): string[] {
  const hits: string[] = [];
  for (const file of files) {
    if (!isTextFileForGarbledCheck(file.filename)) continue;
    if (!file.patch) continue;
    for (const line of file.patch.split(/\r?\n/)) {
      if (!line.startsWith("+") || line.startsWith("+++")) continue;
      const row = line.slice(1);
      if (!row.trim()) continue;
      if (row.trim().toLowerCase().startsWith("id,")) continue;
      if (containsGarbledText(row)) hits.push(row.slice(0, 80));
    }
  }
  return hits;
}

// ---------------------------------------------------------------------------
// 字节获取（复用 media-proxy 的并发闸门、raw CDN 优先与读取账号降级）
// ---------------------------------------------------------------------------

export async function fetchResourceBytes(
  url: string,
  token: string,
  maxBytes?: number,
): Promise<Uint8Array> {
  // 审核入口已强制 GitHub 登录；具体取字节的鉴权与链路降级由 media-proxy 统一处理。
  if (!token) throw new Error("未登录 GitHub，无法获取资源内容。");
  const blob = await fetchRawMediaBlob(url, PACKAGE_FETCH_TIMEOUT_MS);
  const limit = maxBytes != null ? Math.min(maxBytes, blob.size) : blob.size;
  return new Uint8Array(await blob.slice(0, limit).arrayBuffer());
}

interface ImageInspection {
  bytes: Uint8Array;
  meta: ImageMeta;
  dimensions?: { width: number; height: number };
}

/** 仅当字节头无法解析尺寸时，用已下载的本地 Blob 解码兜底（不再发网络请求）。 */
function loadBlobImageDimensions(
  blob: Blob,
  timeoutMs = 12_000,
): Promise<{ width: number; height: number } | undefined> {
  if (typeof Image === "undefined" || typeof URL.createObjectURL !== "function") {
    return Promise.resolve(undefined);
  }
  const objectUrl = URL.createObjectURL(blob);
  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (val: { width: number; height: number } | undefined) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      URL.revokeObjectURL(objectUrl);
      resolve(val);
    };
    timer = setTimeout(() => finish(undefined), timeoutMs);
    img.onload = () =>
      finish(
        img.naturalWidth && img.naturalHeight
          ? { width: img.naturalWidth, height: img.naturalHeight }
          : undefined,
      );
    img.onerror = () => finish(undefined);
    img.src = objectUrl;
  });
}

/**
 * 一次下载同时完成格式/动图识别与宽高解析，避免宽高比检查与内容识别
 * 对同一张图下载两遍。展示层已缓存的图片直接复用缓存字节。
 */
async function inspectImageUrl(
  rawUrl: string,
  maxBytes: number,
  forceFresh: boolean,
): Promise<ImageInspection | undefined> {
  let blob: Blob;
  try {
    blob = await fetchProxiedMediaBlob(rawUrl, { forceFresh });
  } catch {
    // 取不到字节不误判：体积/宽高比检查会各自给出「未取到」的提示。
    return undefined;
  }
  const limit = Math.min(maxBytes, blob.size);
  const bytes = new Uint8Array(await blob.slice(0, limit).arrayBuffer());
  const meta = inspectImageBytes(bytes);
  const dimensions =
    meta.width != null && meta.height != null
      ? { width: meta.width, height: meta.height }
      : await loadBlobImageDimensions(blob);
  return { bytes, meta, dimensions };
}

// ---------------------------------------------------------------------------
// 包体类型检测（移植自 AstroBox-NG core get_file_type）
// ---------------------------------------------------------------------------

const FACTORY_MAGIC = [0x60, 0x5a, 0x5a, 0x7e]; // \x60ZZ~

const MIN_FIRMWARE_SIZE = 1_000_000;

function bytesStartWith(bytes: Uint8Array, magic: number[]): boolean {
  if (bytes.length < magic.length) return false;
  for (let i = 0; i < magic.length; i += 1) {
    if (bytes[i] !== magic[i]) return false;
  }
  return true;
}

/** 在字节流中查找 ASCII 子串（按字节比较），避免整段解码占用内存。 */
function bytesContainAscii(bytes: Uint8Array, needle: string): boolean {
  const n = needle.length;
  if (n === 0) return true;
  if (bytes.length < n) return false;
  const first = needle.charCodeAt(0) & 0xff;
  for (let i = 0; i <= bytes.length - n; i += 1) {
    if (bytes[i] !== first) continue;
    let j = 1;
    while (j < n && bytes[i + j] === (needle.charCodeAt(j) & 0xff)) j += 1;
    if (j === n) return true;
  }
  return false;
}

/** 统计字节流中某子序列出现次数。 */
function countBytesSequence(bytes: Uint8Array, needle: number[]): number {
  const n = needle.length;
  if (n === 0) return bytes.length + 1;
  let count = 0;
  for (let i = 0; i <= bytes.length - n; i += 1) {
    let j = 0;
    while (j < n && bytes[i + j] === needle[j]) j += 1;
    if (j === n) count += 1;
  }
  return count;
}

/** 判断是否为小米可穿戴工厂裸镜像。
 * 匹配规则：以 \x60ZZ~ 开头；紧跟 32 字节版本号仅含数字与 .；含 vela_ap.bin；出现多于一个 PK\x03\x04。 */
function isMiwearFactory(data: Uint8Array): boolean {
  if (data.length < FACTORY_MAGIC.length + 32) return false;
  if (!bytesStartWith(data, FACTORY_MAGIC)) return false;
  const verField = data.subarray(FACTORY_MAGIC.length, FACTORY_MAGIC.length + 32);
  let verLen = 0;
  while (verLen < verField.length && verField[verLen] !== 0) verLen += 1;
  if (verLen === 0) return false;
  for (let i = 0; i < verLen; i += 1) {
    const b = verField[i];
    if (!((b >= 0x30 && b <= 0x39) || b === 0x2e)) return false;
  }
  if (!bytesContainAscii(data, "vela_ap.bin")) return false;
  return countBytesSequence(data, ZIP_MAGIC) > 1;
}

/** 判断是否为小米可穿戴 OTA ZIP/JAR。
 * 匹配规则：以 PK\x03\x04 开头；能作为 ZIP 打开；ZIP 条目中存在 vela_ap.bin。 */
async function isMiwearOta(data: Uint8Array): Promise<boolean> {
  if (!bytesStartWith(data, ZIP_MAGIC)) return false;
  try {
    const { unzipSync } = await import("fflate");
    const entries = unzipSync(data);
    return Object.keys(entries).some((name) => {
      const base = name.split("/").pop() ?? name;
      return base === "vela_ap.bin";
    });
  } catch {
    return false;
  }
}

/** 判断是否为小米可穿戴固件（工厂裸镜像或 OTA JAR）。fullSize 为文件原始大小。 */
async function isXiaomiFirmware(data: Uint8Array, fullSize: number): Promise<boolean> {
  if (fullSize < MIN_FIRMWARE_SIZE) return false;
  if (isMiwearFactory(data)) return true;
  return isMiwearOta(data);
}

export async function detectPackageType(
  bytes: Uint8Array,
  fileName: string,
  fullSize?: number,
): Promise<DetectedPackageType> {
  if (bytes.length === 0) return "unknown";
  const size = fullSize ?? bytes.length;
  // 0. 小米可穿戴固件优先（OTA JAR 也是 PK 开头，必须优先判断）
  if (await isXiaomiFirmware(bytes, size)) return "firmware";
  if (bytesStartWith(bytes, ZIP_MAGIC)) {
    if (
      bytesContainAscii(bytes, "toolkit") ||
      bytesContainAscii(bytes, "manifest-watch.json")
    ) {
      return "quick_app";
    }
    const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
    if (ext === "abp") return "abp";
    if (ext === "mwz") return "watchface";
    if (ext === "rpk") return "quick_app"; // Vivo 快应用 rpk
    return "zip";
  }
  // 1. 原生 Canopus 模块包是未压缩 tar。魔数只是粗筛，必须按发布链路的
  //    同一套规则读出 manifest，避免把任意 tar 当成 .canopus。
  if (isTarArchive(bytes)) {
    try {
      readCanopusPackage(bytes);
      return "canopus";
    } catch {
      // 清单不合法仍落到 binary；canopus 资源的专项检查会给出具体原因。
    }
  }
  // 2. 小米表盘魔数 5a a5 34 12
  if (bytesStartWith(bytes, WATCHFACE_MAGIC)) return "watchface";
  return "binary";
}

function effectiveCategory(
  detected: DetectedPackageType,
  fileName: string,
): "watchface" | "quick_app" | "canopus" | "other" {
  if (detected === "watchface") return "watchface";
  if (detected === "quick_app") return "quick_app";
  if (detected === "canopus") return "canopus";
  if (detected === "zip") {
    const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
    if (["mwz", "bin", "face"].includes(ext)) return "watchface";
    if (ext === "rpk") return "quick_app";
  }
  return "other";
}

// ---------------------------------------------------------------------------
// 包体内嵌 ID 校验
// ---------------------------------------------------------------------------

const VALID_WATCHFACE_ID_LENGTHS = [9, 12];

/** 扫描字节流中是否包含 ASCII 资源 ID（表盘 id / 快应用包名都会以 ASCII 形式落盘）。 */
function bytesContainId(bytes: Uint8Array, id: string): boolean {
  return bytesContainAscii(bytes, id);
}

/** 从表盘二进制前部提取第一个长度为 9 或 12 的字母数字段，作为检测到的 id（用于展示）。 */
function extractWatchfaceIdHint(bytes: Uint8Array, scanLen = 4096): string | undefined {
  const len = Math.min(bytes.length, scanLen);
  let i = 0;
  while (i < len) {
    const c = bytes[i];
    const isAlnum =
      (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
    if (!isAlnum) {
      i += 1;
      continue;
    }
    const start = i;
    while (
      i < len &&
      ((bytes[i] >= 0x30 && bytes[i] <= 0x39) ||
        (bytes[i] >= 0x41 && bytes[i] <= 0x5a) ||
        (bytes[i] >= 0x61 && bytes[i] <= 0x7a))
    ) {
      i += 1;
    }
    const runLen = i - start;
    if (VALID_WATCHFACE_ID_LENGTHS.includes(runLen)) {
      return Array.from(bytes.subarray(start, i))
        .map((b) => String.fromCharCode(b))
        .join("");
    }
  }
  return undefined;
}

/** 从快应用 rpk 中解析 manifest.json 取 package 字段（尝试解压 ZIP）。 */
async function extractQuickAppPackage(
  bytes: Uint8Array,
  resourceId: string,
): Promise<{ package?: string; idFound: boolean }> {
  let unzipped: Record<string, Uint8Array> | null = null;
  try {
    const { unzipSync } = await import("fflate");
    unzipped = unzipSync(bytes);
  } catch {
    unzipped = null;
  }

  let idFound = false;

  if (unzipped) {
    // 1. 解析 manifest.json -> package
    const manifestEntry = Object.keys(unzipped).find((name) => {
      const base = name.split("/").pop() ?? name;
      return base === "manifest.json" || base === "manifest-watch.json";
    });
    if (manifestEntry) {
      const text = new TextDecoder("utf-8", { fatal: false }).decode(unzipped[manifestEntry]);
      if (resourceId && text.includes(resourceId)) idFound = true;
      try {
        const parsed = JSON.parse(text) as Record<string, unknown>;
        const pkg =
          typeof parsed.package === "string"
            ? parsed.package
            : typeof parsed.appId === "string"
              ? parsed.appId
              : undefined;
        if (pkg && resourceId && pkg === resourceId) idFound = true;
        if (pkg) return { package: pkg, idFound };
      } catch {
        // 不是合法 JSON，继续
      }
    }
    // 2. 任意文本条目中包含资源 id
    if (!idFound && resourceId) {
      for (const name of Object.keys(unzipped)) {
        if (/\.(json|json5?|txt|xml)$/.test(name) || /manifest/i.test(name)) {
          const text = new TextDecoder("utf-8", { fatal: false }).decode(unzipped[name]);
          if (text.includes(resourceId)) {
            idFound = true;
            break;
          }
        }
      }
    }
  }

  // 3. 兜底：原始字节扫描（覆盖 Vivo rpk 的 <package>.vru 条目名）
  if (!idFound && resourceId) {
    idFound = bytesContainId(bytes, resourceId);
  }

  return { idFound };
}

// ---------------------------------------------------------------------------
// 外部链接 links 校验
// ---------------------------------------------------------------------------

/** icon 是否为 AstroBox 能渲染的链接图标（kebab-case Phosphor 名或 http(s) 图片 URL）。 */
export function isValidLinkIcon(raw: string): boolean {
  const icon = (raw || "").trim();
  if (!icon) return false;
  if (isLinkIconUrl(icon)) return /^https?:\/\//i.test(icon);
  return resolveAstroboxPhosphorIcon(icon) !== null;
}

interface LinkIssue {
  index: number;
  reason: string;
}

/**
 * AstroBox 用 `openUrl(link.url)` 直接交给系统打开，不会帮作者补全域名。
 * 因此必须能在 `new URL` 下解析，且协议为 http(s)；相对路径、`javascript:`
 * 等写法在客户端点了不会有任何反应，甚至会被系统拒绝。
 */
function inspectLinkUrl(
  raw: string,
): { ok: boolean; insecure?: boolean; reason?: string } {
  const value = normalizeLinkUrl(raw);
  try {
    const parsed = new URL(value);
    if (!parsed.hostname) return { ok: false, reason: "缺少域名" };
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return { ok: false, reason: `不支持的协议 ${parsed.protocol}` };
    }
    return { ok: true, insecure: parsed.protocol === "http:" };
  } catch {
    return { ok: false, reason: "不是合法的绝对链接（需以 https:// 开头）" };
  }
}

function validateLinks(links: unknown): { status: RuleCheckItem["status"]; detail: string } {
  if (!Array.isArray(links)) {
    // 缺失/非数组会让 AstroBox 整份解析失败，交给 manifest 结构检查统一判定，
    // 这里不再重复标红。
    return {
      status: "manual",
      detail: "links 缺失或不是数组，由 manifest 结构检查判定",
    };
  }
  if (links.length === 0) {
    return { status: "pass", detail: "未配置外部链接（links 为空数组）" };
  }

  const issues: LinkIssue[] = [];
  const insecureIndexes: number[] = [];
  links.forEach((link, index) => {
    const row = (link && typeof link === "object" ? link : {}) as {
      title?: unknown;
      url?: unknown;
      icon?: unknown;
    };
    const title = typeof row.title === "string" ? row.title.trim() : "";
    const url = typeof row.url === "string" ? row.url.trim() : "";
    const icon = typeof row.icon === "string" ? row.icon.trim() : "";

    const anyHasValue = Boolean(title) || Boolean(url) || Boolean(icon);
    // links 非空时，每条链接的 icon/title/url 必须都有值
    if (!anyHasValue) {
      issues.push({ index, reason: "title/url/icon 均为空" });
      return;
    }
    if (!title) issues.push({ index, reason: "缺少 title" });
    if (!url) {
      issues.push({ index, reason: "缺少 url" });
    } else {
      const parsed = inspectLinkUrl(url);
      if (!parsed.ok) {
        issues.push({ index, reason: `url「${url}」${parsed.reason}` });
      } else if (parsed.insecure) {
        insecureIndexes.push(index);
      }
    }
    if (!icon) {
      issues.push({ index, reason: "缺少 icon" });
    } else if (!isValidLinkIcon(icon)) {
      issues.push({
        index,
        reason: `icon「${icon}」AstroBox 无法渲染（请用 kebab-case Phosphor 名，如 github-logo）`,
      });
    }
  });

  if (issues.length > 0) {
    return {
      status: "fail",
      detail: issues.map((i) => `#${i.index + 1}：${i.reason}`).join("；"),
    };
  }
  if (insecureIndexes.length > 0) {
    return {
      status: "warn",
      detail: `${links.length} 条链接均合法，但 ${insecureIndexes
        .map((i) => `#${i + 1}`)
        .join("、")} 使用 http，建议改为 https 以兼容系统打开策略`,
    };
  }
  return { status: "pass", detail: `${links.length} 条链接均为合法 HTTPS 链接且 icon 可渲染` };
}

// ---------------------------------------------------------------------------
// 设备一致性
// ---------------------------------------------------------------------------

function getManifestDownloadKeys(manifest?: ManifestV2): {
  full: string[];
  trial: string[];
  /** `default` 是 AstroBox 官方的兜底下载键，不参与设备标识校验。 */
  hasDefault: boolean;
} {
  const isDefaultKey = (key: string) => key.trim().toLowerCase() === "default";
  const full = manifest?.downloads ? Object.keys(manifest.downloads) : [];
  const trialDownloads = manifest?.ext?.trialDownloads as
    | Record<string, { file_name?: string }>
    | undefined;
  const trial = trialDownloads ? Object.keys(trialDownloads) : [];
  return {
    full: full.filter((key) => !isDefaultKey(key)),
    trial: trial.filter((key) => !isDefaultKey(key)),
    hasDefault:
      full.some(isDefaultKey) || trial.some(isDefaultKey),
  };
}

function resolveCanonicalSet(
  tokens: string[],
  resolver: DeviceTokenResolver,
): { canonicals: Set<string>; unknowns: string[] } {
  const canonicals = new Set<string>();
  const unknowns: string[] = [];
  for (const token of tokens) {
    const t = token.trim();
    if (!t) continue;
    const canonical = resolver(t);
    if (canonical) {
      canonicals.add(canonical);
    } else {
      unknowns.push(token);
      canonicals.add(t); // 未知令牌按原值参与比较
    }
  }
  return { canonicals, unknowns };
}

const PACKAGE_FULL_FETCH_LIMIT = 25 * 1024 * 1024; // 超过则不下载完整包做内容校验
const PACKAGE_HEAD_SCAN = 2 * 1024 * 1024; // 超限时仅取头部做魔数识别
/** 包体最大 25MB，并发下载时单独放宽超时，避免慢网误判为失败。 */
const PACKAGE_FETCH_TIMEOUT_MS = 90_000;
/** 同时校验的包体数：与 media-proxy 的 6 并发闸门共享，4 个 25MB 包已是稳妥上限。 */
const PACKAGE_CHECK_CONCURRENCY = 4;
/** 图片内容识别与宽高比合并后的并发上限（复用 media-proxy 的 6 并发闸门）。 */
const IMAGE_CHECK_CONCURRENCY = 6;

export function formatBytes(bytes?: number): string {
  if (bytes == null || !Number.isFinite(bytes)) return "-";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

// 传入的是带序号的展示 label（如 `preview 3`），因此这里按 icon / cover
// 前缀判定，不再依赖「剩下的就是 preview」这种隐式兜底。
function imageSizeOverLimit(
  label: string,
  size: number,
  animated = false,
): "fail" | undefined {
  if (label === "icon") {
    return size > ICON_MAX_BYTES ? "fail" : undefined;
  } else if (label === "cover") {
    return size > COVER_MAX_BYTES ? "fail" : undefined;
  } else if (animated) {
    return size > PREVIEW_ANIMATED_MAX_BYTES ? "fail" : undefined;
  } else {
    return size > PREVIEW_STATIC_MAX_BYTES ? "fail" : undefined;
  }
}

function formatImageLimit(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${bytes / (1024 * 1024)} MB`;
  return `${bytes / 1024} KB`;
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

function toNonEmptyString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function lookupSize(
  sizeMap: Map<string, number>,
  path: string,
): number | undefined {
  const clean = path.replace(/^\/+/, "");
  if (sizeMap.has(clean)) return sizeMap.get(clean);
  const base = clean.split("/").filter(Boolean).pop();
  if (base) {
    if (sizeMap.has(base)) return sizeMap.get(base);
    for (const [p, s] of sizeMap) {
      if (p === clean || p.endsWith(`/${clean}`)) return s;
    }
  }
  return undefined;
}

interface UniquePackage {
  fileName: string;
  devices: string[];
  kind: "正式包" | "试用包";
  url: string;
  /** manifest downloads 里声明的版本号，同一文件被多设备共用时可能并列多个。 */
  versions: string[];
  /** manifest downloads 里声明的 versionCode，同一文件被多设备共用时可能并列多个。 */
  versionCodes: number[];
}

function dedupePackages(preview: PrResourcePreview): UniquePackage[] {
  const map = new Map<string, UniquePackage>();
  for (const pkg of preview.packages) {
    // other 类型的插件接管元数据没有常规包体（file_name 为空），不能当成
    // 仓库文件去下载；服务端预览也会跳过这一类条目。
    if (!pkg.fileName.trim()) continue;
    const key = `${pkg.kind}|${pkg.fileName}|${pkg.url}`;
    const existing = map.get(key);
    if (existing) {
      if (pkg.deviceId && !existing.devices.includes(pkg.deviceId)) {
        existing.devices.push(pkg.deviceId);
      }
    } else {
      map.set(key, {
        fileName: pkg.fileName,
        devices: pkg.deviceId ? [pkg.deviceId] : [],
        kind: pkg.kind,
        url: pkg.url,
        versions: [],
        versionCodes: [],
      });
    }
    const target = map.get(key)!;
    const version = (pkg.version ?? "").trim();
    if (version && !target.versions.includes(version)) target.versions.push(version);
    if (
      typeof pkg.versionCode === "number" &&
      Number.isFinite(pkg.versionCode) &&
      !target.versionCodes.includes(pkg.versionCode)
    ) {
      target.versionCodes.push(pkg.versionCode);
    }
  }
  return Array.from(map.values());
}

const PAID_SKU_TITLE = "付费 SKU 与目录付费类型一致";
const KERN_SIZE_ERROR = "包体超过 25 MiB 自动检查上限，无法核验 Kern 授权";

function kernTargets(preview: PrResourcePreview, packages: UniquePackage[], hasPaidSku: boolean) {
  if (preview.request?.mode === "delete" || !(hasPaidSku || isPaidEntry(preview.entry.paid_type))) return;
  const restype = (preview.manifest?.item?.restype || preview.entry.restype || "").trim().toLowerCase();
  const targets = packages.filter(pkg =>
    pkg.kind === "正式包" && (restype === "quick_app" || /\.rpk$/i.test(pkg.fileName)),
  );
  // 付费快应用缺少正式包时也需要明确报错，避免清单加载失败时漏检。
  return targets.length || restype === "quick_app" ? new Set(targets) : undefined;
}

async function appendKernResult(result: ResourceRuleCheckResult, files: KernFile[]) {
  if (!files.length) {
    files = [{ fileName: "正式包", inspection: { kind: "unknown", reason: "未找到可核验的 RPK，请检查资源清单" } }];
  }
  const check = await kernCheck(files);
  return {
    ...result,
    checks: [...result.checks.filter(item => item.title !== check.title), check],
    // 授权可在 PR 内容未变化时被撤销，不能复用旧的授权结论。
    cacheable: files.some(file => file.inspection.kind !== "other") ? false : result.cacheable,
  };
}

/** 保留服务端的授权结论，仅在缺少该项时补查付费正式包。 */
export async function withKernReview(
  preview: PrResourcePreview,
  result: ResourceRuleCheckResult,
): Promise<ResourceRuleCheckResult> {
  if (result.kernReview === "not_required" ||
      result.checks.some(item => item.title === "付费 Kern 快应用赞助白名单")) return result;
  const skuMismatch = result.checks.some(item => item.title === PAID_SKU_TITLE && item.status === "fail");
  const targets = kernTargets(preview, dedupePackages(preview), skuMismatch);
  if (!targets) return result;
  const resourceId = (preview.manifest?.item?.id || preview.entry.id || "").trim();
  const files = await mapWithConcurrency([...targets], PACKAGE_CHECK_CONCURRENCY, async (pkg): Promise<KernFile> => {
    const { fileName } = pkg;
    const unknown = (reason: string): KernFile => ({ fileName, inspection: { kind: "unknown", reason } });
    const hint = result.packageChecks?.find(item => item.fileName === fileName && item.kind === pkg.kind);
    if ((hint?.sizeBytes ?? 0) > PACKAGE_FULL_FETCH_LIMIT) return unknown(KERN_SIZE_ERROR);
    try {
      const blob = await fetchRawMediaBlob(pkg.url, PACKAGE_FETCH_TIMEOUT_MS);
      if (blob.size > PACKAGE_FULL_FETCH_LIMIT) return unknown(KERN_SIZE_ERROR);
      let bytes: Uint8Array = new Uint8Array(await blob.arrayBuffer());
      if (hint?.encrypted || hint?.decrypted || !bytesStartWith(bytes, ZIP_MAGIC)) {
        if (!resourceId) return unknown("缺少资源 ID，无法申请审核解密");
        const outcome = await requestReviewRpk(preview, pkg, resourceId, await computePackageHash(blob));
        if (outcome.status !== "decrypted") {
          return unknown(outcome.status === "failed" ? outcome.reason : "未取得审核解密包体");
        }
        bytes = outcome.bytes;
      }
      return { fileName, inspection: await inspectKernRpk(bytes) };
    } catch {
      return unknown("无法获取审核包体，请重新检查");
    }
  });
  return appendKernResult(result, files);
}

function isDisplayNameRestype(restype: string): restype is DisplayNameKind {
  return restype === "watchface" || restype === "quick_app" || restype === "res_pack";
}

/** 快应用 / 表盘 / 资源包才有设备上的展示名。读不到或对不上都记在包体结果上。 */
function attachDisplayName(
  result: PackageCheckResult,
  restype: string,
  resourceName: string,
  bytes?: Uint8Array,
) {
  if (!isDisplayNameRestype(restype) || result.nameMatch) return;
  const verdict = judgePackageDisplayName({
    bytes,
    kind: restype,
    resourceName,
    skipped: result.skipped,
    encrypted: result.encrypted,
    error: result.error,
  });
  result.contentName = verdict.contentName;
  result.contentNameSource = verdict.contentNameSource;
  result.nameMatch = verdict.nameMatch;
  result.nameNote = verdict.nameNote;
}

function pushDisplayNameCheck(
  checks: RuleCheckItem[],
  restype: string,
  resourceName: string,
  packageChecks: PackageCheckResult[],
) {
  if (!isDisplayNameRestype(restype)) return;
  const observations: DisplayNameObservation[] = packageChecks.map((pkg) => ({
    fileName: pkg.fileName,
    status: pkg.nameMatch ?? "skipped",
    contentName: pkg.contentName,
    source: pkg.contentNameSource,
    note: pkg.nameNote,
  }));
  const summary = summarizeDisplayNameCheck(resourceName, observations);
  checks.push({
    title: "包内名称与资源名一致",
    status: summary.status,
    detail: summary.detail,
    anchor: "packages",
  });
}

/** 把结构检查的 issue 列表压成一行可读结论，最多展示 3 条。 */
function summarizeSchemaIssues(issues: ManifestSchemaIssue[], max = 3): string {
  const shown = issues
    .slice(0, max)
    .map((issue) => (issue.path ? `${issue.path}：${issue.reason}` : issue.reason));
  if (issues.length > shown.length) {
    shown.push(`等共 ${issues.length} 处`);
  }
  return shown.join("；");
}

/** 结构检查统一的状态：有 error 判失败，只有 warning 判警告。 */
function pushSchemaCheck(
  checks: RuleCheckItem[],
  title: string,
  issues: ManifestSchemaIssue[],
  passDetail: string,
) {
  const hasError = issues.some((issue) => issue.severity === "error");
  const hasWarning = issues.some((issue) => issue.severity === "warning");
  checks.push({
    title,
    status: hasError ? "fail" : hasWarning ? "warn" : "pass",
    detail: issues.length > 0 ? summarizeSchemaIssues(issues) : passDetail,
  });
}

/** 从 PR patch 中取出承载资源目录行的新增行，用于逐行严格校验。 */
function collectAddedCatalogRows(prFiles: GithubPullFile[]): string[] {
  const rows: string[] = [];
  for (const file of prFiles) {
    if (!isCatalogRowFile(file.filename)) continue;
    if (!file.patch) continue;
    for (const line of file.patch.split(/\r?\n/)) {
      if (!line.startsWith("+") || line.startsWith("+++")) continue;
      const row = line.slice(1).trim();
      // 完整表头行没有新增内容；被修改的表头会在行校验里因 restype 非法被拦下。
      if (!row || row === CATALOG_CSV_HEADER) continue;
      rows.push(row);
    }
  }
  return rows;
}

/**
 * PR 中承载资源目录行的文件。
 *
 * - 旧流程直接修改 `index_v2.csv`，行就在它的 patch 里；
 * - 新流程把表头和单行数据写进 `tmp/<login>/<repo>/resource.csv`，
 *   合入时由仓库 Action 再把这一行写进 `index_v2.csv`。
 *
 * 只扫 `index_v2.csv` 会把新流程全部误判成「未取到资源行」。
 */
function isCatalogRowFile(filename?: string): boolean {
  if (!filename) return false;
  if (isCatalogFile(filename)) return true;
  const submissionPath = extractSubmissionPathFromFilePath(filename);
  return Boolean(submissionPath) && filename === submissionCsvPath(submissionPath!);
}

interface CheckOptions {
  preview: PrResourcePreview;
  prFiles: GithubPullFile[];
  token: string;
  astroboxToken?: string;
  /**
   * 强制重新下载图片。手动「重新检查」会传 true；分支引用的图片在
   * 检查内部也会自动强制刷新，保证审核结论对应当前分支内容。
   */
  forceFresh?: boolean;
}

// Auto-started checks, the AI dialog and quick re-entry can meet while a package
// download is still running. Share only exact inputs, never a forced refresh.
const runningChecks = new Map<string, Promise<ResourceRuleCheckResult>>();
export function runResourceRuleChecks(options: CheckOptions): Promise<ResourceRuleCheckResult> {
  const { preview, prFiles, token, astroboxToken, forceFresh } = options;
  const key = buildRuleCheckCacheKey(preview, prFiles, token, astroboxToken);
  const pending = runningChecks.get(key);
  if (pending && !forceFresh) return pending;
  const task = checkResource(options).finally(() => {
    if (runningChecks.get(key) === task) runningChecks.delete(key);
  });
  runningChecks.set(key, task);
  return task;
}

async function checkResource(options: CheckOptions): Promise<ResourceRuleCheckResult> {
  const { preview, prFiles, token, astroboxToken, forceFresh = false } = options;
  const shouldForceImage = (url: string) =>
    forceFresh || !isImmutableMediaUrl(url);
  const checks: RuleCheckItem[] = [];
  const entry = preview.entry;
  const manifest = preview.manifest;
  const manifestItem = manifest?.item;
  const restype = (manifestItem?.restype || entry.restype || "").trim().toLowerCase();

  const rawAuthors = manifestItem?.author;
  const authorsList = Array.isArray(rawAuthors) ? rawAuthors : [];
  // 口径与发布端共用（~/logic/publish/author-match），避免两边漂移。
  const declaredBoundNames = collectBoundAuthorNames(authorsList);
  const declaredUnboundNames = collectUnboundAuthorNames(authorsList);

  // 共用同一份作者快照，避免付费配置与比例检查拿到不同的会员状态。
  const boundStatuses = astroboxToken && declaredBoundNames.length
    ? resolveAuthorProStatuses(declaredBoundNames, astroboxToken)
    : null;

  // Start independent reads before the repository tree. Each check still reports
  // its own failures, including a commerce failure that arrives before we await it.
  const cryptoResourceId = toNonEmptyString(manifestItem?.id) || toNonEmptyString(entry.id);
  const commerce = astroboxToken && cryptoResourceId
    ? (preview.reviewScope
      ? ReviewerApi.commerce(preview.reviewScope.pr, preview.reviewScope.sha)
      : AdminApi.orders.resourceConfigs({ resourceId: cryptoResourceId, limit: 500 })
    ).then(configs => ({ configs }), error => ({ error }))
    : null;
  const devices = loadDeviceTokenResolver().catch(() => () => undefined);

  // 1. 资源树 + 体积
  let sizeMap = new Map<string, number>();
  let repoExists = false;
  let repoError = "";
  let repoTruncated = false;
  try {
    const ref = entry.repo_commit_hash || preview.ref;
    const result = await listRepoFileSizesAtCommit(entry.repo_owner, entry.repo_name, ref);
    sizeMap = new Map(result.files.map((f) => [f.path, f.size]));
    repoExists = result.files.length > 0;
    repoTruncated = result.truncated;
  } catch (err) {
    repoError = err instanceof Error ? err.message : String(err);
  }

  // 2. 设备令牌解析器
  const resolver: DeviceTokenResolver = await devices;

  // 2b. 规范化设备 ID -> vendor 映射，用于按厂商细化 versionCode 规则。
  let vendorByCanonicalId = new Map<string, string>();
  try {
    const options = await loadDeviceOptions();
    vendorByCanonicalId = new Map(
      options.map((opt) => [opt.id, (opt.vendor ?? "").toLowerCase()]),
    );
  } catch {
    vendorByCanonicalId = new Map();
  }

  // --- check: CSV 新增资源行 ---
  checks.push({
    title: "index_v2.csv 已新增资源行",
    status: entry.id || entry.name ? "pass" : "fail",
    detail: entry.id || entry.name
      ? `检测到资源行：${entry.id || entry.name}`
      : "未检测到 CSV 新增资源行",
  });

  // --- check: CSV 新增行无零宽字符 ---
  const zwcHits = scanCsvPatchForZeroWidth(prFiles);
  checks.push({
    title: "资源目录行无零宽字符",
    status: zwcHits.length === 0 ? "pass" : "fail",
    detail:
      zwcHits.length === 0
        ? "未检测到零宽字符"
        : `检测到 ${zwcHits.length} 行含零宽字符：${zwcHits
            .map((r) => r.slice(0, 60))
            .join(" | ")}`,
  });

  // --- check: 资源目录行符合 AstroBox 目录解析规则 ---
  // 新流程的行在 tmp/<login>/<repo>/resource.csv，旧流程直接改 index_v2.csv；两者都要校验。
  // AstroBox 的 parse_index 会静默跳过列数不符、身份字段为空、restype/paid_type
  // 非法的行；资源会直接从目录里消失，比详情页报错更难排查。
  const addedCatalogRows = collectAddedCatalogRows(prFiles);
  const catalogRowIssues = addedCatalogRows.flatMap((row, index) =>
    inspectIndexCsvRow(row).map(
      (issue) => `新增行 ${index + 1} ${issue.path}：${issue.reason}`,
    ),
  );
  checks.push({
    title: "资源目录行可被 AstroBox 解析",
    status:
      addedCatalogRows.length === 0
        ? "manual"
        : catalogRowIssues.length > 0
          ? "fail"
          : "pass",
    detail:
      addedCatalogRows.length === 0
        ? "未从 PR 中读取到资源目录行（index_v2.csv 或 tmp/*/*/resource.csv）"
        : catalogRowIssues.length > 0
          ? `${catalogRowIssues.slice(0, 3).join("；")}${
              catalogRowIssues.length > 3
                ? `；等共 ${catalogRowIssues.length} 处`
                : ""
            }`
          : `${addedCatalogRows.length} 行均符合 ${CATALOG_CSV_HEADER.split(",").length} 列目录格式`,
  });

  // --- check: CSV/manifest 新增行无乱码 ---
  const garbledHits = scanPatchForGarbled(prFiles);
  checks.push({
    title: "CSV/manifest 新增行无乱码",
    status: garbledHits.length === 0 ? "pass" : "fail",
    detail:
      garbledHits.length === 0
        ? "未检测到乱码"
        : `检测到 ${garbledHits.length} 行含乱码特征：${garbledHits
            .map((r) => r.slice(0, 60))
            .join(" | ")}`,
  });

  // --- check: icon 链接 ---
  const iconCheck = checkRawGithubUrl(preview.iconUrl);
  checks.push({
    title: "icon 链接可访问且为 Raw，且非私有域名",
    status: iconCheck.ok ? "pass" : "fail",
    detail: iconCheck.reason,
  });

  // --- check: cover 链接 ---
  const coverCheck = checkRawGithubUrl(preview.coverUrl);
  checks.push({
    title: "cover 链接可访问且为 Raw，且非私有域名",
    status: coverCheck.ok ? "pass" : "fail",
    detail: coverCheck.reason,
  });

  // --- check: 预览图数量下限 ---
  // 与发布页共用同一口径：表盘、模块与资源包只需一张预览图，快应用仍要求
  // PUBLISH_PREVIEWS_MIN 张；发布页在提交前拦截，这里在合入前兜底。
  // 与封面指向同一文件的预览图只是复用封面，不能占用最低数量名额，否则
  // 「封面 + 两张截图」就能通过检查，商店页实际仍只有两张截图。
  // manifest 缺失时预览图数量必然为 0，但根因是 manifest 没解析出来，
  // manifest 存在性检查已经判失败，这里只给警告，避免同一问题重复标红。
  const previewCounts = countIndependentPreviewUrls(
    preview.previewUrls,
    preview.coverUrl,
  );
  const previewCount = previewCounts.count;
  const previewsMin = publishPreviewsMin(restype);
  const reusedCoverNote =
    previewCounts.reusedCoverCount > 0
      ? `（另有 ${previewCounts.reusedCoverCount} 张与封面相同，复用封面文件，不计入数量）`
      : "";
  const previewCountMissing = previewCount < previewsMin;
  checks.push({
    title: `预览图不少于 ${previewsMin} 张`,
    status: !manifest ? "warn" : previewCountMissing ? "fail" : "pass",
    detail: !manifest
      ? "manifest 未解析，无法确认预览图数量"
      : previewCountMissing
        ? `manifest 仅声明 ${previewCount} 张有效预览图${reusedCoverNote}，发布要求至少 ${previewsMin} 张`
        : `manifest 声明 ${previewCount} 张有效预览图${reusedCoverNote}`,
    anchor: manifest && previewCountMissing ? "images" : undefined,
  });

  // --- check: 资源目标仓库真实存在 ---
  checks.push({
    title: "资源目标仓库真实存在",
    status: repoExists ? "pass" : "fail",
    detail: repoExists ? `已读取仓库文件树（${sizeMap.size} 个文件）` : repoError || "仓库不可访问",
  });

  // --- check: manifest 存在且可解析 ---
  checks.push({
    title: "manifest_v2.json 存在且 JSON 可解析",
    status: manifest ? "pass" : "fail",
    detail: manifest
      ? "manifest 解析成功"
      : preview.manifestError || "仓库缺少 manifest_v2.json 或解析失败",
  });

  // --- check: manifest 满足 AstroBox 严格解析结构 ---
  // JSON 能解析不代表 AstroBox 能用：ManifestV2 的 item/links/downloads/ext 四个
  // 顶层键、item 的八个字段都是 serde 必填，缺一个就会让整份 manifest 解析失败，
  // 用户点进详情页直接报错。下面几项只复刻 serde 行为，不做运营策略判断。
  if (manifest) {
    pushSchemaCheck(
      checks,
      "manifest_v2.json 满足 AstroBox 解析结构",
      inspectManifestStructure(manifest),
      "顶层字段、item、links 结构均符合 AstroBox 解析要求",
    );

    const downloadsIsMap =
      manifest.downloads != null &&
      typeof manifest.downloads === "object" &&
      !Array.isArray(manifest.downloads);
    const extHasTrialDownloads =
      manifest.ext != null &&
      typeof manifest.ext === "object" &&
      !Array.isArray(manifest.ext) &&
      "trialDownloads" in manifest.ext;
    if (downloadsIsMap || extHasTrialDownloads) {
      pushSchemaCheck(
        checks,
        "manifest downloads 可被 AstroBox 正确解析",
        inspectDownloadsStructure(manifest),
        "正式下载与试用下载条目结构完整",
      );
    }

    if (restype === "canopus" || restype === "res_pack") {
      const hasDownloadEntries =
        downloadsIsMap &&
        manifest.downloads != null &&
        Object.keys(manifest.downloads).length > 0;
      if (!hasDownloadEntries) {
        checks.push({
          title: "下载项满足 AstroBox 运行期约束",
          status: "manual",
          detail: "未检测到 downloads 条目，无法校验运行期约束",
        });
      } else {
        pushSchemaCheck(
          checks,
          "下载项满足 AstroBox 运行期约束",
          inspectRuntimeConstraints(manifest),
          restype === "canopus"
            ? "模块下载均为 .canopus 包且 versionCode 在 u32 范围内"
            : "资源包 versionCode 未超过 JavaScript 安全整数上限",
        );
      }
    }
  }

  // --- check: 资源简介不含链接 ---
  // 简介只用于介绍资源功能，客户端不会把简介里的链接做成商店页入口；夹带外链
  // 通常意味着引流、广告或站外下载。这里只给警告，是否要求修改由审核员判断。
  const descriptionLinks = manifest
    ? findTextLinks(toNonEmptyString(manifestItem?.description))
    : [];
  checks.push({
    title: "资源简介不含链接",
    status: !manifest ? "manual" : descriptionLinks.length > 0 ? "warn" : "pass",
    detail: !manifest
      ? "manifest 未解析，无法检查简介是否含链接"
      : descriptionLinks.length > 0
        ? `简介中检测到 ${descriptionLinks.length} 个疑似链接：${descriptionLinks.join(
            "、",
          )}。简介用于介绍资源功能，请确认是否需要移除。`
        : "简介中未检测到链接",
  });

  // --- check: manifest 名称与 CSV 名称一致 ---
  const manifestName = toNonEmptyString(manifestItem?.name);
  const csvName = toNonEmptyString(entry.name);
  checks.push({
    title: "manifest 名称与 CSV 名称一致",
    status: manifestName && csvName ? (manifestName === csvName ? "pass" : "fail") : "warn",
    detail: manifestName && csvName ? `manifest: ${manifestName} / csv: ${csvName}` : "缺少可比对字段",
  });

  // --- check: manifest 资源 ID 与 CSV ID 一致 ---
  const manifestId = toNonEmptyString(manifestItem?.id);
  const csvId = toNonEmptyString(entry.id);
  checks.push({
    title: "manifest 资源 ID 与 CSV ID 一致",
    status: manifestId && csvId ? (manifestId === csvId ? "pass" : "fail") : "warn",
    detail: manifestId && csvId ? `manifest: ${manifestId} / csv: ${csvId}` : "缺少可比对字段",
  });

  // --- check: manifest restype 与 CSV restype 一致 ---
  const manifestRestype = toNonEmptyString(manifestItem?.restype).toLowerCase();
  const csvRestype = csvRestypeOf(entry).toLowerCase();
  checks.push({
    title: "manifest restype 与 CSV restype 一致",
    status: manifestRestype && csvRestype ? (manifestRestype === csvRestype ? "pass" : "fail") : "warn",
    detail: manifestRestype && csvRestype ? `manifest: ${manifestRestype} / csv: ${csvRestype}` : "缺少可比对字段",
  });

  // --- check: ext.bundledResources 结构可被 AstroBox 读取 ---
  // AstroBox 用 serde_json::from_value(...).ok() 解析，任一字段非法都会静默丢弃
  // 整段声明：作者以为配了前置/推荐资源，客户端实际什么都没装。
  if (
    manifest?.ext &&
    typeof manifest.ext === "object" &&
    "bundledResources" in manifest.ext
  ) {
    pushSchemaCheck(
      checks,
      "ext.bundledResources 可被 AstroBox 读取",
      inspectBundledResourcesStructure(manifest.ext),
      "required / recommended 分组与条目字段合法",
    );
  }

  // --- check: ext.bundledResources 采用 AstroBox-NG 规范字段 ---
  // NG 只读 id 与 recommended：历史提交若把插件标识写进 name、或用 recommend 键，
  // 前置资源在 NG 端会被静默丢弃，这里在合入前拦下。
  const rawBundles = manifest?.ext?.bundledResources as
    | { required?: unknown; recommended?: unknown; recommend?: unknown }
    | undefined;
  if (rawBundles && typeof rawBundles === "object" && !Array.isArray(rawBundles)) {
    const formatProblems: string[] = [];
    if (rawBundles.recommend !== undefined) {
      formatProblems.push(
        "推荐组键名应为 recommended，当前为 recommend（AstroBox-NG 会忽略）",
      );
    }
    const inspectGroup = (value: unknown, label: string) => {
      if (!Array.isArray(value)) return;
      value.forEach((item, index) => {
        if (!item || typeof item !== "object") return;
        const raw = item as { id?: unknown; name?: unknown };
        if (String(raw.id ?? "").trim()) return;
        const name = String(raw.name ?? "").trim();
        formatProblems.push(
          name
            ? `${label}[${index}] 的标识写在 name，应为 id: "${name}"`
            : `${label}[${index}] 缺少 id`,
        );
      });
    };
    inspectGroup(rawBundles.required, "required");
    inspectGroup(rawBundles.recommended, "recommended");
    inspectGroup(rawBundles.recommend, "recommend");
    const shown = formatProblems.slice(0, 3);
    if (formatProblems.length > shown.length) {
      shown.push(`等共 ${formatProblems.length} 处`);
    }
    checks.push({
      title: "资源绑定字段符合规范",
      status: formatProblems.length > 0 ? "fail" : "pass",
      detail:
        formatProblems.length > 0
          ? `错误：${shown.join("；")}；AstroBox-NG 仅读取 id 与 recommended`
          : "分组键名与 id 字段均符合规范",
    });
  }

  // --- check: ext.canopusManager 模块要求的最低 Canopus 管理器版本 ---
  // 写错的值客户端会静默当作「不限」，等于作者的版本要求没有生效。
  if (manifest?.ext && typeof manifest.ext === "object" && "canopusManager" in manifest.ext) {
    const canopusManager = inspectCanopusManager(manifest.ext, restype);
    if (canopusManager.problems.length > 0) {
      checks.push({
        title: "Canopus 管理器版本要求有效",
        status: "fail",
        detail: `${canopusManager.problems.join("；")}；客户端会忽略该声明，请作者修正`,
      });
    } else if (canopusManager.warnings.length > 0) {
      checks.push({
        title: "Canopus 管理器版本要求有效",
        status: "warn",
        detail: canopusManager.warnings.join("；"),
      });
    } else {
      checks.push({
        title: "Canopus 管理器版本要求有效",
        status: "pass",
        detail: `最低管理器版本 ${formatCanopusManagerVersion(canopusManager.code!)}（versionCode ${canopusManager.code}）`,
      });
    }
  }

  // --- check: ext.forceUpdate 资源强制更新声明 ---
  // 客户端对已安装本资源的用户：弹窗提示（prompt）或不提醒直接入队安装（silent）。
  // 已上架资源换 ID：统计、评分、评论、购买记录会跟着搬到新 ID，装着旧 ID 的用户要被客户端
  // 引导着卸载重装，对用户不是无感的，值得审核员看一眼理由是否充分。
  // （资源包换 ID 还会在设备上留下旧主题目录，下面资源包的检查里另有一项专门提示。）
  const renamedFrom = toNonEmptyString(preview.originalId);
  if (renamedFrom && csvId && renamedFrom !== csvId) {
    checks.push({
      title: "已上架资源更换了资源 ID",
      status: "manual",
      detail: `资源 ID 从「${renamedFrom}」改为「${csvId}」。合入后旧 ID 上的下载量、评分、评论、付费配置与购买记录会迁移到新 ID，AstroBox 会提示已安装旧 ID 的用户卸载旧资源并安装新资源。请确认更换理由充分，且新 ID 没有冒用其他作者或品牌的名称`,
    });
  }

  // 敏感内容声明：目录标签里的系统标记与 manifest 里的原因必须成对；声明了也要人工确认
  // 内容没有越过准则 1.1 的底线（色情等内容加了标记同样不能上架）。
  const parsedTags = toNonEmptyString(entry.tags)
    .split(";")
    .map((tag) => tag.trim())
    .filter(Boolean);
  const nsfw = inspectNsfw(parsedTags, manifest?.ext);
  if (nsfw.problems.length > 0) {
    checks.push({
      title: "敏感内容（NSFW）声明完整",
      status: "fail",
      detail: nsfw.problems.join("；"),
    });
  } else if (nsfw.tagged) {
    checks.push({
      title: "敏感内容（NSFW）声明",
      status: "manual",
      detail: `创作者声明含敏感内容，原因：${nsfw.reason}。${hasClearNsfwCover(parsedTags) ? "封面将直接展示，请核对封面适合所有人。" : "客户端默认模糊封面。"}进入详情页前会提示。请确认原因与实际内容相符、内容未越过准则 1.1（色情、低俗等加了声明也不能上架），且名称与图标仍适合所有用户`,
    });
  }

  // 推送流可见性声明：目录标记与 manifest.ext.unlisted 必须成对，审核员可见。
  const visibility = inspectVisibility(parsedTags, manifest?.ext);
  if (visibility.problems.length > 0) {
    checks.push({
      title: "推送流可见性声明有效",
      status: "fail",
      detail: visibility.problems.join("；"),
    });
  } else if (visibility.mode !== "public") {
    checks.push({
      title: `推送流隐藏：${formatVisibilityLabel(visibility.mode)}`,
      status: "manual",
      detail:
        visibility.mode === "hidden"
          ? "创作者将该资源设为「完全隐藏」：不会出现在首页、全部资源、排行榜与搜索中，仅可通过已购项目、作者主页或直链进入并安装。隐藏资源同样须符合社区内容与安全准则"
          : "创作者将该资源设为「仅可搜索」：不会出现在首页、全部资源默认列表与排行榜中，但用户搜索关键词或资源 ID 可找到，也可通过已购项目或作者主页进入。隐藏资源同样须符合社区内容与安全准则",
    });
  }

  // 静默更新会在用户不知情下把这个版本装进设备，必须由审核人工确认包体可信。
  if (manifest?.ext && typeof manifest.ext === "object" && "forceUpdate" in manifest.ext) {
    const forceUpdate = inspectForceUpdate(
      manifest.ext,
      Object.values(manifest.downloads ?? {}).map((download) => ({
        version: download?.version,
        versionCode: download?.versionCode,
      })),
    );
    const binding = [
      forceUpdate.version && `版本 ${forceUpdate.version}`,
      forceUpdate.versionCode !== null && `versionCode ${forceUpdate.versionCode}`,
    ]
      .filter(Boolean)
      .join(" / ");
    if (forceUpdate.problems.length > 0) {
      checks.push({
        title: "资源强制更新声明有效",
        status: "fail",
        detail: `${forceUpdate.problems.join("；")}；客户端会忽略该声明，请作者修正`,
      });
    } else if (forceUpdate.strategy === "silent") {
      checks.push({
        title: "资源强制更新：静默更新",
        status: "manual",
        detail: `${binding}。已安装的用户在连接设备后不会收到任何提示，该版本会被直接加入队列并安装；请重点确认该版本包体的安全性与必要性${
          forceUpdate.warnings.length > 0 ? `。注意：${forceUpdate.warnings.join("；")}` : ""
        }`,
      });
    } else {
      checks.push({
        title: "资源强制更新：弹窗提示",
        status: forceUpdate.warnings.length > 0 ? "warn" : "pass",
        detail:
          forceUpdate.warnings.length > 0
            ? `${binding}；${forceUpdate.warnings.join("；")}`
            : `${binding}；理由：${forceUpdate.reason.trim() || "（未填写）"}`,
      });
    }
  }

  // --- check: ext.pluginInstall 插件接管下载/安装 ---
  // 用户点下载/安装按钮时，客户端把资源、设备和作者写的 data 交给指定插件，由插件决定怎么装
  // （自己入队、传数据到设备、让用户去插件页核销……）。这等于把安装流程交给了一个第三方，
  // 必须由审核人工确认该插件可信、在插件市场可获取，且 data 里没有夹带不该有的内容。
  if (manifest?.ext && typeof manifest.ext === "object" && "pluginInstall" in manifest.ext) {
    const pluginInstall = inspectPluginInstall(manifest.ext);
    if (pluginInstall.problems.length > 0) {
      checks.push({
        title: "插件接管安装声明有效",
        status: "fail",
        detail: `${pluginInstall.problems.join("；")}；客户端会忽略该声明，请作者修正`,
      });
    } else {
      // 插件要在市场里、且是 Level 4 以上，用户点按钮时才有人接得住；索引加载不到就交给人工。
      let marketStatus: ReturnType<typeof checkPluginInstallMarket> = { state: "unknown" };
      let marketError = "";
      try {
        marketStatus = checkPluginInstallMarket(pluginInstall.plugin, await fetchNgPluginIndex());
      } catch (err) {
        marketError = err instanceof Error ? err.message : String(err);
      }
      const marketIssue = describePluginInstallMarketIssue(pluginInstall.plugin, marketStatus);
      const fallbackText = pluginInstall.fallback === "download" ? "退回常规下载" : "提示用户并停下";
      const summary = `下载/安装按钮由插件「${pluginInstall.plugin}」接管（data ${pluginInstall.dataBytes} 字节；插件不可用时${fallbackText}）`;
      if (marketIssue) {
        checks.push({
          title: "插件接管安装：插件可用",
          // 退回常规下载时只是接管失效，用户仍能装；会提示并停下则用户彻底装不了
          status: pluginInstall.fallback === "download" ? "warn" : "fail",
          detail: `${summary}。${marketIssue}`,
        });
      } else {
        checks.push({
          title: "插件接管安装",
          status: "manual",
          detail: `${summary}。${
            marketStatus.state === "ok"
              ? `插件在市场中可获取（API Level ${marketStatus.apiLevel}）`
              : `未能核对插件市场（${marketError || "索引不可用"}）`
          }。请确认该插件可信，data 内容合理，且常规下载包体本身也合规`,
        });
      }
    }
  }

  // --- check: ext.bundledResources 捆绑配置有效性 ---
  const bundledEntries = normalizeBundledResources(manifest?.ext?.bundledResources);
  if (bundledEntries.length > 0) {
    const bundledResourceItems = bundledEntries.filter((r) => r.type === "resource");
    const bundledPluginItems = bundledEntries.filter((r) => r.type === "plugin");
    const selfResourceId = toNonEmptyString(manifestItem?.id) || toNonEmptyString(entry.id);
    const selfBound = bundledResourceItems.filter((r) => r.id === selfResourceId);
    let catalogIdMap: Map<string, string> | null = null;
    let catalogError = "";
    if (bundledResourceItems.length > 0) {
      try {
        const result = await fetchCatalogEntries({ token });
        catalogIdMap = new Map(
          result.entries
            .filter((e) => e.id)
            .map((e) => [e.id, e.name || e.id]),
        );
      } catch (err) {
        catalogError = err instanceof Error ? err.message : String(err);
      }
    }
    // 插件同样校验存在性，避免绑到插件仓库里已删除的名称。
    let pluginNameSet: Set<string> | null = null;
    let pluginError = "";
    if (bundledPluginItems.length > 0) {
      try {
        pluginNameSet = new Set((await fetchNgPluginIndex()).map(ngPluginDisplayName));
      } catch (err) {
        pluginError = err instanceof Error ? err.message : String(err);
      }
    }
    const missingInCatalog =
      catalogIdMap != null
        ? bundledResourceItems.filter((r) => !catalogIdMap!.has(r.id ?? ""))
        : [];
    const missingPlugins =
      pluginNameSet != null
        ? bundledPluginItems.filter((r) => !pluginNameSet!.has(r.name || r.id || ""))
        : [];
    const requiredCount = bundledEntries.filter((r) => r.mode === "required").length;
    const lookupUnavailable =
      (catalogIdMap == null && bundledResourceItems.length > 0) ||
      (pluginNameSet == null && bundledPluginItems.length > 0);
    checks.push({
      title: "ext.bundledResources 捆绑配置有效",
      status: (() => {
        if (
          selfBound.length > 0 ||
          missingInCatalog.length > 0 ||
          missingPlugins.length > 0
        )
          return "fail";
        if (lookupUnavailable) return "manual";
        return "pass";
      })(),
      detail: (() => {
        const summary = `必需 ${requiredCount} / 推荐 ${bundledEntries.length - requiredCount}`;
        // 具体是哪些捆绑项有问题，在「资源信息」Tab 的「捆绑资源」区块里
        // 已逐条标红展示，这里只给数量结论。
        if (selfBound.length > 0)
          return `${summary}；${selfBound.length} 个捆绑项绑定了资源自身`;
        if (missingInCatalog.length > 0)
          return `${summary}；${missingInCatalog.length} 个捆绑资源已不在资源目录中`;
        if (missingPlugins.length > 0)
          return `${summary}；${missingPlugins.length} 个捆绑插件已不在插件索引中`;
        if (lookupUnavailable) {
          const reasons = [
            catalogIdMap == null && bundledResourceItems.length > 0
              ? `无法加载资源目录：${catalogError}`
              : "",
            pluginNameSet == null && bundledPluginItems.length > 0
              ? `无法加载插件索引：${pluginError}`
              : "",
          ].filter(Boolean);
          return `${summary}；${reasons.join("；")}`;
        }
        return `${summary}；全部捆绑项均存在于目录或插件索引中`;
      })(),
    });
  }

  // --- check: manifest 引用文件路径不含 URL 特殊字符 ---
  const referencedMediaPaths = getManifestReferencedFiles(manifest);
  const urlUnsafeFail: string[] = [];
  const urlUnsafeWarn: string[] = [];
  for (const rawPath of referencedMediaPaths) {
    const path = rawPath.trim();
    if (!path) continue;
    if (/[#?]/.test(path)) {
      urlUnsafeFail.push(path);
    } else if (path.includes("%")) {
      urlUnsafeWarn.push(path);
    }
  }
  checks.push({
    title: "manifest 引用文件名不含 # 等URL特殊字符",
    status:
      urlUnsafeFail.length > 0 ? "fail" : urlUnsafeWarn.length > 0 ? "warn" : "pass",
    detail: (() => {
      if (urlUnsafeFail.length === 0 && urlUnsafeWarn.length === 0)
        return "引用文件名均不含 URL 特殊字符";
      const parts: string[] = [];
      if (urlUnsafeFail.length > 0)
        parts.push(
          `文件名含 # 或 ?，客户端拼接 URL 时会被截断导致无法加载：${urlUnsafeFail.join("、")}`,
        );
      if (urlUnsafeWarn.length > 0)
        parts.push(`文件名含 %，可能存在编码歧义：${urlUnsafeWarn.join("、")}`);
      return parts.join("；");
    })(),
  });

  // --- 加密与付费配置（查询始终执行，判定按开关分流） ---
  // 服务端加密文件密钥有两处用途：判定「是否加密上传却没开启
  // ext.enableAstroBoxCreatorFeatures」，以及供下方「包体内容校验」识别密文。
  // 两者都与开关状态无关，因此查询无条件执行。
  //
  // 付费侧（skus / products / externalAuthorizations）只在该开关开启时消费：
  // 未开启购买功能的资源在服务端可能残留历史映射，与本次提交无关。
  let encryptedDeviceSet: Set<string> | null = null;
  let encryptedHashSet = new Set<string>();
  let cryptoCheckError = "";
  /** 启用中付费 SKU 与目录付费类型不一致的明细；null 表示没有冲突。 */
  let paidTypeMismatch: PaidTypeMismatch | null = null;
  let enabledPaidSkuCount = 0;
  let enabledPaidSkuDevices = 0;
  const creatorFeaturesEnabled = Boolean(manifest?.ext?.enableAstroBoxCreatorFeatures);
  const fullDownloadDevices = Array.from(
    new Set(Object.keys(manifest?.downloads ?? {}).map((d) => d.trim())),
  ).filter(Boolean);
  // 待合入 manifest 声明的设备（规范化 id）。提前算好，供下面两处使用：
  //   1) 给服务端的 pending_manifest_device 分级——设备已在本 PR 声明时，
  //      那只是服务端还没看到本 PR 的索引行，合入后必然生效；
  //   2) 下方「manifest downloads 设备标识有效」「支持设备与 CSV 一致」两项检查。
  // resolver 在上方已就绪，getManifestDownloadKeys / resolveCanonicalSet 均为纯同步函数，
  // 上移无副作用。下载行判定仍用 manifest 原始 key（fullDownloadDevices），
  // 规范化只用于设备存在性比对，避免与 SKU / fileKey 的规范化 id 空间混淆。
  const {
    full: fullDeviceKeys,
    trial: trialDeviceKeys,
    hasDefault: hasDefaultDownloadKey,
  } = getManifestDownloadKeys(manifest);
  const fullResolved = resolveCanonicalSet(fullDeviceKeys, resolver);
  const trialResolved = resolveCanonicalSet(trialDeviceKeys, resolver);
  const declaredDeviceIds = new Set([
    ...fullResolved.canonicals,
    ...trialResolved.canonicals,
  ]);

  if (commerce) {
    try {
      const response = await commerce;
      if ("error" in response) throw response.error;
      const { configs } = response;
      if ("resourceId" in configs && configs.resourceId !== cryptoResourceId) {
        throw new Error("投稿与资源 ID 不一致，请刷新投稿后重试");
      }
      encryptedDeviceSet = new Set(configs.fileKeys.map((k) => k.deviceId));
      encryptedHashSet = new Set(
        configs.fileKeys.map((k) => k.encryptedFileHash).filter(Boolean),
      );

      // 目录付费类型一致性：存在启用中的付费 SKU 就说明资源在走 AB 授权
      // 分发（用户必须购买才能解锁），此时 paid_type 不能仍标为免费。
      // 换 ID 迁移时旧 ID 上的付费配置会在合入后迁移到新 ID，一并计入。
      let skusForPaidType: PaidTypeSku[] = "inheritedSkus" in configs ? [...configs.skus, ...configs.inheritedSkus] : configs.skus;
      const inheritedId = toNonEmptyString(preview.originalId);
      if (!preview.reviewScope && inheritedId && inheritedId !== cryptoResourceId) {
        try {
          const inherited = await AdminApi.orders.resourceConfigs({
            resourceId: inheritedId,
            limit: 500,
          });
          skusForPaidType = [...skusForPaidType, ...inherited.skus];
        } catch {
          // 旧 ID 查不到配置不影响本项判定；ID 迁移另有独立检查与提示。
        }
      }
      const enabledPaidSkus = findEnabledPaidSkus(skusForPaidType);
      enabledPaidSkuCount = enabledPaidSkus.length;
      enabledPaidSkuDevices = new Set(
        enabledPaidSkus
          .map((sku) => (sku.deviceId ?? "").trim())
          .filter(Boolean),
      ).size;
      paidTypeMismatch = findPaidTypeMismatch({
        paidType: entry.paid_type,
        skus: skusForPaidType,
      });

      if (creatorFeaturesEnabled) {
        // 资源作者账户 id：用于校验配置归属（服务端 checkConfigUsable 的判定之一）。
        const authorName = (Array.isArray(manifestItem?.author) ? manifestItem?.author : [])
          .map((a: unknown) =>
            a && typeof (a as { name?: unknown }).name === "string"
              ? (a as { name: string }).name.trim()
              : "",
          )
          .find(Boolean);
        const authorStatus = authorName && boundStatuses ? (await boundStatuses)[authorName] : undefined;
        const sellerUserId =
          authorStatus?.state === "found" ? authorStatus.user.userId : undefined;

        const { reasons, stale } = evaluateDeviceGates({
          devices: fullDownloadDevices,
          skus: configs.skus,
          products: configs.products,
          externalAuthorizations: configs.externalAuthorizations ?? [],
          fileKeys: configs.fileKeys,
          sellerUserId,
          manifestDeviceIds: declaredDeviceIds,
        });

        const locked = reasons.filter((r) => r.verdict === "locked");
        const freeDevices = reasons.filter((r) => r.verdict === "free");
        const paidDevices = reasons.filter((r) => r.verdict !== "free");
        const missingEncryption = encryptedDeviceSet
          ? fullDownloadDevices.filter((d) => !encryptedDeviceSet!.has(d))
          : [];
        // pending_manifest_device 分两档：manifest 已声明的只是服务端快照滞后，
        // 合入后必然生效，不报警告；manifest 未声明的才是真的指向不存在的设备。
        const pendingSkus = partitionPendingManifestSkus(stale);

        // 只有「付费却无任何解锁路径」会让用户既不能下载也不能购买，是唯一的硬错误。
        checks.push({
          title: "设备付费门槛与解锁路径自洽（enableAstroBoxCreatorFeatures）",
          status: (() => {
            if (locked.length > 0) return "fail";
            if (missingEncryption.length > 0) return "fail";
            if (stale.rejectedOwnerDevices.length > 0) return "warn";
            if (pendingSkus.missing.length > 0) return "warn";
            return "pass";
          })(),
          detail: (() => {
            const parts: string[] = [];
            for (const r of locked) parts.push(`${r.deviceId}：${describeLockedDevice(r)}`);
            if (missingEncryption.length > 0)
              parts.push(`缺少文件加密密钥的设备：${missingEncryption.join(", ")}`);
            if (stale.rejectedOwnerDevices.length > 0)
              parts.push(
                `以下设备的配置卖家不是资源作者，服务端已永久忽略，不影响用户下载，建议联系作者清理：${stale.rejectedOwnerDevices.join(", ")}`,
              );
            for (const item of pendingSkus.declared)
              parts.push(
                `${item.label}：设备已写入本次 manifest，合入后自动生效（服务端尚未看到本 PR 的索引行，无需处理）`,
              );
            if (pendingSkus.missing.length > 0)
              parts.push(
                `以下 SKU 指向本次 manifest 未声明的设备，合入后不会生效，请让创作者补包体或删除该配置：${pendingSkus.missing.map((item) => item.label).join("，")}`,
              );
            if (parts.length > 0) return parts.join("；");
            if (freeDevices.length > 0 && paidDevices.length === 0)
              return `${freeDevices.length} 个设备均为「仅加密、不售卖」，无需付费映射：${freeDevices.map((r) => r.deviceId).join(", ")}`;
            if (freeDevices.length > 0)
              return `${freeDevices.length} 个设备仅加密不售卖（${freeDevices.map((r) => r.deviceId).join(", ")}），${paidDevices.length} 个设备付费且解锁路径可用`;
            return `${paidDevices.length} 个设备付费，解锁路径均可用（自有购买入口或自有网站授权）`;
          })(),
        });

        // 收了钱却没开「付费」开关：用户不必购买即可下载。
        const unpaidSkuDevices = findUnpaidSkuDevices({
          devices: fullDownloadDevices,
          skus: configs.skus,
        });
        if (unpaidSkuDevices.length > 0) {
          checks.push({
            title: "已配置付费映射但未标记为付费",
            status: "warn",
            detail: `以下设备存在启用中的 SKU，但「付费」开关未打开，服务端视为免费，用户无需购买即可下载：${unpaidSkuDevices.join(", ")}。若确实不收费可忽略；否则请在「配置付费平台映射」中打开「付费」。`,
          });
        }
      }
    } catch (err) {
      cryptoCheckError = err instanceof Error ? err.message : String(err);
    }
  }

  if (creatorFeaturesEnabled && (encryptedDeviceSet === null || cryptoCheckError)) {
    checks.push({
      title: "设备付费门槛与解锁路径自洽（enableAstroBoxCreatorFeatures）",
      status: "manual",
      detail: cryptoCheckError
        ? `校验失败：${cryptoCheckError}`
        : "未登录 AstroBox，无法校验服务端配置",
    });
  }

  // --- check: 付费 SKU 与目录付费类型一致 ---
  // 启用中的付费 SKU 意味着用户必须购买才能解锁，属于 AB 授权分发；
  // 目录若仍标注免费，商品页会把付费资源展示成免费。发布页只提示不拦截，
  // 审核侧直接判不通过，避免创作者用「标免费 + 配 SKU」绕开付费比例规则。
  checks.push({
    title: PAID_SKU_TITLE,
    status: (() => {
      if (!astroboxToken) return "manual";
      if (!cryptoResourceId) return "warn";
      if (cryptoCheckError) return "manual";
      return paidTypeMismatch ? "fail" : "pass";
    })(),
    detail: (() => {
      if (!astroboxToken) return "未登录 AstroBox，无法校验付费 SKU 与目录付费类型";
      if (!cryptoResourceId) return "manifest 缺少资源 ID，无法查询服务端付费配置";
      if (cryptoCheckError) return `校验失败：${cryptoCheckError}`;
      if (paidTypeMismatch)
        return `以下设备存在启用中的付费 SKU，但目录付费类型为「免费」：${paidTypeMismatch.skuLabels.join("、")}。用户必须购买后才能解锁，请把 index_v2.csv 的 paid_type 改为「付费」或「强制付费」。`;
      if (enabledPaidSkuCount > 0)
        return `检测到 ${enabledPaidSkuCount} 个启用中的付费 SKU（${enabledPaidSkuDevices} 台设备），目录付费类型已标注为付费。`;
      return "未检测到启用中的付费 SKU，无需校验付费类型。";
    })(),
  });

  if (creatorFeaturesEnabled) {
    // --- check: 启用购买与加密功能但未使用 CC 加密 ---
    // 该开关只应在确实使用 CC 加密（服务端存在加密文件密钥）时开启。
    // 未加密时客户端仍可正常下载，判定降级为 warn 提示明文分发。
    const noEncryptionUsed =
      !cryptoCheckError &&
      encryptedDeviceSet !== null &&
      encryptedDeviceSet.size === 0;
    checks.push({
      title: "启用购买与加密功能但未登记加密文件密钥",
      status: (() => {
        if (!astroboxToken) return "manual";
        if (!cryptoResourceId) return "warn";
        if (cryptoCheckError) return "manual";
        return noEncryptionUsed ? "warn" : "pass";
      })(),
      detail: (() => {
        if (!astroboxToken) return "未登录 AstroBox，无法校验服务端配置";
        if (cryptoCheckError) return `校验失败：${cryptoCheckError}`;
        if (!cryptoResourceId) return "manifest 缺少资源 ID，无法查询服务端配置";
        if (noEncryptionUsed)
          return "未登记任何加密文件密钥，包体将以明文形式存放在公开仓库中。若这是有意为之（仅启用购买校验、不加密包体）可忽略。";
        return "已登记加密文件密钥，加密配置正常";
      })(),
    });
  }

  // --- check: manifest downloads 设备标识有效性 ---
  // fullDeviceKeys / fullResolved / trialResolved 已在付费检查之前算好，此处直接复用。
  // `default` 是 AstroBox 官方兜底键，已被 getManifestDownloadKeys 排除，只保留标记。
  const allDeviceTokens = [...fullDeviceKeys, ...trialDeviceKeys];
  const hasDownloadEntries = allDeviceTokens.length > 0 || hasDefaultDownloadKey;
  const unknownTokens = Array.from(
    new Set([...fullResolved.unknowns, ...trialResolved.unknowns]),
  );
  checks.push({
    title: "manifest downloads 设备标识有效",
    status:
      restype === "series" && !hasDownloadEntries
        ? "pass"
        : !hasDownloadEntries
          ? "warn"
          : unknownTokens.length === 0
            ? "pass"
            : "fail",
    detail:
      restype === "series" && !hasDownloadEntries
        ? "系列资源不直接包含包体，支持设备在入库时由成员资源自动汇总"
        : !hasDownloadEntries
          ? "未检测到 downloads 字典"
          : unknownTokens.length === 0
            ? allDeviceTokens.length === 0
              ? "仅使用 default 兜底键，AstroBox 会为所有设备选择该包"
              : "设备标识均可识别（支持机型号 / 规范化 id）"
            : `未知设备标识：${unknownTokens.join(", ")}`,
  });

  // --- check: 小米专属资源类型的设备厂商 ---
  // 资源包（CRPack）与模块（Canopus）只有小米设备消费，vivo 设备行必须拦下。
  if (isXiaomiOnlyResourceType(restype)) {
    const unsupported: string[] = [];
    for (const token of allDeviceTokens) {
      const vendor = vendorByCanonicalId.get(resolver(token) ?? token);
      if (
        vendor &&
        !isDeviceVendorSupportedByResourceType(restype, vendor)
      ) {
        unsupported.push(`${token}（${vendor}）`);
      }
    }
    const csvVendors = entry.device_vendors
      .split(";")
      .map((vendor) => vendor.trim())
      .filter(Boolean);
    for (const vendor of new Set(csvVendors)) {
      if (!isDeviceVendorSupportedByResourceType(restype, vendor)) {
        unsupported.push(`CSV device_vendors（${vendor}）`);
      }
    }
    const unique = Array.from(new Set(unsupported));
    checks.push({
      title: "资源类型仅支持小米设备",
      status: unique.length === 0 ? "pass" : "fail",
      detail:
        unique.length === 0
          ? `${formatResourceType(restype)}仅支持小米设备，未检测到其他厂商设备`
          : `${formatResourceType(restype)}仅支持小米设备，检测到不支持的设备：${unique.join("、")}`,
    });
  }

  // --- check: manifest downloads 文件存在性 ---
  const referencedFiles = getManifestReferencedFiles(manifest);
  const missingFiles = referencedFiles.filter((f) => f && !sizeMap.has(f.replace(/^\/+/, "")));
  checks.push({
    title: "manifest downloads 文件存在性",
    status:
      restype === "series" && !hasDownloadEntries
        ? "pass"
        : !hasDownloadEntries
          ? "warn"
          : missingFiles.length === 0
            ? "pass"
            : "fail",
    detail:
      restype === "series" && !hasDownloadEntries
        ? "系列资源无需下载文件"
        : !hasDownloadEntries
          ? "未检测到 downloads 字典"
          : missingFiles.length === 0
            ? "下载文件均存在"
            : `缺失文件：${missingFiles.join(", ")}`,
  });

  const translatedPaths = localizedImagePaths(inspectResourceI18n(manifest?.ext?.i18n).translations);
  if (translatedPaths.length) {
    const missing = translatedPaths.filter((path) => !sizeMap.has(path));
    const cannotVerify = !repoExists || (missing.length > 0 && repoTruncated);
    checks.push({
      title: "多语言图片文件存在性",
      status: cannotVerify ? "manual" : missing.length ? "fail" : "pass",
      detail: cannotVerify
        ? "未能读取完整文件树"
        : missing.length ? `缺失文件：${missing.join("、")}` : `${translatedPaths.length} 个多语言图片文件均存在`,
    });
  }

  // --- check: 系列成员结构与 1:1 型号图存在性 ---
  const rawSeriesExt: unknown = manifest?.ext?.series;
  if (restype !== "series" && rawSeriesExt != null) {
    checks.push({
      title: "非系列资源不可配置 ext.series",
      status: "fail",
      detail:
        "仅系列类型（series）允许配置 ext.series，普通资源请使用捆绑资源（bundledResources）避免与捆绑安装冲突",
    });
  } else if (restype === "series") {
    const seriesRecord =
      rawSeriesExt &&
      typeof rawSeriesExt === "object" &&
      !Array.isArray(rawSeriesExt)
        ? (rawSeriesExt as Record<string, unknown>)
        : null;
    const seriesItems = Array.isArray(seriesRecord?.items)
      ? (seriesRecord.items as Array<Record<string, unknown>>)
      : [];
    const imagePaths: string[] = [];
    const selfIdLower = (manifestId || csvId || "").trim().toLowerCase();
    for (const rawItem of seriesItems) {
      if (!rawItem || typeof rawItem !== "object") continue;
      const img = typeof rawItem.image === "string" ? rawItem.image.trim() : "";
      if (img && !isAbsoluteAssetUrl(img)) {
        imagePaths.push(img.replace(/^\/+/, ""));
      }
    }
    const ids = seriesItems.map(item => typeof item?.resourceId === "string" ? item.resourceId.trim() : "");
    const error = seriesMemberError(selfIdLower, ids);
    const mismatch = preview.request && !sameSeriesMembers(ids, preview.request.depends_on_resources ?? []);
    checks.push({
      title: "系列绑定型号列表有效",
      status: error || mismatch || hasDownloadEntries ? "fail" : "pass",
      detail: error || (mismatch ? "送审依赖与系列清单不一致" : hasDownloadEntries
        ? "系列不能直接提供下载或试用包" : `已绑定 ${ids.length} 个有效子型号`),
    });
    if (imagePaths.length > 0) {
      const missingSeriesImages = imagePaths.filter((p) => !sizeMap.has(p));
      const cannotVerify = !repoExists || (missingSeriesImages.length > 0 && repoTruncated);
      checks.push({
        title: "系列 1:1 型号图文件存在性",
        status: cannotVerify ? "manual" : missingSeriesImages.length > 0 ? "fail" : "pass",
        detail: cannotVerify
          ? "未能读取完整文件树"
          : missingSeriesImages.length > 0
            ? `缺失型号图：${missingSeriesImages.join("、")}`
            : `${imagePaths.length} 张 1:1 型号图均存在`,
      });
    }
  }

  // --- check: manifest 每个包体都必须填写 versionCode（强制） ---
  // AstroBox 靠 versionCode 判断是否有更新；缺失时已安装用户永远检测不到新版本。
  {
    const missingCodes = findMissingVersionCodes(
      manifest?.downloads as
        | Record<string, { file_name?: string; versionCode?: number }>
        | undefined,
      manifest?.ext?.trialDownloads as
        | Record<string, { file_name?: string; versionCode?: number }>
        | undefined,
    );
    checks.push({
      title: "manifest 所有包体均填写 versionCode",
      status: !manifest
        ? "manual"
        : missingCodes.length > 0
          ? "fail"
          : "pass",
      detail: !manifest
        ? "未检测到 manifest，跳过 versionCode 必填检查"
        : missingCodes.length > 0
          ? `${missingCodes.length} 个包体缺少 versionCode（${missingCodes.slice(0, 5).join("、")}${
              missingCodes.length > 5 ? " 等" : ""
            }），AstroBox 将无法为用户检测更新。`
          : "所有包体均已填写 versionCode",
      anchor: "packages",
    });
  }

  // --- check: versionCode 随包体更新（warn，非强制） ---
  // 逐设备的结论不塞进 detail：设备一多 detail 会长到没法看，只给「几个包体有问题
  // + 首条」，完整清单挂到「包体内容校验」容器里由右侧明细按钮跳转查看。
  const versionCodeIssuesByDevice = new Map<string, string[]>();
  /** 检查项 detail 只放得下一条原因，过长的报错（如 GitHub API 原文）截断展示。 */
  const truncateForDetail = (text: string, max = 60) =>
    text.length > max ? `${text.slice(0, max)}…` : text;
  {
    const nextDownloads = manifest?.downloads ?? {};
    const nextDeviceIds = Object.keys(nextDownloads);
    const baseEntry = preview.baseEntry;
    let checkStatus: RuleCheckItem["status"] = "pass";
    let checkDetail = "未检测到 downloads 字典，跳过 versionCode 比对";
    if (nextDeviceIds.length > 0) {
      let baseDownloads: Record<
        string,
        { file_name?: string; version?: string; versionCode?: number }
      > = {};
      let baseError = "";
      if (baseEntry) {
        try {
          const fetched = await fetchManifestForCatalogEntry({
            entry: baseEntry,
            token,
            ref: baseEntry.repo_commit_hash,
          });
          baseDownloads = fetched.manifest?.downloads ?? {};
        } catch (err) {
          baseError = err instanceof Error ? err.message : String(err);
        }
      }
      if (baseEntry && baseError && Object.keys(baseDownloads).length === 0) {
        checkStatus = "manual";
        checkDetail = `无法读取旧版本 manifest，跳过 versionCode 比对${
          baseError ? `：${truncateForDetail(baseError)}` : ""
        }`;
      } else {
        // 结论带上设备前缀：包体明细按文件聚合，一行可能对应多个设备。
        const addIssue = (deviceId: string, text: string) => {
          const note = `${deviceId}：${text}`;
          const list = versionCodeIssuesByDevice.get(deviceId);
          if (list) list.push(note);
          else versionCodeIssuesByDevice.set(deviceId, [note]);
        };
        for (const deviceId of nextDeviceIds) {
          const next = nextDownloads[deviceId] ?? {};
          const hasPackage = Boolean((next.file_name ?? "").trim());
          if (!hasPackage) continue;
          const nextCode = next.versionCode;
          // 缺失由上面的「manifest 所有包体均填写 versionCode」强制项负责，这里只判递增。
          if (nextCode === undefined || nextCode === null) continue;
          const base = baseDownloads[deviceId];
          if (
            base &&
            ((base.file_name ?? "") !== (next.file_name ?? "") ||
              (base.version ?? "") !== (next.version ?? "")) &&
            nextCode === base.versionCode
          ) {
            addIssue(
              deviceId,
              `versionCode 未递增：包体已更新但仍是 ${base.versionCode ?? "无"}`,
            );
          }
        }
        const issueCount = Array.from(versionCodeIssuesByDevice.values()).reduce(
          (n, list) => n + list.length,
          0,
        );
        if (issueCount > 0) {
          checkStatus = "warn";
          checkDetail = `${issueCount} 个包体的 versionCode 未递增：${
            versionCodeIssuesByDevice.values().next().value?.[0] ?? ""
          }${issueCount > 1 ? "（完整清单见右侧明细）" : ""}`;
        } else {
          checkStatus = "pass";
          checkDetail = "更新包体的 versionCode 均已递增或未涉及包体变更";
        }
      }
    }
    checks.push({
      title: "更新包体 versionCode 已递增",
      status: checkStatus,
      detail: checkDetail,
      anchor: "packages",
    });
  }

  // --- check: 小米表盘 version 与 versionCode 一致（强制，versionCode 必须由 major.minor.patch 派生） ---
  // version 不是 a.b.c（例如 "1"、"2"、"3"、"1.0"）时无从派生 versionCode，
  // 同样视为不通过：展示版本与升级判定依据必须能一一对应。
  if (entry.restype === "watchface") {
    const isKnownNonXiaomi = (deviceId: string) => {
      const vendor = vendorByCanonicalId.get(resolver(deviceId) ?? deviceId);
      return Boolean(vendor) && vendor !== "xiaomi";
    };
    const mismatches = findWatchfaceVersionMismatches(
      manifest?.downloads as
        | Record<string, { version?: string; versionCode?: number }>
        | undefined,
      manifest?.ext?.trialDownloads as
        | Record<string, { version?: string; versionCode?: number }>
        | undefined,
      isKnownNonXiaomi,
    );
    checks.push({
      title: "表盘 version 与 versionCode 一致",
      status: mismatches.length === 0 ? "pass" : "fail",
      detail:
        mismatches.length === 0
          ? "表盘 version 均为 major.minor.patch，versionCode 与其派生值一致"
          : mismatches.join("；"),
      anchor: "packages",
    });
  }

  // --- check: manifest 支持设备与 CSV devices 一致 ---
  const csvDevicesRaw = entry.devices
    .split(";")
    .map((d) => d.trim())
    .filter(Boolean);
  const csvResolved = resolveCanonicalSet(csvDevicesRaw, resolver);
  const manifestCanonicals = new Set<string>([
    ...fullResolved.canonicals,
    ...trialResolved.canonicals,
  ]);
  const missingInManifest = Array.from(csvResolved.canonicals).filter(
    (c) => !manifestCanonicals.has(c),
  );
  const extraInManifest = Array.from(manifestCanonicals).filter(
    (c) => !csvResolved.canonicals.has(c),
  );
  const onlyTrial = Array.from(csvResolved.canonicals).filter(
    (c) => !fullResolved.canonicals.has(c) && trialResolved.canonicals.has(c),
  );
  checks.push({
    title: "manifest 支持设备与 CSV devices 一致",
    status: (() => {
      if (csvDevicesRaw.length === 0) return "warn";
      if (missingInManifest.length > 0) return "fail";
      if (extraInManifest.length > 0 || onlyTrial.length > 0) return "warn";
      return "pass";
    })(),
    detail: (() => {
      if (csvDevicesRaw.length === 0) return "CSV 未声明支持设备";
      const parts: string[] = [];
      if (missingInManifest.length > 0)
        parts.push(`CSV 有但 manifest 无：${missingInManifest.join(", ")}`);
      if (onlyTrial.length > 0) parts.push(`仅有试用包无正式包：${onlyTrial.join(", ")}`);
      if (extraInManifest.length > 0)
        parts.push(`manifest 有但 CSV 无：${extraInManifest.join(", ")}`);
      return parts.length === 0 ? "CSV 与 manifest 支持设备一致" : parts.join("；");
    })(),
  });

  const imageSizes: ImageSizeInfo[] = [];

  // label 同时是「明细」跳转的高亮锚点：ResourceImagesSection 用
  // /^preview\s+(\d+)$/ 解析预览图序号，缺序号会落进 else 分支被当成 cover。
  // 因此预览图从第 1 张起就带序号，与发布页「预览图 N」的叫法一致。
  const collectImage = (
    label: "icon" | "cover" | `preview ${number}`,
    path: string,
    url: string,
  ) => {
    if (!path && !url) return;
    const size = lookupSize(sizeMap, path || url);
    imageSizes.push({
      label,
      path,
      url,
      sizeBytes: size,
      bannedFormat: isBannedImageName(path),
    });
  };

  collectImage("icon", manifestItem?.icon || entry.icon, preview.iconUrl);
  collectImage("cover", manifestItem?.cover || entry.cover, preview.coverUrl);
  preview.previewUrls.forEach((url, i) => {
    const path = manifestItem?.preview?.[i] ?? "";
    collectImage(`preview ${i + 1}`, path, url);
  });

  // --- check: 图片宽高比 + 内容识别（格式 / SVG / 动图） ---
  // 一次下载同时取宽高与字节头元数据，避免过去宽高比和内容识别各下一遍。
  //
  // 预览图读取上限用单张动图硬上限（1MB）：超过上限的动图本来就会被体积检查拦下，
  // 不需要为了帧率再拉完整文件。icon/cover 只需要头部，用 SVG_SNIFF_BYTES。
  const sniffTargets = imageSizes.filter((img) => Boolean(img.url));
  const inspectedImages = await mapWithConcurrency(
    sniffTargets,
    IMAGE_CHECK_CONCURRENCY,
    (img) => {
      const maxBytes = img.label.startsWith("preview")
        ? PREVIEW_ANIMATED_MAX_BYTES
        : Math.max(SVG_SNIFF_BYTES, 64 * 1024);
      return inspectImageUrl(img.url, maxBytes, shouldForceImage(img.url));
    },
  );
  inspectedImages.forEach((info, index) => {
    if (!info) return;
    const img = sniffTargets[index];
    const { bytes, meta, dimensions } = info;
    img.format = meta.format;
    img.animated = meta.animated;
    img.frames = meta.frames;
    img.durationMs = meta.durationMs;
    img.peakFps = meta.peakFps;
    img.partial = meta.partial;

    // 加载 icon / cover 真实像素尺寸以校验宽高比（icon 1:1，cover 两位小数 1.50）。
    if ((img.label === "icon" || img.label === "cover") && dimensions) {
      img.width = dimensions.width;
      img.height = dimensions.height;
      img.ratio = dimensions.width / dimensions.height;
      if (img.label === "icon") {
        img.ratioValid = Math.abs(img.ratio - 1) <= 0.01;
      } else {
        // 与发布页共用同一判定（宽/高四舍五入到两位小数需为 1.50）：此处原为
        // 0.01 容差，会把发布页已经拒绝的图片判成合格。
        img.ratioValid = hasCoverRatio(img.width, img.height);
      }
    }

    if (meta.format === "svg" || isSvgContent(bytes)) {
      img.bannedFormat = true;
    }

    const actualExtension = extensionForFormat(meta.format);
    const declaredExtension = normalizeImageExtension(
      imageExtension(img.path || img.url),
    );
    if (
      actualExtension &&
      declaredExtension &&
      actualExtension !== declaredExtension
    ) {
      img.formatMismatch = true;
    }
  });

  // 编辑既有资源时，旧 manifest 中原本就存在的 GIF 不要求顺带迁移。只有当前
  // 出现 GIF 时才多读一次基准 manifest，避免每次自动检查都白跑一条网络请求。
  const preservedGifPaths = new Set<string>();
  const hasCurrentGif = imageSizes.some(
    (img) => img.format === "gif" || isGifImageName(img.path),
  );
  if (hasCurrentGif && preview.baseEntry?.repo_commit_hash) {
    try {
      const { manifest: baseManifest } = await fetchManifestForCatalogEntry({
        entry: preview.baseEntry,
        token,
        ref: preview.baseEntry.repo_commit_hash,
      });
      const addBasePath = (path?: string) => {
        const value = (path || "").trim();
        if (value) preservedGifPaths.add(value);
      };
      addBasePath(baseManifest.item?.icon);
      addBasePath(baseManifest.item?.cover);
      baseManifest.item?.preview?.forEach(addBasePath);
    } catch {
      // 基准 manifest 不可读时宁可把当前 GIF 当新增处理，也不能静默放行。
    }
  }

  for (const img of imageSizes) {
    const path = (img.path || "").trim();
    const preservedGif =
      Boolean(path) &&
      preservedGifPaths.has(path) &&
      (img.format === "gif" || isGifImageName(path));
    if (img.format === "gif" || isGifImageName(path)) {
      if (!preservedGif) img.formatIssue = "gif";
    } else if (img.animated && img.format !== "webp") {
      img.formatIssue = "animated-not-webp";
    }
  }

  // --- check: 图片宽高比 ---
  const ratioTargets = imageSizes.filter((i) => i.label === "icon" || i.label === "cover");
  const ratioInvalid = ratioTargets.filter((i) => i.ratioValid === false);
  const ratioMissing = ratioTargets.filter((i) => i.width == null);
  checks.push({
    title: "图片宽高比（icon 应为 1:1，cover 应为 1.50）",
    status:
      ratioInvalid.length > 0
        ? "fail"
        : ratioMissing.length > 0
          ? "warn"
          : "pass",
    detail: (() => {
      if (ratioInvalid.length > 0)
        return `${ratioInvalid.length} 张宽高比不符（${ratioInvalid
          .map((i) => `${i.label} ${i.ratio?.toFixed(2) ?? "-"}`)
          .join("、")}）`;
      if (ratioMissing.length > 0)
        return `${ratioMissing.map((i) => i.label).join("、")} 未取到尺寸，需人工确认`;
      return "icon 与 cover 宽高比均符合要求";
    })(),
    anchor: ratioInvalid[0]?.label ? "images" : undefined,
    anchorLabel: ratioInvalid[0]?.label,
  });

  // 宿主横跨 WebKit / Chromium / 各家 WebView，SVG 渲染差异很大，资源图片禁用
  // SVG；同时上面也按 magic 识别真实格式，抓“PNG 装 .webp”这种压缩链路事故。
  const allSvgImages = imageSizes.filter((img) => img.bannedFormat);
  checks.push({
    title: "图片未使用 SVG 矢量图",
    status: allSvgImages.length > 0 ? "fail" : "pass",
    detail:
      allSvgImages.length > 0
        ? `${allSvgImages.length} 张为 SVG：${allSvgImages
            .map((img) => `${img.label}（${img.path || img.url}）`)
            .join("、")}。${BANNED_IMAGE_NOTICE}请要求创作者换成 PNG / JPEG 后重新提交。`
        : sniffTargets.length > 0
          ? `icon、cover 与预览图共 ${sniffTargets.length} 张，均已按后缀与文件内容确认非 SVG`
          : "icon、cover 与预览图均为位图格式",
    anchor: allSvgImages[0]?.label ? "images" : undefined,
    anchorLabel: allSvgImages[0]?.label,
  });

  // --- check: GIF 与新动图格式 ---
  // GIF 一律停止新增；动图统一 WebP。编辑时原本就在基准 manifest 中的 GIF
  // 不自动删除，也不要求本次无关修改顺带迁移。
  const invalidFormatImages = imageSizes.filter((img) => img.formatIssue);
  const newGifImages = invalidFormatImages.filter((img) => img.formatIssue === "gif");
  const nonWebpAnimated = invalidFormatImages.filter(
    (img) => img.formatIssue === "animated-not-webp",
  );
  const preservedGifCount = imageSizes.filter(
    (img) =>
      (img.format === "gif" || isGifImageName(img.path)) &&
      Boolean((img.path || "").trim()) &&
      preservedGifPaths.has((img.path || "").trim()),
  ).length;
  checks.push({
    title: "图片格式符合要求（禁止新增 GIF，动图必须为 WebP）",
    status: invalidFormatImages.length > 0 ? "fail" : "pass",
    detail: (() => {
      if (invalidFormatImages.length === 0) {
        return preservedGifCount > 0
          ? `未新增 GIF，动图均为 WebP；保留 ${preservedGifCount} 张既有 GIF`
          : "未使用 GIF，动图均为 WebP";
      }
      const parts: string[] = [];
      if (newGifImages.length > 0) {
        parts.push(
          `新增或非既有 GIF：${newGifImages
            .map((img) => `${img.label}（${img.path || img.url}）`)
            .join("、")}，请转换为 WebP`,
        );
      }
      if (nonWebpAnimated.length > 0) {
        parts.push(
          `动图不是 WebP：${nonWebpAnimated
            .map((img) => `${img.label}（${img.format?.toUpperCase() ?? "未知格式"}）`)
            .join("、")}`,
        );
      }
      return parts.join("；");
    })(),
    anchor: invalidFormatImages[0]?.label ? "images" : undefined,
    anchorLabel: invalidFormatImages[0]?.label,
  });

  // --- check: 扩展名与实际内容一致 ---
  // 典型事故：WebKit 的 canvas 不能编码 WebP，动图/静态 WebP 被压成 PNG 却仍叫
  // .webp。客户端 <img> 能显示，所以肉眼只看到“不动”或“图正常”，必须靠 magic 拦。
  const mismatchedImages = imageSizes.filter((img) => img.formatMismatch);
  checks.push({
    title: "图片扩展名与实际内容一致",
    status: mismatchedImages.length > 0 ? "fail" : "pass",
    detail:
      mismatchedImages.length > 0
        ? `${mismatchedImages.length} 张后缀与内容不一致：${mismatchedImages
            .map((img) => {
              const declared = imageExtension(img.path || img.url) || "无后缀";
              const actual = extensionForFormat(img.format ?? "unknown") || "未知";
              return `${img.label}（.${declared} → ${actual.toUpperCase()}）`;
            })
            .join("、")}。可能是发布时被压缩链路转码，请要求创作者重传原始文件。`
        : "所有图片的扩展名均与文件头一致",
    anchor: mismatchedImages[0]?.label ? "images" : undefined,
    anchorLabel: mismatchedImages[0]?.label,
  });

  // --- check: 图片体积（单一硬门槛，不展示建议值 / 偏大提示带） ---
  for (const img of imageSizes) {
    img.overLimit = img.sizeBytes != null
      ? imageSizeOverLimit(img.label, img.sizeBytes, img.animated)
      : undefined;
  }
  const missingImageSize = imageSizes.some((i) => i.sizeBytes == null);
  const overFailed = imageSizes.filter((i) => i.overLimit === "fail");
  checks.push({
    title: `图片体积符合要求（icon ≤ ${formatImageLimit(ICON_MAX_BYTES)} / cover ≤ ${formatImageLimit(COVER_MAX_BYTES)} / 静态图片 ≤ ${formatImageLimit(PREVIEW_STATIC_MAX_BYTES)} / 动图每张 ≤ ${formatImageLimit(PREVIEW_ANIMATED_MAX_BYTES)}）`,
    status: overFailed.length > 0 ? "fail" : missingImageSize ? "warn" : "pass",
    detail: (() => {
      const parts: string[] = [];
      for (const img of overFailed) {
        const limit = img.label === "icon"
          ? ICON_MAX_BYTES
          : img.label === "cover"
            ? COVER_MAX_BYTES
            : img.animated
              ? PREVIEW_ANIMATED_MAX_BYTES
              : PREVIEW_STATIC_MAX_BYTES;
        parts.push(
          `${img.label} 当前 ${formatBytes(img.sizeBytes)}，超过 ${formatImageLimit(limit)}`,
        );
      }
      if (missingImageSize) parts.push("部分图片未取到体积");
      return parts.length > 0 ? parts.join("；") : "所有图片均未超过对应体积上限";
    })(),
    anchor: overFailed[0]?.label ? "images" : undefined,
    anchorLabel: overFailed[0]?.label,
  });

  // --- check: icon / cover 不使用动图 ---
  // 客户端只把预览图当动图播；icon/cover 在列表和详情页按静态渲染，
  // 动图只会显示首帧。发布端画布也会拒绝上传，这里兜底旧数据与人工提交。
  const animatedNonPreview = imageSizes.filter(
    (img) => img.animated && !img.label.startsWith("preview"),
  );
  checks.push({
    title: "icon 与 cover 不使用动图",
    status: animatedNonPreview.length > 0 ? "fail" : "pass",
    detail:
      animatedNonPreview.length > 0
        ? `${animatedNonPreview
            .map((img) => img.label)
            .join("、")} 是动图。图标与封面只支持静态图片，请要求创作者改用静态图，或把动画放进预览图。`
        : "icon 与 cover 均为静态图片",
    anchor: animatedNonPreview[0]?.label ? "images" : undefined,
    anchorLabel: animatedNonPreview[0]?.label,
  });

  // --- check: 动图预览（峰值帧率 / 帧数 / 时长） ---
  const animatedImages = imageSizes.filter(
    (img) => img.animated && img.label.startsWith("preview"),
  );
  const animatedProblems: Array<{ img: ImageSizeInfo; level: "warn" | "fail"; message: string }> = [];
  for (const img of animatedImages) {
    const issues = getAnimatedPreviewIssues(
      {
        format: img.format ?? "unknown",
        animated: true,
        frames: img.frames,
        durationMs: img.durationMs,
        peakFps: img.peakFps,
        partial: img.partial,
      },
      0, // 体积由上面的“图片体积合理”统一判定，避免重复报错
    );
    for (const issue of issues) {
      if (issue.kind === "size" || issue.kind === "format") continue;
      animatedProblems.push({ img, level: issue.level, message: issue.message });
      if (issue.level === "fail" || img.timingLimit !== "fail") {
        img.timingLimit = issue.level;
      }
    }
  }
  const animatedFail = animatedProblems.filter((item) => item.level === "fail");
  const animatedWarn = animatedProblems.filter((item) => item.level === "warn");
  checks.push({
    title: "动图预览（峰值帧率 ≤ 144fps / 帧数 / 时长）",
    status:
      animatedFail.length > 0
        ? "fail"
        : animatedWarn.length > 0
          ? "warn"
          : "pass",
    detail: (() => {
      if (animatedImages.length === 0) return "未检测到动图预览";
      const summaries = animatedImages.map((img) => {
        const format = img.animated && img.format === "png"
          ? "APNG"
          : (img.format ?? "unknown").toUpperCase();
        if (img.partial) {
          return `${img.label}（${format} · 文件较大，帧率/帧数未完整解析 · ${formatBytes(img.sizeBytes)}）`;
        }
        const peakFps = img.peakFps != null ? `峰值 ${img.peakFps.toFixed(1)}fps` : "帧率未知";
        const frames = img.frames != null ? `${img.frames} 帧` : "帧数未知";
        const duration = img.durationMs != null ? `${(img.durationMs / 1000).toFixed(1)}s` : "时长未知";
        return `${img.label}（${format} · ${peakFps} · ${frames} · ${duration} · ${formatBytes(img.sizeBytes)}）`;
      });
      const problems = animatedProblems.map(
        (item) => `${item.img.label}：${item.message}`,
      );
      return [summaries.join("；"), ...problems].join("；");
    })(),
    anchor: (animatedFail[0] ?? animatedWarn[0])?.img.label
      ? "images"
      : undefined,
    anchorLabel: (animatedFail[0] ?? animatedWarn[0])?.img.label,
  });

  // --- check: 外部链接 links 完整、URL 合法且 icon 合法 ---
  const linkResult = validateLinks(manifest?.links);
  checks.push({
    title: "外部链接 links 完整且 URL / icon 合法",
    status: linkResult.status,
    detail: linkResult.detail,
  });

  // --- check: 作者绑定 AstroBox 声明有效 ---
  // 只校验「声明已绑定 AstroBox」的作者能否匹配到真实账户，与 Creator Pro 权益分开。
  let paidRatioResults: PaidRatioResult[] = [];
  const resolvedAuthorStatuses = await boundStatuses;
  const displayAuthor = (name: string) => authorLabel(name, resolvedAuthorStatuses?.[name]);

  // --- check: 至少一个作者关联 AstroBox 账号 ---
  // 这里只做结构检查，署名能否匹配账号由下一条验证。
  // 保证 manifest 里至少有一条 author 声明了关联——一个都没有的话资源归属不到任何人，Creator Pro 权益、
  // 2 免费 : 1 付费比例、加密与付费门槛、审核通知收件人全部无从谈起。
  if (declaredBoundNames.length > 0) {
    checks.push({
      title: "至少一个作者关联 AstroBox 账号",
      status: "pass",
      detail: `已关联 AstroBox 账号的作者：${declaredBoundNames.map(displayAuthor).join("、")}`,
    });
  } else {
    checks.push({
      title: "至少一个作者关联 AstroBox 账号",
      status: "fail",
      detail:
        declaredUnboundNames.length > 0
          ? `manifest 中没有任何作者关联 AstroBox 账号（${declaredUnboundNames.join("、")}），资源将归属不到任何账号。请让作者保持第一个作者的「关联账号」开启，并填回其 AstroBox 用户名。`
          : "manifest 中没有作者信息，资源将归属不到任何账号。请让作者补齐作者字段，并至少让一个作者关联 AstroBox 账号。",
    });
  }

  if (declaredBoundNames.length === 0) {
    checks.push({
      title: "作者绑定 AstroBox 声明有效",
      status: "pass",
      detail:
        declaredUnboundNames.length > 0
          ? `无作者声明绑定 AstroBox；未声明绑定：${declaredUnboundNames.join("、")}`
          : "无作者声明绑定 AstroBox",
    });
  } else if (!astroboxToken) {
    checks.push({
      title: "作者绑定 AstroBox 声明有效",
      status: "warn",
      detail: `未登录 AstroBox，无法验证绑定声明：${declaredBoundNames.join("、")}`,
    });
  } else {
    const authorStatuses = resolvedAuthorStatuses!;
    const notFound = declaredBoundNames.filter(
      (n) => authorStatuses[n]?.state === "not-found",
    );
    const errored = declaredBoundNames.filter(
      (n) => authorStatuses[n]?.state === "error",
    );
    // 逐个作者的匹配状态在「资源信息」Tab 的作者列表里已有徽章展示，
    // 这里只给汇总结论，不重复罗列每个作者。
    const parts: string[] = [];
    if (notFound.length > 0) parts.push(`${notFound.length} 个作者的用户名未匹配到 AstroBox 账户`);
    if (errored.length > 0) parts.push(`${errored.length} 个作者查询失败`);
    if (declaredUnboundNames.length > 0)
      parts.push(`${declaredUnboundNames.length} 个作者未声明绑定`);
    checks.push({
      title: "作者绑定 AstroBox 声明有效",
      status: notFound.length > 0 ? "fail" : errored.length > 0 ? "warn" : "pass",
      detail: parts.length > 0 ? parts.join("；") : "声明绑定的作者均已匹配到 AstroBox 账户",
    });
  }

  // --- check: 作者 Creator Pro 权益 ---
  // 与绑定声明分离：账户未匹配属于绑定问题，此处只报告已匹配账户的真实权益状态。
  // 免费资源不受 Creator Pro 权益约束（Pro 只是免受 2 免费 : 1 比例限制），
  // 因此本次提交为免费资源时直接判定通过，不再拿作者权益说事。
  const newPaidType = entry.paid_type;
  const newResourceId = manifestItem?.id || entry.id;
  const originalResourceId = preview.originalId;
  const ratioAuthorName = pickRatioAuthorName(authorsList);
  const ratioSubjectIsPaid = isPaidEntry(newPaidType);
  // paid_type 缺省（历史行未写）时无法确定是免费还是付费，仍按原逻辑校验权益。
  const isFreeSubmission = newPaidType != null && !ratioSubjectIsPaid;

  if (isFreeSubmission) {
    checks.push({
      title: "作者 Creator Pro 权益",
      status: "pass",
      detail: "本次提交为免费资源，不受 Creator Pro 权益与付费/免费比例限制，无需校验权益",
    });
  } else if (declaredBoundNames.length === 0) {
    checks.push({
      title: "作者 Creator Pro 权益",
      status: "pass",
      detail: "无声明绑定的作者，无需校验 Creator Pro 权益",
    });
  } else if (!astroboxToken || !resolvedAuthorStatuses) {
    checks.push({
      title: "作者 Creator Pro 权益",
      status: "warn",
      detail: "未登录 AstroBox，无法查询作者 Creator Pro 权益",
    });
  } else {
    // 与比例检查使用同一位归属作者，联名作者不改变该资源的豁免资格。
    const owner = resolvedAuthorStatuses[ratioAuthorName];
    const user = owner?.state === "found" ? owner.user : null;
    const pro = user && hasCreatorPro(user.vip);
    checks.push({
      title: "作者 Creator Pro 权益",
      status: pro ? "pass" : "warn",
      detail: !user
        ? "无法确认归属作者的会员档位，请核对账号并重新检查"
        : pro
          ? `${displayAuthor(ratioAuthorName)} 持有有效 Creator Pro 权益，不受付费/免费比例限制`
          : `${displayAuthor(ratioAuthorName)} 当前会员档位为「${vipTierLabel(user.vip)}」，需校验付费/免费比例`,
    });
  }

  // --- check: 非 Creator Pro 作者付费/免费资源比例（2 免费 : 1 付费） ---
  // 资源只归属「第一位声明绑定 AstroBox 的作者」，只判他一个人的名下资源。
  if (ratioAuthorName && astroboxToken && resolvedAuthorStatuses) {
    const status = resolvedAuthorStatuses[ratioAuthorName];
    if (status) {
      const result = await checkPaidFreeRatioForAuthor({
        authorName: ratioAuthorName,
        authorStatus: status,
        astroboxToken,
        githubToken: token,
        newEntryPaidType: newPaidType,
        newEntryId: newResourceId,
        originalEntryId: originalResourceId,
      });
      paidRatioResults.push({ ...result, authorName: displayAuthor(result.authorName) });
    }
  }

  if (paidRatioResults.length > 0) {
    const nonCompliant = paidRatioResults.filter(
      (r) => r.status === "checked" && !r.ratio.compliant,
    );
    const errored = paidRatioResults.filter((r) => r.status === "unresolved");
    const pro = paidRatioResults.filter((r) => r.status === "pro");

    checks.push({
      title: "非 Creator Pro 作者付费/免费资源比例（2 免费 : 1 付费）",
      status:
        nonCompliant.length > 0
          ? "fail"
          : errored.length > 0
            ? "warn"
            : "pass",
      // 逐个作者的比例明细由面板底部的「作者已发布资源及付费/免费比例」
      // 容器结构化展示，这里只给结论。
      detail: (() => {
        if (nonCompliant.length > 0)
          return `${displayAuthor(ratioAuthorName)} 不满足 2 免费 : 1 付费比例`;
        if (errored.length > 0) return `${displayAuthor(ratioAuthorName)} 的比例无法判断（${errored[0].reason}）`;
        if (pro.length > 0) return `${displayAuthor(ratioAuthorName)} 持有有效 Creator Pro 权益，不受付费/免费比例限制`;
        return ratioSubjectIsPaid
          ? `${displayAuthor(ratioAuthorName)} 满足 2 免费 : 1 付费比例`
          : "本次提交为免费资源，不改变付费/免费比例";
      })(),
      anchor: paidRatioResults.some((r) => r.status === "checked" || r.status === "pro")
        ? "paidRatio"
        : undefined,
    });
  }

  // --- 包体内容校验（类型匹配 + 内嵌 ID） ---
  const uniquePackages = dedupePackages(preview);
  const kernPackages = kernTargets(preview, uniquePackages, enabledPaidSkuCount > 0);
  const inspections = new Map<UniquePackage, KernInspection>();
  const packageChecks: PackageCheckResult[] = [];

  if (restype === "other") {
    checks.push({
      title: "包体类型与资源类别匹配",
      status: "pass",
      detail: "其它类型资源由插件接管安装，无需常规包体",
    });
    pushDisplayNameCheck(checks, restype, manifestName || csvName, []);
  } else if (uniquePackages.length === 0) {
    checks.push({
      title: "包体类型与资源类别匹配",
      status: restype === "series" ? "pass" : "warn",
      detail:
        restype === "series"
          ? "系列资源无需上传包体，各型号包体在子资源中独立审核"
          : "未检测到包体（manifest 无 downloads）",
    });
    // 「包体内嵌 ID 与资源 ID 一致」在此分支不输出：没有包体时该结论无意义，
    // 具体明细统一交给下方「包体内容校验」区块。
    pushDisplayNameCheck(checks, restype, manifestName || csvName, []);
  } else {
    const resourceId = manifestId || csvId;

    const checkOnePackage = async (pkg: UniquePackage): Promise<PackageCheckResult> => {
      const result: PackageCheckResult = {
        fileName: pkg.fileName,
        devices: pkg.devices,
        kind: pkg.kind,
        url: pkg.url,
        sizeBytes: lookupSize(sizeMap, pkg.fileName),
        version: pkg.versions.length > 0 ? pkg.versions.join("、") : undefined,
        versionCode: pkg.versionCodes.length > 0 ? pkg.versionCodes.join("、") : undefined,
        versionCodeNotes: pkg.devices.flatMap((d) => versionCodeIssuesByDevice.get(d) ?? []),
        detectedType: "unknown",
        effectiveCategory: "other",
        typeMatch: "inconclusive",
        idMatch: "skipped",
      };

      let fetchedBytes: Uint8Array | undefined;
      try {
        const expectedSize = result.sizeBytes;
        let bytes: Uint8Array;
        if (expectedSize != null && expectedSize > PACKAGE_FULL_FETCH_LIMIT) {
          // 超大包：仅取头部做魔数识别，跳过 ID 校验
          bytes = await fetchResourceBytes(pkg.url, token, PACKAGE_HEAD_SCAN);
          result.skipped = true;
        } else {
          bytes = await fetchResourceBytes(pkg.url, token);
        }
        fetchedBytes = bytes;

        result.detectedType = await detectPackageType(bytes, pkg.fileName, result.sizeBytes);

        // 加密包识别：密文不含包体魔数，会被 detectPackageType 误判为 binary。
        // 优先用完整内容哈希精确匹配服务端登记的加密文件密钥；超大包仅取头部
        // 无法算全量哈希时，再按“该设备已登记加密密钥且头部非已知包体”兜底。
        let encrypted = false;
        let encryptedByHash = false;
        // 没有管理员角色时查不到加密配置（encryptedDeviceSet 为 null），认不出的包体也去
        // 服务端按哈希问一次密钥：没登记就是普通包体。
        const askServerForKey =
          !preview.reviewScope && Boolean(astroboxToken && cryptoResourceId) &&
          encryptedDeviceSet === null &&
          result.detectedType === "binary";
        let hash: string | undefined;
        if ((encryptedHashSet.size > 0 || askServerForKey) && !result.skipped) {
          hash = await computePackageHash(new Blob([bytes as BlobPart]));
          encrypted = encryptedHashSet.has(hash);
          encryptedByHash = encrypted;
        }
        if (
          !encrypted &&
          result.detectedType === "binary" &&
          encryptedDeviceSet &&
          pkg.devices.some((device) => encryptedDeviceSet!.has(device))
        ) {
          encrypted = true;
        }
        // 付费 RPK 必须拿到可读包体。即使没有密钥列表，也不能把未知密文当作非 Kern。
        const checkKern = kernPackages?.has(pkg);
        if (checkKern && !bytesStartWith(bytes, ZIP_MAGIC)) encrypted = true;
        if (encrypted && preview.reviewScope && !preview.reviewScope.canReadPackage) {
          result.decryptError = "普通审核及以上可获取解密包体";
        } else if ((encrypted || askServerForKey) && !result.skipped && cryptoResourceId) {
          hash ??= await computePackageHash(new Blob([bytes as BlobPart]));
          const outcome = checkKern
            ? await requestReviewRpk(preview, pkg, cryptoResourceId, hash)
            : preview.reviewScope
              ? await readScopedPackage(preview.reviewScope, cryptoResourceId, pkg.fileName, pkg.kind, hash)
              : await decryptReviewPackage(bytes, cryptoResourceId, hash);
          if (outcome.status === "decrypted") {
            bytes = outcome.bytes;
            fetchedBytes = bytes;
            encrypted = false;
            result.decrypted = true;
            result.encryptedByHash = encryptedByHash;
            result.detectedType = await detectPackageType(bytes, pkg.fileName, bytes.length);
          } else if (encrypted) {
            // 只是顺带问一下的认不出的包体，问不到也不能说它是加密的
            result.decryptError =
              outcome.status === "failed"
                ? outcome.reason
                : "服务端没有这份密文的密钥（可能换了包体却没重新登记）";
          }
        }
        if (encrypted) {
          result.encrypted = true;
          result.encryptedByHash = encryptedByHash;
          result.skipped = true;
          result.detectedType = "encrypted";
          result.effectiveCategory = "other";
          result.typeMatch = "inconclusive";
          result.idMatch = "skipped";
          attachDisplayName(result, restype, manifestName || csvName);
          return result;
        }

        if (checkKern && !result.skipped) {
          inspections.set(pkg, await inspectKernRpk(bytes));
        }
        result.effectiveCategory = effectiveCategory(result.detectedType, pkg.fileName);

        // 类型匹配
        if (result.effectiveCategory === "other") {
          result.typeMatch = "inconclusive";
        } else if (
          (restype === "watchface" && result.effectiveCategory === "watchface") ||
          (restype === "quick_app" && result.effectiveCategory === "quick_app") ||
          (restype === "canopus" && result.effectiveCategory === "canopus")
        ) {
          result.typeMatch = "match";
        } else {
          result.typeMatch = "mismatch";
        }

        // 小米表盘包内版本号（offset 4..6）必须与 manifest 的 versionCode 一致。
        // 只改 manifest 而不写包体，会让 AstroBox 把已装包判成旧版、持续误报「可更新」。
        // .mwz 工程包由 readPackageVersion 解出内层 .bin 后再按同一规则核对。
        if (
          restype === "watchface" &&
          !result.skipped &&
          result.detectedType === "watchface"
        ) {
          try {
            const info = await readPackageVersion(new Blob([bytes as BlobPart]));
            const verdict = compareWatchfaceVersion(info, pkg.versionCodes);
            result.versionMatch = verdict.status;
            result.versionNote = verdict.note;
            if (
              (info.source === "xiaomi-bin" || info.source === "xiaomi-mwz") &&
              info.versionCode !== undefined
            ) {
              result.binVersion = info.version;
              result.binVersionCode = info.versionCode;
            }
          } catch (error) {
            result.versionMatch = "skipped";
            result.versionNote = `读取表盘包内版本失败：${error instanceof Error ? error.message : String(error)}`;
          }
        }

        // 内嵌 ID 校验
        if (result.skipped) {
          result.idMatch = "skipped";
        } else if (!resourceId) {
          result.idMatch = "skipped";
        } else if (restype === "watchface") {
          // 安装时会强制修改表盘 ID 文件为 CSV/manifest 的 ID，无需校验包体内嵌 ID
          result.idMatch = "skipped";
          result.detectedId = extractWatchfaceIdHint(bytes);
        } else if (restype === "quick_app") {
          if (result.effectiveCategory === "quick_app" || bytesStartWith(bytes, ZIP_MAGIC)) {
            const { package: pkg2, idFound } = await extractQuickAppPackage(bytes, resourceId);
            result.detectedId = pkg2;
            result.idMatch = idFound ? "match" : "mismatch";
          } else {
            // 非 zip 的快应用包：兜底扫描
            result.idMatch = bytesContainId(bytes, resourceId) ? "match" : "mismatch";
          }
        } else {
          result.idMatch = "skipped";
        }

        // 资源包（CRPack）走专用解析：按内容识别，不看后缀。
        // 审核侧只读不改写包体，包内 themeId 与 CSV id 不一致直接判不通过。
        if (restype === "res_pack") {
          if (result.skipped) {
            result.typeMatch = "inconclusive";
            result.idMatch = "skipped";
          } else {
            const inspection = inspectResPack(bytes, resourceId || undefined);
            result.detectedType = inspection.ok ? "zip" : "unknown";
            result.effectiveCategory = "other";
            result.typeMatch = inspection.ok ? "match" : "mismatch";
            const themeId = inspection.contents?.themeId;
            result.detectedId = themeId;
            result.idMatch = !resourceId
              ? "skipped"
              : inspection.errors.some((e) => e.includes("与资源 ID"))
                ? "mismatch"
                : "match";
            if (inspection.errors.length > 0) result.resPackErrors = inspection.errors;

            const summary: string[] = [];
            if (inspection.contents) {
              summary.push(`清单 ${inspection.contents.manifestName}`);
              summary.push(
                `规则 ${inspection.ruleCount} 条（mappings ${inspection.contents.mappings.length} + quickappIcons ${inspection.contents.quickappIcons.length}）`,
              );
              // 实算字节只展示；仅当真超 32768 / 256 条才在上面的 errors 里判不通过。
              summary.push(`派生 mappings.tsv 约 ${inspection.tsvBytes} 字节`);
              summary.push(
                `包内版本 ${inspection.contents.version ?? "-"}（versionCode ${inspection.contents.versionCode ?? "-"}）`,
              );
              for (const mapping of inspection.contents.mappings) {
                summary.push(`映射 ${mapping.source} → ${mapping.destination}`);
              }
              for (const icon of inspection.contents.quickappIcons) {
                summary.push(`图标 @quickapp-icon/${icon.package} → ${icon.destination}`);
              }
            }
            if (summary.length > 0) result.resPackSummary = summary;
          }
        }

        // 原生 Canopus 模块：条目里的 canopus 元数据必须与包内清单一致。
        if (restype === "canopus" && !result.skipped) {
          const declared =
            pkg.kind === "试用包" ? manifest?.ext?.trialDownloads : manifest?.downloads;
          result.canopusProblems = canopusEntryProblems(
            bytes,
            resourceId,
            pkg.devices.map((device) => ({
              device,
              version: declared?.[device]?.version,
              versionCode: declared?.[device]?.versionCode,
              canopus: declared?.[device]?.canopus,
            })),
          );
        }

        // 快应用 rpk 的 debug 调试包判定。
        // - result.skipped（超大包只取头部）时字节被截断，zip 中央目录与签名块
        //   都不在手上，无法判定。
        // - 加密包已在上面提前返回，签名块已被密文破坏。
        // - 只对确认为快应用类别的包体执行，表盘/固件/canopus 不适用。
        if (
          !result.skipped &&
          !result.encrypted &&
          restype !== "canopus" &&
          result.effectiveCategory === "quick_app"
        ) {
          result.debugVerdict = await detectRpkDebug(bytes);
        }
      } catch (err) {
        result.error = err instanceof Error ? err.message : String(err);
        result.typeMatch = "inconclusive";
        result.idMatch = "skipped";
      }

      attachDisplayName(result, restype, manifestName || csvName, fetchedBytes);
      return result;
    };

    // 有界并发拉取并校验各设备包体，结果按 uniquePackages 原顺序写回。
    packageChecks.push(
      ...(await mapWithConcurrency(uniquePackages, PACKAGE_CHECK_CONCURRENCY, checkOnePackage)),
    );

    // 聚合：类型匹配
    const typeMismatch = packageChecks.filter((p) => p.typeMatch === "mismatch");
    const typeInconclusive = packageChecks.filter(
      (p) => p.typeMatch === "inconclusive" && !p.encrypted,
    );
    const encryptedCount = packageChecks.filter((p) => p.encrypted).length;
    const decryptedCount = packageChecks.filter((p) => p.decrypted).length;
    checks.push({
      title: "包体类型与资源类别匹配",
      status:
        restype === "canopus"
          ? "pass"
          : typeMismatch.length > 0
            ? "fail"
            : typeInconclusive.length > 0
              ? "manual"
              : "pass",
      detail:
        restype === "canopus"
          ? "模块（canopus）包体不做类型强校验"
          : (typeInconclusive.length > 0 ? "部分包体类型无法确认，需要人工复核。" : "") +
            (decryptedCount > 0 ? `${decryptedCount} 个加密包体已解密后校验。` : "") +
            (encryptedCount > 0 ? `${encryptedCount} 个包体已加密，跳过内容校验。` : "") +
            (typeMismatch.length > 0
              ? `${typeMismatch.length} 个包体类型与资源类别不匹配。`
              : "包体类型与资源类别一致。"),
      anchor: "packages",
    });

    // 内嵌 ID 聚合结论：明细不重复罗列（下方「包体内容校验」已逐包体结构化展示
    // 匹配结果与检测到的 ID），这里只作为标记项保留，保证该项异常时列表顶部
    // 就有醒目条目，不会因为「只有这一个问题」而被漏看。
    const idMismatch = packageChecks.filter((p) => p.idMatch === "mismatch");
    const idSkippedAll = packageChecks.every((p) => p.idMatch === "skipped");
    checks.push({
      title: "包体内嵌 ID 与资源 ID 一致",
      status:
        idMismatch.length > 0
          ? "fail"
          : restype === "watchface" || restype === "canopus"
            ? "pass"
            : idSkippedAll
              ? "warn"
              : "pass",
      detail: (() => {
        if (restype === "watchface")
          return "表盘安装时会强制改写 ID 文件，无需校验包体内嵌 ID";
        if (restype === "canopus") return "模块包体内嵌 ID 不做强制校验";
        if (idMismatch.length > 0)
          return `${idMismatch.length} 个包体内嵌 ID 与资源 ID 不一致`;
        if (idSkippedAll) return "所有包体均跳过内嵌 ID 校验";
        return `全部 ${packageChecks.length} 个包体内嵌 ID 与资源 ID 一致`;
      })(),
      anchor: "packages",
    });

    if (restype === "canopus") {
      const checked = packageChecks.filter((p) => p.canopusProblems !== undefined);
      const problems = checked.flatMap((p) =>
        (p.canopusProblems ?? []).map((problem) => `${p.fileName}：${problem}`),
      );
      checks.push({
        title: "Canopus 包体与条目元数据一致",
        status: problems.length > 0 ? "fail" : checked.length > 0 ? "pass" : "manual",
        detail:
          problems.length > 0
            ? problems.slice(0, 3).join("；") +
              (problems.length > 3 ? `；另有 ${problems.length - 3} 项` : "")
            : checked.length > 0
              ? `${checked.length} 个包体的 ABI、target、版本与条目一致`
              : "没有可核对的包体（加密或超大），需人工确认",
        anchor: "packages",
      });
    }

    // 包内展示名和资源名对不上只警告：设备上看到的名字和商店标题可以人工放行。
    pushDisplayNameCheck(checks, restype, manifestName || csvName, packageChecks);

    // 表盘包内版本号与 manifest 声明比对：包体 offset 4..6 的 bin_ver 才是
    // AstroBox 判定安装的依据。只改 manifest 的 version/versionCode 而不写包体
    // 会导致客户端持续误报「可更新」，这里必须明确指出并要求改写包体。
    if (restype === "watchface") {
      const checked = packageChecks.filter(
        (p) => p.versionMatch === "match" || p.versionMatch === "mismatch",
      );
      const mismatches = packageChecks.filter(
        (p) => p.versionMatch === "mismatch",
      );
      checks.push({
        title: "表盘包内版本号与 manifest 一致",
        status:
          mismatches.length > 0 ? "warn" : checked.length > 0 ? "pass" : "manual",
        detail:
          mismatches.length > 0
            ? `${mismatches.length} 个表盘包体内部版本号与 manifest 不一致：` +
              mismatches
                .map((p) => `${p.fileName}：${p.versionNote ?? ""}`)
                .slice(0, 3)
                .join("；") +
              (mismatches.length > 3
                ? `；另有 ${mismatches.length - 3} 项（完整清单见右侧明细）`
                : "")
            : checked.length > 0
              ? `${checked.length} 个表盘包体内部 versionCode 与 manifest 一致`
              : "没有可核对的表盘包内版本号（加密、过大或 manifest 未声明 versionCode），需人工确认",
        anchor: "packages",
      });
    }

    // 资源包（CRPack）专项：结构合法性、预算实算与改名痕迹。
    if (restype === "res_pack") {
      const withSummary = packageChecks.filter((p) => p.resPackSummary?.length);
      const broken = packageChecks.filter((p) => p.resPackErrors?.length);
      checks.push({
        title: "CRPack 结构合法性与清单文件名",
        status: broken.length > 0 ? "fail" : withSummary.length > 0 ? "pass" : "manual",
        detail:
          broken.length > 0
            ? `${broken.length} 个资源包未通过 CRPack 校验：${broken
                .flatMap((p) => p.resPackErrors ?? [])
                .slice(0, 3)
                .join("；")}`
            : withSummary.length > 0
              ? `${withSummary.length} 个资源包解析通过，清单名为 corona.json`
              : "未能解析到资源包内容，需人工确认上传的包体",
        anchor: "packages",
      });

      // 规则数与 TSV 预算只展示实算值：仅当真超 32768 字节 / 256 条才判不通过，
      // 接近上限不告警，也不计算跨包聚合（发布时无从得知用户装了哪些包）。
      const overBudget = broken.filter((p) =>
        p.resPackErrors?.some(
          (e) => e.includes("32 KiB") || e.includes(`超过设备上限 256 条`),
        ),
      );
      checks.push({
        title: "映射规则数与派生 mappings.tsv 预算",
        status: overBudget.length > 0 ? "fail" : "pass",
        detail: overBudget.length > 0
          ? `${overBudget.length} 个资源包超出设备 32 KiB / 256 条预算`
          : withSummary.length > 0
            ? "规则数与派生 mappings.tsv 均在设备预算内"
            : "无可核算的资源包",
        anchor: "packages",
      });

      // themeId 就是设备上的主题目录名，改 id 等于换目录，旧目录会残留。
      const renamed =
        preview.originalId &&
        preview.originalId !== preview.entry.id &&
        preview.originalId.trim() !== "";
      checks.push({
        title: "资源 ID 未改名（设备主题目录唯一）",
        status: renamed ? "warn" : "pass",
        detail: renamed
          ? `本次将资源 ID 从「${preview.originalId}」改为「${preview.entry.id}」，包内 themeId 随之改写。改名等于换设备主题目录，旧目录会残留在设备上，用户会看到两个主题。`
          : "资源 ID 未变更，设备主题目录保持稳定。",
      });
    }

    // 工具链只有 `aiot release`（PRODUCTION）才要求开发者私钥，PRODUCTION 的证书
    // 候选里没有内置证书，因此命中内置调试证书即等价于「这是调试构建产物」。
    // 明细逐包展示在下方「包体内容校验」中，这里与上面两项一致，只给结论标记。
    const debugChecked = packageChecks.filter((p) => p.debugVerdict);
    if (debugChecked.length > 0) {
      const debugFail = debugChecked.filter((p) => p.debugVerdict?.level === "fail");
      const debugWarn = debugChecked.filter((p) => p.debugVerdict?.level === "warn");
      const debugSkip = debugChecked.filter((p) => p.debugVerdict?.level === "skip");
      const debugPass = debugChecked.filter((p) => p.debugVerdict?.level === "pass");
      checks.push({
        title: "快应用包体为正式发布包（非 debug 调试包）",
        status:
          debugFail.length > 0
            ? "fail"
            : debugWarn.length > 0
              ? "warn"
              : debugSkip.length === debugChecked.length
                ? "manual"
                : "pass",
        detail: (() => {
          const parts: string[] = [];
          if (debugFail.length > 0) {
            const names = debugFail
              .map((p) => p.fileName)
              .slice(0, 3)
              .join("、");
            parts.push(
              `${debugFail.length} 个包体是调试包（${names}${debugFail.length > 3 ? " 等" : ""}），需要求创作者用 \`aiot release\` 重新打包。`,
            );
          }
          if (debugWarn.length > 0) {
            const ids = [
              ...new Set(debugWarn.flatMap((p) => p.debugVerdict?.soft ?? [])),
            ];
            parts.push(
              `${debugWarn.length} 个包体命中软证据（${ids.join("、")}），建议人工确认。`,
            );
          }
          if (debugSkip.length > 0) {
            parts.push(`${debugSkip.length} 个包体无法验签，需人工确认。`);
          }
          if (parts.length === 0) {
            parts.push(`全部 ${debugPass.length} 个快应用包体均为正式发布包。`);
          }
          return parts.join("");
        })(),
        anchor: "packages",
      });
    }
  }

  // --- check: 已加密上传但未开启 enableAstroBoxCreatorFeatures ---
  // 客户端依据 ext.enableAstroBoxCreatorFeatures 决定是否请求加密文件密钥并解密；
  // 开关关闭时密文直接进入包体类型嗅探必然失败（AES-256-ECB 密文不含已知魔数），
  // 最终在设备上安装时报未知资源类型。
  //
  // encryptOnUpload 不写入 manifest，审核侧无法直接读取，因此以「包体是否确为密文」
  // 为准：完整内容哈希精确命中才是 fail；仅由「头部非已知包体」兜底判定的，
  // 以及因超大包只取头部或拉取失败而无法确认的，都只提示人工复核，避免误伤
  // 曾经加密过、后来改为明文的资源（服务端密钥会残留）。
  if (!creatorFeaturesEnabled) {
    const encryptedPackages = packageChecks.filter((p) => p.encrypted || p.decrypted);
    const confirmedEncrypted = encryptedPackages.filter((p) => p.encryptedByHash);
    const heuristicEncrypted = encryptedPackages.filter((p) => !p.encryptedByHash);
    const unverifiableEncryptedDevices = Array.from(
      new Set(
        packageChecks
          .filter(
            (p) =>
              !p.encrypted &&
              (p.skipped || p.error) &&
              p.kind === "正式包" &&
              p.devices.some((d) => encryptedDeviceSet?.has(d)),
          )
          .flatMap((p) => p.devices),
      ),
    );
    checks.push({
      title: "已加密上传但未开启 enableAstroBoxCreatorFeatures",
      status: (() => {
        if (!astroboxToken) return "manual";
        if (!cryptoResourceId) return "warn";
        if (cryptoCheckError) return "manual";
        if (confirmedEncrypted.length > 0) return "fail";
        if (heuristicEncrypted.length > 0 || unverifiableEncryptedDevices.length > 0)
          return "manual";
        return "pass";
      })(),
      detail: (() => {
        if (!astroboxToken) return "未登录 AstroBox，无法校验服务端加密配置";
        if (cryptoCheckError) return `校验失败：${cryptoCheckError}`;
        if (!cryptoResourceId) return "manifest 缺少资源 ID，无法查询服务端加密配置";
        const parts: string[] = [];
        if (confirmedEncrypted.length > 0)
          parts.push(
            `以下包体内容与已登记的加密文件密钥完全一致，确认仍为密文：${confirmedEncrypted
              .map((p) => p.fileName)
              .join(", ")}。客户端不会请求加密密钥、不解密包体，安装必然失败；请要求创作者开启 ext.enableAstroBoxCreatorFeatures 后重新提交。`,
          );
        if (heuristicEncrypted.length > 0)
          parts.push(
            `以下包体疑似密文（内容哈希与已登记密钥不一致，仅能按头部判定）：${heuristicEncrypted
              .map((p) => p.fileName)
              .join(", ")}，请人工确认。`,
          );
        if (unverifiableEncryptedDevices.length > 0)
          parts.push(
            `以下设备登记过加密文件密钥，但对应包体内容无法确认（超大包仅取头部或拉取失败）：${unverifiableEncryptedDevices.join(
              ", ",
            )}，请人工核对是否仍为密文。`,
          );
        if (parts.length === 0) return "未检测到密文包体，与未开启该开关一致";
        return parts.join("；");
      })(),
    });
  }

  const cacheable = !cryptoCheckError && !packageChecks.some(p => p.decryptError) &&
    !Object.values(resolvedAuthorStatuses ?? {}).some(s => s.state === "error" || s.state === "not-found") &&
    !paidRatioResults.some(r => r.status === "unresolved");
  const review = { checks, packageChecks, imageSizes, repoTruncated, paidRatioChecks: paidRatioResults, cacheable };
  if (!kernPackages) return review;
  const kernFiles: KernFile[] = [];
  uniquePackages.forEach((pkg, index) => {
    if (!kernPackages.has(pkg)) return;
    const result = packageChecks[index];
    kernFiles.push({
      fileName: pkg.fileName,
      inspection: inspections.get(pkg) ?? {
        kind: "unknown",
        reason: result.decryptError || ((result.sizeBytes ?? 0) > PACKAGE_FULL_FETCH_LIMIT
          ? KERN_SIZE_ERROR : "未取得可读的 RPK，无法核验 Kern 授权"),
      },
    });
  });
  return appendKernResult(review, kernFiles);
}

function csvRestypeOf(entry: PrResourcePreview["entry"]): string {
  return entry.restype || "";
}

function resultTypeLabel(t: DetectedPackageType): string {
  switch (t) {
    case "watchface":
      return "表盘";
    case "quick_app":
      return "快应用";
    case "canopus":
      return "Canopus 模块";
    case "firmware":
      return "固件";
    case "abp":
      return "ABP 插件";
    case "zip":
      return "ZIP（未确定）";
    case "binary":
      return "未知二进制";
    case "encrypted":
      return "已加密";
    default:
      return "未知";
  }
}

function getManifestReferencedFiles(manifest?: ManifestV2): string[] {
  if (!manifest?.item) return [];
  const files = new Set<string>();
  if (manifest.item.icon) files.add(manifest.item.icon);
  if (manifest.item.cover) files.add(manifest.item.cover);
  for (const p of manifest.item.preview ?? []) {
    if (p) files.add(p);
  }
  for (const info of Object.values(manifest.downloads ?? {})) {
    const fileName = (info as { file_name?: string })?.file_name;
    if (fileName) files.add(fileName);
  }
  const trialDownloads = manifest.ext?.trialDownloads as
    | Record<string, { file_name?: string }>
    | undefined;
  for (const info of Object.values(trialDownloads ?? {})) {
    if (info.file_name) files.add(info.file_name);
  }
  return Array.from(files);
}
