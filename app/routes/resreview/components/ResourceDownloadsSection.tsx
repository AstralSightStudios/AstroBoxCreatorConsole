import { useCcI18n, ccT } from "~/i18n/core";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLineDown,
  CaretDownIcon,
  CaretRightIcon,
  NoteIcon,
  CaretUpIcon,
  Download,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import { getAstroboxToken } from "~/logic/account/store";
import { loadDeviceNameMap } from "~/logic/devices/catalog";
import {
  downloadGithubRawFile,
  isAndroidRuntime,
  pickDownloadDirectory,
  type DownloadDecryptOptions,
} from "~/logic/github-download";
import { isTauriRuntime } from "~/logic/github-raw";
import { ReviewerApi } from "~/api/astrobox/reviewer";
import { AdminApi } from "~/api/astrobox/admin";
import { adminPackageTarget, packageTarget } from "~/api/astrobox/review-package";
import type { ManifestUpdateLogEntry } from "~/logic/publish/manifest";
import {
  dedupeLogsWithinGroup,
  foldUpdateLogsAcrossGroups,
  type FoldedUpdateLog,
} from "../utils/update-log-fold";
import type { PrResourcePreview } from "../types";

interface DownloadGroup {
  raw: string;
  file: string;
  version: string;
  kind: PrResourcePreview["packages"][number]["kind"];
  devices: string[];
  versionCode?: number;
  /** 分组内去重后的更新日志。 */
  updateLogs: ManifestUpdateLogEntry[];
}

function groupDownloads(packages: PrResourcePreview["packages"]): DownloadGroup[] {
  const groups = new Map<string, DownloadGroup>();
  for (const pkg of packages) {
    const key = `${pkg.kind || ""}||${pkg.url || ""}||${pkg.fileName || ""}||${pkg.version || ""}`;
    if (!groups.has(key)) {
      groups.set(key, {
        raw: pkg.url || "",
        file: pkg.fileName || "",
        version: pkg.version || "",
        kind: pkg.kind,
        devices: [],
        versionCode: pkg.versionCode,
        updateLogs: [],
      });
    }
    const group = groups.get(key)!;
    if (pkg.deviceId && !group.devices.includes(pkg.deviceId)) {
      group.devices.push(pkg.deviceId);
    }
    if (group.versionCode === undefined && pkg.versionCode !== undefined) {
      group.versionCode = pkg.versionCode;
    }
    // 共用同一包体的设备经「一键填充」会带上完全相同的日志，
    // 先在分组内去重，避免同一组里重复渲染。
    group.updateLogs.push(...dedupeLogsWithinGroup(pkg.updateLogs));
  }
  for (const group of groups.values()) {
    group.updateLogs = dedupeLogsWithinGroup(group.updateLogs);
  }
  return Array.from(groups.values());
}

/**
 * 单条更新日志。内容与前面已展示过的日志完全一致时（多个设备经一键填充共用
 * 同一份配置），默认折叠成一行摘要，点击才展开正文。
 */
