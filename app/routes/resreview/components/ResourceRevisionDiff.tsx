import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { GithubRepoRef } from "~/api/github/pr-review";
import { useCcI18n } from "~/i18n/core";
import { getGithubReadToken } from "~/logic/account/github-tokens";
import type { CatalogEntry } from "~/logic/publish/catalog";
import { fetchManifestForCatalogEntry } from "~/logic/publish/manifest-loader";
import { hasNsfwTag } from "~/logic/publish/nsfw";
import { diffCatalogEntries } from "../catalog-diff";
import { coverChanged, descriptionChange, readPreviousEntry, type HistoryRecord } from "../resource-history";
import { buildResourceRawUrl } from "../utils";
import { LoadingIndicator } from "./LoadingIndicator";
import { useEagerMedia } from "./ResourceImagesSection";
import { CoverComparisonPreview } from "./CoverComparisonPreview";
import { SnapshotDetails } from "./SnapshotDetails";

const fieldNames: Record<keyof CatalogEntry, string> = {
  id: "资源 ID", name: "资源名称", restype: "资源类型", repo_owner: "仓库所有者",
  repo_name: "资源仓库", repo_commit_hash: "提交版本", icon: "图标", cover: "封面路径",
  tags: "标签", device_vendors: "设备厂商", devices: "适配设备", paid_type: "付费类型",
};

function useSnapshot(entry?: CatalogEntry) {
  const manifest = useQuery({
    queryKey: ["history-manifest", entry?.repo_owner, entry?.repo_name, entry?.repo_commit_hash],
    enabled: !!entry,
    queryFn: async () => {
      const token = getGithubReadToken();
      if (!token) throw new Error("未登录 GitHub");
      if (!entry?.repo_commit_hash) throw new Error("缺少历史提交号");
      return (await fetchManifestForCatalogEntry({ entry, token })).manifest;
    },
    staleTime: Infinity,
    retry: false,
  });
  const data = manifest.data;
  const tags = entry?.tags.split(";") ?? [];
  const coverPath = typeof data?.item.cover === "string" && data.item.cover.trim() || entry?.cover;
  const cover = entry?.repo_commit_hash && !manifest.isLoading
    ? buildResourceRawUrl(entry, entry.repo_commit_hash, coverPath)
    : "";
  const media = useEagerMedia(cover, !!entry);
  return {
    entry, cover, manifest, media,
    sensitive: hasNsfwTag(tags),
    description: data ? String(data.item.description ?? "") : undefined,
    versions: [...new Set(Object.values(data?.downloads ?? {}).map((d) => d?.version).filter(Boolean))].join(" / "),
  };
}

function Cover({ snapshot, label, onPreview }: {
  snapshot: ReturnType<typeof useSnapshot>;
  label: string;
  onPreview: () => void;
}) {
  const { t } = useCcI18n();
  const { src, status, retry } = snapshot.media;
  return (
    <div className="grid aspect-3/2 place-items-center overflow-hidden rounded-lg bg-white/5 text-xs text-white/50">
      {src ? (
        <button
          type="button"
          className="size-full min-h-0 min-w-0 cursor-zoom-in rounded-lg focus-visible:outline-sky-400"
          aria-label={`${label} · ${t("封面")} · ${t("预览大图")}`}
          title={t("预览大图")}
          onClick={onPreview}
        >
          <img className="size-full object-contain" src={src} alt={t("封面")} />
        </button>
      ) : status === "error" ? (
        <button type="button" onClick={retry}>{t("加载失败，点击重试")}</button>
      ) : snapshot.cover ? t("加载中") : "—"}
    </div>
  );
}

