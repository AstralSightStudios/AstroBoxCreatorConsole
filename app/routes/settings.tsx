import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Button, Callout, Spinner, Switch } from "@radix-ui/themes";
import { Select } from "~/components/ScaleAwareThemes";
import {
  ArrowClockwiseIcon,
  ArrowCounterClockwiseIcon,
  ArrowUpRightIcon,
  CheckIcon,
  DotsSixVerticalIcon,
  DownloadSimpleIcon,
  FolderOpenIcon,
  ShareNetworkIcon,
  TrashIcon,
  WarningIcon,
} from "@phosphor-icons/react";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { openPath, openUrl } from "@tauri-apps/plugin-opener";
import { appLogDir } from "@tauri-apps/api/path";
import { toast } from "sonner";
import { useLocation } from "react-router";
import {
  getLogLevel,
  setLogLevel,
  type LogLevel,
} from "~/logic/logging";
import { reportFailure, reportSuccess } from "~/logic/logging/feedback";
import {
  REPO_ENVS,
  saveRepoEnvId,
  useRepoEnvId,
  type RepoEnvId,
} from "~/config/repoEnv";
import {
  PUBLISH_MODES,
  saveReviewMode,
  useReviewMode,
  type PublishMode,
} from "~/config/publishMode";
import {
  LOGIN_METHODS,
  saveLoginMethod,
  useLoginMethod,
  type AstroboxLoginMethod,
} from "~/config/loginMethod";
import {
  saveUiScale,
  UI_SCALE_OPTIONS,
  useUiScale,
} from "~/config/uiScale";
import { MEDIA_CACHE_LIMIT_OPTIONS } from "~/config/mediaCache";
import {
  clearMediaCache,
  formatMediaCacheSize,
  getMediaCacheLimitMb,
  setMediaCacheLimitMb,
  useMediaCacheStats,
} from "~/logic/media-cache";
import { clearMediaProxyCache } from "~/logic/media-proxy";
import {
  saveStartupPage,
  STARTUP_PAGE_OPTIONS,
  useStartupPage,
  type StartupPageOption,
} from "~/config/startupPage";
import {
  resetNavItemPreferences,
  saveNavAccountCollapse,
  saveNavItemOrder,
  saveNavItemVisibility,
  useNavAccountCollapse,
  useNavItemPreferences,
  type NavItemPreferences,
} from "~/config/nav";
import UpdateAvailableDialog from "~/components/update/UpdateAvailableDialog";
import BetaUpdateAvailableDialog from "~/components/update/BetaUpdateAvailableDialog";
import AccountsSection from "~/components/settings/AccountsSection";
import AfdianAiAutoReplySection from "~/components/settings/AfdianAiAutoReplySection";
import SupportContactsSection from "~/components/settings/SupportContactsSection";
import { CC_SUPPORTED_LANGS,
  useCcI18n,
  type CcLangPreference, ccT } from "~/i18n/core";
import {
  checkForBetaUpdate,
  checkForUpdate,
  isTauriRuntime,
  useUpdateCheckDisabled,
  type UpdateInfo,
  type BetaUpdatePrompt,
} from "~/logic/update/update-checker";
import { useBetaUpdateEnabled } from "~/config/betaUpdate";
import Page from "~/layout/page";
import {
  isAfdianNavSection,
  isNavItemPermitted,
  NAV_PRIMARY_ACTION,
  NAV_SECTIONS,
  sortNavItems,
  type NavLinkConfig,
  type NavSectionConfig,
} from "~/layout/nav-config";
import {
  exportLogBundleViaAbHost,
  isAbEmbeddedRuntime,
  openExternalUrlViaAbHost,
  openLogDirViaAbHost,
  shouldHideAfdianInEmbed,
  useAbEmbedState,
} from "~/logic/ab-embed-bridge";
import { buildEmbeddedLogsArchive } from "~/logic/logging/embed-archive";
import { useAccountState } from "~/logic/account/store";
import { SectionCard } from "./resource/publish/components/shared";

const EULA_URL = "https://astrobox.online/eula.html";
const PRIVACY_URL = "https://astrobox.online/privacy.html";
const WEBSITE_URL = "https://astrobox.online";

const NAV_PREFERENCE_SECTIONS: NavSectionConfig[] = [
  ...NAV_SECTIONS,
  {
    id: "primary-action",
    title: "快捷操作",
    items: [NAV_PRIMARY_ACTION],
  },
];

const LOG_LEVEL_OPTIONS: LogLevel[] = [
  "trace",
  "debug",
  "info",
  "warn",
  "error",
];

interface LogArchivePayload {
  fileName: string;
  mimeType: string;
  dataBase64: string;
}

function detectPlatformFromUserAgent(): string | null {
  const ua = `${navigator.userAgent} ${navigator.platform}`;
  if (/Android/i.test(ua)) return "android";
  if (/iPhone|iPad|iPod|iOS/i.test(ua)) return "ios";
  return null;
}

function decodeBase64ToUint8Array(value: string) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function isShareCanceled(error: unknown): boolean {
  if (error instanceof DOMException) {
    return error.name === "AbortError";
  }
  return typeof error === "string" && error.toLowerCase().includes("abort");
}

