import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button, Dialog } from "~/components/ScaleAwareThemes";
import { ReviewerApi, type AuthorIdentity, type Reviewer, type ServerReviewCheckResponse } from "~/api/astrobox/reviewer";
import { ReviewAssistApi } from "~/api/astrobox/review";
import { loadRepoEnv } from "~/config/repoEnv";
import { reviewerCaseKey, useReviewerCase } from "../useReviewerCase";
import { authorQueryKey } from "../owner-pro";
import { useCcI18n, ccT } from "~/i18n/core";
import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import {
  ArrowDownIcon,
  ArrowSquareOutIcon,
  Check,
  X,
  Warning,
  ArrowsClockwise,
  Spinner,
} from "@phosphor-icons/react";
import { useAccountState } from "~/logic/account/store";
import { getGithubReadToken } from "~/logic/account/github-tokens";
import { scrollAndFlash } from "~/logic/publish/scroll-highlight";
import type { GithubPullFile } from "~/api/github/pr-review";
import type { PrResourcePreview, RuleCheckItem } from "../types";
import {
  runResourceRuleChecks,
  needsLocalPackageReview,
  formatBytes,
  type ResourceRuleCheckResult,
  type PackageCheckResult,
} from "../rule-checks";
import { resetPaidRatioCaches, type PaidRatioResult } from "../utils/paid-ratio";
import {
  buildRuleCheckCacheKey,
  readRuleCheckCache,
  writeRuleCheckCache,
} from "../rule-check-cache";
import {
  describeRpkDebug,
  type RpkDebugLevel,
} from "~/logic/publish/rpk-signature";
import { LoadingIndicator } from "./LoadingIndicator";
import { AuthorResourceList } from "./AuthorResourceList";

interface RuleCheckPanelProps {
  resources: PrResourcePreview[];
  prFiles: GithubPullFile[];
  /** 审核组成员：读取同一份投稿判定，在自动检查里完成身份确认。 */
  reviewer?: Reviewer;
  pullNumber?: number;
  headSha?: string;
  /** 历史提交回查模式：服务端仅面向开放 PR 跑自动检查，回查模式走本地检查。 */
  auditMode?: boolean;
  /** 外部（如详情页全局「刷新状态」）递增以强制跳过缓存重跑检查。 */
  externalReloadTick?: number;
  /** 跳到「资源信息」Tab 并高亮指定图片（icon / cover / preview）。 */
  onJumpToResourceImage?: (label: string) => void;
}

interface ServerCheckMeta {
  computedAt: string;
  cached: boolean;
  trigger: ServerReviewCheckResponse["trigger"];
}

interface CheckState {
  loading: boolean;
  result?: ResourceRuleCheckResult;
  serverMeta?: ServerCheckMeta;
  error?: string;
}

function pickServerResourceResult(
  response: ServerReviewCheckResponse,
  resource: PrResourcePreview,
): ResourceRuleCheckResult | undefined {
  const targetId = (resource.manifest?.item?.id || resource.entry.id || "").trim();
  const matched =
    response.resources.find((item) => item.resourceId === targetId) ??
    (response.resources.length === 1 ? response.resources[0] : undefined);
  return matched?.result;
}

function shouldFallbackToLocalCheck(error: unknown): boolean {
  const status = (error as { status?: number } | null)?.status;
  // 404/422/501 表示 PR 结构不走服务端或接口未开启；回退本地保证审核不中断。
  return status === 404 || status === 422 || status === 501;
}

/** 服务端的身份核验结果 -> 自动检查项。人工「忽略」只记录判断，不等于验证身份。 */
function identityCheckItem(
  identity: AuthorIdentity,
  onAction: (action: "verifyAuthor" | "revokeAuthor") => void,
  busy: boolean,
): RuleCheckItem {
  const verified = !!identity.verifiedBy;
  const canAct = verified ? identity.canRevoke : identity.canVerify;
  const fields: [string, string][] = [
    ["投稿 GitHub", "@" + identity.submitter],
    ["关联的 AstroBox 账号", identity.linkedAccount ? "@" + identity.linkedAccount : "未找到绑定"],
    ["本次第一作者", identity.author ? "@" + identity.author : "未填写"],
    ...(identity.original || identity.previous
      ? ([
          ["原第一作者", identity.previous ? "@" + identity.previous : "未填写"],
          ["当前作品归属", identity.original ? "@" + identity.original : "未查到"],
        ] as [string, string][])
      : []),
  ];
  return {
    title: "第一作者身份需人工确认",
    status: verified ? "pass" : "warn",
    detail: verified
      ? `${identity.verifiedBy} 已忽略此问题 · ${new Date(identity.verifiedAt!).toLocaleString()}`
      : identity.reason,
    describe: [
      "此项需要人工确认：服务端无法自动判定投稿 GitHub 与清单署名是否属于同一作者，请核对以下信息。",
      ...fields.map(([label, value]) => `${label}：${value}`),
      "",
      verified
        ? `${identity.verifiedBy} 已确认忽略此问题。撤销后需重新确认才能使用「通过」。`
        : identity.matched
          ? "「忽略此问题」仅表示你已人工核对并愿意继续审核，不代表服务端已验证身份，也不会修改账号绑定或自动通过投稿。当前版本未确认前「通过」不可用。"
          : "第一作者未匹配到唯一的 AstroBox 账号，暂不能忽略。请让作者修正清单署名或账号绑定后重新提交。",
    ].join("\n"),
    action: canAct
      ? {
          label: verified ? "撤销忽略" : "忽略此问题",
          onClick: () => onAction(verified ? "revokeAuthor" : "verifyAuthor"),
          disabled: busy,
          title: verified
            ? "撤销后「通过」将重新禁用"
            : "仅记录人工已确认，不会验证身份、修改绑定或自动通过投稿",
        }
      : undefined,
  };
}