function UpdateLogCard({
  folded,
  expanded,
  onToggle,
}: {
  folded: FoldedUpdateLog;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { t } = useCcI18n();
  const { log, duplicate } = folded;
  const version = log.version || t("未填写版本");

  // 箭头固定占据行首位置：折叠与展开两种状态下坐标一致，切换时不会位移。
  // 非重复日志没有折叠概念，用同尺寸占位块保持纵向对齐。
  const toggleSize = "size-4 shrink-0";

  if (!duplicate) {
    return (
      <div className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className={toggleSize} />
          <span className="min-w-0 truncate text-xs font-semibold text-white/70">
            {version}
          </span>
        </div>
        <div className="mt-0.5 whitespace-pre-wrap break-words pl-5.5 text-xs leading-relaxed text-white/60">
          {log.content || "-"}
        </div>
      </div>
    );
  }

  if (expanded) {
    return (
      <div className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onToggle}
            title={t("收起")}
            aria-label={t("收起 {1} 的更新日志", [version])}
            className={`${toggleSize} grid place-items-center rounded text-white/40 transition hover:bg-white/15 hover:text-white`}
          >
            <CaretUpIcon size={12} />
          </button>
          <span className="min-w-0 truncate text-xs font-semibold text-white/70">
            {version}
          </span>
        </div>
        <div className="mt-0.5 whitespace-pre-wrap break-words pl-5.5 text-xs leading-relaxed text-white/60">
          {log.content || "-"}
        </div>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={onToggle}
      title={t("展开完整更新日志")}
      className="flex w-full min-w-0 items-center gap-1.5 rounded-md border border-dashed border-white/10 bg-white/[0.02] px-2 py-1.5 text-left transition hover:border-white/25 hover:bg-white/[0.05]"
    >
      <span className={`${toggleSize} grid place-items-center text-white/40`}>
        <CaretDownIcon size={12} />
      </span>
      <span className="min-w-0 flex-1 truncate text-xs text-white/55">
        {version} {t("· 内容与上方日志相同")}</span>
    </button>
  );
}

function KindBadge({ kind }: { kind: DownloadGroup["kind"] }) {
  const { t } = useCcI18n();
  const trial = kind === "试用包";
  return (
    <span
      className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] ${
        trial
          ? "border-amber-400/30 bg-amber-500/10 text-amber-200"
          : "border-emerald-400/30 bg-emerald-500/10 text-emerald-200"
      }`}
    >
      {trial ? t("试用版") : t("正式版")}
    </span>
  );
}

export function ResourceDownloadsSection({ resource }: { resource: PrResourcePreview }) {
  const { t } = useCcI18n();
  const [deviceNameMap, setDeviceNameMap] = useState<Map<string, string>>(new Map());
  const [downloadingAll, setDownloadingAll] = useState(false);
  /** 用户手动展开的重复日志，key = `${分组下标}:${日志下标}`。 */
  const [expandedLogs, setExpandedLogs] = useState<Set<string>>(new Set());
  const groupedDownloads = useMemo(() => groupDownloads(resource.packages), [resource.packages]);
  const downloadableGroups = useMemo(
    () => groupedDownloads.filter((group) => Boolean(group.raw)),
    [groupedDownloads],
  );
  /**
   * 跨分组折叠共用同一份 seen 集合：某个包体上出现过的日志签名会被后续分组
   * 记为重复，默认只展开第一次出现的那条。
   */
  const foldedLogsByGroup = useMemo(() => {
    const seen = new Set<string>();
    return groupedDownloads.map((group) =>
      foldUpdateLogsAcrossGroups(group.updateLogs, seen),
    );
  }, [groupedDownloads]);

  const toggleLog = useCallback((key: string) => {
    setExpandedLogs((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  useEffect(() => {
    loadDeviceNameMap().then(setDeviceNameMap).catch(() => {});
  }, []);

  const [downloading, setDownloading] = useState<DownloadGroup | null>(null);

  // A batch shares one metadata lookup. Plain packages stay on the GitHub path.
  // Both delegated reviewers and internal admins download server-decrypted bytes directly
  // so no V1/V2 decryption logic or key material is exposed to the client.
  const buildDecryptOptions = useCallback(() => {
    const resourceId = (resource.manifest?.item?.id || resource.entry.id || "").trim();
    const scope = resource.reviewScope;
    let scopedConfigs: ReturnType<typeof ReviewerApi.commerce> | undefined;
    let adminConfigs: ReturnType<typeof AdminApi.orders.resourceConfigs> | undefined;
    return (group: DownloadGroup): DownloadDecryptOptions | undefined => {
      if (scope) {
        return {
          resolvePackage: async (hash) => {
            scopedConfigs ??= ReviewerApi.commerce(scope.pr, scope.sha);
            const metadata = await scopedConfigs;
            if (metadata.resourceId !== resourceId) throw new Error("投稿资源已变化，请刷新");
            if (!metadata.fileKeys.some((k) => k.encryptedFileHash === hash)) return null;
            return packageTarget(scope, resourceId, group.file, group.kind, hash);
          },
        };
      }
      if (!resourceId || !getAstroboxToken()) return undefined;
      return {
        resolvePackage: async (hash) => {
          adminConfigs ??= AdminApi.orders.resourceConfigs({ resourceId, limit: 500 });
          const metadata = await adminConfigs;
          if (!metadata.fileKeys.some((k) => k.encryptedFileHash === hash)) return null;
          return adminPackageTarget({
            resourceId,
            repoOwner: resource.entry.repo_owner,
            repoName: resource.entry.repo_name,
            ref: resource.entry.repo_commit_hash || resource.ref,
            file: group.file,
            hash,
          });
        },
      };
    };
  }, [resource]);

  const handleDownload = useCallback(async (group: DownloadGroup) => {
    if (!group.raw) return;
    setDownloading(group);
    try {
      const result = await downloadGithubRawFile(
        group.raw,
        group.file || "download",
        undefined,
        buildDecryptOptions()(group),
      );
      if (!result) return;
      const target = isAndroidRuntime() ? t("到系统下载目录") : "";
      toast.success(
        result.decrypted
          ? t("已保存{1}，包体已解密", [target])
          : t("已保存{1}", [target]),
      );
    } catch (err) {
      toast.error(
        `下载失败：${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setDownloading(null);
    }
  }, [buildDecryptOptions, t]);

  const handleDownloadAll = useCallback(async () => {
    if (downloadableGroups.length === 0) return;
    let targetDir: string | undefined;
    // Android 统一走 MediaStore 写入系统下载目录，不需要（也不能用）
    // 桌面端的目录选择器；content:// 目录交给 Rust 会写出空文件。
    if (isTauriRuntime() && !isAndroidRuntime()) {
      const dir = await pickDownloadDirectory();
      if (!dir) return;
      targetDir = dir;
    }
    const decryptOptions = buildDecryptOptions();
    setDownloadingAll(true);
    let failed = 0;
    let decrypted = 0;
    try {
      for (const group of downloadableGroups) {
        try {
          const result = await downloadGithubRawFile(
            group.raw,
            group.file,
            targetDir,
            decryptOptions(group),
          );
          if (result?.decrypted) decrypted += 1;
        } catch (err) {
          failed += 1;
          toast.error(
            `${group.file || ccT("文件")} 下载失败：${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        }
      }
      if (failed === 0) {
        const decryptedHint = decrypted > 0 ? t("，其中 {1} 个已解密", [decrypted]) : "";
        toast.success(
          isAndroidRuntime()
            ? t("已保存 {1} 个包到系统下载目录{2}", [downloadableGroups.length, decryptedHint])
            : t("已下载 {1} 个包{2}", [downloadableGroups.length, decryptedHint]),
        );
      }
    } finally {
      setDownloadingAll(false);
    }
  }, [downloadableGroups, buildDecryptOptions]);

  const renderGroup = (group: DownloadGroup, groupIndex: number) => {
    const foldedLogs = foldedLogsByGroup[groupIndex] ?? [];
    const devices = group.devices.map(device => {
      const name = deviceNameMap.get(device);
      return name ? `${device}（${name}）` : device;
    });
    const deviceLabel = devices.join(" / ") || "-";
    const version = group.version || "-";
    const downloadLabel = downloading === group ? t("下载中…") : t("下载包");
    return (
      <div
        key={`${group.kind}-${group.raw}-${group.file}-${group.version}`}
        className="relative min-w-0 border-b border-white/10 text-xs"
      >
        <details className="group min-w-0">
          <summary
            className="flex min-h-10 cursor-pointer list-none items-center gap-1.5 rounded-md py-1 pr-9 hover:bg-white/[0.04] [&::-webkit-details-marker]:hidden"
            title={deviceLabel}
          >
            <CaretRightIcon size={12} className="shrink-0 text-white/45 transition-transform group-open:rotate-90" />
            <KindBadge kind={group.kind} />
            <span className="min-w-0 flex-1 truncate font-medium text-white/90">
              {devices[0] || "-"}
            </span>
            {devices.length > 1 && <span className="shrink-0 text-sky-300">+{devices.length - 1}</span>}
            {foldedLogs.length > 0 && <NoteIcon size={14} className="shrink-0 text-white/55" aria-label={t("更新日志")} />}
            <span className="max-w-[30%] truncate tabular-nums text-white/65" title={version}>
              {version}
            </span>
            {group.versionCode !== undefined ? (
              <span className="shrink-0 tabular-nums text-white/50" title="versionCode">#{group.versionCode}</span>
            ) : (
              <span className="shrink-0 text-amber-300" title={t("未填写（无法检测更新）")}>缺版本码</span>
            )}
          </summary>
          <div className="space-y-1.5 rounded-md bg-white/[0.03] px-2.5 py-2 mb-2 break-all text-white/65">
            <div>{t("支持设备：")}{deviceLabel}</div>
            <div>
              {t("版本：")}{version} · versionCode：
              {group.versionCode ?? t("未填写（无法检测更新）")}
            </div>
            <div>
              {t("文件：")}<a
                href={`https://github.com/${resource.entry.repo_owner}/${resource.entry.repo_name}/blob/${resource.ref}/${group.file}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-blue-300 hover:underline"
              >
                {group.file || "-"}
              </a>
            </div>
            {foldedLogs.length > 0 && (
              <div className="flex min-w-0 flex-col gap-1.5">
                <div className="font-medium">{t("更新日志")}</div>
                {foldedLogs.map((folded, logIndex) => {
                  const key = `${groupIndex}:${logIndex}`;
                  return (
                    <UpdateLogCard
                      key={`${folded.log.version}-${logIndex}`}
                      folded={folded}
                      expanded={expandedLogs.has(key)}
                      onToggle={() => toggleLog(key)}
                    />
                  );
                })}
              </div>
            )}
          </div>
        </details>
        <button
          type="button"
          disabled={!group.raw || downloadingAll || !!downloading}
          aria-label={`${downloadLabel} · ${deviceLabel} · ${group.kind}`}
          title={`${downloadLabel} · ${group.file}`}
          onClick={() => void handleDownload(group)}
          className="absolute right-0 top-1 grid size-8 cursor-pointer place-items-center rounded-md text-sky-300 transition hover:bg-sky-500/15 disabled:cursor-default disabled:opacity-45"
        >
          <Download size={16} className={downloading === group ? "animate-pulse" : undefined} />
        </button>
      </div>
    );
  };

  return (
    <div className="@container/downloads min-w-0 rounded-lg border border-white/10 bg-black/20 px-3 py-2">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-white/55">{t("支持设备")}</span>
        {downloadableGroups.length > 0 && (
          <button
            onClick={() => void handleDownloadAll()}
            disabled={downloadingAll || !!downloading}
            className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-1 text-xs text-white hover:bg-white/20 transition disabled:opacity-50"
          >
            <ArrowLineDown size={12} />
            {downloadingAll ? t("下载中…") : t("下载所有包")}
          </button>
        )}
      </div>
      {groupedDownloads.length > 0 && (resource.manifest?.item?.restype || resource.entry.restype || "").trim() === "res_pack" && (
        <p className="my-1 text-[11px] text-white/45">
          {t("以下为 manifest 记录的版本；资源包的包内版本（corona.json）与 themeId 见「规则检查 · 包体内容校验」。")}
        </p>
      )}
      <div className="grid min-w-0 items-start gap-x-5 @min-[800px]/downloads:grid-cols-2">
        {groupedDownloads.map(renderGroup)}
        {groupedDownloads.length === 0 && (
          <div className="text-sm text-white/45">{t("无包体配置")}</div>
        )}
      </div>
    </div>
  );
}
