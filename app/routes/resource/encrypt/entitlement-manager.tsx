import { useCcI18n, ccT } from "~/i18n/core";
import {
  AlertDialog,
  Avatar,
  Badge,
  Button,
  Callout,
  SegmentedControl,
  Select,
  Spinner,
  Switch,
  Table,
  TextField,
} from "~/components/ScaleAwareThemes";
import {
  ArrowCounterClockwiseIcon,
  ArrowsClockwiseIcon,
  CopyIcon,
  DeviceMobileIcon,
  LinkBreakIcon,
  ProhibitIcon,
  ShieldSlashIcon,
  TrashIcon,
  WarningOctagonIcon,
} from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Pager, useServerPagination } from "~/components/pager";
import { serverPageSlice } from "~/logic/pagination";
import {
  addSellerDeviceBlacklist,
  getSellerManageCounts,
  listDeviceBindingPolicies,
  pageSellerCdks,
  pageSellerDeviceBlacklist,
  pageSellerEntitlementGroups,
  pageSellerPublicOrders,
  listDodoNotices,
  removeSellerDeviceBlacklist,
  restoreSellerCdk,
  restoreSellerDeviceBinding,
  restoreSellerEntitlement,
  restoreSellerPublicOrder,
  revokeSellerCdk,
  revokeSellerDeviceBinding,
  revokeSellerEntitlement,
  revokeSellerPublicOrder,
  unbindSellerDeviceBinding,
  upsertDeviceBindingPolicy,
  type CdkListItem,
  type DeviceBlacklistScope,
  type SellerDeviceBinding,
  type SellerPublicOrder,
} from "~/api/astrobox/order";
import { formatEntitlementSource } from "~/logic/catalog/admin-labels";
import {
  MAX_REVOKE_REASON_LENGTH,
  buyerDisplayName,
  computeGroupDeviceSlots,
  groupSellerEntitlements,
  type EntitlementGroup,
} from "~/logic/catalog/seller-entitlements";
import { loadDeviceNameMap, loadDeviceTokenResolver } from "~/logic/devices/catalog";
import { useDebouncedValue } from "~/logic/use-debounced-value";
import { loadOwnedCatalogResourcesForCurrentUser } from "~/logic/publish/resources";
import { SectionCard } from "~/routes/resource/publish/components/shared";

type ManagerView = "entitlements" | "pendingOrders" | "unredeemedCdks" | "blacklist";

function DodoNotices() {
  const { t } = useCcI18n();
  const [page, setPage] = useState(1);
  const notices = useQuery({ queryKey: ["dodo-notices", page], queryFn: () => listDodoNotices(page) });
  return <div className="grid gap-3 rounded-xl border border-gray-6 p-3">
    <div>{t("全部作品的退款、争议与失败通知，仅记录状态，不自动变更权益。")}</div>
    {notices.isLoading && <Spinner />}
    {notices.error && <span>{notices.error.message}</span>}
    {notices.data?.items.length === 0 && <span>{t("暂无通知")}</span>}
    {notices.data?.items.map(item => <div key={item._id} className="break-all border-t border-gray-6 pt-2">
      <strong>{item.eventType} {item.partial === true ? t("部分退款") : item.partial === false ? t("全额退款") : ""}</strong>
      <div>{new Date(item.occurredAt).toLocaleString()}</div>
      {item.eventType === "series.fulfillment_required" && (
        <div className="text-amber-11">{t("系列订单需人工核对并补发")} · {item.buyerUserId}</div>
      )}
      {item.targets?.length ? item.targets.map(target => (
        <div key={JSON.stringify([target.resourceId, target.deviceId])}>{target.resourceId} · {target.deviceId}</div>
      )) : <div>{item.resourceId} {item.deviceId}</div>}
      <div>{item.paymentId} {item.reference}</div>
    </div>)}
    <div className="flex gap-2">
      <Button disabled={page === 1} onClick={() => setPage(page - 1)}>{t("上一页")}</Button>
      <Button disabled={!notices.data?.more} onClick={() => setPage(page + 1)}>{t("下一页")}</Button>
      <Button variant="soft" onClick={() => void notices.refetch()}>{t("刷新")}</Button>
    </div>
  </div>;
}
type StatusFilter = "all" | "active" | "revoked";

type RevokeModalTarget =
  | { kind: "entitlement"; group: EntitlementGroup }
  | { kind: "pendingOrder"; order: SellerPublicOrder }
  | { kind: "cdk"; cdk: CdkListItem }
  | { kind: "deviceBinding"; binding: SellerDeviceBinding; buyerLabel: string };

type BlacklistModalTarget = {
  deviceSerial: string;
  deviceName: string;
  buyerUserId: string;
  resourceId: string;
};

function formatTime(value: string) {
  if (!value) return "--";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "--" : parsed.toLocaleString();
}

async function copyText(text: string, message = ccT("已复制")) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(message);
  } catch {
    toast.error(ccT("复制失败"));
  }
}

/**
 * 已购用户管理：
 * - 已激活用户：查看权益、吊销/恢复、管理用户已绑定的硬件设备（解绑槽位 / 吊销设备 / 拉黑设备）
 * - 未兑换订单：查看已付款未绑定 AstroBox 账号的挂起订单，支持取消激活/恢复
 * - 未兑换 CDK：独立子筛选查看未使用/已作废 CDK，支持取消激活（作废）/恢复
 * - 设备黑名单：管理资源级与作者全局硬件序列号黑名单
 */
