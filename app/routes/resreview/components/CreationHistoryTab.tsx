import { useQueries } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { ClockCounterClockwise, X } from "@phosphor-icons/react";
import FloatingDrawer from "~/components/drawer/FloatingDrawer";
import { BackToTopButton } from "./BackToTopButton";
import type { Reviewer } from "~/api/astrobox/reviewer";
import { Button } from "~/components/ScaleAwareThemes";
import { useCcI18n } from "~/i18n/core";
import { useOverlayHistoryDismiss } from "~/logic/ui/overlay-history";
import { authorLabel, authorQueryKey, resolveAuthorProStatuses } from "../owner-pro";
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

type HistoryProps = HistoryAccess & {
  resources: PrResourcePreview[];
  loadingDetail: boolean;
  reviewer?: Reviewer;
};

// Keep the profile and catalog queries alive while the drawer is closed.
// The cards and their images mount only when the user opens the history.
function useCreationData({ resources, astroboxToken, githubToken }: HistoryProps) {
  const authors = Array.from(new Set(resources.map(resource =>
    pickRatioAuthorName(resource.manifest?.item?.author)?.trim(),
  ).filter((name): name is string => !!name)));
  const profiles = useQueries({
    queries: authors.map(name => ({
      queryKey: [...authorQueryKey, !!astroboxToken, [name]],
      queryFn: () => resolveAuthorProStatuses([name], astroboxToken),
      gcTime: 0,
      retry: false,
    })),
  });
  const catalogs = useQueries({
    queries: authors.map((name, index) => {
      const status = profiles[index].data?.[name];
      const ids = status?.state === "found" ? status.user.resources?.map(r => r.id) ?? [] : [];
      return {
        queryKey: [...authorQueryKey, "history", name, ids, !!githubToken],
        queryFn: () => fetchPublishedAuthorEntries(ids, githubToken),
        enabled: !!githubToken && ids.length > 0,
        retry: false,
        gcTime: 0,
      };
    }),
  });
  return authors.map((name, index) => ({ name, profile: profiles[index], catalog: catalogs[index] }));
}

type AuthorData = ReturnType<typeof useCreationData>[number];

export function CreationHistoryTab(props: HistoryProps & { drawer?: boolean }) {
  const { t } = useCcI18n();
  const authors = useCreationData(props);
  const [open, setOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);
  const content = <CreationHistoryContent {...props} authors={authors} />;
  if (!props.drawer) return content;
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-sky-500/10 px-2.5 text-xs font-medium text-sky-300 hover:bg-sky-500/20"
      >
        <ClockCounterClockwise size={14} weight="duotone" />
        {t("创作历史")}
      </button>
      <FloatingDrawer open={open} onClose={close} title={t("创作历史")} maxWidth={900}>
        <header className="flex items-center gap-2 px-5 py-3">
          <ClockCounterClockwise size={20} />
          <h2 className="flex-1 font-semibold">{t("创作历史")}</h2>
          <Button size="2" variant="ghost" color="gray" aria-label={t("关闭")} onClick={close}>
            <X size={18} />
          </Button>
        </header>
        <div ref={scrollRef} data-vaul-no-drag className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain px-4 pb-[max(1rem,var(--ui-safe-area-bottom))]">
          {content}
        </div>
        <BackToTopButton scrollRef={scrollRef} />
      </FloatingDrawer>
    </>
  );
}

function CreationHistoryContent({ resources, loadingDetail, reviewer, authors }: HistoryProps & { authors: AuthorData[] }) {
  const { t } = useCcI18n();
  if (!authors.length) {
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
      {authors.map(author => <AuthorHistory key={author.name} reviewer={reviewer} {...author} />)}
    </div>
  );
}

function AuthorHistory({ name, profile, catalog, reviewer }: AuthorData & { reviewer?: Reviewer }) {
  const { t } = useCcI18n();
  const status = profile.data?.[name];
  const label = authorLabel(name, status);
  const resources = status?.state === "found" ? status.user.resources : undefined;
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
