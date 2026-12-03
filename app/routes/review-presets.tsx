import { useEffect, useMemo, useState } from "react";
import {
  AlertDialog,
  Button,
  IconButton,
  TextField,
  Tooltip,
} from "~/components/ScaleAwareThemes";
import {
  DownloadSimple,
  MagnifyingGlass,
  PencilSimple,
  Plus,
  Trash,
  XIcon,
} from "@phosphor-icons/react";
import FloatingDrawer from "~/components/drawer/FloatingDrawer";
import { AdminPage, Panel, formatDateTime } from "~/components/admin/AdminPage";
import {
  describeReviewAssistError,
  usePresetImportDefaults,
  usePresetRemove,
  usePresetSave,
  useReviewPresets,
} from "~/routes/resreview/components/assist/useReviewAssist";
import { ActionBadge } from "~/routes/resreview/components/assist/PresetPicker";
import { PresetForm } from "~/routes/resreview/components/assist/PresetForm";
import {
  groupReviewPresets,
  validatePresetDraft,
  type ReviewPreset,
  type ReviewPresetDraft,
} from "~/logic/review-assist/presets";

const EMPTY_DRAFT: ReviewPresetDraft = {
  title: "",
  category: "",
  body: "",
  rules: [],
  action: "needfix",
};

/** 服务端允许这三种角色读写预制回复，页面入口也放开给它们。 */
const PRESET_ROLES = ["admin", "moderator", "pr-reviewer"];

function PresetRow({
  preset,
  onEdit,
  onDelete,
}: {
  preset: ReviewPreset;
  onEdit: (preset: ReviewPreset) => void;
  onDelete: (preset: ReviewPreset) => void;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onEdit(preset)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onEdit(preset);
        }
      }}
      className="group flex cursor-pointer items-start gap-3 rounded-xl px-2 py-2.5 text-left transition hover:bg-white/[0.05] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 truncate text-sm font-medium text-white">
            {preset.title}
          </span>
          <ActionBadge action={preset.action} />
          {preset.rules.length > 0 && (
            <span className="text-[11px] text-sky-200/70">
              引用 {preset.rules.length} 条准则
            </span>
          )}
        </div>
        <p className="mt-1 line-clamp-2 text-xs leading-5 text-white/50">
          {preset.body.trim() || "（仅引用准则，没有正文）"}
        </p>
        <p className="mt-1 text-[11px] text-white/30">
          {formatDateTime(preset.updatedAt)}
          {preset.updatedBy ? ` · ${preset.updatedBy}` : ""}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <PencilSimple
          size={15}
          className="text-white/25 transition group-hover:text-white/70"
        />
        <Tooltip content="删除">
          <IconButton
            size="1"
            variant="ghost"
            color="gray"
            onClick={(event) => {
              event.stopPropagation();
              onDelete(preset);
            }}
          >
            <Trash size={14} />
          </IconButton>
        </Tooltip>
      </div>
    </div>
  );
}

function PresetEditorDrawer({
  open,
  preset,
  categories,
  onClose,
  onRequestDelete,
}: {
  open: boolean;
  preset: ReviewPreset | null;
  categories: string[];
  onClose: () => void;
  onRequestDelete: (preset: ReviewPreset) => void;
}) {
  const [draft, setDraft] = useState<ReviewPresetDraft>(EMPTY_DRAFT);
  const [error, setError] = useState("");
  const save = usePresetSave({
    onSuccess: onClose,
    onError: (err) => setError(describeReviewAssistError(err)),
  });

  useEffect(() => {
    if (!open) return;
    setError("");
    setDraft(
      preset
        ? {
            title: preset.title,
            category: preset.category,
            body: preset.body,
            rules: [...preset.rules],
            action: preset.action,
          }
        : EMPTY_DRAFT,
    );
  }, [open, preset]);

  const submit = () => {
    const problem = validatePresetDraft(draft);
    if (problem) {
      setError(problem);
      return;
    }
    setError("");
    save.mutate({ preset, draft });
  };

  return (
    <FloatingDrawer
      open={open}
      onClose={onClose}
      title={preset ? `编辑「${preset.title}」` : "新建预制回复"}
      description="预制回复由所有审核员共用，保存后立刻生效"
      sideOnDesktop
    >
      <header className="flex items-center justify-between gap-3 px-5 pt-1.5">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[17px] font-[700] leading-none text-[color:var(--text-color)]">
            {preset ? "编辑预制回复" : "新建预制回复"}
          </h1>
          <p className="mt-1 truncate text-[12px] text-white/50">
            保存后所有审核员立刻生效
          </p>
        </div>
        <button
          type="button"
          aria-label="关闭"
          onClick={onClose}
          className="flex size-8 shrink-0 items-center justify-center rounded-full text-[color:var(--text-color)] opacity-60 transition hover:bg-[var(--nav-btn-bg)] hover:opacity-100"
        >
          <XIcon size={18} />
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        <PresetForm
          key={preset?.id ?? "new"}
          draft={draft}
          onDraftChange={setDraft}
          categories={categories}
          active={open}
          error={error}
        />
      </div>

      <footer className="flex items-center justify-between gap-2 border-t border-white/10 px-5 py-3">
        <div className="min-w-0">
          {preset && (
            <Button
              color="red"
              variant="soft"
              onClick={() => onRequestDelete(preset)}
            >
              删除
            </Button>
          )}
        </div>
        <div className="flex shrink-0 gap-2">
          <Button variant="soft" color="gray" onClick={onClose}>
            取消
          </Button>
          <Button disabled={save.isPending} onClick={submit}>
            {save.isPending ? "保存中…" : "保存"}
          </Button>
        </div>
      </footer>
    </FloatingDrawer>
  );
}

