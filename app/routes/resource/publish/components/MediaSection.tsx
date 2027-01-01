import { useCcI18n } from "~/i18n/core";
import {
  ArrowClockwiseIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  CropIcon,
  DotsSixVerticalIcon,
  FileImageIcon,
  FilmStripIcon,
  GifIcon,
  ImagesSquareIcon,
  InfoIcon,
  PlayCircleIcon,
  SquareIcon,
  UploadSimpleIcon,
  XCircleIcon,
  XIcon,
} from "@phosphor-icons/react";
import { Badge, Button } from "@radix-ui/themes";
import { useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { Dialog, Spinner } from "~/components/ScaleAwareThemes";
import { publishPreviewsMin } from "~/logic/publish/pre-publish-checks";
import type { ResourceType } from "~/logic/publish/resource-type";
import {
  countIndependentPreviews,
  previewReusesCover,
} from "~/logic/publish/preview-reuse";
import { useMediaFileDrop } from "~/logic/publish/use-media-file-drop";
import type { PublishFieldKey } from "~/logic/publish/validation";
import type { FieldHelpItem, UploadItem } from "./shared";
import { FieldHelpButton, FieldHelpDialog, SectionCard } from "./shared";
import { PublishCoverPreview } from "./PublishCoverPreview";

interface MediaSectionProps {
  previews: UploadItem[];
  previewUploading?: boolean;
  previewProcessingId?: string | null;
  icon: UploadItem | null;
  iconUploading?: boolean;
  cover: UploadItem | null;
  resourceName: string;
  sensitive: boolean;
  /** 当前资源类型；决定预览图数量下限（表盘/模块/资源包只需一张）。 */
  resourceType?: ResourceType;
  /** 目录里的付费类型；封面预览据此显示与客户端一致的右上角付费标签。 */
  paidType?: string;
  onPreviewUpload: (files: File[]) => void | Promise<void>;
  onRemovePreview: (id: string) => void;
  onReorderPreview: (fromId: string, toId: string) => void;
  onMovePreviewToSlot: (fromIndex: number, slot: number) => void;
  onIconUpload: (files: File[]) => void | Promise<void>;
  onCoverUpload: (files: File[]) => void | Promise<void>;
  onRemoveIcon: () => void;
  onRemoveCover: () => void;
  onMediaDimensions: (
    kind: "preview" | "icon" | "cover",
    id: string,
    width: number,
    height: number,
  ) => void;
  onRetryMedia: (
    kind: "preview" | "icon" | "cover",
    id: string,
  ) => Promise<void>;
}

function buildMediaFieldHelp(previewsMin: number): FieldHelpItem[] {
  return [
  {
    group: "上传",
    label: "上传方式",
    icon: <UploadSimpleIcon size={16} weight="duotone" />,
    description:
      "点击选择或将图片拖入对应区域。与封面相同的图片会复用封面文件，不再重复上传。",
  },
  {
    group: "上传",
    label: "文件格式",
    icon: <FileImageIcon size={16} weight="duotone" />,
    description: "使用 PNG / JPEG / WebP 等位图；SVG 不支持，新增 GIF 也会被拒绝，请先转换为 WebP。",
  },
  {
    group: "动图",
    label: "只有预览图支持动图",
    icon: <GifIcon size={16} weight="duotone" />,
    description:
      "图标与封面必须是静态图片，上传动图会被直接拒绝；需要动画效果时请放进预览图。",
  },
  {
    group: "动图",
    label: "动图大小与限制",
    icon: <FilmStripIcon size={16} weight="duotone" />,
    description:
      "动图必须是 WebP，每张 ≤1MB，峰值帧率 ≤144fps；普通静态图片每张 ≤600KB。",
  },
  {
    group: "规格",
    label: "预览图",
    icon: <ImagesSquareIcon size={16} weight="duotone" />,
    description: `预览图至少 ${previewsMin} 张；图标与封面各需一张。与封面相同的图片会复用封面文件，不计入最低数量。`,
  },
  {
    group: "规格",
    label: "图标",
    icon: <SquareIcon size={16} weight="duotone" />,
    description: "宽高比 1:1；不支持动图；体积 ≤100KB。",
  },
  {
    group: "规格",
    label: "封面",
    icon: <CropIcon size={16} weight="duotone" />,
    description: "宽高比 3:2；不支持动图；体积 ≤600KB。",
  },
  {
    group: "规格",
    label: "动态表盘",
    icon: <PlayCircleIcon size={16} weight="duotone" />,
    description: "建议提供一张动图预览，直观展示表盘的动画效果。",
  },
  ];
}

function formatFileSize(size?: number): string {
  if (size == null || !Number.isFinite(size)) return "-";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * 编辑页的远端媒体加载是异步的：占位项先上屏，代理地址拿到后再替换 url。
 * 加载失败时提供与审核页一致的覆盖层重试，避免只能退出重进。
 */
function MediaImage({
  item,
  className,
  onLoad,
  onRetry,
}: {
  item: UploadItem;
  className?: string;
  onLoad?: (width: number, height: number) => void;
  onRetry: () => Promise<void>;
}) {
  const { t } = useCcI18n();
  const [failed, setFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    setFailed(false);
    setRetrying(false);
  }, [item.url]);

  return (
    <>
      {item.url ? (
        <img
          src={item.url}
          alt={item.name}
          className={className}
          onLoad={(event) => {
            const image = event.currentTarget;
            if (image.naturalWidth && image.naturalHeight) {
              onLoad?.(image.naturalWidth, image.naturalHeight);
            }
          }}
          onError={() => setFailed(true)}
        />
      ) : (
        <span
          className={`flex min-h-24 min-w-16 items-center justify-center bg-white/[0.03] ${className ?? ""}`}
          aria-label={t("图片加载中")}
        >
          <Spinner size="2" />
        </span>
      )}
      {failed && (
        <span
          role="button"
          tabIndex={0}
          aria-label={t("图片加载失败，点击重试")}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (retrying) return;
            setRetrying(true);
            void onRetry()
              .then(() => setFailed(false))
              .catch(() => {})
              .finally(() => setRetrying(false));
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            event.stopPropagation();
            if (retrying) return;
            setRetrying(true);
            void onRetry()
              .then(() => setFailed(false))
              .catch(() => {})
              .finally(() => setRetrying(false));
          }}
          className="absolute inset-0 z-10 flex cursor-pointer flex-col items-center justify-center gap-1 rounded-md bg-black/60 px-2 text-center text-[11px] text-white/85 transition hover:bg-black/70"
        >
          {retrying ? (
            <Spinner size="1" />
          ) : (
            <ArrowClockwiseIcon size={16} />
          )}
          {retrying ? t("重试中...") : t("加载失败，点击重试")}
        </span>
      )}
    </>
  );
}

