import { useCcI18n } from "~/i18n/core";
import { useEffect, useRef, useState } from "react";
import { Button, TextArea, Switch } from "@radix-ui/themes";
import { SegmentedControl } from "@radix-ui/themes";
import {
  ArrowSquareOut,
  Code,
  LinkSimple,
  ListBullets,
  ListNumbers,
  PaperPlaneRight,
  Quotes,
  TextB,
  TextItalic,
  X,
} from "@phosphor-icons/react";
import type { GithubIssueComment } from "~/api/github/pr-review";
import { useUiScaleViewport } from "~/components/UiScaleContext";
import { appendToDraft } from "~/logic/review-assist/guidelines";
import { renderCommentMarkdownHtml, buildReplyBody, parseReviewCommentBody } from "../utils/comment";
import { makeNeedFixId } from "../utils";
import { ReviewAssistBar, type ReviewAssistContext } from "./assist/ReviewAssistBar";

export interface ReplyTarget {
  comment: GithubIssueComment;
}

export interface EditingTarget {
  comment: GithubIssueComment;
  /** 编辑 NEEDFIX 评论时附带的已发送审核通知记录，用于同步编辑并撤回重发。 */
  ccNotice?: { bulkId: string; title: string; body: string; tagId?: string };
}

export interface NoticeDraft {
  enabled: boolean;
  title: string;
  body: string;
}

export interface CommentComposerProps {
  avatarUrl?: string;
  username?: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit: (body: string) => void;
  submitting?: boolean;
  replyTarget?: ReplyTarget | null;
  editingTarget?: EditingTarget | null;
  onCancelReply?: () => void;
  onCancelEdit?: () => void;
  noticeDraft?: NoticeDraft | null;
  onNoticeDraftChange?: (draft: NoticeDraft) => void;
  /** 插件审核：普通评论模式，不生成 ABCC 标签、不展示通知区域。 */
  plain?: boolean;
  /** 资源审核的辅助入口（预制回复 / 引用准则 / AI 草稿）；不传则不显示。 */
  assist?: ReviewAssistContext | null;
}

function scrollToComment(commentId: number) {
  const selector = `[data-comment-card-id="${commentId}"]`;
  for (let i = 0; i < 8; i += 1) {
    const el = document.querySelector(selector);
    if (el instanceof HTMLElement) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.style.transition = "background-color 0.3s ease";
      let tick = 0;
      const pulse = setInterval(() => {
        el.style.backgroundColor = tick % 2 === 0 ? "rgba(255, 255, 255, 0.12)" : "rgba(255, 255, 255, 0.02)";
        tick += 1;
        if (tick >= 6) {
          clearInterval(pulse);
          el.style.backgroundColor = "";
        }
      }, 400);
      return;
    }
  }
}