function useResourceRuleChecks(
  resource: PrResourcePreview | undefined,
  prFiles: GithubPullFile[],
  token: string,
  astroboxToken: string | undefined,
  reloadTick: number,
  serverOptions: {
    reviewer?: Reviewer;
    pullNumber?: number;
    headSha?: string;
    auditMode?: boolean;
  },
): CheckState {
  const canUseServer = Boolean(
    resource &&
      !needsLocalPackageReview(resource) &&
      !serverOptions.auditMode &&
      serverOptions.pullNumber &&
      serverOptions.headSha &&
      /^[a-f0-9]{40}$/.test(serverOptions.headSha) &&
      astroboxToken &&
      loadRepoEnv().id === "official",
  );
  const [state, setState] = useState<CheckState>(() => {
    if (!resource) return { loading: false };
    if (!canUseServer && !token) return { loading: false, error: ccT("未登录 GitHub") };
    const cached = readRuleCheckCache(
      buildRuleCheckCacheKey(resource, prFiles, token, astroboxToken),
    );
    return cached ? { loading: false, result: cached } : { loading: true };
  });
  // 记录已经处理过的「重新检查」计数；计数增长（含外部刷新后重挂）代表显式要求跳过缓存。
  const appliedReloadTickRef = useRef(0);

  useEffect(() => {
    if (!resource) {
      setState({ loading: false });
      return;
    }
    if (!canUseServer && !token) {
      setState({ loading: false, error: ccT("未登录 GitHub") });
      return;
    }

    const cacheKey = buildRuleCheckCacheKey(resource, prFiles, token, astroboxToken);
    const forced = reloadTick !== appliedReloadTickRef.current;
    appliedReloadTickRef.current = reloadTick;
    if (!forced) {
      const cached = readRuleCheckCache(cacheKey);
      if (cached) {
        // 评论、刷新时间线等动作会重建 resource / prFiles 引用，但检查输入没变，
        // 直接复用缓存，避免仓库文件树、图片与包体检查整块重跑。
        setState((previous) => ({
          loading: false,
          result: cached,
          serverMeta: canUseServer ? previous.serverMeta : undefined,
        }));
        return;
      }
    }

    let cancelled = false;
    // 重新检查时保留上一次结果，只把按钮切到「检查中」，避免面板瞬间闪空。
    setState((previous) => ({
      loading: true,
      result: !canUseServer && previous.serverMeta ? undefined : previous.result,
      serverMeta: canUseServer ? previous.serverMeta : undefined,
    }));

    const runLocal = () => {
      if (!token) {
        return Promise.reject(new Error(ccT("未登录 GitHub")));
      }
      return runResourceRuleChecks({
        preview: resource,
        prFiles,
        token,
        astroboxToken,
        forceFresh: forced,
      }).then((result) => ({
        result,
        serverMeta: undefined as ServerCheckMeta | undefined,
      }));
    };

    const runTask = async () => {
      if (canUseServer) {
        try {
          const pullNumber = serverOptions.pullNumber!;
          const headSha = serverOptions.headSha!;
          const response = serverOptions.reviewer
            ? forced
              ? await ReviewerApi.refreshChecks(pullNumber, headSha)
              : await ReviewerApi.checks(pullNumber, headSha)
            : forced
              ? await ReviewAssistApi.refreshChecks(pullNumber, headSha)
              : await ReviewAssistApi.checks(pullNumber, headSha);
          const picked = pickServerResourceResult(response, resource);
          if (picked) {
            return {
              result: picked,
              serverMeta: {
                computedAt: response.computedAt,
                cached: response.cached,
                trigger: response.trigger,
              } satisfies ServerCheckMeta,
            };
          }
        } catch (err) {
          if (!shouldFallbackToLocalCheck(err) || !token) {
            throw err;
          }
        }
      }
      return runLocal();
    };

    runTask()
      .then(({ result, serverMeta }) => {
        // 先写缓存再判断取消：即使组件因切换 PR 被卸载，结果也能在切回时复用。
        writeRuleCheckCache(cacheKey, result);
        if (!cancelled) setState({ loading: false, result, serverMeta });
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setState((previous) => ({
            loading: false,
            result: previous.result,
            serverMeta: previous.serverMeta,
            error: err instanceof Error ? err.message : String(err),
          }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [
    resource,
    prFiles,
    token,
    astroboxToken,
    reloadTick,
    canUseServer,
    serverOptions.reviewer?.id,
    serverOptions.pullNumber,
    serverOptions.headSha,
  ]);

  return state;
}

const STATUS_META: Record<
  RuleCheckItem["status"],
  { icon: typeof Check; color: string; label: string }
> = {
  pass: { icon: Check, color: "text-emerald-400", label: "通过" },
  fail: { icon: X, color: "text-red-400", label: "失败" },
  warn: { icon: Warning, color: "text-amber-400", label: "警告" },
  manual: { icon: Spinner, color: "text-white/45", label: "人工" },
};

export function RuleCheckPanel({ resources, prFiles, reviewer, pullNumber, headSha, auditMode, externalReloadTick = 0, onJumpToResourceImage }: RuleCheckPanelProps) {
  const { t } = useCcI18n();
  const accountState = useAccountState();
  const [activeIdx, setActiveIdx] = useState(0);
  const [reloadTick, setReloadTick] = useState(0);
  const effectiveReloadTick = reloadTick + externalReloadTick;
  // 通过项默认折叠：审核员主要看失败/警告，几十项全绿铺开会把问题项挤出屏幕。
  // 状态放在 Panel 层，切换资源、重新检查时保持用户的选择。
  const [showPassedChecks, setShowPassedChecks] = useState(false);
  // 选号会更新 lastUsedAt；按账号状态和重新检查次数缓存，避免普通渲染换 token
  // 导致规则检查重跑，同时在手动重新检查时允许换一个读取账号。
  const token = useMemo(
    () => getGithubReadToken() || "",
    [accountState, effectiveReloadTick],
  );
  const astroboxToken = accountState.astrobox?.token;
  const safeActiveIdx = Math.min(activeIdx, Math.max(0, resources.length - 1));
  const resource = resources[safeActiveIdx];
  const { loading, result, serverMeta, error } = useResourceRuleChecks(
    resource,
    prFiles,
    token,
    astroboxToken,
    effectiveReloadTick,
    { reviewer, pullNumber, headSha, auditMode },
  );

  const queryClient = useQueryClient();
  const reviewerCase = useReviewerCase(reviewer, pullNumber, headSha);
  const [confirm, setConfirm] = useState<"verifyAuthor" | "revokeAuthor" | null>(null);
  const identityAct = useMutation({
    mutationFn: ({ action, version }: { action: "verifyAuthor" | "revokeAuthor"; version: string }) =>
      ReviewerApi.act(pullNumber!, headSha!, action, "", version),
    onSuccess: (_, op) => {
      toast.success(op.action === "verifyAuthor" ? "已忽略第一作者身份问题" : "已撤销忽略，通过按钮已禁用");
      void queryClient.invalidateQueries({
        queryKey: reviewerCaseKey(reviewer?.id, pullNumber, headSha),
      });
    },
    onError: (e) => toast.error(e.message),
  });
  const identity = reviewerCase.data?.identity;
  const identityCheck = useMemo(
    () => identity ? identityCheckItem(identity, setConfirm, identityAct.isPending) : undefined,
    [identity, identityAct.isPending],
  );
  const reload = useCallback(() => {
    resetPaidRatioCaches();
    void queryClient.invalidateQueries({ queryKey: authorQueryKey });
    setReloadTick((n) => n + 1);
  }, [queryClient]);

  if (resources.length === 0) {
    return <p className="text-sm text-white/45">{t("没有从目录 diff 中识别到资源条目。")}</p>;
  }

  return (
    <>
    <div className="flex flex-col gap-3">
      {resources.length > 1 && (
        <div className="flex flex-wrap gap-1">
          {resources.map((r, i) => (
            <button
              key={r.entry.id}
              onClick={() => setActiveIdx(i)}
              className={`rounded-md px-3 py-1.5 text-sm transition ${
                i === safeActiveIdx
                  ? "bg-white/15 text-white"
                  : "bg-white/[0.04] text-white/55 hover:bg-white/10 hover:text-white/80"
              }`}
            >
              {r.manifest?.item?.name || r.entry.name || r.entry.id}
            </button>
          ))}
        </div>
      )}

      {loading && !result && (
        <LoadingIndicator
          text={t("正在获取自动检查结果")}
          hint={t("由服务端核对仓库文件树、图片规格与包体内容…")}
          className="py-6"
        />
      )}

      {error && (
        <div className="rounded-lg border border-red-400/20 bg-red-500/10 px-3 py-2 text-xs text-red-100">
          {t("检查失败：")}{error}
        </div>
      )}

      {result && resource && (
        <RuleCheckResultView
          key={resource.entry.id + reloadTick}
          result={result}
          serverMeta={serverMeta}
          extraChecks={identityCheck ? [identityCheck] : []}
          loading={loading}
          onReload={reload}
          onJumpToResourceImage={onJumpToResourceImage ?? (() => {})}
          showPassed={showPassedChecks}
          onTogglePassed={() => setShowPassedChecks((value) => !value)}
        />
      )}
    </div>
    <Dialog.Root
      open={!!confirm}
      onOpenChange={(open) => {
        if (!open) setConfirm(null);
      }}
    >
      <Dialog.Content maxWidth="440px">
        <Dialog.Title>{confirm === "revokeAuthor" ? "撤销忽略第一作者身份问题" : "忽略第一作者身份问题"}</Dialog.Title>
        <Dialog.Description className="break-words">
          {confirm === "revokeAuthor"
            ? "撤销后当前版本的「通过」会重新禁用，需要再次人工确认。"
            : "确认你已人工核对投稿 GitHub 与清单署名，愿意继续审核。此操作只记录你的判断，不验证身份、不修改账号绑定，也不会自动通过投稿。"}
        </Dialog.Description>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Dialog.Close>
            <Button color="gray" variant="soft">取消</Button>
          </Dialog.Close>
          <Button
            color={confirm === "revokeAuthor" ? "red" : "green"}
            disabled={identityAct.isPending || !identity}
            onClick={() => {
              const action = confirm;
              setConfirm(null);
              if (action && identity) identityAct.mutate({ action, version: identity.version });
            }}
          >
            {confirm === "revokeAuthor" ? "确认撤销" : "确认忽略"}
          </Button>
        </div>
      </Dialog.Content>
    </Dialog.Root>
    </>
  );
}

type AnchorKind = NonNullable<RuleCheckItem["anchor"]>;

const ANCHOR_LABELS: Record<AnchorKind, string> = {
  packages: "包体内容校验",
  paidRatio: "作者付费/免费比例",
  images: "资源信息图片",
};

function RuleCheckResultView({
  result,
  serverMeta,
  extraChecks,
  loading,
  onReload,
  onJumpToResourceImage,
  showPassed,
  onTogglePassed,
}: {
  result: ResourceRuleCheckResult;
  serverMeta?: ServerCheckMeta;
  extraChecks: RuleCheckItem[];
  loading: boolean;
  onReload: () => void;
  onJumpToResourceImage: (label: string) => void;
  showPassed: boolean;
  onTogglePassed: () => void;
}) {
  const { t } = useCcI18n();
  const { checks: baseChecks, packageChecks, imageSizes, repoTruncated, paidRatioChecks } = result;
  // 身份确认项置顶：通过前必须先处理它。
  const checks = useMemo(() => [...extraChecks, ...baseChecks], [extraChecks, baseChecks]);

  // 只有真正列出资源清单或判定为 Creator Pro 时才值得展示容器；
  // 「免费资源跳过判定」「账户未匹配」没有清单可列。
  const listedRatioChecks = (paidRatioChecks ?? []).filter(
    (r) => r.status === "checked" || r.status === "pro",
  );

  const counts = useMemo(() => {
    const c = { pass: 0, fail: 0, warn: 0, manual: 0 };
    for (const ch of checks) c[ch.status] += 1;
    return c;
  }, [checks]);

  const hasFail = counts.fail > 0;

  // 折叠策略：只看失败/警告/人工项；通过项收进一条提示里，需要核对时再展开。
  const visibleChecks = useMemo(
    () => (showPassed ? checks : checks.filter((check) => check.status !== "pass")),
    [checks, showPassed],
  );
  const hiddenPassCount = showPassed ? 0 : counts.pass;
  const allPassed = checks.length > 0 && visibleChecks.length === 0;

  // 详情容器锚点：点检查项右侧的跳转按钮时滚动到对应容器并闪烁。
  // 闪烁样式复用发布流程「前往修改」的 scrollAndFlash，两处观感一致。
  const anchorRefs = useRef<Partial<Record<AnchorKind, HTMLDivElement | null>>>({});

  const jumpToAnchor = useCallback((anchor: AnchorKind, label?: string) => {
    // 图片不在本面板，而在「资源信息」Tab，需要跨 Tab 跳转并高亮。
    if (anchor === "images") {
      onJumpToResourceImage(label || "icon");
      return;
    }
    scrollAndFlash(anchorRefs.current[anchor]);
  }, [onJumpToResourceImage]);

  const anchorAvailable = useCallback(
    (anchor: AnchorKind) => {
      if (anchor === "packages") return packageChecks.length > 0;
      if (anchor === "paidRatio") return listedRatioChecks.length > 0;
      return imageSizes.length > 0;
    },
    [packageChecks.length, listedRatioChecks.length, imageSizes.length],
  );

  const registerAnchor = (anchor: AnchorKind) => (el: HTMLDivElement | null) => {
    anchorRefs.current[anchor] = el;
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2">
        <div className="flex items-center gap-3 text-xs">
          <span className="inline-flex items-center gap-1 text-emerald-400">
            <Check size={14} weight="bold" /> {t("通过")} {counts.pass}
          </span>
          <span className="inline-flex items-center gap-1 text-red-400">
            <X size={14} weight="bold" /> {t("失败")} {counts.fail}
          </span>
          <span className="inline-flex items-center gap-1 text-amber-400">
            <Warning size={14} weight="bold" /> {t("警告")} {counts.warn}
          </span>
        </div>
        {repoTruncated && (
          <span className="text-xs text-amber-300/80">
            {t("仓库文件过多，文件树被截断，部分文件存在性/体积可能不准")}</span>
        )}
        {serverMeta && (
          <span
            className="rounded-full border border-sky-400/20 bg-sky-500/10 px-2 py-0.5 text-[11px] text-sky-200/85"
            title={new Date(serverMeta.computedAt).toLocaleString()}
          >
            {serverMeta.cached ? t("服务端已预检") : t("服务端检查")} ·{" "}
            {new Date(serverMeta.computedAt).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          {counts.pass > 0 && (
            <button
              onClick={onTogglePassed}
              className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-2 py-1 text-xs text-white/60 transition hover:bg-white/10 hover:text-white"
            >
              {showPassed ? t("隐藏通过项") : t("显示通过项 {1}", [counts.pass])}
            </button>
          )}
          <button
            onClick={onReload}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-1 text-xs text-white hover:bg-white/20 disabled:opacity-50 transition"
          >
            <ArrowsClockwise size={12} />
            {loading ? t("检查中...") : t("重新检查")}
          </button>
        </div>
      </div>

      {hasFail && (
        <div className="rounded-lg border border-red-400/20 bg-red-500/10 px-3 py-2 text-xs text-red-100">
          {t("存在")} {counts.fail} {t("项未通过检查，建议要求创作者修改后再合并。")}</div>
      )}

      {/* 检查清单：默认只展示非通过项，通过项折叠成一行提示 */}
      <div className="flex flex-col gap-1.5">
        {allPassed && (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-400/20 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-100">
            <Check size={14} weight="bold" className="shrink-0 text-emerald-400" />
            {t("全部")} {counts.pass} {t("项自动检查通过")}</div>
        )}
        {visibleChecks.map((check, index) => (
          <CheckRow
            key={`${check.title}-${index}`}
            check={check}
            onJump={jumpToAnchor}
            canJump={Boolean(check.anchor) && anchorAvailable(check.anchor!)}
          />
        ))}
        {hiddenPassCount > 0 && (
          <button
            type="button"
            onClick={onTogglePassed}
            className="rounded-lg border border-dashed border-white/10 px-3 py-2 text-left text-xs text-white/40 transition hover:border-white/20 hover:text-white/70"
          >
            {t("已折叠")} {hiddenPassCount} {t("项通过检查，点击展开")}</button>
        )}
      </div>

      {/* 包体校验详情 */}
      {packageChecks.length > 0 && (
        <div ref={registerAnchor("packages")}>
          <PackageChecksBlock packageChecks={packageChecks} />
        </div>
      )}

      {/* 付费/免费比例详情 */}
      {listedRatioChecks.length > 0 && (
        <div ref={registerAnchor("paidRatio")}>
          <PaidRatioBlock results={listedRatioChecks} />
        </div>
      )}

      {/* 图片体积 */}
      {imageSizes.length > 0 && (
        <ImageSizesBlock
          imageSizes={imageSizes}
          onLocate={(label) => jumpToAnchor("images", label)}
        />
      )}
    </div>
  );
}

function CheckRow({
  check,
  onJump,
  canJump,
}: {
  check: RuleCheckItem;
  onJump: (anchor: AnchorKind, label?: string) => void;
  canJump: boolean;
}) {
  const { t } = useCcI18n();
  const meta = STATUS_META[check.status];
  const Icon = meta.icon;
  return (
    <div className="flex items-start gap-2.5 rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2">
      <Icon
        size={16}
        weight="bold"
        className={`mt-0.5 shrink-0 ${meta.color} ${check.status === "manual" ? "animate-spin" : ""}`}
      />
      <div className="min-w-0 flex-1">
        <div className="text-sm text-white">{check.title}</div>
        <div className="mt-0.5 break-words text-xs text-white/55">{check.detail}</div>
        {check.describe && (
          <details className="mt-1.5">
            <summary className="w-fit cursor-pointer text-[11px] text-white/45 transition hover:text-white/70">
              {t("问题详情")}
            </summary>
            <div className="mt-1.5 whitespace-pre-wrap break-words rounded-md border border-white/10 bg-black/20 p-2 text-[11px] leading-relaxed text-white/65">
              {check.describe}
            </div>
          </details>
        )}
        {check.action && (
          <Button
            size="1"
            variant="soft"
            color={check.action.label === "撤销忽略" ? "gray" : "green"}
            disabled={check.action.disabled}
            title={check.action.title}
            onClick={check.action.onClick}
            className="mt-2!"
          >
            {check.action.label}
          </Button>
        )}
      </div>
      {check.anchor && canJump && (
        <button
          type="button"
          onClick={() => onJump(check.anchor!, check.anchorLabel)}
          title={t("跳转到{1}查看明细", [t(ANCHOR_LABELS[check.anchor])])}
          aria-label={t("跳转到{1}查看明细", [t(ANCHOR_LABELS[check.anchor])])}
          className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-1 text-[11px] text-white/55 transition hover:bg-white/10 hover:text-white"
        >
          <ArrowDownIcon size={11} weight="bold" />
          {t("明细")}</button>
      )}
    </div>
  );
}

function PackageChecksBlock({ packageChecks }: { packageChecks: PackageCheckResult[] }) {
  const { t } = useCcI18n();
  return (
    <div className="rounded-lg border border-white/10 bg-black/20 p-3">
      <div className="mb-2 text-xs font-semibold text-white/55">{t("包体内容校验")}</div>
      <div className="flex flex-col gap-2">
        {packageChecks.map((pkg, i) => (
          <PackageCheckRow key={i} pkg={pkg} />
        ))}
      </div>
    </div>
  );
}

function PackageCheckRow({ pkg }: { pkg: PackageCheckResult }) {
  const { t } = useCcI18n();
  return (
    <div className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="break-all font-medium text-white">{pkg.fileName}</span>
        <span className="text-white/45">{formatBytes(pkg.sizeBytes)}</span>
        <span className="text-white/45">
          {pkg.kind} {t("· 设备：")}{pkg.devices.join(" / ") || "-"}
        </span>
        {(pkg.version || pkg.versionCode) && (
          <span className="text-white/45">
            {t("版本：")}{pkg.version || "-"}
            {pkg.versionCode ? `（${pkg.versionCode}）` : ""}
          </span>
        )}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-white/60">
        <span>
          {t("类型：")}{pkg.encrypted ? (
            <span className="ml-1 text-sky-300">{t("已加密")}</span>
          ) : (
            <>
              <MatchBadge ok={pkg.typeMatch === "match"} warn={pkg.typeMatch === "inconclusive"} />
              <span className="ml-1 text-white/45">
                {pkg.detectedType === "canopus" ? t("Canopus 模块") : pkg.detectedType}（{pkg.effectiveCategory === "watchface" ? t("表盘") : pkg.effectiveCategory === "quick_app" ? t("快应用") : pkg.effectiveCategory === "canopus" ? t("模块") : t("其他")}）
              </span>
              {pkg.decrypted && (
                <span className="ml-1 text-sky-300">
                  {pkg.cryptoVersion === 2 ? t("V2 已解密") : t("已解密")}
                </span>
              )}
            </>
          )}
        </span>
        <span>
          {t("内嵌 ID：")}<MatchBadge
            ok={pkg.idMatch === "match"}
            warn={pkg.idMatch === "skipped"}
            fail={pkg.idMatch === "mismatch"}
          />
          {pkg.detectedId && <span className="ml-1 text-white/45">{t("检测到")} {pkg.detectedId}</span>}
        </span>
        {pkg.binVersionCode !== undefined && (
          <span>
            {t("包内版本：")}<MatchBadge
              ok={pkg.versionMatch === "match"}
              warn={pkg.versionMatch === "skipped"}
              fail={pkg.versionMatch === "mismatch"}
            />
            <span className="ml-1 text-white/45">
              {pkg.binVersion || "-"}（versionCode {pkg.binVersionCode}）
            </span>
          </span>
        )}
        {pkg.nameMatch && (
          <span>
            {t("包内名称：")}{pkg.nameMatch === "match" && <span className="ml-1 text-emerald-400">{t("一致")}</span>}
            {pkg.nameMatch === "mismatch" && <span className="ml-1 text-amber-400">{t("不一致")}</span>}
            {pkg.nameMatch === "skipped" && <span className="ml-1 text-white/45">{t("未读取")}</span>}
            {pkg.contentName && (
              <span className="ml-1 text-white/45">
                {t("检测到")} {pkg.contentName}
                {pkg.contentNameSource ? `（${pkg.contentNameSource}）` : ""}
              </span>
            )}
            {pkg.nameMatch === "skipped" && pkg.nameNote && (
              <span className="ml-1 text-white/45">{pkg.nameNote}</span>
            )}
          </span>
        )}
        {pkg.debugVerdict && (
          <span>
            {t("签名/构建：")}<DebugBadge level={pkg.debugVerdict.level} />
            <span className="ml-1 text-white/45">
              {describeRpkDebug(pkg.debugVerdict)}
              {pkg.debugVerdict.certificates[0]?.subjectCn
                ? t(" · 证书 CN={1}", [pkg.debugVerdict.certificates[0].subjectCn])
                : ""}
              {pkg.debugVerdict.certificates[0]?.fingerprintSha256
                ? t(" · 指纹 {1}", [pkg.debugVerdict.certificates[0].fingerprintSha256
                    .split(":")
                    .slice(0, 4)
                    .join(":")])
                : ""}
            </span>
          </span>
        )}
        {pkg.encrypted ? (
          <span className="text-sky-300/80">
            {t("已加密，跳过内容校验")}{pkg.decryptError ? t("（无法解密：{1}）", [pkg.decryptError]) : ""}
          </span>
        ) : pkg.skipped ? (
          <span className="text-amber-300/80">{t("包体过大，已跳过内容校验")}</span>
        ) : null}
        {pkg.error && <span className="text-red-400">{t("[错误：")}{pkg.error}]</span>}
      </div>
      {pkg.versionCodeNotes && pkg.versionCodeNotes.length > 0 && (
        <ul className="mt-1 list-disc pl-4 text-[11px] text-amber-300/90">
          {pkg.versionCodeNotes.map((n) => (
            <li key={n} className="break-all">{n}</li>
          ))}
        </ul>
      )}
      {pkg.versionNote && (
        <div
          className={`mt-1 break-all text-[11px] ${
            pkg.versionMatch === "mismatch" ? "text-red-400/90" : "text-white/45"
          }`}
        >
          {pkg.versionNote}
        </div>
      )}
      {pkg.debugVerdict && pkg.debugVerdict.details.length > 0 && (
        <ul className="mt-1 list-disc pl-4 text-[11px] text-white/45">
          {pkg.debugVerdict.details.map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      )}
      {pkg.resPackErrors && pkg.resPackErrors.length > 0 && (
        <ul className="mt-1 list-disc pl-4 text-[11px] text-red-400/85">
          {pkg.resPackErrors.slice(0, 20).map((e) => (
            <li key={e} className="break-all">{e}</li>
          ))}
          {pkg.resPackErrors.length > 20 && (
            <li>{t("另有")} {pkg.resPackErrors.length - 20} {t("项校验未通过")}</li>
          )}
        </ul>
      )}
      {pkg.resPackSummary && pkg.resPackSummary.length > 0 && (
        <ul className="mt-1 list-disc pl-4 text-[11px] text-white/45">
          {pkg.resPackSummary.map((s) => (
            <li key={s} className="break-all">{s}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function DebugBadge({ level }: { level: RpkDebugLevel }) {
  const { t } = useCcI18n();
  if (level === "pass") return <span className="ml-1 text-emerald-400">{t("正式包")}</span>;
  if (level === "fail") return <span className="ml-1 text-red-400">{t("调试包")}</span>;
  if (level === "warn") return <span className="ml-1 text-amber-400">{t("疑似调试包")}</span>;
  return <span className="ml-1 text-white/45">{t("无法验签")}</span>;
}

function MatchBadge({
  ok,
  warn,
  fail,
}: {
  ok?: boolean;
  warn?: boolean;
  fail?: boolean;
}) {
  const { t } = useCcI18n();
  if (ok) return <span className="ml-1 text-emerald-400">{t("匹配")}</span>;
  if (fail) return <span className="ml-1 text-red-400">{t("不匹配")}</span>;
  if (warn) return <span className="ml-1 text-amber-400">{t("跳过")}</span>;
  return <span className="ml-1 text-white/45">{t("未知")}</span>;
}

function formatDurationMs(durationMs?: number): string {
  if (durationMs == null) return ccT("时长未知");
  return `${(durationMs / 1000).toFixed(2)}s`;
}

function imageFormatLabel(img: {
  format?: string;
  animated?: boolean;
}): string {
  if (img.animated && img.format === "png") return "APNG";
  if (!img.format) return ccT("未知");
  return img.format.toUpperCase();
}

/** 逐张图片一行摘要；点击整行跳到「资源信息」Tab 并高亮对应图片。 */
function ImageSizesBlock({
  imageSizes,
  onLocate,
}: {
  imageSizes: Array<{
    label: string;
    path: string;
    url: string;
    sizeBytes?: number;
    overLimit?: "warn" | "fail";
    width?: number;
    height?: number;
    ratio?: number;
    ratioValid?: boolean;
    bannedFormat?: boolean;
    formatIssue?: "gif" | "animated-not-webp";
    format?: string;
    animated?: boolean;
    frames?: number;
    durationMs?: number;
    peakFps?: number;
    partial?: boolean;
    formatMismatch?: boolean;
    timingLimit?: "warn" | "fail";
  }>;
  onLocate: (label: string) => void;
}) {
  const { t } = useCcI18n();
  const problemCount = imageSizes.filter(
    (img) =>
      img.overLimit ||
      img.bannedFormat ||
      img.formatIssue ||
      img.ratioValid === false ||
      img.formatMismatch ||
      img.timingLimit,
  ).length;
  return (
    <div className="rounded-lg border border-white/10 bg-black/20 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-x-2 text-xs font-semibold text-white/55">
        <span>{t("图片体积、格式与宽高比")}</span>
        {problemCount > 0 && (
          <span className="font-normal text-white/40">
            {problemCount} {t("张有问题，点击可定位到资源信息")}</span>
        )}
      </div>
      <div className="flex flex-col gap-1">
        {imageSizes.map((img, i) => {
          const hasProblem =
            Boolean(img.overLimit) ||
            Boolean(img.bannedFormat) ||
            Boolean(img.formatIssue) ||
            img.ratioValid === false ||
            Boolean(img.formatMismatch) ||
            Boolean(img.timingLimit);
          const name = img.path || img.url.split("/").pop() || "";
          return (
            <button
              key={i}
              type="button"
              disabled={!hasProblem}
              onClick={() => onLocate(img.label)}
              title={hasProblem ? t("跳转到资源信息并高亮该图片") : undefined}
              className={`flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-1.5 py-1 text-left text-xs transition ${
                hasProblem
                  ? "cursor-pointer hover:bg-white/[0.07]"
                  : "cursor-default"
              }`}
            >
              <span className="shrink-0 text-white/70">{img.label}</span>
              <span className="min-w-0 max-w-full truncate text-white/45">{name}</span>
              <span
                className={
                  img.overLimit === "fail"
                    ? "font-semibold text-red-400"
                    : img.overLimit === "warn"
                      ? "font-semibold text-amber-400"
                      : "text-white/70"
                }
              >
                {formatBytes(img.sizeBytes)}
              </span>
              {img.overLimit === "fail" && <span className="text-red-400">{t("超出上限")}</span>}
              {img.overLimit === "warn" && <span className="text-amber-400">{t("偏大")}</span>}
              {img.sizeBytes == null && <span className="text-white/35">{t("未取到体积")}</span>}
              {img.animated && (
                <span className="rounded border border-sky-400/30 bg-sky-400/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-200">
                  {t("动图")}</span>
              )}
              {img.animated && (
                <span className="text-sky-300/80">
                  {imageFormatLabel(img)}
                  {img.partial
                    ? t(" · 文件较大，帧率/帧数未完整解析")
                    : ` · 峰值 ${img.peakFps != null ? `${img.peakFps.toFixed(1)}fps` : t("未知")} · ${img.frames != null ? t("{1} 帧", [img.frames]) : t("帧数未知")} · ${formatDurationMs(img.durationMs)}`}
                </span>
              )}
              {img.formatMismatch && (
                <span className="text-red-400">{t("后缀/内容不一致")}</span>
              )}
              {img.bannedFormat && <span className="text-red-400">{t("SVG 已禁用")}</span>}
              {img.formatIssue === "gif" && <span className="text-red-400">{t("GIF 已禁用")}</span>}
              {img.formatIssue === "animated-not-webp" && (
                <span className="text-red-400">{t("动图必须为 WebP")}</span>
              )}
              {img.timingLimit && (
                <span className={img.timingLimit === "fail" ? "text-red-400" : "text-amber-400"}>
                  {img.timingLimit === "fail" ? t("帧率/帧数超限") : t("帧率/帧数偏高")}
                </span>
              )}
              {(img.label === "icon" || img.label === "cover") && (
                <span
                  className={
                    img.ratioValid === false
                      ? "font-semibold text-red-400"
                      : img.width == null
                        ? "text-white/35"
                        : "text-white/70"
                  }
                >
                  {t("像素")} {img.width ? `${img.width}×${img.height}` : "-"}
                  {img.ratio != null ? t(" · 比例 {1}", [img.ratio.toFixed(2)]) : ""}
                  {img.ratioValid === false && t("（应为 {1}）", [img.label === "icon" ? "1:1" : "1.50"])}
                  {img.width == null && t(" · 未取到尺寸")}
                </span>
              )}
              {hasProblem && <ArrowSquareOutIcon size={11} className="ml-auto shrink-0 text-white/35" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function PaidRatioBlock({ results }: { results: PaidRatioResult[] }) {
  const { t } = useCcI18n();
  return (
    <div className="rounded-lg border border-white/10 bg-black/20 p-3">
      <div className="mb-2 text-xs font-semibold text-white/55">
        {t("作者已发布资源及付费/免费比例")}</div>
      <div className="flex flex-col gap-3">
        {results.map((r, i) => (
          <PaidRatioAuthorRow key={i} result={r} />
        ))}
      </div>
    </div>
  );
}

function PaidRatioAuthorRow({ result }: { result: PaidRatioResult }) {
  const { t } = useCcI18n();
  return (
    <div className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span className="font-medium text-white">{result.authorName}</span>
        {result.status === "pro" ? (
          <span className="text-emerald-400">{t("Creator Pro，不受比例限制")}</span>
        ) : result.status === "checked" ? (
          <>
            <span className="text-white/60">
              {t("免费")} {result.ratio.freeCount} {t("/ 付费")} {result.ratio.paidCount}
            </span>
            <span
              className={
                result.ratio.compliant
                  ? "text-emerald-400"
                  : "text-amber-400 font-semibold"
              }
            >
              {result.ratio.compliant ? t("合规") : t("不合规")}
            </span>
          </>
        ) : (
          <span className="text-white/45">{result.reason}</span>
        )}
      </div>
      {result.status === "checked" && !result.ratio.compliant && (
        <div className="mt-1 text-xs text-amber-300/80">{result.ratio.reason}</div>
      )}
      {result.status === "checked" && result.resources.length > 0 && (
        <AuthorResourceList resources={result.resources} />
      )}
    </div>
  );
}
