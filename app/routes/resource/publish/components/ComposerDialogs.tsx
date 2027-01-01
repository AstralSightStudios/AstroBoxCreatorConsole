import { useCcI18n, ccT } from "~/i18n/core";
/**
 * 发布页的弹窗与草稿操作区。
 *
 * 这些区块只负责展示与派发意图，具体状态与副作用留在 new.tsx，
 * 因此这里不持有任何 state。
 */
import {
  AlertDialog,
  Button,
  Callout,
  Dialog,
  Popover,
  Text,
} from "~/components/ScaleAwareThemes";
import { ScrollArea } from "~/components/scroll-area";
import {
  ArchiveIcon,
  ClockIcon,
  FloppyDiskIcon,
  TrashIcon,
  WarningDiamondIcon,
} from "@phosphor-icons/react";
import type { PublishDraft } from "~/logic/publish/publish-drafts";
import type { UnpaidEncryptionCheck } from "~/logic/publish/unpaid-encryption";
import type { PaidTypeConsistencyCheck } from "~/logic/publish/paid-type-consistency";
import type { DeviceOption, DownloadInput } from "./types";

function deviceLabel(
  sortedDeviceOptions: DeviceOption[],
  platformId: string,
): string {
  return (
    sortedDeviceOptions.find((opt) => opt.id === platformId)?.name ||
    platformId ||
    ccT("未选设备")
  );
}

/** 恢复自动保存草稿的确认框。 */
export function AutoSaveRestoreDialog({
  open,
  savedAtLabel,
  onDismiss,
  onRestore,
}: {
  open: boolean;
  savedAtLabel: string;
  onDismiss: () => void;
  onRestore: () => void;
}) {
  const { t } = useCcI18n();
  return (
    <AlertDialog.Root open={open}>
      <AlertDialog.Content maxWidth="420px">
        <AlertDialog.Title>{t("发现未保存的草稿")}</AlertDialog.Title>
        <AlertDialog.Description size="2">
          {t("检测到上次未保存的内容（")}{savedAtLabel}
          {t("），是否恢复？")}</AlertDialog.Description>
        <div className="flex justify-end gap-3 mt-4">
          <AlertDialog.Action>
            <Button variant="soft" color="gray" onClick={onDismiss}>
              {t("丢弃")}</Button>
          </AlertDialog.Action>
          <AlertDialog.Action>
            <Button variant="solid" onClick={onRestore}>
              {t("恢复内容")}</Button>
          </AlertDialog.Action>
        </div>
      </AlertDialog.Content>
    </AlertDialog.Root>
  );
}

