import { useSyncExternalStore } from "react";
import type { ReviewState } from "../logic/publish/review-status";

const STORAGE_KEY = "ABCC_REVIEW_PENDING_ONLY_V1";

type Subscriber = () => void;
const subscribers = new Set<Subscriber>();

function isBrowser() {
    return typeof window !== "undefined" && typeof localStorage !== "undefined";
}

function notifySubscribers() {
    subscribers.forEach((listener) => listener());
}

export function isPendingOnlyFilterEnabled(): boolean {
    if (!isBrowser()) return false;
    try {
        return localStorage.getItem(STORAGE_KEY) === "1";
    } catch {
        return false;
    }
}

export function setPendingOnlyFilterEnabled(enabled: boolean) {
    if (isBrowser()) {
        try {
            localStorage.setItem(STORAGE_KEY, enabled ? "1" : "0");
        } catch {
            // 存储不可用时静默忽略
        }
    }
    notifySubscribers();
}

function subscribe(listener: Subscriber) {
    subscribers.add(listener);
    return () => {
        subscribers.delete(listener);
    };
}

/** 快速筛选保留的状态：待审核 + 已修复待审核。 */
export const PENDING_ONLY_STATES: readonly ReviewState[] = [
    "waiting_review",
    "fixed_waiting",
];

export function isPendingOnlyState(state: ReviewState): boolean {
    return PENDING_ONLY_STATES.includes(state);
}

/** 「只看待审核 + 已修复待审核」快速筛选开关，默认关闭且状态持久化。 */
export function usePendingOnlyFilter(): [boolean, (enabled: boolean) => void] {
    const enabled = useSyncExternalStore(
        subscribe,
        isPendingOnlyFilterEnabled,
        () => false,
    );
    return [enabled, setPendingOnlyFilterEnabled];
}
