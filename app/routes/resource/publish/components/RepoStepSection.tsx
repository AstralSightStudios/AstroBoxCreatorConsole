import { sandbox } from "~/config/sandbox";
import { useCcI18n, ccT } from "~/i18n/core";
import { Button, Spinner, TextField } from "@radix-ui/themes";
import { MagnifyingGlassIcon } from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { RepoInfo } from "~/logic/publish/submission";
import {
  formatTransferBytes,
  formatTransferSpeed,
  type PublishTransferProgress,
} from "~/logic/publish/transfer-progress";
import { matchesRepoOption } from "~/logic/publish/repo-options";
import { Field, SectionCard } from "./shared";

export interface ExistingRepoOption {
  name: string;
  updatedAt: string;
  description?: string;
  /** 仓库 topic；用于优先排序、关键词筛选与下拉展示。 */
  topics?: string[];
}

export interface RepoOccupiedResource {
  id?: string;
  name?: string;
}

/**
 * 占用资源的展示文案：名字（id）。缺名字或 id 时退化为有的那一项，
 * 两者都没有时显示「未知」。
 */
export function formatOccupiedResourceLabel(
  resource: RepoOccupiedResource,
): string {
  const name = resource.name?.trim() || "";
  const id = resource.id?.trim() || "";
  if (name && id) return `${name}（${id}）`;
  return name || id || ccT("未知");
}

function buildResourceOpenUrl(id: string): string {
  return `https://abox.run/open?source=resv2&id=${encodeURIComponent(id)}&provider=OfficialV2`;
}

function openResourceInClient(id: string) {
  const url = buildResourceOpenUrl(id);
  void import("@tauri-apps/plugin-opener")
    .then(({ openUrl }) => openUrl(url))
    .catch(() => window.open(url, "_blank", "noopener,noreferrer"));
}

/**
 * 仓库被已入索引的资源占用时，把消息里的资源标签替换为可点击链接，
 * 点击直接用 AstroBox 打开该资源。
 */
function renderRepoMessage(
  message: string,
  resource: RepoOccupiedResource | null | undefined,
) {
  if (!resource) return message;
  const id = resource.id?.trim();
  if (!id) return message;
  const label = formatOccupiedResourceLabel(resource);
  const index = message.indexOf(label);
  if (index < 0) return message;
  return (
    <>
      {message.slice(0, index)}
      <button
        type="button"
        onClick={() => openResourceInClient(id)}
        title={ccT("在 AstroBox 中查看该资源")}
        className="text-sky-300 underline underline-offset-2 transition hover:text-sky-200"
      >
        {label}
      </button>
      {message.slice(index + label.length)}
    </>
  );
}

interface RepoStepSectionProps {
  repoNameInput: string;
  repoStatus: "idle" | "loading" | "success" | "error";
  repoMessage: string;
  repoOccupiedResource?: RepoOccupiedResource | null;
  repoInfo: RepoInfo | null;
  uploadLogs: string[];
  uploadProgress?: PublishTransferProgress | null;
  existingRepos: ExistingRepoOption[];
  existingReposLoading: boolean;
  onRepoNameChange: (value: string) => void;
  onPickExistingRepo: (name: string) => void;
  onUpload: () => void;
  onPrev: () => void;
  onNext: () => void;
  mode?: "new" | "edit";
}

function formatRepoUpdatedAt(value: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("zh-CN");
}

function HighlightMatch({ name, keyword }: { name: string; keyword: string }) {
  const query = keyword.trim().toLowerCase();
  const index = query ? name.toLowerCase().indexOf(query) : -1;
  if (index < 0) return <>{name}</>;
  return (
    <>
      {name.slice(0, index)}
      <span className="font-medium text-sky-300">
        {name.slice(index, index + query.length)}
      </span>
      {name.slice(index + query.length)}
    </>
  );
}

