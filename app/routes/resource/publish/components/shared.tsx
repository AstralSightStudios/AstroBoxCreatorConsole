import { useCcI18n } from "~/i18n/core";
import { UploadSimpleIcon, XCircleIcon } from "@phosphor-icons/react";
import type { ImageMeta } from "~/logic/publish/image-meta";
import type { PublishFieldKey } from "~/logic/publish/validation";
import { COVER_RATIO_TEXT, hasCoverRatio } from "~/logic/publish/pre-publish-checks";

export function SectionCard({
  title,
  description,
  children,
  className,
  padding = true,
  headerExtra,
  fieldKey,
}: {
  title?: React.ReactNode;
  description?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  padding?: boolean;
  headerExtra?: React.ReactNode;
  /** 校验失败时滚动闪烁的锚点，取值见 PublishFieldKey。 */
  fieldKey?: PublishFieldKey;
}) {
  return (
    <div
      data-publish-field={fieldKey}
      className={`min-w-0 rounded-[14px] border border-white/10 bg-nav-item w-full ${className}`}
    >
      <div className={`flex min-w-0 flex-col gap-2.5 ${padding ? "p-2" : ""} w-full`}>
        {(title || description || headerExtra) && (
          <div
            className={`flex min-w-0 flex-col px-3.5 pt-3.5 ${padding ? "-mx-2 -mt-2 w-[calc(100%+16px)]" : "w-full"}`}
          >
            <div className="flex min-w-0 items-center justify-between gap-2">
              {title && <p className="min-w-0 text-[18px] font-medium text-white">{title}</p>}
              {headerExtra}
            </div>
            {description && (
              <p className="text-sm text-white/70">{description}</p>
            )}
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

export function Field({
  label,
  hint,
  children,
  fieldKey,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
  /** 校验失败时滚动闪烁的锚点，取值见 PublishFieldKey。 */
  fieldKey?: PublishFieldKey;
}) {
  return (
    <div data-publish-field={fieldKey} className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2 px-1.5 pt-1.5">
        <p className="text-sm font-medium text-white">{label}</p>
        {hint && <p className="text-xs text-white/60">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

export {
    FieldHelpButton,
    FieldHelpDialog,
    type FieldHelpItem,
    type FieldHelpLink,
} from "~/components/field-help";

export interface UploadItem {
  id: string;
  name: string;
  url: string;
  file: File;
  pathOverride?: string;
  /** 远端媒体的原始 URL；重试图片加载时用它重新走代理链路。 */
  remoteUrl?: string;
  skipUpload?: boolean;
  source?: "upload" | "existing";
  width?: number;
  height?: number;
  /** 文件内容识别结果（格式/动图/帧率），用于发布校验与动图标注。 */
  imageMeta?: ImageMeta;
  processing?: boolean;
  progress?: number;
}

export function UploadSlot({
  label,
  description,
  media,
  onPick,
  onRemove,
  compact,
  showRatio,
  recommendedMaxSize,
  onDimensions,
}: {
  label: string;
  description?: string;
  media: UploadItem | null;
  onPick: () => void;
  onRemove: () => void;
  compact?: boolean;
  showRatio?: boolean;
  recommendedMaxSize?: number;
  onDimensions?: (width: number, height: number) => void;
}) {
  const { t } = useCcI18n();
  const ratio = media?.width && media.height ? media.width / media.height : null;
  // 与提交校验共用同一判定（宽/高四舍五入到两位小数需为 1.50）：这里曾是
  // 写死的 0.02 容差，会出现红框没亮、点下一步却被拦下的情况。
  const ratioWarning =
    showRatio &&
    media?.width != null &&
    media.height != null &&
    !hasCoverRatio(media.width, media.height);
  const sizeWarning = Boolean(
    recommendedMaxSize &&
      media?.width &&
      media.height &&
      (media.width > recommendedMaxSize || media.height > recommendedMaxSize),
  );
  const warning = ratioWarning || sizeWarning;
  return (
    <div
      className={`flex flex-col gap-1 rounded-lg ${compact ? "" : "border bg-white/5 p-1 h-full"} ${warning ? "border-red-400/70" : compact ? "" : "border-white/10"}`}
    >
      <div className="flex items-center gap-2 pt-1.5 px-2 pb-1">
        <p className="text-sm font-medium text-white">{label}</p>
        {description && <p className="text-xs text-white/60">{description}</p>}
      </div>
      {media ? (
        <div className="flex items-center gap-3  bg-black/30 p-2 rounded-md">
          <div
            className={`h-12 w-12 overflow-hidden ${compact ? "rounded-sm" : "rounded-lg"} border border-white/10 bg-white/5`}
          >
            <img
              src={media.url}
              alt={media.name}
              className="h-full w-full object-cover"
              onLoad={(event) => {
                const image = event.currentTarget;
                if ((!media.width || !media.height) && image.naturalWidth && image.naturalHeight) {
                  onDimensions?.(image.naturalWidth, image.naturalHeight);
                }
              }}
            />
          </div>
          <div className="flex flex-1 flex-col">
            <span className="text-sm font-medium text-white">{media.name}</span>
            <span className={`text-xs ${warning ? "text-red-400" : "text-white/60"}`}>
              {sizeWarning
                ? t("建议不超过 {1}×{2}，当前 {3}×{4}；不影响提交", [recommendedMaxSize, recommendedMaxSize, media.width, media.height])
                : ratio !== null
                  ? ratioWarning
                    ? t("宽高比需为 3:2（保留两位小数为 {1}），当前 {2}×{3}；不满足将无法提交", [COVER_RATIO_TEXT, media.width, media.height])
                    : t("{1}×{2} · 比例 {3}", [media.width, media.height, ratio.toFixed(2)])
                  : t("已就绪")}
            </span>
          </div>
          <button
            className="text-white/60 transition hover:text-red-400"
            onClick={onRemove}
          >
            <XCircleIcon size={18} weight="fill" />
          </button>
        </div>
      ) : (
        <div
          className="flex flex-col items-start gap-1 rounded-sm border border-dashed border-white/10 bg-black/20 px-3 py-3 text-sm text-white/70"
          onClick={onPick}
        >
          <p className="flex items-center gap-1">
            <UploadSimpleIcon size={16} />
            {t("上传图片文件")}</p>
          <p className="text-xs text-white/50">{t("支持上传 PNG/JPG/WebP 文件")}</p>
        </div>
      )}
    </div>
  );
}

export function StepList({
  steps,
  activeIndex,
  onSelect,
}: {
  steps: Array<{ label: string; status: "active" | "pending" | "done" }>;
  activeIndex: number;
  onSelect?: (index: number) => void;
}) {
  return (
    <div className="flex flex-col flex-wrap gap-0.5 select-none">
      {steps.map((step, index) => {
        const isActive = index === activeIndex;
        const base =
          step.status === "done"
            ? "text-emerald-300 hover:bg-emerald-500/10"
            : step.status === "active" || isActive
              ? "hover:bg-white/10 text-white"
              : "hover:bg-white/5 text-white/70";
        const dot =
          step.status === "done"
            ? "w-1.5 bg-emerald-500!"
            : step.status === "active" || isActive
              ? "w-2.5 bg-white/70!"
              : "w-0.5 bg-white/20!";
        return (
          <button
            key={step.label}
            className={`flex cursor-pointer items-center gap-1 rounded-full px-3 py-1 text-sm transition hover:border-white/40 ${base}`}
            onClick={() => onSelect?.(index)}
            type="button"
          >
            <span className="text-sm lining-nums opacity-70">0{index + 1}</span>
            <span className="w-3 h-1">
              <span
                className={`${dot} transition-all mt-px h-0.5 block m-auto rounded-full shrink-0 bg-white/60`}
              />
            </span>
            <span className="shrink-0">{step.label}</span>
          </button>
        );
      })}
    </div>
  );
}