/**
 * 预制回复管理：所有条目直接列在页面上，点任意一条（或新建）用抽屉编辑。
 * 数据与服务端 `/admin/review/presets` 同步，和审核工作台里的弹窗共用一份。
 */
export default function ReviewPresetsPage() {
  const presets = useReviewPresets();
  const importDefaults = usePresetImportDefaults();
  const [deleting, setDeleting] = useState<ReviewPreset | null>(null);
  const remove = usePresetRemove({ onSuccess: () => setDeleting(null) });
  const [query, setQuery] = useState("");
  const [editor, setEditor] = useState<{ preset: ReviewPreset | null } | null>(
    null,
  );

  const groups = useMemo(
    () => groupReviewPresets(presets.presets, { query }),
    [presets.presets, query],
  );

  const categories = useMemo(
    () => [
      ...new Set(
        presets.presets.map((item) => item.category.trim()).filter(Boolean),
      ),
    ],
    [presets.presets],
  );

  const loadError = presets.error
    ? describeReviewAssistError(presets.error)
    : undefined;

  return (
    <AdminPage
      title="预制回复"
      description="审核员共用的预设回复。点任意一条即可编辑，保存后所有审核员立刻生效。"
      requiredRoles={PRESET_ROLES}
      loading={presets.isLoading}
      error={loadError}
      onRetry={() => void presets.refetch()}
    >
      <div className="flex flex-wrap items-center gap-2">
        <TextField.Root
          size="2"
          radius="large"
          className="min-w-[200px] flex-1"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索标题、内容或准则编号"
          aria-label="搜索预制回复"
        >
          <TextField.Slot>
            <MagnifyingGlass size={14} />
          </TextField.Slot>
        </TextField.Root>
        <Button onClick={() => setEditor({ preset: null })}>
          <Plus size={14} weight="bold" />
          新建
        </Button>
        <Button
          variant="soft"
          disabled={importDefaults.isPending}
          onClick={() => importDefaults.mutate()}
        >
          <DownloadSimple size={14} weight="bold" />
          {importDefaults.isPending ? "导入中…" : "导入默认"}
        </Button>
      </div>

      {presets.presets.length === 0 ? (
        <Panel title="还没有预制回复">
          <div className="flex flex-col items-start gap-3 py-2 text-sm text-white/60">
            <p>可以先导入一份默认内容（整理自审核常用语），再按需修改。</p>
            <Button
              variant="soft"
              disabled={importDefaults.isPending}
              onClick={() => importDefaults.mutate()}
            >
              <DownloadSimple size={14} weight="bold" />
              {importDefaults.isPending ? "导入中…" : "导入默认预制回复"}
            </Button>
          </div>
        </Panel>
      ) : groups.length === 0 ? (
        <Panel title="没有匹配的预制回复">
          <p className="py-2 text-sm text-white/45">换个关键词试试。</p>
        </Panel>
      ) : (
        groups.map((group) => (
          <Panel key={group.category} title={group.category}>
            <div className="flex flex-col divide-y divide-white/5">
              {group.items.map((preset) => (
                <PresetRow
                  key={preset.id}
                  preset={preset}
                  onEdit={(item) => setEditor({ preset: item })}
                  onDelete={setDeleting}
                />
              ))}
            </div>
          </Panel>
        ))
      )}

      <PresetEditorDrawer
        open={editor !== null}
        preset={editor?.preset ?? null}
        categories={categories}
        onClose={() => setEditor(null)}
        onRequestDelete={(preset) => {
          setEditor(null);
          setDeleting(preset);
        }}
      />

      <AlertDialog.Root
        open={deleting !== null}
        onOpenChange={(next) => {
          if (!next) setDeleting(null);
        }}
      >
        <AlertDialog.Content className="max-w-[420px]">
          <AlertDialog.Title>删除预制回复</AlertDialog.Title>
          <AlertDialog.Description size="2">
            「{deleting?.title}」会从所有审核员的列表里消失，无法恢复。
          </AlertDialog.Description>
          <div className="mt-4 flex justify-end gap-2">
            <AlertDialog.Cancel>
              <Button variant="soft" color="gray">
                取消
              </Button>
            </AlertDialog.Cancel>
            <Button
              color="red"
              disabled={remove.isPending}
              onClick={() => deleting && remove.mutate(deleting.id)}
            >
              {remove.isPending ? "删除中…" : "删除"}
            </Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Root>
    </AdminPage>
  );
}
