import { useEffect, useSyncExternalStore } from "react";
import {
  logoutAccount,
  reloadAccountStateFromStorage,
  upsertAstroboxAccountFromHost,
} from "~/logic/account/store";
import {
  setAstroboxServerUrl,
  type AstroboxServerNodeId,
} from "~/config/abserver";
import { syncCcHostLocale } from "~/i18n/core";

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
  persistedStorage?: Record<string, string>;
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
  githubId?: string | null;
  githubUsername?: string | null;
  avatar?: string | null;
  token: string | null;
  accountSource?: AstroboxServerNodeId;
  apiBaseUrl?: string;
}

export interface AbEmbedState {
  embedded: boolean;
  connected: boolean;
  /** 宿主持久化存储与账号会话是否已完成首次水合（防止重启首帧被误踢到 /welcome） */
  sessionReady: boolean;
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

const initialEmbedded = isAbEmbeddedRuntime();
let state: AbEmbedState = {
  embedded: initialEmbedded,
  connected: false,
  sessionReady: !initialEmbedded,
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

// ---------------------------------------------------------------------------
// 宿主持久化存储桥接（解决 iOS/macOS WKWebView 跨源 iframe 重启丢失 localStorage）
// ---------------------------------------------------------------------------

let storageBridgeInstalled = false;
let hydratingFromHost = false;
let storageWriteChain: Promise<unknown> = Promise.resolve();
let nativeSetItem: ((key: string, value: string) => void) | null = null;
let nativeRemoveItem: ((key: string) => void) | null = null;

function enqueueHostStorageWrite(patch: {
  set?: Record<string, string>;
  remove?: string[];
  clear?: boolean;
}) {
  if (!state.embedded || hydratingFromHost) return;
  const run = invokeAbHostCommand("cc_storage_write", patch, 10_000).catch(
    () => undefined,
  );
  storageWriteChain = storageWriteChain.then(() => run, () => run);
}

/** 等待所有待落盘的 localStorage 写操作已由宿主写入 AppData（reload 前调用）。 */
export async function flushAbHostStorage(): Promise<void> {
  if (!state.embedded) return;
  try {
    await storageWriteChain;
  } catch {
    // ignore
  }
}

/**
 * 拦截嵌入模式下的 window.localStorage 写入，透明同步到 AstroBox 宿主 AppData。
 * 这样 GitHub 登录、读取账号、缩放比例、日志级别等所有偏好重启后都会保留。
 */
export function installAbStorageBridge(): void {
  if (storageBridgeInstalled || typeof window === "undefined") return;
  if (!state.embedded) return;
  storageBridgeInstalled = true;

  try {
    const proto = Storage.prototype;
    const origSet = proto.setItem;
    const origRemove = proto.removeItem;
    const origClear = proto.clear;
    nativeSetItem = (k, v) => origSet.call(window.localStorage, k, v);
    nativeRemoveItem = (k) => origRemove.call(window.localStorage, k);

    proto.setItem = function setItemPatched(key: string, value: string) {
      origSet.call(this, key, value);
      if (this === window.localStorage && !hydratingFromHost) {
        enqueueHostStorageWrite({ set: { [String(key)]: String(value) } });
      }
    };

    proto.removeItem = function removeItemPatched(key: string) {
      origRemove.call(this, key);
      if (this === window.localStorage && !hydratingFromHost) {
        enqueueHostStorageWrite({ remove: [String(key)] });
      }
    };

    proto.clear = function clearPatched() {
      origClear.call(this);
      if (this === window.localStorage && !hydratingFromHost) {
        enqueueHostStorageWrite({ clear: true });
      }
    };
  } catch {
    // 某些受限环境可能禁止覆盖 Storage.prototype，忽略即可
  }
}

function hydrateStorageFromHost(entries: Record<string, string> | undefined) {
  if (!entries || typeof window === "undefined") return;
  const keys = Object.keys(entries);
  if (keys.length === 0) return;

  hydratingFromHost = true;
  try {
    for (const [key, value] of Object.entries(entries)) {
      if (typeof value !== "string") continue;
      let nextValue = value;
      // 合并 ACCOUNT_STATE_V2：保留持久化的 github / githubReaders，同时不丢弃刚同步的宿主 astrobox 会话
      if (key === "ACCOUNT_STATE_V2") {
        try {
          const currentRaw = window.localStorage.getItem(key);
          if (currentRaw) {
            const currentParsed = JSON.parse(currentRaw) as Record<string, unknown>;
            const hostParsed = JSON.parse(value) as Record<string, unknown>;
            const merged = {
              ...hostParsed,
              ...(currentParsed.astrobox ? { astrobox: currentParsed.astrobox } : {}),
              ...(hostParsed.github
                ? { github: hostParsed.github }
                : currentParsed.github
                  ? { github: currentParsed.github }
                  : {}),
              ...(Array.isArray(hostParsed.githubReaders) && hostParsed.githubReaders.length > 0
                ? { githubReaders: hostParsed.githubReaders }
                : currentParsed.githubReaders
                  ? { githubReaders: currentParsed.githubReaders }
                  : {}),
            };
            nextValue = JSON.stringify(merged);
          }
        } catch {
          // 保持宿主的原始值
        }
      }
      if (nativeSetItem) {
        nativeSetItem(key, nextValue);
      } else {
        window.localStorage.setItem(key, nextValue);
      }
    }
  } finally {
    hydratingFromHost = false;
  }

  // 触发各模块 useSyncExternalStore 监听的 storage 事件并刷新账号缓存
  reloadAccountStateFromStorage();
  for (const key of keys) {
    try {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key,
          newValue: window.localStorage.getItem(key),
        }),
      );
    } catch {
      try {
        window.dispatchEvent(new Event("storage"));
      } catch {
        // ignore
      }
      break;
    }
  }
}

