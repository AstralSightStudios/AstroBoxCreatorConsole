import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { Reviewer } from "~/api/astrobox/reviewer";
import { Button } from "~/components/ScaleAwareThemes";
import { useCcI18n } from "~/i18n/core";
import { useOverlayHistoryDismiss } from "~/logic/ui/overlay-history";
import { authorLabel, authorQueryKey, useReviewAuthors } from "../owner-pro";
import type { PrResourcePreview } from "../types";
import {
  fetchPublishedAuthorEntries,
  isPaidEntry,
  pickRatioAuthorName,
  unresolvedReason,
} from "../utils/paid-ratio";
import { CreationHistoryCard, type CreationHistoryView } from "./CreationHistoryCard";
import { ResourceHistoryDrawer } from "./ResourceHistoryDrawer";
import { LoadingIndicator } from "./LoadingIndicator";

interface HistoryAccess {
  astroboxToken?: string;
  githubToken: string;
}

export function CreationHistoryTab({
  resources,
  loadingDetail,
  reviewer,
  ...access
}: HistoryAccess & { resources: PrResourcePreview[]; loadingDetail: boolean; reviewer?: Reviewer }) {
  const { t } = useCcI18n();
  const authors = new Set<string>();
  for (const resource of resources) {
    const name = pickRatioAuthorName(resource.manifest?.item?.author);
    if (name) authors.add(name);
  }

  if (!authors.size) {
    if (loadingDetail) return <LoadingIndicator text={t("正在解析资源信息")} />;
    const failed = resources.find((r) => r.manifestError);
    if (failed) {
      return <p className="break-words text-sm text-amber-300">{t("manifest 读取失败：")}{failed.manifestError}</p>;
    }
    return (
      <p className="text-sm text-white/45">
        {resources.length ? t("未绑定 AstroBox") : t("没有从目录 diff 中识别到资源条目。")}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {Array.from(authors, (name) => <AuthorHistory key={name} name={name} reviewer={reviewer} {...access} />)}
    </div>
  );
}

function AuthorHistory({ name, astroboxToken, githubToken, reviewer }: HistoryAccess & {
  name: string;
  reviewer?: Reviewer;
}) {
  const { t } = useCcI18n();
  const profile = useReviewAuthors([name], astroboxToken);
  const status = profile.data?.[name];
  const label = authorLabel(name, status);
  const resources = status?.state === "found" ? status.user.resources : undefined;
  const ids = resources?.map((r) => r.id) ?? [];
  // AB 资料决定作品清单，目录补充封面和付费类型，缺行时仍展示作品。
  const catalog = useQuery({
    queryKey: [...authorQueryKey, "history", name, ids, !!githubToken],
    queryFn: () => fetchPublishedAuthorEntries(ids, githubToken),
    enabled: !!githubToken && ids.length > 0,
    retry: false,
    gcTime: 0,
  });
  const entries = new Map(catalog.data?.map((entry) => [entry.id.trim(), entry]));
  // 放大卡片与抽屉共用一次返回操作，切换到抽屉后关闭直接回到列表。
  const [view, setView] = useState<CreationHistoryView>(null);
  const selected = view && resources?.find((resource) => resource.id === view.id);
  const close = () => setView(null);
  useOverlayHistoryDismiss(!!selected, close);
  const paidCount = catalog.data?.filter((entry) => isPaidEntry(entry.paid_type)).length ?? 0;
  const profileError = status && status.state !== "found" && status.state !== "loading"
    ? t(unresolvedReason(status))
    : profile.error?.message;
  const retryQuery = profileError ? profile : catalog;
  return (
    <section className="rounded-lg border border-white/10 bg-white/[0.03] p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <bdi className="break-all text-sm font-medium text-white">{label}</bdi>
        {label !== name && <bdi className="break-all text-xs text-white/45">@{name}</bdi>}
        {resources && (
          <span className="text-xs text-white/60">
            {t("已发布资源")} {resources.length}
            {resources.length > 0 && entries.size === resources.length && (
              <> · {t("免费")} {resources.length - paidCount} {t("/ 付费")} {paidCount}</>
            )}
          </span>
        )}
      </div>
      {profile.isPending && <LoadingIndicator className="py-6" />}
      {(profileError || catalog.error) && (
        <div className="mt-2 flex items-center gap-2 text-xs text-amber-300">
          <span className="break-words">{profileError || t("资源目录加载失败：") + catalog.error?.message}</span>
          <Button size="1" variant="soft" loading={retryQuery.isFetching} onClick={() => void retryQuery.refetch()}>
            {t("重试")}
          </Button>
        </div>
      )}
      {resources && (resources.length ? (
        <ul className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(min(100%,154px),1fr))] gap-3">
          {resources.map((resource, index) => (
            <CreationHistoryCard
              key={resource.id}
              resource={resource}
              entry={entries.get(resource.id)}
              eager={index < 4}
              loadingCatalog={catalog.isLoading}
              expanded={view?.mode === "preview" && view.id === resource.id}
              onView={setView}
            />
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-white/45">{t("暂无已发布的资源")}</p>
      ))}
      <ResourceHistoryDrawer
        target={view?.mode === "history" && selected ? {
          id: selected.id, name: selected.name, owner: entries.get(selected.id)?.repo_owner,
        } : null}
        loadingCatalog={catalog.isLoading}
        reviewer={reviewer}
        onClose={close}
      />
    </section>
  );
}