/** 日志与诊断：级别调节、打开日志目录、导出日志包。 */
function LogsSection() {
  const { t } = useCcI18n();
  const embedState = useAbEmbedState();
  const [level, setLevelState] = useState<LogLevel>(getLogLevel());
  const [exporting, setExporting] = useState(false);
  const [platform, setPlatform] = useState<string | null>(() =>
    isTauriRuntime() || isAbEmbeddedRuntime()
      ? detectPlatformFromUserAgent()
      : "web",
  );
  const effectivePlatform = embedState.embedded
    ? (embedState.hostContext?.platform ?? platform ?? detectPlatformFromUserAgent())
    : platform;
  const isNativeMobile =
    effectivePlatform === "android" || effectivePlatform === "ios";

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let alive = true;
    invoke<string>("runtime_platform")
      .then((value) => {
        if (alive) setPlatform(value);
      })
      .catch(() => {
        /* 平台探测失败时沿用 UA 初值 */
      });
    return () => {
      alive = false;
    };
  }, []);

  const handleSelectLevel = (next: LogLevel) => {
    if (next === level) return;
    setLogLevel(next);
    setLevelState(next);
    toast.success(t("日志级别已切换为 {1}", [next.toUpperCase()]));
  };

  const handleOpenLogDir = async () => {
    if (embedState.embedded) {
      try {
        await openLogDirViaAbHost();
        reportSuccess("settings/logs", t("已打开日志文件夹"));
      } catch (error) {
        reportFailure("settings/logs", t("无法打开日志文件夹"), error);
      }
      return;
    }
    if (!isTauriRuntime()) return;
    try {
      await openPath(await appLogDir());
      reportSuccess("settings/logs", t("已打开日志文件夹"));
    } catch (error) {
      reportFailure("settings/logs", t("无法打开日志文件夹"), error);
    }
  };

  const handleExportArchive = async () => {
    setExporting(true);
    try {
      const clientDiagnostics = buildClientDiagnostics();
      if (embedState.embedded) {
        const archive = await buildEmbeddedLogsArchive(
          clientDiagnostics,
          embedState.hostContext,
        );
        const result = await exportLogBundleViaAbHost({
          fileName: archive.fileName,
          mimeType: archive.mimeType,
          dataBase64: archive.dataBase64,
          mode: isNativeMobile ? "share" : "save",
        });
        if (result.canceled) return;
        if (result.shared) {
          reportSuccess("settings/logs", t("已通过系统分享导出日志包"));
        } else {
          const sizeBytes = result.fileSize ?? archive.fileSize;
          reportSuccess(
            "settings/logs",
            t("日志包已保存（{1} KB）", [(sizeBytes / 1024).toFixed(1)]),
            { data: result },
          );
        }
        return;
      }
      const stamp = new Date()
        .toISOString()
        .replace(/[:T]/g, "-")
        .slice(0, 19);
      const targetPath = await save({
        title: t("导出日志包（含构建与设备信息）"),
        defaultPath: `astroboxcc-logs-${stamp}.tar.gz`,
        filters: [{ name: t("日志包"), extensions: ["gz"] }],
      });
      if (!targetPath) return;
      const result = await invoke<{
        savedPath: string;
        fileSize: number;
      }>("export_logs_archive", { targetPath, clientDiagnostics });
      reportSuccess(
        "settings/logs",
        t("日志包已保存（{1} KB）", [(result.fileSize / 1024).toFixed(1)]),
        { data: result },
      );
    } catch (error) {
      if (isShareCanceled(error)) return;
      reportFailure("settings/logs", t("导出日志包失败"), error);
    } finally {
      setExporting(false);
    }
  };

  const shareViaWebShareApi = async (archive: LogArchivePayload) => {
    if (typeof navigator.share !== "function") {
      throw new Error(t("当前环境不支持系统分享"));
    }
    const shareFile = new File(
      [decodeBase64ToUint8Array(archive.dataBase64)],
      archive.fileName,
      { type: archive.mimeType },
    );
    const shareData: ShareData = {
      files: [shareFile],
      title: archive.fileName,
    };
    if (
      typeof navigator.canShare === "function" &&
      !navigator.canShare(shareData)
    ) {
      throw new Error(t("当前环境不支持分享文件"));
    }
    await navigator.share(shareData);
  };

  const handleShareArchive = async () => {
    setExporting(true);
    try {
      if (embedState.embedded) {
        const archive = await buildEmbeddedLogsArchive(
          buildClientDiagnostics(),
          embedState.hostContext,
        );
        const result = await exportLogBundleViaAbHost({
          fileName: archive.fileName,
          mimeType: archive.mimeType,
          dataBase64: archive.dataBase64,
          mode: "share",
        });
        if (!result.canceled) {
          reportSuccess("settings/logs", t("已通过系统分享导出日志包"));
        }
        return;
      }
      const archive = await invoke<LogArchivePayload>("prepare_logs_archive");
      if (platform === "android") {
        await invoke("share_logs_archive", { payload: archive });
        reportSuccess("settings/logs", t("已通过系统分享导出日志包"));
      } else {
        await shareViaWebShareApi(archive);
        reportSuccess("settings/logs", t("已通过系统分享导出日志包"));
      }
    } catch (error) {
      if (isShareCanceled(error)) return;
      reportFailure("settings/logs", t("分享日志包失败"), error);
    } finally {
      setExporting(false);
    }
  };

  function buildClientDiagnostics() {
    const nav = navigator as Navigator & {
      deviceMemory?: number;
      connection?: {
        effectiveType?: string;
        downlink?: number;
        rtt?: number;
        saveData?: boolean;
      };
    };
    const screenInfo = window.screen
      ? {
          width: window.screen.width,
          height: window.screen.height,
          availWidth: window.screen.availWidth,
          availHeight: window.screen.availHeight,
          colorDepth: window.screen.colorDepth,
          pixelRatio: window.devicePixelRatio || 1,
        }
      : undefined;
    return {
      userAgent: navigator.userAgent,
      platform: navigator.platform || undefined,
      language: navigator.language || undefined,
      languages: navigator.languages?.length ? Array.from(navigator.languages) : undefined,
      timezone:
        Intl.DateTimeFormat().resolvedOptions().timeZone || undefined,
      screen: screenInfo,
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
      },
      hardwareConcurrency: navigator.hardwareConcurrency || undefined,
      deviceMemory: nav.deviceMemory,
      maxTouchPoints: navigator.maxTouchPoints,
      online: navigator.onLine,
      connection: nav.connection
        ? {
            effectiveType: nav.connection.effectiveType,
            downlink: nav.connection.downlink,
            rtt: nav.connection.rtt,
            saveData: nav.connection.saveData,
          }
        : undefined,
      tauri: isTauriRuntime(),
      probeUrls: [
        "https://api.github.com",
        "https://github.com",
        "https://astrobox-api.astralsight.space",
        "https://cas.astralsight.space",
        "https://astrobox.online",
      ],
    };
  }

  return (
    <SectionCard
      title={t("日志")}
      description={t("运行日志与资源发布/编辑流程记录，用于问题排查；敏感密钥已自动脱敏")}
    >
      <div className="flex flex-col gap-3 px-2 pb-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12px] text-white/50">{t("全局日志级别")}</span>
          <div className="flex overflow-hidden rounded-lg border border-white/[0.08]">
            {LOG_LEVEL_OPTIONS.map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => handleSelectLevel(option)}
                className={`px-3 py-1.5 font-mono-sarasa text-[11.5px] uppercase transition ${
                  option === level
                    ? "bg-emerald-400/[0.15] text-emerald-300"
                    : "text-white/55 hover:bg-white/[0.05] hover:text-white"
                }`}
              >
                {option}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {isNativeMobile ? (
            <Button
              variant="soft"
              size="2"
              disabled={exporting}
              onClick={() => void handleShareArchive()}
            >
              <ShareNetworkIcon size={15} />
              {exporting ? t("正在打包...") : t("分享日志包 (.tar.gz)")}
            </Button>
          ) : (
            <>
              <Button
                variant="soft"
                size="2"
                onClick={() => void handleOpenLogDir()}
              >
                <FolderOpenIcon size={15} />
                {t("打开日志文件夹")}</Button>
              <Button
                variant="soft"
                size="2"
                disabled={exporting}
                onClick={() => void handleExportArchive()}
              >
                <DownloadSimpleIcon size={15} />
                {exporting ? t("正在打包...") : t("拉取日志包 (.tar.gz)")}
              </Button>
            </>
          )}
        </div>
        <p className="text-[11.5px] leading-snug text-white/40">
          {isNativeMobile ? (
            <>
              {t("手机系统不允许直接打开应用日志目录，请通过系统分享导出日志包 （可选择「存储到文件」等保存位置）后再附上。日志包含最近运行日志与资源发布/编辑会话记录。 全局日志保留 7 天，资源会话日志保留 30 天。")}</>
          ) : (
            <>
              {t("日志包内含最近运行日志、资源发布/编辑会话记录以及构建与设备诊断信息， 可在反馈问题时附上。全局日志保留 7 天，资源会话日志保留 30 天。")}</>
          )}
        </p>
      </div>
    </SectionCard>
  );
}

