import { sandbox, sandboxUser } from "~/config/sandbox";
import axios, {
    AxiosError,
    type AxiosProgressEvent,
    type InternalAxiosRequestConfig,
    type ResponseType,
} from "axios";
import {
    ASTROBOX_SERVER_CONFIG,
    subscribeAstroboxServerUrl,
} from "~/config/abserver";
import {
    isAbEmbeddedRuntime,
    refreshAstroboxSessionFromHost,
} from "~/logic/ab-embed-bridge";
import { log } from "~/logic/logging";
import {
    getAstroboxToken,
    getAstroboxRefreshToken,
    setAstroboxTokens,
    logoutAccount,
} from "~/logic/account/store";
import { notifyAstroboxSessionExpired } from "~/logic/account/session-notice";
import { getCcLang, getCcLangTag } from "~/i18n/core";
import { nativeReviewAdapter, shouldUseNativeReviewTransport } from "./native-review-request";

// 统一的接口错误：尽量把服务端返回的真实信息透出来，而不是 axios 默认的
// "Request failed with status code 4xx"。保留 status/response 兼容历史上读
// err.response.data.message 的调用点。
export class ApiError extends Error {
    status?: number;
    response?: unknown;
    data?: unknown;

    constructor(
        message: string,
        options?: { status?: number; response?: unknown; data?: unknown },
    ) {
        super(message);
        this.name = "ApiError";
        this.status = options?.status;
        this.response = options?.response;
        this.data = options?.data;
    }
}

export interface AstroboxTokenPair {
    error?: string;
    token: string;
    refreshToken: string;
}

interface RetryableAxiosRequestConfig extends InternalAxiosRequestConfig {
    _retry?: boolean;
    _autoRefresh?: boolean;
    _startedAt?: number;
}

function extractServerMessage(data: unknown, fallback: string): string {
    if (typeof data === "string" && data.trim()) return data.trim();

    if (data && typeof data === "object") {
        const obj = data as Record<string, unknown>;
        for (const key of ["message", "error", "reason", "msg", "detail"]) {
            const value = obj[key];
            if (typeof value === "string" && value.trim()) return value.trim();
        }
    }

    return fallback;
}

export function isUserBannedError(data: unknown): boolean {
    return (
        data !== null &&
        typeof data === "object" &&
        (data as Record<string, unknown>).error === "user-banned"
    );
}

type RefreshResult = "success" | "invalid" | "transient";

let refreshPromise: Promise<RefreshResult> | null = null;
let refreshQueue: Array<{
    resolve: (value: unknown) => void;
    reject: (reason?: unknown) => void;
    config: RetryableAxiosRequestConfig;
}> = [];

async function refreshAstroboxToken(refreshToken: string): Promise<AstroboxTokenPair> {
    const url = new URL(
        "auth/refresh_token",
        ASTROBOX_SERVER_CONFIG.serverUrl,
    ).toString();
    const { data } = await axios.post<AstroboxTokenPair>(
        url,
        { refreshToken },
        { timeout: 10_000 },
    );
    return data;
}

function classifyRefreshFailure(error: unknown): "invalid" | "transient" {
    if (!axios.isAxiosError(error)) {
        // 非 axios 错误（如异常 JSON）无法确认 refresh token 是否失效，先按 transient 处理。
        return "transient";
    }

    // 没有响应对象说明是网络层错误（超时、断网等），不把用户登出。
    if (!error.response) {
        return "transient";
    }

    // 服务端临时故障（5xx）或限流/超时也不应直接登出用户。
    const status = error.response.status;
    if (status >= 500 && status < 600) {
        return "transient";
    }
    if (status === 408 || status === 429) {
        return "transient";
    }

    return "invalid";
}

async function performTokenRefresh(): Promise<RefreshResult> {
    const refreshToken = getAstroboxRefreshToken();
    if (!refreshToken) {
        // 嵌入 AstroBox 客户端时由宿主保管 refreshToken，委托宿主静默续期并同步新 token
        if (isAbEmbeddedRuntime()) {
            const refreshed = await refreshAstroboxSessionFromHost();
            return refreshed ? "success" : "invalid";
        }
        return "invalid";
    }

    try {
        const result = await refreshAstroboxToken(refreshToken);
        if (result.error || !result.token) {
            return "invalid";
        }
        setAstroboxTokens(result.token, result.refreshToken || refreshToken);
        return "success";
    } catch (error) {
        console.warn("[astrobox] refresh token failed", error);
        return classifyRefreshFailure(error);
    }
}

