import { useEffect, useMemo, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  CopyIcon,
  DownloadSimpleIcon,
  FileArchiveIcon,
  FileTextIcon,
  FilmStripIcon,
  ImageIcon,
  MagnifyingGlassIcon,
  PlayCircleIcon,
  XIcon,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import { Button, Dialog, Spinner } from "~/components/ScaleAwareThemes";
import { inputClass } from "~/components/admin/AdminPage";
import { useCcI18n } from "~/i18n/core";
import { isTauriRuntime } from "~/logic/update/update-checker";
import {
  AdminTicketsApi,
  formatTicketSize,
  resolveTicketUrl,
  type TicketAttachment,
  type TicketAttachmentEntry,
} from "~/api/astrobox/tickets";

async function triggerDownload(url: string, fileName?: string) {
  if (!url) return;
  if (isTauriRuntime()) {
    try {
      await openUrl(url);
      return;
    } catch {
      // fallback to browser anchor
    }
  }
  const anchor = document.createElement("a");
  anchor.href = url;
  if (fileName) anchor.download = fileName;
  anchor.target = "_blank";
  anchor.rel = "noopener noreferrer";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

type LogLevelFilter = "ALL" | "ERROR" | "WARN" | "INFO";

function LogEntryViewerDialog({
  entry,
  onClose,
}: {
  entry: TicketAttachmentEntry | null;
  onClose: () => void;
}) {
  const { t } = useCcI18n();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [rawText, setRawText] = useState("");
  const [truncated, setTruncated] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [level, setLevel] = useState<LogLevelFilter>("ALL");

  useEffect(() => {
    if (!entry) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    setRawText("");
    setTruncated(false);
    setKeyword("");
    setLevel("ALL");

    AdminTicketsApi.fetchLogPreview(entry.url)
      .then((res) => {
        if (cancelled) return;
        setRawText(res.text);
        setTruncated(res.truncated);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [entry]);

  const filteredLines = useMemo(() => {
    if (!rawText) return [];
    const lines = rawText.split(/\r?\n/);
    const q = keyword.trim().toLowerCase();
    return lines.filter((line) => {
      if (level !== "ALL") {
        const upper = line.toUpperCase();
        if (level === "ERROR" && !upper.includes("ERROR") && !upper.includes("FATAL") && !upper.includes("PANIC")) {
          return false;
        }
        if (level === "WARN" && !upper.includes("WARN")) return false;
        if (level === "INFO" && !upper.includes("INFO")) return false;
      }
      if (q && !line.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [keyword, level, rawText]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(filteredLines.join("\n"));
      toast.success(t("已复制日志内容"));
    } catch {
      toast.error(t("复制失败"));
    }
  };

  return (
    <Dialog.Root open={Boolean(entry)} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Content maxWidth="960px" className="w-[92vw]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <Dialog.Title className="m-0 truncate text-base">
              {entry?.path || t("日志查看器")}
            </Dialog.Title>
            {entry && (
              <p className="mt-0.5 text-xs text-white/50">
                {formatTicketSize(entry.size)}
                {truncated ? ` · ${t("仅展示最新 2 MB，完整内容请下载")}` : ""}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button size="1" variant="soft" onClick={() => void handleCopy()} disabled={!filteredLines.length}>
              <CopyIcon size={14} />
              {t("复制当前视图")}
            </Button>
            {entry && (
              <Button
                size="1"
                variant="soft"
                onClick={() =>
                  void triggerDownload(
                    resolveTicketUrl(entry.url, { download: "1" }),
                    entry.name,
                  )
                }
              >
                <DownloadSimpleIcon size={14} />
                {t("下载文件")}
              </Button>
            )}
            <Button size="1" variant="ghost" color="gray" onClick={onClose}>
              <XIcon size={14} />
            </Button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <MagnifyingGlassIcon
              size={14}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-white/40"
            />
            <input
              className={`${inputClass} min-h-8 pl-8 text-xs`}
              placeholder={t("按关键词过滤日志行...")}
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
            />
          </div>
          <div className="flex items-center gap-1">
            {(["ALL", "ERROR", "WARN", "INFO"] as const).map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => setLevel(lvl)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  level === lvl
                    ? "bg-white/20 text-white"
                    : "bg-white/5 text-white/55 hover:bg-white/10"
                }`}
              >
                {lvl}
              </button>
            ))}
          </div>
          <span className="text-xs text-white/45">
            {t("共 {1} 行", [filteredLines.length])}
          </span>
        </div>

        <div className="mt-3 h-[60vh] overflow-auto rounded-xl border border-white/10 bg-black/50 p-3 font-mono-sarasa text-xs leading-5 text-white/85">
          {loading ? (
            <div className="grid h-full place-items-center">
              <Spinner />
            </div>
          ) : error ? (
            <div className="p-4 text-red-300">{error}</div>
          ) : filteredLines.length === 0 ? (
            <div className="p-4 text-white/45">{t("没有匹配的日志行")}</div>
          ) : (
            <pre className="whitespace-pre-wrap break-all">{filteredLines.join("\n")}</pre>
          )}
        </div>
      </Dialog.Content>
    </Dialog.Root>
  );
}

export function TicketAttachmentsViewer({
  attachments,
}: {
  attachments: TicketAttachment[];
}) {
  const { t } = useCcI18n();
  const [imagePreview, setImagePreview] = useState<{ url: string; name: string } | null>(null);
  const [videoPreview, setVideoPreview] = useState<{ url: string; name: string } | null>(null);
  const [logEntry, setLogEntry] = useState<TicketAttachmentEntry | null>(null);

  if (!attachments.length) return null;

  return (
    <>
      <div className="mt-2 flex flex-col gap-2">
        {attachments.map((file) => {
          const fullUrl = resolveTicketUrl(file.url);
          const downloadUrl = resolveTicketUrl(file.url, { download: "1" });

          if (file.kind === "image") {
            return (
              <button
                key={file.id}
                type="button"
                onClick={() => setImagePreview({ url: fullUrl, name: file.fileName })}
                className="group relative w-fit overflow-hidden rounded-xl border border-white/10 bg-black/25"
              >
                <img
                  src={fullUrl}
                  alt={file.fileName}
                  loading="lazy"
                  className="max-h-44 max-w-[260px] object-cover transition group-hover:opacity-90"
                />
              </button>
            );
          }

          if (file.kind === "video") {
            return (
              <div
                key={file.id}
                className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/25 px-3 py-2 text-xs"
              >
                <PlayCircleIcon size={18} className="shrink-0 text-sky-300" />
                <span className="min-w-0 flex-1 truncate text-white/90">{file.fileName}</span>
                <span className="text-white/45">{formatTicketSize(file.size)}</span>
                <Button
                  size="1"
                  variant="soft"
                  onClick={() => setVideoPreview({ url: fullUrl, name: file.fileName })}
                >
                  {t("播放")}
                </Button>
                <Button
                  size="1"
                  variant="ghost"
                  onClick={() => void triggerDownload(downloadUrl, file.fileName)}
                >
                  <DownloadSimpleIcon size={14} />
                </Button>
              </div>
            );
          }

          const imageEntries = file.entries.filter((e) => e.kind === "image");
          const videoEntries = file.entries.filter((e) => e.kind === "video");
          const logEntries = file.entries.filter((e) => e.kind === "log" || e.kind === "manifest");

          return (
            <div
              key={file.id}
              className="flex flex-col gap-2.5 rounded-xl border border-white/12 bg-black/30 p-3"
            >
              <div className="flex flex-wrap items-center gap-2">
                <FileArchiveIcon size={18} weight="duotone" className="shrink-0 text-sky-300" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold text-white">{file.fileName}</p>
                  <p className="text-[11px] text-white/50">
                    {formatTicketSize(file.size)} · SHA-256 {file.sha256.slice(0, 10)}…
                    {imageEntries.length > 0 ? ` · ${imageEntries.length} ${t("图")}` : ""}
                    {videoEntries.length > 0 ? ` · ${videoEntries.length} ${t("视频")}` : ""}
                    {logEntries.length > 0 ? ` · ${logEntries.length} ${t("日志/清单")}` : ""}
                  </p>
                </div>
                <Button
                  size="1"
                  variant="soft"
                  onClick={() => void triggerDownload(downloadUrl, file.fileName)}
                >
                  <DownloadSimpleIcon size={14} />
                  {t("下载诊断包")}
                </Button>
              </div>

              {imageEntries.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <span className="flex items-center gap-1 text-[11px] text-white/50">
                    <ImageIcon size={12} />
                    {t("截图 ({1})", [imageEntries.length])}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {imageEntries.map((entry) => {
                      const url = resolveTicketUrl(entry.url);
                      return (
                        <button
                          key={entry.path}
                          type="button"
                          onClick={() => setImagePreview({ url, name: entry.name })}
                          className="overflow-hidden rounded-lg border border-white/10 bg-black/40 transition hover:border-white/30"
                          title={entry.name}
                        >
                          <img
                            src={url}
                            alt={entry.name}
                            loading="lazy"
                            className="h-20 w-24 object-cover"
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {videoEntries.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <span className="flex items-center gap-1 text-[11px] text-white/50">
                    <FilmStripIcon size={12} />
                    {t("视频 ({1})", [videoEntries.length])}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {videoEntries.map((entry) => {
                      const url = resolveTicketUrl(entry.url);
                      return (
                        <button
                          key={entry.path}
                          type="button"
                          onClick={() => setVideoPreview({ url, name: entry.name })}
                          className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-xs text-white/85 transition hover:border-white/25 hover:bg-white/[0.08]"
                        >
                          <PlayCircleIcon size={15} weight="fill" className="text-sky-300" />
                          <span className="max-w-[180px] truncate">{entry.name}</span>
                          <span className="text-[11px] text-white/45">
                            {formatTicketSize(entry.size)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {logEntries.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <span className="flex items-center gap-1 text-[11px] text-white/50">
                    <FileTextIcon size={12} />
                    {t("日志与环境清单 ({1})", [logEntries.length])}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {logEntries.map((entry) => (
                      <button
                        key={entry.path}
                        type="button"
                        onClick={() => setLogEntry(entry)}
                        className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-xs text-white/80 transition hover:border-white/25 hover:bg-white/[0.08]"
                      >
                        <FileTextIcon size={13} className="text-amber-300" />
                        <span className="max-w-[200px] truncate font-mono-sarasa">
                          {entry.name}
                        </span>
                        <span className="text-[10px] text-white/45">
                          {formatTicketSize(entry.size)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* 图片灯箱 */}
      <Dialog.Root
        open={Boolean(imagePreview)}
        onOpenChange={(open) => !open && setImagePreview(null)}
      >
        <Dialog.Content maxWidth="920px" className="w-[92vw]">
          <div className="flex items-center justify-between gap-2">
            <Dialog.Title className="m-0 truncate text-sm">
              {imagePreview?.name || t("图片预览")}
            </Dialog.Title>
            <div className="flex items-center gap-2">
              {imagePreview && (
                <Button
                  size="1"
                  variant="soft"
                  onClick={() =>
                    void triggerDownload(
                      resolveTicketUrl(imagePreview.url, { download: "1" }),
                      imagePreview.name,
                    )
                  }
                >
                  <DownloadSimpleIcon size={14} />
                  {t("下载")}
                </Button>
              )}
              <Button size="1" variant="ghost" color="gray" onClick={() => setImagePreview(null)}>
                <XIcon size={14} />
              </Button>
            </div>
          </div>
          {imagePreview && (
            <div className="mt-3 flex justify-center rounded-xl bg-black/50 p-2">
              <img
                src={imagePreview.url}
                alt={imagePreview.name}
                className="max-h-[75vh] max-w-full rounded-lg object-contain"
              />
            </div>
          )}
        </Dialog.Content>
      </Dialog.Root>

      {/* 视频播放弹窗 */}
      <Dialog.Root
        open={Boolean(videoPreview)}
        onOpenChange={(open) => !open && setVideoPreview(null)}
      >
        <Dialog.Content maxWidth="860px" className="w-[92vw]">
          <div className="flex items-center justify-between gap-2">
            <Dialog.Title className="m-0 truncate text-sm">
              {videoPreview?.name || t("视频播放")}
            </Dialog.Title>
            <div className="flex items-center gap-2">
              {videoPreview && (
                <Button
                  size="1"
                  variant="soft"
                  onClick={() =>
                    void triggerDownload(
                      resolveTicketUrl(videoPreview.url, { download: "1" }),
                      videoPreview.name,
                    )
                  }
                >
                  <DownloadSimpleIcon size={14} />
                  {t("下载")}
                </Button>
              )}
              <Button size="1" variant="ghost" color="gray" onClick={() => setVideoPreview(null)}>
                <XIcon size={14} />
              </Button>
            </div>
          </div>
          {videoPreview && (
            <video
              src={videoPreview.url}
              controls
              playsInline
              className="mt-3 max-h-[72vh] w-full rounded-xl bg-black"
            />
          )}
        </Dialog.Content>
      </Dialog.Root>

      {/* 日志查看器 */}
      <LogEntryViewerDialog entry={logEntry} onClose={() => setLogEntry(null)} />
    </>
  );
}
