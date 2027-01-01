import { useCcI18n, ccT } from "~/i18n/core";
import { PlusIcon, UploadSimpleIcon, XIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { Button, Dialog, Switch, TextArea, TextField } from "~/components/ScaleAwareThemes";
import { useProxiedMediaUrl } from "~/logic/media-proxy";
import { pickFiles } from "~/logic/publish/file-picker";
import { extensionForFormat, inspectImageFile } from "~/logic/publish/image-meta";
import {
  PUBLISH_IMAGE_ACCEPT,
  checkAnimatedPreview,
  checkCoverFileSize,
  checkCoverRatio,
  checkIconFileSize,
  checkIconShape,
  checkStaticPreviewSize,
  checkUploadImageFormat,
  COVER_COMPRESS_TARGET_BYTES,
  ICON_COMPRESS_TARGET_BYTES,
  ICON_MAX_DIMENSION,
  PREVIEW_COMPRESS_TARGET_BYTES,
} from "~/logic/publish/pre-publish-checks";
import {
  LOCALIZED_IMAGE_FIELDS,
  resourceLocaleKey,
  type LocalizedMedia,
  type ResourceI18n,
  type ResourceTranslation,
} from "~/logic/publish/resource-i18n";
import { compressIconImage, compressImageFile, getImageDimensions, normalizeImageFile } from "./uploadUtils";
import { SectionCard, type UploadItem } from "./shared";
import type { ResourceType } from "~/logic/publish/resource-type";
import { PublishCoverPreview } from "./PublishCoverPreview";

type Translation = ResourceTranslation<LocalizedMedia>;
type MediaKind = (typeof LOCALIZED_IMAGE_FIELDS)[number];
const MEDIA_LABEL: Record<MediaKind, string> = { icon: "图标", cover: "封面", preview: "预览图" };

async function prepareMedia(file: File, kind: MediaKind): Promise<UploadItem> {
  const meta = await inspectImageFile(file);
  const error =
    checkUploadImageFormat(file.name) ??
    (meta.format === "svg" || meta.format === "gif" || meta.format === "unknown"
      ? ccT("不支持的图片格式；GIF 请先转换为 WebP。")
      : null);
  if (error) throw new Error(error);
  if (meta.animated) {
    if (kind !== "preview") throw new Error(ccT("{1}不支持动图。", [MEDIA_LABEL[kind]]));
    const issue = checkAnimatedPreview(meta, file.size);
    if (issue?.level === "fail") throw new Error(issue.message);
  }
  const dimensions = await getImageDimensions(file);
  const ratioError = kind === "icon" ? checkIconShape(dimensions) : kind === "cover" ? checkCoverRatio(dimensions) : null;
  if (ratioError) throw new Error(ratioError);
  const processed = meta.animated
    ? await normalizeImageFile(file, meta)
    : kind === "icon"
      ? await compressIconImage(file, ICON_COMPRESS_TARGET_BYTES, ICON_MAX_DIMENSION)
      : await compressImageFile(file, kind === "cover" ? COVER_COMPRESS_TARGET_BYTES : PREVIEW_COMPRESS_TARGET_BYTES);
  const sizeError =
    kind === "icon"
      ? checkIconFileSize(processed.size)
      : kind === "cover"
        ? checkCoverFileSize(processed.size)
        : null;
  if (sizeError) throw new Error(sizeError);
  const imageMeta = await inspectImageFile(processed);
  const extension = extensionForFormat(imageMeta.format);
  if (!extension) throw new Error(ccT("不支持的图片格式。"));
  if (kind === "preview" && !imageMeta.animated) {
    const issue = checkStaticPreviewSize(processed.size);
    if (issue?.level === "fail") throw new Error(issue.message);
  }
  const id = crypto.randomUUID?.() ?? Math.random().toString(36).slice(2);
  return { id, name: processed.name, file: processed, url: "", imageMeta };
}

function useLocalImageUrl(file?: File) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!file) {
      setUrl("");
      return;
    }
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return url;
}

function LocalImageThumb({ file }: { file: File }) {
  const url = useLocalImageUrl(file);
  return <img src={url || undefined} alt="" className="size-9 shrink-0 rounded object-contain" />;
}