async function refreshAccessToken(): Promise<RefreshResult> {
    if (!refreshPromise) {
        refreshPromise = performTokenRefresh().finally(() => {
            refreshPromise = null;
        });
    }
    return refreshPromise;
}

function processRefreshQueue(result: RefreshResult) {
    const queue = refreshQueue;
    refreshQueue = [];

    if (result === "invalid") {
        const hadSession = Boolean(getAstroboxToken() || getAstroboxRefreshToken());
        logoutAccount("astrobox");
        if (hadSession) notifyAstroboxSessionExpired();
        queue.forEach(({ reject }) => {
            reject(
                new ApiError("登录已过期，请重新登录", {
                    status: 401,
                }),
            );
        });
        return;
    }

    if (result === "transient") {
        queue.forEach(({ reject }) => {
            reject(
                new ApiError("网络异常，刷新登录状态失败，请稍后重试", {
                    status: 503,
                }),
            );
        });
        return;
    }

    const newToken = getAstroboxToken();
    queue.forEach(({ resolve, reject, config }) => {
        if (newToken) {
            config.headers["X-ASTROBOX-TOKEN"] = newToken;
        }
        astroboxApi.request(config).then(resolve).catch(reject);
    });
}

/**
 * Axios 默认的 transformRequest 会对 ArrayBufferView（如 Uint8Array.subarray()）
 * 直接返回 `data.buffer`，忽略 `byteOffset` 与 `byteLength`，从而把整块底层缓冲区发出去。
 * 统一将带偏移或裁剪的二进制视图收口为等长的独立 ArrayBuffer。
 */
export function normalizeBinaryRequestBody<T>(data: T): T | ArrayBuffer {
    if (
        ArrayBuffer.isView(data) &&
        !(typeof Buffer !== "undefined" && Buffer.isBuffer(data)) &&
        (!(data.buffer instanceof ArrayBuffer) ||
            data.byteOffset !== 0 ||
            data.byteLength !== data.buffer.byteLength)
    ) {
        return new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice().buffer;
    }
    return data;
}

const astroboxApi = axios.create({
    baseURL: ASTROBOX_SERVER_CONFIG.serverUrl,
});

subscribeAstroboxServerUrl((nextUrl) => {
    astroboxApi.defaults.baseURL = nextUrl;
});

// 请求耗时统计：所有请求记录开始时间，并始终跟随当前所选服务节点。
astroboxApi.interceptors.request.use((config) => {
    config.data = normalizeBinaryRequestBody(config.data);
    const path = "/" + (config.url ?? "").replace(/^\/+/, "");
    const isolated = sandbox && path !== "/sandbox/access" && !path.startsWith("/auth/");
    if (isolated) {
        if (!sandboxUser || !getAstroboxToken()) throw new Error("请重新进入测试环境");
        config.headers["X-ASTROBOX-SANDBOX-USER"] = encodeURIComponent(sandboxUser);
    }
    config.baseURL = ASTROBOX_SERVER_CONFIG.serverUrl + (isolated ? "/sandbox" : "");
    (config as RetryableAxiosRequestConfig)._startedAt = Date.now();
    return config;
});

// 网络层自动留痕（行业规范：request/response 元数据统一在中间件层记录）：
// 成功记 debug，失败一律 warn；401/403 的自动续期由下方拦截器处理，
// 重试成功也会留下 WARN 轨迹。错误体只提取简短消息，避免敏感内容入日志。
astroboxApi.interceptors.response.use(
    (response) => {
        const config = response.config as RetryableAxiosRequestConfig;
        const startedAt = config._startedAt;
        log.debug("api/astrobox", `${(config.method ?? "get").toUpperCase()} ${config.url} → ${response.status}`, {
            data: {
                status: response.status,
                durationMs: startedAt ? Date.now() - startedAt : undefined,
            },
        });
        return response;
    },
    (error: AxiosError) => {
        const config = error.config as RetryableAxiosRequestConfig | undefined;
        const status = error.response?.status;
        const method = (config?.method ?? "get").toUpperCase();
        const url = config?.url ?? "?";
        let serverMessage: string | undefined;
        try {
            const data = error.response?.data;
            if (data && typeof data === "object") {
                const obj = data as Record<string, unknown>;
                if (typeof obj.message === "string") serverMessage = obj.message.slice(0, 200);
                else if (typeof obj.error === "string") serverMessage = obj.error.slice(0, 200);
            }
        } catch {
            /* 错误体解析失败不影响主流程 */
        }
        log.warn(
            "api/astrobox",
            `${method} ${url} → ${status ? `HTTP ${status}` : "网络错误"}`,
            {
                data: {
                    status,
                    serverMessage,
                    durationMs: config?._startedAt
                        ? Date.now() - config._startedAt
                        : undefined,
                },
            },
        );
        return Promise.reject(error);
    },
);