function openExternal(url: string) {
  if (isAbEmbeddedRuntime()) {
    void openExternalUrlViaAbHost(url).then((ok) => {
      if (!ok) {
        window.open(url, "_blank", "noopener,noreferrer");
      }
    });
    return;
  }
  openUrl(url).catch(() =>
    window.open(url, "_blank", "noopener,noreferrer"),
  );
}

/** 设置分组中的单选项 */
function OptionCard({
  selected,
  pending,
  onClick,
  title,
  description,
  meta,
  disabled,
}: {
  selected: boolean;
  pending?: boolean;
  onClick: () => void;
  title: string;
  description: string;
  meta?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={disabled ? undefined : onClick}
      disabled={disabled}
      aria-pressed={selected}
      className={`group flex items-start gap-3 rounded-xl border px-4 py-3.5 text-left transition ${
        disabled
          ? "cursor-not-allowed border-white/[0.06] bg-white/[0.01] opacity-45"
          : selected
            ? "border-emerald-400/40 bg-emerald-400/[0.07]"
            : pending
              ? "border-amber-300/45 bg-amber-300/[0.07]"
              : "border-white/[0.08] bg-white/[0.02] hover:border-white/20 hover:bg-white/[0.045]"
      }`}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="truncate text-[13.5px] font-semibold text-white">
          {title}
        </span>
        <p className="text-[12px] leading-snug text-white/50">{description}</p>
        {meta && (
          <p className="mt-0.5 truncate font-mono-sarasa text-[11px] text-white/40">
            {meta}
          </p>
        )}
      </div>
      <span className="mt-0.5 shrink-0">
        {selected ? (
          <span className="flex size-[18px] items-center justify-center rounded-full bg-emerald-400 text-black">
            <CheckIcon size={12} weight="bold" />
          </span>
        ) : pending ? (
          <span className="block size-[18px] rounded-full border-2 border-amber-300/70" />
        ) : (
          <span className="block size-[18px] rounded-full border border-white/20 transition group-hover:border-white/45" />
        )}
      </span>
    </button>
  );
}

/** 打开外部链接的设置行 */
function LinkRow({
  title,
  subtitle,
  onClick,
  last,
}: {
  title: string;
  subtitle: string;
  onClick: () => void;
  last?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`group flex w-full items-center gap-3 px-2 py-3 text-left hover:bg-white/[0.035] ${
        last ? "" : "border-b border-white/[0.06]"
      }`}
    >
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-[13.5px] font-medium text-white">{title}</span>
        <span className="truncate text-[12px] text-white/45">{subtitle}</span>
      </div>
      <ArrowUpRightIcon
        size={15}
        className="shrink-0 text-white/30 transition group-hover:text-white/65"
      />
    </button>
  );
}

/** 切换布尔设置的设置行 */
function ToggleRow({
  title,
  subtitle,
  checked,
  onChange,
  last,
}: {
  title: string;
  subtitle: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  last?: boolean;
}) {
  return (
    <div
      role="switch"
      aria-checked={checked}
      tabIndex={0}
      onClick={() => onChange(!checked)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onChange(!checked);
        }
      }}
      className={`flex w-full cursor-pointer items-center gap-3 px-2 py-3 select-none hover:bg-white/[0.035] ${
        last ? "" : "border-b border-white/[0.06]"
      }`}
    >
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-[13.5px] font-medium text-white">{title}</span>
        <span className="truncate text-[12px] text-white/45">{subtitle}</span>
      </div>
      <Switch
        checked={checked}
        onCheckedChange={onChange}
        onClick={(event) => event.stopPropagation()}
      />
    </div>
  );
}

