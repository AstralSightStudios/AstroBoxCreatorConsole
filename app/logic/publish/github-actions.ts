import { isStaticConsoleHost } from "../github-raw";
import { MAIN_RESOURCE_BRANCH } from "./branch";
import { loadAccountState } from "../account/store";
import {
    applyGithubRateLimitHeaders,
    getPrimaryGithubIdentity,
    markGithubAccountExhausted,
    markGithubAccountInvalid,
    pickGithubReadIdentity,
    resolveGithubAuthPurpose,
    type GithubAuthPurpose,
    type GithubRequestIdentity,
} from "../account/github-tokens";
import { log } from "~/logic/logging";
import {
    isAbEmbeddedRuntime,
    requestHttpViaAbHost,
} from "~/logic/ab-embed-bridge";

const isWeb =
    typeof window !== "undefined" && !(window as any).__TAURI_INTERNALS__;

function proxyGithubUrl(url: string): string {
    if (isAbEmbeddedRuntime()) {
        return url;
    }
    if (isWeb && !isStaticConsoleHost() && url.startsWith("https://api.github.com/")) {
        return url.replace("https://api.github.com/", "/github-api/");
    }
    return url;
}

/** 从 RequestInit 中提取可读的请求方法（用于日志）。 */
function describeMethod(init: RequestInit): string {
    return (init.method ?? "GET").toUpperCase();
}

export interface RepoInfo {
    owner: string;
    name: string;
    branch: string;
    sourceBranch?: string;
    htmlUrl?: string;
    commitSha?: string;
}

interface UploadParams {
    token: string;
    repo: RepoInfo;
    path: string;
    content: string;
    message: string;
    sha?: string;
    branch?: string;
}

export interface PullRequestPayload {
    token: string;
    baseOwner: string;
    baseRepo: string;
    baseBranch: string;
    headOwner: string;
    headRepo: string;
    headBranch: string;
    title: string;
    body?: string;
}

/** 取当前 GitHub token，未登录时返回空字符串（用于可选鉴权的只读请求）。 */
export function getGithubToken(): string {
    return loadAccountState().github?.token ?? "";
}

/**
 * 只读公开数据时使用的请求头：已登录则带 Bearer token（5000 次/小时），
 * 未登录退回匿名请求（60 次/小时，容易触发速率限制）。
 */
export function optionalAuthHeaders(): Record<string, string> {
    const token = getGithubToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
}

export function getGithubTokenOrThrow(): string {
    const token = getGithubToken();
    if (!token) {
        throw new Error("未登录 GitHub，无法创建仓库或提交 PR。");
    }
    return token;
}

/**
 * Validate a GitHub repository name.
 * Rules: only alphanumeric, hyphens, underscores, dots; cannot start/end with hyphen; max 100 chars.
 */
export function validateRepoName(name: string): string | null {
    if (!name || name.trim().length === 0) return "仓库名不能为空";
    if (name.length > 100) return "仓库名不能超过 100 个字符";
    if (!/^[a-zA-Z0-9]/.test(name)) return "仓库名必须以字母或数字开头";
    if (!/[a-zA-Z0-9]$/.test(name)) return "仓库名必须以字母或数字结尾";
    if (!/^[a-zA-Z0-9._-]+$/.test(name)) return "仓库名只能包含字母、数字、点、连字符和下划线";
    return null; // valid
}

// --- GitHub API core: typed errors + timeout + retry with backoff ---

const DEFAULT_TIMEOUT_MS = 60_000;
// 大文件（blob / Contents API PUT）在慢速网络下可能传很久，放宽超时
const UPLOAD_TIMEOUT_MS = 300_000;
const DEFAULT_RETRIES = 3;
const MAX_RETRY_WAIT_MS = 60_000;

export interface GithubFetchOptions {
    timeoutMs?: number;
    retries?: number;
    /**
     * 显式指定使用主账号或读取账号。
     * 不传时保持调用方自己的 Authorization 头，兼容发布流程等显式传 token 的调用。
     */
    auth?: GithubAuthPurpose;
    /** 上传体发送进度（浏览器/WebView 直连时由 XHR 提供实时字节进度） */
    onUploadProgress?: (loaded: number, total: number) => void;
}

function sendGithubXhr(
    url: string,
    method: string,
    headers: Headers,
    body: string,
    signal: AbortSignal,
    onUploadProgress: (loaded: number, total: number) => void,
): Promise<Response> {
    return new Promise<Response>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        const estimatedTotal = new TextEncoder().encode(body).byteLength;

        const onAbort = () => {
            xhr.abort();
        };
        if (signal.aborted) {
            const err = new Error("Aborted");
            err.name = "AbortError";
            reject(err);
            return;
        }
        signal.addEventListener("abort", onAbort, { once: true });

        const cleanup = () => {
            signal.removeEventListener("abort", onAbort);
        };

        xhr.open(method, url, true);
        headers.forEach((value, key) => {
            xhr.setRequestHeader(key, value);
        });

        xhr.upload.onprogress = (event) => {
            const total = event.lengthComputable && event.total > 0 ? event.total : estimatedTotal;
            onUploadProgress(Math.min(event.loaded, total), total);
        };

        xhr.onload = () => {
            cleanup();
            const responseHeaders = new Headers();
            const rawHeaders = xhr.getAllResponseHeaders();
            if (rawHeaders) {
                for (const line of rawHeaders.trim().split(/\r?\n/)) {
                    const sep = line.indexOf(":");
                    if (sep <= 0) continue;
                    responseHeaders.append(
                        line.slice(0, sep).trim(),
                        line.slice(sep + 1).trim(),
                    );
                }
            }
            const noBodyStatus =
                xhr.status === 204 || xhr.status === 205 || xhr.status === 304;
            resolve(
                new Response(noBodyStatus ? null : xhr.responseText, {
                    status: xhr.status || 500,
                    headers: responseHeaders,
                }),
            );
        };

        xhr.onerror = () => {
            cleanup();
            reject(new Error("Network error"));
        };

        xhr.onabort = () => {
            cleanup();
            const err = new Error("Aborted");
            err.name = "AbortError";
            reject(err);
        };

        xhr.send(body);
    });
}

