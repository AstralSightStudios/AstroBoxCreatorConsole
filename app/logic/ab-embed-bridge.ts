import { useEffect, useSyncExternalStore } from "react";
import {
  logoutAccount,
  upsertAstroboxAccountFromHost,
} from "~/logic/account/store";
import {
  setAstroboxServerUrl,
  type AstroboxServerNodeId,
} from "~/config/abserver";

export const AB_BRIDGE_CHANNEL = "ab-cc-bridge" as const;
export const AB_BRIDGE_VERSION = 1 as const;

export interface AbHostContext {
  appVersion: string;
  platform: "ios" | "android" | "macos" | "windows" | "linux" | "web";
  isMobileViewport: boolean;
  appearance: "light" | "dark";
  locale: string;
  accountSource?: AstroboxServerNodeId;
  apiBaseUrl?: string;
  hideAfdian?: boolean;
  hasHostTitlebar?: boolean;
  safeAreaInsets: {
    top: number;
    bottom: number;
    left: number;
    right: number;
  };
  initialPath?: string;
}

export interface AbHostSessionPayload {
  authenticated: boolean;
  userId?: string | null;
  name?: string | null;
  username?: string | null;
  email?: string | null;
  plan?: string | null;
  githubUsername?: string | null;
  avatar?: string | null;
  token: string | null;
  accountSource?: AstroboxServerNodeId;
  apiBaseUrl?: string;
}

export interface AbEmbedState {
  embedded: boolean;
  connected: boolean;
  hostContext: AbHostContext | null;
  hostGithubUsername: string | null;
}

export function isAbEmbeddedRuntime(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get("ab_embed") === "1") return true;
    return window.parent !== window;
  } catch {
    return false;
  }
}

let state: AbEmbedState = {
  embedded: isAbEmbeddedRuntime(),
  connected: false,
  hostContext: null,
  hostGithubUsername: null,
};

const listeners = new Set<() => void>();
const pendingInvokes = new Map<
  string,
  {
    resolve: (data: unknown) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }
>();

let bridgeInstalled = false;

function notify() {
  for (const listener of listeners) listener();
}

function setState(patch: Partial<AbEmbedState>) {
  state = { ...state, ...patch };
  notify();
}

/** 嵌入 AstroBox 客户端内使用时隐藏全部爱发电功能（账号登录、收入、私信、自动回复与补单）。 */
export function shouldHideAfdianInEmbed(current: AbEmbedState = state): boolean {
  if (!current.embedded) return false;
  return current.hostContext?.hideAfdian !== false;
}

function postToParent(payload: unknown) {
  if (typeof window === "undefined" || window.parent === window) return;
  window.parent.postMessage(payload, "*");
}

