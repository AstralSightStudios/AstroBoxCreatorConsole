import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import {
  ArrowRightIcon,
  ArrowSquareOutIcon,
  CaretDownIcon,
  CaretUpIcon,
  CheckCircleIcon,
  ChecksIcon,
  ClockCountdownIcon,
  EyeSlashIcon,
  ListChecksIcon,
  PlayIcon,
  SealCheckIcon,
  StackIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import {
  Badge,
  Button,
  Callout,
  Checkbox,
  Dialog,
  Spinner,
} from "~/components/ScaleAwareThemes";
import { useCcI18n } from "~/i18n/core";
import { useAccountState } from "~/logic/account/store";
import { getGithubReadToken } from "~/logic/account/github-tokens";
import { useProxiedMediaUrl } from "~/logic/media-proxy";
import { MAIN_RESOURCE_BRANCH } from "~/logic/publish/branch";
import type { CatalogEntry } from "~/logic/publish/catalog";
import { buildRawFileUrl } from "~/logic/publish/manifest-loader";
import { formatResourceType } from "~/logic/publish/resource-type";
import {
  formatVisibilityLabel,
  readVisibilityFromTags,
} from "~/logic/publish/visibility";
import { visibleTags } from "~/logic/publish/nsfw";
import { ReviewerApi, type Reviewer } from "~/api/astrobox/reviewer";
import { TextWithLinkHighlights } from "~/components/TextWithLinkHighlights";
import { buildResourceRawUrl } from "../utils";
import type { PrResourcePreview } from "../types";
import {
  approveChildPullRequest,
  canApproveSeriesChild,
  loadChildPrDetail,
  parseReviewSeries,
  useInvalidateSeriesCrossIndex,
  type LoadedChildPrDetail,
  type OpenSubmissionMeta,
  type SeriesCrossIndex,
} from "../series-review";
import { ResourceDownloadsSection } from "./ResourceDownloadsSection";
import { ResourceImagesSection } from "./ResourceImagesSection";
import { RuleCheckPanel } from "./RuleCheckPanel";

function SeriesThumb({ url, fallback }: { url: string; fallback: string }) {
  const resolved = useProxiedMediaUrl(url || undefined);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [url]);
  if (!url || failed) {
    return (
      <div className="grid size-full place-items-center bg-white/5 text-xs font-semibold text-white/40">
        {fallback.slice(0, 1).toUpperCase() || "?"}
      </div>
    );
  }
  return (
    <img
      src={resolved}
      alt={fallback}
      className="size-full object-cover"
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}

function catalogIconUrl(entry: CatalogEntry): string {
  if (!entry.icon) return "";
  return buildRawFileUrl(
    entry.repo_owner,
    entry.repo_name,
    entry.repo_commit_hash || MAIN_RESOURCE_BRANCH,
    entry.icon,
  );
}

function formatPaidLabel(paidType?: string): string {
  const v = (paidType || "").trim().toLowerCase();
  if (v === "force_paid") return "强制付费";
  if (v === "paid") return "付费";
  return "免费";
}

interface ChildQuickReviewDrawerProps {
  meta: OpenSubmissionMeta;
  token: string;
  reviewer?: Reviewer;
  allowDirect?: boolean;
  canQuickApprove: boolean;
  approvedState?: "queued" | "merged";
  approving: boolean;
  onQuickApprove: () => void;
  onOpenFullPr: () => void;
}

function ChildQuickReviewDrawer({
  meta,
  token,
  reviewer,
  allowDirect,
  canQuickApprove,
  approvedState,
  approving,
  onQuickApprove,
  onOpenFullPr,
}: ChildQuickReviewDrawerProps) {
  const { t } = useCcI18n();
  const [detail, setDetail] = useState<LoadedChildPrDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [subTab, setSubTab] = useState<"overview" | "checks">("overview");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    void loadChildPrDetail(meta.pull, token)
      .then((res) => {
        if (!cancelled) setDetail(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [meta.pull, token]);

  const preview = detail?.previews[0];
  const tags = useMemo(() => {
    if (!preview) return [];
    return visibleTags(
      (preview.entry.tags || "")
        .split(";")
        .map((s) => s.trim())
        .filter(Boolean),
    );
  }, [preview]);

  return (
    <div className="mt-2.5 flex flex-col gap-3 rounded-xl border border-sky-400/20 bg-black/35 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSubTab("overview")}
            className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
              subTab === "overview"
                ? "bg-white/15 text-white"
                : "text-white/55 hover:bg-white/8 hover:text-white"
            }`}
          >
            {t("seriesReview.quickTabOverview")}
          </button>
          <button
            type="button"
            onClick={() => setSubTab("checks")}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition ${
              subTab === "checks"
                ? "bg-white/15 text-white"
                : "text-white/55 hover:bg-white/8 hover:text-white"
            }`}
          >
            <SealCheckIcon size={13} weight="duotone" />
            {t("seriesReview.quickTabChecks")}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="1" variant="soft" color="gray" onClick={onOpenFullPr}>
            <ArrowSquareOutIcon size={13} />
            {t("seriesReview.openChildPr")}
          </Button>
          {approvedState ? (
            <Badge color="green" variant="soft">
              <CheckCircleIcon size={12} weight="fill" />
              {approvedState === "merged"
                ? t("seriesReview.childMergedBadge")
                : t("seriesReview.childQueuedBadge")}
            </Badge>
          ) : canQuickApprove ? (
            <Button
              size="1"
              color="green"
              variant="soft"
              disabled={approving || loading}
              onClick={onQuickApprove}
            >
              {approving ? <Spinner size="1" /> : <CheckCircleIcon size={13} weight="fill" />}
              {reviewer
                ? t("seriesReview.approveChildDelegated")
                : allowDirect
                  ? t("seriesReview.approveAndMergeChild")
                  : t("seriesReview.approveChildDelegated")}
            </Button>
          ) : null}
        </div>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 py-4 text-xs text-white/55">
          <Spinner size="1" />
          <span>{t("seriesReview.loadingChildDetail", [meta.pull.number])}</span>
        </div>
      ) : error ? (
        <div className="rounded-lg border border-red-400/25 bg-red-500/10 px-3 py-2 text-xs text-red-200">
          {error}
        </div>
      ) : !detail || !preview ? (
        <div className="text-xs text-white/50">
          {t("seriesReview.childDetailEmpty")}
        </div>
      ) : subTab === "overview" ? (
        <div className="flex flex-col gap-3">
          {preview.manifestError && (
            <div className="rounded-lg border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
              {t("manifest 读取失败：")}
              {preview.manifestError}
            </div>
          )}
          <div className="grid gap-2.5 sm:grid-cols-2">
            <div className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2">
              <div className="text-[11px] text-white/50">{t("资源简介")}</div>
              <TextWithLinkHighlights
                text={preview.manifest?.item?.description || "-"}
                className="mt-1 break-all text-xs leading-relaxed text-white/90"
              />
            </div>
            <div className="flex flex-col gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-white/50">{t("推送流与搜索可见性")}</span>
                <span className="font-medium text-sky-200">
                  {formatVisibilityLabel(meta.visibility)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-white/50">{t("付费类型")}</span>
                <span className="font-medium text-white">
                  {formatPaidLabel(preview.entry.paid_type)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-white/50">{t("资源仓库")}</span>
                <a
                  href={`https://github.com/${preview.entry.repo_owner}/${preview.entry.repo_name}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="truncate text-blue-300 hover:underline"
                >
                  {preview.entry.repo_owner}/{preview.entry.repo_name}
                </a>
              </div>
              {tags.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {tags.map((tag, i) => (
                    <span
                      key={i}
                      className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] text-white/75"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          <ResourceDownloadsSection resource={preview} />
          <ResourceImagesSection resource={preview} enabled />
        </div>
      ) : (
        <RuleCheckPanel
          resources={detail.previews}
          prFiles={detail.files}
          reviewer={reviewer}
          pullNumber={meta.pull.number}
          headSha={meta.pull.head?.sha}
        />
      )}
    </div>
  );
}

export interface SeriesReviewSectionProps {
  resource: PrResourcePreview;
  seriesPrNumber?: number;
  seriesCrossIndex?: SeriesCrossIndex;
  seriesCrossIndexLoading?: boolean;
  reviewer?: Reviewer;
  allowDirect?: boolean;
  auditMode?: boolean;
  onChildPrClosed?: (prNumber: number, meta?: { createMode?: boolean }) => void;
}

export function SeriesReviewSection({
  resource,
  seriesPrNumber,
  seriesCrossIndex,
  seriesCrossIndexLoading,
  reviewer,
  allowDirect,
  auditMode,
  onChildPrClosed,
}: SeriesReviewSectionProps) {
  const { t } = useCcI18n();
  const navigate = useNavigate();
  const accountState = useAccountState();
  const githubToken = useMemo(
    () => getGithubReadToken() || "",
    [accountState],
  );
  const invalidateCrossIndex = useInvalidateSeriesCrossIndex();

  const parsedSeries = useMemo(
    () => parseReviewSeries(resource.manifest),
    [resource.manifest],
  );
  const isStandaloneSeries =
    (resource.manifest?.item?.restype || resource.entry.restype) === "series";
  const dependsOnIds = resource.request?.depends_on_resources ?? [];

  const [expandedPrs, setExpandedPrs] = useState<Set<number>>(() => new Set());
  const [approvingPrs, setApprovingPrs] = useState<Set<number>>(() => new Set());
  const [approvedPrMap, setApprovedPrMap] = useState<
    Record<number, "queued" | "merged">
  >({});
  /** 本次会话中刚直接合入的子资源 ID（小写），在仓库 Action 写完 index_v2.csv 前避免误判为「未找到」。 */
  const [mergedResourceIds, setMergedResourceIds] = useState<Set<string>>(
    () => new Set(),
  );

  // 批量批准确认弹窗状态
  const [batchDialogOpen, setBatchDialogOpen] = useState(false);
  const [batchSelectedPrs, setBatchSelectedPrs] = useState<Set<number>>(
    () => new Set(),
  );
  const [batchHeads, setBatchHeads] = useState<Record<number, string>>({});
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchErrors, setBatchErrors] = useState<Record<number, string>>({});

  const items = parsedSeries?.items ?? [];
  const shouldRender = isStandaloneSeries;

  const canQuickApprove = useMemo(() => {
    if (auditMode) return false;
    if (reviewer) {
      return reviewer.level === "regular" || reviewer.level === "leader";
    }
    return Boolean(allowDirect);
  }, [allowDirect, auditMode, reviewer]);

  const resolvedMembers = useMemo(() => {
    const selfIdLower = (
      resource.manifest?.item?.id || resource.entry.id || ""
    )
      .trim()
      .toLowerCase();

    return items.map((item) => {
      const key = item.resourceId.trim().toLowerCase();
      const isSelf = Boolean(selfIdLower && key === selfIdLower);
      const published = seriesCrossIndex?.publishedCatalogById.get(key);
      const openMeta = seriesCrossIndex?.openByResourceId.get(key);
      const customImageUrl = item.image
        ? buildResourceRawUrl(resource.entry, resource.ref, item.image)
        : "";
      const fallbackIconUrl = openMeta
        ? openMeta.iconUrl
        : published
          ? catalogIconUrl(published)
          : isSelf
            ? resource.iconUrl
            : "";
      const visibility = openMeta
        ? openMeta.visibility
        : published
          ? readVisibilityFromTags(
              (published.tags || "")
                .split(";")
                .map((s) => s.trim())
                .filter(Boolean),
            )
          : "public";

      const status: "self" | "in_review" | "published" | "merged_syncing" | "missing" =
        isSelf
          ? "self"
          : openMeta
            ? "in_review"
            : published
              ? "published"
              : mergedResourceIds.has(key)
                ? "merged_syncing"
                : "missing";

      return {
        item,
        isSelf,
        published,
        openMeta,
        status,
        visibility,
        thumbUrl: customImageUrl || fallbackIconUrl,
        hasCustomImage: Boolean(customImageUrl),
        displayName:
          item.label ||
          openMeta?.entry.name ||
          published?.name ||
          (isSelf ? resource.manifest?.item?.name || resource.entry.name : "") ||
          item.resourceId,
        originalName: openMeta?.entry.name || published?.name || "",
        restype:
          openMeta?.entry.restype ||
          published?.restype ||
          (isSelf ? resource.entry.restype : ""),
        paidType:
          openMeta?.entry.paid_type ??
          published?.paid_type ??
          (isSelf ? resource.entry.paid_type : ""),
        deviceCount: (
          openMeta?.entry.devices ||
          published?.devices ||
          ""
        )
          .split(";")
          .filter(Boolean).length,
      };
    });
  }, [items, mergedResourceIds, resource, seriesCrossIndex]);

  const pendingChildMetas = useMemo(() => {
    const seen = new Set<number>();
    const list: OpenSubmissionMeta[] = [];
    for (const m of resolvedMembers) {
      if (m.openMeta && !seen.has(m.openMeta.pull.number)) {
        seen.add(m.openMeta.pull.number);
        list.push(m.openMeta);
      }
    }
    return list;
  }, [resolvedMembers]);

  const parent = seriesPrNumber ? seriesCrossIndex?.openByPrNumber.get(seriesPrNumber) : undefined;
  const members = items.map(item => item.resourceId);
  const eligible = (meta: OpenSubmissionMeta) => Boolean(canQuickApprove && parent &&
    parent.entry.id === resource.entry.id &&
    parent.entry.repo_commit_hash === resource.entry.repo_commit_hash &&
    !seriesCrossIndex?.publishedCatalogById.has(meta.entry.id.toLowerCase()) &&
    canApproveSeriesChild(parent, meta, members));
  const unapprovedPendingMetas = pendingChildMetas.filter(m => eligible(m) && !approvedPrMap[m.pull.number]);

  const publishedCount = resolvedMembers.filter(
    (m) => m.status === "published",
  ).length;
  const missingCount = resolvedMembers.filter(
    (m) => m.status === "missing",
  ).length;

  const seriesDisplayTitle =
    parsedSeries?.title ||
    resource.manifest?.item?.name ||
    resource.entry.name ||
    resource.entry.id;

  const openChildPrPage = useCallback(
    (childPrNumber: number) => {
      const params = new URLSearchParams({ pr: String(childPrNumber) });
      if (seriesPrNumber) {
        params.set("fromSeriesPr", String(seriesPrNumber));
        params.set("fromSeriesName", seriesDisplayTitle);
      }
      navigate(`/resreview/detail?${params.toString()}`);
    },
    [navigate, seriesDisplayTitle, seriesPrNumber],
  );

  const toggleExpand = (prNumber: number) => {
    setExpandedPrs((prev) => {
      const next = new Set(prev);
      if (next.has(prNumber)) next.delete(prNumber);
      else next.add(prNumber);
      return next;
    });
  };

  const allPendingExpanded =
    pendingChildMetas.length > 0 &&
    pendingChildMetas.every((m) => expandedPrs.has(m.pull.number));

  const toggleExpandAll = () => {
    if (allPendingExpanded) {
      setExpandedPrs(new Set());
    } else {
      setExpandedPrs(new Set(pendingChildMetas.map((m) => m.pull.number)));
    }
  };

  const handleQuickApproveOne = async (meta: OpenSubmissionMeta) => {
    const prNum = meta.pull.number;
    if (!parent || !eligible(meta) || approvingPrs.has(prNum) || approvedPrMap[prNum]) return;
    setApprovingPrs((prev) => new Set(prev).add(prNum));
    try {
      const res = await approveChildPullRequest({
        parent, child: meta, members,
        reviewer,
        allowDirect,
        currentGithubLogin: accountState.github?.username,
      });
      setApprovedPrMap((prev) => ({ ...prev, [prNum]: res.kind }));
      if (res.kind === "merged") {
        setMergedResourceIds((prev) =>
          new Set(prev).add(meta.entry.id.trim().toLowerCase()),
        );
        toast.success(
          t("seriesReview.childMergedToast", [prNum, meta.entry.name || meta.entry.id]),
        );
        onChildPrClosed?.(prNum, { createMode: meta.request.mode === "create" });
      } else {
        toast.success(
          t("seriesReview.childQueuedToast", [prNum, meta.entry.name || meta.entry.id]),
          {
            action: {
              label: t("撤回"),
              onClick: () => {
                void ReviewerApi.withdraw(
                  prNum,
                  meta.pull.head.sha,
                  res.receiptId,
                )
                  .then(() => {
                    setApprovedPrMap((prev) => {
                      const copy = { ...prev };
                      delete copy[prNum];
                      return copy;
                    });
                    toast.success(`#${prNum} 已撤回`);
                    invalidateCrossIndex(prNum);
                  })
                  .catch((err: Error) => toast.error(err.message));
              },
            },
          },
        );
      }
      invalidateCrossIndex(prNum);
    } catch (err) {
      toast.error(
        `PR #${prNum}：${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setApprovingPrs((prev) => {
        const next = new Set(prev);
        next.delete(prNum);
        return next;
      });
    }
  };

  const openBatchDialog = () => {
    setBatchErrors({});
    if (!parent) return;
    setBatchHeads(Object.fromEntries([parent, ...unapprovedPendingMetas].map(m => [m.pull.number, m.pull.head.sha])));
    setBatchSelectedPrs(new Set());
    setBatchDialogOpen(true);
  };

  const handleRunBatchApprove = async () => {
    const targets = unapprovedPendingMetas.filter((m) =>
      batchSelectedPrs.has(m.pull.number),
    );
    if (!parent || targets.length === 0) return;
    if ([parent, ...targets].some(m => batchHeads[m.pull.number] !== m.pull.head.sha)) {
      toast.error(t("子型号已更新，请重新审核"));
      setBatchDialogOpen(false);
      return;
    }
    setBatchRunning(true);
    setBatchErrors({});
    let succeeded = 0;
    const errors: Record<number, string> = {};

    for (const meta of targets) {
      const prNum = meta.pull.number;
      setApprovingPrs((prev) => new Set(prev).add(prNum));
      try {
        const res = await approveChildPullRequest({
          parent, child: meta, members,
          reviewer,
          allowDirect,
          currentGithubLogin: accountState.github?.username,
        });
        setApprovedPrMap((prev) => ({ ...prev, [prNum]: res.kind }));
        if (res.kind === "merged") {
          setMergedResourceIds((prev) =>
            new Set(prev).add(meta.entry.id.trim().toLowerCase()),
          );
          onChildPrClosed?.(prNum, { createMode: meta.request.mode === "create" });
        }
        succeeded += 1;
      } catch (err) {
        errors[prNum] = err instanceof Error ? err.message : String(err);
      } finally {
        setApprovingPrs((prev) => {
          const next = new Set(prev);
          next.delete(prNum);
          return next;
        });
      }
    }

    setBatchRunning(false);
    setBatchErrors(errors);
    invalidateCrossIndex();

    const failedCount = Object.keys(errors).length;
    if (failedCount === 0) {
      toast.success(t("seriesReview.batchApproveSuccess", [succeeded]));
      setBatchDialogOpen(false);
    } else {
      toast.warning(
        t("seriesReview.batchApprovePartial", [succeeded, failedCount]),
      );
    }
  };

  if (!shouldRender) return null;

  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-xl border border-indigo-400/25 bg-indigo-500/[0.06] p-3.5">
      {/* Header & Summary */}
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <StackIcon size={17} weight="duotone" className="shrink-0 text-indigo-300" />
            <span className="text-sm font-semibold text-white">
              {isStandaloneSeries
                ? t("seriesReview.standaloneTitle")
                : t("seriesReview.attachedTitle")}
            </span>
            <Badge color="indigo" variant="soft">
              {t("seriesReview.memberCount", [items.length])}
            </Badge>
            {publishedCount > 0 && (
              <Badge color="green" variant="soft">
                {t("seriesReview.publishedCount", [publishedCount])}
              </Badge>
            )}
            {pendingChildMetas.length > 0 && (
              <Badge color="amber" variant="soft">
                {t("seriesReview.inReviewCount", [pendingChildMetas.length])}
              </Badge>
            )}
            {!seriesCrossIndexLoading && missingCount > 0 && (
              <Badge color="red" variant="soft">
                {t("seriesReview.missingCount", [missingCount])}
              </Badge>
            )}
            {seriesCrossIndexLoading && (
              <span className="inline-flex items-center gap-1 text-[11px] text-white/50">
                <Spinner size="1" />
                {t("seriesReview.resolvingMembers")}
              </span>
            )}
          </div>
          {parsedSeries?.title && (
            <div className="mt-1 text-xs font-medium text-white/90">
              {t("seriesReview.displayTitleLabel")}：{parsedSeries.title}
            </div>
          )}
          {parsedSeries?.description && (
            <p className="mt-0.5 text-xs leading-relaxed text-white/65">
              {parsedSeries.description}
            </p>
          )}
          {(parsedSeries?.bundleTitle || parsedSeries?.bundleDescription) && (
            <div className="mt-1.5 rounded-lg border border-emerald-400/20 bg-emerald-500/[0.07] px-2.5 py-1.5 text-xs text-emerald-100/90">
              <span className="font-medium">
                {t("seriesReview.bundleCopyLabel")}：
              </span>
              {[parsedSeries.bundleTitle, parsedSeries.bundleDescription]
                .filter(Boolean)
                .join(" — ")}
            </div>
          )}
        </div>

        {/* Co-Review Fast Toolbar */}
        {pendingChildMetas.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="1"
              variant="soft"
              color="blue"
              onClick={toggleExpandAll}
            >
              <ListChecksIcon size={14} />
              {allPendingExpanded
                ? t("seriesReview.collapseAllChildren")
                : t("seriesReview.expandAllChildren", [pendingChildMetas.length])}
            </Button>
            <Button
              size="1"
              variant="soft"
              color="indigo"
              onClick={() => openChildPrPage(pendingChildMetas[0].pull.number)}
            >
              <PlayIcon size={13} weight="fill" />
              {t("seriesReview.reviewSequentially")}
            </Button>
            {canQuickApprove && unapprovedPendingMetas.length > 0 && (
              <Button
                size="1"
                variant="soft"
                color="green"
                onClick={openBatchDialog}
              >
                <ChecksIcon size={14} weight="bold" />
                {t("seriesReview.batchApproveAction", [
                  unapprovedPendingMetas.length,
                ])}
              </Button>
            )}
          </div>
        )}
      </div>

      {/* Dependency Gate Notice */}
      {dependsOnIds.length > 0 && (
        <Callout.Root
          color={pendingChildMetas.length > 0 || missingCount > 0 ? "amber" : "blue"}
          variant="surface"
          size="1"
        >
          <Callout.Icon>
            <ClockCountdownIcon size={15} />
          </Callout.Icon>
          <Callout.Text className="text-xs leading-relaxed">
            {pendingChildMetas.length > 0
              ? t("seriesReview.coReviewHintWithPending", [
                  pendingChildMetas.length,
                ])
              : t("seriesReview.dependencyGateReadyHint", [dependsOnIds.length])}
          </Callout.Text>
        </Callout.Root>
      )}

      {!seriesCrossIndexLoading && missingCount > 0 && (
        <Callout.Root color="red" variant="surface" size="1">
          <Callout.Icon>
            <WarningCircleIcon size={15} />
          </Callout.Icon>
          <Callout.Text className="text-xs leading-relaxed">
            {t("seriesReview.missingMembersWarning", [missingCount])}
          </Callout.Text>
        </Callout.Root>
      )}

      {/* Member Models List */}
      <div className="flex flex-col gap-2">
        {resolvedMembers.map((m, idx) => {
          const childPrNum = m.openMeta?.pull.number;
          const isExpanded =
            childPrNum !== undefined && expandedPrs.has(childPrNum);
          const isApproving =
            childPrNum !== undefined && approvingPrs.has(childPrNum);
          const approvedState =
            childPrNum !== undefined ? approvedPrMap[childPrNum] : undefined;

          return (
            <div
              key={`${m.item.resourceId}-${idx}`}
              className="flex flex-col rounded-xl border border-white/10 bg-black/25 p-2.5"
            >
              <div className="flex flex-wrap items-center gap-3">
                {/* 1:1 Model Image or Resource Icon */}
                <div className="relative size-12 shrink-0 overflow-hidden rounded-xl border border-white/15 bg-black/30">
                  <SeriesThumb url={m.thumbUrl} fallback={m.displayName} />
                </div>

                {/* Metadata */}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-sm font-semibold text-white">
                      {m.displayName}
                    </span>
                    {m.originalName && m.originalName !== m.displayName && (
                      <span className="truncate text-xs text-white/45">
                        ({m.originalName})
                      </span>
                    )}
                    {m.restype && (
                      <Badge color="gray" variant="soft" size="1">
                        {formatResourceType(m.restype)}
                      </Badge>
                    )}
                    {m.visibility === "hidden" && (
                      <Badge color="purple" variant="soft" size="1">
                        <EyeSlashIcon size={11} />
                        {t("完全隐藏")}
                      </Badge>
                    )}
                    {m.visibility === "searchable" && (
                      <Badge color="amber" variant="soft" size="1">
                        {t("仅可搜索")}
                      </Badge>
                    )}
                    <Badge
                      color={m.hasCustomImage ? "cyan" : "gray"}
                      variant="soft"
                      size="1"
                    >
                      {m.hasCustomImage
                        ? t("seriesReview.customModelImage")
                        : t("seriesReview.iconFallbackImage")}
                    </Badge>
                    {m.status === "published" && (
                      <Badge color="green" variant="soft" size="1">
                        <CheckCircleIcon size={11} weight="fill" />
                        {t("seriesReview.statusPublished")}
                      </Badge>
                    )}
                    {m.status === "merged_syncing" && (
                      <Badge color="green" variant="soft" size="1">
                        <CheckCircleIcon size={11} weight="fill" />
                        {t("seriesReview.childMergedBadge")}
                      </Badge>
                    )}
                    {m.status === "in_review" && childPrNum !== undefined && (
                      <Badge
                        color={approvedState ? "green" : "amber"}
                        variant="soft"
                        size="1"
                      >
                        {approvedState
                          ? approvedState === "merged"
                            ? t("seriesReview.childMergedBadge")
                            : t("seriesReview.childQueuedBadge")
                          : t("seriesReview.statusInReview", [childPrNum])}
                      </Badge>
                    )}
                    {m.status === "self" && (
                      <Badge color="blue" variant="soft" size="1">
                        {t("seriesReview.statusSelf")}
                      </Badge>
                    )}
                    {m.status === "missing" && !seriesCrossIndexLoading && (
                      <Badge color="red" variant="soft" size="1">
                        {t("seriesReview.statusMissing")}
                      </Badge>
                    )}
                  </div>

                  <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-white/50">
                    <span className="font-mono">{m.item.resourceId}</span>
                    {m.item.subtitle && (
                      <span className="text-white/70">· {m.item.subtitle}</span>
                    )}
                    {m.paidType !== undefined && (
                      <span>· {formatPaidLabel(m.paidType)}</span>
                    )}
                    {m.deviceCount > 0 && (
                      <span>
                        · {t("seriesReview.deviceCount", [m.deviceCount])}
                      </span>
                    )}
                  </div>
                </div>

                {/* Actions */}
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  {m.status === "in_review" && m.openMeta && (
                    <>
                      <Button
                        size="1"
                        variant="soft"
                        color="blue"
                        onClick={() => toggleExpand(m.openMeta!.pull.number)}
                      >
                        {isExpanded ? (
                          <CaretUpIcon size={13} />
                        ) : (
                          <CaretDownIcon size={13} />
                        )}
                        {isExpanded
                          ? t("seriesReview.hideQuickReview")
                          : t("seriesReview.quickReviewAction")}
                      </Button>
                      <Button
                        size="1"
                        variant="soft"
                        color="gray"
                        onClick={() => openChildPrPage(m.openMeta!.pull.number)}
                      >
                        <span>PR #{m.openMeta.pull.number}</span>
                        <ArrowRightIcon size={12} />
                      </Button>
                      {eligible(m.openMeta) && !approvedState && (
                        <Button
                          size="1"
                          variant="soft"
                          color="green"
                          disabled={isApproving}
                          onClick={() => void handleQuickApproveOne(m.openMeta!)}
                        >
                          {isApproving ? (
                            <Spinner size="1" />
                          ) : (
                            <CheckCircleIcon size={13} weight="fill" />
                          )}
                          {reviewer
                            ? t("seriesReview.approveShort")
                            : t("seriesReview.approveAndMergeShort")}
                        </Button>
                      )}
                    </>
                  )}
                  {m.status === "published" && m.published && (
                    <a
                      href={`https://github.com/${m.published.repo_owner}/${m.published.repo_name}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-2 py-1 text-xs text-blue-300 transition hover:bg-white/10"
                    >
                      <span>
                        {m.published.repo_owner}/{m.published.repo_name}
                      </span>
                      <ArrowSquareOutIcon size={12} />
                    </a>
                  )}
                </div>
              </div>

              {/* Inline Expanded Quick-Review Drawer */}
              {isExpanded && m.openMeta && (
                <ChildQuickReviewDrawer
                  meta={m.openMeta}
                  token={githubToken}
                  reviewer={reviewer}
                  allowDirect={allowDirect}
                  canQuickApprove={eligible(m.openMeta)}
                  approvedState={approvedState}
                  approving={isApproving}
                  onQuickApprove={() => void handleQuickApproveOne(m.openMeta!)}
                  onOpenFullPr={() => openChildPrPage(m.openMeta!.pull.number)}
                />
              )}
            </div>
          );
        })}
      </div>

      {/* Batch Approve Confirmation Dialog */}
      <Dialog.Root open={batchDialogOpen} onOpenChange={setBatchDialogOpen}>
        <Dialog.Content className="max-w-[540px]">
          <Dialog.Title>{t("seriesReview.batchDialogTitle")}</Dialog.Title>
          <Dialog.Description size="2" className="text-white/65">
            {reviewer
              ? t("seriesReview.batchDialogDescDelegated")
              : t("seriesReview.batchDialogDescDirect")}
          </Dialog.Description>

          <div className="mt-3 flex flex-col gap-2">
            {unapprovedPendingMetas.map((meta) => {
              const prNum = meta.pull.number;
              const checked = batchSelectedPrs.has(prNum);
              const errText = batchErrors[prNum];
              return (
                <label
                  key={prNum}
                  className="flex cursor-pointer flex-col gap-1 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2.5"
                >
                  <div className="flex items-center gap-2.5">
                    <Checkbox
                      checked={checked}
                      disabled={batchRunning}
                      onCheckedChange={(val) => {
                        setBatchSelectedPrs((prev) => {
                          const next = new Set(prev);
                          if (val) next.add(prNum);
                          else next.delete(prNum);
                          return next;
                        });
                      }}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-white">
                        <span className="truncate">
                          {meta.entry.name || meta.entry.id}
                        </span>
                        <Badge color="amber" variant="soft" size="1">
                          PR #{prNum}
                        </Badge>
                        <Badge color="gray" variant="soft" size="1">
                          {formatResourceType(meta.entry.restype)}
                        </Badge>
                        {meta.visibility === "hidden" && (
                          <Badge color="purple" variant="soft" size="1">
                            {t("完全隐藏")}
                          </Badge>
                        )}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-white/45">
                        {meta.entry.id} · {meta.pull.user?.login} · {meta.pull.head.sha.slice(0, 7)}
                      </div>
                    </div>
                  </div>
                  {errText && (
                    <div className="pl-6 text-xs text-red-300">{errText}</div>
                  )}
                </label>
              );
            })}
          </div>

          <div className="mt-4 flex justify-end gap-2">
            <Dialog.Close>
              <Button variant="soft" color="gray" disabled={batchRunning}>
                {t("取消")}
              </Button>
            </Dialog.Close>
            <Button
              color="green"
              disabled={batchRunning || batchSelectedPrs.size === 0}
              onClick={() => void handleRunBatchApprove()}
            >
              {batchRunning ? <Spinner size="1" /> : <ChecksIcon size={15} />}
              {t("seriesReview.batchDialogConfirm", [batchSelectedPrs.size])}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Root>
    </div>
  );
}
