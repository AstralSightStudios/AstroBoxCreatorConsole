import { useState } from "react";
import BlurEffect from "react-progressive-blur";
import { DiscoverCardPreview } from "./DiscoverCardPreview";
import MarkdownIt from "markdown-it";
import { useCcI18n } from "~/i18n/core";
import { Button } from "~/components/ScaleAwareThemes";
import type { CreateArticlePayload } from "~/api/astrobox/articles";

const md = new MarkdownIt({ html: false, breaks: true });
const directive = /:{1,3}(resource|plugin)(?:\[[^\]\n]*\])?\{([^}\n]*)\}/g;

export function articleParts(body: string, resourceIds: string[] = [], pluginNames: string[] = []) {
  const refs = new Map<string, { kind: string; value: string }>();
  for (const value of resourceIds) refs.set("resource:" + value, { kind: "resource", value });
  for (const value of pluginNames) refs.set("plugin:" + value, { kind: "plugin", value });
  const text = body.replace(directive, (_, kind, attrs: string) => {
    const shorthand = kind === "resource" && attrs.match(/(?:^|\s)#([^\s.#]+)/)?.[1];
    if (shorthand) refs.set("resource:" + shorthand, { kind, value: shorthand });
    const expected = kind === "plugin" ? "name" : "id";
    for (const [, key, double, single, bare] of attrs.matchAll(/(?:^|\s)([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>\x60]+))/g)) {
      const value = (double ?? single ?? bare)?.trim();
      if (key === expected && value) refs.set(kind + ":" + value, { kind, value });
    }
    return "";
  });
  return { refs: [...refs.values()], length: text.trim().length };
}

export function ArticlePreview({ article }: { article: CreateArticlePayload }) {
  const { t } = useCcI18n();
  const [mode, setMode] = useState<"featured" | "section" | "detail" | "related">("featured");
  const inline = articleParts(article.bodyMarkdown).refs;
  const refs = articleParts(article.bodyMarkdown, article.resourceIds, article.pluginNames).refs;
  const cover = /^https?:\/\//i.test(article.coverUrl.trim()) ? article.coverUrl.trim() : undefined;
  return <div className="grid min-w-0 gap-3 rounded-2xl bg-black/10 p-3">
    <div className="flex flex-wrap gap-2">
      {([["featured", "探索主卡"], ["section", "专题栏"], ["detail", "文章详情"], ["related", "关联专题"]] as const).map(([key, label]) => (
        <Button key={key} type="button" size="1" variant={mode === key ? "solid" : "soft"}
          aria-pressed={mode === key} onClick={() => setMode(key)}>{t(label)}</Button>
      ))}
    </div>
    {mode === "detail" ? <article className="max-h-[65vh] min-w-0 overflow-auto break-words rounded-xl bg-[var(--color-panel-solid)] p-3">
      <div className="relative mb-6 h-80 w-full overflow-hidden rounded-[20px] bg-black/15 text-white">
        {cover && <img src={cover} alt={article.title} referrerPolicy="no-referrer"
          className="absolute -inset-2 h-[calc(100%+16px)] w-[calc(100%+16px)] min-w-[calc(100%+16px)] object-cover" />}
        <div className="absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
        <BlurEffect position="bottom" intensity={72} className="pointer-events-none absolute inset-x-0 bottom-0 h-40" />
        <div className="absolute inset-x-0 bottom-0 z-10 flex flex-col p-5">
          <span className="mb-px text-xs text-white/50">{article.tag}</span>
          <h1 className="mb-1 text-2xl font-bold leading-tight">{article.title}</h1>
          <p className="text-xs text-white/75">{article.subtitle || article.introduction}</p>
        </div>
      </div>
      {article.bodyMarkdown.split(/(:{1,3}(?:resource|plugin)(?:\[[^\]\n]*\])?\{[^}\n]*\})/g).map((part, i) => {
        const ref = i % 2 && articleParts(part).refs[0];
        return ref ? <div key={i} className="my-3 rounded-xl bg-indigo-500/10 p-4 text-sm font-semibold">
          {ref.kind === "plugin" ? t("插件") : t("作品")} · {ref.value}
        </div> : <div key={i} className="leading-7 [&_h2]:text-xl [&_h1]:text-2xl [&_p]:mb-3 [&_img]:rounded-xl [&_ul]:list-inside [&_ul]:list-disc"
          dangerouslySetInnerHTML={{ __html: md.render(part) }} />;
      })}
      {refs.filter(ref => !inline.some(item => item.kind === ref.kind && item.value === ref.value)).map(ref =>
        <div key={ref.kind + ref.value} className="my-3 rounded-xl bg-indigo-500/10 p-4 text-sm font-semibold">
          {ref.kind === "plugin" ? t("插件") : t("作品")} · {ref.value}
        </div>)}
    </article> : mode === "related" ? (
      <div className="mx-auto w-full max-w-[240px] overflow-hidden rounded-[20px] bg-white/5">
        <div className="relative aspect-[16/9]">
          {cover && <img alt={article.title} referrerPolicy="no-referrer" src={cover} className="size-full object-cover" />}
          <span className="absolute top-2.5 left-2.5 rounded-full bg-black/55 px-2.5 py-0.5 text-[11px] font-semibold text-white">{article.tag}</span>
        </div>
        <div className="flex flex-col gap-1 p-3">
          <span className="truncate text-sm font-semibold">{article.title}</span>
          <span className="line-clamp-2 text-xs opacity-65">{article.introduction}</span>
        </div>
      </div>
    ) : (
      <DiscoverCardPreview {...article} square={mode === "section"}
        resourceIds={refs.filter(ref => ref.kind === "resource").map(ref => ref.value)}
        pluginNames={refs.filter(ref => ref.kind === "plugin").map(ref => ref.value)} />
    )}
  </div>;
}