astroboxApi.interceptors.request.use((config) => {
    // sendApiRequest 会把显式 token 或当前存储 token 直接放到 headers 里；
    // 这里只兜底处理那些不走 sendApiRequest 而直接用 astroboxApi 的请求。
    const storedToken = getAstroboxToken();
    if (!config.headers["X-ASTROBOX-TOKEN"] && storedToken) {
        config.headers["X-ASTROBOX-TOKEN"] = storedToken;
    }
    if (!config.headers["Accept-Language"]) {
        config.headers["Accept-Language"] = getCcLangTag(getCcLang());
    }
    return config;
});

astroboxApi.interceptors.response.use(
    (response) => response,
    async (error: AxiosError) => {
        const originalConfig = error.config as RetryableAxiosRequestConfig | undefined;
        if (!originalConfig) {
            return Promise.reject(error);
        }

        const status = error.response?.status;
        // 服务端对过期/无效 token 返回 403（并带文字提示），封禁返回 403 JSON。
        // 401/403 且非封禁时，尝试用 refresh token 续期。
        if (status !== 401 && status !== 403) {
            return Promise.reject(error);
        }

        const responseData = error.response?.data;
        const code = (responseData as { error?: unknown } | undefined)?.error;
        if (typeof code === "string" && code.startsWith("sandbox_")) {
            if (sandbox && code !== "sandbox_unavailable") window.dispatchEvent(new Event("abcc-sandbox-denied"));
            return Promise.reject(error);
        }
        if (isUserBannedError(responseData)) {
            return Promise.reject(error);
        }

        // 只有 sendApiRequest 未显式传入 token 的请求才自动续期；
        // 显式传入其他 token 的请求（如登录流程）由调用方自己处理。
        if (!originalConfig._autoRefresh) {
            return Promise.reject(error);
        }

        if (originalConfig._retry) {
            return Promise.reject(error);
        }
        originalConfig._retry = true;

        return new Promise((resolve, reject) => {
            refreshQueue.push({ resolve, reject, config: originalConfig });

            if (!refreshPromise) {
                refreshAccessToken()
                    .then((result) => {
                        processRefreshQueue(result);
                    })
                    .catch((err) => {
                        processRefreshQueue(classifyRefreshFailure(err));
                    });
            }
        });
    },
);

export interface SendApiRequestOptions {
    headers?: Record<string, string>;
    responseType?: ResponseType;
    timeout?: number;
    signal?: AbortSignal;
    onUploadProgress?: (event: AxiosProgressEvent) => void;
    onDownloadProgress?: (event: AxiosProgressEvent) => void;
}

export async function sendApiRequest<T>(
    url: string,
    method: string,
    token?: string,
    data?: any,
    options?: SendApiRequestOptions,
): Promise<T> {
    const authToken = token || getAstroboxToken();
    const headers: Record<string, string> = {
        ...(options?.headers ?? {}),
    };
    if (authToken) {
        headers["X-ASTROBOX-TOKEN"] = authToken;
    }

    try {
        const response = await astroboxApi.request<T>({
            url,
            method,
            data,
            headers,
            ...(options?.responseType ? { responseType: options.responseType } : {}),
            ...(options?.timeout !== undefined ? { timeout: options.timeout } : {}),
            ...(options?.signal ? { signal: options.signal } : {}),
            ...(options?.onUploadProgress ? { onUploadProgress: options.onUploadProgress } : {}),
            ...(options?.onDownloadProgress ? { onDownloadProgress: options.onDownloadProgress } : {}),
            ...(!sandbox && shouldUseNativeReviewTransport(url) ? { adapter: nativeReviewAdapter } : {}),
            _autoRefresh: token === undefined,
        } as RetryableAxiosRequestConfig);

        return response.data;
    } catch (error) {
        if (axios.isAxiosError(error)) {
            const status = error.response?.status;
            const fallback = status
                ? `请求失败（HTTP ${status}）`
                : error.message || "请求失败";
            const message = status === 413 && url.startsWith("/admin/review/")
                ? "审核素材请求体过大（HTTP 413），请减少素材后重试"
                : extractServerMessage(error.response?.data, fallback);

            throw new ApiError(message, {
                status,
                response: error.response,
                data: error.response?.data,
            });
        }

        throw error;
    }
}
