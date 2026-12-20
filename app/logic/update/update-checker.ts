import { useSyncExternalStore } from "react";
import {
    githubFetch,
    isGithubStatus,
    optionalAuthHeaders,
} from "~/logic/publish/github-actions";
import {
    getInstalledBuildInfo,
    type InstalledBuildInfo,
} from "./build-info";

export const UPDATE_REPO = "AstralSightStudios/AstroBoxCreatorConsole";

const KEY_IGNORED_TAG = "ABCC_UPDATE_IGNORED_TAG_V1";
const KEY_CHECK_DISABLED = "ABCC_UPDATE_CHECK_DISABLED_V1";

export interface UpdateInfo {
    tagName: string;
    name: string;
    htmlUrl: string;
    body: string;
    publishedAt: string;
    /** release 附件；用于直接下载匹配当前平台的安装包。 */
    assets: UpdateAsset[];
}

export interface UpdateAsset {
    /** 附件文件名。 */
    name: string;
    /** 直接下载地址（GitHub `browser_download_url`）。 */
    downloadUrl: string;
}

interface LatestReleaseResponse {
    tag_name?: unknown;
    name?: unknown;
    html_url?: unknown;
    body?: unknown;
    published_at?: unknown;
    assets?: unknown;
}

interface ReleaseAssetResponse {
    name?: unknown;
    browser_download_url?: unknown;
}

// --- Beta update (rolling RC prerelease) ---

export type BetaPlatform = "windows" | "macos" | "linux" | "android";

export interface BetaArtifact {
    id: number;
    name: string;
    platform: BetaPlatform;
    /** RC 附件名里的版本号。 */
    version: string;
    /** 该附件对应的构建 attempt。 */
    attempt: number;
    size: number;
    downloadUrl: string;
    expiresAt: string;
}

export interface BetaArtifactInfo {
    runId: number;
    runNumber: number;
    runAttempt: number;
    workflowName: string;
    headSha: string;
    htmlUrl: string;
    createdAt: string;
    updatedAt: string;
    /** 形如 `beta #170.1`。 */
    buildLabel: string;
    /** 构建版本号；无法解析时为空字符串。 */
    version: string;
    /** 同一 attempt 下按平台去重，macOS 保留各架构的安装包。 */
    artifacts: BetaArtifact[];
}

/** 当前安装的构建与候选构建的关系。 */
export type BetaComparison = "update" | "up-to-date" | "unknown";

export interface BetaUpdatePrompt {
    info: BetaArtifactInfo;
    comparison: BetaComparison;
    /** 当前安装构建的人类可读标识。 */
    currentBuildLabel: string;
}

export type BetaCheckResult =
    | { status: "available"; prompt: BetaUpdatePrompt }
    | { status: "up-to-date"; info: BetaArtifactInfo; currentBuildLabel: string }
    | { status: "none" };

function isBrowser() {
    return typeof window !== "undefined" && typeof localStorage !== "undefined";
}

