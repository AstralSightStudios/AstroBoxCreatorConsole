import { invoke, isTauri } from "@tauri-apps/api/core";

let lastTick = -Infinity;

/** 仅在触摸滑动经过新节点时调用，快速扫过多个节点时合并连续反馈。 */
export function selectionFeedback() {
  const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const now = performance.now();
  if (!mobile || now - lastTick < 85) return;
  lastTick = now;
  if (isTauri()) {
    void invoke("plugin:haptics|selection_feedback").catch(() => {});
  } else {
    navigator.vibrate?.(8);
  }
}