export function clearNativeStorageKey(key: string) {
  if (nativeRemoveItem) nativeRemoveItem(key);
  else if (typeof window !== "undefined") window.localStorage.removeItem(key);
}

// ---------------------------------------------------------------------------
// 宿主日志桥接（落盘 AppData + 打包导出/系统分享 .tar.gz）
// ---------------------------------------------------------------------------

export interface AbHostLogFileEntry {
  name: string;
  content: string;
}

export interface AbHostLogsBundleData {
  daily: AbHostLogFileEntry[];
  resource: AbHostLogFileEntry[];
}

export async function appendLogsToAbHost(
  channel: "global" | "resource",
  lines: string[],
  fileName?: string,
): Promise<void> {
  if (!state.embedded || lines.length === 0) return;
  await invokeAbHostCommand(
    "cc_log_append",
    {
      channel,
      ...(fileName ? { fileName } : {}),
      lines,
    },
    10_000,
  ).catch(() => undefined);
}

export function readAllLogsFromAbHost(): Promise<AbHostLogsBundleData> {
  return invokeAbHostCommand<AbHostLogsBundleData>("cc_log_read_all", undefined, 20_000);
}

export async function openLogDirViaAbHost(): Promise<{ path: string }> {
  return invokeAbHostCommand<{ path: string }>("cc_open_log_dir", undefined, 10_000);
}

export function exportLogBundleViaAbHost(payload: {
  fileName: string;
  mimeType: string;
  dataBase64: string;
  mode: "save" | "share";
}): Promise<{
  savedPath?: string;
  fileSize?: number;
  shared?: boolean;
  canceled?: boolean;
}> {
  return invokeAbHostCommand("cc_export_log_bundle", payload, 60_000);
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
      hostGithubUsername:
        session?.githubUsername?.trim() ||
        session?.githubId?.trim() ||
        null,
    });
    if (session?.authenticated && session.token) {
      upsertAstroboxAccountFromHost({
        token: session.token,
        name: session.name,
        username: session.username,
        email: session.email,
        avatar: session.avatar,
        plan: session.plan,
        githubId: session.githubId,
        githubUsername: session.githubUsername,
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
        if (name === "host:ready" && hostContext?.persistedStorage) {
          hydrateStorageFromHost(hostContext.persistedStorage);
        }
        if (hostContext?.apiBaseUrl) {
          setAstroboxServerUrl(hostContext.apiBaseUrl, { persist: false });
        }
        if (hostContext?.locale) {
          syncCcHostLocale(hostContext.locale);
        }
        setState({
          embedded: true,
          connected: true,
          hostContext,
        });
        void syncSessionFromAbHost(false).finally(() => {
          void import("~/logic/account/github")
            .then(({ ensurePrimaryGithubIdentity }) => ensurePrimaryGithubIdentity())
            .catch(() => undefined)
            .finally(() => {
              setState({ sessionReady: true });
            });
        });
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

  // 兜底超时：若宿主异常未发 host:ready，最多等待 3 秒后放行页面渲染，避免无限白屏
  setTimeout(() => {
    if (!state.sessionReady) {
      setState({ sessionReady: true });
    }
  }, 3000);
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
