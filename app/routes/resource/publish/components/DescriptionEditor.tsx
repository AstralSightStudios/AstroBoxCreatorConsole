import {
  CodeIcon,
  EyeIcon,
  ListBulletsIcon,
  ListNumbersIcon,
  QuotesIcon,
  TextBIcon,
  TextHTwoIcon,
  TextItalicIcon,
} from "@phosphor-icons/react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button, IconButton, TextArea, Tooltip } from "~/components/ScaleAwareThemes";
import { useCcI18n } from "~/i18n/core";
import {
  formatDescription,
  renderDescriptionPreview,
  type DescriptionFormat,
} from "~/logic/publish/description-markdown";

const tools = [
  ["heading", "二级标题", TextHTwoIcon],
  ["bold", "粗体", TextBIcon],
  ["italic", "斜体", TextItalicIcon],
  ["code", "行内代码", CodeIcon],
  ["quote", "引用", QuotesIcon],
  ["list", "无序列表", ListBulletsIcon],
  ["ordered", "有序列表", ListNumbersIcon],
] as const;

export function DescriptionEditor({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useCcI18n();
  const input = useRef<HTMLTextAreaElement>(null);
  const selection = useRef<{ start: number; end: number } | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const html = useMemo(() => showPreview ? renderDescriptionPreview(value) : "", [showPreview, value]);

  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
    if (selection.current) {
      el.focus({ preventScroll: true });
      el.setSelectionRange(selection.current.start, selection.current.end);
      selection.current = null;
    }
  }, [value]);

  function apply(format: DescriptionFormat) {
    const el = input.current;
    if (!el) return;
    const placeholder = format === "bold" ? t("加粗文本") : format === "italic" ? t("斜体文本") : "code";
    const result = formatDescription(el.value, el.selectionStart, el.selectionEnd, format, placeholder);
    selection.current = result;
    onChange(result.value);
  }

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Markdown" className="flex flex-wrap items-center gap-1">
          {tools.map(([format, label, Icon]) => (
            <Tooltip key={format} content={t(label)}>
              <IconButton
                type="button"
                size="2"
                color="gray"
                variant="soft"
                aria-label={t(label)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => apply(format)}
              >
                <Icon size={16} />
              </IconButton>
            </Tooltip>
          ))}
        </div>
        <Button
          type="button"
          size="1"
          variant={showPreview ? "solid" : "soft"}
          aria-pressed={showPreview}
          className="ml-auto"
          onClick={() => setShowPreview((visible) => !visible)}
        >
          <EyeIcon size={15} />
          {t("预览")}
        </Button>
      </div>
      <TextArea
        ref={input}
        rows={3}
        aria-label={t("资源简介")}
        placeholder={t("用几句话介绍你的资源，方便审核与展示。支持 Markdown。")}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.nativeEvent.isComposing) return;
          const key = event.key.toLowerCase();
          if (key !== "b" && key !== "i") return;
          event.preventDefault();
          apply(key === "b" ? "bold" : "italic");
        }}
        radius="large"
      />
      {showPreview && (
        <div className="overflow-x-auto rounded-lg border border-white/10 bg-black/20 p-3 text-sm leading-6">
          {html ? (
            <div
              className="space-y-2 select-text [overflow-wrap:anywhere]
                [&_:is(h1,h2,h3,h4,h5,h6)]:font-semibold [&_h1]:text-xl [&_h2]:text-lg [&_h3]:text-base
                [&_ul]:list-disc [&_ol]:list-decimal [&_:is(ul,ol)]:pl-5
                [&_blockquote]:border-l-2 [&_blockquote]:border-white/25 [&_blockquote]:pl-3 [&_blockquote]:text-white/70
                [&_code]:rounded [&_code]:bg-white/10 [&_code]:px-1 [&_pre]:overflow-x-auto [&_pre]:bg-black/30 [&_pre]:p-2
                [&_:is(th,td)]:border [&_:is(th,td)]:border-white/20 [&_:is(th,td)]:px-2"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          ) : (
            <p className="text-white/50">{t("没有可预览的内容")}</p>
          )}
        </div>
      )}
    </div>
  );
}
