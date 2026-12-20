import { useMemo } from "react";
import { useNavigate, useSearchParams } from "react-router";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowSquareOutIcon,
  EyeSlashIcon,
  StackIcon,
} from "@phosphor-icons/react";
import { Badge, Button } from "~/components/ScaleAwareThemes";
import { useCcI18n } from "~/i18n/core";
import { readVisibilityFromTags } from "~/logic/publish/visibility";
import type { PrResourcePreview } from "../types";
import type {
  OpenSeriesRef,
  PublishedSeriesRef,
  SeriesCrossIndex,
} from "../series-review";

export interface ResourceParentSeriesBannerProps {
  currentPrNumber?: number;
  resources: PrResourcePreview[];
  seriesCrossIndex?: SeriesCrossIndex;
}

export function ResourceParentSeriesBanner({
  currentPrNumber,
  resources,
  seriesCrossIndex,
}: ResourceParentSeriesBannerProps) {
  const { t } = useCcI18n();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const fromSeriesPrRaw = searchParams.get("fromSeriesPr");
  const fromSeriesPr = fromSeriesPrRaw ? Number(fromSeriesPrRaw) : NaN;
  const validFromSeriesPr =
    Number.isInteger(fromSeriesPr) && fromSeriesPr > 0 ? fromSeriesPr : null;
  const fromSeriesNameParam = searchParams.get("fromSeriesName")?.trim() || "";

  // 当审核员从某个系列 PR 跳入子型号连审时，解析该系列下全部待审子 PR 顺序
  const sequenceNav = useMemo(() => {
    if (!validFromSeriesPr || !currentPrNumber) return null;
    const parentMeta = seriesCrossIndex?.openByPrNumber.get(validFromSeriesPr);
    const parentName =
      fromSeriesNameParam ||
      parentMeta?.entry.name ||
      `PR #${validFromSeriesPr}`;

    const siblingPrs: Array<{ prNumber: number; name: string }> = [];
    if (parentMeta && seriesCrossIndex) {
      const seen = new Set<number>();
      for (const memberId of parentMeta.seriesMemberIds) {
        const child = seriesCrossIndex.openByResourceId.get(
          memberId.trim().toLowerCase(),
        );
        if (!child || seen.has(child.pull.number)) continue;
        seen.add(child.pull.number);
        siblingPrs.push({
          prNumber: child.pull.number,
          name: child.entry.name || child.entry.id,
        });
      }
    }

    const currentIdx = siblingPrs.findIndex(
      (item) => item.prNumber === currentPrNumber,
    );
    const prevPr = currentIdx > 0 ? siblingPrs[currentIdx - 1] : null;
    const nextPr =
      currentIdx >= 0 && currentIdx < siblingPrs.length - 1
        ? siblingPrs[currentIdx + 1]
        : null;

    return {
      parentPr: validFromSeriesPr,
      parentName,
      total: siblingPrs.length,
      currentIndex: currentIdx,
      prevPr,
      nextPr,
    };
  }, [
    currentPrNumber,
    fromSeriesNameParam,
    seriesCrossIndex,
    validFromSeriesPr,
  ]);

  // 自动反查当前 PR 资源是否属于任何审核中或已上架的系列
  const belongingSeries = useMemo(() => {
    if (!seriesCrossIndex || resources.length === 0) {
      return {
        openSeries: [] as OpenSeriesRef[],
        publishedSeries: [] as PublishedSeriesRef[],
        isUnlistedResource: false,
      };
    }

    const openMap = new Map<number, OpenSeriesRef>();
    const publishedMap = new Map<string, PublishedSeriesRef>();
    let isUnlistedResource = false;

    for (const r of resources) {
      if ((r.manifest?.item?.restype || r.entry.restype) === "series") {
        continue;
      }
      const tags = (r.entry.tags || "")
        .split(";")
        .map((s) => s.trim())
        .filter(Boolean);
      if (readVisibilityFromTags(tags) !== "public") {
        isUnlistedResource = true;
      }

      const candidateIds = [r.manifest?.item?.id, r.entry.id, r.originalId]
        .map((v) => v?.trim().toLowerCase())
        .filter((v): v is string => Boolean(v));

      for (const idKey of candidateIds) {
        for (const ref of seriesCrossIndex.openSeriesByChildId.get(idKey) ?? []) {
          if (ref.prNumber === currentPrNumber) continue;
          if (!openMap.has(ref.prNumber)) {
            openMap.set(ref.prNumber, ref);
          }
        }
        for (const ref of seriesCrossIndex.publishedSeriesByChildId.get(idKey) ??
          []) {
          if (!publishedMap.has(ref.entry.id)) {
            publishedMap.set(ref.entry.id, ref);
          }
        }
      }
    }

    return {
      openSeries: Array.from(openMap.values()),
      publishedSeries: Array.from(publishedMap.values()),
      isUnlistedResource,
    };
  }, [currentPrNumber, resources, seriesCrossIndex]);

  const navigateToSibling = (prNumber: number) => {
    const params = new URLSearchParams({ pr: String(prNumber) });
    if (sequenceNav) {
      params.set("fromSeriesPr", String(sequenceNav.parentPr));
      params.set("fromSeriesName", sequenceNav.parentName);
    }
    navigate(`/resreview/detail?${params.toString()}`);
  };

  const hasBelonging =
    belongingSeries.openSeries.length > 0 ||
    belongingSeries.publishedSeries.length > 0;

  if (!sequenceNav && !hasBelonging) return null;

  return (
    <div className="flex flex-col gap-2">
      {/* 1. 从系列 PR 跳转进入时的联动连审导航条 */}
      {sequenceNav && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-indigo-400/30 bg-indigo-500/12 px-3.5 py-2.5 text-xs text-indigo-100">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <StackIcon size={16} weight="duotone" className="shrink-0 text-indigo-300" />
            <span className="font-medium text-white">
              {t("seriesReview.coReviewNavTitle", [
                sequenceNav.parentName,
                sequenceNav.parentPr,
              ])}
            </span>
            {sequenceNav.total > 0 && sequenceNav.currentIndex >= 0 && (
              <Badge color="indigo" variant="soft" size="1">
                {t("seriesReview.coReviewProgress", [
                  sequenceNav.currentIndex + 1,
                  sequenceNav.total,
                ])}
              </Badge>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {sequenceNav.prevPr && (
              <Button
                size="1"
                variant="soft"
                color="gray"
                onClick={() => navigateToSibling(sequenceNav.prevPr!.prNumber)}
              >
                <ArrowLeftIcon size={12} />
                {t("seriesReview.prevChild")}
              </Button>
            )}
            {sequenceNav.nextPr && (
              <Button
                size="1"
                variant="soft"
                color="blue"
                onClick={() => navigateToSibling(sequenceNav.nextPr!.prNumber)}
              >
                {t("seriesReview.nextChild")}
                <ArrowRightIcon size={12} />
              </Button>
            )}
            <Button
              size="1"
              variant="soft"
              color="indigo"
              onClick={() =>
                navigate(`/resreview/detail?pr=${sequenceNav.parentPr}`)
              }
            >
              <ArrowLeftIcon size={12} />
              {t("seriesReview.backToParentSeries", [sequenceNav.parentPr])}
            </Button>
          </div>
        </div>
      )}

      {/* 2. 反向发现：该资源属于哪些系列（对隐藏资源尤为重要） */}
      {hasBelonging && (
        <div className="flex flex-col gap-2 rounded-[12px] border border-purple-400/25 bg-purple-500/[0.09] px-3.5 py-2.5 text-xs text-purple-100">
          <div className="flex flex-wrap items-center gap-2">
            <StackIcon size={15} weight="duotone" className="shrink-0 text-purple-300" />
            <span className="font-semibold text-white">
              {belongingSeries.isUnlistedResource
                ? t("seriesReview.hiddenBelongsTitle")
                : t("seriesReview.belongsTitle")}
            </span>
            {belongingSeries.isUnlistedResource && (
              <Badge color="purple" variant="soft" size="1">
                <EyeSlashIcon size={11} />
                {t("seriesReview.hiddenChildHintBadge")}
              </Badge>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            {belongingSeries.openSeries.map((ref) => (
              <div
                key={`open-series-${ref.prNumber}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-black/25 px-3 py-2"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="truncate font-medium text-white">
                    {ref.seriesName}
                  </span>
                  <Badge color="amber" variant="soft" size="1">
                    {t("seriesReview.parentInReviewBadge", [ref.prNumber])}
                  </Badge>
                  <Badge color="indigo" variant="soft" size="1">
                    {t("seriesReview.memberCount", [ref.memberIds.length])}
                  </Badge>
                  <span className="font-mono text-[11px] text-white/45">
                    {ref.seriesId}
                  </span>
                </div>
                <Button
                  size="1"
                  variant="soft"
                  color="indigo"
                  onClick={() => navigate(`/resreview/detail?pr=${ref.prNumber}`)}
                >
                  <span>{t("seriesReview.jumpToParentSeriesPr", [ref.prNumber])}</span>
                  <ArrowRightIcon size={12} />
                </Button>
              </div>
            ))}

            {belongingSeries.publishedSeries.map((ref) => (
              <div
                key={`pub-series-${ref.entry.id}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-black/25 px-3 py-2"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="truncate font-medium text-white">
                    {ref.seriesTitle}
                  </span>
                  <Badge color="green" variant="soft" size="1">
                    {t("seriesReview.parentPublishedBadge")}
                  </Badge>
                  <Badge color="indigo" variant="soft" size="1">
                    {t("seriesReview.memberCount", [ref.memberIds.length])}
                  </Badge>
                  <span className="font-mono text-[11px] text-white/45">
                    {ref.entry.id}
                  </span>
                </div>
                <a
                  href={ref.repoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.06] px-2.5 py-1 text-xs text-blue-300 transition hover:bg-white/10"
                >
                  <span>{t("seriesReview.openPublishedSeriesRepo")}</span>
                  <ArrowSquareOutIcon size={12} />
                </a>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
