import type { ReactNode } from "react";
import { useCcI18n } from "~/i18n/core";
import { formatResourceType } from "~/logic/publish/resource-type";
import PaidCoverTag from "./PaidCoverTag";

export const RESOURCE_COVER_IMAGE_CLASS = "absolute inset-0 size-full object-contain object-center";

/** 封面预览卡片3:2,136px高度上限,204px宽度上限,左右7px间距。 */
export default function ResourceCoverCard({
  children,
  name,
  resourceType,
  paidType,
  sensitive,
  metadata,
  footer,
  action,
}: {
  children: ReactNode;
  name?: string;
  resourceType?: string;
  paidType?: string;
  sensitive?: boolean;
  metadata?: ReactNode;
  footer?: ReactNode;
  action?: { label: string; onClick: () => void };
}) {
  const { t } = useCcI18n();

  return (
    <div className="min-w-0 overflow-x-auto">
      <div className="squircle relative mx-auto flex w-[218px] max-w-full flex-col gap-[6px] overflow-hidden rounded-[14px] bg-nav-item p-[7px] text-left text-[15px] leading-[1.5] text-white">
        {action && (
          <button
            type="button"
            title={action.label}
            aria-label={action.label}
            onClick={action.onClick}
            className="absolute inset-0 z-10 cursor-pointer rounded-[14px] hover:ring-1 hover:ring-white/30 hover:ring-inset focus-visible:outline-2 focus-visible:-outline-offset-2"
          />
        )}
        <div className="squircle relative aspect-3/2 w-full overflow-hidden rounded-[8px] bg-white/[0.08] after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:border after:border-white/[0.12]">
          {children}
          <PaidCoverTag paidType={paidType} size="client" />
        </div>
        <div className="mx-[2px] min-w-0">
          <div className="truncate font-[380]" dir="auto" title={name}>{name}</div>
          <div className="-mt-[2px] flex flex-wrap items-center justify-between gap-x-2">
            <span className="truncate font-[450] text-white/50">
              {t(formatResourceType(resourceType))}
            </span>
            {sensitive && (
              <span className="shrink-0 rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] leading-none font-semibold text-rose-300">
                NSFW
              </span>
            )}
            {metadata}
          </div>
          {footer}
        </div>
      </div>
    </div>
  );
}
