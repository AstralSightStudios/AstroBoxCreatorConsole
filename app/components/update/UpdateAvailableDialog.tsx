import { useCcI18n } from "~/i18n/core";
import { DownloadSimpleIcon } from "@phosphor-icons/react";
import { Button, Dialog, Flex } from "~/components/ScaleAwareThemes";
import { ScrollArea } from "~/components/scroll-area";
import { useMemo } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  ignoreTag,
  isTauriRuntime,
  resolveUpdateDownloadUrl,
  type UpdateInfo,
} from "~/logic/update/update-checker";
import { useUpdateTarget } from "~/logic/update/use-update-target";
import { renderCommentMarkdownHtml } from "~/routes/resreview/utils/comment";

interface UpdateAvailableDialogProps {
  info: UpdateInfo | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export default function UpdateAvailableDialog({
  info,
  open,
  onOpenChange,
}: UpdateAvailableDialogProps) {
  const { t } = useCcI18n();
  const { platform, arch, isLoading } = useUpdateTarget(open);
  const notesHtml = useMemo(
    () => renderCommentMarkdownHtml(info?.body || "").trim(),
    [info?.body],
  );
  if (!info) return null;

  const handleDownload = () => {
    // 有兼容的安装包时直接下载，否则打开发布页。
    const url = resolveUpdateDownloadUrl(info, platform, arch);
    if (isTauriRuntime()) {
      openUrl(url).catch(() => window.open(url, "_blank", "noopener,noreferrer"));
      return;
    }
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const handleIgnore = () => {
    ignoreTag(info.tagName);
    onOpenChange(false);
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Content
        maxWidth="min(560px, calc(var(--ui-viewport-width, 100vw) - 2rem))"
        className="min-w-0"
      >
        <Dialog.Title className="break-words">{t("发现新版本")} {info.name}</Dialog.Title>



        <ScrollArea className="mb-4 max-h-[var(--ui-viewport-height-46pct)] overflow-hidden rounded-lg border border-white/10 bg-white/[0.02]">
          <div className="min-w-0 break-words p-3 text-[13px] leading-relaxed text-white/80">
            {notesHtml ? (
              <div dangerouslySetInnerHTML={{ __html: notesHtml }} />
            ) : (
              <p className="text-white/40">{t("本次更新暂无说明。")}</p>
            )}
          </div>
        </ScrollArea>

        <Flex justify="between" align="center" wrap="wrap" gap="2">
          <Button variant="soft" color="gray" onClick={handleIgnore}>
            {t("忽略此版本")}</Button>
          <Flex gap="2" align="center" wrap="wrap" justify="end">
            <Button variant="soft" color="gray" onClick={() => onOpenChange(false)}>
              {t("取消")}</Button>
            <Button disabled={isLoading} onClick={handleDownload}>
              <DownloadSimpleIcon size={15} />
              {t("下载更新")}</Button>
          </Flex>
        </Flex>
      </Dialog.Content>
    </Dialog.Root>
  );
}
