import { fetchKernAllowlist } from "~/api/github/kern-allowlist";
import type { RuleCheckItem } from "./types";

export type KernInspection =
  | { kind: "other" }
  | { kind: "kern"; package: string }
  | { kind: "unknown"; reason: string };

export type KernFile = { fileName: string; inspection: KernInspection };
const title = "付费 Kern 快应用赞助白名单";
const manifestNames = ["manifest.json", "manifest-watch.json"];
const text = new TextDecoder("utf-8", { fatal: true });

/** 只认引擎接口，不根据文件名、资源 ID、作者或包名里的 kern 字样判定。 */
export function inspectKernFiles(files: Record<string, Uint8Array>): KernInspection {
  let usesKern = false;
  let pkg: string | undefined;
  let foundManifest = false;
  for (const name of manifestNames) {
    if (!files[name]) continue;
    foundManifest = true;
    let manifest;
    try {
      manifest = JSON.parse(text.decode(files[name]));
    } catch {
      return { kind: "unknown", reason: name + " 无法解析" };
    }
    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
      return { kind: "unknown", reason: name + " 格式无效" };
    }
    const features = manifest.features;
    if (Array.isArray(features)) {
      usesKern ||= features.some(f => (typeof f === "string" ? f : f?.name) === "canopus.kern");
    }
    if (name === "manifest.json" || !files["manifest.json"]) pkg = manifest.package;
    else if (manifest.package && manifest.package !== pkg) {
      return { kind: "unknown", reason: "两份包内清单的 package 不一致" };
    }
  }
  if (!foundManifest) return { kind: "unknown", reason: "RPK 缺少包内清单" };
  if (!usesKern) {
    const decoder = new TextDecoder();
    usesKern = Object.keys(files).some(name =>
      /\.(?:js|mjs)$/i.test(name) &&
      /["']@app-module\/canopus\.kern["']|\b__canopusKernNative\b/.test(decoder.decode(files[name])),
    );
  }
  if (!usesKern) return { kind: "other" };
  if (typeof pkg !== "string" || !pkg || pkg !== pkg.trim()) {
    return { kind: "unknown", reason: "Kern 快应用缺少有效的清单 package" };
  }
  return { kind: "kern", package: pkg };
}

/** 服务端预检只有摘要，补查时只展开根清单和代码，忽略图片、音频等资源。 */
export async function inspectKernRpk(bytes: Uint8Array): Promise<KernInspection> {
  try {
    const { unzipSync } = await import("fflate");
    let total = 0;
    let hasVru = false;
    const seen = new Set<string>();
    const files = unzipSync(bytes, {
      filter(entry) {
        if (/^[^/]+\.vru$/i.test(entry.name)) hasVru = true;
        if (!manifestNames.includes(entry.name) && !/\.(?:js|mjs)$/i.test(entry.name)) return false;
        total += entry.originalSize;
        if (seen.has(entry.name) || total > 32 * 1024 * 1024) throw new Error("RPK 内容异常");
        seen.add(entry.name);
        return true;
      },
    });
    // Vivo 快应用可能只带 <package>.vru，没有小米快应用的清单和脚本。
    if (hasVru && Object.keys(files).length === 0) return { kind: "other" };
    return inspectKernFiles(files);
  } catch {
    return { kind: "unknown", reason: "无法安全读取 RPK 清单和代码" };
  }
}

/** 同一资源的全部设备共用一次名单读取，任何一个不匹配都保留失败明细。 */
export async function kernCheck(
  files: KernFile[],
  fetchList = fetchKernAllowlist,
): Promise<RuleCheckItem> {
  const errors: string[] = [];
  const packages = new Map<string, string[]>();
  for (const { fileName, inspection } of files) {
    if (inspection.kind === "unknown") errors.push(fileName + "：" + inspection.reason);
    if (inspection.kind !== "kern") continue;
    const names = packages.get(inspection.package) ?? [];
    names.push(fileName);
    packages.set(inspection.package, names);
  }
  if (packages.size) {
    try {
      const list = await fetchList();
      for (const [pkg, names] of packages) {
        const entry = list.get(pkg);
        if (entry?.status === "active" && entry.Astrobox === true) continue;
        const reason = !entry ? "未列入白名单"
          : entry.status === "revoked" ? "已撤销授权"
          : entry.Astrobox === false ? "未登记 AstroBox 平台"
          : "白名单缺少 Astrobox 字段，请核对平台登记信息";
        errors.push(pkg + " " + reason + "（" + names.join("、") + "）");
      }
    } catch {
      errors.push("GitHub 白名单读取或解析失败，无法确认授权，请重新检查");
    }
  }
  if (errors.length) {
    return {
      title, status: "fail", anchor: "packages",
      detail: "Error： " + errors[0] + (errors.length > 1 ? "，共 " + errors.length + " 项异常" : ""),
      describe: [...errors, "请核对 RPK 清单中的 package。KernGameStudio/KernSponsor 的 allowlist.json 中对应记录须满足 status 为 active 且 Astrobox 为 true。"].join("\n"),
    };
  }
  return {
    title, status: "pass", anchor: "packages",
    detail: packages.size ? "Kern 授权有效：" + [...packages.keys()].join("、") : "正式包未检测到 Kern 引擎",
  };
}
