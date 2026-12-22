import { DownloadSimpleIcon, ImageIcon } from "@phosphor-icons/react";
import { Dialog } from "@radix-ui/themes";
import { Button } from "~/components/ScaleAwareThemes";
import { useUiScaleViewport } from "~/components/UiScaleContext";
import { useInView } from "framer-motion";
import { memo, useRef, useState } from "react";
import type { ProfileResourceSummary } from "~/api/astrobox/profile";
import ResourceCoverCard, { RESOURCE_COVER_IMAGE_CLASS } from "~/components/resource/ResourceCoverCard";
import { useCcI18n } from "~/i18n/core";
import type { CatalogEntry } from "~/logic/publish/catalog";
import { hasNsfwTag } from "~/logic/publish/nsfw";
import { buildResourceRawUrl } from "../utils";
import { isPaidEntry } from "../utils/paid-ratio";
import { useEagerMedia } from "./ResourceImagesSection";

export type CreationHistoryView = { mode: "preview" | "history"; id: string } | null;

export const CreationHistoryCard = memo(function CreationHistoryCard({
  resource,
  entry,
  eager,
  loadingCatalog,
  expanded,
  onView,
}: {
  resource: ProfileResourceSummary;
  entry?: CatalogEntry;
  eager: boolean;
  loadingCatalog: boolean;
  expanded: boolean;
  onView: (view: CreationHistoryView) => void;
}) {
  const { t } = useCcI18n();
  const item = useRef<HTMLLIElement>(null);
  const inView = useInView(item, { once: true, margin: "200px" });
  const enabled = eager || inView;
  const zoomButton = useRef<HTMLButtonElement>(null);
  const [broken, setBroken] = useState<Set<string>>(() => new Set());
  const cover = entry ? buildResourceRawUrl(entry, entry.repo_commit_hash, entry.cover) : "";
  const icon = entry?.icon
    ? buildResourceRawUrl(entry, entry.repo_commit_hash, entry.icon)
    : /^https?:\/\//i.test(resource.icon) ? resource.icon : "";
  const image = useEagerMedia(cover, enabled);
  const needsIcon = !cover || image.status === "error" || broken.has(cover);
  const fallback = useEagerMedia(icon, enabled && !loadingCatalog && needsIcon);
  const showCover = !!image.src && !broken.has(cover);
  const src = showCover ? image.src : fallback.src;
  const url = showCover ? cover : icon;
  const available = !!src && !broken.has(url);
  const sensitive = hasNsfwTag(entry?.tags?.split(";") ?? []);
  const loading = loadingCatalog || image.status === "loading" || fallback.status === "loading";

  const name = resource.name || entry?.name || resource.id;
  const zoomLabel = t("放大卡片") + " · " + name;
  const card = (
    <ResourceCoverCard
      name={name}
      resourceType={resource.restype || entry?.restype}
      sensitive={sensitive}
      metadata={
        <Button
          type="button" size="1" variant="soft" color="gray"
          aria-label={t("审核历史") + " · " + name}
          className="ml-auto shrink-0 cursor-pointer!"
          onClick={(event) => {
            event.stopPropagation();
            onView({ mode: "history", id: resource.id });
          }}
        >
          {t("审核历史")}
        </Button>
      }
      footer={
        <div className="flex items-center gap-2 text-xs text-white/45">
          <bdi className="truncate" title={resource.id}>{resource.id}</bdi>
          {entry && (
            <span className={`ml-auto shrink-0 ${isPaidEntry(entry.paid_type) ? "text-amber-400" : "text-emerald-400"}`}>
              {entry.paid_type === "force_paid" ? t("强制付费") : isPaidEntry(entry.paid_type) ? t("付费") : t("免费")}
            </span>
          )}
        </div>
      }
    >
      {available ? (
        <img
          src={src}
          alt={resource.name}
          className={`${RESOURCE_COVER_IMAGE_CLASS} ${showCover ? "" : "p-[12%]"}`}
          onError={() => setBroken((previous) => new Set(previous).add(url))}
        />
      ) : (
        <div className={`grid size-full place-items-center text-white/25 ${loading ? "animate-pulse bg-white/5" : ""}`}>
          <ImageIcon size={32} weight="duotone" />
        </div>
      )}
      {typeof resource.downloads === "number" && (
        <span
          className="absolute top-1.5 right-1.5 flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-xs text-white tabular-nums backdrop-blur-sm"
          aria-label={t("下载量") + " " + resource.downloads.toLocaleString()}
        >
          <DownloadSimpleIcon size={13} weight="bold" />{resource.downloads.toLocaleString()}
        </span>
      )}
    </ResourceCoverCard>
  );

  return (
    <li ref={item} className="min-w-0">
      <div
        className="mx-auto w-[218px] max-w-full cursor-zoom-in"
        onClick={() => onView({ mode: "preview", id: resource.id })}
      >
        <button
          ref={zoomButton}
          type="button"
          aria-label={zoomLabel}
          aria-haspopup="dialog"
          className="peer sr-only"
        />
        <div className="rounded-[14px] peer-focus-visible:outline-2">{card}</div>
      </div>
      {expanded && (
        <CardPreview
          title={name}
          onDismiss={() => onView(null)}
          restoreFocus={() => zoomButton.current?.focus({ preventScroll: true })}
        >
          {card}
        </CardPreview>
      )}
    </li>
  );
});

function CardPreview({ title, onDismiss, restoreFocus, children }: {
  title: string;
  onDismiss: () => void;
  restoreFocus: () => void;
  children: React.ReactNode;
}) {
  const { logicalWidth, logicalHeight, portalContainer } = useUiScaleViewport();
  const zoom = Math.max(1, Math.min(2.25, (logicalWidth - 48) / 218, (logicalHeight - 80) / 270));

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onDismiss(); }}>
      <Dialog.Content
        container={portalContainer ?? undefined}
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (document.activeElement === document.body) restoreFocus();
        }}
        style={{
          width: "fit-content", maxWidth: "100%", padding: 0, background: "transparent",
          borderRadius: 14 * zoom, boxShadow: "0 0 0 100vmax rgb(0 0 0 / 45%)",
        }}
      >
        <Dialog.Title className="sr-only">{title}</Dialog.Title>
        <div style={{ width: 218, zoom }}>{children}</div>
      </Dialog.Content>
    </Dialog.Root>
  );
}
