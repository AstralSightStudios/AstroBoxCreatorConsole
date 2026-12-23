import { DotsThreeIcon, XIcon } from "@phosphor-icons/react";
import { useMemo, useRef, useState } from "react";
import { Button, Checkbox, IconButton, Popover } from "~/components/ScaleAwareThemes";
import { useCcI18n } from "~/i18n/core";
import { historyKinds, type HistoryKind, type HistoryNode } from "../utils/timeline";

export const nodeColors: Record<HistoryKind, string> = {
  commit: "bg-sky-400",
  merge: "bg-purple-400",
  NEEDFIX: "bg-orange-400",
  FIXED: "bg-green-400",
  comment: "bg-zinc-400",
};

export interface HistoryMenuProps {
  entries: HistoryNode[];
  allEntries: HistoryNode[];
  filters: HistoryKind[];
  onFilterChange: (filters: HistoryKind[]) => void;
  active: number;
  onJump: (index: number) => void;
}

export function HistoryNavigationMenu({
  entries, allEntries, filters, onFilterChange, active, onJump,
}: HistoryMenuProps) {
  const { t } = useCcI18n();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const labels = {
    commit: t("普通提交"), merge: t("合并提交"), comment: t("普通评论"), NEEDFIX: "NEEDFIX", FIXED: "FIXED",
  };
  const counts = useMemo(() => {
    const totals = new Map<HistoryKind, number>();
    for (const { category } of allEntries) totals.set(category, (totals.get(category) ?? 0) + 1);
    return totals;
  }, [allEntries]);

  function centerActiveOnOpen() {
    const area = list.current;
    const row = area?.children[active];
    if (area && row instanceof HTMLElement) {
      area.scrollTop = row.offsetTop - (area.clientHeight - row.offsetHeight) / 2;
    }
  }

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger ref={trigger}>
        <button type="button" aria-label={t("历史导览")} title={t("历史导览")}
          className={`relative grid size-7 shrink-0 cursor-pointer place-items-center rounded-full hover:bg-white/10 ${filters.length ? "bg-sky-400/15 text-sky-300" : "text-white/75"}`}>
          <DotsThreeIcon weight="bold" size={20} />
          {!!filters.length && <span className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-sky-400" />}
        </button>
      </Popover.Trigger>
      <Popover.Content
        side="left" align="center" avoidCollisions={false}
        onOpenAutoFocus={() => { requestAnimationFrame(centerActiveOnOpen); }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (document.activeElement === document.body) trigger.current?.focus({ preventScroll: true });
        }}
        aria-label={t("历史导览")} data-vaul-no-drag data-review-history-menu
        width="100%" maxWidth="100%"
        style={{ height: Math.min(580, 244 + allEntries.length * 72), transformOrigin: "right center" }}
        className="flex! flex-col gap-2 overflow-y-auto! overscroll-contain rounded-2xl! border border-white/15 bg-zinc-900/95! p-2! shadow-xl backdrop-blur-xl"
      >
        <div className="flex shrink-0 items-center gap-2 pl-2">
          <h4 className="flex-1 text-sm font-semibold">{t("历史导览")}</h4>
          <Button variant="ghost" color="gray" size="1" disabled={!filters.length} onClick={() => onFilterChange([])}>
            {t("清除筛选")}
          </Button>
          <Popover.Close>
            <IconButton size="1" color="gray" variant="soft" radius="full" aria-label={t("关闭")}>
              <XIcon />
            </IconButton>
          </Popover.Close>
        </div>
        <div role="group" aria-label={t("筛选")} className="shrink-0 border-b border-white/10 pb-2">
          {historyKinds.map((kind) => (
            <label key={kind} className="flex min-h-8 cursor-pointer items-center gap-2.5 rounded-lg px-2 text-sm hover:bg-white/5">
              <Checkbox size="1" checked={filters.includes(kind)}
                onCheckedChange={(checked) => onFilterChange(checked === true
                  ? [...filters, kind] : filters.filter((item) => item !== kind))} />
              <span className={`size-2 rounded-full ${nodeColors[kind]}`} />
              {labels[kind]}
              <span className="ml-auto text-xs text-white/50 tabular-nums">{counts.get(kind) ?? 0}</span>
            </label>
          ))}
        </div>
        <div ref={list} className="relative min-h-16 flex-1 overflow-y-auto overscroll-contain">
          {!entries.length && <p className="px-2 py-4 text-center text-sm text-white/55">{t("没有符合筛选条件的记录")}</p>}
          {entries.map((entry, index) => (
            <button type="button" key={entry.key} aria-current={index === active ? "step" : undefined}
              onClick={() => { onJump(index); setOpen(false); }}
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 py-2 text-left hover:bg-white/10 aria-[current=step]:bg-white/10">
              <span className={`size-2 shrink-0 rounded-full ${nodeColors[entry.category]}`} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs text-white/55">
                  {labels[entry.category]} · {entry.kind === "commit" ? entry.commit.sha.slice(0, 7) : entry.comment.user?.login}
                </span>
                <span className="line-clamp-2 break-words text-sm text-white/90" title={entry.title}>{entry.title}</span>
              </span>
            </button>
          ))}
        </div>
      </Popover.Content>
    </Popover.Root>
  );
}
