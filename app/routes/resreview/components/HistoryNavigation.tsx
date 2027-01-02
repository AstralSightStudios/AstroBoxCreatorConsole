import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { Tooltip } from "~/components/ScaleAwareThemes";
import { useCcI18n } from "~/i18n/core";
import { selectionFeedback } from "~/logic/ui/selection-feedback";
import { HistoryNavigationMenu, nodeColors, type HistoryMenuProps } from "./HistoryNavigationMenu";

export function HistoryNavigation({ timelineRef, entries, ...menu }: {
  timelineRef: RefObject<HTMLDivElement | null>;
} & Omit<HistoryMenuProps, "active" | "onJump">) {
  const { t } = useCcI18n();
  const rail = useRef<HTMLElement>(null);
  const dots = useRef<HTMLDivElement>(null);
  const rows = useRef<HTMLElement[]>([]);
  const [active, setActive] = useState(0);
  const activeIndex = useRef(0);
  const drag = useRef<{ pointerId: number; y: number; step: number } | null>(null);
  const suppressClick = useRef(false);
  const selectedTop = useRef<number | null>(null);

  useEffect(() => {
    const list = timelineRef.current;
    const area = list?.closest<HTMLElement>("[data-review-scroll]");
    const nav = rail.current;
    if (!list || !area || !nav) return;
    // 仅在当前 PR 内查找，避免抽屉与页面同时展示同一条评论时跳错位置。
    const items = Array.from(list.querySelectorAll<HTMLElement>(":scope > [data-comment-id], :scope > [data-commit-id]"));
    rows.current = items;
    selectedTop.current = null;
    let frame = 0;
    const update = () => {
      frame = 0;
      if (!area.clientHeight || !list.clientHeight) return;
      if (selectedTop.current !== null && Math.abs(area.scrollTop - selectedTop.current) < 1) return;
      selectedTop.current = null;
      const viewport = area.getBoundingClientRect();
      const anchor = viewport.top + viewport.height * 0.2;
      let low = 0, high = items.length;
      while (low < high) {
        const mid = (low + high) >>> 1;
        if (items[mid].getBoundingClientRect().top <= anchor) low = mid + 1;
        else high = mid;
      }
      const atBottom = area.scrollTop > 0 && area.scrollTop + area.clientHeight >= area.scrollHeight - 1;
      activeIndex.current = Math.max(0, (atBottom ? items.length : low) - 1);
      setActive(activeIndex.current);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    const positionRail = () => {
      if (!area.clientHeight || !list.clientHeight) return;
      // sticky 的参照物是详情或抽屉的滚动区。上下对称留白，避开右下角回顶按钮。
      // 按界面缩放比例把导览移入右侧留白，限制在当前滚动区内。
      const bounds = area.getBoundingClientRect();
      const scale = bounds.width / area.offsetWidth || 1;
      const right = bounds.left + (area.clientLeft + area.clientWidth) * scale;
      const gutter = (right - list.getBoundingClientRect().right) / scale;
      nav.style.transform = `translateX(${Math.max(0, Math.min(nav.offsetWidth, gutter - 2))}px)`;
      const height = area.clientHeight;
      nav.style.maxHeight = Math.max(96, Math.min(height - 2 * 76, list.clientHeight)) + "px";
      nav.style.top = Math.max(0, (height - nav.offsetHeight) / 2) + "px";
      schedule();
    };
    const observer = new ResizeObserver(positionRail);
    observer.observe(area);
    observer.observe(list);
    observer.observe(nav);
    area.addEventListener("scroll", schedule, { passive: true });
    positionRail();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      area.removeEventListener("scroll", schedule);
    };
  }, [timelineRef, entries]);

  useEffect(() => {
    const track = dots.current;
    const dot = track?.children[active];
    if (!track || !(dot instanceof HTMLElement)) return;
    const bottom = dot.offsetTop + dot.offsetHeight;
    if (dot.offsetTop < track.scrollTop || bottom > track.scrollTop + track.clientHeight) {
      track.scrollTop = dot.offsetTop - (track.clientHeight - dot.offsetHeight) / 2;
    }
  }, [active, entries]);

  const jump = useCallback((index: number) => {
    const item = rows.current[index];
    const area = timelineRef.current?.closest<HTMLElement>("[data-review-scroll]");
    if (!area?.clientHeight || !item) return;
    const viewport = area.getBoundingClientRect();
    const scale = viewport.height / area.clientHeight;
    const distance = (item.getBoundingClientRect().top - viewport.top) / scale;
    area.scrollTo({ top: area.scrollTop + distance - 12, behavior: "instant" });
    // 最后几项可能无法各自滚到顶部，仍需允许逐条定位。
    selectedTop.current = area.scrollTop;
    activeIndex.current = index;
    setActive(index);
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      item.animate([{ backgroundColor: "rgb(56 189 248 / 18%)" }, { backgroundColor: "transparent" }], { duration: 750 });
    }
  }, [timelineRef]);

  const move = useCallback((steps: number, touch = false) => {
    const index = Math.max(0, Math.min(rows.current.length - 1, activeIndex.current + steps));
    if (!rows.current.length || index === activeIndex.current) return;
    jump(index);
    if (touch) selectionFeedback();
  }, [jump]);

  useEffect(() => {
    const nav = dots.current;
    if (!nav) return;
    let distance = 0, lastWheel = 0, lastStep = -Infinity;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      event.preventDefault();
      const now = performance.now();
      if (now - lastWheel > 160 || distance * event.deltaY < 0) distance = 0;
      lastWheel = now;
      // 触控板会连续发出很多小幅滚动事件，累计距离后再切换节点。
      distance += event.deltaMode === 0 ? event.deltaY : Math.sign(event.deltaY) * 40;
      if (Math.abs(distance) < 32 || now - lastStep < 100) return;
      move(Math.sign(distance));
      lastStep = now;
      distance = 0;
    };
    nav.addEventListener("wheel", wheel, { passive: false });
    return () => nav.removeEventListener("wheel", wheel);
  }, [move]);

  return (
    <nav ref={rail} aria-label={t("历史导览")} data-vaul-no-drag
      className="pointer-events-auto sticky flex w-full flex-col items-center rounded-full border border-white/10 bg-zinc-950/75 py-1 shadow-md backdrop-blur-md select-none">
      <HistoryNavigationMenu {...menu} entries={entries} active={active} onJump={jump} />
      <div ref={dots} className="relative min-h-0 touch-none overflow-hidden"
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return;
        suppressClick.current = false;
        const step = dots.current?.firstElementChild?.getBoundingClientRect().height || 28;
        drag.current = { pointerId: event.pointerId, y: event.clientY, step };
        const target = (event.target as Element).closest("button") ?? event.currentTarget;
        target.setPointerCapture(event.pointerId);
        // 鼠标左键、触摸和笔都在按下时定位，拖动从该节点开始。
        const index = target.dataset.nodeIndex;
        if (index !== undefined) {
          event.preventDefault();
          suppressClick.current = true;
          jump(Number(index));
        }
      }}
      onPointerMove={(event) => {
        const start = drag.current;
        if (!start || start.pointerId !== event.pointerId) return;
        const delta = event.clientY - start.y;
        if (Math.abs(delta) < start.step * 0.65) return;
        const steps = Math.sign(delta) * Math.round(Math.abs(delta) / start.step);
        start.y += steps * start.step;
        suppressClick.current = true;
        move(steps, event.pointerType === "touch");
      }}
      onLostPointerCapture={(event) => {
        if (drag.current?.pointerId === event.pointerId) drag.current = null;
      }}
      onClickCapture={(event) => {
        if (!suppressClick.current || event.detail === 0) return;
        suppressClick.current = false;
        event.preventDefault();
        event.stopPropagation();
      }}>
        {entries.map((entry, index) => {
          const color = nodeColors[entry.category];
          const label = entry.kind === "commit"
            ? [entry.commit.sha.slice(0, 7), entry.commit.author?.login ?? entry.commit.commit.author?.name, entry.title]
            : [entry.category === "comment" ? t("评论") : entry.category, entry.comment.user?.login, entry.title];
          const summary = label.filter(Boolean).join(" · ").split("\n")[0].slice(0, 96);
          return (
            <Tooltip key={entry.key} side="left" content={<span className="block max-w-60 break-words">{summary}</span>}>
              <button type="button" data-node-index={index} className="group grid h-7 w-6 cursor-pointer place-items-center rounded-full hover:bg-white/10"
                aria-current={active === index ? "step" : undefined} aria-label={summary} onClick={() => jump(index)}>
                <span className={`rounded-full ${color} ${active === index
                  ? "size-2.5 ring-2 ring-white/90 ring-offset-2 ring-offset-zinc-900"
                  : "size-2 opacity-80 group-hover:opacity-100"}`} />
              </button>
            </Tooltip>
          );
        })}
      </div>
    </nav>
  );
}