export function CommentComposer({
  avatarUrl,
  username,
  value,
  onChange,
  onSubmit,
  submitting = false,
  replyTarget = null,
  editingTarget = null,
  onCancelReply,
  onCancelEdit,
  noticeDraft = null,
  onNoticeDraftChange,
  plain = false,
  assist = null,
}: CommentComposerProps) {
  const { t } = useCcI18n();
  const { logicalHeight } = useUiScaleViewport();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [tagEnabled, setTagEnabled] = useState(false);
  const [tab, setTab] = useState<"write" | "preview">("write");
  const tagIdRef = useRef(makeNeedFixId());

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, Math.max(120, logicalHeight * 0.4))}px`;
  }, [logicalHeight, value, tab]);

  useEffect(() => {
    if (plain) {
      setTagEnabled(false);
      return;
    }
    if (editingTarget) {
      const parsed = parseReviewCommentBody(editingTarget.comment.body || "");
      setTagEnabled(Boolean(parsed.tagId));
      if (parsed.tagId) {
        tagIdRef.current = parsed.tagId;
      }
    }
  }, [editingTarget, plain]);

  const replaceSelection = (
    transform: (source: string, start: number, end: number) => { value: string; nextStart: number; nextEnd: number },
  ) => {
    const textarea = textareaRef.current;
    const source = value;
    const start = textarea?.selectionStart ?? source.length;
    const end = textarea?.selectionEnd ?? source.length;
    const result = transform(source, start, end);
    onChange(result.value);
    requestAnimationFrame(() => {
      const target = textareaRef.current;
      if (!target) return;
      target.focus();
      target.setSelectionRange(result.nextStart, result.nextEnd);
    });
  };

  const wrapSelection = (prefix: string, suffix: string, placeholder: string) => {
    replaceSelection((source, start, end) => {
      const selected = source.slice(start, end);
      const content = selected || placeholder;
      const inserted = `${prefix}${content}${suffix}`;
      const nextValue = `${source.slice(0, start)}${inserted}${source.slice(end)}`;
      if (selected) {
        return { value: nextValue, nextStart: start + prefix.length, nextEnd: start + prefix.length + selected.length };
      }
      return { value: nextValue, nextStart: start + prefix.length, nextEnd: start + prefix.length + placeholder.length };
    });
  };

  const prefixLines = (linePrefixBuilder: (index: number) => string) => {
    replaceSelection((source, start, end) => {
      const selected = source.slice(start, end) || t("内容");
      const lines = selected.split("\n");
      const prefixed = lines.map((line, index) => `${linePrefixBuilder(index)}${line}`).join("\n");
      const nextValue = `${source.slice(0, start)}${prefixed}${source.slice(end)}`;
      return { value: nextValue, nextStart: start, nextEnd: start + prefixed.length };
    });
  };

  const insertBold = () => wrapSelection("**", "**", t("加粗文本"));
  const insertItalic = () => wrapSelection("*", "*", t("斜体文本"));
  const insertInlineCode = () => wrapSelection("`", "`", "code");
  const insertQuote = () => prefixLines(() => "> ");
  const insertUnorderedList = () => prefixLines(() => "- ");
  const insertOrderedList = () => prefixLines((index) => `${index + 1}. `);
  const insertLink = () => {
    replaceSelection((source, start, end) => {
      const selected = source.slice(start, end) || t("链接文字");
      const inserted = `[${selected}](https://)`;
      const nextValue = `${source.slice(0, start)}${inserted}${source.slice(end)}`;
      const urlStart = start + inserted.length - "https://".length - 1;
      return { value: nextValue, nextStart: urlStart, nextEnd: urlStart + "https://".length };
    });
  };

  const handleTagToggle = (checked: boolean) => {
    setTagEnabled(checked);
    if (checked) {
      tagIdRef.current = makeNeedFixId();
    }
  };

  // 预制回复 / 准则引用 / AI 草稿：接到已有文字后面，并按回复的性质切换 NEEDFIX 标签。
  const handleAssistInsert = (text: string, options?: { needFix?: boolean }) => {
    onChange(appendToDraft(value, text));
    setTab("write");
    if (!plain && options?.needFix !== undefined && !editingTarget) {
      handleTagToggle(options.needFix);
    }
    requestAnimationFrame(() => {
      const target = textareaRef.current;
      if (!target) return;
      target.focus();
      // 光标落在末尾，紧接着补充针对这个资源的说明
      target.setSelectionRange(target.value.length, target.value.length);
      target.scrollTop = target.scrollHeight;
    });
  };

  const handleSubmit = () => {
    if (!value.trim()) return;
    let body = value.trim();
    if (replyTarget) {
      const tc = replyTarget.comment;
      const excerpt = tc.body?.slice(0, 120) ?? "";
      body = buildReplyBody(tc.user?.login ?? "unknown", tc.id, excerpt, body);
    }
    // 标签必须始终位于 body 开头：submitComment 与 deriveReviewStatus 都以
    // `^\s*\[ABCC_NEEDFIX` 识别是否走 REQUEST_CHANGES review 与状态推导。
    // 非编辑状态在提交瞬间生成全新 tagId，避免同一 Composer 连续提交时复用
    // 同一序号（会导致 deriveReviewStatus 按 id 合并条目、通知幂等键互相覆盖）。
    if (tagEnabled && !plain) {
      const tagId = editingTarget ? tagIdRef.current : makeNeedFixId();
      body = `[ABCC_NEEDFIX_${tagId}] ${body}`;
    }
    onSubmit(body);
  };

  const canSubmit = value.trim().length > 0 && !submitting;
  const isEditing = editingTarget !== null;
  const isReplying = replyTarget !== null;

  return (
    <div className="flex items-start gap-3">
      {avatarUrl ? (
        <img
          src={avatarUrl}
          className="hidden h-10 w-10 shrink-0 rounded-full object-cover sm:block"
          loading="lazy"
          alt={username || ""}
        />
      ) : (
        <div className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-xs text-white/50 sm:flex">
          {username?.[0]?.toUpperCase() ?? "?"}
        </div>
      )}

      <div className="min-w-0 flex-1 overflow-hidden rounded-xl border border-white/10 bg-white/[0.03]">
        {isEditing ? (
          <div className="flex items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs text-white/60">
            <span className="inline-flex items-center justify-center gap-2">
              {t("正在编辑评论 #")}{editingTarget!.comment.id}
              <button
                type="button"
                className="inline-flex items-center justify-center gap-0.5 text-white/50 hover:text-white/80"
                onClick={() => scrollToComment(editingTarget!.comment.id)}
              >
                <ArrowSquareOut size={12} />
                {t("定位")}</button>
            </span>
            <Button variant="ghost" size="1" onClick={onCancelEdit} className="cursor-pointer">
              <X size={14} />
            </Button>
          </div>
        ) : null}

        {isReplying ? (
          <div className="flex items-center justify-between gap-2 border-b border-sky-500/30 bg-sky-500/10 px-3 py-1.5 text-xs text-white/60">
            <span className="inline-flex items-center justify-center gap-2">
              {t("正在回复 #")}{replyTarget!.comment.id} · @{replyTarget!.comment.user?.login ?? "unknown"}
              <button
                type="button"
                className="inline-flex items-center justify-center gap-0.5 text-white/50 hover:text-white/80"
                onClick={() => scrollToComment(replyTarget!.comment.id)}
              >
                <ArrowSquareOut size={12} />
                {t("定位")}</button>
            </span>
            <Button variant="ghost" size="1" onClick={onCancelReply} className="cursor-pointer">
              <X size={14} />
            </Button>
          </div>
        ) : null}

        <div className="border-b border-white/10">
          <SegmentedControl.Root
            value={tab}
            onValueChange={(val: "write" | "preview") => setTab(val)}
            size="2"
            radius="large"
            variant="surface"
            className="mx-3 my-2"
          >
            <SegmentedControl.Item
              value="write"
              className={`
                px-3 py-2 text-sm cursor-pointer
                ${tab === "write" ? "bg-white/20 font-medium" : ""}
              `}
            >
              {t("编辑")}</SegmentedControl.Item>
            <SegmentedControl.Item
              value="preview"
              className={`
                px-3 py-2 text-sm cursor-pointer
                ${tab === "preview" ? "bg-white/20 font-medium" : ""}
              `}
            >
              {t("预览")}</SegmentedControl.Item>
          </SegmentedControl.Root>
        </div>

        {!plain && assist ? (
          <ReviewAssistBar context={assist} draft={value} onInsert={handleAssistInsert} />
        ) : null}

        {tab === "write" ? (
          <>
            <div className="flex flex-wrap items-center gap-3 border-b border-white/10 bg-white/[0.02] px-3 py-2">
              <Button variant="ghost" color="gray" size="2" onClick={insertBold} title={t("粗体")} className="h-9 px-2">
                <TextB size={18} />
                <span className="hidden sm:inline text-sm">{t("粗体")}</span>
              </Button>
              <Button variant="ghost" color="gray" size="2" onClick={insertItalic} title={t("斜体")} className="h-9 px-2">
                <TextItalic size={18} />
                <span className="hidden sm:inline text-sm">{t("斜体")}</span>
              </Button>
              <Button variant="ghost" color="gray" size="2" onClick={insertInlineCode} title={t("代码")} className="h-9 px-2">
                <Code size={18} />
                <span className="hidden sm:inline text-sm">{t("代码")}</span>
              </Button>
              <Button variant="ghost" color="gray" size="2" onClick={insertQuote} title={t("引用")} className="h-9 px-2">
                <Quotes size={18} />
                <span className="hidden sm:inline text-sm">{t("引用")}</span>
              </Button>
              <Button variant="ghost" color="gray" size="2" onClick={insertUnorderedList} title={t("列表")} className="h-9 px-2">
                <ListBullets size={18} />
                <span className="hidden sm:inline text-sm">{t("列表")}</span>
              </Button>
              <Button variant="ghost" color="gray" size="2" onClick={insertOrderedList} title={t("编号")} className="h-9 px-2">
                <ListNumbers size={18} />
                <span className="hidden sm:inline text-sm">{t("编号")}</span>
              </Button>
              <Button variant="ghost" color="gray" size="2" onClick={insertLink} title={t("链接")} className="h-9 px-2">
                <LinkSimple size={18} />
                <span className="hidden sm:inline text-sm">{t("链接")}</span>
              </Button>
            </div>
            <div className="px-3 py-3">
              <TextArea
                ref={textareaRef}
                value={value}
                placeholder={t("写下你的评论...")}
                className="min-h-[64px] resize-none overflow-y-auto border border-white/10 bg-black/20 text-sm text-white/80 outline-none placeholder:text-white/30"
                style={{ borderRadius: "10px" }}
                onChange={(e) => onChange(e.target.value)}
              />
            </div>
          </>
        ) : (
          <div className="min-h-[120px] px-3 py-3">
            {value.trim() ? (
              <div
                className="break-words text-sm leading-6 text-white/80"
                dangerouslySetInnerHTML={{ __html: renderCommentMarkdownHtml(value) }}
              />
            ) : (
              <p className="text-sm text-white/30">{t("没有可预览的内容")}</p>
            )}
          </div>
        )}

        {!plain && isEditing && noticeDraft && onNoticeDraftChange ? (
          <div className="border-b border-white/10 bg-white/[0.02] px-3 py-2">
            <label className="inline-flex items-center gap-2 text-xs text-white/50">
              <Switch
                checked={noticeDraft.enabled}
                onCheckedChange={(checked) =>
                  onNoticeDraftChange({ ...noticeDraft, enabled: checked })
                }
              />
              {t("同步更新审核通知（撤回后重发）")}</label>
            {noticeDraft.enabled ? (
              <div className="mt-2 flex flex-col gap-2">
                <input
                  value={noticeDraft.title}
                  onChange={(e) =>
                    onNoticeDraftChange({ ...noticeDraft, title: e.target.value })
                  }
                  placeholder={t("通知标题")}
                  className="w-full rounded-[10px] border border-white/10 bg-black/20 px-3 py-2 text-sm text-white/80 outline-none placeholder:text-white/30"
                />
                <textarea
                  value={noticeDraft.body}
                  onChange={(e) =>
                    onNoticeDraftChange({ ...noticeDraft, body: e.target.value })
                  }
                  placeholder={t("通知正文")}
                  className="min-h-[72px] w-full resize-y rounded-[10px] border border-white/10 bg-black/20 px-3 py-2 text-sm text-white/80 outline-none placeholder:text-white/30"
                />
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-3 border-t border-white/10 bg-white/[0.02] px-3 py-2">
          {!plain && (
            <label className="inline-flex items-center gap-2 text-xs text-white/50">
              <Switch checked={tagEnabled} onCheckedChange={handleTagToggle} />
              {t("NEEDFIX 标签")}</label>
          )}
          <div className="ml-auto">
            <Button size="2" disabled={!canSubmit} onClick={handleSubmit} className="gap-1.5">
              {!submitting ? <PaperPlaneRight size={14} /> : null}
              {submitting ? t("发送中...") : isReplying ? t("回复评论") : isEditing ? t("更新评论") : t("发送评论")}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