export class GithubApiError extends Error {
    readonly status: number;
    readonly url: string;
    readonly body: string;

    constructor(status: number, url: string, body: string, message?: string) {
        super(message ?? buildGithubErrorMessage(status, body));
        this.name = "GithubApiError";
        this.status = status;
        this.url = url;
        this.body = body;
    }
}

export type GithubRateLimitKind = "primary" | "secondary";

/** 主额度或二级限流错误；调用方可以据此展示真实的重置时间。 */
export class GithubRateLimitError extends GithubApiError {
    readonly kind: GithubRateLimitKind;
    readonly resource: string;
    /** 毫秒时间戳。 */
    readonly resetAt: number;
    readonly accountLogin: string;

    constructor(params: {
        status: number;
        url: string;
        body: string;
        message: string;
        kind: GithubRateLimitKind;
        resource?: string;
        resetAt: number;
        accountLogin?: string;
    }) {
        super(params.status, params.url, params.body, params.message);
        this.name = "GithubRateLimitError";
        this.kind = params.kind;
        this.resource = params.resource ?? "core";
        this.resetAt = params.resetAt;
        this.accountLogin = params.accountLogin ?? "";
    }
}

export function isGithubStatus(error: unknown, ...codes: number[]): boolean {
    return error instanceof GithubApiError && codes.includes(error.status);
}

/** Prefix an error with a context message while preserving the HTTP status. */
export function withGithubContext(error: unknown, context: string): Error {
    if (error instanceof GithubRateLimitError) {
        return new GithubRateLimitError({
            status: error.status,
            url: error.url,
            body: error.body,
            message: `${context}: ${error.message}`,
            kind: error.kind,
            resource: error.resource,
            resetAt: error.resetAt,
            accountLogin: error.accountLogin,
        });
    }
    if (error instanceof GithubApiError) {
        return new GithubApiError(
            error.status,
            error.url,
            error.body,
            `${context}: ${error.message}`,
        );
    }
    if (error instanceof Error) {
        return new Error(`${context}: ${error.message}`);
    }
    return new Error(`${context}: ${String(error)}`);
}

function parseGithubErrorDetail(body: string): string {
    try {
        const parsed = JSON.parse(body);
        if (parsed && typeof parsed.message === "string") {
            const errors = Array.isArray(parsed.errors) && parsed.errors.length
                ? ` (${JSON.stringify(parsed.errors)})`
                : "";
            return `${parsed.message}${errors}`;
        }
    } catch {
        // not JSON — fall through to raw text
    }
    return body.slice(0, 300);
}

function buildGithubErrorMessage(status: number, body: string): string {
    if (status === 401) {
        return "GitHub 登录已失效（401），请重新登录 GitHub 后重试。";
    }
    const detail = parseGithubErrorDetail(body);
    if (status === 403 && /rate limit|abuse/i.test(body)) {
        return `GitHub 触发了速率限制（403），请等待额度重置后再试。${detail}`;
    }
    return `GitHub API ${status}: ${detail}`;
}