function LocalizedCoverImage({ file, rawUrl, className }: { file?: File; rawUrl?: string; className: string }) {
  const { t } = useCcI18n();
  const localUrl = useLocalImageUrl(file);
  const remoteUrl = useProxiedMediaUrl(rawUrl);
  const url = localUrl || remoteUrl;

  return url ? <img src={url} alt={t("Cover 预览")} className={className} /> : null;
}

export function ResourceI18nSection({
  value,
  issues,
  resourceName,
  resourceType,
  paidType,
  sensitive,
  resolveMediaUrl,
  onChange,
}: {
  value: ResourceI18n<LocalizedMedia>;
  issues?: string[];
  resourceName: string;
  resourceType: ResourceType;
  paidType?: string;
  sensitive: boolean;
  resolveMediaUrl?: (path: string) => string;
  onChange: (next: ResourceI18n<LocalizedMedia>) => void;
}) {
  const { t } = useCcI18n();
  const [open, setOpen] = useState(false);
  const [originalTag, setOriginalTag] = useState<string>();
  const [tag, setTag] = useState("");
  const [draft, setDraft] = useState<Translation>({});
  const [error, setError] = useState("");
  const [picking, setPicking] = useState(false);
  const importPending = useRef(false);
  const localCover = typeof draft.cover === "object" ? draft.cover : undefined;
  const rawCoverUrl = typeof draft.cover === "string" ? resolveMediaUrl?.(draft.cover) : undefined;

  function edit(locale?: string) {
    setOriginalTag(locale);
    setTag(locale ?? "");
    setDraft(locale ? value[locale] : {});
    setError("");
    setOpen(true);
  }

  function save() {
    if (importPending.current) return;
    const locale = tag.trim();
    const key = resourceLocaleKey(locale);
    if (!key) { setError(t("请输入有效的 BCP 47 语言标签。")); return; }
    if (Object.keys(value).some((current) => current !== originalTag && resourceLocaleKey(current) === key)) {
      setError(t("该语言已存在。"));
      return;
    }
    const next = { ...value };
    if (originalTag) delete next[originalTag];
    const { name, description, icon, cover, preview } = draft;
    next[locale] = {
      ...(name?.trim() ? { name: name.trim() } : {}),
      ...(description?.trim() ? { description: description.trim() } : {}),
      ...(icon === undefined ? {} : { icon }),
      ...(cover === undefined ? {} : { cover }),
      ...(preview === undefined ? {} : { preview }),
    };
    if (!Object.keys(next[locale]).length) { setError(t("请至少填写一项。")); return; }
    onChange(next);
    setOpen(false);
  }

  async function pick(kind: MediaKind) {
    if (importPending.current) return;
    importPending.current = true;
    setPicking(true);
    setError("");
    try {
      const files = await pickFiles({ accept: PUBLISH_IMAGE_ACCEPT, multiple: kind === "preview" });
      const prepared: UploadItem[] = [];
      for (const file of files) prepared.push(await prepareMedia(file, kind));
      if (!prepared.length) return;
      setDraft((prev) => kind === "preview"
        ? { ...prev, preview: [...(prev.preview ?? []), ...prepared] }
        : { ...prev, [kind]: prepared[0] });
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      importPending.current = false;
      setPicking(false);
    }
  }

  return (
    <SectionCard title={t("资源多语言")} fieldKey="i18n" headerExtra={
      <Button type="button" size="1" variant="soft" onClick={() => edit()}>
        <PlusIcon size={14} /> {t("添加语言")}</Button>
    }>
      {!!issues?.length && (
        <div role="alert" className="px-2 text-sm text-red-400">
          <ul>{issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul>
          <Button type="button" size="1" variant="soft" color="red" onClick={() => onChange(value)}>{t("删除无效字段")}</Button>
        </div>
      )}
      {!!Object.keys(value).length && (
        <div className="divide-y divide-white/10 px-2">
          {Object.entries(value).map(([locale, translation]) => (
            <button key={locale} type="button" onClick={() => edit(locale)} className="flex w-full items-center gap-3 px-2 py-2 text-left text-sm hover:bg-white/5 focus-visible:outline">
              <span className="shrink-0 text-white/80">{locale}</span>
              <span className="min-w-0 truncate text-white/60" lang={locale}>{translation.name}</span>
            </button>
          ))}
        </div>
      )}
      <Dialog.Root open={open} onOpenChange={(next) => { if (!importPending.current) setOpen(next); }}>
        <Dialog.Content maxWidth="520px" aria-describedby={undefined} className="overflow-auto">
          <Dialog.Title>{originalTag ? t("编辑语言") : t("添加语言")}</Dialog.Title>
          <fieldset disabled={picking} className="grid min-w-0 gap-3">
            <label className="grid gap-1 text-sm">
              {t("语言标签")}<TextField.Root value={tag} placeholder="en-US" onChange={(event) => setTag(event.target.value)} />
            </label>
            <label className="grid gap-1 text-sm">
              {t("名称")}<TextField.Root value={draft.name ?? ""} onChange={(event) => setDraft({ ...draft, name: event.target.value || undefined })} />
            </label>
            <label className="grid gap-1 text-sm">
              {t("描述")}<TextArea value={draft.description ?? ""} onChange={(event) => setDraft({ ...draft, description: event.target.value || undefined })} />
            </label>
            {LOCALIZED_IMAGE_FIELDS.map((kind) => {
              const media = draft[kind];
              const items = Array.isArray(media) ? media : media === undefined ? [] : [media];
              return (
                <div key={kind} className="grid min-w-0 gap-2 border-t border-white/10 pt-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {kind === "preview" ? (
                      <label className="flex items-center gap-2 text-sm">
                        <Switch checked={draft.preview !== undefined} onCheckedChange={(checked) => setDraft({ ...draft, preview: checked ? [] : undefined })} />
                        {t("替换预览图组")}</label>
                    ) : <span className="text-sm">{MEDIA_LABEL[kind]}</span>}
                    {(kind !== "preview" || draft.preview !== undefined) && (
                      <Button type="button" size="1" variant="soft" aria-label={t("选择{1}", [MEDIA_LABEL[kind]])} onClick={() => void pick(kind)}>
                        <UploadSimpleIcon size={14} /> {t("选择图片")}</Button>
                    )}
                  </div>
                  {kind === "cover" && (localCover || rawCoverUrl) && (
                    <PublishCoverPreview
                      key={localCover?.id ?? rawCoverUrl}
                      name={draft.name?.trim() || resourceName}
                      resourceType={resourceType}
                      paidType={paidType}
                      sensitive={sensitive}
                      renderImage={(className) => (
                        <LocalizedCoverImage
                          file={localCover?.file}
                          rawUrl={rawCoverUrl}
                          className={className}
                        />
                      )}
                    />
                  )}
                  {items.map((item, index) => (
                    <div key={typeof item === "string" ? `${index}:${item}` : item.id} className="flex items-center gap-2 px-1">
                      {kind !== "cover" && typeof item !== "string" && <LocalImageThumb file={item.file} />}
                      <span className="min-w-0 flex-1 break-all text-xs text-white/70">{typeof item === "string" ? item : item.name}</span>
                      <Button type="button" size="1" variant="ghost" aria-label={t("移除{1} {2}", [MEDIA_LABEL[kind], index + 1])} onClick={() => setDraft(kind === "preview"
                        ? { ...draft, preview: items.filter((_, position) => index !== position) }
                        : { ...draft, [kind]: undefined })}>
                        <XIcon size={14} />
                      </Button>
                    </div>
                  ))}
                </div>
              );
            })}
          </fieldset>
          {error && <p role="alert" className="mt-2 break-words text-sm text-red-400">{error}</p>}
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            {originalTag && <Button type="button" variant="soft" color="red" disabled={picking} className="mr-auto" onClick={() => {
              const next = { ...value };
              delete next[originalTag];
              onChange(next);
              setOpen(false);
            }}>{t("删除语言")}</Button>}
            <Button type="button" variant="soft" color="gray" disabled={picking} onClick={() => setOpen(false)}>{t("取消")}</Button>
            <Button type="button" disabled={picking} onClick={save}>{t("保存")}</Button>
          </div>
        </Dialog.Content>
      </Dialog.Root>
    </SectionCard>
  );
}
