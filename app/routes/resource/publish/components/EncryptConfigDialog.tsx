import { useEffect, useState } from "react";
import {
  AlertDialog,
  Badge,
  Button,
  Callout,
  Dialog,
  Select,
  Spinner,
  Switch,
  TextField,
} from "~/components/ScaleAwareThemes";
import { ScrollArea } from "~/components/scroll-area";
import {
  CaretDownIcon,
  CaretUpIcon,
  LinkSimpleIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrashIcon,
  WarningOctagonIcon,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import { parseAfdUrl } from "~/logic/publish/afdian-url";
import { ExternalAuthorizationPanel } from "~/components/resource/ExternalAuthorizationPanel";
import { DecryptLimitFields } from "~/components/resource/DecryptLimitFields";
import {
  decryptLimitInputs,
  findAfdianLimits,
  limitsForSkuSave,
  parseDecryptLimits,
  type DecryptLimitInputs,
} from "~/logic/publish/decrypt-limits";
import { InternationalContactReminder } from "~/components/resource/InternationalContactReminder";
import { useCcI18n , ccT } from "~/i18n/core";
import { reportFailure } from "~/logic/logging/feedback";
import {
  deleteResourceSku,
  listDeviceBindingPolicies,
  listSellerPlatformConfigs,
  listSellerResourceConfigs,
  SUPPORTED_CURRENCIES,
  upsertDeviceBindingPolicy,
  upsertResourceProduct,
  upsertResourceSku,
  type CommercePlatform,
  type CurrencyCode,
  type ExternalAuthorizationRepoProof,
  type SellerPlatformConfig,
  type SellerResourceConfigListResponse,
  type SellerResourceProduct,
  type SellerResourceSku,
} from "~/api/astrobox/order";

const PLATFORM_META: Record<CommercePlatform, { name: string }> = {
  afd: { name: "爱发电" },
  dodo: { name: "DodoPayments" },
  cdk: { name: "CDK 激活" },
};

const DEFAULT_CURRENCIES_BY_PLATFORM: Record<CommercePlatform, CurrencyCode[]> = {
  afd: ["CNY"],
  dodo: ["USD", "EUR", "JPY"],
  cdk: ["CNY", "USD", "EUR", "JPY"],
};

function minorToDisplayInput(minor: number | null | undefined, currency: CurrencyCode): string {
  if (typeof minor !== "number" || !Number.isFinite(minor) || minor < 0) return "";
  if (currency === "JPY") return String(Math.round(minor));
  return (minor / 100).toFixed(2).replace(/\.00$/, "");
}

function displayInputToMinor(raw: string, currency: CurrencyCode): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return null;
  return currency === "JPY" ? Math.round(num) : Math.round(num * 100);
}

let nextMappingRowId = 0;

function createMappingRowId() {
  nextMappingRowId += 1;
  return `mapping-${nextMappingRowId}`;
}

function getErrorMessage(err: unknown) {
  const responseData = (err as any)?.response?.data;
  if (typeof responseData === "string" && responseData.trim()) {
    return responseData;
  }
  if (responseData?.message) {
    return responseData.message as string;
  }
  return (err as Error)?.message || ccT("请求失败");
}

function hasAnyMapping(data: SellerResourceConfigListResponse): boolean {
  return data.products.length > 0 || data.skus.length > 0;
}

/** 服务端在 resourceId 为空时会返回卖家全部配置，客户端必须按当前资源收紧范围。 */
function filterResourceConfigs(
  data: SellerResourceConfigListResponse,
  resourceId: string,
): SellerResourceConfigListResponse {
  return {
    products: data.products.filter((product) => product.resourceId === resourceId),
    skus: data.skus.filter((sku) => sku.resourceId === resourceId),
  };
}

function createEmptyFormMap(): PlatformRows {
  return {
    afd: [createEmptyRow("afd")],
    dodo: [createEmptyRow("dodo")],
    cdk: [createEmptyRow("cdk")],
  };
}

interface PlatformMappingRow {
  rowId: string;
  savedSku?: SellerResourceSku;
  limitInputs?: DecryptLimitInputs;
  externalProductId: string;
  externalSkuId: string;
  title: string;
  buyUrl: string;
  isPaid: boolean;
  enabled: boolean;
  productType?: number;
  enabledCurrencies: CurrencyCode[];
  dodoCurrencyProductIds: Partial<Record<CurrencyCode, string>>;
  priceCurrency: CurrencyCode;
  priceAmountInput: string;
}

type PlatformRows = Record<CommercePlatform, PlatformMappingRow[]>;

function createEmptyRow(platform: CommercePlatform): PlatformMappingRow {
  const defaultCurrency: CurrencyCode = platform === "dodo" ? "USD" : "CNY";
  return {
    rowId: createMappingRowId(),
    externalProductId: "",
    externalSkuId: "",
    title: "",
    buyUrl: "",
    isPaid: platform === "afd" || platform === "dodo",
    enabled: true,
    enabledCurrencies: [...DEFAULT_CURRENCIES_BY_PLATFORM[platform]],
    dodoCurrencyProductIds: {},
    priceCurrency: defaultCurrency,
    priceAmountInput: "",
  };
}