function MediaTile({
  label,
  hint,
  media,
  uploading,
  emptyClassName,
  mediaClassName,
  imageClassName,
  fieldKey,
  dropActive,
  coverPreview,
  onPick,
  onRemove,
  onDimensions,
  onRetry,
}: {
  label: string;
  hint: ReactNode;
  media: UploadItem | null;
  uploading?: boolean;
  emptyClassName?: string;
  mediaClassName?: string;
  imageClassName?: string;
  coverPreview?: Omit<ComponentProps<typeof PublishCoverPreview>, "renderImage">;
  /** 校验失败时滚动闪烁的锚点，取值见 PublishFieldKey。 */
  fieldKey?: PublishFieldKey;
  dropActive?: boolean;
  onPick: () => void;
  onRemove: () => void;
  onDimensions?: (width: number, height: number) => void;
  onRetry?: () => Promise<void>;
}) {
  const { t } = useCcI18n();
  const renderImage = (className: string) => media && (
    <MediaImage
      item={media}
      className={className}
      onLoad={onDimensions}
      onRetry={onRetry ?? (async () => {})}
    />
  );
  return (
    <div
      data-publish-field={fieldKey}
      data-media-drop-target={fieldKey}
      className={`relative flex min-w-0 flex-col gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-3 ${dropActive ? "ring-2 ring-blue-400 bg-blue-400/10" : ""}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-white">{label}</p>
          <p className="text-xs text-white/55">{hint}</p>
        </div>
        {media && (
          <button
            type="button"
            className="rounded-full p-1 text-white/55 transition hover:bg-red-500/15 hover:text-red-300"
            onClick={onRemove}
            aria-label={t("移除{1}", [label])}
          >
            <XIcon size={16} weight="bold" />
          </button>
        )}
      </div>

      {uploading ? (
        <div className="flex h-36 flex-col items-center justify-center gap-3 rounded-lg border border-white/10 bg-black/25 text-sm text-white/70">
          <p>{t("正在压缩图标...")}</p>
          <div className="h-1.5 w-3/4 overflow-hidden rounded-full bg-white/10">
            <div className="h-full w-1/2 animate-pulse rounded-full bg-blue-400" />
          </div>
        </div>
      ) : media ? (
        <div
          data-media-image={fieldKey}
          className={coverPreview
            ? "min-w-0"
            : `relative flex min-h-56 items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-black/25 ${mediaClassName || ""}`}
        >
          {coverPreview ? (
            <PublishCoverPreview key={media.id} {...coverPreview} renderImage={renderImage} />
          ) : renderImage(imageClassName || "h-full w-full object-cover")}
        </div>
      ) : (
        <button
          type="button"
          className={`flex w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-white/15 bg-black/20 text-center text-sm text-white/55 transition-all duration-200 hover:-translate-y-0.5 hover:border-white/35 hover:bg-white/[0.06] hover:text-white/85 ${
            emptyClassName || "h-36"
          }`}
          onClick={onPick}
        >
          <UploadSimpleIcon size={24} weight="duotone" />
          {t("点击选择或拖入图片")}</button>
      )}
      {dropActive && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-xl bg-black/70 text-sm font-medium text-blue-200" aria-live="polite">
          {t("松开以")}{media ? t("替换") : t("导入")}{label}
        </div>
      )}
    </div>
  );
}

/** 高次幂的缓入缓出，两端很平、中间很陡。 */
function easeInOutPow(t: number, power: number) {
  const clamped = Math.min(1, Math.max(0, t));
  const scale = 2 ** (power - 1);
  if (clamped < 0.5) return scale * clamped ** power;
  return 1 - (-2 * clamped + 2) ** power / 2;
}

function easeInOutPowInverse(amount: number, power: number) {
  const clamped = Math.min(1, Math.max(0, amount));
  const scale = 2 ** (power - 1);
  if (clamped < 0.5) return (clamped / scale) ** (1 / power);
  return 1 - ((1 - clamped) / scale) ** (1 / power);
}

function PreviewCard({
  item,
  index,
  count,
  width,
  showProgress,
  reusesCover,
  onGripPointerDown,
  onOpen,
  onMove,
  onRemove,
  onLoad,
  onRetry,
}: {
  item: UploadItem;
  index: number;
  count: number;
  width: number;
  showProgress: boolean;
  /** 这张图与封面是同一素材，不参与预览图最低数量计算。 */
  reusesCover?: boolean;
  onGripPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
  onOpen: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onMove: (direction: -1 | 1) => void;
  onRemove: () => void;
  onLoad?: (width: number, height: number) => void;
  onRetry?: () => Promise<void>;
}) {
  const { t } = useCcI18n();
  return (
    <div
      data-preview-slot=""
      data-preview-id={item.id}
      data-preview-index={index}
      className="group relative shrink-0 rounded-xl border border-white/10 bg-white/[0.03] p-2"
      style={{ width }}
    >
      <button
        type="button"
        className="relative block w-full overflow-hidden rounded-lg border border-white/10 bg-black/25"
        onClick={onOpen}
      >
        <MediaImage
          item={item}
          className="h-64 w-full object-contain"
          onLoad={onLoad}
          onRetry={onRetry ?? (async () => {})}
        />
        {item.imageMeta?.animated && (
          <span className="absolute left-2 top-2 rounded border border-sky-300/30 bg-black/65 px-1.5 py-0.5 text-[10px] font-medium text-sky-200">
            {t("动图")}</span>
        )}
        {reusesCover && (
          <span className="absolute right-2 top-2 rounded border border-amber-300/30 bg-black/65 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
            {t("复用封面")}</span>
        )}
        {item.processing && (
          <>
            <div className="absolute inset-0 bg-black/55" />
            {showProgress && (
              <div className="absolute left-1 right-1 top-1 h-1.5 overflow-hidden rounded-full bg-white/15">
                <div
                  className="h-full rounded-full bg-blue-400 transition-all"
                  style={{ width: `${Math.min(100, item.progress || 0)}%` }}
                />
              </div>
            )}
          </>
        )}
      </button>
      <div className="mt-2 flex items-center gap-1">
        <div
          role="button"
          tabIndex={0}
          aria-label={t("拖动排序")}
          className="cursor-grab touch-none rounded p-1 text-white/40 active:cursor-grabbing"
          onPointerDown={onGripPointerDown}
        >
          <DotsSixVerticalIcon size={15} weight="bold" />
        </div>
        <span className="min-w-0 flex-1 truncate text-xs text-white/70">
          {item.name}
        </span>
        <button
          type="button"
          disabled={index === 0}
          className="rounded p-1 text-white/50 transition hover:bg-white/10 hover:text-white disabled:opacity-20"
          onClick={() => onMove(-1)}
          aria-label={t("前移")}
        >
          <ArrowLeftIcon size={14} />
        </button>
        <button
          type="button"
          disabled={index === count - 1}
          className="rounded p-1 text-white/50 transition hover:bg-white/10 hover:text-white disabled:opacity-20"
          onClick={() => onMove(1)}
          aria-label={t("后移")}
        >
          <ArrowRightIcon size={14} />
        </button>
        <button
          type="button"
          className="rounded p-1 text-white/50 transition hover:bg-red-500/15 hover:text-red-300"
          onClick={onRemove}
          aria-label={t("移除预览图")}
        >
          <XCircleIcon size={15} weight="fill" />
        </button>
      </div>
      {item.imageMeta?.animated && (
        <div className="mt-1 px-1 text-[10px] text-sky-300/80">
          {(item.imageMeta.format === "png" ? "APNG" : item.imageMeta.format.toUpperCase())}
          {item.imageMeta.peakFps != null ? t(" · 峰值 {1}fps", [item.imageMeta.peakFps.toFixed(1)]) : ""}
          {item.imageMeta.frames != null ? t(" · {1} 帧", [item.imageMeta.frames]) : ""}
          {item.imageMeta.durationMs != null ? ` · ${(item.imageMeta.durationMs / 1000).toFixed(2)}s` : ""}
        </div>
      )}
    </div>
  );
}

export function MediaSection({
  previews,
  previewUploading,
  previewProcessingId,
  icon,
  iconUploading,
  cover,
  resourceName,
  sensitive,
  resourceType,
  paidType,
  onPreviewUpload,
  onRemovePreview,
  onReorderPreview,
  onMovePreviewToSlot,
  onIconUpload,
  onCoverUpload,
  onRemoveIcon,
  onRemoveCover,
  onMediaDimensions,
  onRetryMedia,
}: MediaSectionProps) {
  const { t } = useCcI18n();
  const previewsMin = publishPreviewsMin(resourceType);
  const mediaFieldHelp = useMemo(
    () => buildMediaFieldHelp(previewsMin),
    [previewsMin],
  );
  const viewportRef = useRef<HTMLDivElement>(null);
  const previewScrollerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const moveToSlotRef = useRef(onMovePreviewToSlot);
  const dragSessionRef = useRef<{
    pointerId: number;
    id: string;
    fromIndex: number;
    slot: number;
    scroll: number;
    visual: number;
    animFrom: number;
    animTo: number;
    animStart: number;
    landingWidth: number;
    cardCenterX: number;
    lastTick: number;
    ready: boolean;
    dropping: boolean;
  } | null>(null);
  const pointerListenersRef = useRef<{
    move: (event: PointerEvent) => void;
    up: (event: PointerEvent) => void;
  } | null>(null);
  const dropTimerRef = useRef<number | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const lightboxTriggerRef = useRef<HTMLButtonElement | null>(null);
  const {
    rootRef: mediaDropRef,
    activeTarget: mediaDropTarget,
    pickMediaFiles,
  } = useMediaFileDrop({
    onPreviewUpload,
    onIconUpload,
    onCoverUpload,
    previewUploading,
    iconUploading,
    disabled: lightboxIndex !== null,
  });
  const [showInfo, setShowInfo] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [edgePad, setEdgePad] = useState(0);
  const [dropping, setDropping] = useState(false);
  const [lifted, setLifted] = useState<{
    id: string;
    left: number;
    top: number;
    width: number;
  } | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  moveToSlotRef.current = onMovePreviewToSlot;

  const lightboxItem =
    lightboxIndex != null ? previews[lightboxIndex] ?? null : null;

  // 与封面相同的预览图复用同一仓库文件，不能拿来凑最低数量；卡片上会打标，
  // 数量文案也只统计独立预览图。
  const independentPreviews = countIndependentPreviews(previews, cover);

  useEffect(() => {
    const node = previewScrollerRef.current;
    if (!node) return;
    const handleWheel = (event: WheelEvent) => {
      if (node.scrollWidth <= node.clientWidth + 1) return;
      event.preventDefault();
      const delta =
        Math.abs(event.deltaX) > Math.abs(event.deltaY)
          ? event.deltaX
          : event.deltaY;
      node.scrollLeft += delta;
    };
    node.addEventListener("wheel", handleWheel, { passive: false });
    return () => node.removeEventListener("wheel", handleWheel);
  }, [previews.length]);

  const scrollPreview = (direction: -1 | 1) => {
    const nextIndex = Math.min(
      previews.length - 1,
      Math.max(0, activeIndex + direction),
    );
    scrollPreviewTo(nextIndex);
  };

  const previewWidthFor = (item: UploadItem): number => {
    if (!item.width || !item.height) return 240;
    const ratio = item.width / item.height;
    return Math.min(360, Math.max(180, Math.round(ratio * 208)));
  };

  const syncActivePreview = () => {
    if (dragSessionRef.current) return;
    const node = previewScrollerRef.current;
    if (!node) return;
    const cards = Array.from(
      node.querySelectorAll<HTMLElement>("[data-preview-index]"),
    );
    if (cards.length === 0) return;
    const center = node.scrollLeft + node.clientWidth / 2;
    let matchedIndex = 0;
    let minDistance = Number.POSITIVE_INFINITY;
    cards.forEach((card, index) => {
      const cardCenter = card.offsetLeft + card.offsetWidth / 2;
      const distance = Math.abs(cardCenter - center);
      if (distance < minDistance) {
        minDistance = distance;
        matchedIndex = index;
      }
    });
    setActiveIndex(matchedIndex);
  };

  const scrollPreviewTo = (index: number) => {
    const node = previewScrollerRef.current;
    if (!node) return;
    const cards = Array.from(
      node.querySelectorAll<HTMLElement>("[data-preview-index]"),
    );
    const target = cards[index];
    if (target) {
      node.scrollTo({
        left: Math.max(target.offsetLeft - 12, 0),
        behavior: "smooth",
      });
    }
  };

  const localScale = (node: HTMLElement) => {
    const layoutWidth = node.offsetWidth;
    if (layoutWidth <= 0) return 1;
    const scale = node.getBoundingClientRect().width / layoutWidth;
    return scale > 0.01 ? scale : 1;
  };

  const slotCards = () => {
    const list = listRef.current;
    if (!list) return [];
    return Array.from(list.querySelectorAll<HTMLElement>("[data-preview-slot]"));
  };

  /** 每个缝对齐到固定竖线时，滚动容器应处的 scrollLeft。 */
  const measureSlotScrollLefts = (scroller: HTMLElement, cards: HTMLElement[]) => {
    const scrollerRect = scroller.getBoundingClientRect();
    const lineX = scrollerRect.left + scrollerRect.width / 2;
    const transform = getComputedStyle(scroller).transform;
    const scale =
      !transform || transform === "none" ? 1 : new DOMMatrix(transform).a || 1;
    const toScrollLeft = (anchorX: number) =>
      scroller.scrollLeft + (anchorX - lineX) / (scale > 0.01 ? scale : 1);
    if (cards.length === 0) return [scroller.scrollLeft];
    const landing = dragSessionRef.current?.landingWidth ?? 0;
    const clearance = (landing / 2 + 8) * (scale > 0.01 ? scale : 1);
    const first = cards[0].getBoundingClientRect();
    const targets = [toScrollLeft(first.left - clearance)];
    for (let index = 0; index < cards.length - 1; index++) {
      const before = cards[index].getBoundingClientRect();
      const after = cards[index + 1].getBoundingClientRect();
      targets.push(toScrollLeft((before.right + after.left) / 2));
    }
    const last = cards[cards.length - 1].getBoundingClientRect();
    targets.push(toScrollLeft(last.right + clearance));
    return targets;
  };

  const detachPointerListeners = () => {
    const listeners = pointerListenersRef.current;
    if (!listeners) return;
    window.removeEventListener("pointermove", listeners.move);
    window.removeEventListener("pointerup", listeners.up);
    window.removeEventListener("pointercancel", listeners.up);
    pointerListenersRef.current = null;
  };

  const endDrag = () => {
    if (dropTimerRef.current != null) {
      window.clearTimeout(dropTimerRef.current);
      dropTimerRef.current = null;
    }
    if (scrollRafRef.current != null) {
      window.cancelAnimationFrame(scrollRafRef.current);
      scrollRafRef.current = null;
    }
    const scroller = previewScrollerRef.current;
    if (scroller) {
      scroller.style.width = "";
      scroller.style.maxWidth = "";
      scroller.style.transform = "";
      const node = scroller;
      window.setTimeout(() => {
        node.style.transition = "";
        node.style.transformOrigin = "";
      }, 170);
    }
    detachPointerListeners();
    dragSessionRef.current = null;
    setDraggingId(null);
    setLifted(null);
    setDropping(false);
    setEdgePad(0);
  };

  useEffect(() => {
    if (!draggingId) return;
    const scroller = previewScrollerRef.current;
    const session = dragSessionRef.current;
    if (!scroller || !session) return;
    scroller.style.transition = "transform 150ms ease";
    scroller.style.transformOrigin = "center center";
    scroller.style.transform = "scale(0.9)";
    const align = (markReady: boolean) => {
      const current = dragSessionRef.current;
      if (!current || current.dropping || current.ready) return;
      const targets = measureSlotScrollLefts(scroller, slotCards());
      if (targets.length === 0) return;
      const slot = Math.min(current.fromIndex, targets.length - 1);
      scroller.scrollLeft = Math.max(0, targets[slot]);
      current.slot = slot;
      current.scroll = scroller.scrollLeft;
      current.visual = scroller.scrollLeft;
      current.animFrom = scroller.scrollLeft;
      current.animTo = scroller.scrollLeft;
      current.animStart = 0;
      if (markReady) current.ready = true;
    };
    const frame = requestAnimationFrame(() => align(false));
    const timer = window.setTimeout(() => align(true), 160);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [draggingId, edgePad]);

  useEffect(() => {
    return () => {
      if (dropTimerRef.current != null) {
        window.clearTimeout(dropTimerRef.current);
      }
      if (scrollRafRef.current != null) {
        window.cancelAnimationFrame(scrollRafRef.current);
      }
      const listeners = pointerListenersRef.current;
      if (!listeners) return;
      window.removeEventListener("pointermove", listeners.move);
      window.removeEventListener("pointerup", listeners.up);
      window.removeEventListener("pointercancel", listeners.up);
    };
  }, []);

  const startGripDrag = (
    event: React.PointerEvent<HTMLDivElement>,
    id: string,
    index: number,
  ) => {
    if (previews.length < 2 || dragSessionRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    const card = event.currentTarget.closest("[data-preview-id]");
    const frame = viewportRef.current;
    const scroller = previewScrollerRef.current;
    if (!(card instanceof HTMLElement) || !frame || !scroller) return;
    const cardRect = card.getBoundingClientRect();
    const frameRect = frame.getBoundingClientRect();
    const uiScale = localScale(frame);
    const lockedWidth = scroller.clientWidth;
    const landingWidth = card.offsetWidth;
    scroller.style.width = `${lockedWidth}px`;
    scroller.style.maxWidth = `${lockedWidth}px`;
    dragSessionRef.current = {
      pointerId: event.pointerId,
      id,
      fromIndex: index,
      slot: index,
      scroll: scroller.scrollLeft,
      visual: scroller.scrollLeft,
      animFrom: scroller.scrollLeft,
      animTo: scroller.scrollLeft,
      animStart: 0,
      landingWidth,
      cardCenterX: cardRect.left + cardRect.width / 2,
      lastTick: 0,
      ready: false,
      dropping: false,
    };
    setEdgePad(lockedWidth / 2 + landingWidth / 2 + 8);
    setDropping(false);
    setLifted({
      id,
      left: (cardRect.left - frameRect.left) / uiScale,
      top: (cardRect.top - frameRect.top) / uiScale,
      width: cardRect.width / uiScale,
    });
    setDraggingId(id);

    const move = (ev: PointerEvent) => {
      const session = dragSessionRef.current;
      const frameNode = viewportRef.current;
      if (!session || session.dropping || ev.pointerId !== session.pointerId) return;
      if (!frameNode) return;
      ev.preventDefault();
      const frameRectNow = frameNode.getBoundingClientRect();
      const scaleNow = localScale(frameNode);
      session.cardCenterX =
        ev.clientX - (event.clientX - cardRect.left) + cardRect.width / 2;
      const rawLeft =
        (ev.clientX - frameRectNow.left - (event.clientX - cardRect.left)) / scaleNow;
      setLifted((current) =>
        current
          ? {
              ...current,
              left: Math.min(
                Math.max(0, frameNode.clientWidth - current.width),
                Math.max(0, rawLeft),
              ),
            }
          : current,
      );
    };
    const tick = (now: number) => {
      scrollRafRef.current = window.requestAnimationFrame(tick);
      const session = dragSessionRef.current;
      const scrollNode = previewScrollerRef.current;
      if (!session || !scrollNode || session.dropping || !session.ready) {
        if (session) session.lastTick = now;
        return;
      }
      const dt = session.lastTick
        ? Math.min(0.05, (now - session.lastTick) / 1000)
        : 0;
      session.lastTick = now;
      if (dt <= 0) return;
      const targets = measureSlotScrollLefts(scrollNode, slotCards());
      if (targets.length === 0) return;
      const scrollRect = scrollNode.getBoundingClientRect();
      const lineX = scrollRect.left + scrollRect.width / 2;
      const offset = session.cardCenterX - lineX;
      const distance = Math.abs(offset) - 12;
      if (distance > 0) {
        const direction = offset > 0 ? 1 : -1;
        const speed = Math.min(distance / 120, 1) * 460;
        session.scroll += direction * speed * dt;
        const lo = Math.min(...targets);
        const hi = Math.max(...targets);
        session.scroll = Math.min(hi, Math.max(lo, session.scroll));
      }
      let nearest = 0;
      let best = Number.POSITIVE_INFINITY;
      for (let slot = 0; slot < targets.length; slot++) {
        const gap = Math.abs(session.scroll - targets[slot]);
        if (gap < best) {
          best = gap;
          nearest = slot;
        }
      }
      session.slot = nearest;
      const target = Math.max(0, targets[nearest]);
      const easePower = 6;
      const easeMs = 240;
      if (Math.abs(target - session.animTo) > 0.5) {
        const previousSpan = session.animTo - session.animFrom;
        const traveled =
          previousSpan === 0
            ? 0
            : (session.visual - session.animFrom) / previousSpan;
        const sameWay =
          Math.abs(previousSpan) > 0.5 &&
          Math.sign(target - session.visual) === Math.sign(previousSpan) &&
          traveled > 0 &&
          traveled < 1;
        if (sameWay) {
          const nextSpan = target - session.animFrom;
          const nextAmount =
            nextSpan === 0 ? 1 : (session.visual - session.animFrom) / nextSpan;
          const progress = easeInOutPowInverse(nextAmount, easePower);
          session.animTo = target;
          session.animStart = now - progress * easeMs;
        } else {
          session.animFrom = session.visual;
          session.animTo = target;
          session.animStart = now;
        }
      }
      const progress = Math.min(1, Math.max(0, (now - session.animStart) / easeMs));
      session.visual =
        session.animFrom +
        (session.animTo - session.animFrom) * easeInOutPow(progress, easePower);
      if (Math.abs(target - session.visual) < 0.4) {
        session.visual = target;
        session.animFrom = target;
        session.animTo = target;
      }
      scrollNode.scrollLeft = Math.max(0, session.visual);
    };
    const up = (ev: PointerEvent) => {
      const session = dragSessionRef.current;
      const frameNode = viewportRef.current;
      const scrollNode = previewScrollerRef.current;
      if (!session || ev.pointerId !== session.pointerId || session.dropping) return;
      session.dropping = true;
      detachPointerListeners();
      if (!frameNode || !scrollNode) {
        endDrag();
        return;
      }
      setDropping(true);
      requestAnimationFrame(() => {
        const frameRectNow = frameNode.getBoundingClientRect();
        const scrollRect = scrollNode.getBoundingClientRect();
        const lineX = scrollRect.left + scrollRect.width / 2;
        const scaleNow = localScale(frameNode);
        setLifted((current) =>
          current
            ? {
                ...current,
                left: (lineX - frameRectNow.left) / scaleNow - current.width / 2,
              }
            : current,
        );
        dropTimerRef.current = window.setTimeout(() => {
          dropTimerRef.current = null;
          const latest = dragSessionRef.current;
          if (latest) moveToSlotRef.current(latest.fromIndex, latest.slot);
          endDrag();
        }, 160);
      });
    };
    detachPointerListeners();
    pointerListenersRef.current = { move, up };
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    scrollRafRef.current = window.requestAnimationFrame(tick);
  };

  return (
    <SectionCard
      title={t("媒体素材")}
      description={t("图标、封面与预览图。具体尺寸与上传要求见右上角说明。")}
      headerExtra={
        <FieldHelpButton
          onClick={() => setHelpOpen(true)}
          title={t("媒体素材字段说明")}
        />
      }
    >
      <div ref={mediaDropRef} className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
          <MediaTile
            label={t("图标")}
            hint={t("宽高比 1:1")}
            fieldKey="icon"
            dropActive={mediaDropTarget === "icon"}
            media={icon}
            uploading={iconUploading}
            emptyClassName="aspect-square max-md:aspect-[3/1]"
            mediaClassName="aspect-square max-md:aspect-[3/1]"
            imageClassName="max-h-full max-w-full object-contain"
            onPick={() => void pickMediaFiles("icon")}
            onRemove={onRemoveIcon}
            onDimensions={(width, height) =>
              icon
                ? onMediaDimensions("icon", icon.id, width, height)
                : undefined
            }
            onRetry={() => onRetryMedia("icon", icon?.id ?? "")}
          />
          <MediaTile
            label={t("封面")}
            hint={(
              <>
                {t("宽高比 3:2")}{" "}
                <span className="text-red-400">{t("请保障封面在真实渲染下的清晰度!")}</span>
              </>
            )}
            fieldKey="cover"
            dropActive={mediaDropTarget === "cover"}
            media={cover}
            emptyClassName="aspect-[3/2]"
            coverPreview={{ name: resourceName, resourceType, paidType, sensitive }}
            onPick={() => void pickMediaFiles("cover")}
            onRemove={onRemoveCover}
            onDimensions={(width, height) =>
              cover
                ? onMediaDimensions("cover", cover.id, width, height)
                : undefined
            }
            onRetry={() => onRetryMedia("cover", cover?.id ?? "")}
          />
        </div>

        <div
          data-publish-field="previews"
          data-media-drop-target="previews"
          className={`relative flex flex-col gap-2 rounded-xl ${mediaDropTarget === "previews" ? "ring-2 ring-blue-400 bg-blue-400/10" : ""}`}
        >
          {mediaDropTarget === "previews" && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-black/70 text-sm font-medium text-blue-200" aria-live="polite">
              {t("松开以添加预览图")}</div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <p className="shrink-0 whitespace-nowrap text-sm font-semibold text-white">{t("预览图")}</p>
              <Badge color="gray" variant="soft" className="shrink-0 whitespace-nowrap">
                {t("至少")} {previewsMin} {t("张")}</Badge>
              {previews.length > 0 && (
                <span
                  className={`text-xs tabular-nums ${
                    independentPreviews.count < previewsMin
                      ? "text-amber-300/80"
                      : "text-white/45"
                  }`}
                >
                  {t("共")} {independentPreviews.count} {t("张有效")}{independentPreviews.count < previewsMin
                    ? t("（还需 {1} 张）", [previewsMin - independentPreviews.count])
                    : ""}
                  {independentPreviews.reusedCoverCount > 0
                    ? t("（复用封面 {1} 张不计入）", [independentPreviews.reusedCoverCount])
                    : ""}
                </span>
              )}
            </div>
            <div className="ml-auto flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                className="shrink-0 rounded-lg border border-white/10 px-2 py-1.5 text-white/65 transition hover:bg-white/10 hover:text-white disabled:opacity-25"
                onClick={() => scrollPreview(-1)}
                aria-label={t("上一组预览图")}
              >
                <ArrowLeftIcon size={15} />
              </button>
              <button
                type="button"
                className="shrink-0 rounded-lg border border-white/10 px-2 py-1.5 text-white/65 transition hover:bg-white/10 hover:text-white disabled:opacity-25"
                onClick={() => scrollPreview(1)}
                aria-label={t("下一组预览图")}
              >
                <ArrowRightIcon size={15} />
              </button>
              <Button
                type="button"
                variant="soft"
                className="shrink-0 whitespace-nowrap"
                disabled={previewUploading}
                onClick={() => void pickMediaFiles("previews")}
              >
                <UploadSimpleIcon size={15} weight="bold" />
                {previewUploading ? t("处理中...") : t("添加预览图")}
              </Button>
            </div>
          </div>

          {previews.length === 0 ? (
            <button
              type="button"
              className="flex min-h-28 w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/15 bg-white/[0.03] text-center text-sm text-white/55 transition-all duration-200 hover:-translate-y-0.5 hover:border-white/35 hover:bg-white/[0.06] hover:text-white/85"
              onClick={() => void pickMediaFiles("previews")}
            >
              <ImagesSquareIcon size={28} weight="duotone" />
              {t("尚未上传预览图，点击选择或将图片拖入（至少")} {previewsMin} {t("张）")}</button>
          ) : (
            <>
            <div ref={viewportRef} className="relative overflow-hidden">
            <div
              ref={previewScrollerRef}
              data-preview-scroller=""
              className={`scrollbar-none overflow-x-auto pb-1 ${
                draggingId ? "touch-none no-scrollbar" : ""
              }`}
              onScroll={syncActivePreview}
            >
              <div
                ref={listRef}
                className="flex w-max flex-nowrap gap-2"
                style={
                  edgePad > 0
                    ? { paddingLeft: edgePad, paddingRight: edgePad }
                    : undefined
                }
              >
              {previews.map((item, index) => {
                if (item.id === draggingId) return null;
                return (
                  <PreviewCard
                    key={item.id}
                    item={item}
                    index={index}
                    count={previews.length}
                    width={previewWidthFor(item)}
                    showProgress={item.id === previewProcessingId}
                    reusesCover={previewReusesCover(item, cover)}
                    onGripPointerDown={(event) => startGripDrag(event, item.id, index)}
                    onOpen={(event) => {
                      lightboxTriggerRef.current = event.currentTarget;
                      setShowInfo(false);
                      setLightboxIndex(index);
                    }}
                    onMove={(direction) => {
                      const target = previews[index + direction];
                      if (target) onReorderPreview(item.id, target.id);
                    }}
                    onRemove={() => onRemovePreview(item.id)}
                    onLoad={(width, height) => {
                      if (!item.width || !item.height) {
                        onMediaDimensions("preview", item.id, width, height);
                      }
                    }}
                    onRetry={() => onRetryMedia("preview", item.id)}
                  />
                );
              })}
              <button
                type="button"
                className="flex min-h-[180px] w-[200px] shrink-0 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/15 bg-white/[0.03] text-center text-sm text-white/55 transition-all duration-200 hover:-translate-y-0.5 hover:border-white/35 hover:bg-white/[0.06] hover:text-white/85"
                onClick={() => void pickMediaFiles("previews")}
              >
                <UploadSimpleIcon size={24} weight="duotone" />
                {previewUploading ? t("处理中...") : t("添加预览图")}
              </button>
              </div>
            </div>
            {draggingId && (
              <div
                aria-hidden
                className="pointer-events-none absolute inset-y-0 left-1/2 z-10 w-0.5 -translate-x-1/2 rounded-full bg-blue-400"
              />
            )}
            {lifted &&
              previews
                .filter((item) => item.id === lifted.id)
                .map((item) => {
                  const index = previews.findIndex((entry) => entry.id === item.id);
                  return (
                    <div
                      key={item.id}
                      className={`pointer-events-none absolute z-20 ${
                        dropping ? "transition-[left] duration-150 ease-out" : ""
                      }`}
                      style={{
                        left: lifted.left,
                        top: lifted.top,
                        width: lifted.width,
                      }}
                    >
                      <PreviewCard
                        item={item}
                        index={index}
                        count={previews.length}
                        width={lifted.width}
                        showProgress={item.id === previewProcessingId}
                        reusesCover={previewReusesCover(item, cover)}
                        onGripPointerDown={() => {}}
                        onOpen={() => {}}
                        onMove={() => {}}
                        onRemove={() => {}}
                      />
                    </div>
                  );
                })}
            </div>
            {previews.length > 1 && (
              <div className="flex justify-center gap-1.5 pt-1">
                {previews.map((_, index) => (
                  <button
                    key={`preview-dot-${index}`}
                    type="button"
                    className={`h-1.5 rounded-full transition-all ${
                      index === activeIndex
                        ? "w-5 bg-white/80"
                        : "w-2 bg-white/25 hover:bg-white/45"
                    }`}
                    onClick={() => scrollPreviewTo(index)}
                    aria-label={t("跳转到第 {1} 张预览图", [index + 1])}
                  />
                ))}
              </div>
            )}
            </>
          )}
        </div>
      </div>

      {lightboxIndex != null && lightboxItem && (
        <Dialog.Root
          open
          onOpenChange={(open) => {
            if (!open) {
              setLightboxIndex(null);
              setShowInfo(false);
            }
          }}
        >
          <Dialog.Content
            maxWidth="min(1100px, calc(var(--ui-viewport-width, 100vw) - 2rem))"
            aria-describedby={undefined}
            className="flex flex-col gap-3 !rounded-[14px] !bg-black/50 !p-4 !shadow-none backdrop-blur-[40px]"
            style={{ height: "calc(var(--ui-viewport-height, 100vh) - 6rem)" }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              lightboxTriggerRef.current?.focus();
            }}
          >
            <div className="flex shrink-0 items-center justify-between gap-3 pb-3">
              <Dialog.Title mb="0" size="4" weight="medium">{t("图片预览")}</Dialog.Title>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="soft"
                  color="gray"
                  className="!rounded-lg"
                  onClick={() => setShowInfo((prev) => !prev)}
                  aria-label={t("查看图片信息")}
                  aria-expanded={showInfo}
                >
                  <InfoIcon size={18} weight="bold" />
                </Button>
                <Dialog.Close>
                  <Button type="button" variant="soft" color="gray" className="!rounded-lg">
                    <XIcon size={18} weight="bold" />
                    {t("关闭")}</Button>
                </Dialog.Close>
              </div>
            </div>

            <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-xl bg-black/20">
              <img
                src={lightboxItem.url}
                alt={lightboxItem.name}
                className="max-h-full max-w-full object-contain"
              />

              {showInfo && (
                <div className="absolute inset-y-0 right-0 flex w-[min(88%,360px)] flex-col overflow-y-auto bg-black/50 p-4 backdrop-blur-[40px]">
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="text-base font-semibold text-white">{t("图片信息")}</h2>
                    <button
                      type="button"
                      className="grid size-9 place-items-center rounded-full text-white/60 transition hover:bg-white/10 hover:text-white"
                      onClick={() => setShowInfo(false)}
                      aria-label={t("关闭信息")}
                    >
                      <XIcon size={17} />
                    </button>
                  </div>
                  <div className="mt-5 flex flex-col gap-3 text-sm text-white/75">
                    <div className="break-all">
                      <div className="text-xs text-white/45">{t("文件名")}</div>
                      <div>{lightboxItem.name}</div>
                    </div>
                    <div>
                      <div className="text-xs text-white/45">{t("分辨率")}</div>
                      <div>
                        {lightboxItem.width && lightboxItem.height
                          ? `${lightboxItem.width} × ${lightboxItem.height}`
                          : "-"}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-white/45">{t("体积")}</div>
                      <div>{formatFileSize(lightboxItem.file.size)}</div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </Dialog.Content>
        </Dialog.Root>
      )}

      <FieldHelpDialog
        open={helpOpen}
        onOpenChange={setHelpOpen}
        title={t("媒体素材字段说明")}
        items={mediaFieldHelp}
      />
    </SectionCard>
  );
}
