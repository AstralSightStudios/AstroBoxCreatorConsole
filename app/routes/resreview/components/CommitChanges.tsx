import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useInView } from "framer-motion";
import { CaretDownIcon } from "@phosphor-icons/react";
import { listCommitFiles, type GithubRepoRef } from "~/api/github/pr-review";
import { useCcI18n } from "~/i18n/core";
import { findCommitRevision, type HistoryRecord } from "../resource-history";
import { orderReviewFiles } from "../file-order";
import { FileEntry } from "./FileEntry";
import { LoadingIndicator } from "./LoadingIndicator";
import { ResourceRevisionDiff } from "./ResourceRevisionDiff";
import { CommitSnapshot } from "./CommitSnapshot";

export function CommitChanges({ repo, sha, record }: {
  repo: GithubRepoRef;
  sha: string;
  record: HistoryRecord;
}) {
  const { t } = useCcI18n();
  const panel = useRef<HTMLDivElement>(null);
  // 长时间线中只预取接近可视区的提交，避免同时请求所有版本的文件和封面。
  const visible = useInView(panel, { once: true, margin: "400px 0px" });
  const [filesOpen, setFilesOpen] = useState<boolean>();
  const changes = useQuery({
    queryKey: ["history-commit-files", repo.owner, repo.name, sha],
    queryFn: ({ signal }) => listCommitFiles(repo, sha, signal),
    enabled: visible,
    staleTime: Infinity,
    retry: false,
    select: (files) => {
      const ordered = orderReviewFiles(files);
      return { files: ordered, revision: findCommitRevision(ordered, record) };
    },
  });
  const { files, revision } = changes.data ?? {};
  const showFiles = filesOpen ?? (!revision || (revision.mode === "edit" && !revision.previous && !revision.baseCommit));
  return (
    <div ref={panel} className="min-w-0 space-y-2 border-t border-white/10 pt-3">
      {changes.isPending && <LoadingIndicator className="py-3" />}
      {changes.isError && (
        <button type="button" className="text-xs text-amber-200" onClick={() => void changes.refetch()}>
          {t("加载失败，点击重试")}
        </button>
      )}
      {files?.length === 0 && <p className="text-xs text-white/50">{t("本次提交没有文件改动")}</p>}
      {revision && <ResourceRevisionDiff repo={repo} record={{ ...revision, pull: record.pull }} variant="summary" />}
      {files && <CommitSnapshot repo={repo} sha={sha} record={record} files={files} revision={revision} />}
      {revision && (
          <button
            type="button"
            aria-expanded={showFiles}
            onClick={() => setFilesOpen(!showFiles)}
            className="flex w-full cursor-pointer items-center justify-between rounded-md bg-white/5 px-3 py-2 text-xs text-white/70 hover:bg-white/10"
          >
            {t("改动文件")} · {files?.length}
            <CaretDownIcon className={showFiles ? "rotate-180" : ""} />
          </button>
      )}
      {(!revision || showFiles) && files?.map((file) => <FileEntry key={file.filename} file={file} />)}
    </div>
  );
}