function buildMappingRow(
  platform: CommercePlatform,
  product?: SellerResourceProduct,
  sku?: SellerResourceSku,
): PlatformMappingRow {
  const buyUrl = sku?.buyUrl || product?.buyUrl || "";
  const priceCurrency: CurrencyCode =
    sku?.priceCurrency ?? (platform === "dodo" ? "USD" : "CNY");
  return {
    rowId: createMappingRowId(),
    savedSku: sku,
    externalProductId: sku?.externalProductId || product?.externalProductId || "",
    externalSkuId: sku?.externalSkuId || "",
    title: sku?.title || product?.title || "",
    buyUrl,
    isPaid: sku?.isPaid ?? (platform === "afd" || platform === "dodo"),
    enabled: sku?.enabled ?? product?.enabled ?? true,
    productType: buyUrl ? parseAfdUrl(buyUrl).productType : undefined,
    enabledCurrencies:
      sku?.enabledCurrencies && sku.enabledCurrencies.length > 0
        ? [...sku.enabledCurrencies]
        : [...DEFAULT_CURRENCIES_BY_PLATFORM[platform]],
    dodoCurrencyProductIds: { ...(sku?.dodoCurrencyProductIds ?? {}) },
    priceCurrency,
    priceAmountInput: minorToDisplayInput(sku?.priceMinor, priceCurrency),
  };
}

function buildPlatformRows(
  platform: CommercePlatform,
  deviceId: string,
  resourceId: string,
  products: SellerResourceProduct[],
  skus: SellerResourceSku[],
) {
  // 服务端列表已按客户端下发顺序排好，这里不能再自行排序，否则会和客户端对不上
  const rows = skus
    .filter(
      (sku) =>
        sku.resourceId === resourceId &&
        sku.platform === platform &&
        sku.deviceId === deviceId,
    )
    .map((sku) =>
      buildMappingRow(
        platform,
        products.find(
          (product) =>
            product.resourceId === resourceId &&
            product.platform === platform &&
            product.externalProductId === sku.externalProductId,
        ),
        sku,
      ),
    );

  return rows.length > 0 ? rows : [createEmptyRow(platform)];
}

function mappingKey(productId: string, skuId: string) {
  return JSON.stringify([productId.trim(), skuId.trim()]);
}

function getMappingTypeLabel(row: PlatformMappingRow) {
  if (row.productType === 2) return ccT("捆绑包");
  if (row.productType === 1) return ccT("普通商品");
  return ccT("手动映射");
}

interface EncryptConfigDialogProps {
  encryptionSelector?: React.ReactNode;
  resourceId: string;
  deviceId: string;
  deviceName?: string;
  triggerDisabled?: boolean;
  allDeviceIds?: string[];
  externalAuthRepoProof?: ExternalAuthorizationRepoProof;
  onBatchSaved?: () => void;
  /**
   * 该资源是否存在付费平台映射（服务端数据）。
   *
   * 列表接口返回的是**整个资源**的 products/skus，不只当前 deviceId，
   * 所以打开任意一个设备的弹窗就能判定资源级状态。加载失败时不回报，
   * 由表单按「未知」处理——宁可少拦一次发布。
   */
  onMappingStateChange?: (hasMapping: boolean) => void;
}