function sleep(ms: number) {
    return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

interface GithubRateLimitClassification {
    kind: GithubRateLimitKind;
    resource: string;
}

function classifyGithubRateLimit(
    response: Response,
    body: string,
): GithubRateLimitClassification | null {
    if (response.status === 429) {
        return { kind: "secondary", resource: "core" };
    }
    if (response.status !== 403) return null;

    const resource = response.headers.get("x-ratelimit-resource") || "core";
    // primary 限流最可靠的信号：剩余额度为 0。
    if (response.headers.get("x-ratelimit-remaining") === "0") {
        return { kind: "primary", resource };
    }
    if (response.headers.get("retry-after")) {
        return { kind: "secondary", resource };
    }
    if (/secondary rate limit|abuse/i.test(body)) {
        return { kind: "secondary", resource };
    }
    if (/rate limit/i.test(body)) {
        return { kind: "primary", resource };
    }
    return null;
}

function readGithubRateLimitResetAt(response: Response): number {
    const reset = Number(response.headers.get("x-ratelimit-reset"));
    if (Number.isFinite(reset) && reset > 0) return reset * 1000;
    const retryAfter = Number(response.headers.get("retry-after"));
    if (Number.isFinite(retryAfter) && retryAfter > 0) {
        return Date.now() + retryAfter * 1000;
    }
    return Date.now() + 60_000;
}

function formatGithubResetTime(resetAt: number): string {
    try {
        return new Date(resetAt).toLocaleTimeString("zh-CN", {
            hour: "2-digit",
            minute: "2-digit",
        });
    } catch {
        return new Date(resetAt).toISOString();
    }
}

function retryDelayMs(attempt: number, response?: Response): number {
    const retryAfter = Number(response?.headers.get("retry-after"));
    if (Number.isFinite(retryAfter) && retryAfter > 0) {
        return Math.min(retryAfter * 1000, MAX_RETRY_WAIT_MS);
    }
    const reset = Number(response?.headers.get("x-ratelimit-reset"));
    if (Number.isFinite(reset) && reset > 0) {
        const wait = reset * 1000 - Date.now();
        if (wait > 0) return Math.min(wait + 1000, MAX_RETRY_WAIT_MS);
    }
    return Math.min(800 * 2 ** attempt, 15_000) + Math.random() * 400;
}

/**
 * Fetch against the GitHub API with:
 * - request timeout (AbortController)
 * - auth routing: 显式 auth="read" 时按账号池选读取账号；写请求与身份端点强制主账号
 * - automatic retry with backoff for network errors, 5xx and secondary rate limits
 * - reader rotation when a read account's primary quota is exhausted
 * - typed GithubApiError / GithubRateLimitError carrying the HTTP status
 */
export async function githubFetch<T>(
    url: string,
    init: RequestInit,
    options?: GithubFetchOptions,
): Promise<T> {
    const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const retries = options?.retries ?? DEFAULT_RETRIES;
    const requestedAuth = options?.auth;
    const purpose = resolveGithubAuthPurpose(url, init.method, requestedAuth);
    const needsIdentity = requestedAuth !== undefined;

    let identity: GithubRequestIdentity | null = null;
    const excludedReaders = new Set<string>();
    let rotations = 0;
    const maxRotations = 10;

    if (needsIdentity) {
        identity =
            purpose === "read"
                ? pickGithubReadIdentity({ exclude: excludedReaders })
                : getPrimaryGithubIdentity();
        if (!identity) {
            throw new Error(
                purpose === "read"
                    ? "没有可用的 GitHub 读取账号，且主账号额度不足以承担内容浏览。"
                    : "未登录 GitHub，无法完成该请求。",
            );
        }
    }

    let attempt = 0;
    let lastError: Error | undefined;

    while (true) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        const startedAt = performance.now();
        const method = describeMethod(init);

        const headers = new Headers(init.headers);
        if (!headers.has("Accept")) {
            headers.set("Accept", "application/vnd.github+json");
        }
        if (!headers.has("X-GitHub-Api-Version")) {
            headers.set("X-GitHub-Api-Version", "2022-11-28");
        }
        if (identity) {
            headers.set("Authorization", `Bearer ${identity.token}`);
        }

        let response: Response;
        try {
            if (
                isAbEmbeddedRuntime() &&
                (init.body === undefined ||
                    init.body === null ||
                    typeof init.body === "string")
            ) {
                const headerMap: Record<string, string> = {
                    "User-Agent": "AstroBoxCreatorConsole",
                };
                headers.forEach((value, key) => {
                    headerMap[key] = value;
                });
                const hostRes = await requestHttpViaAbHost(
                    {
                        url,
                        method,
                        headers: headerMap,
                        bodyText:
                            typeof init.body === "string"
                                ? init.body
                                : undefined,
                        responseType: "text",
                    },
                    timeoutMs,
                );
                const noBodyStatus =
                    hostRes.status === 204 ||
                    hostRes.status === 205 ||
                    hostRes.status === 304;
                response = new Response(
                    noBodyStatus ? null : (hostRes.bodyText ?? ""),
                    {
                        status: hostRes.status,
                        headers: hostRes.contentType
                            ? { "content-type": hostRes.contentType }
                            : undefined,
                    },
                );
            } else if (
                options?.onUploadProgress &&
                typeof XMLHttpRequest !== "undefined" &&
                typeof init.body === "string"
            ) {
                response = await sendGithubXhr(
                    proxyGithubUrl(url),
                    method,
                    headers,
                    init.body,
                    controller.signal,
                    options.onUploadProgress,
                );
            } else {
                response = await fetch(proxyGithubUrl(url), {
                    ...init,
                    signal: controller.signal,
                    // GitHub REST API 的 GET 响应带 `Cache-Control: private, max-age=60`，
                    // WebView 会直接命中本地缓存返回 60 秒前的旧数据，导致刚提交的
                    // review/评论重新拉取时看不到（如 NEEDFIX 后状态不刷新）。一律绕过。
                    cache: method === "GET" ? "no-store" : undefined,
                    headers,
                });
            }
        } catch (error) {
            clearTimeout(timer);
            const aborted = (error as Error)?.name === "AbortError";
            lastError = new Error(
                aborted
                    ? `GitHub 请求超时（${Math.round(timeoutMs / 1000)} 秒无响应）。`
                    : "GitHub 网络连接失败，请检查网络。",
            );
            if (attempt < retries) {
                attempt += 1;
                log.warn("github/fetch", `${method} ${url} 网络失败(第 ${attempt} 次)，将重试`, {
                    data: { error, timeoutMs, accountLogin: identity?.login, purpose },
                });
                await sleep(retryDelayMs(attempt));
                continue;
            }
            log.error("github/fetch", `${method} ${url} 网络失败，已达最大重试`, {
                data: {
                    error,
                    attempts: attempt + 1,
                    durationMs: Math.round(performance.now() - startedAt),
                    accountLogin: identity?.login,
                    purpose,
                },
            });
            throw lastError;
        }
        clearTimeout(timer);

        if (identity) {
            applyGithubRateLimitHeaders(identity.login, identity.role, response.headers);
        }

        if (response.ok) {
            log.debug("github/fetch", `${method} ${url} → ${response.status}`, {
                data: {
                    durationMs: Math.round(performance.now() - startedAt),
                    status: response.status,
                    accountLogin: identity?.login,
                    purpose,
                },
            });
            if (response.status === 204) {
                return undefined as T;
            }
            const text = await response.text();
            if (!text) {
                return undefined as T;
            }
            try {
                return JSON.parse(text) as T;
            } catch {
                // 中间代理/网关可能返回非 JSON（如 HTML 错误页）
                log.error("github/fetch", `${method} ${url} 返回非 JSON 响应`, {
                    data: { bodyPreview: text.slice(0, 200), accountLogin: identity?.login },
                });
                throw new Error(
                    `GitHub 返回了无法解析的响应（可能被代理或网关篡改）：${text.slice(0, 120)}`,
                );
            }
        }

        const bodyText = await response.text().catch(() => "");
        const rateLimit = classifyGithubRateLimit(response, bodyText);
        const resetAt = readGithubRateLimitResetAt(response);

        if (response.status === 401) {
            if (identity?.role === "reader" && rotations < maxRotations) {
                markGithubAccountInvalid(identity.login);
                excludedReaders.add(identity.login.trim().toLowerCase());
                const next = pickGithubReadIdentity({ exclude: excludedReaders });
                if (next) {
                    rotations += 1;
                    identity = next;
                    attempt = 0;
                    log.warn("github/fetch", `${method} ${url} 读取账号失效，切换账号重试`, {
                        data: { accountLogin: identity.login, purpose },
                    });
                    continue;
                }
            }
            log.error("github/fetch", `${method} ${url} → HTTP 401`, {
                data: { accountLogin: identity?.login, purpose },
            });
            throw new GithubApiError(response.status, url, bodyText);
        }

        if (rateLimit?.kind === "primary") {
            if (!identity) {
                throw new GithubRateLimitError({
                    status: response.status,
                    url,
                    body: bodyText,
                    message: `GitHub 触发了主额度速率限制，预计 ${formatGithubResetTime(resetAt)} 恢复。`,
                    kind: "primary",
                    resource: rateLimit.resource,
                    resetAt,
                });
            }

            if (identity.role === "reader") {
                markGithubAccountExhausted(identity.login, resetAt);
                excludedReaders.add(identity.login.trim().toLowerCase());

                if (rotations < maxRotations) {
                    const next = pickGithubReadIdentity({ exclude: excludedReaders });
                    if (next) {
                        rotations += 1;
                        identity = next;
                        attempt = 0;
                        log.warn("github/fetch", `${method} ${url} 读取账号额度耗尽，切换账号重试`, {
                            data: { accountLogin: identity.login, resetAt, purpose },
                        });
                        continue;
                    }
                }

                throw new GithubRateLimitError({
                    status: response.status,
                    url,
                    body: bodyText,
                    message: `GitHub 内容读取账号额度已用完，预计 ${formatGithubResetTime(resetAt)} 恢复。主账号额度保留给审核操作。`,
                    kind: "primary",
                    resource: rateLimit.resource,
                    resetAt,
                });
            }

            throw new GithubRateLimitError({
                status: response.status,
                url,
                body: bodyText,
                message: `GitHub 主账号额度已用完，预计 ${formatGithubResetTime(resetAt)} 恢复。期间无法批准、合并或评论。`,
                kind: "primary",
                resource: rateLimit.resource,
                resetAt,
                accountLogin: identity.login,
            });
        }

        if (rateLimit?.kind === "secondary") {
            if (attempt < retries) {
                attempt += 1;
                const delay = retryDelayMs(attempt, response);
                log.warn(
                    "github/fetch",
                    `${method} ${url} → 二级限流(第 ${attempt} 次)，${Math.round(delay / 1000)} 秒后重试`,
                    {
                        data: {
                            status: response.status,
                            accountLogin: identity?.login,
                            purpose,
                        },
                    },
                );
                await sleep(delay);
                continue;
            }
            throw new GithubRateLimitError({
                status: response.status,
                url,
                body: bodyText,
                message: "GitHub 触发了二级速率限制，请稍后再试。",
                kind: "secondary",
                resource: rateLimit.resource,
                resetAt,
                accountLogin: identity?.login,
            });
        }

        if (response.status >= 500 && attempt < retries) {
            attempt += 1;
            lastError = new GithubApiError(response.status, url, bodyText);
            log.warn("github/fetch", `${method} ${url} → HTTP ${response.status}(第 ${attempt} 次)，将重试`, {
                data: {
                    status: response.status,
                    bodyPreview: bodyText.slice(0, 300),
                    accountLogin: identity?.login,
                },
            });
            await sleep(retryDelayMs(attempt, response));
            continue;
        }

        const apiError = new GithubApiError(response.status, url, bodyText);
        log.error("github/fetch", `${method} ${url} → HTTP ${response.status}`, {
            data: {
                status: response.status,
                bodyPreview: bodyText.slice(0, 500),
                attempts: attempt + 1,
                durationMs: Math.round(performance.now() - startedAt),
                accountLogin: identity?.login,
                purpose,
            },
        });
        throw apiError;
    }
}

