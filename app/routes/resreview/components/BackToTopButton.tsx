import { ArrowLineUpIcon } from "@phosphor-icons/react";
import { IconButton } from "@radix-ui/themes";
import { useEffect, useState, type RefObject } from "react";
import { useCcI18n } from "~/i18n/core";

export function BackToTopButton({ scrollRef }: { scrollRef: RefObject<HTMLDivElement | null> }) {
  const { t } = useCcI18n();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const area = scrollRef.current;
    if (!area) return;
    const update = () => setVisible(area.scrollTop > 120);
    update();
    area.addEventListener("scroll", update, { passive: true });
    return () => area.removeEventListener("scroll", update);
  }, [scrollRef]);

  if (!visible) return null;
  return (
    <div data-vaul-no-drag className="absolute right-4 bottom-[max(1rem,var(--ui-safe-area-bottom))] z-20">
      <IconButton
        type="button"
        size="3"
        radius="full"
        color="gray"
        variant="soft"
        title={t("回到顶部")}
        aria-label={t("回到顶部")}
        className="size-11! cursor-pointer! border! border-solid! border-white/15! bg-zinc-900/80! text-white/75! shadow-md shadow-black/20 backdrop-blur-md hover:border-white/25! hover:bg-zinc-800/95! hover:text-white! motion-safe:transition motion-safe:active:scale-95"
        onClick={() => scrollRef.current?.scrollTo({
          top: 0,
          behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
        })}
      >
        <ArrowLineUpIcon size={20} weight="regular" />
      </IconButton>
    </div>
  );
}
