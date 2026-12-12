import { describe, expect, it } from "bun:test";
import {
    isPendingOnlyFilterEnabled,
    isPendingOnlyState,
    PENDING_ONLY_STATES,
    setPendingOnlyFilterEnabled,
} from "../../app/config/reviewQuickFilter";

describe("PR 快速筛选：待审核 + 已修复待审核", () => {
    it("只保留待审核与已修复待审核状态", () => {
        expect(PENDING_ONLY_STATES).toEqual(["waiting_review", "fixed_waiting"]);
        expect(isPendingOnlyState("waiting_review")).toBe(true);
        expect(isPendingOnlyState("fixed_waiting")).toBe(true);
        expect(isPendingOnlyState("changes_requested")).toBe(false);
    });

    it("开关状态写入 storage 后可恢复", () => {
        const store = new Map<string, string>();
        const fakeStorage = {
            getItem: (key: string) => store.get(key) ?? null,
            setItem: (key: string, value: string) => {
                store.set(key, value);
            },
        };
        const globalRef = globalThis as unknown as Record<string, unknown>;
        const originalWindow = globalRef.window;
        const originalLocalStorage = globalRef.localStorage;
        globalRef.window = { localStorage: fakeStorage };
        globalRef.localStorage = fakeStorage;
        try {
            expect(isPendingOnlyFilterEnabled()).toBe(false);
            setPendingOnlyFilterEnabled(true);
            expect(store.get("ABCC_REVIEW_PENDING_ONLY_V1")).toBe("1");
            expect(isPendingOnlyFilterEnabled()).toBe(true);
            setPendingOnlyFilterEnabled(false);
            expect(isPendingOnlyFilterEnabled()).toBe(false);
        } finally {
            globalRef.window = originalWindow;
            globalRef.localStorage = originalLocalStorage;
        }
    });
});
