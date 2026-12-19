import type { ManifestCanopusMeta, ManifestUpdateLogEntry } from "~/logic/publish/manifest";
import type { ImportedPackage } from "~/logic/publish/package-import";
import type { PackageVersionSource } from "~/logic/publish/package-version";
import type { UploadItem } from "./shared";

export type AuthorInput = { name: string; bindABAccount: boolean };

export type LinkInput = { icon: string; title: string; url: string };

export type BundledResourceMode = "required" | "recommend";

export type BundledResourceType = "resource" | "plugin";

export type BundledResourceInput = {
  mode: BundledResourceMode;
  type: BundledResourceType;
  id: string;
  name?: string;
};

export type UpdateLogEntry = ManifestUpdateLogEntry;

export type DownloadVersionSource = "package" | "existing";

export type DownloadIdentityKind = "package" | "watchface-id" | "dial-id" | "theme-id";

export type DownloadInput = {
    uid: string;
    platformId: string;
    version: string;
    file: UploadItem | null;
    existingFileName?: string;
    encryptOnUpload?: boolean;
    cryptoVersion?: 1 | 2;
    existingV2Hash?: string;
    versionCode?: number;
    updatelogs?: UpdateLogEntry[];
    /** 版本由包体或旧 manifest 派生，UI 只读。 */
    versionLocked?: boolean;
    /** 版本来源：本次包体 / 仓库旧 manifest。 */
    versionSource?: DownloadVersionSource;
    /** 上次发布的展示版本与整数版本，作为递增强制基准。 */
    previousVersion?: string;
    previousVersionCode?: number;
    /**
     * 本次会话内被替换掉的本地包体版本。只用于校验「version 变了但
     * versionCode 没变」，不展示成「上次发布」。
     */
    replacedVersion?: string;
    replacedVersionCode?: number;
    /** 本次包体内容哈希，用于判断包体是否变化。 */
    packageHash?: string;
    /** 包体标识（快应用 package / 表盘 ID / Vivo dial id）。 */
    packageIdentity?: string;
    packageIdentityKind?: DownloadIdentityKind;
    /** 包体是否支持内置改写版本。 */
    packageWritable?: boolean;
    /** 不可改写时的具体原因（rpk / .canopus / 未知格式各不相同）。 */
    packageUnwritableReason?: string;
    /**
     * 包体来源（zip-manifest / canopus-manifest / ...）。文案不能只凭
     * packageWritable 判断「是不是 rpk」——canopus 同样不可改写，但原因和
     * 处理方式完全不同。
     */
    packageSource?: PackageVersionSource;
    /** 原生 Canopus 包体的 ABI 与目标固件，来自包内 manifest 或旧条目。 */
    canopus?: ManifestCanopusMeta;
};

export type DeviceOption = {
    id: string;
    name: string;
    vendor?: string;
    /** 设备库里的机型号，manifest 的 downloads key 可能直接用它。 */
    aliases?: string[];
};

/**
 * 包体导入结果。`file` 是真正要落库的那份：包内 ID 与资源 ID 不一致时，
 * 导入阶段就已完成改写，行里存的是改写后的包体，发布时无需再动。
 */
export type ValidatedPackage = ImportedPackage;