/**
 * Parse the GitHub API 422 error body to determine if it's "already exists".
 */
function isRepoAlreadyExists422(errorBody: string): boolean {
    try {
        const parsed = JSON.parse(errorBody);
        const errors = parsed.errors;
        if (!Array.isArray(errors)) return false;
        return errors.some(
            (e: any) => e.code === "already_exists" || e.field === "name",
        );
    } catch {
        // If we can't parse, check common patterns in raw text
        return /already.exists|name.*already/i.test(errorBody);
    }
}

/**
 * Repo creation with auto_init lands the initial commit asynchronously.
 * Poll until the default branch ref resolves so follow-up Git Data API
 * calls don't hit a transient 404/409 on a half-initialized repo.
 */
async function waitForInitialCommit(repo: RepoInfo, token: string) {
    for (let attempt = 0; attempt < 6; attempt++) {
        try {
            await getBranchRefSha(repo, repo.branch, token);
            return;
        } catch (error) {
            if (!isGithubStatus(error, 404, 409)) throw error;
        }
        await sleep(800 * (attempt + 1));
    }
    // 初始化提交迟迟未落地也不阻塞：后续上传流程自带空仓库兜底路径
}

export async function createUserRepo(
    repoName: string,
    description: string,
    tokenOverride?: string,
): Promise<RepoInfo> {
    const token = tokenOverride ?? getGithubTokenOrThrow();

    // Validate repo name before calling API
    const nameError = validateRepoName(repoName);
    if (nameError) {
        throw new Error(`仓库名无效：${nameError}`);
    }

    const body = {
        name: repoName,
        description,
        private: false,
        auto_init: true,
    };

    const state = loadAccountState();
    const currentOwner = state.github?.username;
    if (!currentOwner) {
        throw new Error("无法获取当前 GitHub 用户名，请重新登录。");
    }

    let isFreshRepo = true;
    const data = await githubFetch<any>("https://api.github.com/user/repos", {
        method: "POST",
        body: JSON.stringify(body),
        headers: {
            Authorization: `Bearer ${token}`,
        },
    }).catch(async (error) => {
        if (!isGithubStatus(error, 422)) {
            throw error;
        }
        const errorBody = (error as GithubApiError).body;

        // Only treat as "already exists" if the error body confirms it
        if (!isRepoAlreadyExists422(errorBody)) {
            throw new Error(
                `仓库创建被 GitHub 拒绝（422）：${parseGithubErrorDetail(errorBody)}\n` +
                `请检查仓库名 "${repoName}" 是否合法，或更换仓库名重试。`,
            );
        }

        // Repo already exists — fetch it and verify ownership
        const existing = await githubFetch<any>(
            `https://api.github.com/repos/${currentOwner}/${repoName}`,
            {
                headers: { Authorization: `Bearer ${token}` },
            },
        ).catch(() => null);

        if (!existing) {
            throw new Error(
                `仓库 ${currentOwner}/${repoName} 已存在但无法访问。` +
                `可能是私有仓库或权限不足。`,
            );
        }

        if (existing.owner?.login !== currentOwner) {
            throw new Error(
                `仓库名 ${repoName} 已被其他用户 ${existing.owner?.login} 占用，请更换仓库名。`,
            );
        }

        isFreshRepo = false;
        return existing;
    });

    const repo: RepoInfo = {
        owner: data.owner?.login || currentOwner,
        name: data.name,
        branch: data.default_branch || MAIN_RESOURCE_BRANCH,
        htmlUrl: data.html_url,
    };

    if (isFreshRepo) {
        await waitForInitialCommit(repo, token);
    }

    return repo;
}

