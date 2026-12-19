import { useCcI18n, ccT } from "~/i18n/core";
import {
  AlertDialog,
  Badge,
  Button,
  Callout,
  Select,
  Spinner,
  Table,
  TextField,
} from "~/components/ScaleAwareThemes";
import {
  ArrowCounterClockwiseIcon,
  ArrowsClockwiseIcon,
  CheckIcon,
  CopyIcon,
  DownloadSimpleIcon,
  PlusIcon,
  ProhibitIcon,
  TicketIcon,
  TrashIcon,
  WarningOctagonIcon,
} from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Pager, useServerPagination } from "~/components/pager";
import { serverPageSlice } from "~/logic/pagination";
import {
  createCdkBatch,
  getSellerManageCounts,
  pageSellerCdks,
  restoreSellerCdk,
  revokeSellerCdk,
  type CdkStatus,
  type CreateCdkBatchResponse,
} from "~/api/astrobox/order";
import { CdkSkuSelect } from "~/components/resource/CdkSkuSelect";
import { loadDeviceNameMap } from "~/logic/devices/catalog";
import { useDebouncedValue } from "~/logic/use-debounced-value";
import { loadOwnedCatalogResourcesForCurrentUser } from "~/logic/publish/resources";
import { SectionCard } from "~/routes/resource/publish/components/shared";

async function copyToClipboard(text: string, successMessage = ccT("已复制")) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(successMessage);
  } catch (err) {
    toast.error(ccT("复制失败：") + ((err as Error)?.message || ccT("未知错误")));
  }
}