/** 是否运行在 Tauri 桌面/移动端壳内。 */
export function isTauriRuntime(): boolean {
    return (
        isBrowser() &&
        !!(window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
    );
}

function readString(value: unknown): string {
    return typeof value === "string" ? value : "";
}

function parseReleaseAssets(raw: unknown): UpdateAsset[] {
    if (!Array.isArray(raw)) return [];
    return raw
        .map((item: ReleaseAssetResponse) => ({
            name: readString(item?.name),
            downloadUrl: readString(item?.browser_download_url),
        }))
        .filter((asset) => asset.name !== "" && asset.downloadUrl !== "");
}

// 后台静默检查用的请求策略：不重试、短超时，失败即放弃
const SILENT_FETCH = { retries: 0, timeoutMs: 15_000 };

/**
 * 更新检测专用请求：优先带 GitHub token，token 失效（401）时退回匿名请求，
 * 避免过期 token 让更新检测彻底失效。
 */
async function githubFetchForUpdate<T>(url: string): Promise<T> {
    const headers = optionalAuthHeaders();
    try {
        return await githubFetch<T>(url, { headers }, SILENT_FETCH);
    } catch (error) {
        if (Object.keys(headers).length > 0 && isGithubStatus(error, 401)) {
            return githubFetch<T>(url, { headers: {} }, SILENT_FETCH);
        }
        throw error;
    }
}

/** 去掉版本号开头的 v/V 前缀。 */
export function normalizeVersion(version: string): string {
    return (version || "").trim().replace(/^[vV]/, "");
}

/**
 * 比较两个点分数字版本号（如 "1.2.10" 与 "v1.3"）。
 * 返回负数表示 a < b，正数表示 a > b，0 表示相等；缺失段按 0 补齐。
 */
export function compareVersions(a: string, b: string): number {
    const pa = normalizeVersion(a).split(".");
    const pb = normalizeVersion(b).split(".");
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
        const sa = pa[i] ?? "0";
        const sb = pb[i] ?? "0";
        const na = Number(sa);
        const nb = Number(sb);
        if (Number.isFinite(na) && Number.isFinite(nb)) {
            if (na !== nb) return na < nb ? -1 : 1;
            continue;
        }
        // 非纯数字段（如预发布后缀）退化为字符串比较
        if (sa !== sb) return sa < sb ? -1 : 1;
    }
    return 0;
}

/**
 * 拉取仓库最新正式 release（/releases/latest 天然排除 draft 与 prerelease）。
 * 仓库尚无 release 时返回 null，网络错误向上抛出。
 *
 * 优先带 GitHub token（限流额度 5000 次/小时）；未登录时退回匿名请求
 * （仅 60 次/小时，且按出口 IP 计算，同一网络下多用户极易被限流）。
 */
export async function fetchLatestRelease(): Promise<UpdateInfo | null> {
    try {
        const raw = await githubFetchForUpdate<LatestReleaseResponse>(
            `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`,
        );
        const tagName = readString(raw?.tag_name);
        if (!tagName) return null;
        return {
            tagName,
            name: readString(raw?.name) || tagName,
            htmlUrl:
                readString(raw?.html_url) ||
                `https://github.com/${UPDATE_REPO}/releases/tag/${encodeURIComponent(tagName)}`,
            body: readString(raw?.body),
            publishedAt: readString(raw?.published_at),
            assets: parseReleaseAssets(raw?.assets),
        };
    } catch (error) {
        if (isGithubStatus(error, 404)) return null;
        throw error;
    }
}

/** 若 latest 比当前版本新则返回 UpdateInfo，否则 null。 */
export async function checkForUpdate(
    currentVersion: string,
): Promise<UpdateInfo | null> {
    const latest = await fetchLatestRelease();
    if (!latest) return null;
    return compareVersions(latest.tagName, currentVersion) > 0 ? latest : null;
}

// --- Beta update (rolling RC prerelease) ---

/** 滚动 RC 预发布的固定 tag；每次构建都会更新这个 release 的附件。 */
const RC_RELEASE_TAG = "rc";
const BETA_CACHE_TTL_MS = 5 * 60_000;