export interface GithubRepositoryInfo {
    full_name?: string;
    name?: string;
    owner?: { login?: string };
    permissions?: { admin?: boolean };
}

/** 读取当前账号可见的仓库信息，用于删除前校验归属与管理权限。 */
export async function getUserRepository(
    owner: string,
    name: string,
    token: string,
): Promise<GithubRepositoryInfo> {
    return githubFetch<GithubRepositoryInfo>(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`,
        {
            headers: {
                Authorization: `Bearer ${token}`,
                Accept: "application/vnd.github+json",
            },
        },
    );
}

/** 删除仓库。调用方负责校验归属、权限与二次确认。 */
export async function deleteUserRepository(
    fullName: string,
    token: string,
): Promise<void> {
    const encoded = fullName
        .split("/")
        .map((segment) => encodeURIComponent(segment))
        .join("/");
    await githubFetch<unknown>(
        `https://api.github.com/repos/${encoded}`,
        {
            method: "DELETE",
            headers: {
                Authorization: `Bearer ${token}`,
                Accept: "application/vnd.github+json",
            },
        },
    );
}

export function ensureBase64(content: ArrayBuffer | Uint8Array | string) {
    const bytes =
        typeof content === "string"
            ? new TextEncoder().encode(content)
            : content instanceof Uint8Array
              ? content
              : new Uint8Array(content);

    // 分块转换，避免逐字节拼接在大文件上卡死主线程 / 撑爆内存
    const CHUNK = 0x8000;
    const parts: string[] = [];
    for (let i = 0; i < bytes.length; i += CHUNK) {
        const chunk = bytes.subarray(i, i + CHUNK);
        parts.push(String.fromCharCode(...chunk));
    }
    return btoa(parts.join(""));
}

function encodeGitRefName(refName: string) {
    return refName
        .split("/")
        .map((segment) => encodeURIComponent(segment))
        .join("/");
}

async function getBranchRefSha(repo: RepoInfo, branch: string, token: string) {
    const data = await githubFetch<{ object?: { sha?: string } }>(
        `https://api.github.com/repos/${repo.owner}/${repo.name}/git/refs/heads/${encodeGitRefName(branch)}`,
        {
            headers: { Authorization: `Bearer ${token}` },
        },
    );
    const sha = data.object?.sha;
    if (!sha) {
        throw new Error(`无法读取分支 ${repo.owner}/${repo.name}#${branch} 的提交。`);
    }
    return sha;
}

async function getRepositoryDefaultBranch(repo: RepoInfo, token: string) {
    const data = await githubFetch<{ default_branch?: string }>(
        `https://api.github.com/repos/${repo.owner}/${repo.name}`,
        {
            headers: { Authorization: `Bearer ${token}` },
        },
    );
    return data.default_branch?.trim() || MAIN_RESOURCE_BRANCH;
}

