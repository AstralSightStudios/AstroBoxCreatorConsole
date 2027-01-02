import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "~/components/ScaleAwareThemes";
import { toast } from "sonner";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle,
  Lock,
  SkipForward,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import { ReviewerApi, type Reviewer } from "~/api/astrobox/reviewer";
import { getPendingItems } from "../reviewerState";
import { useReviewerCase, reviewerCaseKey } from "../useReviewerCase";
import { useCcI18n } from "~/i18n/core";

function formatCountdown(ms: number): string {
  const clamped = Math.max(0, ms);
  const totalSeconds = Math.floor(clamped / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export interface DispatchBannerHandle {
  afterChanges: (pr: number, sha: string) => void;
}

export interface DispatchBannerProps {
  ref?: Ref<DispatchBannerHandle>;
  actor: Reviewer;
  pr: number;
  sha: string;
  dispatchMode: boolean;
  completedAction: string | null;
  onClaimNext: (pr: number, sha: string) => void;
  onExitHub: () => void;
}

const HEARTBEAT_INTERVAL_MS = 60_000;
const ACTIVITY_WINDOW_MS = 10 * 60_000;
const RENEW_THRESHOLD_MS = 5 * 60_000;

export function DispatchBanner({
  ref,
  actor,
  pr,
  sha,
  dispatchMode,
  completedAction,
  onClaimNext,
  onExitHub,
}: DispatchBannerProps) {
  const { t } = useCcI18n();
  const queryClient = useQueryClient();
  const caseQuery = useReviewerCase(actor, pr, sha);
  const claim = caseQuery.data?.claim ?? null;
  const isMyClaim = !!claim?.mine && claim.sha === sha;

  const [expiresAtMs, setExpiresAtMs] = useState<number | null>(null);
  const [maxExpiresAtMs, setMaxExpiresAtMs] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [heartbeatFailed, setHeartbeatFailed] = useState(false);
  const lastActivityRef = useRef(Date.now());
  const heartbeatingRef = useRef(false);

  useEffect(() => {
    setHeartbeatFailed(false);
    lastActivityRef.current = Date.now();
  }, [pr, sha]);

  useEffect(() => {
    if (isMyClaim && claim) {
      setExpiresAtMs(Date.parse(claim.expiresAt));
      setMaxExpiresAtMs(Date.parse(claim.maxExpiresAt));
      setHeartbeatFailed(false);
    } else if (!isMyClaim) {
      setExpiresAtMs(null);
      setMaxExpiresAtMs(null);
    }
  }, [isMyClaim, claim?.expiresAt, claim?.maxExpiresAt]);

  // 跟踪审核员页面活跃交互，用于在无操作超时前自动续期
  useEffect(() => {
    if (!isMyClaim) return;
    const markActive = () => {
      lastActivityRef.current = Date.now();
    };
    const events: Array<keyof WindowEventMap> = [
      "pointerdown",
      "keydown",
      "wheel",
      "scroll",
      "focus",
      "input",
    ];
    for (const ev of events) {
      window.addEventListener(ev, markActive, { passive: true });
    }
    return () => {
      for (const ev of events) {
        window.removeEventListener(ev, markActive);
      }
    };
  }, [isMyClaim]);

  // 1 秒倒计时 + 活跃自动续租心跳
  useEffect(() => {
    if (!isMyClaim || !expiresAtMs) return;
    const tickTimer = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => window.clearInterval(tickTimer);
  }, [isMyClaim, expiresAtMs]);

  useEffect(() => {
    if (!isMyClaim || !expiresAtMs || completedAction) return;
    const tryRenew = async () => {
      if (heartbeatingRef.current) return;
      const current = Date.now();
      const remaining = expiresAtMs - current;
      const maxRemaining = maxExpiresAtMs ? maxExpiresAtMs - current : remaining;
      const recentlyActive = current - lastActivityRef.current < ACTIVITY_WINDOW_MS;
      if (!recentlyActive) return;
      if (remaining > RENEW_THRESHOLD_MS) return;
      if (maxRemaining <= 60_000) return;
      heartbeatingRef.current = true;
      try {
        const res = await ReviewerApi.heartbeatClaim(pr, sha);
        setExpiresAtMs(Date.parse(res.expiresAt));
        setMaxExpiresAtMs(Date.parse(res.maxExpiresAt));
        setHeartbeatFailed(false);
      } catch {
        setHeartbeatFailed(true);
        void queryClient.invalidateQueries({
          queryKey: reviewerCaseKey(actor.id, pr, sha),
        });
      } finally {
        heartbeatingRef.current = false;
      }
    };

    const timer = window.setInterval(() => {
      void tryRenew();
    }, HEARTBEAT_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [isMyClaim, expiresAtMs, maxExpiresAtMs, completedAction, pr, sha, actor.id, queryClient]);

  const mutationKey = ["review-dispatch", actor.id, pr];
  const sending = useIsMutating({ mutationKey: ["review-decision", actor.id, pr, "send"] }) > 0;
  const nextMutation = useMutation({
    mutationKey,
    retry: false,
    mutationFn: (skipCurrent: boolean) =>
      ReviewerApi.claimNext(skipCurrent ? pr : undefined),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["reviewer-hub"] });
      void queryClient.invalidateQueries({ queryKey: ["reviewer-overview"] });
      void queryClient.invalidateQueries({
        queryKey: reviewerCaseKey(actor.id, pr, sha),
        refetchType: "none",
      });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const releaseMutation = useMutation({
    mutationKey,
    mutationFn: () => ReviewerApi.releaseClaim(pr, false),
    onSuccess: () => {
      toast.success(t("已释放此单"));
      void queryClient.invalidateQueries({ queryKey: ["reviewer-hub"] });
      void queryClient.invalidateQueries({ queryKey: ["reviewer-overview"] });
      void queryClient.invalidateQueries({
        queryKey: reviewerCaseKey(actor.id, pr, sha),
      });
      onExitHub();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const claimTask = (skip: boolean) => {
    if (queryClient.isMutating({ mutationKey })) return;
    // Only navigate while this PR's banner is still mounted.
    nextMutation.mutate(skip, {
      onSuccess: ({ task, reason }) => {
        if (!task) {
          toast.message(reason || t("当前暂无其他可领取的审核单"));
          onExitHub();
          return;
        }
        onClaimNext(task.pr, task.sha);
      },
    });
  };
  useImperativeHandle(ref, () => ({
    afterChanges: (number, head) => {
      if (dispatchMode && actor.level !== "trial" && number === pr && head === sha) claimTask(false);
    },
  }));

  const shouldRender = dispatchMode || isMyClaim;
  if (!shouldRender) return null;

  const remainingMs = expiresAtMs ? expiresAtMs - now : 0;
  const expired = isMyClaim && expiresAtMs !== null && remainingMs <= 0;
  const busy = sending || nextMutation.isPending || releaseMutation.isPending;

  const myPendingItems = getPendingItems(caseQuery.data).filter((item) => item.mine);
  const myChangesCount = myPendingItems.filter((item) => item.action === "changes").length;

  if (completedAction || myPendingItems.length > 0) {
    const doneText =
      completedAction === "poll"
        ? t("已转入公投并释放派单锁")
        : completedAction === "escalate"
          ? t("已请求复核并释放派单锁")
          : completedAction === "deferToAuthor"
            ? t("已退回等待作者并释放派单锁")
            : myChangesCount > 0
              ? t("已排队 {1} 条修改意见并释放锁定（可继续补充要求修改，或直接领取下一单）", [myChangesCount])
              : t("本单已提交审核决定并释放锁定");
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-emerald-400/30 bg-emerald-500/10 px-4 py-2.5 text-sm">
        <div className="flex items-center gap-2 text-emerald-100">
          <CheckCircle size={17} weight="fill" className="shrink-0 text-emerald-300" />
          <span>{doneText}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {actor.level !== "trial" && (
            <Button
              size="2"
              disabled={busy}
              onClick={() => claimTask(false)}
            >
              {nextMutation.isPending ? t("派单中…") : t("领取下一单")}
              <ArrowRight size={14} />
            </Button>
          )}
          <Button size="2" variant="soft" color="gray" disabled={busy} onClick={onExitHub}>
            <ArrowLeft size={14} />
            {t("返回派单大厅")}
          </Button>
        </div>
      </div>
    );
  }

  if (isMyClaim && !expired && !heartbeatFailed) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-sky-400/25 bg-sky-500/10 px-4 py-2.5 text-sm">
        <div className="flex flex-wrap items-center gap-2 text-sky-100">
          <Lock size={15} weight="fill" className="shrink-0 text-sky-300" />
          <span>
            {t("派单锁定中 · 剩余 {1}", [formatCountdown(remainingMs)])}
          </span>
          <span className="text-xs text-sky-100/65">
            {t("活跃操作自动续期")}
            {maxExpiresAtMs
              ? t("（最长至 {1}）", [
                  new Date(maxExpiresAtMs).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  }),
                ])
              : ""}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="1"
            variant="soft"
            color="gray"
            disabled={busy}
            onClick={() => claimTask(true)}
          >
            <SkipForward size={14} />
            {nextMutation.isPending ? t("切换中…") : t("跳过换一单")}
          </Button>
          <Button
            size="1"
            variant="soft"
            color="gray"
            disabled={busy}
            onClick={() => releaseMutation.mutate()}
          >
            <X size={14} />
            {t("释放并返回")}
          </Button>
        </div>
      </div>
    );
  }

  if (dispatchMode && !caseQuery.isLoading) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-amber-400/30 bg-amber-500/10 px-4 py-2.5 text-sm">
        <div className="flex items-center gap-2 text-amber-100">
          <WarningCircle size={16} weight="duotone" className="shrink-0" />
          <span>
            {expired || heartbeatFailed
              ? t("本单锁定已超时释放，可返回大厅重新领取")
              : t("本单当前未处于你的派单锁定状态")}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {actor.level !== "trial" && (
            <Button
              size="1"
              disabled={busy}
              onClick={() => claimTask(false)}
            >
              {t("领取下一单")}
              <ArrowRight size={14} />
            </Button>
          )}
          <Button size="1" variant="soft" color="gray" disabled={busy} onClick={onExitHub}>
            <ArrowLeft size={14} />
            {t("返回派单大厅")}
          </Button>
        </div>
      </div>
    );
  }

  return null;
}
