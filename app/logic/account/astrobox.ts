import axios from "axios";
import Sdk from "casdoor-js-sdk";
import { CASDOOR_CONFIG } from "~/config/casdoor";
import { ASTROBOX_SERVER_CONFIG } from "~/config/abserver";
import { loadLoginMethod } from "~/config/loginMethod";
import { ApiError, isUserBannedError } from "~/api/astrobox/request";
import { notifyAstroboxSessionExpired } from "./session-notice";
import { getSelfUserInfo } from "~/api/astrobox/auth";
import {
    getAstroboxToken,
    getAstroboxRefreshToken,
    logoutAccount,
    setAstroboxAccount,
    type AstroboxAccount,
} from "./store";

export const SDK = new Sdk(CASDOOR_CONFIG);

// SDK used for the in-app "built-in webpage" login: the OAuth callback returns
// to the in-page /callback route instead of the astroboxcc:// deep link.
const WEBVIEW_SDK = new Sdk({ ...CASDOOR_CONFIG, redirectPath: "/callback" });

const isTauri =
    typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

let deepLinkHandlerInstalled = false;

type LoginListener = (state: { phase: string; error?: string }) => void;
const loginListeners = new Set<LoginListener>();

function emit(state: { phase: string; error?: string }) {
    loginListeners.forEach((fn) => {
        try {
            fn(state);
        } catch (err) {
            console.warn("Astrobox login listener threw", err);
        }
    });
}

export function onAstroboxLoginStateChange(listener: LoginListener) {
    loginListeners.add(listener);
    return () => {
        loginListeners.delete(listener);
    };
}

async function handleAuthUrl(rawUrl: string) {
    try {
        const url = new URL(rawUrl);
        const code = url.searchParams.get("code");
        const state = url.searchParams.get("state");
        if (!code || !state) {
            throw new Error("回调 URL 缺少 code 或 state 参数。");
        }

        emit({ phase: "exchanging" });
        const tokenResponse = (await SDK.signin(
            ASTROBOX_SERVER_CONFIG.serverUrl,
            undefined,
            code,
            state,
        )) as { token?: string; refreshToken?: string; error?: string };

        if (!tokenResponse?.token) {
            throw new Error(tokenResponse?.error || "拿不到 token。");
        }

        if (!tokenResponse.refreshToken) {
            console.warn(
                "[astrobox] login response missing refreshToken; automatic token refresh will not be available",
            );
        }

        emit({ phase: "loading-profile" });
        const profile: any = await getSelfUserInfo(tokenResponse.token);
        persistAstroboxAccount(profile, tokenResponse.token, tokenResponse.refreshToken);
        emit({ phase: "success" });

        // Bring app back to foreground when login completes via deep link.
        if (isTauri) {
            try {
                const { getCurrentWindow } = await import(
                    "@tauri-apps/api/window"
                );
                const win = getCurrentWindow();
                await win.show();
                await win.unminimize();
                await win.setFocus();
            } catch (err) {
                console.warn("Failed to focus app window after login", err);
            }
        }

        // Refresh app to pick up the new auth state, mirroring the previous
        // browser-based callback flow.
        window.location.replace("/");
    } catch (error) {
        const message = error instanceof Error ? error.message : "登录失败";
        console.error("Astrobox deep-link login failed", error);
        emit({ phase: "error", error: message });
    }
}

// astroboxcc://open?pr=NNN —— 从 NG 信箱「在 CC 中查看」跳回对应 PR 审核详情。
async function handleOpenUrl(rawUrl: string) {
    try {
        const url = new URL(rawUrl);
        const pr = url.searchParams.get("pr");
        if (pr) {
            window.location.assign(
                `/resreview/detail?pr=${encodeURIComponent(pr)}`,
            );
            if (isTauri) {
                try {
                    const { getCurrentWindow } = await import(
                        "@tauri-apps/api/window"
                    );
                    const win = getCurrentWindow();
                    await win.show();
                    await win.unminimize();
                    await win.setFocus();
                } catch (err) {
                    console.warn("Failed to focus app window after deep link", err);
                }
            }
        }
    } catch (err) {
        console.warn("Failed to handle open deep link", err);
    }
}

async function ensureDeepLinkHandler() {
    if (deepLinkHandlerInstalled || !isTauri) return;
    deepLinkHandlerInstalled = true;
    try {
        const { onOpenUrl, getCurrent } = await import(
            "@tauri-apps/plugin-deep-link"
        );
        const dispatch = (urls: string[]) => {
            for (const url of urls) {
                if (url.startsWith("astroboxcc://auth/callback")) {
                    void handleAuthUrl(url);
                    return;
                }
                if (url.startsWith("astroboxcc://open")) {
                    void handleOpenUrl(url);
                    return;
                }
            }
        };
        await onOpenUrl(dispatch);

        // Cold-start case: app was launched by a deep link.
        const initial = await getCurrent();
        if (initial && initial.length) {
            dispatch(initial);
        }
    } catch (err) {
        console.warn("Failed to install deep-link handler", err);
        deepLinkHandlerInstalled = false;
    }
}

