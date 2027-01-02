import { useEffect, useRef, useState } from "react";
import { Switch } from "@radix-ui/themes";
import type { Reviewer } from "~/api/astrobox/reviewer";
import {
  getPullRequest, listPullRequestFiles, listPullRequestTimeline, listPullRequestCommits,
} from "~/api/github/pr-review";
import { getGithubReadToken } from "~/logic/account/github-tokens";
import { fetchProxiedMediaUrl } from "~/logic/media-proxy";
import { extractSubmissionPathFromFilePath, hasSubmissionFiles } from "~/logic/publish/submission-protocol";
import type { ReviewQueueEntry } from "~/logic/review-assist/queue";
import { nextCandidate, previewImages, SNAPSHOT_TTL, type DispatchCache, type DispatchSnapshot } from "../dispatch-preload";
import { preloadRuleChecks } from "../rule-check-loader";
import { reviewRepoRef } from "../source";
import { useReviewerCase } from "../useReviewerCase";
import { extractCatalogEntriesFromFiles, loadPrResourcePreviews, loadStagingPrResourcePreviews } from "../utils";

const preference = "review-dispatch-preload";
type Progress = { step: number; note: string; partial?: boolean };

interface Props {
  cache: DispatchCache;
  astroboxToken?: string;
  packageAccess?: boolean;
  actor: Reviewer;
  pr: number;
  sha: string;
  desktop: boolean;
  staging: boolean;
  ready: boolean;
  login?: string;
  items?: ReviewQueueEntry[];
  unavailable: number[];
}

export function DispatchPreloadBar({ cache, astroboxToken, packageAccess, actor, pr, sha, desktop, staging, ready, login, items, unavailable }: Props) {
  const [enabled, setEnabled] = useState(() => {
    try {
      const value = localStorage.getItem(preference);
      return value === null ? desktop : value === "true";
    } catch { return desktop; }
  });
  const completed = useRef<{ number: number; head: string; expires: number; cache: DispatchCache } | null>(null);
  const [visible, setVisible] = useState(() => document.visibilityState !== "hidden");
  useEffect(() => {
    const changed = () => setVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  }, []);
  const [progress, setProgress] = useState<Progress>({ step: 0, note: "等待当前单加载" });
  const { data, isError } = useReviewerCase(actor, pr, sha);
  const claim = data?.claim;
  const active = !isError && claim?.mine && claim.sha === sha && Date.parse(claim.expiresAt) > Date.now();
  const candidate = items && nextCandidate(items, new Set([pr, ...unavailable, ...cache.recent]), login);
  const number = candidate?.number;
  const head = candidate?.headSha;

  useEffect(() => {
    if (!visible || !enabled || !ready || !active || !number || !head) return;
    const last = completed.current;
    if (last?.cache === cache && last.number === number && last.head === head && last.expires > Date.now()) {
      const timer = window.setTimeout(() => setProgress({ step: 0, partial: true, note: "已过期" }), last.expires - Date.now());
      return () => window.clearTimeout(timer);
    }
    completed.current = null;
    let cancelled = false;
    const current = () => !cancelled && document.visibilityState !== "hidden";
    let expiry: number | undefined;
    const update = (step: number, note: string, partial = false) => {
      if (!cancelled) setProgress({ step, note, partial });
    };
    const run = async () => {
      if (!current()) return;
      const repo = reviewRepoRef("resource");
      const fetchedAt = Date.now();
      update(0, "读取文件");
      const [pull, files] = await Promise.all([getPullRequest(number, repo), listPullRequestFiles(number, repo)]);
      if (!current()) return;
      if (pull.state !== "open" || pull.head.sha !== head || pull.number !== number) {
        update(0, "版本已变更", true);
        return;
      }
      const snapshot: DispatchSnapshot = { pull, files, fetchedAt };
      cache.offer(snapshot);
      const submission = staging || hasSubmissionFiles(files);
      const count = submission
        ? new Set(files.map(file => extractSubmissionPathFromFilePath(file.filename)).filter(Boolean)).size
        : extractCatalogEntriesFromFiles(files).length;
      if (files.length > 30 || count > 2) {
        update(1, "仅文件列表", true);
        return;
      }
      update(1, "解析资源");
      const token = getGithubReadToken() || "";
      const rows = await (submission
        ? loadStagingPrResourcePreviews(files, token, pull)
        : loadPrResourcePreviews(files, token));
      if (!current()) return;
      if (rows.some(row => row.manifestError || !/^[a-f\d]{7,40}$/i.test(row.ref) ||
          (row.request?.originalId && !row.baseEntry))) {
        update(1, "仅文件列表", true);
        return;
      }
      snapshot.previews = rows;
      update(2, "加载评论与提交");
      let partial = false;
      try {
        const [timeline, commits] = await Promise.all([
          listPullRequestTimeline(number, repo), listPullRequestCommits(number, repo),
        ]);
        if (!current()) return;
        snapshot.history = { timeline, commits, fetchedAt: Date.now() };
      } catch {
        partial = true;
      }
      const images = previewImages(rows);
      for (const [index, url] of images.entries()) {
        if (!current()) return;
        update(3, `加载图片 ${index + 1}/${images.length}`);
        try {
          await fetchProxiedMediaUrl(url);
        } catch {
          partial = true;
        }
      }
      if (!current()) return;
      const expires = fetchedAt + SNAPSHOT_TTL;
      const fresh = () => current() && Date.now() < expires;
      if (rows.length && fresh()) {
        update(4, "拉取自动检查");
        const resources = packageAccess === undefined ? rows : rows.map(row => ({
          ...row, reviewScope: { pr: number, sha: head, canReadPackage: packageAccess },
        }));
        const checked = await preloadRuleChecks(number, head, resources, { prFiles: files, token, astroboxToken },
          expires, fresh, () => update(4, "本地自动检查"));
        if (!checked) partial = true;
      }
      if (!current()) return;
      if (!fresh()) {
        update(0, "已过期", true);
        return;
      }
      completed.current = { number, head, expires, cache };
      expiry = window.setTimeout(() => update(0, "已过期", true), completed.current.expires - Date.now());
      update(5, partial ? "部分就绪" : "已就绪", partial);
    };
    update(0, "等待空闲");
    const timer = window.setTimeout(() => {
      void run().catch(() => {
        if (!cancelled) setProgress(prev => ({ ...prev, partial: true, note: "预加载未完成" }));
      });
    }, 1200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.clearTimeout(expiry);
    };
  }, [visible, active, enabled, ready, number, head, cache, staging, pr, sha, astroboxToken, packageAccess]);

  const idle = !ready ? "等待当前单" : !items ? "队列不可用"
    : !number ? "暂无候选" : !active ? "等待派单" : "";
  const tone = idle ? "text-white/50" : progress.partial ? "text-amber-300"
    : progress.step === 5 ? "text-emerald-300" : "text-sky-300";
  const status = idle || `候选 #${number} · ${progress.note}`;
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2 whitespace-nowrap text-xs">
      <label className="inline-flex shrink-0 cursor-pointer items-center gap-2 text-white/70">
        <Switch size="1" checked={enabled} onCheckedChange={value => {
          setEnabled(value);
          try { localStorage.setItem(preference, String(value)); } catch { /* session only */ }
        }} />
        预加载
      </label>
      {enabled && (
        <span className={`truncate tabular-nums ${tone}`} title={status}>
          {status}
        </span>
      )}
    </div>
  );
}