/** 未填写 versionCode 的拦截框。只针对本次导入/替换的包体，只能返回填写。 */
export function VersionCodeWarningDialog({
  rows,
  sortedDeviceOptions,
  onLocate,
  onClose,
}: {
  rows: DownloadInput[] | null;
  sortedDeviceOptions: DeviceOption[];
  onLocate: (rows: DownloadInput[]) => void;
  onClose: () => void;
}) {
  const { t } = useCcI18n();
  return (
    <Dialog.Root
      open={rows !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Content maxWidth="440px">
        <Dialog.Title>{t("未填写 versionCode")}</Dialog.Title>
        <Dialog.Description size="2">
          {t("以下本次导入或替换的包体未填写 versionCode。未填写 versionCode 将导致 AstroBox 无法为用户自动检查更新，填写后方可继续。")}</Dialog.Description>
        <div className="mt-3 flex flex-col gap-1.5">
          {(rows ?? []).map((row, index) => (
            <div
              key={row.uid}
              className="rounded-md border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-100"
            >
              {sortedDeviceOptions.find((opt) => opt.id === row.platformId)
                ?.name ||
                row.platformId ||
                t("第 {1} 行", [index + 1])}
              {t("：未填写 versionCode")}</div>
          ))}
        </div>
        <div className="flex justify-end gap-3 mt-4">
          <Button
            variant="solid"
            onClick={() => {
              if (rows) onLocate(rows);
              onClose();
            }}
          >
            {t("返回填写")}</Button>
        </div>
      </Dialog.Content>
    </Dialog.Root>
  );
}

/**
 * 作者一个都没关联 AstroBox 账号时的提醒框。
 *
 * 只是提醒，不阻拦：绑定与否是创作者的自由，「仍要继续」始终可达。之所以在
 * 「下一步」时弹而不是提交时，是因为到提交那一步资源文件已经传完，回退成本高。
 */
export function UnboundAuthorNoticeDialog({
  open,
  detail,
  onLocate,
  onContinue,
  onClose,
}: {
  open: boolean;
  /** 由 unboundAuthorNotice 生成的提醒正文。 */
  detail: string;
  /** 回到表单并高亮作者区块。 */
  onLocate: () => void;
  onContinue: () => void;
  onClose: () => void;
}) {
  const { t } = useCcI18n();
  return (
    <AlertDialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <AlertDialog.Content maxWidth="440px">
        <AlertDialog.Title className="flex items-center gap-2 text-amber-100">
          <WarningDiamondIcon size={20} weight="fill" />
          {t("没有作者关联 AstroBox 账号")}</AlertDialog.Title>
        <Callout.Root color="amber" size="1" className="mt-3">
          <Callout.Icon>
            <WarningDiamondIcon size={16} weight="fill" />
          </Callout.Icon>
          <Callout.Text>{detail}</Callout.Text>
        </Callout.Root>
        <div className="mt-4 flex justify-end gap-3">
          <AlertDialog.Cancel>
            <Button variant="soft" color="gray">
              {t("返回作者设置")}</Button>
          </AlertDialog.Cancel>
          <AlertDialog.Action>
            <Button variant="solid" onClick={onContinue}>
              {t("仍要继续")}</Button>
          </AlertDialog.Action>
        </div>
      </AlertDialog.Content>
    </AlertDialog.Root>
  );
}

/** versionCode 未递增的拦截框。 */
export function VersionIncrementWarningDialog({
  rows,
  sortedDeviceOptions,
  onLocate,
  onClose,
}: {
  rows: DownloadInput[] | null;
  sortedDeviceOptions: DeviceOption[];
  onLocate: (rows: DownloadInput[]) => void;
  onClose: () => void;
}) {
  const { t } = useCcI18n();
  return (
    <Dialog.Root
      open={rows !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Content maxWidth="460px">
        <Dialog.Title>{t("versionCode 未递增")}</Dialog.Title>
        <Dialog.Description size="2">
          {t("以下设备的包体已更新，但 versionCode 未大于上次的值，用户将无法检测到更新。")}</Dialog.Description>
        <div className="mt-3 flex flex-col gap-1.5">
          {(rows ?? []).map((row) => {
            const previousVersion =
              row.previousVersion?.trim() || row.replacedVersion?.trim();
            const previousVersionCode =
              row.previousVersionCode ?? row.replacedVersionCode;
            const versionChangedSameCode =
              Boolean(previousVersion) &&
              Boolean(row.version?.trim()) &&
              row.version!.trim() !== previousVersion &&
              row.versionCode !== undefined &&
              previousVersionCode !== undefined &&
              row.versionCode === previousVersionCode;
            return (
              <div
                key={row.uid}
                className="rounded-md border border-red-400/30 bg-red-500/10 px-3 py-2 text-sm text-red-100"
              >
                {deviceLabel(sortedDeviceOptions, row.platformId)}
                ：versionCode {row.versionCode} {t("≤ 上次")}{" "}
                {previousVersionCode ?? "?"}
                {versionChangedSameCode && (
                  <p className="mt-1 text-xs leading-relaxed text-amber-200/85">
                    {t("version 已从")} {previousVersion} {t("变为")} {row.version}{t("，但 versionCode 未变化。")}</p>
                )}
                {/*
                  逐行标注能否就地改。不可改写的包体处理方式各不相同，混在一句
                  「请修改版本」里，创作者会点开编辑框才发现改不了。具体原因取自
                  包体解析结果，避免把 .canopus 也套上 rpk 的签名文案。
                */}
                {row.packageWritable === false && (
                  <p className="mt-1 text-xs leading-relaxed text-amber-200/85">
                    {row.packageUnwritableReason ??
                      t("该包体无法在控制台内改版本，请按构建工具链重新打包后再导入。")}
                  </p>
                )}
              </div>
            );
          })}
        </div>
        <div className="mt-4 flex justify-end gap-3">
          <Button
            variant="solid"
            onClick={() => {
              if (rows) onLocate(rows);
              onClose();
            }}
          >
            {t("返回修改")}</Button>
        </div>
      </Dialog.Content>
    </Dialog.Root>
  );
}

/**
 * 「更新仓库」前的解锁方式确认。
 *
 * 加密只负责保护包体本身，不代表平台知道应该用什么方式解锁。走爱发电销售时
 * 必须配置同资源 ID 的付费 SKU；自建激活、外部授权或包体内自带激活校验时
 * 可以不配置 SKU。这里不拦截后一种合法用法，由创作者确认后继续。
 */
export function UnpaidEncryptionWarningDialog({
  warning,
  sortedDeviceOptions,
  onContinue,
  onClose,
}: {
  warning: Exclude<UnpaidEncryptionCheck, { status: "ok" }> | null;
  sortedDeviceOptions: DeviceOption[];
  onContinue: () => void;
  onClose: () => void;
}) {
  const { t } = useCcI18n();
  return (
    <AlertDialog.Root
      open={warning !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <AlertDialog.Content maxWidth="480px">
        <AlertDialog.Title>{t("确认加密资源的解锁方式")}</AlertDialog.Title>
        <AlertDialog.Description size="2">
          {warning?.status === "unknown"
            ? t("无法确认资源 ID「{1}」的付费配置（{2}）。以下设备启用了加密上传：", [warning.resourceId, warning.error])
            : t("资源 ID「{1}」下的以下加密设备尚未配置付费 SKU：", [warning?.resourceId ?? ""])}
        </AlertDialog.Description>
        <div className="mt-3 flex flex-col gap-1.5">
          {(warning?.deviceIds ?? []).map((deviceId) => (
            <div
              key={deviceId}
              className="rounded-md border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-100"
            >
              {deviceLabel(sortedDeviceOptions, deviceId)}
            </div>
          ))}
        </div>
        <div className="mt-3 flex flex-col gap-2">
          <Text as="p" size="2">
            {t("如果要通过爱发电解锁，请返回并在同一资源 ID 下配置对应的付费 SKU。未配置 SKU 时，文件会加密，任何用户都可以解密和下载；配置后，只有购买了对应爱发电链接的商品后才能下载解密。")}
          </Text>
          <Text as="p" size="2">
            {t("如果使用自建激活或第三方授权流程，或者包体内已经包含激活校验逻辑，可以不配置 SKU，继续提交即可。")}
          </Text>
        </div>
        <div className="mt-4 flex justify-end gap-3">
          <AlertDialog.Cancel>
            <Button variant="soft" color="gray">
              {t("返回配置")}</Button>
          </AlertDialog.Cancel>
          <AlertDialog.Action>
            <Button variant="solid" color="red" onClick={onContinue}>
              {t("继续提交")}</Button>
          </AlertDialog.Action>
        </div>
      </AlertDialog.Content>
    </AlertDialog.Root>
  );
}

/**
 * 「更新仓库」前的提醒：目录付费类型为免费，但服务端已配置启用中的付费 SKU。
 * 不拦截（创作者确认后仍可继续），审核侧会判不通过并要求修正。
 */
export function PaidTypeWarningDialog({
  warning,
  sortedDeviceOptions,
  onContinue,
  onClose,
}: {
  warning: Extract<PaidTypeConsistencyCheck, { status: "mismatch" }> | null;
  sortedDeviceOptions: DeviceOption[];
  onContinue: () => void;
  onClose: () => void;
}) {
  const { t } = useCcI18n();
  return (
    <AlertDialog.Root
      open={warning !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <AlertDialog.Content maxWidth="480px">
        <AlertDialog.Title>{t("付费 SKU 与付费类型不一致")}</AlertDialog.Title>
        <AlertDialog.Description size="2">
          {t("资源 ID「")}{warning?.resourceId ?? ""}{t("」下存在启用中的付费 SKU，但当前「付费类型」标注为免费。以下设备必须购买后才能解锁：")}</AlertDialog.Description>
        <div className="mt-3 flex flex-col gap-1.5">
          {(warning?.deviceIds ?? []).map((deviceId) => (
            <div
              key={deviceId}
              className="rounded-md border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-100"
            >
              {deviceLabel(sortedDeviceOptions, deviceId)}
            </div>
          ))}
        </div>
        <Text as="p" size="2" className="mt-3">
          {t("这类资源会被商品页展示为免费，审核也会要求修正。请把「付费类型」改为「付费」或「强制付费」后再发布。是否仍要继续？")}</Text>
        <div className="mt-4 flex justify-end gap-3">
          <AlertDialog.Cancel>
            <Button variant="soft" color="gray">
              {t("返回修改")}</Button>
          </AlertDialog.Cancel>
          <AlertDialog.Action>
            <Button variant="solid" color="red" onClick={onContinue}>
              {t("仍要继续")}</Button>
          </AlertDialog.Action>
        </div>
      </AlertDialog.Content>
    </AlertDialog.Root>
  );
}

/** 保存草稿与草稿箱。仅新建资源时渲染。 */
export function DraftActions({
  draftName,
  draftNamePlaceholder,
  onDraftNameChange,
  saveDraftOpen,
  onSaveDraftOpenChange,
  onSaveDraft,
  popoverOpen,
  onPopoverOpenChange,
  drafts,
  formatDraftTime,
  onRestoreDraft,
  onDeleteDraft,
}: {
  draftName: string;
  draftNamePlaceholder: string;
  onDraftNameChange: (value: string) => void;
  saveDraftOpen: boolean;
  onSaveDraftOpenChange: (open: boolean) => void;
  onSaveDraft: () => void;
  popoverOpen: boolean;
  onPopoverOpenChange: (open: boolean) => void;
  drafts: PublishDraft[];
  formatDraftTime: (savedAt: number) => string;
  onRestoreDraft: (draft: PublishDraft) => void;
  onDeleteDraft: (id: string) => void;
}) {
  const { t } = useCcI18n();
  return (
    <div className="flex flex-col gap-1.5 px-3 w-full">
      <div className="flex gap-1.5">
        <AlertDialog.Root open={saveDraftOpen} onOpenChange={onSaveDraftOpenChange}>
          <AlertDialog.Trigger>
            <Button size="1" variant="soft" color="gray" className="text-xs! flex-1">
              <FloppyDiskIcon size={14} />
              {t("保存草稿")}</Button>
          </AlertDialog.Trigger>
          <AlertDialog.Content maxWidth="380px">
            <AlertDialog.Title>{t("保存草稿")}</AlertDialog.Title>
            <div className="mt-2">
              <input
                type="text"
                placeholder={draftNamePlaceholder}
                value={draftName}
                onChange={(e) => onDraftNameChange(e.target.value)}
                className="w-full rounded-md border border-white/15 bg-white/5 px-3 py-2 text-sm text-white placeholder:text-white/40 outline-none focus:border-blue-500/50"
              />
            </div>
            <div className="flex justify-end gap-3 mt-4">
              <AlertDialog.Cancel>
                <Button variant="soft" color="gray">
                  {t("取消")}</Button>
              </AlertDialog.Cancel>
              <AlertDialog.Action>
                <Button variant="solid" onClick={onSaveDraft}>
                  {t("保存")}</Button>
              </AlertDialog.Action>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Root>

        <Popover.Root open={popoverOpen} onOpenChange={onPopoverOpenChange}>
          <Popover.Trigger>
            <Button size="1" variant="soft" color="gray" className="text-xs! flex-1">
              <ArchiveIcon size={14} />
              {t("草稿箱")}</Button>
          </Popover.Trigger>
          <Popover.Content width="300px">
            <ScrollArea className="max-h-[360px]">
              <div className="flex flex-col gap-2">
                <Text size="2" weight="medium">
                  {t("已保存的草稿")}</Text>
                {drafts.length === 0 ? (
                  <Text size="1" color="gray" className="py-4 text-center">
                    {t("暂无草稿")}</Text>
                ) : (
                  <div className="flex flex-col gap-1">
                    {drafts.map((draft) => (
                      <div
                        key={draft.id}
                        className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-white/5 transition group"
                      >
                        <div className="flex-1 min-w-0">
                          <Text size="2" className="truncate block">
                            {draft.name}
                          </Text>
                          <Text size="1" color="gray" className="flex items-center gap-1">
                            <ClockIcon size={10} />
                            {formatDraftTime(draft.savedAt)}
                          </Text>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <Button
                            size="1"
                            variant="ghost"
                            onClick={() => onRestoreDraft(draft)}
                            className="mx-0! opacity-0 transition group-hover:opacity-100"
                          >
                            {t("恢复")}</Button>
                          <Button
                            size="1"
                            variant="ghost"
                            color="red"
                            onClick={() => onDeleteDraft(draft.id)}
                            className="mx-0! opacity-0 transition group-hover:opacity-100"
                          >
                            <TrashIcon size={12} />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </ScrollArea>
          </Popover.Content>
        </Popover.Root>
      </div>
    </div>
  );
}
