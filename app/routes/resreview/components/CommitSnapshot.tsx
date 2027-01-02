import { useMemo, useRef, useState } from "react";
import { GitCommit, XIcon } from "@phosphor-icons/react";
import type { GithubPullFile, GithubRepoRef } from "~/api/github/pr-review";
import FloatingDrawer from "~/components/drawer/FloatingDrawer";
import { Button } from "~/components/ScaleAwareThemes";
import { useCcI18n } from "~/i18n/core";
import { parseRevisions, type HistoryRecord, type ResourceRevision } from "../resource-history";
import { BackToTopButton } from "./BackToTopButton";
import { FileEntry } from "./FileEntry";
import { ResourceRevisionDiff } from "./ResourceRevisionDiff";

interface SnapshotProps {
  repo: GithubRepoRef;
  sha: string;
  record: HistoryRecord;
  files: GithubPullFile[];
  revision?: ResourceRevision;
}

export function SnapshotContent({ repo, record, files, revision }: SnapshotProps) {
  const { t } = useCcI18n();
  const { revisions, incomplete } = useMemo(() => parseRevisions(files, "commit"), [files]);
  const [selected, setSelected] = useState(() => {
    const index = revisions.findIndex(item => revision?.submissionPath
      ? item.submissionPath === revision.submissionPath
      : (item.next ?? item.previous)?.id === (revision?.next ?? revision?.previous)?.id);
    return Math.max(0, index);
  });
  const active = revisions[selected];
  return (
    <div className="space-y-3">
      {incomplete && <p className="text-xs text-amber-200">{t("部分目录信息缺失，请核对下方提交文件。")}</p>}
      {revisions.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          {revisions.map((item, index) => {
            const entry = item.next ?? item.previous;
            return (
              <button key={index} type="button" aria-pressed={index === selected}
                onClick={() => setSelected(index)}
                className="max-w-full truncate rounded-md bg-white/5 px-2.5 py-1.5 text-xs text-white/65 aria-pressed:bg-sky-500/15 aria-pressed:text-sky-200">
                {entry?.name} · {entry?.id}
              </button>
            );
          })}
        </div>
      )}
      {active && <ResourceRevisionDiff key={selected} repo={repo} record={{ ...active, pull: record.pull }} variant="snapshot" />}
      <section className="space-y-2">
        <h3 className="text-sm font-semibold">{t("投稿仓库改动")} · {files.length}</h3>
        {files.length === 0 && <p className="text-xs text-white/50">{t("本次提交没有文件改动")}</p>}
        {files.map(file => <FileEntry key={file.filename} file={file} showStatus />)}
      </section>
    </div>
  );
}

export function CommitSnapshot(props: SnapshotProps) {
  const { t } = useCcI18n();
  const [open, setOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);
  const title = t("详情快照");
  return (
    <>
      <button type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}
        className="flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-md bg-sky-500/10 text-xs font-medium text-sky-200 hover:bg-sky-500/20">
        <GitCommit size={16} weight="duotone" />{title}
      </button>
      <FloatingDrawer open={open} onClose={close} title={title} description={props.sha} maxWidth={960}>
        <header className="flex items-center gap-2 border-b border-white/10 px-4 py-3">
          <GitCommit size={20} className="text-sky-300" />
          <h2 className="font-semibold">{title}</h2>
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-white/55" title={props.sha}>
            #{props.record.pull.number} · {props.sha.slice(0, 7)}
          </span>
          <Button size="2" variant="ghost" color="gray" aria-label={t("关闭")} onClick={close}><XIcon size={18} /></Button>
        </header>
        <div ref={scrollRef} data-vaul-no-drag className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain px-4 pt-3 pb-[calc(3.25rem+max(1rem,var(--ui-safe-area-bottom,0px)))]">
          <SnapshotContent {...props} />
        </div>
        <BackToTopButton scrollRef={scrollRef} />
      </FloatingDrawer>
    </>
  );
}