export function invokeAbHostCommand<T = unknown>(
  cmd: string,
  args?: Record<string, unknown>,
  timeoutMs = 15_000,
): Promise<T> {
  if (!state.embedded || typeof window === "undefined" || window.parent === window) {
    return Promise.reject(new Error("Not running inside AstroBox host"));
  }
  const id = `cc-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingInvokes.delete(id);
      reject(new Error(`Host IPC timeout: ${cmd}`));
    }, timeoutMs);
    pendingInvokes.set(id, {
      resolve: (data) => resolve(data as T),
      reject,
      timer,
    });
    postToParent({
      channel: AB_BRIDGE_CHANNEL,
      version: AB_BRIDGE_VERSION,
      kind: "invoke",
      id,
      cmd,
      args,
    });
  });
}

export interface AbHostHttpRequest {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  bodyText?: string;
  bodyJson?: unknown;
  responseType?: "text" | "bytes";
}

export interface AbHostHttpResponse {
  status: number;
  ok: boolean;
  finalUrl: string;
  contentType?: string;
  bodyText?: string;
  bodyBase64?: string;
}

let customBackHandler: (() => boolean) | null = null;

/** 允许 React Router 根组件接管宿主返回按键/标题栏返回按钮。返回 true 表示页面内已消费。 */
export function registerAbBackHandler(handler: () => boolean): () => void {
  customBackHandler = handler;
  return () => {
    if (customBackHandler === handler) {
      customBackHandler = null;
    }
  };
}

export function requestHttpViaAbHost(
  request: AbHostHttpRequest,
  timeoutMs = 30_000,
): Promise<AbHostHttpResponse> {
  return invokeAbHostCommand<AbHostHttpResponse>(
    "cc_http_request",
    {
      url: request.url,
      method: request.method ?? "GET",
      headers: request.headers,
      bodyText: request.bodyText,
      bodyJson: request.bodyJson,
      responseType: request.responseType ?? "text",
    },
    timeoutMs,
  );
}

export async function openExternalUrlViaAbHost(url: string): Promise<boolean> {
  if (!state.embedded) return false;
  try {
    await invokeAbHostCommand("cc_open_external_url", { url }, 10_000);
    return true;
  } catch {
    return false;
  }
}

export async function copyTextViaAbHost(text: string): Promise<boolean> {
  if (!state.embedded) return false;
  try {
    await invokeAbHostCommand("cc_copy_text", { text }, 10_000);
    return true;
  } catch {
    return false;
  }
}

export function notifyAbHostRouteChanged(payload: {
  path: string;
  title?: string;
  canGoBack: boolean;
}) {
  if (!state.embedded) return;
  postToParent({
    channel: AB_BRIDGE_CHANNEL,
    version: AB_BRIDGE_VERSION,
    kind: "event",
    event: "cc:route_changed",
    payload,
  });
}

export function closeToAbHost() {
  postToParent({
    channel: AB_BRIDGE_CHANNEL,
    version: AB_BRIDGE_VERSION,
    kind: "event",
    event: "cc:close",
  });
}

export function navigateAbHostApp(path: string, props?: Record<string, unknown>) {
  postToParent({
    channel: AB_BRIDGE_CHANNEL,
    version: AB_BRIDGE_VERSION,
    kind: "event",
    event: "cc:navigate_app",
    payload: { path, props },
  });
}

export async function syncSessionFromAbHost(forceRefresh = false): Promise<boolean> {
  if (!state.embedded) return false;
  try {
    const session = await invokeAbHostCommand<AbHostSessionPayload>(
      "cc_auth_get_session",
      forceRefresh ? { forceRefresh: true } : undefined,
    );
    if (session?.apiBaseUrl) {
      setAstroboxServerUrl(session.apiBaseUrl, { persist: false });
    }
    setState({
      hostGithubUsername: session?.githubUsername?.trim() || null,
    });
    if (session?.authenticated && session.token) {
      upsertAstroboxAccountFromHost({
        token: session.token,
        name: session.name,
        username: session.username,
        email: session.email,
        avatar: session.avatar,
        plan: session.plan,
      });
      void import("~/logic/account/astrobox").then(({ refreshAstroboxAccount }) =>
        refreshAstroboxAccount({ throttleMs: 0 }),
      );
      return true;
    }
    if (session && !session.authenticated) {
      logoutAccount("astrobox");
    }
    return false;
  } catch {
    return false;
  }
}

/** 供 API 层在 401/403 时委托 AstroBox 宿主静默续期 token。 */
export async function refreshAstroboxSessionFromHost(): Promise<boolean> {
  return syncSessionFromAbHost(true);
}

export function installAbEmbedBridge() {
  if (bridgeInstalled || typeof window === "undefined") return;
  bridgeInstalled = true;
  if (!state.embedded) return;

  window.addEventListener("message", (event: MessageEvent) => {
    const data = event.data;
    if (!data || typeof data !== "object") return;
    if (
      (data as { channel?: unknown }).channel !== AB_BRIDGE_CHANNEL ||
      (data as { version?: unknown }).version !== AB_BRIDGE_VERSION
    ) {
      return;
    }

    const kind = (data as { kind?: unknown }).kind;
    if (kind === "response") {
      const id = String((data as { id?: unknown }).id ?? "");
      const pending = pendingInvokes.get(id);
      if (!pending) return;
      clearTimeout(pending.timer);
      pendingInvokes.delete(id);
      if ((data as { ok?: unknown }).ok) {
        pending.resolve((data as { data?: unknown }).data);
      } else {
        const err = (data as { error?: { message?: string } }).error;
        pending.reject(new Error(err?.message || "Host IPC error"));
      }
      return;
    }

    if (kind === "event") {
      const name = (data as { event?: unknown }).event;
      const payload = (data as { payload?: unknown }).payload;
      if (name === "host:ready" || name === "host:context_changed") {
        const hostContext = (payload as AbHostContext) ?? null;
        if (hostContext?.apiBaseUrl) {
          setAstroboxServerUrl(hostContext.apiBaseUrl, { persist: false });
        }
        setState({
          embedded: true,
          connected: true,
          hostContext,
        });
        void syncSessionFromAbHost(false);
        return;
      }
      if (name === "host:back_pressed") {
        let handled = false;
        if (customBackHandler) {
          try {
            handled = customBackHandler();
          } catch {
            handled = false;
          }
        } else {
          const idx =
            typeof window.history.state === "object" &&
            window.history.state !== null &&
            typeof (window.history.state as { idx?: unknown }).idx === "number"
              ? (window.history.state as { idx: number }).idx
              : 0;
          handled = idx > 0;
          if (handled) {
            window.history.back();
          }
        }
        postToParent({
          channel: AB_BRIDGE_CHANNEL,
          version: AB_BRIDGE_VERSION,
          kind: "event",
          event: "cc:back_handled",
          payload: { handled },
        });
      }
    }
  });

  postToParent({
    channel: AB_BRIDGE_CHANNEL,
    version: AB_BRIDGE_VERSION,
    kind: "event",
    event: "cc:ready",
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): AbEmbedState {
  return state;
}

export function useAbEmbedState(): AbEmbedState {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  useEffect(() => {
    installAbEmbedBridge();
  }, []);
  return snapshot;
}