export function EncryptConfigDialog({
  encryptionSelector,
  resourceId,
  deviceId,
  deviceName,
  triggerDisabled,
  allDeviceIds,
  externalAuthRepoProof,
  onBatchSaved,
  onMappingStateChange,
}: EncryptConfigDialogProps) {
  const { t } = useCcI18n();
  const currentResourceId = resourceId.trim();
  const missingResourceId = !currentResourceId;
  const [open, setOpen] = useState(false);
  const [selectContainer, setSelectContainer] = useState<HTMLDivElement | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [platformConfigs, setPlatformConfigs] = useState<SellerPlatformConfig[]>([]);
  const [persistedSkus, setPersistedSkus] = useState<SellerResourceSku[]>([]);
  const [pendingRemoval, setPendingRemoval] = useState<{
    platform: CommercePlatform;
    rowId: string;
    sku: SellerResourceSku;
  } | null>(null);
  const [savingMap, setSavingMap] = useState<Record<CommercePlatform, boolean>>({
    afd: false,
    dodo: false,
    cdk: false,
  });
  const [batchSaving, setBatchSaving] = useState(false);
  const [batchProgress, setBatchProgress] = useState({ done: 0, total: 0 });
  const [afdPasteUrl, setAfdPasteUrl] = useState("");
  const [showExternal, setShowExternal] = useState(false);
  const [bindingEnabled, setBindingEnabled] = useState(false);
  const [maxDevicesPerPurchase, setMaxDevicesPerPurchase] = useState("1");
  const [savingBinding, setSavingBinding] = useState(false);
  const [formMap, setFormMap] = useState<PlatformRows>(createEmptyFormMap);

  const applyResourceConfigs = (
    data: SellerResourceConfigListResponse,
  ) => {
    const owned = filterResourceConfigs(data, currentResourceId);
    onMappingStateChange?.(hasAnyMapping(owned));
    setPersistedSkus(owned.skus);
    setFormMap({
      afd: buildPlatformRows("afd", deviceId, currentResourceId, owned.products, owned.skus),
      dodo: buildPlatformRows("dodo", deviceId, currentResourceId, owned.products, owned.skus),
      cdk: buildPlatformRows("cdk", deviceId, currentResourceId, owned.products, owned.skus),
    });
  };

  const loadResourceConfigs = async () => {
    if (missingResourceId) return;
    const [resourceData, policies] = await Promise.all([
      listSellerResourceConfigs({ resourceId: currentResourceId }),
      listDeviceBindingPolicies({ resourceId: currentResourceId }).catch(() => []),
    ]);
    applyResourceConfigs(resourceData);
    const policy = policies.find((item) => item.deviceId === deviceId);
    setBindingEnabled(Boolean(policy?.enabled));
    setMaxDevicesPerPurchase(String(policy?.maxDevicesPerPurchase ?? 1));
  };

  useEffect(() => {
    if (!open) return;
    let active = true;
    const run = async () => {
      setLoading(true);
      setError("");
      setAfdPasteUrl("");
      if (missingResourceId) {
        setPlatformConfigs([]);
        setPersistedSkus([]);
        setFormMap(createEmptyFormMap());
        onMappingStateChange?.(false);
        setLoading(false);
        return;
      }
      try {
        const [platformData, resourceData] = await Promise.all([
          listSellerPlatformConfigs(),
          listSellerResourceConfigs({ resourceId: currentResourceId }),
        ]);
        if (!active) return;
        setPlatformConfigs(platformData.filter((platform) => platform.enabled));
        applyResourceConfigs(resourceData);
      } catch (err) {
        if (active) setError((err as Error).message || t("加载失败"));
      } finally {
        if (active) setLoading(false);
      }
    };
    run();
    return () => {
      active = false;
    };
  }, [open, currentResourceId, deviceId, onMappingStateChange]);

  const updateRow = (
    platform: CommercePlatform,
    rowId: string,
    patch: Partial<PlatformMappingRow>,
  ) => {
    setFormMap((previous) => ({
      ...previous,
      [platform]: previous[platform].map((row) =>
        row.rowId === rowId ? { ...row, ...patch } : row,
      ),
    }));
  };

  const addEmptyRow = (platform: CommercePlatform) => {
    setFormMap((previous) => ({
      ...previous,
      [platform]: [...previous[platform], createEmptyRow(platform)],
    }));
  };

  const removeRow = (platform: CommercePlatform, rowId: string) => {
    setFormMap((previous) => ({
      ...previous,
      [platform]: previous[platform].filter((row) => row.rowId !== rowId),
    }));
  };

  const requestRemoval = (platform: CommercePlatform, row: PlatformMappingRow) => {
    // 软删除保留服务端的 isPaid，未保存的开关和 ID 不能代表原映射。
    if (row.savedSku?.isPaid) {
      setPendingRemoval({ platform, rowId: row.rowId, sku: row.savedSku });
      return;
    }
    removeRow(platform, row.rowId);
  };

  const moveRow = (
    platform: CommercePlatform,
    index: number,
    direction: "up" | "down",
  ) => {
    setFormMap((previous) => {
      const list = [...previous[platform]];
      const targetIndex = direction === "up" ? index - 1 : index + 1;
      if (targetIndex < 0 || targetIndex >= list.length) return previous;
      const [item] = list.splice(index, 1);
      list.splice(targetIndex, 0, item);
      return {
        ...previous,
        [platform]: list,
      };
    });
  };

  const handleAfdPaste = () => {
    const value = afdPasteUrl.trim();
    const parsed = parseAfdUrl(value);
    if (!parsed.productId || parsed.skuIds.length === 0) {
      toast.error(ccT("未能从链接中解析商品 ID 和 SKU ID"));
      return;
    }

    setFormMap((previous) => {
      const existingKeys = new Set(
        previous.afd.map((row) =>
          mappingKey(row.externalProductId, row.externalSkuId),
        ),
      );
      const appendedRows = parsed.skuIds
        .filter(
          (skuId) => !existingKeys.has(mappingKey(parsed.productId!, skuId)),
        )
        .map((skuId) => ({
          ...createEmptyRow("afd"),
          externalProductId: parsed.productId!,
          externalSkuId: skuId,
          buyUrl: value,
          productType: parsed.productType,
        }));

      const emptyOnly =
        previous.afd.length === 1 &&
        !previous.afd[0].externalProductId.trim() &&
        !previous.afd[0].externalSkuId.trim();
      return {
        ...previous,
        afd: [
          ...(emptyOnly ? [] : previous.afd),
          ...appendedRows,
        ],
      };
    });
    setAfdPasteUrl("");
    toast.success(
      parsed.productType === 2
        ? t("已添加 {1} 条捆绑包映射", [parsed.skuIds.length])
        : t("已添加 {1} 条商品映射", [parsed.skuIds.length]),
    );
  };

  const validateRows = (platform: CommercePlatform, rows: PlatformMappingRow[]) => {
    if (platform === "afd") {
      for (const row of rows) {
        if (!row.isPaid || !row.limitInputs) continue;
        if (!parseDecryptLimits(row.limitInputs)) {
          return { error: t("decryptLimits.invalid"), rows: [] };
        }
        if (!row.externalProductId.trim() || !row.externalSkuId.trim()) {
          return { error: t("每条映射都必须填写商品 ID 和 SKU ID"), rows: [] };
        }
      }
    }
    const normalizedRows = rows
      .filter((row) => row.externalProductId.trim() || row.externalSkuId.trim())
      .map((row) =>
        platform === "dodo" && !row.externalSkuId.trim() && row.externalProductId.trim()
          ? { ...row, externalSkuId: row.externalProductId.trim() }
          : row,
      );
    if (
      normalizedRows.some(
        (row) =>
          !row.externalProductId.trim() || !row.externalSkuId.trim(),
      )
    ) {
      return { error: t("每条映射都必须填写商品 ID 和 SKU ID"), rows: [] };
    }

    const keys = normalizedRows.map((row) =>
      mappingKey(row.externalProductId, row.externalSkuId),
    );
    if (new Set(keys).size !== keys.length) {
      return { error: t("同一商品 ID 和 SKU ID 不能重复添加"), rows: [] };
    }
    return { error: "", rows: normalizedRows };
  };

  const saveRowsForDevice = async (
    platform: CommercePlatform,
    rows: PlatformMappingRow[],
    targetDeviceId: string,
    deleteMissing: boolean,
  ) => {
    if (missingResourceId) return;
    const productRows = new Map<string, PlatformMappingRow>();
    for (const row of rows) {
      const productId = row.externalProductId.trim();
      if (!productRows.has(productId)) productRows.set(productId, row);
    }

    for (const [externalProductId, row] of productRows) {
      await upsertResourceProduct({
        resourceId: currentResourceId,
        platform,
        externalProductId,
        title: row.title.trim() || undefined,
        buyUrl: row.buyUrl.trim() || undefined,
        enabled: row.enabled,
      });
    }

    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      const cleanOverrides: Partial<Record<CurrencyCode, string>> = {};
      if (platform === "dodo") {
        for (const curr of SUPPORTED_CURRENCIES) {
          const val = row.dodoCurrencyProductIds?.[curr]?.trim();
          if (val) cleanOverrides[curr] = val;
        }
      }
      const effectiveEnabledCurrencies =
        row.enabledCurrencies.length > 0
          ? row.enabledCurrencies
          : DEFAULT_CURRENCIES_BY_PLATFORM[platform];
      const effectivePriceCurrency: CurrencyCode =
        platform === "afd"
          ? "CNY"
          : effectiveEnabledCurrencies.includes(row.priceCurrency)
            ? row.priceCurrency
            : (effectiveEnabledCurrencies[0] ?? "USD");
      const priceMinor = displayInputToMinor(
        row.priceAmountInput,
        effectivePriceCurrency,
      );
      const limits = platform === "afd" && row.isPaid
        ? limitsForSkuSave(persistedSkus, deviceId, targetDeviceId, row)
        : undefined;
      await upsertResourceSku({
        resourceId: currentResourceId,
        platform,
        externalProductId: row.externalProductId.trim(),
        externalSkuId: row.externalSkuId.trim(),
        deviceId: targetDeviceId,
        title: row.title.trim() || undefined,
        buyUrl: row.buyUrl.trim() || undefined,
        isPaid: row.isPaid,
        enabled: row.enabled,
        sortOrder: index,
        ...(limits ? { decryptLimits: limits } : {}),
        enabledCurrencies: effectiveEnabledCurrencies,
        ...(platform === "dodo"
          ? { dodoCurrencyProductIds: cleanOverrides }
          : {}),
        priceMinor,
        ...(priceMinor !== null ? { priceCurrency: effectivePriceCurrency } : {}),
      });
    }

    if (!deleteMissing) return;
    const currentKeys = new Set(
      rows.map((row) =>
        mappingKey(row.externalProductId, row.externalSkuId),
      ),
    );
    const removedSkus = persistedSkus.filter(
      (sku) =>
        sku.resourceId === currentResourceId &&
        sku.platform === platform &&
        sku.deviceId === targetDeviceId &&
        !currentKeys.has(mappingKey(sku.externalProductId, sku.externalSkuId)),
    );
    for (const sku of removedSkus) {
      await deleteResourceSku({
        resourceId: currentResourceId,
        platform,
        externalProductId: sku.externalProductId,
        externalSkuId: sku.externalSkuId,
        deviceId: targetDeviceId,
      });
    }
  };

  const handleSave = async (platform: CommercePlatform) => {
    if (missingResourceId) {
      toast.error(t("请先填写资源 ID"));
      return;
    }
    const validated = validateRows(platform, formMap[platform]);
    if (validated.error) {
      toast.error(validated.error);
      return;
    }

    setSavingMap((previous) => ({ ...previous, [platform]: true }));
    try {
      await saveRowsForDevice(platform, validated.rows, deviceId, true);
      await loadResourceConfigs();
      toast.success(
        validated.rows.length > 0
          ? t("{1}的 {2} 条映射已保存", [t(PLATFORM_META[platform].name), validated.rows.length])
          : t("{1}映射已清空", [t(PLATFORM_META[platform].name)]),
      );
    } catch (err) {
      const message = getErrorMessage(err);
      if (/international_contact_required/i.test(message)) {
        toast.error(t("sku.contactRequired"));
        return;
      }
      if (/Resource not found/i.test(message)) {
        toast.warning(t("资源暂未入库，请先完成发布后再保存平台配置。"));
        return;
      }
      toast.error(t("保存失败：{1}", [message]));
    } finally {
      setSavingMap((previous) => ({ ...previous, [platform]: false }));
    }
  };

  const handleBatchApply = async () => {
    if (missingResourceId || !allDeviceIds || allDeviceIds.length === 0) return;
    const targetDeviceIds = allDeviceIds.filter((id) => id !== deviceId);
    if (targetDeviceIds.length === 0) {
      toast.info(ccT("没有其他设备需要应用"));
      return;
    }

    const paidPlatforms: CommercePlatform[] = ["afd", "dodo"].filter((p) =>
      platformConfigs.some((cfg) => cfg.platform === p),
    ) as CommercePlatform[];
    const validatedByPlatform: Array<{
      platform: CommercePlatform;
      rows: PlatformMappingRow[];
    }> = [];
    for (const p of paidPlatforms) {
      const v = validateRows(p, formMap[p]);
      if (v.error) {
        toast.error(`${t(PLATFORM_META[p].name)}: ${v.error}`);
        return;
      }
      if (v.rows.length > 0) {
        validatedByPlatform.push({ platform: p, rows: v.rows });
      }
    }
    if (validatedByPlatform.length === 0) {
      toast.info(ccT("没有可应用的付费映射"));
      return;
    }

    setBatchSaving(true);
    setBatchProgress({ done: 0, total: targetDeviceIds.length });
    let successCount = 0;
    for (let index = 0; index < targetDeviceIds.length; index += 1) {
      const targetDeviceId = targetDeviceIds[index];
      setBatchProgress({ done: index, total: targetDeviceIds.length });
      try {
        for (const item of validatedByPlatform) {
          await saveRowsForDevice(item.platform, item.rows, targetDeviceId, false);
        }
        successCount += 1;
      } catch (error) {
        reportFailure(
          "encrypt/batch",
          `应用到设备 ${targetDeviceId} 失败：${(error as Error).message ?? t("未知错误")}`,
          error,
        );
      }
    }

    setBatchProgress({ done: targetDeviceIds.length, total: targetDeviceIds.length });
    setBatchSaving(false);
    if (successCount === 0) {
      toast.error(ccT("全部设备应用失败，请检查网络后重试"));
    } else {
      toast.success(t("已将全部映射应用到 {1}/{2} 个设备", [successCount, targetDeviceIds.length]));
    }
    onBatchSaved?.();
  };

  const saveBindingPolicy = async (targetDeviceIds: string[]) => {
    if (missingResourceId) {
      toast.error(t("请先填写资源 ID"));
      return;
    }
    const parsedMax = Number.parseInt(maxDevicesPerPurchase, 10);
    if (!Number.isFinite(parsedMax) || parsedMax < 1 || parsedMax > 100) {
      toast.error(ccT("单次购买可绑定设备数须为 1–100 的整数"));
      return;
    }
    setSavingBinding(true);
    try {
      await upsertDeviceBindingPolicy({
        resourceId: currentResourceId,
        deviceIds: targetDeviceIds,
        enabled: bindingEnabled,
        maxDevicesPerPurchase: parsedMax,
      });
      toast.success(
        targetDeviceIds.length > 1
          ? t("设备绑定策略已应用到 {1} 个设备", [targetDeviceIds.length])
          : t("设备绑定策略已保存"),
      );
    } catch (err) {
      toast.error(`保存设备绑定策略失败：${getErrorMessage(err)}`);
    } finally {
      setSavingBinding(false);
    }
  };

  const hasPlatforms = !missingResourceId && platformConfigs.length > 0;

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger>
        <Button
          size="1"
          variant="soft"
          color="blue"
          disabled={triggerDisabled}
          className="ml-2"
        >
          <PencilSimpleIcon size={14} />
          {t("配置付费平台映射")}</Button>
      </Dialog.Trigger>
      <Dialog.Content ref={setSelectContainer} maxWidth="760px">
        <Dialog.Title>{t("sku.dialog.title")}</Dialog.Title>
        <Dialog.Description size="2" className="mb-3">
          {t("sku.dialog.desc", { device: deviceName || deviceId })}
        </Dialog.Description>

        {encryptionSelector && (
          <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
            {t("加密版本")}{encryptionSelector}
            <span className="text-xs text-white/60">{t("版本随包体提交生效，V2 原包将上传到平台临时加密。")}</span>
          </div>
        )}
        <div className="mb-3">
          <InternationalContactReminder />
        </div>

        {loading && (
          <div className="flex items-center gap-2 py-4 text-white/60">
            <Spinner size="2" />
            <span className="text-sm">{t("正在加载平台配置...")}</span>
          </div>
        )}

        {!loading && error && (
          <Callout.Root color="red" variant="soft" className="mb-3">
            <Callout.Icon>
              <WarningOctagonIcon size={16} weight="fill" />
            </Callout.Icon>
            <Callout.Text>{t("加载失败：")}{error}</Callout.Text>
          </Callout.Root>
        )}

        {!loading && missingResourceId && (
          <Callout.Root color="amber" variant="soft" className="mb-3">
            <Callout.Icon>
              <WarningOctagonIcon size={16} weight="fill" />
            </Callout.Icon>
            <Callout.Text>{t("请先填写资源 ID")}</Callout.Text>
          </Callout.Root>
        )}

        {!loading && !error && !missingResourceId && !hasPlatforms && (
          <div className="rounded-lg border border-dashed border-white/10 bg-black/20 px-4 py-6 text-center text-sm text-white/60">
            {t("未找到已启用的付费平台，请先前往「资源加解密与激活」页面配置。")}</div>
        )}

        {!loading &&
          !error &&
          hasPlatforms &&
          platformConfigs
            .filter((config) => config.platform === "afd" || config.platform === "dodo")
            .map((platformConfig) => {
              const platform = platformConfig.platform;
              const rows = formMap[platform];
              // 与服务端 buildPurchaseDevices 一致：停用的映射不下发，第一个启用的才是购买入口
              const primaryRowId = rows.find((row) => row.enabled)?.rowId;
              return (
                <div key={platform} className="mb-5 space-y-3">
                  <div className="flex items-center gap-2">
                    <Badge color={platform === "dodo" ? "green" : "purple"} variant="soft">
                      {t(PLATFORM_META[platform].name)}
                    </Badge>
                  </div>
                  {platform === "afd" && (
                  <div className="rounded-xl border border-blue-400/20 bg-blue-400/[0.06] p-3">
                    <div className="mb-2 flex items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-medium text-white">
                          {t("从爱发电链接添加")}</p>
                        <p className="mt-0.5 text-xs text-white/50">
                          {t("自动识别普通商品、捆绑包及链接中的全部 SKU")}</p>
                      </div>
                      <LinkSimpleIcon size={20} className="text-blue-300" />
                    </div>
                    <div className="flex gap-2">
                      <TextField.Root
                        size="2"
                        placeholder={t("粘贴爱发电购买链接")}
                        value={afdPasteUrl}
                        onChange={(event) => setAfdPasteUrl(event.target.value)}
                        radius="large"
                        className="min-w-0 flex-1"
                        onKeyDown={(event) => {
                          if (event.key === "Enter") handleAfdPaste();
                        }}
                      />
                      <Button
                        size="2"
                        variant="soft"
                        color="blue"
                        onClick={handleAfdPaste}
                      >
                        {t("添加")}</Button>
                    </div>
                  </div>
                  )}

                  <ScrollArea className="max-h-[var(--ui-viewport-height-52pct)]">
                    <div className="space-y-3 pr-1">
                      {rows.length === 0 && (
                        <div className="rounded-xl border border-dashed border-white/15 px-4 py-8 text-center text-sm text-white/55">
                          {t("当前设备没有商品映射。点击下方按钮添加，保存后即可接收对应商品的权益。")}</div>
                      )}
                      {rows.map((row, index) => (
                        <div
                          key={row.rowId}
                          className="rounded-xl border border-white/10 bg-white/[0.04] p-3"
                        >
                          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex min-w-0 flex-wrap items-center gap-2">
                              <span className="shrink-0 whitespace-nowrap text-xs text-white/45">
                                {t("商品映射")} {index + 1}
                              </span>
                              <Badge
                                color={row.productType === 2 ? "violet" : "blue"}
                                variant="soft"
                                className="shrink-0 whitespace-nowrap"
                              >
                                {getMappingTypeLabel(row)}
                              </Badge>
                              {row.rowId === primaryRowId && rows.length > 1 && (
                                <Badge color="green" variant="soft" className="shrink-0 whitespace-nowrap text-xs">
                                  {t("客户端购买入口")}</Badge>
                              )}
                            </div>
                            <div className="ml-auto flex shrink-0 items-center gap-1">
                              <Button
                                size="1"
                                variant="ghost"
                                color="gray"
                                disabled={index === 0}
                                onClick={() => moveRow(platform, index, "up")}
                                aria-label={t("上移映射顺序")}
                                title={t("上移（优先下发）")}
                              >
                                <CaretUpIcon size={14} />
                              </Button>
                              <Button
                                size="1"
                                variant="ghost"
                                color="gray"
                                disabled={index === rows.length - 1}
                                onClick={() => moveRow(platform, index, "down")}
                                aria-label={t("下移映射顺序")}
                                title={t("下移")}
                              >
                                <CaretDownIcon size={14} />
                              </Button>
                              <Button
                                size="1"
                                variant="ghost"
                                color="red"
                                disabled={savingMap[platform] || batchSaving}
                                onClick={() => requestRemoval(platform, row)}
                                aria-label={t("删除第 {1} 条映射", [index + 1])}
                              >
                                <TrashIcon size={15} />
                                {t("删除")}</Button>
                            </div>
                          </div>

                          <div className="grid gap-2 sm:grid-cols-2">
                            <TextField.Root
                              size="2"
                              placeholder={
                                platform === "dodo"
                                  ? t("sku.dodo.productId")
                                  : t("商品 ID / plan_id")
                              }
                              value={row.externalProductId}
                              onChange={(event) =>
                                updateRow(platform, row.rowId, {
                                  externalProductId: event.target.value,
                                  limitInputs: undefined,
                                })
                              }
                              radius="large"
                            />
                            <TextField.Root
                              size="2"
                              placeholder={
                                platform === "dodo"
                                  ? t("sku.dodo.skuId")
                                  : "SKU ID / sku_id"
                              }
                              value={row.externalSkuId}
                              onChange={(event) =>
                                updateRow(platform, row.rowId, {
                                  externalSkuId: event.target.value,
                                  limitInputs: undefined,
                                })
                              }
                              radius="large"
                            />
                            <TextField.Root
                              size="2"
                              placeholder={t("显示标题（可选）")}
                              value={row.title}
                              onChange={(event) =>
                                updateRow(platform, row.rowId, {
                                  title: event.target.value,
                                })
                              }
                              radius="large"
                            />
                            <TextField.Root
                              size="2"
                              placeholder={t("购买链接（可选）")}
                              value={row.buyUrl}
                              onChange={(event) => {
                                const buyUrl = event.target.value;
                                updateRow(platform, row.rowId, {
                                  buyUrl,
                                  productType:
                                    platform === "afd"
                                      ? parseAfdUrl(buyUrl).productType
                                      : undefined,
                                });
                              }}
                              radius="large"
                            />
                          </div>

                          {/* Visible currencies selector */}
                          <div className="mt-3 flex flex-col gap-1.5">
                            <span className="text-xs text-white/55">
                              {t("sku.currencies.label")}
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                              {SUPPORTED_CURRENCIES.map((curr) => {
                                const active = row.enabledCurrencies.includes(curr);
                                return (
                                  <button
                                    key={curr}
                                    type="button"
                                    onClick={() => {
                                      const next = active
                                        ? row.enabledCurrencies.filter((c) => c !== curr)
                                        : [...row.enabledCurrencies, curr];
                                      if (next.length === 0) return;
                                      const nextPriceCurrency =
                                        platform === "dodo" && !next.includes(row.priceCurrency)
                                          ? next[0]
                                          : row.priceCurrency;
                                      updateRow(platform, row.rowId, {
                                        enabledCurrencies: next,
                                        priceCurrency: nextPriceCurrency,
                                      });
                                    }}
                                    className={`rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                                      active
                                        ? "border-emerald-400/50 bg-emerald-400/15 text-emerald-300"
                                        : "border-white/10 bg-white/[0.03] text-white/45 hover:text-white/75"
                                    }`}
                                  >
                                    {curr}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {/* Dodo per-currency product ID overrides */}
                          {platform === "dodo" && (
                            <div className="mt-3 flex flex-col gap-1.5 rounded-lg border border-white/10 bg-black/20 p-2.5">
                              <span className="text-xs text-white/60">
                                {t("sku.dodo.overrides")}
                              </span>
                              <div className="grid gap-2 sm:grid-cols-2">
                                {SUPPORTED_CURRENCIES.map((curr) => (
                                  <TextField.Root
                                    key={curr}
                                    size="1"
                                    placeholder={t("sku.dodo.overridePlaceholder", {
                                      currency: curr,
                                    })}
                                    value={row.dodoCurrencyProductIds?.[curr] ?? ""}
                                    onChange={(e) =>
                                      updateRow(platform, row.rowId, {
                                        dodoCurrencyProductIds: {
                                          ...row.dodoCurrencyProductIds,
                                          [curr]: e.target.value,
                                        },
                                      })
                                    }
                                  />
                                ))}
                              </div>
                            </div>
                          )}

                          {/* Optional fallback display price */}
                          {(() => {
                            const fallbackCurrencies: readonly CurrencyCode[] =
                              platform === "afd"
                                ? ["CNY"]
                                : row.enabledCurrencies.length > 0
                                  ? row.enabledCurrencies
                                  : SUPPORTED_CURRENCIES;
                            const activePriceCurrency: CurrencyCode =
                              fallbackCurrencies.includes(row.priceCurrency)
                                ? row.priceCurrency
                                : fallbackCurrencies[0];
                            return (
                              <div className="mt-3 flex flex-col gap-1.5">
                                <span className="text-xs text-white/55">
                                  {t("sku.price.fallback")}
                                </span>
                                <div className="flex flex-wrap items-center gap-2">
                                  {fallbackCurrencies.length === 1 ? (
                                    <span className="inline-flex h-6 items-center rounded-md border border-white/10 bg-white/[0.04] px-2.5 text-xs font-medium text-white/80">
                                      {activePriceCurrency}
                                    </span>
                                  ) : (
                                    <Select.Root
                                      size="1"
                                      value={activePriceCurrency}
                                      onValueChange={(v) =>
                                        updateRow(platform, row.rowId, {
                                          priceCurrency: v as CurrencyCode,
                                        })
                                      }
                                    >
                                      <Select.Trigger className="w-24" />
                                      <Select.Content
                                        position="popper"
                                        container={selectContainer}
                                      >
                                        {fallbackCurrencies.map((c) => (
                                          <Select.Item key={c} value={c}>
                                            {c}
                                          </Select.Item>
                                        ))}
                                      </Select.Content>
                                    </Select.Root>
                                  )}
                                  <TextField.Root
                                    size="1"
                                    type="number"
                                    step={activePriceCurrency === "JPY" ? "1" : "0.01"}
                                    min="0"
                                    placeholder={t("sku.price.amount")}
                                    value={row.priceAmountInput}
                                    onChange={(e) =>
                                      updateRow(platform, row.rowId, {
                                        priceAmountInput: e.target.value,
                                      })
                                    }
                                    className="w-36"
                                  />
                                </div>
                              </div>
                            );
                          })()}

                          <div className="mt-3 flex items-center gap-4">
                            <label className="flex items-center gap-2 text-sm text-white/80">
                              <Switch
                                checked={row.isPaid}
                                onCheckedChange={(checked) =>
                                  updateRow(platform, row.rowId, { isPaid: checked })
                                }
                              />
                              {t("付费")}</label>
                            <label className="flex items-center gap-2 text-sm text-white/80">
                              <Switch
                                checked={row.enabled}
                                onCheckedChange={(checked) =>
                                  updateRow(platform, row.rowId, { enabled: checked })
                                }
                              />
                              {t("启用")}</label>
                          </div>
                          {platform === "afd" && row.isPaid && (
                            <div className="mt-3">
                              <DecryptLimitFields
                                scope="afd"
                                value={row.limitInputs ?? decryptLimitInputs(findAfdianLimits(persistedSkus, deviceId, row))}
                                onChange={limitInputs => updateRow(platform, row.rowId, { limitInputs })}
                                disabled={savingMap[platform] || batchSaving || !row.externalProductId.trim() || !row.externalSkuId.trim()}
                              />
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </ScrollArea>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Button
                      size="2"
                      variant="soft"
                      color="gray"
                      onClick={() => addEmptyRow(platform)}
                    >
                      <PlusIcon size={15} />
                      {t("添加一条映射")}</Button>
                    <Button
                      size="2"
                      variant="soft"
                      color="green"
                      onClick={() => handleSave(platform)}
                      disabled={savingMap[platform]}
                    >
                      {savingMap[platform] ? (
                        <Spinner size="2" />
                      ) : (
                        t("保存全部{1}", [rows.length > 0 ? `（${rows.length}）` : ""])
                      )}
                    </Button>
                  </div>
                </div>
              );
            })}

        <div className="mt-5 rounded-xl border border-white/10 bg-white/[0.03] p-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-white">
                {t("按设备序列号绑定（可选）")}</p>
              <p className="mt-0.5 text-xs text-white/55">
                {t("开启后，买家首次安装需确认将权益绑定到指定硬件设备；多次购买或兑换多个 CDK 会自动叠加可绑定设备槽位。")}</p>
            </div>
            <Switch
              checked={bindingEnabled}
              onCheckedChange={setBindingEnabled}
              disabled={savingBinding}
            />
          </div>
          {bindingEnabled && (
            <div className="mt-3 flex flex-wrap items-end gap-3 border-t border-white/10 pt-3">
              <label className="flex flex-col gap-1">
                <span className="text-xs text-white/60">
                  {t("单次购买最多绑定设备数（1–100）")}</span>
                <TextField.Root
                  size="2"
                  type="number"
                  min={1}
                  max={100}
                  value={maxDevicesPerPurchase}
                  onChange={(e) => setMaxDevicesPerPurchase(e.target.value)}
                  radius="large"
                  className="w-36"
                />
              </label>
            </div>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              size="1"
              variant="soft"
              color="green"
              disabled={savingBinding || missingResourceId}
              onClick={() => void saveBindingPolicy([deviceId])}
            >
              {savingBinding ? <Spinner size="1" /> : t("保存当前设备绑定策略")}
            </Button>
            {allDeviceIds && allDeviceIds.length > 1 && (
              <Button
                size="1"
                variant="soft"
                color="blue"
                disabled={savingBinding || missingResourceId}
                onClick={() => void saveBindingPolicy(allDeviceIds)}
              >
                {t("应用到全部")} {allDeviceIds.length} {t("个设备")}</Button>
            )}
          </div>
        </div>

        <div className="mt-5 border-t border-white/10 pt-4">
          <button
            type="button"
            className="flex w-full items-center justify-between text-left"
            onClick={() => setShowExternal((value) => !value)}
          >
            <span>
              <span className="block text-sm font-medium text-white">
                {t("自有网站授权")}</span>
              <span className="mt-0.5 block text-xs text-white/50">
                {t("在你自己的网站售卖，由你的服务器签名授权后解密（可与爱发电并存）")}</span>
            </span>
            <CaretDownIcon
              size={16}
              className={`text-white/60 transition-transform ${showExternal ? "rotate-180" : ""}`}
            />
          </button>
          {showExternal && (
            <div className="mt-3">
              <ExternalAuthorizationPanel
                resourceId={currentResourceId}
                deviceId={deviceId}
                repoProof={externalAuthRepoProof}
                allowDraftFallback
              />
            </div>
          )}
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-4">
          <div className="min-w-0">
            {allDeviceIds && allDeviceIds.length > 1 && (
              <Button
                size="2"
                variant="soft"
                color="blue"
                onClick={handleBatchApply}
                disabled={batchSaving}
              >
                {batchSaving ? (
                  <>
                    <Spinner size="2" />
                    {t("应用中")} {batchProgress.done}/{batchProgress.total}
                  </>
                ) : (
                  t("将全部映射应用到其他 {1} 个设备", [allDeviceIds.length - 1])
                )}
              </Button>
            )}
          </div>
          <Dialog.Close>
            <Button variant="soft" color="gray" className="ml-auto shrink-0">
              {t("关闭")}</Button>
          </Dialog.Close>
        </div>
        {pendingRemoval && (
          <AlertDialog.Root
            open
            onOpenChange={(next) => {
              if (!next) setPendingRemoval(null);
            }}
          >
            <AlertDialog.Content maxWidth="460px">
              <AlertDialog.Title>{t("删除付费商品映射")}</AlertDialog.Title>
              <AlertDialog.Description size="2">
                {t("仅删除映射会保留付费限制，未购买的用户可能无法购买或下载。转为免费会保留原商品和 SKU，关闭这条映射的「付费」和「启用」。两种操作都需点击「保存全部」才会生效。")}
              </AlertDialog.Description>
              <div className="mt-4 flex flex-wrap justify-end gap-2">
                <AlertDialog.Cancel>
                  <Button color="gray" variant="soft">{t("取消")}</Button>
                </AlertDialog.Cancel>
                <AlertDialog.Action>
                  <Button
                    onClick={() =>
                      updateRow(pendingRemoval.platform, pendingRemoval.rowId, {
                        externalProductId: pendingRemoval.sku.externalProductId,
                        externalSkuId: pendingRemoval.sku.externalSkuId,
                        isPaid: false,
                        enabled: false,
                      })
                    }
                  >
                    {t("转为免费")}
                  </Button>
                </AlertDialog.Action>
                <AlertDialog.Action>
                  <Button
                    color="red"
                    variant="soft"
                    onClick={() => removeRow(pendingRemoval.platform, pendingRemoval.rowId)}
                  >
                    {t("仅删除映射")}
                  </Button>
                </AlertDialog.Action>
              </div>
            </AlertDialog.Content>
          </AlertDialog.Root>
        )}
      </Dialog.Content>
    </Dialog.Root>
  );
}
