import { useCcI18n } from "~/i18n/core";
import { useMemo, useState } from "react";
import { Select } from "~/components/ScaleAwareThemes";
import { buildRawFileUrl } from "~/logic/publish/manifest-loader";
import { inspectResourceI18n } from "~/logic/publish/resource-i18n";
import type { PrResourcePreview } from "../types";
import { ProxiedImage } from "./ProxiedMedia";
import { ResourceCoverPreview } from "./ResourceImagesSection";

export function ResourceI18nReview({ resource, imagesEnabled }: {
  resource: PrResourcePreview;
  imagesEnabled?: boolean;
}) {
  const { t } = useCcI18n();
  const value = resource.manifest?.ext?.i18n;
  const { translations, issues } = useMemo(() => inspectResourceI18n(value), [value]);
  const [selected, setSelected] = useState("");
  const locales = Object.keys(translations);
  if (!locales.length && !issues.length) return null;
  const locale = locales.includes(selected) ? selected : locales[0];
  const current = locale ? translations[locale] : undefined;
  const { repo_owner: owner, repo_name: repo } = resource.entry;
  const coverUrl = current?.cover && buildRawFileUrl(owner, repo, resource.ref, current.cover);
  const renderImage = (path: string) => (
    <figure className="min-w-0" key={path}>
      {imagesEnabled !== false && <ProxiedImage rawUrl={buildRawFileUrl(owner, repo, resource.ref, path)} filename={path} className="max-h-48 max-w-full object-contain" />}
      <figcaption className="mt-1 break-all text-xs text-white/55">{path}</figcaption>
    </figure>
  );

  return (
    <section className="grid min-w-0 gap-3 rounded-lg border border-white/10 bg-black/20 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{t("资源多语言")}</h3>
        {locale && (
          <Select.Root size="1" value={locale} onValueChange={setSelected}>
            <Select.Trigger aria-label={t("审核语言")} />
            <Select.Content>
              {locales.map((tag) => <Select.Item value={tag} key={tag}>{tag}</Select.Item>)}
            </Select.Content>
          </Select.Root>
        )}
      </div>
      {!!issues.length && <ul className="break-words text-xs text-red-400">{issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul>}
      {current && (
        <dl className="grid min-w-0 gap-3 text-sm">
          {current.name !== undefined && <div><dt className="text-xs text-white/55">{t("名称")}</dt><dd dir="auto" lang={locale} className="break-words">{current.name || "—"}</dd></div>}
          {current.description !== undefined && <div><dt className="text-xs text-white/55">{t("描述")}</dt><dd dir="auto" lang={locale} className="break-words whitespace-pre-wrap">{current.description || "—"}</dd></div>}
          {(current.icon || current.cover) && (
            <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,241px),1fr))] gap-3">
              {current.icon && <div className="min-w-0"><dt className="text-xs text-white/55">{t("图标")}</dt><dd>{renderImage(current.icon)}</dd></div>}
              {coverUrl && (
                <div className="min-w-0">
                  <dt className="text-xs text-white/55">{t("封面")}</dt>
                  <dd>
                    <ResourceCoverPreview
                      key={coverUrl}
                      resource={resource}
                      rawUrl={coverUrl}
                      name={current.name}
                      enabled={imagesEnabled}
                    />
                    <div className="mt-1 break-all text-xs text-white/55">{current.cover}</div>
                  </dd>
                </div>
              )}
            </div>
          )}
          {current.preview !== undefined && (
            <div className="min-w-0">
              <dt className="text-xs text-white/55">{t("预览图（")}{current.preview.length} {t("张）")}</dt>
              <dd className="grid min-w-0 grid-cols-2 gap-2 md:grid-cols-4">
                {current.preview.map((path, index) => <div key={index} className="min-w-0">{renderImage(path)}</div>)}
              </dd>
            </div>
          )}
        </dl>
      )}
    </section>
  );
}