interface NavDragState {
  sectionId: string;
  itemId: string;
  items: NavLinkConfig[];
}

function NavItemSettingsRow({
  item,
  visible,
  draggable,
  dragging,
  onDragStart,
  onDragMove,
  onDragEnd,
  onDragCancel,
  onKeyboardMove,
  last,
}: {
  item: NavLinkConfig;
  visible: boolean;
  draggable: boolean;
  dragging: boolean;
  onDragStart: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onDragMove: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onDragEnd: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onDragCancel: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onKeyboardMove: (direction: -1 | 1) => void;
  last: boolean;
}) {
  const { t } = useCcI18n();
  const IconComponent = item.icon;
  const isAlwaysVisible = Boolean(item.alwaysVisible);

  return (
    <div
      data-nav-settings-item={item.id}
      className={`flex items-center gap-2 px-2 py-2.5 transition-colors ${dragging ? "bg-white/[0.08]" : ""} ${last ? "" : "border-b border-white/[0.06]"}`}
    >
      <button
        type="button"
        disabled={!draggable}
        aria-label={t("拖动排序{1}", [t(item.label)])}
        aria-pressed={dragging}
        className="flex size-8 shrink-0 touch-none items-center justify-center rounded-md text-white/35 outline-none transition-colors enabled:cursor-grab enabled:hover:bg-white/[0.06] enabled:hover:text-white/70 enabled:active:cursor-grabbing disabled:opacity-25"
        onPointerDown={onDragStart}
        onPointerMove={onDragMove}
        onPointerUp={onDragEnd}
        onPointerCancel={onDragCancel}
        onKeyDown={(event) => {
          if (event.key === "ArrowUp") {
            event.preventDefault();
            onKeyboardMove(-1);
          } else if (event.key === "ArrowDown") {
            event.preventDefault();
            onKeyboardMove(1);
          }
        }}
      >
        <DotsSixVerticalIcon size={18} weight="bold" aria-hidden="true" />
      </button>
      <IconComponent
        size={18}
        weight="regular"
        className="shrink-0 text-white/60"
        aria-hidden="true"
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[13.5px] font-medium text-white">
          {t(item.label)}
        </span>
        {isAlwaysVisible ? (
          <span className="text-[11px] text-white/40">{t("始终显示")}</span>
        ) : item.fixedPosition ? (
          <span className="text-[11px] text-white/40">{t("固定在导航底部")}</span>
        ) : null}
      </div>
      <Switch
        checked={isAlwaysVisible || visible}
        disabled={isAlwaysVisible}
        aria-label={t("显示{1}", [t(item.label)])}
        onCheckedChange={(checked) =>
          saveNavItemVisibility(item.id, checked)
        }
      />
    </div>
  );
}

