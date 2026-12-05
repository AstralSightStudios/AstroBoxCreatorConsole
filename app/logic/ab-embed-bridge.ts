import { useEffect, useSyncExternalStore } from "react";
import { getAstroboxToken } from "~/logic/account/store";
import { clearAstroboxAccount, persistAstroboxAccount } from "~/logic/account/astrobox";
import { getSelfUserInfo } from "~/api/astrobox/auth";
import { setEmbeddedApiBase } from "~/config/abserver";

export const AB_BRIDGE_CHANNEL = "ab-cc-bridge" as const;
export const AB_BRIDGE_VERSION = 1 as const;

export interface AbHostContext {
  appVersion: string;
  platform: "ios" | "android" | "macos" | "windows" | "linux" | "web";
  isMobileViewport: boolean;
  appearance: "light" | "dark";
  locale: string;
  safeAreaInsets: {
    top: number;
    bottom: number;
    left: number;
    right: number;
  };
  initialPath?: string;
  apiBaseUrl?: string;
}

export interface AbEmbedState {
  embedded: boolean;
  connected: boolean;
  hostContext: AbHostContext | null;
}

function detectEmbeddedRuntime(): boolean {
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
  embedded: detectEmbeddedRuntime(),
  connected: false,
  hostContext: null,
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

export function reportAbRoute(title?: string) {
  postToParent({
    channel: AB_BRIDGE_CHANNEL,
    version: AB_BRIDGE_VERSION,
    kind: "event",
    event: "cc:route_changed",
    payload: { title },
  });
}

let sessionRevision = 0;
let importedToken: string | null = null;
async function syncSessionFromAbHost() {
  const revision = ++sessionRevision;
  try {
    const session = await invokeAbHostCommand<{
      authenticated: boolean;
      token: string | null;
    }>("cc_auth_get_session");
    if (revision !== sessionRevision) return;
    if (!session.authenticated || !session.token) {
      if (importedToken && getAstroboxToken() === importedToken) clearAstroboxAccount();
      importedToken = null;
      return;
    }
    if (session.token === getAstroboxToken()) {
      importedToken = session.token;
      return;
    }
    const profile = await getSelfUserInfo(session.token);
    if (revision !== sessionRevision) return;
    persistAstroboxAccount(profile, session.token);
    importedToken = session.token;
  } catch {
    // 控制台仍允许通过账号引导完成登录。
  }
}

export function installAbEmbedBridge() {
  if (bridgeInstalled || typeof window === "undefined") return;
  bridgeInstalled = true;
  if (!state.embedded) return;

  window.addEventListener("message", (event: MessageEvent) => {
    if (event.source !== window.parent) return;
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
        setEmbeddedApiBase(hostContext?.apiBaseUrl);
        setState({ embedded: true, connected: true, hostContext });
        void syncSessionFromAbHost();
        return;
      }
      if (name === "host:back_pressed") {
        const canGoBack = Number(window.history.state?.idx) > 0;
        if (canGoBack) {
          window.history.back();
        }
        postToParent({
          channel: AB_BRIDGE_CHANNEL,
          version: AB_BRIDGE_VERSION,
          kind: "event",
          event: "cc:back_handled",
          payload: { handled: canGoBack },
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
