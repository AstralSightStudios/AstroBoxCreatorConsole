import { sendApiRequest } from "~/api/astrobox/request";
import { ensureBase64 } from "./github-actions";
import type { DownloadAssetDescriptor } from "./manifest";

export function getProtectedUploadCapabilities() {
  return sendApiRequest<{ quickApp: boolean; watchface?: boolean }>("/resource/v2/capabilities", "GET");
}

export async function requireProtectedUpload(kind: string) {
  const capabilities = await getProtectedUploadCapabilities();
  if (!(kind === "quick_app" ? capabilities.quickApp : kind === "watchface" && capabilities.watchface)) throw new Error("当前服务节点尚未开启 V2，原包未上传。");
}

type Registration = { hash: string; receipt: string; devices: string[] };

// 仅处理服务返回的发布产物。登记凭据不写入 manifest、草稿或发布日志。
export async function prepareProtectedUploads(
  json: string,
  assets: DownloadAssetDescriptor[],
  progress?: (message: string) => void,
  trials: DownloadAssetDescriptor[] = [],
) {
  const manifest = JSON.parse(json);
  const { id, restype } = manifest.item;
  const markers: Record<string, string> = Object.create(null);
  const registrations = new Map<string, Registration & { file: File }>();
  const paths = new Map<string, number>();
  const fingerprints = new Map<string, boolean>();
  const hasUpload = assets.some(a => a.encryptOnUpload && a.cryptoVersion === 2 && !a.skipUpload);
  if (hasUpload) {
    await requireProtectedUpload(restype);
    for (const asset of [...assets, ...trials]) {
      if (asset.skipUpload || !asset.file.size) continue;
      const v2 = !!asset.encryptOnUpload && asset.cryptoVersion === 2;
      const fingerprint = ensureBase64(await crypto.subtle.digest("SHA-256", await asset.file.arrayBuffer()));
      if (fingerprints.has(fingerprint) && fingerprints.get(fingerprint) !== v2) {
        throw new Error("请勿将同一份 V2 内容同时作为试用包、普通包或 V1 发布。");
      }
      fingerprints.set(fingerprint, v2);
    }
  }
  for (const asset of assets) {
    const version = asset.encryptOnUpload ? asset.cryptoVersion ?? 1 : 0;
    if (paths.has(asset.path) && paths.get(asset.path) !== version &&
        (version === 2 || paths.get(asset.path) === 2)) {
      throw new Error("共用同一个文件的设备必须使用相同的加密设置。");
    }
    paths.set(asset.path, version);
  }
  for (const asset of assets) {
    if (paths.get(asset.path) !== 2) continue;
    if (trials.some(trial => trial.path === asset.path)) throw new Error("V2 包体不能与试用包共用路径。");
    if (!/^downloads\/[^/\\]+$/.test(asset.path)) throw new Error("V2 包体必须位于 downloads 目录。");
    if (!["quick_app", "watchface"].includes(restype) || manifest.ext?.pluginInstall) {
      throw new Error("该安装方式暂不支持 V2。");
    }
    let hash = asset.existingV2Hash;
    if (!asset.skipUpload) {
      let entry = registrations.get(asset.path);
      if (!entry) {
        if (!asset.file.size || asset.file.size > 32 * 1024 * 1024) {
          throw new Error("V2 包体不能为空或超过 32 MiB。");
        }
        progress?.("正在保护包体 " + asset.platformId);
        const result = await sendApiRequest<{ data: string; receipt: string; hash: string }>(
          "/resource/v2/publish", "POST", undefined,
          { id, kind: restype, data: ensureBase64(await asset.file.arrayBuffer()) },
        );
        const decoded = atob(result.data);
        const bytes = new Uint8Array(decoded.length);
        for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i);
        const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
        if (!bytes.length || !result.receipt || Array.from(digest, x => x.toString(16).padStart(2,"0")).join("") !== result.hash) {
          throw new Error("V2 包体校验失败，已停止发布。");
        }
        entry = { file: new File([bytes], asset.file.name), devices: [], hash: result.hash, receipt: result.receipt };
        registrations.set(asset.path, entry);
      }
      entry.devices.push(asset.platformId);
      asset.file = entry.file;
      hash = entry.hash;
    }
    if (!hash || !/^[a-f0-9]{64}$/.test(hash)) throw new Error("请重新选择原包后再迁移至 V2。");
    manifest.downloads[asset.platformId].sha256 = hash;
    markers[asset.platformId] = hash;
  }
  const previous = manifest.ext?.resourceCryptoV2;
  if (previous) delete manifest.ext.resourceCryptoV2;
  if (Object.keys(markers).length) {
    manifest.ext ??= {};
    manifest.ext.enableAstroBoxCreatorFeatures = true;
    manifest.ext.resourceCryptoV2 = markers;
  }
  return {
    json: previous || Object.keys(markers).length ? JSON.stringify(manifest, null, 2) : json,
    async register(repo: {owner:string;name:string}, commitSha: string) {
      for (const { devices, hash, receipt } of registrations.values()) {
        progress?.("正在登记 V2 包体");
        await sendApiRequest("/resource/v2/register", "POST", undefined, {
          id, devices, hash, receipt, repoOwner:repo.owner, repoName:repo.name, commitSha,
        });
      }
    },
  };
}
