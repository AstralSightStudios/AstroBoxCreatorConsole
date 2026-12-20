import { invoke } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";

const KEY = "cc.android.merchantLauncher";
const HISTORY_KEY = "cc.android.resourceUploaded";
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function read() {
  return typeof localStorage !== "undefined" && localStorage.getItem(KEY) === "merchant";
}

function update() {
  listeners.forEach((listener) => listener());
}

export function useMerchantLauncherIcon() {
  return useSyncExternalStore(subscribe, read, () => false);
}

export function hasUploadedResource() {
  return typeof localStorage !== "undefined" && localStorage.getItem(HISTORY_KEY) === "true";
}

export function recordSuccessfulResourceUpload() {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(HISTORY_KEY, "true");
  update();
}

export async function setMerchantLauncherIcon(enabled: boolean) {
  await invoke("plugin:launcher_icon|set_merchant_launcher", { enabled });
  if (typeof localStorage !== "undefined") {
    localStorage.setItem(KEY, enabled ? "merchant" : "default");
    update();
  }
}