function downloadTextFile(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

const CDK_STATUS_META: Record<
  CdkStatus,
  { label: string; color: "green" | "blue" | "red" }
> = {
  available: { label: "未使用", color: "green" },
  redeemed: { label: "已兑换", color: "blue" },
  revoked: { label: "已作废", color: "red" },
};

/** CDK 管理：批量生成兑换码并查看使用状态。 */
export function CdkManager() {
  const { t } = useCcI18n();
const queryClient = useQueryClient();
const [resourceId, setResourceId] = useState("");
const [deviceId, setDeviceId] = useState<string | undefined>("");
const [quantity, setQuantity] = useState("10");
const [statusFilter, setStatusFilter] = useState<"all" | CdkStatus>("all");
const [keyword, setKeyword] = useState("");
const [generatedBatch, setGeneratedBatch] = useState<CreateCdkBatchResponse>();
const generatedCodes = generatedBatch?.resourceId === resourceId ? generatedBatch.codes : [];
const { data: deviceNames } = useQuery({
  queryKey: ["deviceNameMap"],
  queryFn: loadDeviceNameMap,
  staleTime: Infinity,
  retry: false,
});

const {
  data: ownedResources = [],
  isLoading: resourcesLoading,
  error: resourcesErrorRaw,
} = useQuery({
  queryKey: ["ownedCatalogResources"],
  queryFn: loadOwnedCatalogResourcesForCurrentUser,
});

const resourcesError = resourcesErrorRaw
  ? (resourcesErrorRaw as Error).message || t("加载失败")
  : "";

const selectedResource = useMemo(
  () => ownedResources.find((item) => item.entry.id === resourceId),
  [ownedResources, resourceId],
);

const deviceOptions = useMemo(() => {
  if (!selectedResource) return [] as string[];
  return selectedResource.entry.devices
    .split(";")
    .map((item) => item.trim())
    .filter(Boolean);
}, [selectedResource]);

useEffect(() => {
  setDeviceId((prev) =>
    prev === undefined || deviceOptions.includes(prev) ? prev : deviceOptions[0] ?? "",
  );
  setGeneratedBatch(undefined);
}, [resourceId, deviceOptions]);

// 搜索、状态筛选与分页都交给服务端：旧接口一次最多 500 条，超过的部分既看不到也搜不到
const searchText = useDebouncedValue(keyword.trim());
const { page: pageNo, pageSize, setPage, setPageSize } = useServerPagination({
  resetKey: [resourceId, statusFilter, searchText].join("\u0000"),
});

const {
  data: cdkPage,
  isLoading: cdksLoading,
  error: cdksErrorRaw,
  refetch: refetchCdks,
  isFetching: cdksFetching,
} = useQuery({
  queryKey: ["sellerCdks", resourceId, "list", statusFilter, searchText, pageNo, pageSize],
  queryFn: () =>
    pageSellerCdks({
      resourceId,
      status: statusFilter === "all" ? undefined : statusFilter,
      search: searchText || undefined,
      page: pageNo,
      pageSize,
    }),
  enabled: Boolean(resourceId),
  placeholderData: keepPreviousData,
});
const cdks = cdkPage?.items ?? [];
const page = serverPageSlice(cdkPage, { page: pageNo, pageSize });

// 「复制未使用」要的是全部未使用的码，而不是当前这一页
const { data: counts } = useQuery({
  queryKey: ["sellerCdks", resourceId, "counts"],
  queryFn: () => getSellerManageCounts({ resourceId }),
  enabled: Boolean(resourceId),
});
const availableCount = counts?.unredeemedCdks.active ?? 0;
const [copyingAll, setCopyingAll] = useState(false);
const copyAllAvailable = async () => {
  setCopyingAll(true);
  try {
    const codes: string[] = [];
    for (let next = 1; ; next++) {
      const res = await pageSellerCdks({ resourceId, status: "available", page: next, pageSize: 100 });
      // 服务端会把越界页码夹回最后一页；页码对不上说明已经取完，别把最后一页再收一遍
      if (res.page < next) break;
      codes.push(...res.items.map((item) => item.code));
      if (codes.length >= res.total || res.items.length === 0) break;
    }
    await copyToClipboard(codes.join("\n"), t("已复制 {1} 个未使用 CDK", [codes.length]));
  } catch (err) {
    toast.error(ccT("读取未使用 CDK 失败：") + ((err as Error)?.message || ccT("未知错误")));
  } finally {
    setCopyingAll(false);
  }
};

const cdksError = cdksErrorRaw
  ? (cdksErrorRaw as Error).message || t("加载失败")
  : "";

const generateMutation = useMutation({
  mutationFn: createCdkBatch,
  onSuccess: (res) => {
    setGeneratedBatch(res);
    toast.success(t("已生成 {1} 个 CDK", [res.codes.length]));
    void queryClient.invalidateQueries({ queryKey: ["sellerCdks", res.resourceId] });
    void queryClient.invalidateQueries({ queryKey: ["sellerUnredeemedCdks", res.resourceId] });
  },
  onError: (err) => {
    toast.error((err as Error)?.message || ccT("生成失败"));
  },
});

const revokeCdkMutation = useMutation({
  mutationFn: (code: string) => revokeSellerCdk({ resourceId, code }),
  onSuccess: () => {
    toast.success(t("已作废该 CDK，用户将无法兑换"));
    void queryClient.invalidateQueries({ queryKey: ["sellerCdks", resourceId] });
    void queryClient.invalidateQueries({ queryKey: ["sellerUnredeemedCdks", resourceId] });
  },
  onError: (err) => toast.error((err as Error)?.message || ccT("作废失败")),
});

const restoreCdkMutation = useMutation({
  mutationFn: (code: string) => restoreSellerCdk({ resourceId, code }),
  onSuccess: () => {
    toast.success(t("已恢复该 CDK 为未使用状态"));
    void queryClient.invalidateQueries({ queryKey: ["sellerCdks", resourceId] });
    void queryClient.invalidateQueries({ queryKey: ["sellerUnredeemedCdks", resourceId] });
  },
  onError: (err) => toast.error((err as Error)?.message || ccT("恢复失败")),
});

const handleGenerate = () => {
  if (!resourceId) {
    toast.error(ccT("请先选择资源"));
    return;
  }
  if (deviceId !== undefined && !deviceId.trim()) {
    toast.error(ccT("请选择或填写设备"));
    return;
  }
  const qty = Number.parseInt(quantity, 10);
  if (!Number.isFinite(qty) || qty < 1) {
    toast.error(ccT("数量需为不小于 1 的整数"));
    return;
  }
  if (qty > 200) {
    toast.error(ccT("单次最多生成 200 个"));
    return;
  }
  generateMutation.mutate({ resourceId, deviceId: deviceId?.trim(), quantity: qty });
};


return (
  <SectionCard title={t("CDK 激活码管理")}>
    <div className="flex flex-col gap-4">
      {resourcesError && (
        <Callout.Root color="red" variant="soft" className="bg-transparent! p-3!">
          <Callout.Icon>
            <WarningOctagonIcon size={16} weight="fill" />
          </Callout.Icon>
          <Callout.Text className="font-semibold">
            {t("加载资源失败：")}{resourcesError}
          </Callout.Text>
        </Callout.Root>
      )}

      {resourcesLoading && (
        <div className="flex items-center gap-2 px-1 py-4 text-white/60">
          <Spinner size="2" />
          <span className="text-sm">{t("正在加载资源列表...")}</span>
        </div>
      )}

      {!resourcesLoading && !resourcesError && ownedResources.length === 0 && (
        <div className="rounded-lg border border-dashed border-white/10 bg-black/20 px-4 py-6 text-center text-sm text-white/60">
          {t("没有可管理的已发布资源（需先登录 GitHub 且有归属你的资源）。")}</div>
      )}

      {!resourcesLoading && ownedResources.length > 0 && (
        <>
          <div className="grid gap-3 rounded-xl border border-white/10 bg-black/20 p-3.5 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,0.7fr)_auto] md:items-end">
            <label className="flex flex-col gap-1.5">
              <span className="text-xs text-white/55">{t("资源")}</span>
              <Select.Root value={resourceId} onValueChange={setResourceId}>
                <Select.Trigger placeholder={t("选择资源")} className="w-full" />
                <Select.Content position="popper">
                  {ownedResources.map((item) => (
                    <Select.Item key={item.entry.id} value={item.entry.id}>
                      {item.entry.name || item.entry.id}
                    </Select.Item>
                  ))}
                </Select.Content>
              </Select.Root>
            </label>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs text-white/55" htmlFor="batch-cdk-device">{t("设备款式")}</label>
              <CdkSkuSelect
                id="batch-cdk-device"
                deviceId={deviceId}
                onDeviceChange={setDeviceId}
                devices={deviceOptions}
                names={deviceNames}
                disabled={!resourceId || generateMutation.isPending}
              />
            </div>

            <label className="flex flex-col gap-1.5">
              <span className="text-xs text-white/55">{t("数量（1-200）")}</span>
              <TextField.Root
                size="2"
                type="number"
                min={1}
                max={200}
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                radius="large"
              />
            </label>

            <Button
              size="2"
              onClick={handleGenerate}
              disabled={generateMutation.isPending || !resourceId}
              className="max-md:mt-1"
            >
              {generateMutation.isPending ? (
                <Spinner size="2" />
              ) : (
                <>
                  <TicketIcon size={16} />
                  {t("批量生成")}</>
              )}
            </Button>
          </div>

          {generatedBatch && generatedCodes.length > 0 && (
            <div className="rounded-xl border border-green-500/20 bg-green-500/5 p-3.5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 text-sm font-medium text-white tabular-nums">
                  {t("本次生成")} {generatedCodes.length} {t("个 CDK")}</span>
                <div className="ml-auto flex shrink-0 flex-wrap gap-2">
                  <Button
                    size="1"
                    variant="soft"
                    onClick={() =>
                      void copyToClipboard(
                        generatedCodes.join("\n"),
                        t("已复制全部 CDK"),
                      )
                    }
                  >
                    <CopyIcon size={14} />
                    {t("复制全部")}</Button>
                  <Button
                    size="1"
                    variant="soft"
                    onClick={() =>
                      downloadTextFile(
                        `cdk-${generatedBatch.resourceId}-${generatedBatch.deviceId || "universal"}-${generatedBatch.batchId}.txt`,
                        generatedCodes.join("\n"),
                      )
                    }
                  >
                    <DownloadSimpleIcon size={14} />
                    {t("导出")}</Button>
                </div>
              </div>
              <div className="max-h-40 overflow-y-auto rounded-lg bg-black/30 p-2 font-mono-sarasa text-xs leading-6 text-white/80">
                {generatedCodes.map((code) => (
                  <div key={code} className="break-all">
                    {code}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-white/80">{t("已生成的 CDK")}</span>
            <Select.Root
              value={statusFilter}
              onValueChange={(value) =>
                setStatusFilter(value as "all" | CdkStatus)
              }
            >
              <Select.Trigger />
              <Select.Content position="popper">
                <Select.Item value="all">{t("全部状态")}</Select.Item>
                <Select.Item value="available">{t("未使用")}</Select.Item>
                <Select.Item value="redeemed">{t("已兑换")}</Select.Item>
                <Select.Item value="revoked">{t("已作废")}</Select.Item>
              </Select.Content>
            </Select.Root>
            <TextField.Root
              size="1"
              placeholder={t("搜索 CDK / 设备 / 兑换者")}
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              radius="large"
              className="w-56 max-w-full"
            />
            <Button
              size="1"
              variant="soft"
              color="gray"
              disabled={!resourceId || cdksFetching}
              onClick={() => void refetchCdks()}
            >
              {cdksFetching ? <Spinner size="1" /> : <ArrowsClockwiseIcon size={14} />}
              {t("刷新")}</Button>
            {availableCount > 0 && (
              <Button
                size="1"
                variant="soft"
                disabled={copyingAll}
                onClick={() => void copyAllAvailable()}
              >
                {copyingAll ? <Spinner size="1" /> : <CopyIcon size={14} />}
                {t("复制未使用（")}{availableCount}）
              </Button>
            )}
          </div>

          {!resourceId && (
            <div className="rounded-lg border border-dashed border-white/10 bg-black/20 px-4 py-6 text-center text-sm text-white/60">
              {t("选择资源后查看其 CDK。")}</div>
          )}

          {resourceId && cdksError && (
            <Callout.Root
              color="red"
              variant="soft"
              className="bg-transparent! p-3!"
            >
              <Callout.Icon>
                <WarningOctagonIcon size={16} weight="fill" />
              </Callout.Icon>
              <Callout.Text className="font-semibold">
                {t("加载 CDK 失败：")}{cdksError}
              </Callout.Text>
            </Callout.Root>
          )}

          {resourceId && cdksLoading && (
            <div className="flex items-center gap-2 px-1 py-4 text-white/60">
              <Spinner size="2" />
              <span className="text-sm">{t("正在加载 CDK...")}</span>
            </div>
          )}

          {resourceId && !cdksLoading && !cdksError && cdks.length === 0 && !searchText && statusFilter === "all" && (
            <div className="rounded-lg border border-dashed border-white/10 bg-black/20 px-4 py-6 text-center text-sm text-white/60">
              {t("该资源还没有 CDK，使用上方表单生成。")}</div>
          )}

          {resourceId && !cdksLoading && !cdksError && cdks.length > 0 && (
            <div className="w-full overflow-x-auto">
              <Table.Root className="w-full min-w-150">
                <Table.Header>
                  <Table.Row>
                    <Table.ColumnHeaderCell>CDK</Table.ColumnHeaderCell>
                    <Table.ColumnHeaderCell>{t("设备")}</Table.ColumnHeaderCell>
                    <Table.ColumnHeaderCell>{t("状态")}</Table.ColumnHeaderCell>
                    <Table.ColumnHeaderCell>{t("兑换者")}</Table.ColumnHeaderCell>
                    <Table.ColumnHeaderCell>{t("创建时间")}</Table.ColumnHeaderCell>
                    <Table.ColumnHeaderCell className="w-16">
                      {t("操作")}</Table.ColumnHeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {page.items.map((item) => (
                    <Table.Row key={item.code}>
                      <Table.Cell>
                        <code className="rounded bg-white/10 px-1.5 py-0.5 font-mono-sarasa text-xs text-white/85">
                          {item.code}
                        </code>
                      </Table.Cell>
                      <Table.Cell>
                        {item.universal && <Badge variant="soft" color="gray">{t("通用 CDK")}</Badge>}
                        {item.deviceId && <span className={item.universal ? "ml-2" : undefined}>{deviceNames?.get(item.deviceId) || item.deviceId}</span>}
                      </Table.Cell>
                      <Table.Cell>
                        <Badge color={CDK_STATUS_META[item.status].color} variant="soft">
                          {t(CDK_STATUS_META[item.status].label)}
                        </Badge>
                      </Table.Cell>
                      <Table.Cell>
                        <span className="text-xs text-white/60">
                          {item.redeemedByUserId || "--"}
                        </span>
                      </Table.Cell>
                      <Table.Cell>
                        <span className="text-sm text-white/70">
                          {item.createdAt
                            ? new Date(item.createdAt).toLocaleString()
                            : "--"}
                        </span>
                      </Table.Cell>
                      <Table.Cell>
                        <div className="flex items-center gap-1">
                          <Button
                            size="1"
                            variant="ghost"
                            onClick={() => void copyToClipboard(item.code)}
                            title={t("复制 CDK")}
                          >
                            <CopyIcon size={14} />
                          </Button>
                          {item.status === "available" && (
                            <Button
                              size="1"
                              variant="ghost"
                              color="red"
                              disabled={revokeCdkMutation.isPending}
                              onClick={() => revokeCdkMutation.mutate(item.code)}
                              title={t("取消激活（作废该 CDK）")}
                            >
                              <ProhibitIcon size={14} />
                            </Button>
                          )}
                          {item.status === "revoked" && (
                            <Button
                              size="1"
                              variant="ghost"
                              color="green"
                              disabled={restoreCdkMutation.isPending}
                              onClick={() => restoreCdkMutation.mutate(item.code)}
                              title={t("恢复为可用")}
                            >
                              <ArrowCounterClockwiseIcon size={14} />
                            </Button>
                          )}
                        </div>
                      </Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table.Root>
            </div>
          )}

          {resourceId && !cdksLoading && !cdksError && cdks.length === 0 && (searchText || statusFilter !== "all") && (
            <div className="rounded-lg border border-dashed border-white/10 bg-black/20 px-4 py-6 text-center text-sm text-white/60">
              {t("没有符合搜索条件的 CDK。")}</div>
          )}

          {resourceId && !cdksLoading && !cdksError && (
            <Pager slice={page} onPageChange={setPage} onPageSizeChange={setPageSize} />
          )}
        </>
      )}
    </div>
  </SectionCard>
);
}
