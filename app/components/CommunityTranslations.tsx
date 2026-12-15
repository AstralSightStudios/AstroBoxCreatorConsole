import { useState } from "react";
import { Button, Flex, TextArea, TextField } from "~/components/ScaleAwareThemes";
import { useCcI18n } from "~/i18n/core";

const fields = { title: "标题", subtitle: "副标题", introduction: "简介", tag: "标签", badgeLabel: "徽标", bodyMarkdown: "正文 Markdown" };
export type Translations = Record<string, Partial<Record<keyof typeof fields, string>>>;
const languages = ["zh-cn", "zh-hant", "en", "ja", "ko", "de", "fr", "es", "it", "pt-br", "ru", "hi", "id", "vi", "th", "tr", "ar", "uk"];

export function CommunityTranslations({ value, onChange, event = false }: {
  value: Translations; onChange?: (next: Translations) => void; event?: boolean;
}) {
  const { t } = useCcI18n();
  const [selected, setSelected] = useState("");
  const keys = Object.keys(value);
  if (!onChange && !keys.length) return null;
  const editLocale = selected || keys[0] || "en";
  const edit = (key: keyof typeof fields, text: string) => {
    const next: Translations = { ...value, [editLocale]: { ...value[editLocale], [key]: text } };
    if (!Object.values(next[editLocale]).some(entry => entry?.trim())) delete next[editLocale];
    onChange?.(next);
  };
  return <div className="grid min-w-0 grid-cols-1 gap-2 rounded-xl border border-white/10 bg-white/[.025] p-3">
    <strong>{t(onChange ? "多语言内容（可选）" : "需一并审核的人工译稿")} · {keys.length}</strong>
    {onChange && <Flex gap="2" wrap="wrap" align="center">
      <select aria-label={t("语言")} className="max-w-full rounded-lg bg-white/5 p-2" value={editLocale} onChange={change => setSelected(change.target.value)}>
        {[...new Set([...languages, ...keys])].map(locale => <option key={locale} value={locale}>{languages.includes(locale) ? new Intl.DisplayNames([locale], { type: "language" }).of(locale) : locale} {value[locale] ? "✓" : ""}</option>)}
      </select>
      <Button type="button" variant="soft" disabled={!value[editLocale]} onClick={() => {
        const next = { ...value };
        delete next[editLocale];
        onChange(next);
      }}>{t("移除此语言")}</Button>
      <small>{t("留空字段沿用原文，所有译稿与原文一起送审。")}</small>
    </Flex>}
    {(onChange ? [editLocale] : keys).map(locale => <section key={locale} className="grid gap-2">
      {!onChange && <strong>{locale}</strong>}
      {(Object.keys(fields) as (keyof typeof fields)[]).map(key => {
        if (event ? key === "tag" || key === "introduction" : key === "badgeLabel") return null;
        const text = value[locale]?.[key] ?? "";
        if (!onChange) return text && <div key={key} className="whitespace-pre-wrap [overflow-wrap:anywhere] text-sm"><b>{t(fields[key])} </b>{text}</div>;
        return <label key={key}>{t(fields[key])}
          {key === "bodyMarkdown"
            ? <TextArea rows={5} maxLength={event ? 20000 : 40000} value={text} onChange={change => edit(key, change.target.value)} />
            : <TextField.Root maxLength={{ title: 160, subtitle: 240, introduction: 600, tag: 48, badgeLabel: 64 }[key]}
                value={text} onChange={change => edit(key, change.target.value)} />}
        </label>;
      })}
    </section>)}
  </div>;
}