export function EntitlementManager() {
  const { t } = useCcI18n();
  const queryClient = useQueryClient();
  const [resourceId, setResourceId] = useState("");
  const [deviceFilter, setDeviceFilter] = useState("all");
  const [view, setView] = useState<ManagerView>("entitlements");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [keyword, setKeyword] = useState("");

  // 通用吊销/取消激活弹窗
  const [revokeTarget, setRevokeTarget] = useState<RevokeModalTarget | null>(null);
  const [reason, setReason] = useState("");

  // 拉黑设备弹窗
  const [blacklistTarget, setBlacklistTarget] = useState<BlacklistModalTarget | null>(null);
  const [blacklistScope, setBlacklistScope] = useState<DeviceBlacklistScope>("resource");
  const [blacklistReason, setBlacklistReason] = useState("");

  // 手动新增黑名单输入
  const [manualSerial, setManualSerial] = useState("");
  const [manualScope, setManualScope] = useState<DeviceBlacklistScope>("resource");
  const [manualReason, setManualReason] = useState("");

  // 资源级设备绑定策略快捷设置
  const [policyEnabled, setPolicyEnabled] = useState(false);
  const [policyMaxDevices, setPolicyMaxDevices] = useState("1");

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

  const { data: deviceNames } = useQuery({
    queryKey: ["deviceNameMap"],
    queryFn: loadDeviceNameMap,
    staleTime: 10 * 60 * 1000,
  });
  const { data: deviceResolver } = useQuery({
    queryKey: ["deviceTokenResolver"],
    queryFn: loadDeviceTokenResolver,
    staleTime: 10 * 60 * 1000,
  });
  const deviceLabel = (deviceId: string) => {
    const canonical = deviceResolver?.(deviceId) ?? deviceId;
    const name = deviceNames?.get(canonical);
    return name ? `${name}（${deviceId}）` : deviceId;
  };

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

  const effectiveDeviceId = deviceFilter === "all" ? undefined : deviceFilter;
  const serverStatus = statusFilter === "all" ? undefined : statusFilter;

  // 搜索、状态筛选、计数与分页全部交给服务端：旧列表接口一次最多 500 行，
  // 页面把这 500 行拉回来再找，超出的部分既看不到也搜不到。
  const searchText = useDebouncedValue(keyword.trim());
  // 设备显示名只有页面知道（服务端只认设备款式 ID）：把名字命中搜索词的款式 ID 一并发给服务端
  const searchDeviceIds = useMemo(() => {
    const needle = searchText.toLowerCase();
    if (!needle) return undefined;
    const ids = deviceOptions.filter((id) => deviceLabel(id).toLowerCase().includes(needle));
    return ids.length > 0 ? ids : undefined;
  }, [searchText, deviceOptions, deviceNames, deviceResolver]);

  const resetKey = [view, resourceId, deviceFilter, statusFilter, searchText].join("\u0000");
  const { page: pageNo, pageSize, setPage, setPageSize } = useServerPagination({ resetKey });
  const paging = { page: pageNo, pageSize };
  const listKey = [deviceFilter, statusFilter, searchText, pageNo, pageSize] as const;

  const keepWithinResource = <T,>(previous: T | undefined, previousQuery?: { queryKey: readonly unknown[] }) =>
    previousQuery?.queryKey[1] === resourceId ? previous : undefined;

  const entitlementsQuery = useQuery({
    queryKey: ["sellerEntitlements", resourceId, "groups", ...listKey],
    queryFn: () =>
      pageSellerEntitlementGroups({
        resourceId,
        deviceId: effectiveDeviceId,
        status: serverStatus,
        search: searchText || undefined,
        searchDeviceIds,
        ...paging,
      }),
    enabled: Boolean(resourceId) && view === "entitlements",
    placeholderData: keepWithinResource,
  });

  const pendingOrdersQuery = useQuery({
    queryKey: ["sellerPendingOrders", resourceId, "page", ...listKey],
    queryFn: () =>
      pageSellerPublicOrders({
        resourceId,
        deviceId: effectiveDeviceId,
        status: serverStatus,
        search: searchText || undefined,
        searchDeviceIds,
        ...paging,
      }),
    enabled: Boolean(resourceId) && view === "pendingOrders",
    placeholderData: keepWithinResource,
  });

  const cdksQuery = useQuery({
    queryKey: ["sellerUnredeemedCdks", resourceId, "page", ...listKey],
    queryFn: () =>
      pageSellerCdks({
        resourceId,
        deviceId: effectiveDeviceId,
        // 「生效」= 未使用，「已吊销」= 已作废；全部 = 未兑换的两种
        status: statusFilter === "active" ? "available" : statusFilter === "revoked" ? "revoked" : undefined,
        unredeemedOnly: statusFilter === "all" ? true : undefined,
        search: searchText || undefined,
        searchDeviceIds,
        ...paging,
      }),
    enabled: Boolean(resourceId) && view === "unredeemedCdks",
    placeholderData: keepWithinResource,
  });

  const blacklistQuery = useQuery({
    queryKey: ["sellerDeviceBlacklist", resourceId, "page", searchText, pageNo, pageSize],
    queryFn: () =>
      pageSellerDeviceBlacklist({
        resourceId: resourceId || undefined,
        search: searchText || undefined,
        ...paging,
      }),
    enabled: view === "blacklist",
    placeholderData: keepWithinResource,
  });

  // 标签页角标 / 概览数字：数据库里数出来的真实总数，不受分页影响
  const { data: counts, refetch: refetchCounts } = useQuery({
    queryKey: ["sellerManageCounts", resourceId, deviceFilter],
    queryFn: () => getSellerManageCounts({ resourceId, deviceId: effectiveDeviceId }),
    enabled: Boolean(resourceId),
  });

  const {
    data: bindingPolicies = [],
    refetch: refetchPolicies,
  } = useQuery({
    queryKey: ["sellerDeviceBindingPolicies", resourceId],
    queryFn: () => listDeviceBindingPolicies({ resourceId }),
    enabled: Boolean(resourceId),
  });

  const policyByDeviceId = useMemo(
    () => new Map(bindingPolicies.map((item) => [item.deviceId, item])),
    [bindingPolicies],
  );

  useEffect(() => {
    const targetPolicy =
      effectiveDeviceId
        ? policyByDeviceId.get(effectiveDeviceId)
        : bindingPolicies.find((item) => item.enabled) ?? bindingPolicies[0];
    setPolicyEnabled(Boolean(targetPolicy?.enabled));
    setPolicyMaxDevices(String(targetPolicy?.maxDevicesPerPurchase ?? 1));
  }, [bindingPolicies, effectiveDeviceId, policyByDeviceId, resourceId]);

  // 服务端按「买家 + 设备款式」分好组，每组自带全部来源与已绑设备
  const visibleEntitlements = useMemo(
    () =>
      (entitlementsQuery.data?.items ?? []).flatMap((item) => {
        const group = groupSellerEntitlements(item.sources)[0];
        return group ? [{ group, bindings: item.bindings }] : [];
      }),
    [entitlementsQuery.data],
  );
  const pendingOrders = pendingOrdersQuery.data?.items ?? [];
  const unredeemedCdks = cdksQuery.data?.items ?? [];
  const blacklistItems = blacklistQuery.data?.items ?? [];

  const entitlementsSlice = serverPageSlice(entitlementsQuery.data, paging);
  const pendingOrdersSlice = serverPageSlice(pendingOrdersQuery.data, paging);
  const cdksSlice = serverPageSlice(cdksQuery.data, paging);
  const blacklistSlice = serverPageSlice(blacklistQuery.data, paging);

  const refetchEntitlements = entitlementsQuery.refetch;
  const refetchPendingOrders = pendingOrdersQuery.refetch;
  const refetchCdks = cdksQuery.refetch;
  const refetchBlacklist = blacklistQuery.refetch;

  // 只刷新当前标签页的列表（其余标签页的查询是停用的，下次切过去自然会取）
  const refreshAll = () => {
    const current =
      view === "entitlements"
        ? refetchEntitlements
        : view === "pendingOrders"
          ? refetchPendingOrders
          : view === "unredeemedCdks"
            ? refetchCdks
            : refetchBlacklist;
    void Promise.all([current(), refetchPolicies(), ...(resourceId ? [refetchCounts()] : [])]);
  };

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["sellerEntitlements", resourceId] });
    void queryClient.invalidateQueries({ queryKey: ["sellerPendingOrders", resourceId] });
    void queryClient.invalidateQueries({ queryKey: ["sellerUnredeemedCdks", resourceId] });
    void queryClient.invalidateQueries({ queryKey: ["sellerCdks", resourceId] });
    void queryClient.invalidateQueries({ queryKey: ["sellerDeviceBindingPolicies", resourceId] });
    void queryClient.invalidateQueries({ queryKey: ["sellerManageCounts"] });
    void queryClient.invalidateQueries({ queryKey: ["sellerDeviceBlacklist"] });
  };

  const savePolicyMutation = useMutation({
    mutationFn: (targetDevices: string[]) => {
      const parsed = Number.parseInt(policyMaxDevices, 10);
      if (!Number.isFinite(parsed) || parsed < 1 || parsed > 100) {
        throw new Error(t("单次购买可绑定设备数须为 1–100 的整数"));
      }
      return upsertDeviceBindingPolicy({
        resourceId,
        deviceIds: targetDevices,
        enabled: policyEnabled,
        maxDevicesPerPurchase: parsed,
      });
    },
    onSuccess: (saved) => {
      toast.success(t("已保存 {1} 个款式的设备绑定策略", [saved.length]));
      invalidateAll();
    },
    onError: (err) => toast.error((err as Error)?.message || ccT("保存失败")),
  });

  const revokeEntitlementMutation = useMutation({
    mutationFn: (input: { group: EntitlementGroup; reason: string }) =>
      revokeSellerEntitlement({
        resourceId: input.group.resourceId,
        deviceId: input.group.deviceId,
        buyerUserId: input.group.buyerUserId,
        reason: input.reason.trim() || undefined,
      }),
    onSuccess: (_res, input) => {
      toast.success(t("已吊销 {1} 的安装权限", [buyerDisplayName(input.group)]));
      invalidateAll();
    },
    onError: (err) => toast.error((err as Error)?.message || ccT("吊销失败")),
  });

  const restoreEntitlementMutation = useMutation({
    mutationFn: (group: EntitlementGroup) =>
      restoreSellerEntitlement({
        resourceId: group.resourceId,
        deviceId: group.deviceId,
        buyerUserId: group.buyerUserId,
      }),
    onSuccess: (_res, group) => {
      toast.success(t("已恢复 {1} 的安装权限", [buyerDisplayName(group)]));
      invalidateAll();
    },
    onError: (err) => toast.error((err as Error)?.message || ccT("恢复失败")),
  });

  const revokeOrderMutation = useMutation({
    mutationFn: (input: { order: SellerPublicOrder; reason: string }) =>
      revokeSellerPublicOrder({
        resourceId: input.order.resourceId,
        deviceId: input.order.deviceId,
        platform: input.order.platform,
        externalOrderId: input.order.externalOrderId,
        externalSkuId: input.order.externalSkuId,
        reason: input.reason.trim() || undefined,
      }),
    onSuccess: () => {
      toast.success(t("已取消该未兑换订单的激活权限"));
      invalidateAll();
    },
    onError: (err) => toast.error((err as Error)?.message || ccT("操作失败")),
  });

  const restoreOrderMutation = useMutation({
    mutationFn: (order: SellerPublicOrder) =>
      restoreSellerPublicOrder({
        resourceId: order.resourceId,
        deviceId: order.deviceId,
        platform: order.platform,
        externalOrderId: order.externalOrderId,
        externalSkuId: order.externalSkuId,
      }),
    onSuccess: (res) => {
      toast.success(
        res.grantedImmediately
          ? t("已恢复订单并立即为已绑定买家补发权益")
          : t("已恢复该订单的待兑换权限"),
      );
      invalidateAll();
    },
    onError: (err) => toast.error((err as Error)?.message || ccT("恢复失败")),
  });

  const revokeCdkMutation = useMutation({
    mutationFn: (input: { cdk: CdkListItem; reason: string }) =>
      revokeSellerCdk({
        resourceId: input.cdk.resourceId,
        code: input.cdk.code,
        reason: input.reason.trim() || undefined,
      }),
    onSuccess: () => {
      toast.success(t("已取消该 CDK 的激活权限（已作废）"));
      invalidateAll();
    },
    onError: (err) => toast.error((err as Error)?.message || ccT("操作失败")),
  });

  const restoreCdkMutation = useMutation({
    mutationFn: (cdk: CdkListItem) =>
      restoreSellerCdk({
        resourceId: cdk.resourceId,
        code: cdk.code,
      }),
    onSuccess: () => {
      toast.success(t("已恢复该 CDK 为可兑换状态"));
      invalidateAll();
    },
    onError: (err) => toast.error((err as Error)?.message || ccT("恢复失败")),
  });

  const revokeBindingMutation = useMutation({
    mutationFn: (input: { binding: SellerDeviceBinding; reason: string }) =>
      revokeSellerDeviceBinding({
        resourceId: input.binding.resourceId,
        deviceId: input.binding.deviceId,
        buyerUserId: input.binding.buyerUserId,
        deviceSerial: input.binding.deviceSerial,
        reason: input.reason.trim() || undefined,
      }),
    onSuccess: () => {
      toast.success(t("已吊销该设备的安装权限（槽位仍占用）"));
      invalidateAll();
    },
    onError: (err) => toast.error((err as Error)?.message || ccT("吊销设备失败")),
  });

  const restoreBindingMutation = useMutation({
    mutationFn: (binding: SellerDeviceBinding) =>
      restoreSellerDeviceBinding({
        resourceId: binding.resourceId,
        deviceId: binding.deviceId,
        buyerUserId: binding.buyerUserId,
        deviceSerial: binding.deviceSerial,
      }),
    onSuccess: () => {
      toast.success(t("已恢复该设备的安装权限"));
      invalidateAll();
    },
    onError: (err) => toast.error((err as Error)?.message || ccT("恢复设备失败")),
  });

  const unbindMutation = useMutation({
    mutationFn: (binding: SellerDeviceBinding) =>
      unbindSellerDeviceBinding({
        resourceId: binding.resourceId,
        deviceId: binding.deviceId,
        buyerUserId: binding.buyerUserId,
        deviceSerial: binding.deviceSerial,
      }),
    onSuccess: () => {
      toast.success(t("已解绑该设备并释放绑定槽位"));
      invalidateAll();
    },
    onError: (err) => toast.error((err as Error)?.message || ccT("解绑失败")),
  });

  const addBlacklistMutation = useMutation({
    mutationFn: (input: {
      scope: DeviceBlacklistScope;
      resourceId?: string;
      deviceSerial: string;
      reason?: string;
      sourceBuyerUserId?: string;
      sourceDeviceName?: string;
    }) =>
      addSellerDeviceBlacklist({
        ...input,
        alsoRevokeBindings: true,
      }),
    onSuccess: (res) => {
      toast.success(
        res.scope === "seller"
          ? t("已将该设备拉黑（名下全部资源生效，联动吊销 {1} 条绑定）", [res.revokedBindings])
          : t("已将该设备拉黑（仅当前资源生效，联动吊销 {1} 条绑定）", [res.revokedBindings]),
      );
      setBlacklistTarget(null);
      setBlacklistReason("");
      setManualSerial("");
      setManualReason("");
      invalidateAll();
    },
    onError: (err) => toast.error((err as Error)?.message || ccT("拉黑失败")),
  });

  const removeBlacklistMutation = useMutation({
    mutationFn: (input: {
      scope: DeviceBlacklistScope;
      resourceId?: string;
      deviceSerial: string;
    }) => removeSellerDeviceBlacklist(input),
    onSuccess: () => {
      toast.success(t("已移出设备黑名单"));
      invalidateAll();
    },
    onError: (err) => toast.error((err as Error)?.message || ccT("移除失败")),
  });

  const recordsErrorRaw =
    entitlementsQuery.error ?? pendingOrdersQuery.error ?? cdksQuery.error ?? blacklistQuery.error;
  const recordsError = recordsErrorRaw
    ? (recordsErrorRaw as Error).message || t("加载失败")
    : "";

  // 在黑名单标签页里以搜索结果的总数为准，其余时候用该资源可见的黑名单总数
  const blacklistBadge = view === "blacklist" ? blacklistQuery.data?.total ?? 0 : counts?.blacklist ?? 0;

  const isFetchingAny =
    entitlementsQuery.isFetching ||
    pendingOrdersQuery.isFetching ||
    cdksQuery.isFetching ||
    blacklistQuery.isFetching;

  const changeResource = (value: string) => {
    setResourceId(value);
    setDeviceFilter("all");
    setKeyword("");
  };

  const closeRevokeDialog = () => {
    setRevokeTarget(null);
    setReason("");
  };

  const confirmRevoke = () => {
    if (!revokeTarget) return;
    if (revokeTarget.kind === "entitlement") {
      revokeEntitlementMutation.mutate({ group: revokeTarget.group, reason });
    } else if (revokeTarget.kind === "pendingOrder") {
      revokeOrderMutation.mutate({ order: revokeTarget.order, reason });
    } else if (revokeTarget.kind === "cdk") {
      revokeCdkMutation.mutate({ cdk: revokeTarget.cdk, reason });
    } else if (revokeTarget.kind === "deviceBinding") {
      revokeBindingMutation.mutate({ binding: revokeTarget.binding, reason });
    }
    closeRevokeDialog();
  };

  const policyTargetDevices = effectiveDeviceId ? [effectiveDeviceId] : deviceOptions;

  return (
    <SectionCard
      title={t("已购用户管理")}
      description={t("管理已激活买家、未兑换订单与未兑换 CDK 的激活权限；支持按设备序列号配置绑定槽位、解绑/吊销与拉黑设备")}
    >
      <div className="flex flex-col gap-4">
        {resourcesError && (
          <Callout.Root color="red" variant="soft" className="bg-transparent! p-3!">
            <Callout.Icon>
              <WarningOctagonIcon size={16} weight="fill" />
            </Callout.Icon>
            <Callout.Text className="font-semibold">{t("加载资源失败：")}{resourcesError}</Callout.Text>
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
            <div className="grid gap-3 rounded-xl border border-white/10 bg-black/20 p-3.5 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,1fr)_auto] md:items-end">
              <label className="flex flex-col gap-1.5">
                <span className="text-xs text-white/55">{t("资源")}</span>
                <Select.Root value={resourceId} onValueChange={changeResource}>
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

              <label className="flex flex-col gap-1.5">
                <span className="text-xs text-white/55">{t("设备款式")}</span>
                <Select.Root
                  value={deviceFilter}
                  onValueChange={setDeviceFilter}
                  disabled={!resourceId || view === "blacklist"}
                >
                  <Select.Trigger className="w-full" />
                  <Select.Content position="popper">
                    <Select.Item value="all">{t("全部设备")}</Select.Item>
                    {deviceOptions.map((device) => (
                      <Select.Item key={device} value={device}>
                        {deviceLabel(device)}
                      </Select.Item>
                    ))}
                  </Select.Content>
                </Select.Root>
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="text-xs text-white/55">{t("状态")}</span>
                <Select.Root
                  value={statusFilter}
                  onValueChange={(value) => setStatusFilter(value as StatusFilter)}
                  disabled={view === "blacklist"}
                >
                  <Select.Trigger className="w-full" />
                  <Select.Content position="popper">
                    <Select.Item value="all">{t("全部状态")}</Select.Item>
                    <Select.Item value="active">
                      {view === "entitlements"
                        ? t("生效中")
                        : view === "pendingOrders"
                          ? t("待兑换")
                          : t("未使用")}
                    </Select.Item>
                    <Select.Item value="revoked">
                      {view === "entitlements"
                        ? t("已吊销")
                        : view === "pendingOrders"
                          ? t("已取消激活")
                          : t("已作废")}
                    </Select.Item>
                  </Select.Content>
                </Select.Root>
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="text-xs text-white/55">{t("搜索")}</span>
                <TextField.Root
                  size="2"
                  placeholder={
                    view === "unredeemedCdks"
                      ? t("CDK / 批次 / 设备")
                      : view === "pendingOrders"
                        ? t("订单号 / 平台用户 ID")
                        : view === "blacklist"
                          ? t("设备序列号 / 原因")
                          : t("昵称 / 用户 ID / 单号 / 序列号")
                  }
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  radius="large"
                />
              </label>

              <Button
                size="2"
                variant="soft"
                color="gray"
                disabled={(!resourceId && view !== "blacklist") || isFetchingAny}
                onClick={refreshAll}
                className="max-md:mt-1"
              >
                {isFetchingAny ? <Spinner size="2" /> : <ArrowsClockwiseIcon size={16} />}
                {t("刷新")}</Button>
            </div>

            <details className="mb-3"><summary className="cursor-pointer py-2">DodoPayments · {t("支付状态通知")}</summary><DodoNotices /></details>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <SegmentedControl.Root
                value={view}
                onValueChange={(val) => {
                  setView(val as ManagerView);
                  setStatusFilter("all");
                }}
                size="2"
                radius="large"
                variant="surface"
              >
                <SegmentedControl.Item value="entitlements">
                  {t("已激活用户")}{resourceId && counts ? ` (${counts.entitlementGroups.total})` : ""}
                </SegmentedControl.Item>
                <SegmentedControl.Item value="pendingOrders">
                  {t("未兑换订单")}{resourceId && counts ? ` (${counts.pendingOrders.total})` : ""}
                </SegmentedControl.Item>
                <SegmentedControl.Item value="unredeemedCdks">
                  {t("未兑换 CDK")}{resourceId && counts ? ` (${counts.unredeemedCdks.total})` : ""}
                </SegmentedControl.Item>
                <SegmentedControl.Item value="blacklist">
                  {t("设备黑名单")}{blacklistBadge > 0 ? ` (${blacklistBadge})` : ""}
                </SegmentedControl.Item>
              </SegmentedControl.Root>

              {resourceId && view === "entitlements" && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-white/60">
                  <span>{t("生效")} {counts?.entitlementGroups.active ?? "--"}</span>
                  <span>·</span>
                  <span>{t("已吊销")} {counts?.entitlementGroups.revoked ?? "--"}</span>
                  <span>·</span>
                  <span>{t("已绑设备")} {counts?.boundDevices ?? "--"}</span>
                </div>
              )}
            </div>

            {/* 设备序列号绑定策略快捷条 */}
            {resourceId && view === "entitlements" && deviceOptions.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-2 text-sm text-white/90">
                    <Switch
                      checked={policyEnabled}
                      onCheckedChange={setPolicyEnabled}
                      disabled={savePolicyMutation.isPending}
                    />
                    <span>
                      {t("设备序列号绑定（")}{effectiveDeviceId ? deviceLabel(effectiveDeviceId) : t("全部 {1} 个款式", [deviceOptions.length])}）
                    </span>
                  </label>
                  {policyEnabled && (
                    <label className="flex items-center gap-1.5 text-xs text-white/65">
                      <span>{t("单次购买可绑")}</span>
                      <TextField.Root
                        size="1"
                        type="number"
                        min={1}
                        max={100}
                        value={policyMaxDevices}
                        onChange={(e) => setPolicyMaxDevices(e.target.value)}
                        className="w-16"
                        radius="large"
                      />
                      <span>{t("台（多次购买自动叠加槽位）")}</span>
                    </label>
                  )}
                </div>
                <Button
                  size="1"
                  variant="soft"
                  color="blue"
                  disabled={savePolicyMutation.isPending || policyTargetDevices.length === 0}
                  onClick={() => savePolicyMutation.mutate(policyTargetDevices)}
                >
                  {savePolicyMutation.isPending ? <Spinner size="1" /> : t("保存绑定策略")}
                </Button>
              </div>
            )}

            {!resourceId && view !== "blacklist" && (
              <div className="rounded-lg border border-dashed border-white/10 bg-black/20 px-4 py-6 text-center text-sm text-white/60">
                {t("请先在上方选择一个资源查看其已购用户、未兑换订单或未兑换 CDK。")}</div>
            )}

            {/* 视图 1：已激活用户 */}
            {resourceId && view === "entitlements" && (
              <>
                {recordsError && (
                  <Callout.Root color="red" variant="soft" className="bg-transparent! p-3!">
                    <Callout.Icon>
                      <WarningOctagonIcon size={16} weight="fill" />
                    </Callout.Icon>
                    <Callout.Text className="font-semibold">{t("加载失败：")}{recordsError}</Callout.Text>
                  </Callout.Root>
                )}

                {entitlementsQuery.isLoading ? (
                  <div className="flex items-center gap-2 px-1 py-4 text-white/60">
                    <Spinner size="2" />
                    <span className="text-sm">{t("正在加载已购用户...")}</span>
                  </div>
                ) : visibleEntitlements.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-white/10 bg-black/20 px-4 py-6 text-center text-sm text-white/60">
                    {t("暂无符合条件的已激活买家。")}</div>
                ) : (
                  <div className="w-full overflow-x-auto">
                    <Table.Root className="w-full min-w-[780px]">
                      <Table.Header>
                        <Table.Row>
                          <Table.ColumnHeaderCell>{t("买家")}</Table.ColumnHeaderCell>
                          <Table.ColumnHeaderCell>{t("设备款式")}</Table.ColumnHeaderCell>
                          <Table.ColumnHeaderCell>{t("来源与份数")}</Table.ColumnHeaderCell>
                          <Table.ColumnHeaderCell>{t("绑定设备与槽位")}</Table.ColumnHeaderCell>
                          <Table.ColumnHeaderCell>{t("授权状态")}</Table.ColumnHeaderCell>
                          <Table.ColumnHeaderCell className="w-24">{t("操作")}</Table.ColumnHeaderCell>
                        </Table.Row>
                      </Table.Header>
                      <Table.Body>
                        {visibleEntitlements.map(({ group, bindings }) => {
                          const policy = policyByDeviceId.get(group.deviceId);
                          const totalSlots = computeGroupDeviceSlots(group, policy);
                          const totalQty = group.sources
                            .filter((s) => !s.revokedAt)
                            .reduce((sum, s) => sum + Math.max(1, s.quantity ?? 1), 0);
                          const busy =
                            (revokeEntitlementMutation.isPending &&
                              revokeEntitlementMutation.variables?.group.key === group.key) ||
                            (restoreEntitlementMutation.isPending &&
                              restoreEntitlementMutation.variables?.key === group.key);
                          return (
                            <Table.Row key={group.key}>
                              <Table.Cell>
                                <div className="flex items-center gap-2.5">
                                  <Avatar
                                    size="2"
                                    radius="full"
                                    src={group.buyerAvatar || undefined}
                                    fallback={buyerDisplayName(group).slice(0, 1).toUpperCase()}
                                  />
                                  <div className="flex min-w-0 flex-col">
                                    <span className="truncate text-sm font-medium text-white">
                                      {buyerDisplayName(group)}
                                    </span>
                                    <span className="truncate font-mono-sarasa text-[11px] text-white/45">
                                      {group.buyerUserId}
                                    </span>
                                  </div>
                                </div>
                              </Table.Cell>
                              <Table.Cell>
                                <span className="text-sm text-white/85">
                                  {deviceLabel(group.deviceId)}
                                </span>
                              </Table.Cell>
                              <Table.Cell>
                                <div className="flex flex-col gap-1">
                                  <div className="flex flex-wrap items-center gap-1">
                                    {group.sources.slice(0, 3).map((src) => (
                                      <Badge
                                        key={`${src.sourceType}:${src.sourceRef}`}
                                        color={src.revokedAt ? "red" : "blue"}
                                        variant="soft"
                                        title={src.sourceRef}
                                      >
                                        {formatEntitlementSource(src.sourceType)}
                                        {(src.quantity ?? 1) > 1 ? ` ×${src.quantity}` : ""}
                                      </Badge>
                                    ))}
                                    {group.sources.length > 3 && (
                                      <span className="text-[11px] text-white/45">
                                        +{group.sources.length - 3}
                                      </span>
                                    )}
                                  </div>
                                  <span className="text-[11px] text-white/45">
                                    {t("共")} {totalQty} {t("份 · 首购")} {formatTime(group.firstGrantedAt)}
                                  </span>
                                </div>
                              </Table.Cell>
                              <Table.Cell>
                                <div className="flex flex-col gap-1.5">
                                  {policy?.enabled ? (
                                    <span className="text-xs text-white/75">
                                      {t("槽位：")}{bindings.length} / {totalSlots}
                                    </span>
                                  ) : (
                                    <span className="text-xs text-white/45">
                                      {t("未开启绑定")}{bindings.length > 0 ? t("（已有 {1} 条记录）", [bindings.length]) : ""}
                                    </span>
                                  )}
                                  {bindings.map((binding) => {
                                    const isBlacklisted = binding.blacklisted;
                                    return (
                                      <div
                                        key={binding.deviceSerial}
                                        className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-white/10 bg-black/25 px-2 py-1 text-xs"
                                      >
                                        <div className="flex min-w-0 flex-col">
                                          <span className="flex items-center gap-1 font-mono-sarasa text-white/90">
                                            <DeviceMobileIcon size={12} />
                                            {binding.deviceSerial}
                                            {binding.revokedAt && (
                                              <Badge color="red" variant="soft" size="1">
                                                {t("已吊销")}</Badge>
                                            )}
                                            {isBlacklisted && (
                                              <Badge color="amber" variant="soft" size="1">
                                                {t("已拉黑")}</Badge>
                                            )}
                                          </span>
                                          {binding.deviceName && (
                                            <span className="text-[11px] text-white/50">
                                              {binding.deviceName}
                                            </span>
                                          )}
                                        </div>
                                        <div className="flex items-center gap-1">
                                          <Button
                                            size="1"
                                            variant="ghost"
                                            color="gray"
                                            title={t("解绑并释放 1 个槽位")}
                                            disabled={unbindMutation.isPending}
                                            onClick={() => unbindMutation.mutate(binding)}
                                          >
                                            <LinkBreakIcon size={13} />
                                          </Button>
                                          {binding.revokedAt ? (
                                            <Button
                                              size="1"
                                              variant="ghost"
                                              color="green"
                                              title={t("恢复该设备")}
                                              disabled={restoreBindingMutation.isPending}
                                              onClick={() => restoreBindingMutation.mutate(binding)}
                                            >
                                              <ArrowCounterClockwiseIcon size={13} />
                                            </Button>
                                          ) : (
                                            <Button
                                              size="1"
                                              variant="ghost"
                                              color="red"
                                              title={t("吊销该设备（仍占槽位）")}
                                              onClick={() =>
                                                setRevokeTarget({
                                                  kind: "deviceBinding",
                                                  binding,
                                                  buyerLabel: buyerDisplayName(group),
                                                })
                                              }
                                            >
                                              <ProhibitIcon size={13} />
                                            </Button>
                                          )}
                                          <Button
                                            size="1"
                                            variant="ghost"
                                            color="amber"
                                            title={t("拉黑该设备序列号")}
                                            onClick={() => {
                                              setBlacklistScope("resource");
                                              setBlacklistReason("");
                                              setBlacklistTarget({
                                                deviceSerial: binding.deviceSerial,
                                                deviceName: binding.deviceName,
                                                buyerUserId: group.buyerUserId,
                                                resourceId: group.resourceId,
                                              });
                                            }}
                                          >
                                            <ShieldSlashIcon size={13} />
                                          </Button>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </Table.Cell>
                              <Table.Cell>
                                {group.revoked ? (
                                  <div className="flex flex-col gap-0.5">
                                    <Badge color="red" variant="soft" className="w-fit">
                                      {t("已吊销")}</Badge>
                                    <span className="text-[11px] text-white/45">
                                      {formatTime(group.revokedAt)}
                                    </span>
                                    {group.revokeReason && (
                                      <span
                                        className="max-w-44 truncate text-[11px] text-white/55"
                                        title={group.revokeReason}
                                      >
                                        {group.revokeReason}
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  <Badge color="green" variant="soft">
                                    {t("生效中")}</Badge>
                                )}
                              </Table.Cell>
                              <Table.Cell>
                                {group.revoked ? (
                                  <Button
                                    size="1"
                                    variant="soft"
                                    disabled={busy}
                                    onClick={() => restoreEntitlementMutation.mutate(group)}
                                  >
                                    {busy ? <Spinner size="1" /> : <ArrowCounterClockwiseIcon size={14} />}
                                    {t("恢复")}</Button>
                                ) : (
                                  <Button
                                    size="1"
                                    variant="soft"
                                    color="red"
                                    disabled={busy}
                                    onClick={() =>
                                      setRevokeTarget({ kind: "entitlement", group })
                                    }
                                  >
                                    {busy ? <Spinner size="1" /> : <ProhibitIcon size={14} />}
                                    {t("吊销")}</Button>
                                )}
                              </Table.Cell>
                            </Table.Row>
                          );
                        })}
                      </Table.Body>
                    </Table.Root>
                  </div>
                )}

                <Pager
                  slice={entitlementsSlice}
                  onPageChange={setPage}
                  onPageSizeChange={setPageSize}
                />
              </>
            )}

            {/* 视图 2：未兑换订单（pending_binding） */}
            {resourceId && view === "pendingOrders" && (
              <>
                {pendingOrdersQuery.isLoading ? (
                  <div className="flex items-center gap-2 px-1 py-4 text-white/60">
                    <Spinner size="2" />
                    <span className="text-sm">{t("正在加载未兑换订单...")}</span>
                  </div>
                ) : pendingOrders.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-white/10 bg-black/20 px-4 py-6 text-center text-sm text-white/60">
                    {t("暂无符合条件的已购未绑定订单。")}</div>
                ) : (
                  <div className="w-full overflow-x-auto">
                    <Table.Root className="w-full min-w-[700px]">
                      <Table.Header>
                        <Table.Row>
                          <Table.ColumnHeaderCell>{t("平台买家 / 订单号")}</Table.ColumnHeaderCell>
                          <Table.ColumnHeaderCell>{t("设备款式")}</Table.ColumnHeaderCell>
                          <Table.ColumnHeaderCell>{t("份数")}</Table.ColumnHeaderCell>
                          <Table.ColumnHeaderCell>{t("下单时间")}</Table.ColumnHeaderCell>
                          <Table.ColumnHeaderCell>{t("状态")}</Table.ColumnHeaderCell>
                          <Table.ColumnHeaderCell className="w-28">{t("操作")}</Table.ColumnHeaderCell>
                        </Table.Row>
                      </Table.Header>
                      <Table.Body>
                        {pendingOrders.map((order) => {
                          const revoked = Boolean(order.revokedAt);
                          const rowKey = `${order.platform}:${order.externalOrderId}:${order.externalSkuId}:${order.deviceId}`;
                          return (
                            <Table.Row key={rowKey}>
                              <Table.Cell>
                                <div className="flex flex-col gap-0.5">
                                  <div className="flex items-center gap-1.5">
                                    <Badge color="violet" variant="soft" size="1">
                                      {order.platform === "afd" ? t("爱发电") : order.platform}
                                    </Badge>
                                    <span className="font-mono-sarasa text-xs text-white/85">
                                      {order.externalOrderId}
                                    </span>
                                    <Button
                                      size="1"
                                      variant="ghost"
                                      onClick={() => void copyText(order.externalOrderId, t("已复制订单号"))}
                                    >
                                      <CopyIcon size={12} />
                                    </Button>
                                  </div>
                                  <span className="font-mono-sarasa text-[11px] text-white/45">
                                    {t("平台用户：")}{order.buyerPlatformUserId}
                                  </span>
                                </div>
                              </Table.Cell>
                              <Table.Cell>{deviceLabel(order.deviceId)}</Table.Cell>
                              <Table.Cell>×{order.quantity || 1}</Table.Cell>
                              <Table.Cell>
                                <span className="text-xs text-white/70">
                                  {formatTime(order.createdAt)}
                                </span>
                              </Table.Cell>
                              <Table.Cell>
                                {revoked ? (
                                  <div className="flex flex-col gap-0.5">
                                    <Badge color="red" variant="soft" className="w-fit">
                                      {t("已取消激活")}</Badge>
                                    {order.revokeReason && (
                                      <span className="max-w-44 truncate text-[11px] text-white/55">
                                        {order.revokeReason}
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  <Badge color="amber" variant="soft">
                                    {t("待绑定兑换")}</Badge>
                                )}
                              </Table.Cell>
                              <Table.Cell>
                                {revoked ? (
                                  <Button
                                    size="1"
                                    variant="soft"
                                    disabled={restoreOrderMutation.isPending}
                                    onClick={() => restoreOrderMutation.mutate(order)}
                                  >
                                    <ArrowCounterClockwiseIcon size={14} />
                                    {t("恢复")}</Button>
                                ) : (
                                  <Button
                                    size="1"
                                    variant="soft"
                                    color="red"
                                    onClick={() =>
                                      setRevokeTarget({ kind: "pendingOrder", order })
                                    }
                                  >
                                    <ProhibitIcon size={14} />
                                    {t("取消激活")}</Button>
                                )}
                              </Table.Cell>
                            </Table.Row>
                          );
                        })}
                      </Table.Body>
                    </Table.Root>
                  </div>
                )}

                <Pager
                  slice={pendingOrdersSlice}
                  onPageChange={setPage}
                  onPageSizeChange={setPageSize}
                />
              </>
            )}

            {/* 视图 3：未兑换 CDK（独立子筛选） */}
            {resourceId && view === "unredeemedCdks" && (
              <>
                {cdksQuery.isLoading ? (
                  <div className="flex items-center gap-2 px-1 py-4 text-white/60">
                    <Spinner size="2" />
                    <span className="text-sm">{t("正在加载未兑换 CDK...")}</span>
                  </div>
                ) : unredeemedCdks.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-white/10 bg-black/20 px-4 py-6 text-center text-sm text-white/60">
                    {t("暂无符合条件的未兑换 CDK。")}</div>
                ) : (
                  <div className="w-full overflow-x-auto">
                    <Table.Root className="w-full min-w-[680px]">
                      <Table.Header>
                        <Table.Row>
                          <Table.ColumnHeaderCell>{t("CDK 激活码")}</Table.ColumnHeaderCell>
                          <Table.ColumnHeaderCell>{t("设备款式")}</Table.ColumnHeaderCell>
                          <Table.ColumnHeaderCell>{t("创建时间")}</Table.ColumnHeaderCell>
                          <Table.ColumnHeaderCell>{t("状态")}</Table.ColumnHeaderCell>
                          <Table.ColumnHeaderCell className="w-32">{t("操作")}</Table.ColumnHeaderCell>
                        </Table.Row>
                      </Table.Header>
                      <Table.Body>
                        {unredeemedCdks.map((cdk) => {
                          const revoked = cdk.status === "revoked";
                          return (
                            <Table.Row key={cdk.code}>
                              <Table.Cell>
                                <div className="flex items-center gap-1.5">
                                  <code className="rounded bg-white/10 px-1.5 py-0.5 font-mono-sarasa text-xs text-white/85">
                                    {cdk.code}
                                  </code>
                                  <Button
                                    size="1"
                                    variant="ghost"
                                    onClick={() => void copyText(cdk.code, t("已复制 CDK"))}
                                  >
                                    <CopyIcon size={12} />
                                  </Button>
                                </div>
                              </Table.Cell>
                              <Table.Cell>{cdk.universal ? t("通用 CDK") : deviceLabel(cdk.deviceId)}</Table.Cell>
                              <Table.Cell>
                                <span className="text-xs text-white/70">
                                  {formatTime(cdk.createdAt)}
                                </span>
                              </Table.Cell>
                              <Table.Cell>
                                {revoked ? (
                                  <div className="flex flex-col gap-0.5">
                                    <Badge color="red" variant="soft" className="w-fit">
                                      {t("已作废")}</Badge>
                                    {cdk.revokeReason && (
                                      <span className="max-w-44 truncate text-[11px] text-white/55">
                                        {cdk.revokeReason}
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  <Badge color="green" variant="soft">
                                    {t("未使用")}</Badge>
                                )}
                              </Table.Cell>
                              <Table.Cell>
                                {revoked ? (
                                  <Button
                                    size="1"
                                    variant="soft"
                                    disabled={restoreCdkMutation.isPending}
                                    onClick={() => restoreCdkMutation.mutate(cdk)}
                                  >
                                    <ArrowCounterClockwiseIcon size={14} />
                                    {t("恢复")}</Button>
                                ) : (
                                  <Button
                                    size="1"
                                    variant="soft"
                                    color="red"
                                    onClick={() => setRevokeTarget({ kind: "cdk", cdk })}
                                  >
                                    <ProhibitIcon size={14} />
                                    {t("取消激活")}</Button>
                                )}
                              </Table.Cell>
                            </Table.Row>
                          );
                        })}
                      </Table.Body>
                    </Table.Root>
                  </div>
                )}

                <Pager
                  slice={cdksSlice}
                  onPageChange={setPage}
                  onPageSizeChange={setPageSize}
                />
              </>
            )}

            {/* 视图 4：设备黑名单 */}
            {view === "blacklist" && (
              <div className="flex flex-col gap-3">
                <div className="grid gap-2.5 rounded-xl border border-white/10 bg-white/[0.03] p-3.5 md:grid-cols-[minmax(0,1.2fr)_minmax(0,0.9fr)_minmax(0,1.2fr)_auto] md:items-end">
                  <label className="flex flex-col gap-1">
                    <span className="text-xs text-white/55">{t("设备序列号")}</span>
                    <TextField.Root
                      size="2"
                      placeholder={t("输入要拉黑的硬件序列号")}
                      value={manualSerial}
                      onChange={(e) => setManualSerial(e.target.value)}
                      radius="large"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs text-white/55">{t("拉黑范围")}</span>
                    <Select.Root
                      value={manualScope}
                      onValueChange={(val) => setManualScope(val as DeviceBlacklistScope)}
                    >
                      <Select.Trigger className="w-full" />
                      <Select.Content position="popper">
                        <Select.Item value="resource" disabled={!resourceId}>
                          {t("仅当前资源")}{!resourceId ? t("（请先选资源）") : ""}
                        </Select.Item>
                        <Select.Item value="seller">{t("作者名下全部资源")}</Select.Item>
                      </Select.Content>
                    </Select.Root>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs text-white/55">{t("原因（选填）")}</span>
                    <TextField.Root
                      size="2"
                      placeholder={t("例如：盗版分发 / 恶意退款")}
                      maxLength={MAX_REVOKE_REASON_LENGTH}
                      value={manualReason}
                      onChange={(e) => setManualReason(e.target.value)}
                      radius="large"
                    />
                  </label>
                  <Button
                    size="2"
                    color="red"
                    variant="soft"
                    disabled={
                      addBlacklistMutation.isPending ||
                      !manualSerial.trim() ||
                      (manualScope === "resource" && !resourceId)
                    }
                    onClick={() =>
                      addBlacklistMutation.mutate({
                        scope: manualScope,
                        resourceId: manualScope === "resource" ? resourceId : undefined,
                        deviceSerial: manualSerial.trim(),
                        reason: manualReason.trim() || undefined,
                      })
                    }
                  >
                    <ShieldSlashIcon size={15} />
                    {t("加入黑名单")}</Button>
                </div>

                {blacklistQuery.isLoading ? (
                  <div className="flex items-center gap-2 px-1 py-4 text-white/60">
                    <Spinner size="2" />
                    <span className="text-sm">{t("正在加载黑名单...")}</span>
                  </div>
                ) : blacklistItems.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-white/10 bg-black/20 px-4 py-6 text-center text-sm text-white/60">
                    {t("暂无拉黑的设备。")}</div>
                ) : (
                  <div className="w-full overflow-x-auto">
                    <Table.Root className="w-full min-w-[680px]">
                      <Table.Header>
                        <Table.Row>
                          <Table.ColumnHeaderCell>{t("设备序列号")}</Table.ColumnHeaderCell>
                          <Table.ColumnHeaderCell>{t("作用范围")}</Table.ColumnHeaderCell>
                          <Table.ColumnHeaderCell>{t("备注原因")}</Table.ColumnHeaderCell>
                          <Table.ColumnHeaderCell>{t("拉黑时间")}</Table.ColumnHeaderCell>
                          <Table.ColumnHeaderCell className="w-24">{t("操作")}</Table.ColumnHeaderCell>
                        </Table.Row>
                      </Table.Header>
                      <Table.Body>
                        {blacklistItems.map((item) => (
                          <Table.Row
                            key={`${item.scope}:${item.resourceId}:${item.deviceSerial}`}
                          >
                            <Table.Cell>
                              <div className="flex flex-col">
                                <span className="font-mono-sarasa text-xs text-white/90">
                                  {item.deviceSerial}
                                </span>
                                {item.sourceDeviceName && (
                                  <span className="text-[11px] text-white/50">
                                    {item.sourceDeviceName}
                                  </span>
                                )}
                              </div>
                            </Table.Cell>
                            <Table.Cell>
                              {item.scope === "seller" ? (
                                <Badge color="red" variant="soft">
                                  {t("名下全部资源")}</Badge>
                              ) : (
                                <Badge color="amber" variant="soft">
                                  {t("仅资源：")}{item.resourceId}
                                </Badge>
                              )}
                            </Table.Cell>
                            <Table.Cell>
                              <span className="text-xs text-white/70">
                                {item.reason || "--"}
                              </span>
                            </Table.Cell>
                            <Table.Cell>
                              <span className="text-xs text-white/60">
                                {formatTime(item.createdAt)}
                              </span>
                            </Table.Cell>
                            <Table.Cell>
                              <Button
                                size="1"
                                variant="soft"
                                color="gray"
                                disabled={removeBlacklistMutation.isPending}
                                onClick={() =>
                                  removeBlacklistMutation.mutate({
                                    scope: item.scope,
                                    resourceId: item.resourceId || undefined,
                                    deviceSerial: item.deviceSerial,
                                  })
                                }
                              >
                                <TrashIcon size={13} />
                                {t("移出")}</Button>
                            </Table.Cell>
                          </Table.Row>
                        ))}
                      </Table.Body>
                    </Table.Root>
                  </div>
                )}

                <Pager
                  slice={blacklistSlice}
                  onPageChange={setPage}
                  onPageSizeChange={setPageSize}
                />
              </div>
            )}
          </>
        )}
      </div>

      {/* 通用吊销/取消激活弹窗 */}
      <AlertDialog.Root
        open={Boolean(revokeTarget)}
        onOpenChange={(open) => {
          if (!open) closeRevokeDialog();
        }}
      >
        <AlertDialog.Content maxWidth="440px">
          <AlertDialog.Title>
            {revokeTarget?.kind === "pendingOrder"
              ? t("取消未兑换订单激活权限")
              : revokeTarget?.kind === "cdk"
                ? t("取消未兑换 CDK 激活权限")
                : revokeTarget?.kind === "deviceBinding"
                  ? t("吊销已绑定设备")
                  : t("吊销安装权限")}
          </AlertDialog.Title>
          <AlertDialog.Description size="2">
            {revokeTarget?.kind === "entitlement"
              ? t("{1} 将无法再安装「{2}」，已装在设备上的不受影响，之后可随时恢复。", [buyerDisplayName(revokeTarget.group), deviceLabel(revokeTarget.group.deviceId)])
              : revokeTarget?.kind === "pendingOrder"
                ? t("取消订单 {1} 的激活权限后，买家即使后续绑定爱发电账号也不会自动获得权益（可随时恢复）。", [revokeTarget.order.externalOrderId])
                : revokeTarget?.kind === "cdk"
                  ? t("作废激活码 {1} 后，任何用户均无法再使用它兑换资源（可随时恢复）。", [revokeTarget.cdk.code])
                  : revokeTarget?.kind === "deviceBinding"
                    ? t("吊销 {1} 的设备 {2} 后，该设备将无法继续解密安装，且仍占用该买家的 1 个绑定槽位（若需返还槽位请点「解绑」）。", [revokeTarget.buyerLabel, revokeTarget.binding.deviceSerial])
                    : ""}
          </AlertDialog.Description>
          <label className="mt-3 flex flex-col gap-1.5">
            <span className="text-xs text-white/55">{t("原因（选填）")}</span>
            <TextField.Root
              size="2"
              placeholder={t("例如：已退款 / 违规分发")}
              maxLength={MAX_REVOKE_REASON_LENGTH}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              radius="large"
            />
          </label>
          <div className="mt-4 flex justify-end gap-2">
            <AlertDialog.Cancel>
              <Button variant="soft" color="gray">
                {t("取消")}</Button>
            </AlertDialog.Cancel>
            <AlertDialog.Action>
              <Button color="red" onClick={confirmRevoke}>
                {t("确认执行")}</Button>
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Root>

      {/* 拉黑设备弹窗 */}
      <AlertDialog.Root
        open={Boolean(blacklistTarget)}
        onOpenChange={(open) => {
          if (!open) setBlacklistTarget(null);
        }}
      >
        <AlertDialog.Content maxWidth="460px">
          <AlertDialog.Title>{t("拉黑设备序列号")}</AlertDialog.Title>
          <AlertDialog.Description size="2">
            {blacklistTarget
              ? t("将设备 {1}{2} 加入黑名单，并自动吊销对应绑定记录。无论切换什么账号，该设备都无法再解密安装。", [blacklistTarget.deviceSerial, blacklistTarget.deviceName ? `（${blacklistTarget.deviceName}）` : ""])
              : ""}
          </AlertDialog.Description>
          <div className="mt-3 flex flex-col gap-3">
            <label className="flex flex-col gap-1.5">
              <span className="text-xs text-white/55">{t("拉黑作用范围")}</span>
              <SegmentedControl.Root
                value={blacklistScope}
                onValueChange={(val) => setBlacklistScope(val as DeviceBlacklistScope)}
                size="2"
              >
                <SegmentedControl.Item value="resource">{t("仅当前资源")}</SegmentedControl.Item>
                <SegmentedControl.Item value="seller">{t("我名下全部资源")}</SegmentedControl.Item>
              </SegmentedControl.Root>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-xs text-white/55">{t("原因（选填）")}</span>
              <TextField.Root
                size="2"
                placeholder={t("例如：盗版提取 / 恶意共享账号")}
                maxLength={MAX_REVOKE_REASON_LENGTH}
                value={blacklistReason}
                onChange={(e) => setBlacklistReason(e.target.value)}
                radius="large"
              />
            </label>
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <AlertDialog.Cancel>
              <Button variant="soft" color="gray">
                {t("取消")}</Button>
            </AlertDialog.Cancel>
            <AlertDialog.Action>
              <Button
                color="red"
                disabled={addBlacklistMutation.isPending || !blacklistTarget}
                onClick={() => {
                  if (!blacklistTarget) return;
                  addBlacklistMutation.mutate({
                    scope: blacklistScope,
                    resourceId:
                      blacklistScope === "resource"
                        ? blacklistTarget.resourceId
                        : undefined,
                    deviceSerial: blacklistTarget.deviceSerial,
                    reason: blacklistReason.trim() || undefined,
                    sourceBuyerUserId: blacklistTarget.buyerUserId,
                    sourceDeviceName: blacklistTarget.deviceName,
                  });
                }}
              >
                {t("确认拉黑")}</Button>
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Root>
    </SectionCard>
  );
}
