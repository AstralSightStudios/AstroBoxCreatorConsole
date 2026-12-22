import { useCcI18n, ccT } from "~/i18n/core";
import { useEffect, useState, useMemo } from "react";
import { useNavigate } from "react-router";
import { useAccountState } from "~/logic/account/store";
import { getGithubReadToken } from "~/logic/account/github-tokens";
import { AstroboxLinkIcon } from "~/components/phosphor-icon";
import { formatResourceType } from "~/logic/publish/resource-type";
import { TextWithLinkHighlights } from "~/components/TextWithLinkHighlights";
import {
  authorLabel,
  useReviewAuthors,
  hasCreatorPro,
  vipTierLabel,
  type AuthorProStatus,
} from "../owner-pro";
import { EyeSlash } from "@phosphor-icons/react";
import { hasClearNsfwCover, inspectNsfw, visibleTags } from "~/logic/publish/nsfw";
import { formatVisibilityLabel, inspectVisibility } from "~/logic/publish/visibility";
import { pickRatioAuthorName, usePaidRatioStatus } from "../utils/paid-ratio";
import type { Reviewer } from "~/api/astrobox/reviewer";
import type { PrResourcePreview } from "../types";
import type { SeriesCrossIndex } from "../series-review";
import { ResourceDownloadsSection } from "./ResourceDownloadsSection";
import { ResourceImagesSection } from "./ResourceImagesSection";
import { ResourceI18nReview } from "./ResourceI18nReview";
import { BundledResourcesSection } from "./BundledResourcesSection";
import { SeriesReviewSection } from "./SeriesReviewSection";

// --- Helpers ---

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function hasUrl(value: string): boolean {
  return /https?:\/\/[^\s)]+/.test(value);
}

function formatPaidType(paidType?: string): string {
  const normalized = (paidType || "").trim().toLowerCase();
  if (!normalized || normalized === "free") return ccT("免费");
  if (normalized === "paid") return ccT("付费");
  if (normalized === "force_paid") return ccT("强制付费");
  return normalized;
}

/** request.json client 字段的宽松占位值为 "unknown"，视为缺失不展示。 */
function isKnownClientValue(value?: string): boolean {
  const text = (value || "").trim();
  return Boolean(text) && text !== "unknown";
}

