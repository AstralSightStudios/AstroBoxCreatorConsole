import { MinusIcon, PlusIcon, XIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { Button, Dialog, IconButton } from "~/components/ScaleAwareThemes";
import { useUiScaleViewport } from "~/components/UiScaleContext";
import { useCcI18n } from "~/i18n/core";
import type { useEagerMedia } from "./ResourceImagesSection";

type Cover = ReturnType<typeof useEagerMedia> & { label: string; version: string; sensitive: boolean };
type Point = { x: number; y: number };
type View = Point & { scale: number };
const initial: View = { x: 0, y: 0, scale: 1 };
const center = { x: 0.5, y: 0.5 };
const maxScale = 8;

// 两张图共用相对于初始画框的位移。缩放后让手指或鼠标下的同一个点保持在焦点处。
function zoom(view: View, factor: number, from = center, to = from): View {
  const scale = Math.min(maxScale, Math.max(1, view.scale * factor));
  const limit = (value: number) => Math.max(1 - scale, Math.min(0, value));
  return {
    scale,
    x: limit(to.x - (from.x - view.x) * scale / view.scale),
    y: limit(to.y - (from.y - view.y) * scale / view.scale),
  };
}

function gesture(points: Map<number, Point>, rect: DOMRect) {
  const [a, b = a] = points.values();
  return {
    x: ((a.x + b.x) / 2 - rect.left) / rect.width,
    y: ((a.y + b.y) / 2 - rect.top) / rect.height,
    distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
  };
}

function ZoomableCover({ cover, view, setView }: {
  cover: Cover;
  view: View;
  setView: Dispatch<SetStateAction<View>>;
}) {
  const { t } = useCcI18n();
  const frame = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, Point>());

  useEffect(() => {
    const area = frame.current;
    if (!area) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = area.getBoundingClientRect();
      const point = { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height };
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1);
      setView((current) => zoom(current, Math.exp(-delta * 0.002), point));
    };
    area.addEventListener("wheel", wheel, { passive: false });
    return () => area.removeEventListener("wheel", wheel);
  }, [setView]);

  return (
    <div
      ref={frame}
      className={`relative grid aspect-3/2 w-full touch-none place-items-center overflow-hidden rounded-lg bg-black/60 ${view.scale > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in"}`}
      onPointerDown={(event) => {
        if (!cover.src || event.button !== 0 || pointers.current.size >= 2) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      }}
      onPointerMove={(event) => {
        const points = pointers.current;
        if (!points.has(event.pointerId)) return;
        const rect = event.currentTarget.getBoundingClientRect();
        const before = gesture(points, rect);
        points.set(event.pointerId, { x: event.clientX, y: event.clientY });
        const after = gesture(points, rect);
        setView((current) => zoom(current, after.distance / before.distance, before, after));
      }}
      onLostPointerCapture={(event) => pointers.current.delete(event.pointerId)}
      onDoubleClick={(event) => {
        if (!cover.src) return;
        const rect = event.currentTarget.getBoundingClientRect();
        const point = { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height };
        setView((current) => current.scale > 1 ? initial : zoom(current, 2, point));
      }}
    >
      {cover.src ? (
        <img src={cover.src} draggable={false} alt={cover.label}
          className="pointer-events-none absolute inset-0 size-full origin-top-left object-contain"
          style={{ transform: `translate(${view.x * 100}%, ${view.y * 100}%) scale(${view.scale})` }} />
      ) : cover.status === "error" ? (
        <Button variant="soft" color="gray" onClick={cover.retry}>{t("加载失败，点击重试")}</Button>
      ) : <span className="text-sm text-white/60">{cover.status === "ready" ? "—" : t("加载中")}</span>}
    </div>
  );
}

export function CoverComparisonPreview({ covers, onClose }: { covers: Cover[]; onClose: () => void }) {
  const { t } = useCcI18n();
  const { logicalWidth, logicalHeight } = useUiScaleViewport();
  const [view, setView] = useState(initial);
  const layout = covers.length === 1 ? "grid-cols-1" : logicalWidth > logicalHeight ? "grid-cols-2" : "grid-rows-2";

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Dialog.Content
        data-cover-comparison data-vaul-no-drag aria-describedby={undefined}
        className="fixed! inset-0! m-0! flex! max-w-none! flex-col gap-2 overflow-hidden! rounded-none! bg-black/90! select-none backdrop-blur-md"
        style={{
          padding: "max(12px, var(--ui-safe-area-top)) max(12px, var(--ui-safe-area-right)) max(12px, var(--ui-safe-area-bottom)) max(12px, var(--ui-safe-area-left))",
        }}
      >
        <div className="flex shrink-0 items-center gap-2">
          <Dialog.Title className="m-0! min-w-0 flex-1 truncate text-sm!">
            {covers.length === 2 ? t("封面对比") : t("图片预览")}
          </Dialog.Title>
          <IconButton variant="soft" color="gray" radius="full" aria-label={t("缩小")}
            disabled={view.scale <= 1} onClick={() => setView((current) => zoom(current, 1 / 1.5))}>
            <MinusIcon />
          </IconButton>
          <Button variant="ghost" color="gray" className="w-16 tabular-nums" title={t("重置缩放")}
            aria-label={t("重置缩放")} onClick={() => setView(initial)}>
            {Math.round(view.scale * 100)}%
          </Button>
          <IconButton variant="soft" color="gray" radius="full" aria-label={t("放大")}
            disabled={view.scale >= maxScale} onClick={() => setView((current) => zoom(current, 1.5))}>
            <PlusIcon />
          </IconButton>
          <Dialog.Close>
            <IconButton variant="soft" color="gray" radius="full" aria-label={t("关闭")}><XIcon /></IconButton>
          </Dialog.Close>
        </div>
        <div className={`grid min-h-0 flex-1 gap-3 ${layout}`}
          onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
          {covers.map((cover) => (
            <div key={cover.label} className="grid min-h-0 min-w-0 place-items-center [container-type:size]"
              onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
              <figure style={{ width: "min(100cqw, calc((100cqh - 2rem) * 1.5))" }}>
                <figcaption className="flex h-8 items-center gap-2 text-sm">
                  <span className="shrink-0 font-medium">{cover.label}</span>
                  {cover.sensitive && <span className="text-xs text-rose-300">NSFW</span>}
                  <span className="truncate text-xs text-white/55">{cover.version}</span>
                </figcaption>
                <ZoomableCover cover={cover} view={view} setView={setView} />
              </figure>
            </div>
          ))}
        </div>
      </Dialog.Content>
    </Dialog.Root>
  );
}