export async function ensureMainResourceBranch(repo: RepoInfo, token: string) {
    if (repo.branch !== MAIN_RESOURCE_BRANCH) return;
    let sourceBranch = repo.sourceBranch?.trim();

    try {
        await getBranchRefSha(repo, MAIN_RESOURCE_BRANCH, token);
        return;
    } catch (error) {
        if (!isGithubStatus(error, 404, 409)) {
            throw error;
        }
        sourceBranch ||= await getRepositoryDefaultBranch(repo, token);
        if (sourceBranch === MAIN_RESOURCE_BRANCH) return;
    }

    let sourceSha: string;
    try {
        sourceSha = await getBranchRefSha(repo, sourceBranch, token);
    } catch (error) {
        // 空仓库（连源分支都没有）：交给上传流程的空仓库兜底路径
        if (isGithubStatus(error, 404, 409)) return;
        throw error;
    }
    try {
        await githubFetch<any>(
            `https://api.github.com/repos/${repo.owner}/${repo.name}/git/refs`,
            {
                method: "POST",
                body: JSON.stringify({
                    ref: `refs/heads/${MAIN_RESOURCE_BRANCH}`,
                    sha: sourceSha,
                }),
                headers: {
                    Authorization: `Bearer ${token}`,
                    "Content-Type": "application/json",
                },
            },
        );
    } catch (error) {
        if (isGithubStatus(error, 422)) {
            await getBranchRefSha(repo, MAIN_RESOURCE_BRANCH, token);
            return;
        }
        throw error;
    }
}

export interface UserRepoSummary {
    name: string;
    defaultBranch: string;
    updatedAt: string;
    description: string;
    /** 仓库 topic；/user/repos 不返回，经 Search API 补齐，取不到时为空。 */
    topics: string[];
}

/**
 * 用 Search API 补齐资源仓库的 topic。
 *
 * `/user/repos` 列表端点不返回 topics，逐个查 `/repos/:owner/:repo/topics`
 * 又会产生 N 次请求；这里只筛出带 `astrobox-resource` topic 的仓库，一次
 * 搜索拿到名称与全部 topic。失败时静默返回空表，下拉退回名称前缀判断。
 */
async function fetchResourceRepoTopics(
    username: string,
    token: string,
): Promise<Map<string, string[]>> {
    try {
        const query = encodeURIComponent(
            `user:${username} topic:astrobox-resource`,
        );
        const data = await githubFetch<{
            items?: Array<{ name?: string; topics?: string[] }>;
        }>(
            `https://api.github.com/search/repositories?q=${query}&per_page=100&sort=updated`,
            {
                headers: {
                    Authorization: `Bearer ${token}`,
                    Accept: "application/vnd.github+json",
                },
            },
            { timeoutMs: 10_000, retries: 1 },
        );
        const map = new Map<string, string[]>();
        for (const item of data?.items ?? []) {
            if (!item?.name) continue;
            map.set(item.name, Array.isArray(item.topics) ? item.topics : []);
        }
        return map;
    } catch (error) {
        console.warn("[github] 获取仓库 topic 失败，回退到名称前缀判断", error);
        return new Map();
    }
}

export async function listCurrentUserRepos(
    tokenOverride?: string,
    usernameOverride?: string,
): Promise<UserRepoSummary[]> {
    const token = tokenOverride ?? getGithubTokenOrThrow();
    const [data, topicsByName] = await Promise.all([
        githubFetch<any[]>(
            "https://api.github.com/user/repos?affiliation=owner&per_page=100&sort=pushed",
            {
                headers: { Authorization: `Bearer ${token}` },
            },
        ),
        usernameOverride
            ? fetchResourceRepoTopics(usernameOverride, token)
            : Promise.resolve(new Map<string, string[]>()),
    ]);
    return (data || [])
        .filter((repo) => repo && repo.name)
        .map((repo) => ({
            name: repo.name as string,
            defaultBranch: (repo.default_branch as string) || MAIN_RESOURCE_BRANCH,
            updatedAt: (repo.pushed_at || repo.updated_at || "") as string,
            description: (repo.description as string) || "",
            topics: topicsByName.get(repo.name) ?? [],
        }));
}

export async function getRepoFile(params: {
    repo: RepoInfo;
    path: string;
    tokenOverride?: string;
    ref?: string;
}) {
    const { repo, path, tokenOverride, ref } = params;
    const token = tokenOverride ?? getGithubTokenOrThrow();
    return githubFetch<any>(
        `https://api.github.com/repos/${repo.owner}/${repo.name}/contents/${encodeURIComponent(path)}${ref ? `?ref=${encodeURIComponent(ref)}` : ""}`,
        {
            headers: {
                Authorization: `Bearer ${token}`,
                Accept: "application/vnd.github+json",
            },
        },
    );
}

export async function uploadFileToRepo(
    params: UploadParams & {
        onUploadProgress?: (loaded: number, total: number) => void;
    },
) {
    const { token, repo, path, content, message, sha, branch, onUploadProgress } = params;
    return githubFetch<any>(
        `https://api.github.com/repos/${repo.owner}/${repo.name}/contents/${encodeURIComponent(path)}`,
        {
            method: "PUT",
            body: JSON.stringify({
                message,
                content,
                branch: branch || repo.branch,
                sha,
            }),
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
            },
        },
        { timeoutMs: UPLOAD_TIMEOUT_MS, onUploadProgress },
    );
}