function NavigationItemsSettings({
  preferences,
  roles,
}: {
  preferences: NavItemPreferences;
  roles: readonly string[];
}) {
  const { t } = useCcI18n();
  const embedState = useAbEmbedState();
  const hideAfdian = shouldHideAfdianInEmbed(embedState);
  const [dragState, setDragState] = useState<NavDragState | null>(null);
  const dragStateRef = useRef<NavDragState | null>(null);
  const availableSections = NAV_PREFERENCE_SECTIONS.filter(
    (section) => !(hideAfdian && isAfdianNavSection(section)),
  ).map((section) => ({
    section,
    items: sortNavItems(section.items, preferences.itemOrder).filter((item) =>
      isNavItemPermitted(item, roles),
    ),
  })).filter(({ items }) => items.length > 0);

  const updateDragState = (nextState: NavDragState | null) => {
    dragStateRef.current = nextState;
    setDragState(nextState);
  };

  const saveSectionOrder = (
    section: NavSectionConfig,
    orderedAvailableItems: readonly NavLinkConfig[],
  ) => {
    const availableIds = new Set(
      orderedAvailableItems.map((item) => item.id),
    );
    let availableIndex = 0;
    const orderedSectionItems = sortNavItems(
      section.items,
      preferences.itemOrder,
    ).map((item) =>
      availableIds.has(item.id)
        ? orderedAvailableItems[availableIndex++]
        : item,
    );

    const itemOrder = NAV_SECTIONS.flatMap((currentSection) => {
      const items =
        currentSection.id === section.id
          ? orderedSectionItems
          : sortNavItems(currentSection.items, preferences.itemOrder);
      return items.map((item) => item.id);
    });
    saveNavItemOrder(itemOrder);
  };

  const handleDragStart = (
    section: NavSectionConfig,
    items: readonly NavLinkConfig[],
    itemId: string,
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    updateDragState({ sectionId: section.id, itemId, items: [...items] });
  };

  const handleDragMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const current = dragStateRef.current;
    if (!current) return;

    const target = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>("[data-nav-settings-item]");
    const targetItemId = target?.dataset.navSettingsItem;
    if (!targetItemId || targetItemId === current.itemId) return;

    const currentIndex = current.items.findIndex(
      (item) => item.id === current.itemId,
    );
    const targetIndex = current.items.findIndex(
      (item) => item.id === targetItemId,
    );
    if (currentIndex < 0 || targetIndex < 0) return;

    const items = [...current.items];
    const [draggedItem] = items.splice(currentIndex, 1);
    items.splice(targetIndex, 0, draggedItem);
    updateDragState({ ...current, items });
  };

  const handleDragEnd = (
    section: NavSectionConfig,
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    const current = dragStateRef.current;
    if (current?.sectionId === section.id) {
      saveSectionOrder(section, current.items);
    }
    updateDragState(null);
  };

  const handleDragCancel = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    updateDragState(null);
  };

  const handleKeyboardMove = (
    section: NavSectionConfig,
    items: readonly NavLinkConfig[],
    itemId: string,
    direction: -1 | 1,
  ) => {
    const currentIndex = items.findIndex((item) => item.id === itemId);
    const targetIndex = currentIndex + direction;
    if (currentIndex < 0 || targetIndex < 0 || targetIndex >= items.length) {
      return;
    }

    const nextItems = [...items];
    [nextItems[currentIndex], nextItems[targetIndex]] = [
      nextItems[targetIndex],
      nextItems[currentIndex],
    ];
    saveSectionOrder(section, nextItems);
  };

  return (
    <div className="flex flex-col gap-3 px-2 pb-1">
      {availableSections.map(({ section, items }) => {
        const displayedItems =
          dragState?.sectionId === section.id ? dragState.items : items;
        const draggable =
          displayedItems.length > 1 && !displayedItems[0]?.fixedPosition;

        return (
          <div
            key={section.id}
            data-nav-settings-section={section.id}
            className="flex flex-col gap-1.5"
          >
            <p className="px-1 text-[12px] font-medium text-white/50">
              {section.title ? t(section.title) : t("常用")}
            </p>
            <div className="overflow-hidden rounded-lg border border-white/[0.08] bg-white/[0.02]">
              {displayedItems.map((item, index) => (
                <NavItemSettingsRow
                  key={item.id}
                  item={item}
                  visible={
                    item.alwaysVisible ||
                    !preferences.hiddenItemIds.includes(item.id)
                  }
                  draggable={draggable}
                  dragging={dragState?.itemId === item.id}
                  onDragStart={(event) =>
                    handleDragStart(section, displayedItems, item.id, event)
                  }
                  onDragMove={handleDragMove}
                  onDragEnd={(event) => handleDragEnd(section, event)}
                  onDragCancel={handleDragCancel}
                  onKeyboardMove={(direction) =>
                    handleKeyboardMove(
                      section,
                      displayedItems,
                      item.id,
                      direction,
                    )
                  }
                  last={index === displayedItems.length - 1}
                />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** 与 ToggleRow 同形制的设置行，右侧控件是下拉而非开关 */
function SelectRow({
  title,
  subtitle,
  children,
  last,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  last?: boolean;
}) {
  return (
    <div
      className={`flex w-full items-center gap-3 px-2 py-3 ${
        last ? "" : "border-b border-white/[0.06]"
      }`}
    >
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-[13.5px] font-medium text-white">{title}</span>
        {subtitle && (
          <span className="truncate text-[12px] text-white/45">{subtitle}</span>
        )}
      </div>
      <div className="ml-auto flex shrink-0 justify-end">{children}</div>
    </div>
  );
}

export type SettingsSectionId =
  | "accounts"
  | "aiAutoReply"
  | "uiScale"
  | "navigation";

export default function Settings({
  hideSections = [],
}: {
  /** 在复用该组件（如欢迎页的设置抽屉）时隐藏部分设置项。 */
  hideSections?: SettingsSectionId[];
}) {
  const hiddenSections = new Set(hideSections);
  const { t, preference: langPref, setPreference: setLangPref } = useCcI18n();
  const embedState = useAbEmbedState();
  const hideAfdian = shouldHideAfdianInEmbed(embedState);
  const location = useLocation();
  const accountState = useAccountState();
  const currentEnv = useRepoEnvId();
  const currentReviewMode = useReviewMode();
  const [pending, setPending] = useState<RepoEnvId | null>(null);
  const currentLoginMethod = useLoginMethod();
  const currentUiScale = useUiScale();
  const selectedUiScaleOption =
    UI_SCALE_OPTIONS.find((option) => option.factor === currentUiScale) ??
    UI_SCALE_OPTIONS.find((option) => option.factor === 1)!;
  const collapseAccountOnScroll = useNavAccountCollapse();
  const navItemPreferences = useNavItemPreferences();
  const navRoles = accountState.astrobox?.roles ?? [];
  const hasCustomNavItems =
    navItemPreferences.hiddenItemIds.length > 0 ||
    navItemPreferences.itemOrder.length > 0;
  const [appVersion, setAppVersion] = useState<string | null>(null);
  const [autoCheckDisabled, setAutoCheckDisabled] = useUpdateCheckDisabled();
  const [betaUpdateEnabled, setBetaUpdateEnabled] = useBetaUpdateEnabled();
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [updateDialogOpen, setUpdateDialogOpen] = useState(false);
  const [betaUpdatePrompt, setBetaUpdatePrompt] = useState<BetaUpdatePrompt | null>(null);
  const [betaUpdateDialogOpen, setBetaUpdateDialogOpen] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [checkingBetaUpdate, setCheckingBetaUpdate] = useState(false);
  const mediaCacheStats = useMediaCacheStats();
  const [mediaCacheLimitMb, setMediaCacheLimitMbState] = useState(() =>
    getMediaCacheLimitMb(),
  );
  const [clearingMediaCache, setClearingMediaCache] = useState(false);

  const handleSelectMediaCacheLimit = (value: string) => {
    const limitMb = Number(value);
    setMediaCacheLimitMb(limitMb);
    setMediaCacheLimitMbState(limitMb);
    toast.success(
      limitMb > 0
        ? t("图片缓存上限已设为 {1}", [MEDIA_CACHE_LIMIT_OPTIONS.find((option) => option.mb === limitMb)
              ?.label ?? `${limitMb} MB`])
        : t("已关闭图片持久缓存"),
    );
  };

  const handleClearMediaCache = async () => {
    setClearingMediaCache(true);
    try {
      clearMediaProxyCache();
      await clearMediaCache();
      toast.success(t("图片缓存已清空"));
    } catch (error) {
      toast.error(
        `清空图片缓存失败：${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      setClearingMediaCache(false);
    }
  };

  // 启动页候选与导航项同源，按当前账号权限过滤后再按导航分组合并，
  // 保证「选得到的启动页」永远等于「导航里存在的页面」。
  const currentStartupPage = useStartupPage();
  const startupPageOptions = STARTUP_PAGE_OPTIONS.filter((option) =>
    isNavItemPermitted(option, navRoles),
  );
  const startupPageGroups = [...startupPageOptions.reduce<
    Map<string, StartupPageOption[]>
  >((accumulator, option) => {
    const bucket = accumulator.get(option.group) ?? [];
    bucket.push(option);
    accumulator.set(option.group, bucket);
    return accumulator;
  }, new Map())];
  const currentStartupOption = startupPageOptions.find(
    (option) => option.path === currentStartupPage,
  );
  const startupPageHint = currentStartupOption
    ? t("打开软件后直接进入「{1}」", [currentStartupOption.label])
    : t("打开软件后直接进入概览页");

  useEffect(() => {
    if (location.hash !== "#accounts" && location.hash !== "#afdian-account") return;
    const frame = requestAnimationFrame(() => {
      document.getElementById(location.hash.slice(1))?.scrollIntoView({ block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [location.hash]);

  useEffect(() => {
    let alive = true;
    import("@tauri-apps/api/app")
      .then(({ getVersion }) => getVersion())
      .then((v) => {
        if (alive) setAppVersion(v);
      })
      .catch(() => {
        /* 非 Tauri 环境无法读取应用版本 */
      });
    return () => {
      alive = false;
    };
  }, []);

  const handleSelectLoginMethod = (id: AstroboxLoginMethod) => {
    if (id === currentLoginMethod) return;
    saveLoginMethod(id);
    toast.success(t("已切换到 {1}", [LOGIN_METHODS[id].label]));
  };

  const handleSelectUiScale = (factor: number) => {
    if (factor === currentUiScale) return;
    const option = UI_SCALE_OPTIONS.find((item) => item.factor === factor);
    saveUiScale(factor);
    toast.success(
      option ? t("界面显示比例已调整为 {1}", [option.label]) : t("界面显示比例已更新"),
    );
  };

  const handleSelect = (id: RepoEnvId) => {
    if (id === currentEnv) return;
    setPending(id);
  };

  const handleSelectReviewMode = (id: PublishMode) => {
    if (id === currentReviewMode) return;
    saveReviewMode(id);
    toast.success(t("审核已切换到 {1}", [PUBLISH_MODES[id].label]));
  };

  const confirmSwitch = () => {
    if (!pending) return;
    saveRepoEnvId(pending);
    toast.success(t("已切换到 {1}", [REPO_ENVS[pending].label]));
    setPending(null);
  };

  const reload = () => {
    window.location.reload();
  };

  const handleCheckUpdate = async () => {
    if (checkingUpdate) return;
    if (!isTauriRuntime() && !appVersion) {
      toast.info(ccT("更新检测仅支持桌面端应用。"));
      return;
    }
    setCheckingUpdate(true);
    try {
      const version =
        appVersion ??
        (await import("@tauri-apps/api/app").then((m) => m.getVersion()));
      if (!version) throw new Error(t("无法读取当前应用版本号。"));
      const update = await checkForUpdate(version);
      if (update) {
        // 手动检查无视「忽略此版本」，始终弹出
        setUpdateInfo(update);
        setUpdateDialogOpen(true);
      } else {
        toast.success(t("当前已是最新版本（v{1}）", [version]));
      }
    } catch (err) {
      toast.error(
        `检查更新失败：${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleCheckBetaUpdate = async () => {
    if (checkingBetaUpdate) return;
    // 浏览器端 `bun dev` 没有 Tauri 版本号，开发模式允许手动触发以便预览弹窗。
    if (!isTauriRuntime() && !appVersion && !import.meta.env.DEV) {
      toast.info(ccT("Beta 更新检测仅支持桌面端应用。"));
      return;
    }
    setCheckingBetaUpdate(true);
    try {
      // 手动检查绕过缓存，并与当前安装的构建做比较
      const result = await checkForBetaUpdate({ force: true });
      if (result.status === "none") {
        toast.info(ccT("未找到可用的 GitHub Actions 构建产物。"));
        return;
      }
      if (result.status === "up-to-date") {
        toast.success(
          t("当前已是最新 Beta 构建（{1}）", [result.info.buildLabel]),
        );
        return;
      }
      // 手动检查无视「忽略此构建」，始终弹出
      setBetaUpdatePrompt(result.prompt);
      setBetaUpdateDialogOpen(true);
    } catch (err) {
      toast.error(
        `检查 Beta 更新失败：${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setCheckingBetaUpdate(false);
    }
  };


  return (
    <Page>
      <div className="mx-auto max-w-6xl px-2 w-full pt-1.5 pb-6 flex flex-col gap-4">
        {!hiddenSections.has("accounts") && (
          <section id="accounts">
            <AccountsSection />
          </section>
        )}
        {!hiddenSections.has("accounts") && (
          <section id="support-contacts">
            <SupportContactsSection />
          </section>
        )}
        <SectionCard
          title={t("settings.language.title")}
          description={t("settings.language.description")}
        >
          <SelectRow
            title={t("settings.language.label")}
            subtitle={t("settings.language.description")}
            last
          >
            <Select.Root
              value={langPref}
              onValueChange={(value) => {
                const next = value as CcLangPreference;
                setLangPref(next);
                const label =
                  next === "auto"
                    ? t("settings.language.auto")
                    : t(`lang.${next}`);
                toast.success(t("settings.language.updated", { lang: label }));
              }}
            >
              <Select.Trigger aria-label={t("settings.language.label")} />
              <Select.Content>
                <Select.Item value="auto">
                  {t("settings.language.auto")}
                </Select.Item>
                {CC_SUPPORTED_LANGS.map((code) => (
                  <Select.Item key={code} value={code}>
                    {t(`lang.${code}`)}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select.Root>
          </SelectRow>
        </SectionCard>
        {!hiddenSections.has("aiAutoReply") && !hideAfdian && (
          <AfdianAiAutoReplySection />
        )}

        {/* 界面显示比例 */}
        {!hiddenSections.has("uiScale") && (
        <SectionCard
          title={t("界面显示比例")}
          description={t("调整手机、平板和桌面窗口中的整体界面比例，修改立即生效。放大 UI 比例可能导致不可预见的 UI 细节问题")}
        >
          <div className="flex flex-col gap-2 px-2 pb-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[12px] text-white/50">{t("显示比例")}</span>
              <div className="flex flex-wrap overflow-hidden rounded-lg border border-white/[0.08]">
                {UI_SCALE_OPTIONS.map((option) => {
                  const selected = option.factor === currentUiScale;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => handleSelectUiScale(option.factor)}
                      aria-pressed={selected}
                      className={`px-3 py-1.5 text-[12.5px] transition ${
                        selected
                          ? "bg-emerald-400/[0.15] text-emerald-300"
                          : "text-white/55 hover:bg-white/[0.05] hover:text-white"
                      }`}
                    >
                      {t(option.label)}
                    </button>
                  );
                })}
              </div>
            </div>
            <p className="text-[11.5px] leading-snug text-white/40">
              {t(selectedUiScaleOption.description)}
              {t("导航、提示和浮层会同步缩放；系统安全区与 macOS 原生标题栏区域保持原始尺寸。壁纸编辑器不随比例缩放。 此设置仅保存在本设备。")}</p>
          </div>
        </SectionCard>
        )}

        {/* 导航 */}
        {!hiddenSections.has("navigation") && (
        <SectionCard
          title={t("导航")}
          description={t("选择导航栏中显示的项目，拖动左侧手柄调整组内顺序")}
          headerExtra={
            <Button
              type="button"
              size="1"
              variant="ghost"
              color="gray"
              disabled={!hasCustomNavItems}
              onClick={() => {
                resetNavItemPreferences();
                toast.success(t("已恢复默认导航设置"));
              }}
            >
              <ArrowCounterClockwiseIcon size={14} />
              {t("恢复默认")}</Button>
          }
        >
          <SelectRow
            title={t("默认打开页面")}
            subtitle={startupPageHint}
          >
            <Select.Root
              value={currentStartupPage}
              onValueChange={(path: string) => {
                saveStartupPage(path);
                const target = STARTUP_PAGE_OPTIONS.find(
                  (option) => option.path === path,
                );
                toast.success(t("启动页面已设为 {1}", [t(target?.label ?? "概览")]));
              }}
            >
              <Select.Trigger aria-label={t("默认打开页面")} />
              <Select.Content>
                {startupPageGroups.map(([group, groupOptions]) => (
                  <Select.Group key={group}>
                    <Select.Label>{t(group)}</Select.Label>
                    {groupOptions.map((option) => (
                      <Select.Item key={option.id} value={option.path}>
                        {t(option.label)}
                      </Select.Item>
                    ))}
                  </Select.Group>
                ))}
              </Select.Content>
            </Select.Root>
          </SelectRow>
          <ToggleRow
            title={t("账号区域随滚动收缩")}
            subtitle={t("滚动导航内容时收起顶部账号信息，方便浏览更多功能")}
            checked={collapseAccountOnScroll}
            onChange={saveNavAccountCollapse}
          />
          <NavigationItemsSettings
            preferences={navItemPreferences}
            roles={navRoles}
          />
        </SectionCard>
        )}

        {/* 资源仓库环境 */}
        <SectionCard
          title={t("资源仓库环境")}
          description={t("当前：{1}/{2}", [REPO_ENVS[currentEnv].owner, REPO_ENVS[currentEnv].repoName])}
        >
          <div className="flex justify-end px-2">
            <Button variant="ghost" color="gray" onClick={reload}>
              <ArrowClockwiseIcon size={15} />
              {t("刷新页面")}</Button>
          </div>

          <div className="grid gap-2.5 md:grid-cols-2">
            {(Object.values(REPO_ENVS) as Array<(typeof REPO_ENVS)[RepoEnvId]>).map(
              (env) => (
                <OptionCard
                  key={env.id}
                  selected={env.id === currentEnv}
                  pending={env.id === pending}
                  onClick={() => handleSelect(env.id)}
                  title={t(env.label)}
                  description={t(env.description)}
                  meta={`${env.owner}/${env.repoName}@${env.defaultBranch}`}
                />
              ),
            )}
          </div>

          {pending && (
            <div className="flex flex-col gap-2">
              <Callout.Root color="amber">
                <Callout.Icon>
                  <WarningIcon size={16} />
                </Callout.Icon>
                <Callout.Text>
                  {t("即将切换到")} <strong>{t(REPO_ENVS[pending].label)}</strong>
                  {t("。已加载的本地草稿、缓存的设备目录仍会保留，建议切换后刷新页面再继续编辑。")}</Callout.Text>
              </Callout.Root>
              <div className="flex gap-2">
                <Button onClick={confirmSwitch}>{t("确认切换")}</Button>
                <Button variant="soft" onClick={() => setPending(null)}>
                  {t("取消")}</Button>
              </div>
            </div>
          )}
        </SectionCard>

        {/* 审核模式 */}
        <SectionCard
          title={t("审核模式")}
          description={t("当前：{1}", [t(PUBLISH_MODES[currentReviewMode].label)])}
        >
          <div className="grid gap-2.5 md:grid-cols-2">
            {(
              Object.values(PUBLISH_MODES) as Array<
                (typeof PUBLISH_MODES)[PublishMode]
              >
            ).map((mode) => (
              <OptionCard
                key={mode.id}
                selected={mode.id === currentReviewMode}
                onClick={() => handleSelectReviewMode(mode.id)}
                title={t(mode.label)}
                description={t(mode.description)}
              />
            ))}
          </div>
        </SectionCard>

        {/* 图片缓存 */}
        <SectionCard
          title={t("图片缓存")}
          description={t("当前已用 {1} · {2} 张", [formatMediaCacheSize(mediaCacheStats.usedBytes), mediaCacheStats.entries])}
        >
          <SelectRow
            title={t("缓存容量上限")}
            subtitle={t("只缓存以提交 SHA 定位的图片；分支引用的图片不落盘，手动重新检查也会强制刷新")}
          >
            <Select.Root
              value={String(mediaCacheLimitMb)}
              onValueChange={handleSelectMediaCacheLimit}
            >
              <Select.Trigger aria-label={t("图片缓存容量上限")} />
              <Select.Content>
                {MEDIA_CACHE_LIMIT_OPTIONS.map((option) => (
                  <Select.Item key={option.mb} value={String(option.mb)}>
                    {t(option.label)}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select.Root>
          </SelectRow>
          <button
            type="button"
            onClick={() => void handleClearMediaCache()}
            disabled={clearingMediaCache || mediaCacheStats.usedBytes === 0}
            className="group flex w-full items-center gap-3 px-2 py-3 text-left transition hover:bg-white/[0.035] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="text-[13.5px] font-medium text-white">
                {t("清空图片缓存")}</span>
              <span className="truncate text-[12px] text-white/45">
                {t("删除本地已缓存的审核页图片，下次进入会重新下载")}</span>
            </div>
            {clearingMediaCache ? (
              <Spinner size="1" />
            ) : (
              <TrashIcon
                size={16}
                className="shrink-0 text-white/30 transition group-hover:text-white/65"
              />
            )}
          </button>
        </SectionCard>

        {/* AstroBox 登录方式 */}
        <SectionCard
          title={t("AstroBox 登录方式")}
          description={t("桌面客户端打开登录页面的方式")}
        >
          <div className="grid gap-2.5 md:grid-cols-2">
            {(
              Object.values(LOGIN_METHODS) as Array<
                (typeof LOGIN_METHODS)[AstroboxLoginMethod]
              >
            ).map((method) => (
              <OptionCard
                key={method.id}
                selected={method.id === currentLoginMethod}
                onClick={() => handleSelectLoginMethod(method.id)}
                title={t(method.label)}
                description={t(method.description)}
              />
            ))}
          </div>
        </SectionCard>

        {/* 日志与诊断 */}
        <LogsSection />

        {/* 关于与法律（嵌入 AstroBox 内使用时隐藏更新检测、用户协议与隐私政策） */}
        <SectionCard
          title={embedState.embedded ? t("关于") : t("关于与法律")}
          description={
            embedState.embedded
              ? t("官方网站与版本信息")
              : t("协议、隐私、更新与版本信息")
          }
        >
            {!embedState.embedded && (
              <>
                <button
                  type="button"
                  onClick={() => void handleCheckUpdate()}
                  disabled={checkingUpdate}
                  className={`group flex w-full items-center gap-3 px-2 py-3 text-left hover:bg-white/[0.035] border-b border-white/[0.06]`}
                >
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="text-[13.5px] font-medium text-white">
                      {t("检查更新")}{checkingUpdate ? "…" : ""}
                    </span>
                    <span className="truncate text-[12px] text-white/45">
                      {appVersion
                        ? t("当前版本 v{1}，前往 GitHub 查看最新版本", [appVersion])
                        : t("前往 GitHub 查看最新版本")}
                    </span>
                  </div>
                  {checkingUpdate ? (
                    <Spinner size="1" />
                  ) : (
                    <ArrowUpRightIcon
                      size={15}
                      className="shrink-0 text-white/30 transition group-hover:text-white/65"
                    />
                  )}
                </button>
                <ToggleRow
                  title={t("自动检查更新")}
                  subtitle={t("启动时自动检测新版本并弹窗提示")}
                  checked={!autoCheckDisabled}
                  onChange={(next) => setAutoCheckDisabled(!next)}
                />
                <button
                  type="button"
                  onClick={() => void handleCheckBetaUpdate()}
                  disabled={checkingBetaUpdate || !betaUpdateEnabled}
                  className={`group flex w-full items-center gap-3 px-2 py-3 text-left hover:bg-white/[0.035] border-b border-white/[0.06] ${!betaUpdateEnabled ? "opacity-50" : ""}`}
                >
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="text-[13.5px] font-medium text-white">
                      {t("检查 Beta 更新 (Actions Artifacts)")}{checkingBetaUpdate ? "…" : ""}
                    </span>
                    <span className="truncate text-[12px] text-white/45">
                      {t("检测 GitHub Actions 最新构建产物")}</span>
                  </div>
                  {checkingBetaUpdate ? (
                    <Spinner size="1" />
                  ) : (
                    <ArrowUpRightIcon
                      size={15}
                      className="shrink-0 text-white/30 transition group-hover:text-white/65"
                    />
                  )}
                </button>
                <ToggleRow
                  title={t("启用 Beta 更新检测")}
                  subtitle={t("检测 GitHub Actions 构建产物而非正式 Release（默认关闭）")}
                  checked={betaUpdateEnabled}
                  onChange={setBetaUpdateEnabled}
                />
                <LinkRow
                  title={t("用户协议")}
                  subtitle={t("AstroBox 最终用户许可协议（EULA）")}
                  onClick={() => openExternal(EULA_URL)}
                />
                <LinkRow
                  title={t("隐私政策")}
                  subtitle={t("了解我们如何收集与处理你的数据")}
                  onClick={() => openExternal(PRIVACY_URL)}
                />
              </>
            )}
            <LinkRow
              title={t("官方网站")}
              subtitle="astrobox.online"
              onClick={() => openExternal(WEBSITE_URL)}
              last
            />
        </SectionCard>

        <p className="text-center text-[11.5px] text-white/35">
          AstroBox CreatorConsole
          {appVersion ? ` · v${appVersion}` : ""}
        </p>

        {!embedState.embedded && (
          <>
            <UpdateAvailableDialog
              info={updateInfo}
              open={updateDialogOpen}
              onOpenChange={setUpdateDialogOpen}
            />

            <BetaUpdateAvailableDialog
              prompt={betaUpdatePrompt}
              open={betaUpdateDialogOpen}
              onOpenChange={setBetaUpdateDialogOpen}
            />
          </>
        )}
      </div>
    </Page>
  );
}
