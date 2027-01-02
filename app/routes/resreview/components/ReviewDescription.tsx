import { useMemo, useState } from "react";
import { Eye } from "@phosphor-icons/react";
import { useCcI18n } from "~/i18n/core";
import { TextWithLinkHighlights } from "~/components/TextWithLinkHighlights";
import { renderDescriptionPreview } from "~/logic/publish/description-markdown";
import { textContainsLink } from "~/logic/publish/description-links";

export function ReviewDescription({ text }: { text?: string }) {
  const { t } = useCcI18n();
  const [preview, setPreview] = useState(true);
  const value = text?.trim() ? text : "";
  const html = useMemo(() => preview ? renderDescriptionPreview(value) : "", [preview, value]);
  const hasLink = useMemo(() => textContainsLink(value), [value]);

  return (
    <div className="min-w-0 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2">
      <div className="mb-1 flex items-center gap-2 text-xs text-white/55">
        <span>{t("资源描述")}</span>
        {preview && hasLink && <span className="text-amber-300">{t("含链接")}</span>}
        {value && (
          <button
            type="button"
            aria-pressed={preview}
            aria-label={t("资源描述 Markdown 预览")}
            title={preview ? t("查看原文") : t("Markdown 预览")}
            className="ml-auto inline-flex h-5 shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 hover:bg-white/10 aria-pressed:bg-sky-500/15 aria-pressed:text-sky-300"
            onClick={() => setPreview(open => !open)}
          >
            <Eye size={14} />
            {t("预览")}
          </button>
        )}
      </div>
      {preview && html ? (
        <div
          className="min-w-0 space-y-2 overflow-x-auto text-sm text-white select-text [overflow-wrap:anywhere]
            [&_:is(h1,h2,h3,h4,h5,h6)]:font-semibold [&_h1]:text-xl [&_h2]:text-lg [&_h3]:text-base
            [&_ul]:list-disc [&_ol]:list-decimal [&_:is(ul,ol)]:pl-5
            [&_blockquote]:border-l-2 [&_blockquote]:border-white/25 [&_blockquote]:pl-3 [&_blockquote]:text-white/70
            [&_code]:rounded [&_code]:bg-white/10 [&_code]:px-1 [&_pre]:overflow-x-auto [&_pre]:bg-black/30 [&_pre]:p-2
            [&_:is(th,td)]:border [&_:is(th,td)]:border-white/20 [&_:is(th,td)]:px-2"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : (
        <TextWithLinkHighlights text={value || "-"} className="whitespace-pre-wrap break-all text-sm text-white select-text" />
      )}
    </div>
  );
}