export async function uploadBinaryFile(
    repo: RepoInfo,
    path: string,
    file: File,
    message: string,
    tokenOverride?: string,
    options?: { sha?: string; branch?: string },
) {
    const token = tokenOverride ?? getGithubTokenOrThrow();
    const buffer = await file.arrayBuffer();
    const content = ensureBase64(buffer);
    return uploadFileToRepo({
        token,
        repo,
        path,
        content,
        message,
        sha: options?.sha,
        branch: options?.branch,
    });
}

export async function uploadTextFile(
    repo: RepoInfo,
    path: string,
    text: string,
    message: string,
    tokenOverride?: string,
    options?: { sha?: string; branch?: string },
) {
    const token = tokenOverride ?? getGithubTokenOrThrow();
    const content = ensureBase64(text);
    return uploadFileToRepo({
        token,
        repo,
        path,
        content,
        message,
        sha: options?.sha,
        branch: options?.branch,
    });
}

// --- Git Data API (batch upload) ---

export interface GitBlobRef {
    sha: string;
    path: string;
    mode: "100644";
    type: "blob";
}

/** 小文本可随 tree 一次写入，GitHub 要求 content 和 sha 二选一。 */
type GitTreeEntry =
    | (GitBlobRef & { content?: never })
    | (Omit<GitBlobRef, "sha"> & { content: string; sha?: never });

/**
 * Create a Git blob from base64-encoded content.
 * Returns the blob SHA.
 */
export async function createBlob(
    repo: RepoInfo,
    base64Content: string,
    token: string,
    onUploadProgress?: (loaded: number, total: number) => void,
): Promise<string> {
    try {
        const data = await githubFetch<{ sha: string }>(
            `https://api.github.com/repos/${repo.owner}/${repo.name}/git/blobs`,
            {
                method: "POST",
                body: JSON.stringify({ content: base64Content, encoding: "base64" }),
                headers: {
                    Authorization: `Bearer ${token}`,
                    "Content-Type": "application/json",
                },
            },
            { timeoutMs: UPLOAD_TIMEOUT_MS, onUploadProgress },
        );
        return data.sha;
    } catch (error) {
        throw withGithubContext(
            error,
            `创建 Git blob 失败 (size=${base64Content.length})`,
        );
    }
}

/**
 * Get the current commit SHA and tree SHA for a branch.
 */
export async function getBranchHead(
    repo: RepoInfo,
    token: string,
): Promise<{ commitSha: string; treeSha: string }> {
    try {
        const data = await githubFetch<{
            object: { sha: string };
        }>(
            `https://api.github.com/repos/${repo.owner}/${repo.name}/git/refs/heads/${encodeGitRefName(repo.branch)}`,
            {
                headers: { Authorization: `Bearer ${token}` },
            },
        );
        const commitSha = data.object.sha;

        return { commitSha, treeSha: await getCommitTreeSha(repo, commitSha, token) };
    } catch (error) {
        throw withGithubContext(
            error,
            `获取分支 HEAD 失败 (${repo.owner}/${repo.name}#${repo.branch})`,
        );
    }
}

