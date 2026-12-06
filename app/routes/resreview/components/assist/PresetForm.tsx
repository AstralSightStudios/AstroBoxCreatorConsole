import { useCcI18n } from "~/i18n/core";
import { useEffect, useMemo, useState } from "react";
import { Select, TextArea, TextField } from "~/components/ScaleAwareThemes";
import { CaretDownIcon, CaretUpIcon } from "@phosphor-icons/react";
import { guidelineLabel, resolveGuidelineRefs } from "~/logic/review-assist/guidelines";
import {
  composePresetReply,
  REVIEW_PRESET_ACTION_LABELS,
  REVIEW_PRESET_ACTIONS,
  type ReviewPresetAction,
  type ReviewPresetDraft,
} from "~/logic/review-assist/presets";
import { renderCommentMarkdownHtml } from "../../utils/comment";
import { GuidelineSelector } from "./GuidelinePicker";
import { describeReviewAssistError, useReviewGuidelines } from "./useReviewAssist";

export interface PresetFormProps {
  draft: ReviewPresetDraft;
  onDraftChange: (next: ReviewPresetDraft) => void;
  categories: string[];
  /** 表单可见时才请求准则（抽屉 / 弹窗关闭时不发请求）。 */
  active: boolean;
  error?: string;
}

/**
 * 预制回复的编辑表单，独立于外壳：审核弹窗用 Dialog 包它，管理页用抽屉包它。
 * 字段、准则选择、展开预览和校验提示都在这里，避免两处重复。
 */
export function PresetForm({
  draft,
  onDraftChange,
  categories,
  active,
  error,
}: PresetFormProps) {
  const { t } = useCcI18n();
  const guidelines = useReviewGuidelines(active);
  const [pickingRules, setPickingRules] = useState(false);

  useEffect(() => {
    if (!active) setPickingRules(false);
  }, [active]);

  const { entries, missing } = useMemo(
    () => resolveGuidelineRefs(guidelines.index, draft.rules),
    [guidelines.index, draft.rules],
  );
  const expanded = useMemo(
    () => composePresetReply(draft, guidelines.index),
    [draft, guidelines.index],
  );

  const patch = (next: Partial<ReviewPresetDraft>) =>
    onDraftChange({ ...draft, ...next });

  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3">
        <label className="flex flex-col gap-1 text-xs text-white/60">
          {t("标题")}<TextField.Root
            radius="large"
            value={draft.title}
            maxLength={80}
            placeholder={t("例如：封面比例不合适")}
            onChange={(event) => patch({ title: event.target.value })}
          />
        </label>
        <div className="flex flex-col gap-1.5 text-xs text-white/60">
          <label className="flex flex-col gap-1">
            {t("分组")}<TextField.Root
              radius="large"
              value={draft.category}
              maxLength={40}
              placeholder={t("直接输入新分组，或点下方已有分组")}
              onChange={(event) => patch({ category: event.target.value })}
            />
          </label>
          {categories.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {categories.map((category) => (
                <button
                  key={category}
                  type="button"
                  onClick={() => patch({ category })}
                  className={`rounded-full border px-2 py-0.5 text-[11px] transition ${
                    draft.category.trim() === category
                      ? "border-sky-400/40 bg-sky-500/15 text-sky-100"
                      : "border-white/10 bg-white/[0.04] text-white/50 hover:bg-white/10 hover:text-white/80"
                  }`}
                >
                  {category}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <label className="flex flex-col gap-1 text-xs text-white/60">
        {t("通常用于")}<Select.Root
          value={draft.action}
          onValueChange={(action) => patch({ action: action as ReviewPresetAction })}
        >
          <Select.Trigger radius="large" />
          <Select.Content position="popper">
            {REVIEW_PRESET_ACTIONS.map((action) => (
              <Select.Item key={action} value={action}>
                {REVIEW_PRESET_ACTION_LABELS[action]}
                {action === "comment" ? t("（准则写作「请参考」）") : t("（准则写作「不符合」）")}
              </Select.Item>
            ))}
          </Select.Content>
        </Select.Root>
      </label>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between text-xs text-white/60">
          <span>{t("引用的准则（原文按文档当前内容自动展开）")}</span>
          <button
            type="button"
            aria-label={pickingRules ? t("收起准则选择") : t("展开准则选择")}
            title={
              pickingRules
                ? t("收起")
                : draft.rules.length > 0
                  ? t("修改引用的准则")
                  : t("选择准则")
            }
            className="grid size-6 place-items-center rounded-md text-sky-200 transition hover:bg-white/10 hover:text-sky-100"
            onClick={() => setPickingRules((value) => !value)}
          >
            {pickingRules ? (
              <CaretUpIcon size={14} weight="bold" />
            ) : (
              <CaretDownIcon size={14} weight="bold" />
            )}
          </button>
        </div>
        {pickingRules ? (
          <div className="flex h-72 flex-col">
            {guidelines.error ? (
              <p className="text-xs text-red-300">
                {describeReviewAssistError(guidelines.error)}
              </p>
            ) : (
              <GuidelineSelector
                index={guidelines.index}
                selected={draft.rules}
                onChange={(rules) => patch({ rules })}
              />
            )}
          </div>
        ) : draft.rules.length === 0 ? (
          <p className="text-xs text-white/35">{t("未引用准则")}</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {entries.map((entry) => (
              <span
                key={entry.node.ref}
                className="rounded-full border border-sky-400/30 bg-sky-500/15 px-2.5 py-0.5 text-xs text-sky-100"
              >
                {guidelineLabel(entry)}
              </span>
            ))}
            {missing.map((ref) => (
              <span
                key={ref}
                className="rounded-full border border-amber-400/30 bg-amber-500/15 px-2.5 py-0.5 text-xs text-amber-100"
              >
                {ref}{t("（已不存在）")}</span>
            ))}
          </div>
        )}
      </div>

      <label className="flex flex-col gap-1 text-xs text-white/60">
        {t("正文（Markdown，不用抄写准则原文）")}<TextArea
          rows={7}
          radius="large"
          value={draft.body}
          maxLength={4000}
          placeholder={t("针对这类问题的固定说明，例如：头图需要图片宽高比为 1.5（3:2），最佳宽度为 1200px。")}
          onChange={(event) => patch({ body: event.target.value })}
        />
      </label>

      {expanded.text && (
        <div className="flex flex-col gap-1">
          <span className="text-xs text-white/60">{t("展开后真正会发出的话")}</span>
          <div className="max-h-48 overflow-y-auto rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2">
            <div
              className="break-words text-sm leading-6 text-white/75"
              dangerouslySetInnerHTML={{
                __html: renderCommentMarkdownHtml(expanded.text),
              }}
            />
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}
