import { useSyncExternalStore } from "react";
import zhCN from "./zh_CN.json";
import enUS from "./en_US.json";
import ja from "./ja.json";

export type CcLang = "zh_CN" | "en_US" | "ja";
export type CcLangPreference = "auto" | CcLang;

export const CC_SUPPORTED_LANGS: readonly CcLang[] = ["zh_CN", "en_US", "ja"];

const STORAGE_KEY = "abcc_lang_pref_v1";

const DICTIONARIES: Record<CcLang, Record<string, string>> = {
    zh_CN: zhCN,
    en_US: enUS,
    ja,
};

export function resolveCcLangFromLocale(raw?: string | null): CcLang {
    const value = String(raw ?? "").trim().replace(/_/g, "-").toLowerCase();
    if (!value) return "zh_CN";
    if (value === "ja" || value.startsWith("ja-")) return "ja";
    if (value === "zh" || value.startsWith("zh-")) return "zh_CN";
    return "en_US";
}

export function getCcLangTag(lang: CcLang): string {
    switch (lang) {
        case "zh_CN":
            return "zh-CN";
        case "ja":
            return "ja";
        case "en_US":
        default:
            return "en-US";
    }
}

let hostLocale: string | null = null;
let preference: CcLangPreference = readInitialPreference();
let currentLang: CcLang = computeEffectiveLang(preference, hostLocale);
const listeners = new Set<() => void>();

function readInitialPreference(): CcLangPreference {
    if (typeof window === "undefined" || typeof localStorage === "undefined") {
        return "auto";
    }
    try {
        const stored = localStorage.getItem(STORAGE_KEY);
        if (stored === "zh_CN" || stored === "en_US" || stored === "ja") {
            return stored;
        }
    } catch {
        /* ignore storage errors */
    }
    return "auto";
}

function computeEffectiveLang(pref: CcLangPreference, host: string | null): CcLang {
    if (pref !== "auto") return pref;
    if (host) return resolveCcLangFromLocale(host);
    if (typeof navigator !== "undefined" && navigator.language) {
        return resolveCcLangFromLocale(navigator.language);
    }
    return "zh_CN";
}

function syncDocumentLang(lang: CcLang) {
    if (typeof document !== "undefined") {
        document.documentElement.lang = getCcLangTag(lang);
    }
}

function notify() {
    syncDocumentLang(currentLang);
    for (const listener of listeners) {
        listener();
    }
}

syncDocumentLang(currentLang);

export function getCcLang(): CcLang {
    return currentLang;
}

export function getCcLangPreference(): CcLangPreference {
    return preference;
}

export function setCcLangPreference(next: CcLangPreference) {
    preference = next;
    if (typeof window !== "undefined" && typeof localStorage !== "undefined") {
        try {
            if (next === "auto") {
                localStorage.removeItem(STORAGE_KEY);
            } else {
                localStorage.setItem(STORAGE_KEY, next);
            }
        } catch {
            /* ignore storage errors */
        }
    }
    const nextLang = computeEffectiveLang(preference, hostLocale);
    currentLang = nextLang;
    notify();
}

export function syncCcHostLocale(locale?: string | null) {
    const trimmed = String(locale ?? "").trim();
    if (!trimmed) return;
    hostLocale = trimmed;
    const nextLang = computeEffectiveLang(preference, hostLocale);
    if (nextLang !== currentLang) {
        currentLang = nextLang;
        notify();
    }
}

export function subscribeCcLang(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export function translateCc(
    key: string,
    params?: Record<string, string | number>,
    lang: CcLang = currentLang,
): string {
    const dict = DICTIONARIES[lang] ?? DICTIONARIES.zh_CN;
    let template = dict[key] ?? DICTIONARIES.zh_CN[key] ?? key;
    if (params) {
        for (const [k, v] of Object.entries(params)) {
            template = template.replaceAll(`{${k}}`, String(v));
        }
    }
    return template;
}

export function useCcI18n() {
    const lang = useSyncExternalStore(subscribeCcLang, getCcLang, () => "zh_CN" as CcLang);
    const pref = useSyncExternalStore(
        subscribeCcLang,
        getCcLangPreference,
        () => "auto" as CcLangPreference,
    );
    return {
        lang,
        preference: pref,
        setPreference: setCcLangPreference,
        t: (key: string, params?: Record<string, string | number>) =>
            translateCc(key, params, lang),
    };
}