export function RepoStepSection({
  repoNameInput,
  repoStatus,
  repoMessage,
  repoOccupiedResource,
  repoInfo,
  uploadLogs,
  uploadProgress,
  existingRepos,
  existingReposLoading,
  onRepoNameChange,
  onPickExistingRepo,
  onUpload,
  onPrev,
  onNext,
  mode = "new",
}: RepoStepSectionProps) {
  const { t } = useCcI18n();
  const isEdit = mode === "edit";
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [uploadLogs]);

  const filteredRepos = useMemo(() => {
    if (!repoNameInput.trim()) return existingRepos;
    return existingRepos.filter((repo) =>
      matchesRepoOption(repo, repoNameInput),
    );
  }, [existingRepos, repoNameInput]);

  const selectedExistingRepo =
    Boolean(repoNameInput.trim()) &&
    existingRepos.some(
      (repo) =>
        repo.name.toLowerCase() === repoNameInput.trim().toLowerCase(),
    );

  useEffect(() => {
    setActiveIndex(0);
  }, [repoNameInput, suggestOpen]);

  const selectRepo = (name: string) => {
    onPickExistingRepo(name);
    setSuggestOpen(false);
  };

  return (
    <SectionCard
      title={isEdit ? t("更新发布仓库") : t("创建发布仓库并上传")}
      description={sandbox ? "测试目录仅放行账号可见。包体和素材仍会上传至独立的公开 GitHub 仓库，请勿上传私密内容。仓库名须以 astrobox-sandbox- 开头。" :
        isEdit
          ? t("更新已有仓库中的 manifest_v2.json 与资源文件。")
          : t("自动在你的 GitHub 账号下创建仓库，并上传 manifest_v2.json 与全部资源文件。")
      }
      className="p-0!"
      padding={false}
    >
      <div className="flex flex-col gap-2 p-2">
        {!isEdit && (
          <Field label={t("仓库名称")}>
            <div
              ref={containerRef}
              className="relative"
              onBlur={(e) => {
                if (
                  e.relatedTarget &&
                  containerRef.current?.contains(e.relatedTarget as Node)
                ) {
                  return;
                }
                setSuggestOpen(false);
              }}
            >
              <TextField.Root
                placeholder={t("留空时根据 ID 自动生成，输入可筛选已有仓库")}
                value={repoNameInput}
                onChange={(e) => {
                  onRepoNameChange(e.target.value);
                  setSuggestOpen(true);
                }}
                onFocus={() => setSuggestOpen(true)}
                onKeyDown={(e) => {
                  if (!suggestOpen || filteredRepos.length === 0) return;
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setActiveIndex((prev) =>
                      Math.min(prev + 1, filteredRepos.length - 1),
                    );
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setActiveIndex((prev) => Math.max(prev - 1, 0));
                  } else if (e.key === "Enter") {
                    const repo = filteredRepos[activeIndex];
                    if (repo) {
                      e.preventDefault();
                      selectRepo(repo.name);
                    }
                  } else if (e.key === "Escape") {
                    setSuggestOpen(false);
                  }
                }}
                radius="large"
              />
              {suggestOpen && (
                <div className="absolute inset-x-0 top-full z-30 mt-1 rounded-xl border border-white/10 bg-[#151517] p-1.5 shadow-[0_8px_24px_rgba(0,0,0,0.45)]">
                  <div className="max-h-64 min-h-20 overflow-y-auto">
                    {existingReposLoading && (
                      <div className="flex h-16 flex-col items-center justify-center gap-1.5 text-xs text-white/50">
                        <Spinner size="2" />
                        {t("正在加载仓库列表…")}</div>
                    )}
                    {!existingReposLoading &&
                      (existingRepos.length === 0 ? (
                        <p className="py-6 text-center text-xs text-white/40">
                          {t("暂无已有仓库，将自动创建新仓库")}</p>
                      ) : filteredRepos.length === 0 ? (
                        <p className="py-6 text-center text-xs text-white/40">
                          {t("没有匹配的仓库，将创建新仓库")}</p>
                      ) : (
                        <div className="flex flex-col gap-0.5">
                          {filteredRepos.slice(0, 60).map((repo, index) => (
                            <button
                              key={repo.name}
                              type="button"
                              className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left transition ${
                                index === activeIndex
                                  ? "bg-white/15"
                                  : "hover:bg-white/10"
                              }`}
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => selectRepo(repo.name)}
                              onMouseEnter={() => setActiveIndex(index)}
                            >
                              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                                <span className="min-w-0 truncate text-sm text-white">
                                  <HighlightMatch
                                    name={repo.name}
                                    keyword={repoNameInput}
                                  />
                                </span>
                                {repo.description && (
                                  <span className="truncate text-[11px] text-white/40">
                                    {repo.description}
                                  </span>
                                )}
                                {(repo.topics?.length ?? 0) > 0 && (
                                  <span className="flex flex-wrap gap-1">
                                    {repo.topics!.slice(0, 3).map((topic) => (
                                      <span
                                        key={topic}
                                        className="rounded border border-sky-300/20 bg-sky-400/10 px-1 py-px text-[10px] text-sky-200"
                                      >
                                        {topic}
                                      </span>
                                    ))}
                                  </span>
                                )}
                              </span>
                              <span className="shrink-0 text-[11px] text-white/35">
                                {formatRepoUpdatedAt(repo.updatedAt)}
                              </span>
                            </button>
                          ))}
                          {filteredRepos.length > 60 && (
                            <p className="py-1.5 text-center text-[11px] text-white/35">
                              {t("仅显示前 60 个，继续输入可精确筛选")}</p>
                          )}
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          </Field>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {repoMessage && (
            <p
              className={`text-sm ${
                repoStatus === "error" ? "text-amber-400" : "text-white/70"
              }`}
            >
              {renderRepoMessage(repoMessage, repoOccupiedResource)}
            </p>
          )}
          {repoStatus === "success" && repoInfo?.htmlUrl && (
            <a
              className="rt-reset rt-BaseButton rt-r-size-2 rt-variant-soft rt-Button text-sm! lg:max-h-10! max-lg:min-h-12! max-lg:w-full! rounded-md!"
              href={repoInfo.htmlUrl}
              target="_blank"
              rel="noreferrer"
            >
              {t("查看仓库")}</a>
          )}
        </div>
      </div>
      <div>
        {(repoStatus === "loading" || uploadProgress) && (
          <div className="flex flex-col gap-1.5 border-t border-white/10 bg-black/30 px-3 py-2.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="flex min-w-0 items-center gap-2 font-medium text-white/90">
                {repoStatus === "loading" && <Spinner size="1" />}
                <span className="truncate">
                  {uploadProgress?.label || repoMessage || t("处理中...")}
                </span>
              </span>
              <span className="shrink-0 tabular-nums font-medium text-sky-300">
                {Math.round(
                  Math.max(
                    0,
                    Math.min(
                      100,
                      (uploadProgress?.overallProgress ??
                        (repoStatus === "success" ? 1 : 0)) * 100,
                    ),
                  ),
                )}
                %
              </span>
            </div>
            <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className={`h-full rounded-full transition-[width] duration-150 ease-out ${
                  repoStatus === "error"
                    ? "bg-amber-400"
                    : repoStatus === "success"
                      ? "bg-emerald-400"
                      : "bg-sky-400"
                } ${uploadProgress?.indeterminatePulse && repoStatus === "loading" ? "animate-pulse" : ""}`}
                style={{
                  width: `${Math.max(
                    repoStatus === "loading" ? 2 : 0,
                    Math.min(
                      100,
                      (uploadProgress?.overallProgress ??
                        (repoStatus === "success" ? 1 : 0)) * 100,
                    ),
                  ).toFixed(1)}%`,
                }}
              />
            </div>
            {(uploadProgress?.detail ||
              (uploadProgress?.totalBytes && uploadProgress.totalBytes > 0)) && (
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[11px] text-white/55">
                <span className="min-w-0 truncate">{uploadProgress?.detail ?? ""}</span>
                {uploadProgress?.totalBytes && uploadProgress.totalBytes > 0 ? (
                  <span className="shrink-0 tabular-nums">
                    {formatTransferBytes(uploadProgress.loadedBytes ?? 0)} /{" "}
                    {formatTransferBytes(uploadProgress.totalBytes)}
                    {formatTransferSpeed(uploadProgress.bytesPerSecond)
                      ? ` · ${formatTransferSpeed(uploadProgress.bytesPerSecond)}`
                      : ""}
                  </span>
                ) : null}
              </div>
            )}
          </div>
        )}
        <div
          ref={logRef}
          className="max-h-48 overflow-auto bg-black/25 border-t border-white/10 p-2.5 text-xs text-white/70"
        >
          {uploadLogs.length === 0 ? (
            <p className="text-white/50">{t("等待执行...")}</p>
          ) : (
            uploadLogs.map((log, idx) => <p key={idx}>{log}</p>)
          )}
        </div>
        <div className="flex flex-row max-lg:flex-col justify-between gap-2 p-2 bg-black/25 border-t border-white/10 rounded-b-[14px]">
          <Button
            className="text-sm! lg:max-h-10! max-lg:min-h-12! max-lg:w-full!"
            radius="large"
            size="2"
            variant="soft"
            color="gray"
            onClick={onPrev}
          >
            {t("上一步")}</Button>
          <Button
            className="text-sm! lg:max-h-10! max-lg:min-h-12! max-lg:w-full!"
            radius="large"
            size="2"
            variant="soft"
            onClick={repoStatus === "success" ? onNext : onUpload}
            disabled={repoStatus === "loading"}
          >
            {repoStatus === "loading"
              ? t("处理中...")
              : repoStatus === "success"
                ? t("下一步")
                : isEdit
                  ? t("更新并上传")
                  : selectedExistingRepo
                    ? t("上传至选中仓库")
                    : t("创建并上传")}
          </Button>
        </div>
      </div>
    </SectionCard>
  );
}
