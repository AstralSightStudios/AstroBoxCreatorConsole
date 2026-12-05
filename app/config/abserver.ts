export type AstroboxServerNodeId = "casAstralsight" | "waterFlames";

export const ASTROBOX_SERVER_NODES: ReadonlyArray<{
    id: AstroboxServerNodeId;
    label: string;
    serverUrl: string;
}> = [
    {
        id: "casAstralsight",
        label: "官方节点 (astralsight.space)",
        serverUrl: "https://astrobox-api.astralsight.space",
    },
    {
        id: "waterFlames",
        label: "WaterFlames 节点 (waterflames.cn)",
        serverUrl: "https://asastrobox-api.waterflames.cn",
    },
];

const ALLOWED_SERVER_URLS = new Set(ASTROBOX_SERVER_NODES.map((n) => n.serverUrl));
const STORAGE_KEY = "ASTROBOX_SERVER_URL_V1";

function normalizeServerUrl(raw?: string | null): string | null {
    if (!raw || typeof raw !== "string") return null;
    const trimmed = raw.trim().replace(/\/+$/, "");
    return ALLOWED_SERVER_URLS.has(trimmed) ? trimmed : null;
}

function readInitialServerUrl(): string {
    if (typeof window !== "undefined" && typeof localStorage !== "undefined") {
        try {
            const saved = normalizeServerUrl(localStorage.getItem(STORAGE_KEY));
            if (saved) return saved;
        } catch {
            // ignore storage errors
        }
    }
    return ASTROBOX_SERVER_NODES[0]!.serverUrl;
}

export const ASTROBOX_SERVER_CONFIG = {
    serverUrl: readInitialServerUrl(),
};

const listeners = new Set<(url: string) => void>();

export function getAstroboxServerUrl(): string {
    return ASTROBOX_SERVER_CONFIG.serverUrl;
}

export function getAstroboxServerNodeId(url = ASTROBOX_SERVER_CONFIG.serverUrl): AstroboxServerNodeId {
    return url.includes("waterflames.cn") ? "waterFlames" : "casAstralsight";
}

export function setAstroboxServerUrl(rawUrl: string, options?: { persist?: boolean }): boolean {
    const normalized = normalizeServerUrl(rawUrl);
    if (!normalized) return false;
    const changed = ASTROBOX_SERVER_CONFIG.serverUrl !== normalized;
    ASTROBOX_SERVER_CONFIG.serverUrl = normalized;
    if (options?.persist !== false && typeof window !== "undefined" && typeof localStorage !== "undefined") {
        try {
            localStorage.setItem(STORAGE_KEY, normalized);
        } catch {
            // ignore storage errors
        }
    }
    if (changed) {
        for (const listener of listeners) listener(normalized);
    }
    return true;
}

export function setAstroboxServerNode(nodeId: AstroboxServerNodeId): boolean {
    const target = ASTROBOX_SERVER_NODES.find((n) => n.id === nodeId);
    if (!target) return false;
    return setAstroboxServerUrl(target.serverUrl);
}

export function subscribeAstroboxServerUrl(listener: (url: string) => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}