const SHA_PATTERN = /^[0-9a-f]{40}$/i;
const VERSION_PATTERN =
    /^[vV]?(\d+(?:\.\d+)*)(-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
// RC 统一命名：AstroBoxCreatorConsole-<version>-<run>.<attempt>-<arch>.<ext>
const VERSIONED_ASSET_PATTERN =
    /^AstroBoxCreatorConsole-(.+?)-(\d+)\.(\d+)-(.+)$/;

export interface ParsedBetaArtifactName {
    version: string;
    runNumber: number;
    attempt: number;
    platform: BetaPlatform;
}

/** 从 RC release 附件名解析版本、构建号、attempt 与平台。 */
export function parseBetaArtifactName(
    name: string,
): ParsedBetaArtifactName | null {
    const match = VERSIONED_ASSET_PATTERN.exec(name);
    if (!match) return null;
    const [, version, runNumberText, attemptText, suffix] = match;
    if (!VERSION_PATTERN.test(version)) return null;
    const runNumber = Number(runNumberText);
    const attempt = Number(attemptText);
    if (!Number.isSafeInteger(runNumber) || runNumber <= 0) return null;
    if (!Number.isSafeInteger(attempt) || attempt <= 0) return null;
    // 后缀可以是平台名（旧命名），也可以是架构 + 扩展名（统一命名）。
    const platform = inferUpdateAssetPlatform(suffix);
    if (!platform) return null;
    return {
        version,
        runNumber,
        attempt,
        platform,
    };
}

interface RcReleaseAssetResponse {
    id?: unknown;
    name?: unknown;
    size?: unknown;
    browser_download_url?: unknown;
}

interface RcReleaseResponse {
    id?: unknown;
    name?: unknown;
    html_url?: unknown;
    created_at?: unknown;
    published_at?: unknown;
    updated_at?: unknown;
    target_commitish?: unknown;
    draft?: unknown;
    assets?: unknown;
}

function toBetaAsset(raw: RcReleaseAssetResponse): BetaArtifact | null {
    const name = readString(raw?.name);
    const parsed = parseBetaArtifactName(name);
    if (!parsed) return null;
    const id = Number(raw?.id);
    const size = Number(raw?.size);
    const downloadUrl = readString(raw?.browser_download_url);
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    if (!Number.isSafeInteger(size) || size <= 0) return null;
    if (!downloadUrl) return null;
    return {
        id,
        name,
        platform: parsed.platform,
        version: parsed.version,
        attempt: parsed.attempt,
        size,
        downloadUrl,
        // Release 附件不会像 Actions artifact 那样过期。
        expiresAt: "",
    };
}

interface ParsedBetaAsset {
    artifact: BetaArtifact;
    parsed: ParsedBetaArtifactName;
}

/**
 * 读取滚动 RC release（`/releases/tags/rc`）并整理出可下载的构建信息。
 * 取附件里最新的 run/attempt，保留不同架构的 macOS 包。
 */
async function requestLatestBetaBuild(): Promise<BetaArtifactInfo | null> {
    try {
        const raw = await githubFetchForUpdate<RcReleaseResponse>(
            `https://api.github.com/repos/${UPDATE_REPO}/releases/tags/${RC_RELEASE_TAG}`,
        );
        if (!raw || raw.draft === true) return null;

        const assets: ParsedBetaAsset[] = (
            Array.isArray(raw.assets) ? raw.assets : []
        )
            .map((item: RcReleaseAssetResponse) => {
                const artifact = toBetaAsset(item);
                const parsed = parseBetaArtifactName(readString(item?.name));
                return artifact && parsed ? { artifact, parsed } : null;
            })
            .filter((item): item is ParsedBetaAsset => item !== null);
        if (assets.length === 0) return null;

        const latestRunNumber = Math.max(
            ...assets.map((item) => item.parsed.runNumber),
        );
        const sameRun = assets.filter(
            (item) => item.parsed.runNumber === latestRunNumber,
        );
        const latestAttempt = Math.max(
            ...sameRun.map((item) => item.parsed.attempt),
        );
        const latest = sameRun.filter(
            (item) => item.parsed.attempt === latestAttempt,
        );

        const byTarget = new Map<string, BetaArtifact>();
        for (const { artifact } of latest) {
            const key = artifact.platform === "macos"
                ? `macos-${macPackageArch(artifact.name)}`
                : artifact.platform;
            if (!byTarget.has(key)) byTarget.set(key, artifact);
        }

        const artifacts = [...byTarget.values()].sort((left, right) =>
            left.platform.localeCompare(right.platform),
        );
        const releaseId = Number(raw.id);
        const headSha = readString(raw.target_commitish).toLowerCase();
        const createdAt =
            readString(raw.published_at) || readString(raw.created_at);

        return {
            runId:
                Number.isSafeInteger(releaseId) && releaseId > 0
                    ? releaseId
                    : 0,
            runNumber: latestRunNumber,
            runAttempt: latestAttempt,
            workflowName: readString(raw.name) || "RC Release",
            headSha: SHA_PATTERN.test(headSha) ? headSha : "",
            htmlUrl:
                readString(raw.html_url) ||
                `https://github.com/${UPDATE_REPO}/releases/tag/${RC_RELEASE_TAG}`,
            createdAt,
            updatedAt: readString(raw.updated_at) || createdAt,
            buildLabel: `beta #${latestRunNumber}.${latestAttempt}`,
            version:
                latest.find((item) => item.artifact.version)?.artifact.version ??
                "",
            artifacts,
        };
    } catch (error) {
        if (isGithubStatus(error, 404)) return null;
        throw error;
    }
}

/** 当前安装构建的人类可读标识。 */
export function describeInstalledBuild(
    installed: InstalledBuildInfo,
): string {
    if (installed.ciRunNumber > 0 && installed.ciRunAttempt > 0) {
        return `beta #${installed.ciRunNumber}.${installed.ciRunAttempt}`;
    }
    if (SHA_PATTERN.test(installed.commitSha)) {
        return `build ${installed.commitSha.slice(0, 7)}${
            installed.sourceDirty ? " *" : ""
        }`;
    }
    return "本地构建";
}

/**
 * 先用 CI run number / attempt 做精确比较；无法判定时返回 `unknown`，
 * 再由 `resolveBetaComparison` 尝试 commit 祖先关系。
 */
export function compareBetaBuildWithInstalled(
    installed: InstalledBuildInfo,
    info: Pick<BetaArtifactInfo, "runNumber" | "runAttempt">,
): BetaComparison {
    if (installed.sourceDirty) return "unknown";
    if (installed.ciRunNumber > 0 && installed.ciRunAttempt > 0) {
        if (info.runNumber !== installed.ciRunNumber) {
            return info.runNumber > installed.ciRunNumber
                ? "update"
                : "up-to-date";
        }
        return info.runAttempt > installed.ciRunAttempt
            ? "update"
            : "up-to-date";
    }
    return "unknown";
}

async function resolveBetaComparison(
    installed: InstalledBuildInfo,
    info: BetaArtifactInfo,
): Promise<BetaComparison> {
    const known = compareBetaBuildWithInstalled(installed, info);
    if (known !== "unknown") return known;
    if (installed.sourceDirty) return "unknown";

    const installedSha = installed.commitSha.toLowerCase();
    if (!SHA_PATTERN.test(installedSha)) return "unknown";
    if (installedSha === info.headSha.toLowerCase()) return "up-to-date";

    try {
        const comparison = await githubFetchForUpdate<{ status?: unknown }>(
            `https://api.github.com/repos/${UPDATE_REPO}/compare/` +
                `${installedSha}...${info.headSha}?per_page=1`,
        );
        switch (readString(comparison?.status)) {
            case "ahead":
                return "update";
            case "behind":
            case "identical":
                return "up-to-date";
            default:
                return "unknown";
        }
    } catch (error) {
        if (isGithubStatus(error, 404)) return "unknown";
        throw error;
    }
}

let betaCheckCache: { at: number; value: BetaCheckResult } | null = null;
let betaCheckInflight: Promise<BetaCheckResult> | null = null;

/**
 * 检查 RC 预发布中是否存在比当前安装构建更新的 Beta 产物。
 * 默认命中 5 分钟缓存；`{ force: true }` 用于设置页手动检查。
 */
export async function checkForBetaUpdate(options?: {
    force?: boolean;
    installedBuild?: InstalledBuildInfo;
}): Promise<BetaCheckResult> {
    const installed = options?.installedBuild ?? getInstalledBuildInfo();
    const cacheable = !options?.installedBuild;

    if (
        cacheable &&
        !options?.force &&
        betaCheckCache &&
        Date.now() - betaCheckCache.at < BETA_CACHE_TTL_MS
    ) {
        return betaCheckCache.value;
    }
    // 并发去重：启动自动检查与设置页手动检查同时触发时只打一轮 API。
    if (cacheable && !options?.force && betaCheckInflight) {
        return betaCheckInflight;
    }

    const task = (async (): Promise<BetaCheckResult> => {
        const info = await requestLatestBetaBuild();
        if (!info) return { status: "none" };

        const comparison = await resolveBetaComparison(installed, info);
        const currentBuildLabel = describeInstalledBuild(installed);
        if (comparison === "up-to-date") {
            return { status: "up-to-date", info, currentBuildLabel };
        }
        return {
            status: "available",
            prompt: { info, comparison, currentBuildLabel },
        };
    })();

    if (!cacheable) return task;

    betaCheckInflight = task;
    try {
        const value = await task;
        betaCheckCache = { at: Date.now(), value };
        return value;
    } finally {
        betaCheckInflight = null;
    }
}

export type MacArch = "x86_64" | "aarch64";

function macPackageArch(name: string): MacArch | "universal" | null {
    if (/(?:^|[-_. ])(?:x86_64|x64|amd64|intel)(?:[-_. ]|$)/i.test(name)) return "x86_64";
    if (/(?:^|[-_. ])(?:aarch64|arm64)(?:[-_. ]|$)/i.test(name)) return "aarch64";
    if (/(?:^|[-_. ])universal2?(?:[-_. ]|$)/i.test(name)) return "universal";
    return null;
}

// 架构未知时只能自动选择明确标为通用的包，避免误下唯一的异构 DMG。
function selectMacPackage<T extends { name: string }>(packages: T[], arch: MacArch | null): T | null {
    const exact = arch && packages.find((item) => macPackageArch(item.name) === arch);
    return exact ?? packages.find((item) => macPackageArch(item.name) === "universal") ?? null;
}

export function selectBetaArtifact(
    info: BetaArtifactInfo,
    platform: BetaPlatform | null = detectBetaPlatform(),
    arch: MacArch | null = null,
): BetaArtifact | null {
    if (platform === "macos") {
        return selectMacPackage(info.artifacts.filter((item) => item.platform === "macos"), arch);
    }
    if (!platform) {
        return info.artifacts.length === 1 && info.artifacts[0].platform !== "macos"
            ? info.artifacts[0] : null;
    }
    return (
        info.artifacts.find((artifact) => artifact.platform === platform) ?? null
    );
}

/**
 * 根据 release 附件文件名推断其目标平台；无法判断时返回 null。
 * 兼容本应用命名，也兼容通用命名（`.apk` → android 等）。
 */
export function inferUpdateAssetPlatform(name: string): BetaPlatform | null {
    const lower = (name || "").toLowerCase();
    if (lower.endsWith(".apk") || lower.includes("android")) return "android";
    if (lower.includes("macos") || lower.includes("darwin") || /\.(dmg|pkg)$/.test(lower) || lower.endsWith(".app.tar.gz")) {
        return "macos";
    }
    if (lower.includes("windows") || lower.includes("win32") || lower.includes("win64") || /\.(msi|exe)$/.test(lower) || lower.endsWith(".nsis.zip")) {
        return "windows";
    }
    if (lower.includes("linux") || /\.(appimage|deb|rpm)$/.test(lower) || lower.endsWith(".pkg.tar.zst")) return "linux";
    return null;
}

/** macOS 必须匹配架构，其他平台保留原有的单附件回退。 */
export function selectUpdateAsset(
    assets: UpdateAsset[],
    platform: BetaPlatform | null = detectBetaPlatform(),
    arch: MacArch | null = null,
): UpdateAsset | null {
    if (!assets || assets.length === 0) return null;
    if (platform === "macos") {
        return selectMacPackage(
            assets.filter((item) => inferUpdateAssetPlatform(item.name) === "macos"),
            arch,
        );
    }
    if (platform) {
        const matched = assets.find(
            (asset) => inferUpdateAssetPlatform(asset.name) === platform,
        );
        if (matched) return matched;
    }
    return assets.length === 1 && inferUpdateAssetPlatform(assets[0].name) !== "macos"
        ? assets[0] : null;
}

/**
 * 直接下载地址：优先当前平台匹配的附件，其次单附件，最后回退 release 页。
 */
export function resolveUpdateDownloadUrl(
    info: Pick<UpdateInfo, "assets" | "htmlUrl">,
    platform: BetaPlatform | null = detectBetaPlatform(),
    arch: MacArch | null = null,
): string {
    return selectUpdateAsset(info.assets ?? [], platform, arch)?.downloadUrl || info.htmlUrl;
}

/** 从 WebView 的 UA 推断当前平台。 */
export function detectBetaPlatform(): BetaPlatform | null {
    if (typeof navigator === "undefined") return null;
    const ua = navigator.userAgent || "";
    // iOS 没有对应的 Actions 产物；iPad 的桌面模式 UA 会伪装成 macOS。
    if (/iphone|ipad|ipod/i.test(ua)) return null;
    if (/android/i.test(ua)) return "android";
    if (/windows|win32|win64/i.test(ua)) return "windows";
    if (/macintosh|mac os x|macos/i.test(ua)) return "macos";
    if (/linux|x11/i.test(ua)) return "linux";
    return null;
}

// --- 忽略的 beta 构建 / 本地存储 ---

const KEY_BETA_IGNORED_BUILD = "ABCC_BETA_UPDATE_IGNORED_BUILD_V2";
const KEY_BETA_LAST_NOTIFIED = "ABCC_BETA_UPDATE_LAST_NOTIFIED_V1";

function formatBuildKey(info: Pick<BetaArtifactInfo, "runId" | "runAttempt">) {
    return `${info.runId}.${info.runAttempt}`;
}

export function ignoreBetaBuild(
    info: Pick<BetaArtifactInfo, "runId" | "runAttempt">,
) {
    writeStorage(KEY_BETA_IGNORED_BUILD, formatBuildKey(info));
    notifySubscribers();
}

export function isBetaBuildIgnored(
    info: Pick<BetaArtifactInfo, "runId" | "runAttempt">,
): boolean {
    return readStorage(KEY_BETA_IGNORED_BUILD) === formatBuildKey(info);
}

/**
 * 无法判定当前构建是否最新时，同一个构建只自动提示一次，
 * 避免本地构建每次启动都被弹窗打扰。
 */
export function isBetaBuildNotified(
    info: Pick<BetaArtifactInfo, "runId" | "runAttempt">,
): boolean {
    return readStorage(KEY_BETA_LAST_NOTIFIED) === formatBuildKey(info);
}

export function markBetaBuildNotified(
    info: Pick<BetaArtifactInfo, "runId" | "runAttempt">,
) {
    writeStorage(KEY_BETA_LAST_NOTIFIED, formatBuildKey(info));
}

// --- 忽略的版本 tag / 自动检查开关（localStorage 持久化） ---

type Subscriber = () => void;
const subscribers = new Set<Subscriber>();

function notifySubscribers() {
    subscribers.forEach((listener) => listener());
}

function readStorage(key: string): string {
    if (!isBrowser()) return "";
    try {
        return localStorage.getItem(key) ?? "";
    } catch {
        return "";
    }
}

function writeStorage(key: string, value: string) {
    if (!isBrowser()) return;
    try {
        localStorage.setItem(key, value);
    } catch {
        // 存储不可用（隐私模式等）时静默忽略
    }
}

export function getIgnoredTag(): string {
    return readStorage(KEY_IGNORED_TAG);
}

export function ignoreTag(tagName: string) {
    writeStorage(KEY_IGNORED_TAG, tagName);
    notifySubscribers();
}

export function isIgnored(tagName: string): boolean {
    return !!tagName && getIgnoredTag() === tagName;
}

export function isUpdateCheckDisabled(): boolean {
    return readStorage(KEY_CHECK_DISABLED) === "1";
}

export function setUpdateCheckDisabled(disabled: boolean) {
    writeStorage(KEY_CHECK_DISABLED, disabled ? "1" : "0");
    notifySubscribers();
}

function subscribe(listener: Subscriber) {
    subscribers.add(listener);
    return () => {
        subscribers.delete(listener);
    };
}

/** 设置页「自动检查更新」开关的响应式绑定。 */
export function useUpdateCheckDisabled(): [
    boolean,
    (disabled: boolean) => void,
] {
    const disabled = useSyncExternalStore(
        subscribe,
        isUpdateCheckDisabled,
        () => false,
    );
    return [disabled, setUpdateCheckDisabled];
}