function formatClientBuildTime(value?: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

function renderTextWithLinks(value: string): string {
  const escaped = escapeHtml(value);
  return escaped.replace(
    /https?:\/\/[^\s<]+/g,
    (url) =>
      `<a href="${url}" target="_blank" rel="noopener noreferrer" class="text-blue-400 hover:underline break-all">${url}</a>`,
  );
}

export function ResourceDetailTab({
  resources,
  focusResourceId,
  imageHighlight,
  onImageHighlightHandled,
  imagesEnabled = true,
  seriesPrNumber,
  seriesCrossIndex,
  seriesCrossIndexLoading,
  reviewer,
  allowDirect,
  auditMode,
  onChildPrClosed,
}: {
  resources: PrResourcePreview[];
  /** 回查资源 ID：多资源 PR 默认切到目标行，并在标签上标记回查目标。 */
  focusResourceId?: string | null;
  /** 自动检查 Tab 传下来的待高亮图片标签（icon / cover / preview N）。 */
  imageHighlight?: string | null;
  onImageHighlightHandled?: () => void;
  /**
   * PR 详情还在加载（manifest / 时间线等）时为 false：先展示文字信息，
   * 图片等 loading 结束再开始下载，避免和收尾请求抢带宽。
   */
  imagesEnabled?: boolean;
  seriesPrNumber?: number;
  seriesCrossIndex?: SeriesCrossIndex;
  seriesCrossIndexLoading?: boolean;
  reviewer?: Reviewer;
  allowDirect?: boolean;
  auditMode?: boolean;
  onChildPrClosed?: (prNumber: number, meta?: { createMode?: boolean }) => void;
}) {
  const { t } = useCcI18n();
  const focusIndex = useMemo(() => {
    const needle = focusResourceId?.trim().toLowerCase();
    if (!needle) return -1;
    return resources.findIndex((item) =>
      [item.entry.id, item.originalId, item.request?.originalId].some(
        (value) => value?.trim().toLowerCase() === needle,
      ),
    );
  }, [focusResourceId, resources]);
  const [activeIdx, setActiveIdx] = useState(focusIndex >= 0 ? focusIndex : 0);
  const safeActiveIdx = Math.min(activeIdx, Math.max(0, resources.length - 1));
  const resource = resources[safeActiveIdx];
  const focusMissing = Boolean(focusResourceId?.trim() && focusIndex < 0);

  useEffect(() => {
    if (focusIndex >= 0) setActiveIdx(focusIndex);
  }, [focusIndex]);

  if (!resource) {
    return <p className="text-sm text-white/45">{t("没有从目录 diff 中识别到资源条目。")}</p>;
  }

  const focusWarning = focusMissing ? (
    <div className="rounded-lg border border-amber-400/20 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
      {t("PR 中未找到资源 ID「")}{focusResourceId}{t("」，以下展示 PR 的全部资源。")}</div>
  ) : null;

  if (resources.length === 1) {
    return (
      <div className="flex flex-col gap-3">
        {focusWarning}
        <ResourceDetailView
          resource={resource}
          imageHighlight={imageHighlight}
          onImageHighlightHandled={onImageHighlightHandled}
          imagesEnabled={imagesEnabled}
          seriesPrNumber={seriesPrNumber}
          seriesCrossIndex={seriesCrossIndex}
          seriesCrossIndexLoading={seriesCrossIndexLoading}
          reviewer={reviewer}
          allowDirect={allowDirect}
          auditMode={auditMode}
          onChildPrClosed={onChildPrClosed}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {focusWarning}
      <div className="flex flex-wrap gap-1">
        {resources.map((r, i) => (
          <button
            type="button"
            key={r.entry.id}
            aria-current={i === safeActiveIdx ? "true" : undefined}
            onClick={() => setActiveIdx(i)}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition ${
              i === safeActiveIdx
                ? "bg-white/15 text-white"
                : "bg-white/[0.04] text-white/55 hover:bg-white/10 hover:text-white/80"
            } ${i === focusIndex ? "ring-1 ring-blue-300/50" : ""}`}
          >
            {r.manifest?.item?.name || r.entry.name || r.entry.id}
            {i === focusIndex && (
              <span className="rounded-full bg-blue-400/15 px-1.5 py-0.5 text-[10px] text-blue-100">
                {t("回查目标")}</span>
            )}
          </button>
        ))}
      </div>
      <ResourceDetailView
        key={resource.entry.id}
        resource={resource}
        imageHighlight={imageHighlight}
        onImageHighlightHandled={onImageHighlightHandled}
        imagesEnabled={imagesEnabled}
        seriesPrNumber={seriesPrNumber}
        seriesCrossIndex={seriesCrossIndex}
        seriesCrossIndexLoading={seriesCrossIndexLoading}
        reviewer={reviewer}
        allowDirect={allowDirect}
        auditMode={auditMode}
        onChildPrClosed={onChildPrClosed}
      />
    </div>
  );
}

// --- Full Resource Detail View ---

function ResourceDetailView({
  resource,
  imageHighlight,
  onImageHighlightHandled,
  imagesEnabled,
  seriesPrNumber,
  seriesCrossIndex,
  seriesCrossIndexLoading,
  reviewer,
  allowDirect,
  auditMode,
  onChildPrClosed,
}: {
  resource: PrResourcePreview;
  imageHighlight?: string | null;
  onImageHighlightHandled?: () => void;
  imagesEnabled: boolean;
  seriesPrNumber?: number;
  seriesCrossIndex?: SeriesCrossIndex;
  seriesCrossIndexLoading?: boolean;
  reviewer?: Reviewer;
  allowDirect?: boolean;
  auditMode?: boolean;
  onChildPrClosed?: (prNumber: number, meta?: { createMode?: boolean }) => void;
}) {
  const { t } = useCcI18n();
  const navigate = useNavigate();
  const manifest = resource.manifest;
  const manifestItem = manifest?.item;
  const entry = resource.entry;
  // 目录标签里的敏感内容标记是系统标记，不当普通标签展示，单独显示成一块
  const allTags = useMemo(
    () =>
      (entry.tags || "")
        .split(";")
        .map((tag) => tag.trim())
        .filter(Boolean),
    [entry.tags],
  );
  const tagList = useMemo(() => visibleTags(allTags), [allTags]);
  const nsfw = useMemo(() => inspectNsfw(allTags, manifest?.ext), [allTags, manifest?.ext]);
  const visibility = useMemo(
    () => inspectVisibility(allTags, manifest?.ext),
    [allTags, manifest?.ext],
  );

  const links = useMemo(() => {
    const raw = manifest?.links;
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (l): l is { title: string; url: string; icon?: string } => Boolean(l?.title || l?.url),
    );
  }, [manifest?.links]);

  const authors = useMemo(() => {
    const raw = manifest?.item?.author;
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (a): a is { name: string; bindABAccount?: boolean } => Boolean(a?.name),
    );
  }, [manifest?.item?.author]);

  const accountState = useAccountState();
  const githubReadToken = useMemo(
    () => getGithubReadToken() || undefined,
    [accountState],
  );
  // 资源只归属第一位声明绑定 AstroBox 的作者，比例只判他。
  const ratioAuthorName = useMemo(() => pickRatioAuthorName(authors), [authors]);
  const boundAuthorNames = useMemo(
    () => authors.filter((a) => a.bindABAccount).map((a) => a.name),
    [authors],
  );
  const { data: authorProStatuses = {} } = useReviewAuthors(
    boundAuthorNames,
    accountState.astrobox?.token,
  );

  const ratioLabel = authorLabel(ratioAuthorName, authorProStatuses[ratioAuthorName]);
  const paidRatioStatus = usePaidRatioStatus({
    ratioAuthorName,
    authorProStatuses,
    astroboxToken: accountState.astrobox?.token,
    githubToken: githubReadToken,
    paidType: entry.paid_type,
    resourceId: manifestItem?.id || entry.id,
    originalResourceId: resource.originalId,
  });

  return (
    <div className="flex flex-col gap-3">
      {/* Manifest Error Banner */}
      {resource.manifestError && (
        <div className="rounded-lg border border-amber-400/20 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
          {t("manifest 读取失败：")}{resource.manifestError}
        </div>
      )}

      {/* 系列成员展示与联动快审区块（独立系列或包含 ext.series 时显示） */}
      <SeriesReviewSection
        resource={resource}
        seriesPrNumber={seriesPrNumber}
        seriesCrossIndex={seriesCrossIndex}
        seriesCrossIndexLoading={seriesCrossIndexLoading}
        reviewer={reviewer}
        allowDirect={allowDirect}
        auditMode={auditMode}
        onChildPrClosed={onChildPrClosed}
      />

      {/* Resource Info Grid (2 columns) */}
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <InfoCell label={t("资源仓库")}>
          <a
            href={`https://github.com/${entry.repo_owner}/${entry.repo_name}`}
            target="_blank"
            rel="noopener noreferrer"
            className="text-blue-300 hover:underline"
          >
            {entry.repo_owner}/{entry.repo_name}
          </a>
        </InfoCell>
        <InfoCell label={t("资源分支")}>
          <a
            href={`https://github.com/${entry.repo_owner}/${entry.repo_name}/tree/${resource.ref}`}
            target="_blank"
            rel="noopener noreferrer"
            className="font-mono text-blue-300 hover:underline"
          >
            {resource.ref || "-"}
          </a>
        </InfoCell>
      </div>

      {/* Resource Info + Devices (2 columns on xl) */}
      {/* grid 子项默认 min-width:auto，长 ID / 徽章会撑破列宽，必须显式 min-w-0 */}
      <div
        className={`grid min-w-0 gap-3 ${
          (manifestItem?.restype || entry.restype) === "series" &&
          resource.packages.length === 0
            ? ""
            : "xl:grid-cols-2"
        }`}
      >
        {/* Resource Info Section */}
        <div className="min-w-0 rounded-lg border border-white/10 bg-black/20 p-3">
          <div className="mb-2 text-xs font-semibold text-white/55">{t("资源信息")}</div>
          <div className="space-y-2">
            <InfoRow label={t("资源名称")} value={manifestItem?.name || entry.name || "-"} />
            <InfoRow label={t("资源 ID")} value={manifestItem?.id || entry.id || "-"} />
            <InfoRow label={t("资源类型")} value={formatResourceType(manifestItem?.restype || entry.restype)} />
            <InfoRow label={t("资源描述")}>
              <TextWithLinkHighlights
                text={manifestItem?.description || "-"}
                className="min-w-0 break-all text-sm font-medium text-white"
              />
            </InfoRow>
            <InfoRow label={t("付费类型")} value={formatPaidType(entry.paid_type)} />
            {paidRatioStatus.state === "non-compliant" && (
              <div className="rounded-lg border border-amber-400/20 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
                <div>
                  {ratioLabel}{t("：免费")} {paidRatioStatus.freeCount} {t("/ 付费")}{" "}
                  {paidRatioStatus.paidCount} — {paidRatioStatus.reason}
                </div>
                <div className="mt-1.5 flex flex-col gap-0.5 text-amber-100/80">
                  {paidRatioStatus.resources.map((r) => (
                    <div key={r.id} className="flex items-center gap-1.5">
                      <span
                        className={
                          r.paidKind === "paid" ? "text-amber-300" : "text-emerald-300/80"
                        }
                      >
                        {r.paidKind === "paid" ? t("付费") : t("免费")}
                      </span>
                      <span>{r.name}</span>
                      <span className="text-amber-100/40">{r.id}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {paidRatioStatus.state === "unresolved" && (
              <div className="rounded-lg border border-amber-400/20 bg-amber-500/10 px-3 py-2 text-xs text-amber-100/70">
                {t("比例检查失败：")}{ratioLabel} {paidRatioStatus.reason}
              </div>
            )}
            <InfoRow
              label={t("AstroBoxCreator 加密功能")}
              value={manifest?.ext?.enableAstroBoxCreatorFeatures ? "开启" : "关闭"}
            />

            {/* 捆绑资源（ext.bundledResources） */}
            <BundledResourcesSection resource={resource} />

            {/* Tags */}
            <div className="flex flex-col gap-1 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2">
              <span className="text-xs text-white/55">{t("标签")}</span>
              {tagList.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {tagList.map((tag, i) => (
                    <span
                      key={i}
                      className="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-xs text-white/80"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              ) : (
                <span className="text-xs text-white/45">{t("未设置标签")}</span>
              )}
            </div>

            {/* 推送流与搜索可见性声明 */}
            {(visibility.mode !== "public" || visibility.problems.length > 0) && (
              <div className="flex flex-col gap-1 rounded-lg border border-sky-400/25 bg-sky-500/10 px-3 py-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-100">
                  <EyeSlash size={14} weight="duotone" />
                  {t("推送流隐藏：")}{formatVisibilityLabel(visibility.mode)}
                </span>
                <span className="text-xs text-white/65">
                  {visibility.mode === "hidden"
                    ? t("该资源不在首页推荐、全部资源与搜索中显示，仅可通过已购项目、作者个人主页或直链进入并安装。")
                    : t("该资源不在首页推荐、全部资源与排行榜中显示，但用户可通过搜索关键词或资源 ID 找到，也可从已购项目或作者主页进入。")}
                </span>
                {visibility.problems.length > 0 && (
                  <span className="text-xs text-amber-200">
                    {t("配置异常：")}{visibility.problems.join("；")}
                  </span>
                )}
              </div>
            )}

            {/* 敏感内容声明：目录标签里的系统标记 + manifest 里的原因 */}
            {(nsfw.tagged || nsfw.reason) && (
              <div className="flex flex-col gap-1 rounded-lg border border-rose-400/25 bg-rose-500/10 px-3 py-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-100">
                  <EyeSlash size={14} weight="duotone" />
                  {t("敏感内容（NSFW）")}{hasClearNsfwCover(allTags) && " · " + t("不模糊封面")}</span>
                <span className="break-words text-sm text-white/85">
                  {nsfw.reason || t("未填写原因")}
                </span>
                <span className="text-xs text-white/50">
                  {t("客户端会默认模糊封面，并在进入详情页前向用户展示以上原因。")}</span>
              </div>
            )}

            {/* Authors */}
            <div className="flex flex-col gap-1 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2">
              <span className="text-xs text-white/55">{t("作者")}</span>
              <div className="flex flex-col gap-1">
                {authors.length > 0 ? (
                  authors.map((author, i) => {
                    const status = author.bindABAccount
                      ? authorProStatuses[author.name.trim()] ?? { state: "loading" as const }
                      : null;
                    const user = status?.state === "found" ? status.user : null;
                    const label = authorLabel(author.name, status);
                    const canOpen = Boolean(user?.userId && accountState.astrobox?.roles?.some(r => r === "admin" || r === "moderator"));
                    const avatar = user?.avatar || "";
                    return (
                      <div
                        key={i}
                        className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2"
                      >
                        {canOpen ? (
                          <button
                            type="button"
                            onClick={() =>
                              navigate(
                                `/admin/accounts?userId=${encodeURIComponent(user!.userId)}`,
                              )
                            }
                            title={t("查看 AstroBox 账户详情")}
                            className="group flex min-w-0 flex-1 items-center gap-2 text-left"
                          >
                            {avatar ? (
                              <img
                                src={avatar}
                                alt=""
                                className="h-7 w-7 shrink-0 rounded-full object-cover"
                              />
                            ) : (
                              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-white/10 text-xs text-white/50">
                                {Array.from(label)[0]}
                              </span>
                            )}
                            <span className="min-w-0 break-all text-white transition group-hover:text-blue-300 group-hover:underline">
                              <bdi title={author.name}>{label}</bdi>
                            </span>
                          </button>
                        ) : (
                          <span className="flex min-w-0 flex-1 items-center gap-2 break-all text-white">
                            {avatar && <img src={avatar} alt="" className="h-7 w-7 shrink-0 rounded-full object-cover" />}
                            <bdi title={author.name}>{label}</bdi>
                          </span>
                        )}
                        {status ? (
                          <ProBadge status={status} />
                        ) : (
                          <span className="ml-auto shrink-0 rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] text-white/45">
                            {t("未绑定")}</span>
                        )}
                      </div>
                    );
                  })
                ) : (
                  <span className="text-xs text-white/45">{t("未填写作者")}</span>
                )}
              </div>
            </div>

            {/* Links */}
            {links.length > 0 && (
              <div className="flex flex-col gap-1 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2">
                <span className="text-xs text-white/55">{t("链接")}</span>
                <div className="flex flex-col gap-1">
                  {links.map((link, i) => (
                    <a
                      key={i}
                      href={link.url || "#"}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 hover:bg-white/10 transition"
                    >
                      <AstroboxLinkIcon icon={link.icon} size={16} />
                      <span className="min-w-0 break-all text-white">{link.title || link.url}</span>
                    </a>
                  ))}
                </div>
              </div>
            )}

            {/* 提交客户端信息（request.json client，缺失时不展示） */}
            {(() => {
              const client = resource.request?.client;
              if (!client) return null;
              const version = isKnownClientValue(client.version) ? client.version.trim() : "";
              const commit = isKnownClientValue(client.git_commit_hash) ? client.git_commit_hash.trim() : "";
              const buildTime = isKnownClientValue(client.build_time) ? formatClientBuildTime(client.build_time) : "";
              const builder = isKnownClientValue(client.build_user) ? client.build_user.trim() : "";
              if (!version && !buildTime && !builder) return null;
              return (
                <>
                  {version ? (
                    <InfoRow
                      label={t("提交客户端版本")}
                      value={commit ? `${version}（${commit}）` : version}
                    />
                  ) : null}
                  {buildTime ? (
                    <InfoRow label={t("客户端构建时间")} value={buildTime} />
                  ) : null}
                  {builder ? (
                    <InfoRow label={t("客户端构建者")} value={builder} />
                  ) : null}
                </>
              );
            })()}
          </div>
        </div>

        {((manifestItem?.restype || entry.restype) !== "series" ||
          resource.packages.length > 0) && (
          <ResourceDownloadsSection resource={resource} />
        )}
      </div>

      <ResourceI18nReview resource={resource} imagesEnabled={imagesEnabled} />

      <ResourceImagesSection
        resource={resource}
        highlightLabel={imageHighlight}
        onHighlightHandled={onImageHighlightHandled}
        enabled={imagesEnabled}
      />

    </div>
  );
}

// --- Sub-components ---

function InfoCell({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2">
      <span className="text-xs text-white/55">{label}</span>
      <p className="mt-0.5 break-all text-sm font-medium text-white">{children}</p>
    </div>
  );
}

function InfoRow({ label, value, children }: { label: string; value?: string; children?: React.ReactNode }) {
  const isUrl = value ? hasUrl(value) : false;
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 md:flex-row md:items-start md:justify-between">
      <span className="shrink-0 text-xs text-white/55">{label}</span>
      {children ? (
        <div className="min-w-0 flex-1">{children}</div>
      ) : isUrl ? (
        <span
          className="min-w-0 break-all text-sm font-medium text-white"
          dangerouslySetInnerHTML={{ __html: renderTextWithLinks(value!) }}
        />
      ) : (
        <span className="min-w-0 break-all text-sm font-medium text-white">{value}</span>
      )}
    </div>
  );
}

/** 作者开启绑定 AstroBox 后，按 AstroBox 用户名反查到的真实权益徽章。 */
function ProBadge({ status }: { status: AuthorProStatus }) {
  const { t } = useCcI18n();
  const base =
    "ml-auto shrink-0 rounded-full border px-2 py-0.5 text-[11px]";
  switch (status.state) {
    case "loading":
      return <span className={`${base} border-white/10 bg-white/5 text-white/45`}>{t("查询中…")}</span>;
    case "no-auth":
      return <span className={`${base} border-white/10 bg-white/5 text-white/45`}>{t("未登录 AstroBox")}</span>;
    case "not-found":
      return <span className={`${base} border-red-400/30 bg-red-500/10 text-red-300`}>{t("用户名未匹配账户")}</span>;
    case "error":
      return <span title={status.message} className={`${base} border-red-400/30 bg-red-500/10 text-red-300`}>{t("查询失败")}</span>;
    case "found": {
      const { user } = status;
      const pro = hasCreatorPro(user.vip);
      if (pro) {
        return (
          <span className={`${base} border-emerald-500/40 bg-emerald-500/15 text-emerald-300`}>
            {t("有")} {vipTierLabel(user.vip)} {t("权益")}</span>
        );
      }
      return (
        <span className={`${base} border-white/10 bg-white/5 text-white/45`}>
          {vipTierLabel(user.vip)}
        </span>
      );
    }
  }
}