export async function getCommitTreeSha(repo: RepoInfo, commitSha: string, token: string) {
    const commit = await githubFetch<{ tree: { sha: string } }>(
        `https://api.github.com/repos/${repo.owner}/${repo.name}/git/commits/${commitSha}`,
        { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!commit.tree?.sha) throw new Error("GitHub 未返回提交的文件树。");
    return commit.tree.sha;
}

/** List regular files at the exact tree used as the base for an upload. */
export async function getGitTreeFiles(repo: RepoInfo, treeSha: string, token: string) {
    const data = await githubFetch<{
        tree: Array<{ path: string; type: string; mode: string }>;
        truncated?: boolean;
    }>(`https://api.github.com/repos/${repo.owner}/${repo.name}/git/trees/${treeSha}?recursive=1`, {
        headers: { Authorization: `Bearer ${token}` },
    });
    return {
        paths: new Set(data.tree.filter(({ type, mode }) => type === "blob" && /^100/.test(mode)).map(({ path }) => path)),
        truncated: Boolean(data.truncated),
    };
}

/**
 * Create a new Git tree from a base tree and a list of blob entries.
 */
export async function createTree(
    repo: RepoInfo,
    baseTreeSha: string,
    entries: GitTreeEntry[],
    token: string,
): Promise<string> {
    const body: Record<string, unknown> = { tree: entries };
    // Only include base_tree if provided (empty string means create from scratch)
    if (baseTreeSha) {
        body.base_tree = baseTreeSha;
    }

    try {
        const data = await githubFetch<{ sha: string }>(
            `https://api.github.com/repos/${repo.owner}/${repo.name}/git/trees`,
            {
                method: "POST",
                body: JSON.stringify(body),
                headers: {
                    Authorization: `Bearer ${token}`,
                    "Content-Type": "application/json",
                },
            },
        );
        return data.sha;
    } catch (error) {
        throw withGithubContext(
            error,
            `创建 Git tree 失败 (base_tree=${baseTreeSha || "无"}, entries=${entries.length})`,
        );
    }
}

/**
 * Create a commit pointing to a tree.
 */
export async function createCommit(
    repo: RepoInfo,
    message: string,
    treeSha: string,
    parentCommitSha: string | readonly string[],
    token: string,
): Promise<string> {
    const parents =
        typeof parentCommitSha === "string" ? [parentCommitSha] : [...parentCommitSha];
    try {
        const data = await githubFetch<{ sha: string }>(
            `https://api.github.com/repos/${repo.owner}/${repo.name}/git/commits`,
            {
                method: "POST",
                body: JSON.stringify({
                    message,
                    tree: treeSha,
                    parents,
                }),
                headers: {
                    Authorization: `Bearer ${token}`,
                    "Content-Type": "application/json",
                },
            },
        );
        return data.sha;
    } catch (error) {
        throw withGithubContext(
            error,
            `创建 Git commit 失败 (tree=${treeSha}, parents=${parents.join(",")})`,
        );
    }
}

/**
 * Create an initial commit with no parent (for empty repos).
 */
export async function createInitialCommit(
    repo: RepoInfo,
    message: string,
    treeSha: string,
    token: string,
): Promise<string> {
    try {
        const data = await githubFetch<{ sha: string }>(
            `https://api.github.com/repos/${repo.owner}/${repo.name}/git/commits`,
            {
                method: "POST",
                body: JSON.stringify({
                    message,
                    tree: treeSha,
                    // no parents — this is the root commit
                }),
                headers: {
                    Authorization: `Bearer ${token}`,
                    "Content-Type": "application/json",
                },
            },
        );
        return data.sha;
    } catch (error) {
        throw withGithubContext(error, `创建初始 Git commit 失败 (tree=${treeSha})`);
    }
}

/**
 * Create a branch ref (for repos with no branches yet).
 */
export async function createRef(
    repo: RepoInfo,
    commitSha: string,
    token: string,
): Promise<void> {
    try {
        await githubFetch<any>(
            `https://api.github.com/repos/${repo.owner}/${repo.name}/git/refs`,
            {
                method: "POST",
                body: JSON.stringify({
                    ref: `refs/heads/${repo.branch}`,
                    sha: commitSha,
                }),
                headers: {
                    Authorization: `Bearer ${token}`,
                    "Content-Type": "application/json",
                },
            },
        );
    } catch (error) {
        throw withGithubContext(
            error,
            `创建分支引用失败 (${repo.owner}/${repo.name}#${repo.branch}, commit=${commitSha})`,
        );
    }
}

/**
 * Update a branch ref to point to a new commit.
 * Tries non-force first; falls back to force update on 409/422 (non-fast-forward).
 * If the ref doesn't exist (404), creates it instead.
 */
export async function updateRef(
    repo: RepoInfo,
    commitSha: string,
    token: string,
): Promise<void> {
    const url = `https://api.github.com/repos/${repo.owner}/${repo.name}/git/refs/heads/${encodeGitRefName(repo.branch)}`;
    const headers = {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
    };

    try {
        await githubFetch<any>(url, {
            method: "PATCH",
            body: JSON.stringify({ sha: commitSha, force: false }),
            headers,
        });
    } catch (error) {
        // 404: ref doesn't exist — create it instead
        if (isGithubStatus(error, 404)) {
            await createRef(repo, commitSha, token);
            return;
        }
        // 409/422: non-fast-forward or conflict — retry with force
        if (isGithubStatus(error, 409, 422)) {
            try {
                await githubFetch<any>(url, {
                    method: "PATCH",
                    body: JSON.stringify({ sha: commitSha, force: true }),
                    headers,
                });
                return;
            } catch (forceError) {
                throw withGithubContext(
                    forceError,
                    `更新分支引用失败 (force=true, commit=${commitSha})`,
                );
            }
        }
        throw withGithubContext(
            error,
            `更新分支引用失败 (${repo.owner}/${repo.name}#${repo.branch}, commit=${commitSha})`,
        );
    }
}

/**
 * 只允许 fast-forward 的引用更新，用于直接向默认分支提交合并提交。
 * 与 updateRef 不同，这里绝不允许 force，避免覆盖别人刚推上来的提交；
 * 失败时由调用方重新读取分支 HEAD 后重试。
 */
export async function updateRefFastForward(
    repo: RepoInfo,
    commitSha: string,
    token: string,
): Promise<void> {
    try {
        await githubFetch<any>(
            `https://api.github.com/repos/${repo.owner}/${repo.name}/git/refs/heads/${encodeGitRefName(repo.branch)}`,
            {
                method: "PATCH",
                body: JSON.stringify({ sha: commitSha, force: false }),
                headers: {
                    Authorization: `Bearer ${token}`,
                    "Content-Type": "application/json",
                },
            },
        );
    } catch (error) {
        throw withGithubContext(
            error,
            `更新分支引用失败（禁止 force）(${repo.owner}/${repo.name}#${repo.branch}, commit=${commitSha})`,
        );
    }
}

export async function createPullRequest(payload: PullRequestPayload) {
    const { token, baseOwner, baseRepo, baseBranch, headOwner, headBranch, title, body } =
        payload;

    return githubFetch<any>(
        `https://api.github.com/repos/${baseOwner}/${baseRepo}/pulls`,
        {
            method: "POST",
            body: JSON.stringify({
                title,
                body,
                base: baseBranch,
                head: `${headOwner}:${headBranch}`,
            }),
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
            },
        },
    );
}

export async function setRepoTopics(
    repo: RepoInfo,
    topics: string[],
    token: string,
): Promise<void> {
    await githubFetch<any>(
        `https://api.github.com/repos/${repo.owner}/${repo.name}/topics`,
        {
            method: "PUT",
            body: JSON.stringify({ names: topics }),
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
                Accept: "application/vnd.github+json",
            },
        },
    );
}

export async function setRepoHomepage(
    repo: RepoInfo,
    homepage: string,
    token: string,
): Promise<void> {
    await githubFetch<any>(
        `https://api.github.com/repos/${repo.owner}/${repo.name}`,
        {
            method: "PATCH",
            body: JSON.stringify({ homepage }),
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
                Accept: "application/vnd.github+json",
            },
        },
    );
}
