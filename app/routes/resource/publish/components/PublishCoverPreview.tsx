import { useState, type ReactNode } from "react";
import ResourceCoverCard, { RESOURCE_COVER_IMAGE_CLASS } from "~/components/resource/ResourceCoverCard";
import { useCcI18n } from "~/i18n/core";
import type { ResourceType } from "~/logic/publish/resource-type";

export function PublishCoverPreview({
  name,
  resourceType,
  paidType,
  sensitive,
  renderImage,
}: {
  name: string;
  resourceType?: ResourceType;
  paidType?: string;
  sensitive: boolean;
  renderImage: (className: string) => ReactNode;
}) {
  const { t } = useCcI18n();
  const [showOriginal, setShowOriginal] = useState(false);
  const toggleLabel = showOriginal ? t("返回封面卡片") : t("查看原图");

  return (
    <div className="relative min-w-0 rounded-lg border border-white/10 bg-black/25 p-3">
      <button
        type="button"
        aria-label={toggleLabel}
        onClick={() => setShowOriginal((current) => !current)}
        className="absolute inset-0 z-10 cursor-pointer rounded-lg hover:ring-1 hover:ring-white/30 hover:ring-inset focus-visible:outline-2 focus-visible:-outline-offset-2"
      />
      {showOriginal ? (
        <div className="relative flex min-h-24 items-center justify-center">
          {renderImage("block h-auto max-h-[60dvh] max-w-full object-contain")}
        </div>
      ) : (
        <ResourceCoverCard
          name={name.trim() || t("未命名资源")}
          resourceType={resourceType}
          paidType={paidType}
          sensitive={sensitive}
        >
          {renderImage(RESOURCE_COVER_IMAGE_CLASS)}
        </ResourceCoverCard>
      )}
    </div>
  );
}