// Install handler at module load so cold-start deep links are not missed.
if (isTauri) {
    void ensureDeepLinkHandler();
}

export async function startAstroboxLogin() {
    // In a regular browser build there is no deep link: always do a same-tab
    // redirect back to /callback, identical to before.
    if (!isTauri) {
        location.href = SDK.getSigninUrl();
        return;
    }

    // Built-in webpage login: open the casdoor page inside the app's own
    // window and let the in-page /callback route finish the exchange.
    // 系统浏览器回不到 astroboxcc://,故「外部登录」必须用内置网页。
    if (loadLoginMethod() === "webview") {
        emit({ phase: "waiting-browser" });
        location.href = WEBVIEW_SDK.getSigninUrl();
        return;
    }

    // Default: deep-link flow — open the system browser and wait for the
    // astroboxcc:// callback to come back into the app.
    await ensureDeepLinkHandler();
    emit({ phase: "waiting-browser" });
    try {
        const { openUrl } = await import("@tauri-apps/plugin-opener");
        await openUrl(SDK.getSigninUrl());
    } catch (err) {
        console.error("Failed to open browser for login", err);
        emit({ phase: "error", error: "无法打开浏览器进行登录。" });
    }
}

export function persistAstroboxAccount(
    profile: any,
    token: string,
    refreshToken?: string,
) {
    const additionalProps = (profile?.additionalProperties ?? {}) as Record<string, unknown>;
    const rawGithub =
        typeof profile?.github === "string"
            ? profile.github.trim()
            : typeof additionalProps.oauth_GitHub_id === "string"
              ? additionalProps.oauth_GitHub_id.trim()
              : "";
    const rawGithubUsername =
        typeof additionalProps.oauth_GitHub_username === "string"
            ? additionalProps.oauth_GitHub_username.trim()
            : rawGithub && !/^\d+$/.test(rawGithub)
              ? rawGithub
              : "";

    const account: AstroboxAccount = {
        avatar: profile?.avatar ?? "",
        name:
            profile?.displayName ||
            profile?.preferred_username ||
            profile?.name ||
            "",
        username:
            profile?.username ||
            profile?.preferred_username ||
            "",
        plan: profile?.vip || profile?.tag || "",
        email: profile?.email ?? "",
        token,
        refreshToken: refreshToken || "",
        roles: Array.isArray(profile?.roles)
            ? profile.roles.filter((role: unknown): role is string => typeof role === "string")
            : [],
        github: rawGithub,
        githubUsername: rawGithubUsername,
        activeSocialBan: profile?.activeSocialBan ?? null,
    };

    setAstroboxAccount(account);
}

export function clearAstroboxAccount() {
    logoutAccount("astrobox");
}

let lastAccountRefreshAt = 0;

// 刷新本地缓存的 AstroBox 账号信息。getSelfUserInfo 会触发服务端
// SyncUserInfoFromCasdoor，从而把 Casdoor 侧的最新绑定（如 GitHub）回填进
// 我们的 MongoDB。传 throttleMs 可在短时间内去重（用于 focus/visibility 等
// 高频触发场景），不传则总是执行（用于首次挂载等明确刷新）。
export async function refreshAstroboxAccount(options?: { throttleMs?: number }) {
    const token = getAstroboxToken();
    const hadSession = Boolean(token);
    if (!token) return false;

    const throttleMs = options?.throttleMs ?? 0;
    if (throttleMs > 0 && Date.now() - lastAccountRefreshAt < throttleMs) {
        return false;
    }
    lastAccountRefreshAt = Date.now();

    try {
        const profile = await getSelfUserInfo();
        // getSelfUserInfo 内部可能触发 token 刷新，持久化时取最新的 token，
        // 同时保留已有的 refresh token。
        persistAstroboxAccount(
            profile,
            getAstroboxToken() ?? token,
            getAstroboxRefreshToken(),
        );
        return true;
    } catch (error) {
        // sendApiRequest 会把 401/403 包装成 ApiError；拦截器已经处理了自动刷新
        // 与登出，这里再做一层兜底。封禁错误保留账号状态，让上层展示封禁原因。
        const isBanned = error instanceof ApiError && isUserBannedError(error.data);

        if (
            !isBanned &&
            error instanceof ApiError &&
            (error.status === 401 || error.status === 403)
        ) {
            if (getAstroboxToken()) clearAstroboxAccount();
            if (hadSession) notifyAstroboxSessionExpired();
        }

        // 失败时放开节流，允许尽快重试
        lastAccountRefreshAt = 0;
        console.warn("Failed to refresh AstroBox account data", error);
        return false;
    }
}
