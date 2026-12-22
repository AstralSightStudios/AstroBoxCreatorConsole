import { ImageIcon } from "@phosphor-icons/react";
import { useInView } from "framer-motion";
import { memo, useRef, useState } from "react";
import type { ProfileResourceSummary } from "~/api/astrobox/profile";
import ResourceCoverCard, { RESOURCE_COVER_IMAGE_CLASS } from "~/components/resource/ResourceCoverCard";
import { useCcI18n } from "~/i18n/core";
import type { CatalogEntry } from "~/logic/publish/catalog";
import { hasClearNsfwCover, hasNsfwTag } from "~/logic/publish/nsfw";
import { buildResourceRawUrl } from "../utils";
import { isPaidEntry } from "../utils/paid-ratio";
import { PreviewLightbox, useEagerMedia } from "./ResourceImagesSection";

export const CreationHistoryCard = memo(function CreationHistoryCard({
  resource,
  entry,
  eager,
  loadingCatalog,
}: {
  resource: ProfileResourceSummary;
  entry?: CatalogEntry;
  eager: boolean;
  loadingCatalog: boolean;
}) {
  const { t } = useCcI18n();
  const item = useRef<HTMLLIElement>(null);
  const inView = useInView(item, { once: true, margin: "200px" });
  const enabled = eager || inView;
  const [preview, setPreview] = useState(false);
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
  const tags = entry?.tags?.split(";") ?? [];
  const sensitive = hasNsfwTag(tags);
  const blur = sensitive && !hasClearNsfwCover(tags);
  const loading = loadingCatalog || image.status === "loading" || fallback.status === "loading";

  return (
    <li ref={item} className="min-w-0">
      <ResourceCoverCard
        name={resource.name || entry?.name || resource.id}
        resourceType={resource.restype || entry?.restype}
        paidType={entry?.paid_type}
        sensitive={sensitive}
        action={available ? {
          label: t("预览大图") + " · " + resource.name,
          onClick: () => setPreview(true),
        } : undefined}
        metadata={typeof resource.downloads === "number" && (
          <span className="shrink-0 text-xs text-white/60 tabular-nums">
            {t("下载量")} {resource.downloads.toLocaleString()}
          </span>
        )}
        footer={
          <div className="flex items-center gap-2 text-xs text-white/45">
            <bdi className="truncate" title={resource.id}>{resource.id}</bdi>
            {entry && !isPaidEntry(entry.paid_type) && (
              <span className="ml-auto shrink-0 text-emerald-400">{t("免费")}</span>
            )}
          </div>
        }
      >
        {available ? (
          <img
            src={src}
            alt={resource.name}
            className={`${RESOURCE_COVER_IMAGE_CLASS} ${showCover ? "" : "p-[12%]"} ${blur ? "blur-lg" : ""}`}
            onError={() => setBroken((previous) => new Set(previous).add(url))}
          />
        ) : (
          <div className={`grid size-full place-items-center text-white/25 ${loading ? "animate-pulse bg-white/5" : ""}`}>
            <ImageIcon size={32} weight="duotone" />
          </div>
        )}
      </ResourceCoverCard>
      {preview && <PreviewLightbox url={url} onClose={() => setPreview(false)} />}
    </li>
  );
});