export function ResourceRevisionDiff({ record, repo, variant = "full" }: {
  record: HistoryRecord;
  repo: GithubRepoRef;
  variant?: "full" | "summary" | "snapshot";
}) {
  const { t } = useCcI18n();
  const [previewOpen, setPreviewOpen] = useState(false);
  const baseline = useQuery({
    queryKey: ["history-baseline", repo.owner, repo.name, record.originalId, record.baseCommit],
    enabled: record.mode === "edit" && !record.previous,
    queryFn: async () => (await readPreviousEntry(repo, record)) ?? null,
    retry: false,
    staleTime: Infinity,
  });
  const previous = record.previous ?? baseline.data ?? undefined;
  const before = useSnapshot(previous);
  const after = useSnapshot(record.next);
  const loading = baseline.isLoading || before.manifest.isLoading || after.manifest.isLoading;
  const cover = useQuery({
    queryKey: ["history-cover", before.cover, after.cover],
    queryFn: () => coverChanged(before.cover, after.cover),
    enabled: !loading && !!previous && !!record.next,
    staleTime: Infinity,
    retry: false,
  });
  if (loading) return <LoadingIndicator className="py-4" />;
  const changes = variant === "full" && previous && record.next ? diffCatalogEntries(previous, record.next) : [];
  const description = before.description !== undefined && after.description !== undefined
    ? descriptionChange(before.description, after.description) : null;
  const compared = !!previous && !!record.next;
  const columns = compared ? [before, after] : [record.next ? after : before];
  return (
    <div className={variant === "snapshot" ? "space-y-3 text-sm" : "space-y-3 px-3 pb-3 text-sm"}>
      {record.mode === "create" && <p className="text-white/60">{t("首次投稿，没有上一版。")}</p>}
      {record.mode === "delete" && <p className="text-white/60">{t("本次申请删除资源，以下为删除前内容。")}</p>}
      {record.mode === "edit" && !previous && (
        <p className="break-words text-amber-200">
          {t("无法读取上一版，仅展示本次提交。")} {baseline.error?.message}
          {baseline.error && <button type="button" className="ml-2 underline" onClick={() => void baseline.refetch()}>{t("重试")}</button>}
        </p>
      )}
      <div className={compared ? "grid grid-cols-2 gap-3" : "max-w-sm"}>
        {columns.map((snapshot) => {
          const old = snapshot === before;
          const label = old ? t("上一版") : t("本次提交");
          const { entry, manifest } = snapshot;
          const edit = old ? description?.removed : description?.added;
          return (
            <section className="min-w-0 space-y-1.5" key={old ? "before" : "after"}>
              <h4 className={old ? "font-medium text-white/65" : "font-medium text-sky-200"}>
                {label}
                {snapshot.sensitive && (
                  <span className="ml-2 inline-block rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] leading-none font-semibold text-rose-300">
                    NSFW
                  </span>
                )}
              </h4>
              <p className="break-words">{String(manifest.data?.item.name || entry?.name || "")}</p>
              <p className="break-all text-xs text-white/50">{[snapshot.versions, entry?.repo_commit_hash].filter(Boolean).join(" · ")}</p>
              <Cover snapshot={snapshot} label={label} onPreview={() => setPreviewOpen(true)} />
              <div className="text-xs text-white/60">{t("简介")}</div>
              {manifest.error ? (
                <button type="button" className="break-all text-left text-xs text-amber-200" onClick={() => void manifest.refetch()}>
                  {t("manifest 读取失败：")}{t(manifest.error.message)} · {t("重试")}
                </button>
              ) : (
                <p className="whitespace-pre-wrap break-words text-xs leading-5 text-white/80">
                  {description ? <>{description.prefix}{edit && (
                    old ? <del className="bg-rose-500/20 text-rose-200">{edit}</del>
                      : <ins className="bg-emerald-500/20 text-emerald-200">{edit}</ins>
                  )}{description.suffix}{!snapshot.description && "—"}</> : snapshot.description || "—"}
                </p>
              )}
            </section>
          );
        })}
      </div>
      {previewOpen && (
        <CoverComparisonPreview
          covers={columns.map((snapshot) => ({
            label: snapshot === before ? t("上一版") : t("本次提交"),
            version: [snapshot.versions, snapshot.entry?.repo_commit_hash].filter(Boolean).join(" · "),
            sensitive: snapshot.sensitive,
            ...snapshot.media,
          }))}
          onClose={() => setPreviewOpen(false)}
        />
      )}
      {compared && (
        <div className="flex flex-wrap gap-3 text-xs text-white/60">
          <span>{t("封面")} · {cover.isError ? t("无法比较") : cover.isPending ? t("加载中") : cover.data ? t("已更改") : t("未更改")}</span>
          <span>{t("简介")} · {!description ? t("无法比较") : description.added || description.removed ? t("已更改") : t("未更改")}</span>
        </div>
      )}
      {variant === "snapshot" && (
        <SnapshotDetails mode={record.mode} fieldNames={fieldNames}
          before={{ entry: previous, manifest: before.manifest.data }}
          after={{ entry: record.next, manifest: after.manifest.data }} />
      )}
      {changes.map(({ field, oldValue, newValue }) => (
        <div key={field} className="grid grid-cols-2 gap-x-3 border-t border-white/10 pt-1.5 text-xs">
          <div className="col-span-2 mb-1 text-white/50">{t(fieldNames[field])}</div>
          <span className="break-all text-rose-200">{oldValue || (field === "paid_type" ? t("免费") : "—")}</span>
          <span className="break-all text-emerald-200">{newValue || (field === "paid_type" ? t("免费") : "—")}</span>
        </div>
      ))}
    </div>
  );
}
