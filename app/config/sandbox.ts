// Immutable for the lifetime of the page. Navigation and React Query caches
// restart together, so a draft or a late response cannot change its target.
const key = "ABCC_SANDBOX_USER";
const embedded = typeof window !== "undefined" && window.parent !== window;
const embeddedKey = key + "_EMBED";

function windowMode() {
    if (typeof window === "undefined") return null;
    const query = new URLSearchParams(window.location.search);
    const hostMode = query.get("ab_sandbox") === "1" ? "1" : null;
    try {
        if (!embedded) return window.sessionStorage?.getItem(key) ?? null;
        if (query.get("ab_embed") === "1") {
            if (hostMode) sessionStorage.setItem(embeddedKey, hostMode);
            else sessionStorage.removeItem(embeddedKey);
        }
        return sessionStorage.getItem(embeddedKey);
    } catch {
        // Some WebViews disallow storage in a cross-origin iframe.
        return embedded ? hostMode : null;
    }
}

const mode = windowMode();
export let sandboxUser = embedded ? null : mode;
export const sandbox = embedded ? mode === "1" : !!mode;

export function contentKey(name: string) {
    return sandbox ? `sandbox:${encodeURIComponent(sandboxUser ?? "embedded")}:${name}` : name;
}

export function switchSandbox(id?: string) {
    if (embedded) return;
    if (id) sessionStorage.setItem(key, id);
    else sessionStorage.removeItem(key);
    window.location.replace("/");
}

export async function checkSandbox() {
    const { sendApiRequest } = await import("~/api/astrobox/request");
    const result = await sendApiRequest<{ userId: string; environment: string }>("/sandbox/access", "GET");
    if (!result.userId || result.environment !== "sandbox" || (sandboxUser && sandboxUser !== result.userId)) {
        throw new Error("测试环境不可用");
    }
    if (sandbox) sandboxUser = result.userId;
    return result.userId;
}

// Hide tools that invoke live services or operate on the public review queues.
export function sandboxPage(path: string) {
    return !sandbox || /^\/(?:analysis|boost|interactions|featured-notes|events|articles|manage|manage\/edit|new-resource|profile|settings|publish\/wallpaper|login|welcome)?\/?$/.test(path.split("?")[0]);
}
