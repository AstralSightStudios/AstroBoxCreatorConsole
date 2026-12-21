import { MAX_SERIES_MEMBERS } from "~/logic/publish/series-members";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckCircleIcon,
  ClockCountdownIcon,
  CreditCardIcon,
  EyeSlashIcon,
  ImageSquareIcon,
  InfoIcon,
  LinkSimpleIcon,
  MagnifyingGlassIcon,
  PlusCircleIcon,
  PlusIcon,
  ShoppingBagIcon,
  StackIcon,
  TrashIcon,
  UploadSimpleIcon,
  WarningCircleIcon,
  XIcon,
} from "@phosphor-icons/react";
import {
  Badge,
  Button,
  Callout,
  Checkbox,
  Dialog,
  Select,
  Spinner,
  Switch,
  TextArea,
  TextField,
} from "~/components/ScaleAwareThemes";
import { useCcI18n } from "~/i18n/core";
import {
  getDodoSellerConfig,
  getSellerSeriesBundleConfig,
  listSellerResourceConfigs,
  SUPPORTED_CURRENCIES,
  upsertSellerSeriesBundleConfig,
  type CurrencyCode,
  type SellerSeriesBundleConfig,
} from "~/api/astrobox/order";
import {
  loadInProgressResourcesForCurrentUser,
  loadOwnedCatalogResourcesForCurrentUser,
  type PublishingResource,
  type ResourceCatalogContext,
} from "~/logic/publish/resources";
import { formatResourceType } from "~/logic/publish/resource-type";
import { readVisibilityFromTags } from "~/logic/publish/visibility";
import { indexItemIconUrl } from "~/logic/catalog/index-v2";
import { ResourceIcon } from "~/routes/manage-resources/components/ResourceVisuals";
import { pickFiles } from "~/logic/publish/file-picker";
import {
  BANNED_IMAGE_NOTICE,
  checkIconShape,
  checkImageFormat,
  ICON_COMPRESS_TARGET_BYTES,
  ICON_MAX_DIMENSION,
  PUBLISH_IMAGE_ACCEPT,
} from "~/logic/publish/pre-publish-checks";
import { inspectImageFile } from "~/logic/publish/image-meta";
import {
  compressIconImage,
  createImageUploadItem,
  createUploadItem,
  getImageDimensions,
  normalizeImageFile,
  partitionAllowedImages,
  revokeUrl,
} from "./uploadUtils";
import { SectionCard, type UploadItem } from "./shared";

export interface SeriesEditorItem {
  id: string;
  resourceId: string;
  label: string;
  subtitle: string;
  image: UploadItem | null;
}

export interface SeriesEditorState {
  enabled: boolean;
  title: string;
  description: string;
  bundleTitle: string;
  bundleDescription: string;
  items: SeriesEditorItem[];
}

export function createEmptySeriesState(): SeriesEditorState {
  return {
    enabled: false,
    title: "",
    description: "",
    bundleTitle: "",
    bundleDescription: "",
    items: [],
  };
}

function minorToInput(
  minor: number | null | undefined,
  currency: CurrencyCode,
): string {
  if (typeof minor !== "number" || !Number.isFinite(minor)) return "";
  if (currency === "JPY") return String(Math.round(minor));
  return (minor / 100).toFixed(2);
}

function inputToMinor(raw: string, currency: CurrencyCode): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return null;
  return currency === "JPY" ? Math.round(num) : Math.round(num * 100);
}

function formatPriceMinor(minor: number, currency: CurrencyCode): string {
  const value = currency === "JPY" ? minor : minor / 100;
  try {
    return new Intl.NumberFormat("zh-CN", {
      style: "currency",
      currency,
      minimumFractionDigits: currency === "JPY" ? 0 : 2,
      maximumFractionDigits: currency === "JPY" ? 0 : 2,
    }).format(value);
  } catch {
    return `${currency} ${value}`;
  }
}

interface SeriesSectionProps {
  currentResourceId: string;
  currentResourceName: string;
  currentResourceType: string;
  series: SeriesEditorState;
  /** 独立「系列」资源类型模式：默认展开、必须绑定 >=2 个子型号、支持直接新建并联合送审子型号。 */
  standalone?: boolean;
  onCreateChildResource?: () => void;
  onSeriesPaidTypeChange?: (value: string) => void;
  onAggregatedDevicesChange?: (
    devices: Array<{ id: string; vendor?: string }>,
  ) => void;
  onChange: (updater: (prev: SeriesEditorState) => SeriesEditorState) => void;
}

export function SeriesSection({
  currentResourceId,
  currentResourceName,
  currentResourceType,
  series,
  standalone = false,
  onCreateChildResource,
  onAggregatedDevicesChange,
  onSeriesPaidTypeChange,
  onChange,
}: SeriesSectionProps) {
  const { t } = useCcI18n();
  const navigate = useNavigate();
  const isExpanded = standalone || series.enabled;

  const [ownedResources, setOwnedResources] = useState<ResourceCatalogContext[]>(
    [],
  );
  const [inProgressResources, setInProgressResources] = useState<
    PublishingResource[]
  >([]);
  const [ownedLoading, setOwnedLoading] = useState(false);
  const [pickerSearch, setPickerSearch] = useState("");
  const [manualIdInput, setManualIdInput] = useState("");
  const [uploadingItemId, setUploadingItemId] = useState<string | null>(null);

  // Server-backed sensitive bundle commerce config dialog
  const [bundleDialogOpen, setBundleDialogOpen] = useState(false);
  const [bundleLoading, setBundleLoading] = useState(false);
  const [bundleSaving, setBundleSaving] = useState(false);
  const [bundleConfig, setBundleConfig] =
    useState<SellerSeriesBundleConfig | null>(null);
  const [dodoSellerEnabled, setDodoSellerEnabled] = useState<boolean | null>(
    null,
  );
  const [memberAfdSkuCounts, setMemberAfdSkuCounts] = useState<
    Record<string, number>
  >({});

  // Draft fields inside bundle commerce dialog
  const [afdEnabled, setAfdEnabled] = useState(false);
  const [afdBuyUrl, setAfdBuyUrl] = useState("");
  const [afdPriceInput, setAfdPriceInput] = useState("");
  const [dodoEnabled, setDodoEnabled] = useState(false);
  const [dodoProductId, setDodoProductId] = useState("");
  const [dodoCurrencies, setDodoCurrencies] = useState<CurrencyCode[]>([
    "USD",
    "EUR",
    "JPY",
  ]);
  const [dodoOverrides, setDodoOverrides] = useState<
    Partial<Record<CurrencyCode, string>>
  >({});
  const [dodoPriceInput, setDodoPriceInput] = useState("");
  const [dodoPriceCurrency, setDodoPriceCurrency] =
    useState<CurrencyCode>("USD");

  useEffect(() => {
    if (!isExpanded) return;
    let active = true;
    setOwnedLoading(true);
    void Promise.all([
      loadOwnedCatalogResourcesForCurrentUser().catch(() => [] as ResourceCatalogContext[]),
      loadInProgressResourcesForCurrentUser({ page: 1 })
        .then((page) => page.data)
        .catch(() => [] as PublishingResource[]),
    ])
      .then(([catalogList, inProgressList]) => {
        if (!active) return;
        setOwnedResources(
          catalogList.filter((ctx) => ctx.entry.restype !== "series"),
        );
        const dedup = new Map<string, PublishingResource>();
        for (const item of inProgressList) {
          if (
            item.prState !== "open" ||
            item.kind === "delete" ||
            item.restype === "series" ||
            !item.id.trim()
          ) {
            continue;
          }
          if (!dedup.has(item.id.trim())) {
            dedup.set(item.id.trim(), item);
          }
        }
        setInProgressResources(Array.from(dedup.values()));
      })
      .finally(() => {
        if (active) setOwnedLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isExpanded]);

  useEffect(() => {
    const hostId = currentResourceId.trim();
    if (!isExpanded || !hostId) return;
    let active = true;
    void getSellerSeriesBundleConfig(hostId)
      .then((cfg) => {
        if (active) setBundleConfig(cfg);
      })
      .catch(() => {
        // Non-CreatorPlus creators or unconfigured bundles silently ignore
      });
    return () => {
      active = false;
    };
  }, [currentResourceId, isExpanded]);

  const ownedById = useMemo(
    () => new Map(ownedResources.map((ctx) => [ctx.entry.id, ctx])),
    [ownedResources],
  );
  const inProgressById = useMemo(
    () => new Map(inProgressResources.map((item) => [item.id.trim(), item])),
    [inProgressResources],
  );
  const existingIdSet = useMemo(
    () => new Set(series.items.map((it) => it.resourceId.trim())),
    [series.items],
  );

  // 汇总所有已绑定子型号（已上架 + 审核中 PR）支持的设备，供系列目录 CSV 初始写入
  useEffect(() => {
    if (!onAggregatedDevicesChange) return;
    const byId = new Map<string, { id: string; vendor?: string }>();
    const prices: string[] = [];
    for (const item of series.items) {
      const rid = item.resourceId.trim();
      const entry = ownedById.get(rid)?.entry ?? inProgressById.get(rid)?.catalog.entry;
      if (!entry) continue;
      prices.push(entry.paid_type);
      const vendors = (entry.device_vendors || "")
        .split(";")
        .map((v) => v.trim())
        .filter(Boolean);
      const fallbackVendor = vendors.length === 1 ? vendors[0] : undefined;
      for (const dev of (entry.devices || "").split(";")) {
        const clean = dev.trim();
        if (!clean) continue;
        if (!byId.has(clean)) {
          byId.set(clean, { id: clean, vendor: fallbackVendor });
        }
      }
    }
    const allPaid = prices.length > 0 && prices.length === series.items.length &&
      prices.every(value => value === "force_paid");
    const anyPaid = prices.some(value => value === "paid" || value === "force_paid");
    onSeriesPaidTypeChange?.(allPaid ? "force_paid" : anyPaid ? "paid" : "");
    onAggregatedDevicesChange(Array.from(byId.values()));
  }, [inProgressById, onAggregatedDevicesChange, onSeriesPaidTypeChange, ownedById, series.items]);

  const availableInProgress = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    return inProgressResources.filter((item) => {
      const rid = item.id.trim();
      if (existingIdSet.has(rid) || ownedById.has(rid)) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        rid.toLowerCase().includes(q) ||
        formatResourceType(item.restype).toLowerCase().includes(q)
      );
    });
  }, [existingIdSet, inProgressResources, ownedById, pickerSearch]);

  const pendingMemberItems = useMemo(
    () =>
      series.items.filter((it) => {
        const rid = it.resourceId.trim();
        if (!rid) return false;
        if (rid === currentResourceId.trim()) return false;
        return !ownedById.has(rid);
      }),
    [currentResourceId, ownedById, series.items],
  );

  const availableResources = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    return ownedResources.filter((ctx) => {
      if (existingIdSet.has(ctx.entry.id)) return false;
      if (!q) return true;
      return (
        ctx.entry.name.toLowerCase().includes(q) ||
        ctx.entry.id.toLowerCase().includes(q) ||
        formatResourceType(ctx.entry.restype).toLowerCase().includes(q)
      );
    });
  }, [existingIdSet, ownedResources, pickerSearch]);

  const addItemByResourceId = (resourceId: string) => {
    const clean = resourceId.trim();
    if (!clean) return;
    if (clean.toLowerCase() === currentResourceId.trim().toLowerCase() ||
        series.items.some(it => it.resourceId.trim().toLowerCase() === clean.toLowerCase())) {
      toast.info(t("series.editor.duplicateItem"));
      return;
    }
    if (series.items.length >= MAX_SERIES_MEMBERS) {
      toast.warning(t("series.editor.maxItemsReached"));
      return;
    }
    onChange((prev) => ({
      ...prev,
      items: [
        ...prev.items,
        {
          id: `series-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          resourceId: clean,
          label: "",
          subtitle: "",
          image: null,
        },
      ],
    }));
  };

  const removeItem = (itemId: string) => {
    onChange((prev) => {
      const target = prev.items.find((it) => it.id === itemId);
      if (target?.image) revokeUrl(target.image);
      return {
        ...prev,
        items: prev.items.filter((it) => it.id !== itemId),
      };
    });
  };

  const moveItem = (index: number, delta: -1 | 1) => {
    onChange((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.items.length) return prev;
      const next = [...prev.items];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return { ...prev, items: next };
    });
  };

  const updateItem = (
    itemId: string,
    patch: Partial<Pick<SeriesEditorItem, "label" | "subtitle" | "image">>,
  ) => {
    onChange((prev) => ({
      ...prev,
      items: prev.items.map((it) =>
        it.id === itemId ? { ...it, ...patch } : it,
      ),
    }));
  };

  const handlePickVariantImage = async (item: SeriesEditorItem) => {
    if (uploadingItemId) return;
    const picked = await pickFiles({
      title: t("series.modelImage.pickTitle"),
      accept: PUBLISH_IMAGE_ACCEPT,
      multiple: false,
    });
    const file = picked[0];
    if (!file) return;

    const { rejected } = await partitionAllowedImages([file]);
    if (rejected.length > 0) {
      toast.error(
        checkImageFormat(file.name) ??
          t("{1}请改用 PNG / JPEG 后重新上传。", [BANNED_IMAGE_NOTICE]),
      );
      return;
    }
    const meta = await inspectImageFile(file);
    if (meta.animated) {
      toast.error(t("series.modelImage.noAnimated"));
      return;
    }
    let dims: { width: number; height: number };
    try {
      dims = await getImageDimensions(file);
    } catch {
      toast.error(t("series.modelImage.readFailed"));
      return;
    }
    const shapeError = checkIconShape(dims);
    if (shapeError) {
      toast.error(shapeError);
      return;
    }

    const oversized = Math.max(dims.width, dims.height) > ICON_MAX_DIMENSION;
    setUploadingItemId(item.id);
    try {
      let processed = file;
      try {
        processed = await compressIconImage(
          file,
          ICON_COMPRESS_TARGET_BYTES,
          ICON_MAX_DIMENSION,
        );
      } catch {
        if (oversized) {
          toast.error(t("series.modelImage.processFailed"));
          return;
        }
        processed = await normalizeImageFile(file).catch(() => file);
      }
      const nextUpload = await createImageUploadItem(processed).catch(() =>
        createUploadItem(processed),
      );
      nextUpload.imageMeta = await inspectImageFile(processed);
      if (nextUpload.imageMeta.animated) {
        toast.error(t("series.modelImage.noAnimated"));
        revokeUrl(nextUpload);
        return;
      }
      if (item.image) revokeUrl(item.image);
      updateItem(item.id, { image: nextUpload });
    } finally {
      setUploadingItemId(null);
    }
  };

  const openBundleCommerceDialog = async () => {
    const hostId = currentResourceId.trim();
    if (!hostId) {
      toast.error(t("series.bundle.requireResourceId"));
      return;
    }
    setBundleDialogOpen(true);
    setBundleLoading(true);
    try {
      const [cfg, dodoCfg] = await Promise.all([
        getSellerSeriesBundleConfig(hostId),
        getDodoSellerConfig().catch(() => null),
      ]);
      setBundleConfig(cfg);
      setDodoSellerEnabled(dodoCfg ? Boolean(dodoCfg.enabled && dodoCfg.hasWebhookSecret) : null);
      setAfdEnabled(Boolean(cfg.afdian.enabled));
      setAfdBuyUrl(cfg.afdian.buyUrl || "");
      setAfdPriceInput(minorToInput(cfg.afdian.priceMinor, "CNY"));
      setDodoEnabled(Boolean(cfg.dodo.enabled));
      setDodoProductId(cfg.dodo.externalProductId || "");
      setDodoCurrencies(
        cfg.dodo.enabledCurrencies.length > 0
          ? [...cfg.dodo.enabledCurrencies]
          : ["USD", "EUR", "JPY"],
      );
      setDodoOverrides({ ...(cfg.dodo.dodoCurrencyProductIds ?? {}) });
      const dodoCurr = cfg.dodo.priceCurrency || "USD";
      setDodoPriceCurrency(dodoCurr);
      setDodoPriceInput(minorToInput(cfg.dodo.priceMinor, dodoCurr));

      // 检查各成员的爱发电 SKU 配置状态，帮助作者确认合集 Webhook 所需映射
      const memberIds = Array.from(
        new Set(series.items.map((it) => it.resourceId.trim()).filter(Boolean)),
      );
      const skuEntries = await Promise.all(
        memberIds.map(async (rid) => {
          try {
            const res = await listSellerResourceConfigs({ resourceId: rid });
            const afdCount = (res.skus ?? []).filter(
              (sku) => sku.platform === "afd" && sku.enabled && sku.isPaid,
            ).length;
            return [rid, afdCount] as const;
          } catch {
            return [rid, 0] as const;
          }
        }),
      );
      setMemberAfdSkuCounts(Object.fromEntries(skuEntries));
    } catch (err: any) {
      toast.error(err?.message || t("series.bundle.loadFailed"));
    } finally {
      setBundleLoading(false);
    }
  };

  const handleSaveBundleCommerce = async () => {
    const hostId = currentResourceId.trim();
    if (!hostId) return;
    if (afdEnabled && !afdBuyUrl.trim()) {
      toast.error(t("series.validation.afdianUrlRequired"));
      return;
    }
    if (dodoEnabled && !dodoProductId.trim()) {
      toast.error(t("series.validation.dodoProductRequired"));
      return;
    }
    setBundleSaving(true);
    try {
      const cleanedOverrides: Partial<Record<CurrencyCode, string>> = {};
      for (const c of SUPPORTED_CURRENCIES) {
        const val = dodoOverrides[c]?.trim();
        if (val) cleanedOverrides[c] = val;
      }
      const saved = await upsertSellerSeriesBundleConfig({
        hostResourceId: hostId,
        afdian: {
          enabled: afdEnabled,
          buyUrl: afdBuyUrl.trim(),
          priceMinor: inputToMinor(afdPriceInput, "CNY"),
          priceCurrency: "CNY",
        },
        dodo: {
          enabled: dodoEnabled,
          externalProductId: dodoProductId.trim(),
          enabledCurrencies: dodoCurrencies,
          dodoCurrencyProductIds: cleanedOverrides,
          priceMinor: inputToMinor(dodoPriceInput, dodoPriceCurrency),
          priceCurrency: dodoPriceCurrency,
        },
      });
      setBundleConfig(saved);
      toast.success(t("series.bundle.saved"));
      setBundleDialogOpen(false);
    } catch (err: any) {
      toast.error(err?.message || t("series.bundle.saveFailed"));
    } finally {
      setBundleSaving(false);
    }
  };

  const paidMembersMissingAfdian = useMemo(() => {
    return series.items.filter((it) => {
      const ctx = ownedById.get(it.resourceId);
      const isPaid =
        ctx?.entry.paid_type === "paid" || ctx?.entry.paid_type === "force_paid";
      return isPaid && (memberAfdSkuCounts[it.resourceId] ?? 0) === 0;
    });
  }, [memberAfdSkuCounts, ownedById, series.items]);

  const toggleDodoCurrency = (curr: CurrencyCode) => {
    setDodoCurrencies((prev) => {
      const next = prev.includes(curr)
        ? prev.filter((c) => c !== curr)
        : [...prev, curr];
      return next.length > 0 ? next : [curr];
    });
  };

  return (
    <div data-publish-field="series">
    <SectionCard
      title={standalone ? t("series.standalone.sectionTitle") : t("series.section.title")}
      description={
        standalone
          ? t("series.standalone.sectionDesc")
          : t("series.section.description")
      }
      headerExtra={
        standalone ? (
          <Badge color="blue" variant="soft">
            {t("series.standalone.badge")}
          </Badge>
        ) : (
          <Switch
            checked={series.enabled}
            onCheckedChange={(checked) =>
              onChange((prev) => {
                if (
                  checked &&
                  prev.items.length === 0 &&
                  currentResourceId.trim()
                ) {
                  return {
                    ...prev,
                    enabled: true,
                    items: [
                      {
                        id: `series-self-${Date.now()}`,
                        resourceId: currentResourceId.trim(),
                        label: "",
                        subtitle: "",
                        image: null,
                      },
                    ],
                  };
                }
                return { ...prev, enabled: checked };
              })
            }
          />
        )
      }
    >
      {!isExpanded ? (
        <div className="flex items-center gap-2.5 text-xs text-white/55">
          <StackIcon size={16} className="shrink-0 text-sky-300/80" />
          <span>{t("series.section.disabledHint")}</span>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <Callout.Root color="blue" variant="surface" size="1">
            <Callout.Icon>
              <InfoIcon size={16} />
            </Callout.Icon>
            <Callout.Text className="text-xs leading-relaxed">
              {standalone
                ? t("series.standalone.guide")
                : t("series.section.enabledGuide")}
            </Callout.Text>
          </Callout.Root>

          {/* Basic info stored in manifest_v2.json ext.series */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <label className="text-xs font-medium text-white/75">
                {t("series.editor.titleLabel")}
              </label>
              <TextField.Root
                placeholder={t("series.editor.titlePlaceholder")}
                value={series.title}
                onChange={(e) =>
                  onChange((prev) => ({ ...prev, title: e.target.value }))
                }
                maxLength={80}
              />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-xs font-medium text-white/75">
                {t("series.bundle.titleLabel")}
              </label>
              <TextField.Root
                placeholder={t("series.bundle.titlePlaceholder")}
                value={series.bundleTitle}
                onChange={(e) =>
                  onChange((prev) => ({ ...prev, bundleTitle: e.target.value }))
                }
                maxLength={80}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <label className="text-xs font-medium text-white/75">
                {t("series.editor.descLabel")}
              </label>
              <TextArea
                rows={2}
                placeholder={t("series.editor.descPlaceholder")}
                value={series.description}
                onChange={(e) =>
                  onChange((prev) => ({ ...prev, description: e.target.value }))
                }
                maxLength={300}
              />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-xs font-medium text-white/75">
                {t("series.bundle.descLabel")}
              </label>
              <TextArea
                rows={2}
                placeholder={t("series.bundle.descPlaceholder")}
                value={series.bundleDescription}
                onChange={(e) =>
                  onChange((prev) => ({
                    ...prev,
                    bundleDescription: e.target.value,
                  }))
                }
                maxLength={240}
              />
            </div>
          </div>

          {/* Member Models List */}
          <div className="flex flex-col gap-2.5 rounded-xl border border-white/10 bg-white/[0.02] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-semibold text-white">
                  {t("series.editor.itemsSection")} ({series.items.length}/24)
                </div>
                <p className="text-xs text-white/50">
                  {t("series.editor.itemsHint")}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {standalone && onCreateChildResource && (
                  <Button
                    size="1"
                    variant="soft"
                    color="blue"
                    disabled={series.items.length >= MAX_SERIES_MEMBERS}
                    onClick={onCreateChildResource}
                  >
                    <PlusCircleIcon size={14} />
                    {t("series.editor.createChildAction")}
                  </Button>
                )}
                {!standalone &&
                  currentResourceId.trim() &&
                  !existingIdSet.has(currentResourceId.trim()) && (
                    <Button
                      size="1"
                      variant="soft"
                      onClick={() => addItemByResourceId(currentResourceId.trim())}
                    >
                      <PlusIcon size={13} />
                      {t("series.editor.addCurrentResource")}
                    </Button>
                  )}
              </div>
            </div>

            {pendingMemberItems.length > 0 && (
              <Callout.Root color="amber" variant="surface" size="1">
                <Callout.Icon>
                  <ClockCountdownIcon size={16} />
                </Callout.Icon>
                <Callout.Text className="text-xs leading-relaxed">
                  {t("series.editor.pendingReviewGateNotice", [
                    pendingMemberItems.length,
                  ])}
                </Callout.Text>
              </Callout.Root>
            )}

            {series.items.length < 2 && (
              <Callout.Root color="amber" variant="surface" size="1">
                <Callout.Icon>
                  <WarningCircleIcon size={15} />
                </Callout.Icon>
                <Callout.Text className="text-xs">
                  {t("series.editor.minItemsHint")}
                </Callout.Text>
              </Callout.Root>
            )}

            {series.items.length === 0 ? (
              <div className="rounded-lg border border-dashed border-white/10 py-5 text-center text-xs text-white/45">
                {t("series.editor.noItemsYet")}
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                {series.items.map((item, idx) => {
                  const catalog = ownedById.get(item.resourceId);
                  const inProgress = inProgressById.get(item.resourceId);
                  const isSelf =
                    currentResourceId.trim() !== "" &&
                    item.resourceId === currentResourceId.trim();
                  const displayName =
                    catalog?.entry.name ||
                    inProgress?.name ||
                    (isSelf ? currentResourceName || item.resourceId : item.resourceId);
                  const restype =
                    catalog?.entry.restype ||
                    inProgress?.restype ||
                    (isSelf ? currentResourceType : "");
                  const vis = catalog
                    ? readVisibilityFromTags(catalog.entry.tags.split(";"))
                    : inProgress
                      ? readVisibilityFromTags(
                          inProgress.catalog.entry.tags.split(";"),
                        )
                      : "public";
                  const isUploading = uploadingItemId === item.id;

                  return (
                    <div
                      key={item.id}
                      className="flex flex-col gap-2.5 rounded-xl border border-white/10 bg-white/[0.03] p-3"
                    >
                      <div className="flex items-start gap-3">
                        {/* 1:1 Optional Variant Image Slot */}
                        <div className="relative size-14 shrink-0">
                          {item.image?.url ? (
                            <>
                              <img
                                src={item.image.url}
                                alt={displayName}
                                className="size-14 rounded-xl border border-sky-400/40 object-cover bg-white/5"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  if (item.image) revokeUrl(item.image);
                                  updateItem(item.id, { image: null });
                                }}
                                title={t("series.modelImage.remove")}
                                className="absolute -right-1.5 -top-1.5 flex size-5 items-center justify-center rounded-full bg-black/80 text-white/80 ring-1 ring-white/20 hover:bg-red-500 hover:text-white"
                              >
                                <XIcon size={11} weight="bold" />
                              </button>
                            </>
                          ) : catalog ? (
                            <button
                              type="button"
                              disabled={isUploading}
                              onClick={() => void handlePickVariantImage(item)}
                              title={t("series.modelImage.uploadHint")}
                              className="group relative size-14 overflow-hidden rounded-xl border border-white/15 bg-white/5"
                            >
                              <ResourceIcon
                                rawUrl={indexItemIconUrl(catalog.entry)}
                                className="size-full object-cover"
                              />
                              <div className="absolute inset-0 flex items-center justify-center bg-black/55 opacity-0 transition-opacity group-hover:opacity-100">
                                {isUploading ? (
                                  <Spinner size="1" />
                                ) : (
                                  <UploadSimpleIcon size={16} className="text-white" />
                                )}
                              </div>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={isUploading}
                              onClick={() => void handlePickVariantImage(item)}
                              title={t("series.modelImage.uploadHint")}
                              className="flex size-14 flex-col items-center justify-center gap-0.5 rounded-xl border border-dashed border-white/20 bg-white/[0.04] text-[10px] text-white/55 hover:border-sky-400/50 hover:text-white"
                            >
                              {isUploading ? (
                                <Spinner size="1" />
                              ) : (
                                <>
                                  <ImageSquareIcon size={16} />
                                  <span>1:1</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-sm font-semibold text-white">
                              {displayName}
                            </span>
                            {isSelf && (
                              <Badge color="blue" variant="soft">
                                {t("series.editor.currentBadge")}
                              </Badge>
                            )}
                            {restype ? (
                              <Badge color="gray" variant="soft">
                                {formatResourceType(restype)}
                              </Badge>
                            ) : null}
                            {vis === "hidden" && (
                              <Badge color="purple" variant="soft">
                                <EyeSlashIcon size={11} />
                                {t("完全隐藏")}
                              </Badge>
                            )}
                            {vis === "searchable" && (
                              <Badge color="amber" variant="soft">
                                {t("仅可搜索")}
                              </Badge>
                            )}
                            {!catalog && !isSelf && (
                              <Badge color="amber" variant="soft">
                                <ClockCountdownIcon size={11} />
                                {inProgress
                                  ? t("series.editor.inReviewBadge", [
                                      inProgress.prNumber,
                                    ])
                                  : t("series.editor.pendingCatalogBadge")}
                              </Badge>
                            )}
                            <Badge
                              color={item.image ? "cyan" : "gray"}
                              variant="soft"
                            >
                              {item.image
                                ? t("series.editor.hasCustomModelImage")
                                : t("series.editor.usesIconFallback")}
                            </Badge>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-white/50">
                            <span className="font-mono">{item.resourceId}</span>
                            <button
                              type="button"
                              disabled={isUploading}
                              onClick={() => void handlePickVariantImage(item)}
                              className="text-sky-300 underline-offset-2 hover:underline"
                            >
                              {item.image
                                ? t("series.modelImage.replaceAction")
                                : t("series.modelImage.uploadAction")}
                            </button>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <Button
                            size="1"
                            variant="soft"
                            color="gray"
                            disabled={idx === 0}
                            onClick={() => moveItem(idx, -1)}
                          >
                            <ArrowUpIcon size={14} />
                          </Button>
                          <Button
                            size="1"
                            variant="soft"
                            color="gray"
                            disabled={idx === series.items.length - 1}
                            onClick={() => moveItem(idx, 1)}
                          >
                            <ArrowDownIcon size={14} />
                          </Button>
                          <Button
                            size="1"
                            variant="soft"
                            color="red"
                            onClick={() => removeItem(item.id)}
                          >
                            <TrashIcon size={14} />
                          </Button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <TextField.Root
                          size="2"
                          placeholder={t("series.editor.itemLabelPlaceholder", [
                            displayName,
                          ])}
                          value={item.label}
                          onChange={(e) =>
                            updateItem(item.id, { label: e.target.value })
                          }
                          maxLength={80}
                        />
                        <TextField.Root
                          size="2"
                          placeholder={t(
                            "series.editor.itemSubtitlePlaceholder",
                          )}
                          value={item.subtitle}
                          onChange={(e) =>
                            updateItem(item.id, { subtitle: e.target.value })
                          }
                          maxLength={160}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Add by ID or from published catalog */}
            <div className="flex flex-col gap-2 border-t border-white/8 pt-3">
              <div className="flex flex-col gap-2 sm:flex-row">
                <TextField.Root
                  size="2"
                  className="flex-1"
                  placeholder={t("series.editor.searchPlaceholder")}
                  value={pickerSearch}
                  onChange={(e) => setPickerSearch(e.target.value)}
                >
                  <TextField.Slot>
                    <MagnifyingGlassIcon size={14} />
                  </TextField.Slot>
                </TextField.Root>
                <div className="flex gap-1.5">
                  <TextField.Root
                    size="2"
                    className="w-48"
                    placeholder={t("series.editor.manualIdPlaceholder")}
                    value={manualIdInput}
                    onChange={(e) => setManualIdInput(e.target.value)}
                  />
                  <Button
                    size="2"
                    variant="soft"
                    disabled={!manualIdInput.trim()}
                    onClick={() => {
                      addItemByResourceId(manualIdInput);
                      setManualIdInput("");
                    }}
                  >
                    <PlusIcon size={14} />
                    {t("添加")}
                  </Button>
                </div>
              </div>

              {ownedLoading ? (
                <div className="flex items-center gap-2 py-2 text-xs text-white/50">
                  <Spinner size="1" />
                  {t("正在载入...")}
                </div>
              ) : availableInProgress.length > 0 || availableResources.length > 0 ? (
                <div className="max-h-[220px] overflow-y-auto rounded-lg border border-white/8 bg-black/20 p-1.5">
                  <div className="flex flex-col gap-1">
                    {availableInProgress.length > 0 && (
                      <>
                        <div className="px-2 pt-1 pb-0.5 text-[11px] font-medium text-amber-300/85">
                          {t("series.editor.inReviewPickerTitle")}
                        </div>
                        {availableInProgress.map((item) => {
                          const vis = readVisibilityFromTags(
                            item.catalog.entry.tags.split(";"),
                          );
                          return (
                            <button
                              key={`pr-${item.prNumber}-${item.id}`}
                              type="button"
                              onClick={() => addItemByResourceId(item.id)}
                              className="flex items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-white/8"
                            >
                              <div className="flex min-w-0 items-center gap-2.5">
                                <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-300">
                                  <ClockCountdownIcon size={16} />
                                </div>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="truncate text-xs font-medium text-white">
                                      {item.name}
                                    </span>
                                    <Badge color="amber" variant="soft" size="1">
                                      PR #{item.prNumber}
                                    </Badge>
                                    {vis === "hidden" && (
                                      <Badge color="purple" variant="soft" size="1">
                                        {t("完全隐藏")}
                                      </Badge>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-1.5 text-[11px] text-white/45">
                                    <span>{formatResourceType(item.restype)}</span>
                                    <span>·</span>
                                    <span className="truncate font-mono">
                                      {item.id}
                                    </span>
                                  </div>
                                </div>
                              </div>
                              <Badge color="amber" variant="soft">
                                <PlusIcon size={12} />
                                {t("添加")}
                              </Badge>
                            </button>
                          );
                        })}
                      </>
                    )}
                    {availableResources.length > 0 && (
                      <>
                        {availableInProgress.length > 0 && (
                          <div className="mt-1 border-t border-white/8 px-2 pt-1.5 pb-0.5 text-[11px] font-medium text-white/55">
                            {t("series.editor.publishedPickerTitle")}
                          </div>
                        )}
                        {availableResources.map((ctx) => {
                          const vis = readVisibilityFromTags(
                            ctx.entry.tags.split(";"),
                          );
                          return (
                            <button
                              key={ctx.entry.id}
                              type="button"
                              onClick={() => addItemByResourceId(ctx.entry.id)}
                              className="flex items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-white/8"
                            >
                              <div className="flex min-w-0 items-center gap-2.5">
                                <ResourceIcon
                                  rawUrl={indexItemIconUrl(ctx.entry)}
                                  className="size-8 shrink-0 rounded-lg"
                                />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="truncate text-xs font-medium text-white">
                                      {ctx.entry.name}
                                    </span>
                                    {vis === "hidden" && (
                                      <Badge color="purple" variant="soft" size="1">
                                        {t("完全隐藏")}
                                      </Badge>
                                    )}
                                    {vis === "searchable" && (
                                      <Badge color="amber" variant="soft" size="1">
                                        {t("仅可搜索")}
                                      </Badge>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-1.5 text-[11px] text-white/45">
                                    <span>{formatResourceType(ctx.entry.restype)}</span>
                                    <span>·</span>
                                    <span className="truncate font-mono">
                                      {ctx.entry.id}
                                    </span>
                                  </div>
                                </div>
                              </div>
                              <Badge color="blue" variant="soft">
                                <PlusIcon size={12} />
                                {t("添加")}
                              </Badge>
                            </button>
                          );
                        })}
                      </>
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          </div>

          {/* Server-side sensitive bundle commerce entry */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-400/20 bg-emerald-500/[0.06] px-3.5 py-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <ShoppingBagIcon size={16} className="text-emerald-300" />
                <span>{t("series.bundle.sectionTitle")}</span>
                {bundleConfig?.afdian.enabled && (
                  <Badge color="purple" variant="soft">
                    {t("series.bundle.afdianTag")}
                  </Badge>
                )}
                {bundleConfig?.dodo.enabled && (
                  <Badge color="green" variant="soft">
                    {t("series.bundle.dodoTag")}
                  </Badge>
                )}
              </div>
              <p className="mt-0.5 text-xs text-white/60">
                {t("series.bundle.serverStoredHint")}
              </p>
            </div>
            <Button
              size="2"
              variant="soft"
              color="green"
              onClick={() => void openBundleCommerceDialog()}
            >
              <CreditCardIcon size={15} />
              {t("series.bundle.configureAction")}
            </Button>
          </div>
        </div>
      )}

      {/* Server-Backed Series Bundle Commerce Config Dialog */}
      <Dialog.Root open={bundleDialogOpen} onOpenChange={setBundleDialogOpen}>
        <Dialog.Content className="max-w-[620px] max-h-[85vh] overflow-y-auto">
          <Dialog.Title>{t("series.bundle.dialogTitle")}</Dialog.Title>
          <Dialog.Description size="2" className="text-white/60">
            {t("series.bundle.dialogDesc", [currentResourceId.trim()])}
          </Dialog.Description>

          {bundleLoading ? (
            <div className="flex items-center justify-center py-12">
              <Spinner size="3" />
            </div>
          ) : (
            <div className="mt-4 flex flex-col gap-4">
              {/* Afdian Bundle */}
              <div className="flex flex-col gap-3 rounded-xl border border-white/10 bg-white/[0.02] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <LinkSimpleIcon size={16} className="text-purple-300" />
                    <span className="text-sm font-medium text-white">
                      {t("series.bundle.afdianTitle")}
                    </span>
                  </div>
                  <Switch
                    checked={afdEnabled}
                    onCheckedChange={setAfdEnabled}
                  />
                </div>
                {afdEnabled && (
                  <>
                    <Callout.Root color="amber" variant="surface" size="1">
                      <Callout.Icon>
                        <WarningCircleIcon size={16} />
                      </Callout.Icon>
                      <Callout.Text className="text-xs leading-relaxed">
                        {t("series.bundle.afdianWebhookNotice")}
                      </Callout.Text>
                    </Callout.Root>

                    {paidMembersMissingAfdian.length > 0 && (
                      <div className="rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                        {t("series.bundle.afdianMissingWarning", [
                          paidMembersMissingAfdian
                            .map(
                              (it) =>
                                ownedById.get(it.resourceId)?.entry.name ||
                                it.resourceId,
                            )
                            .join("、"),
                        ])}
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[1fr_140px]">
                      <div className="flex flex-col gap-1">
                        <label className="text-xs text-white/70">
                          {t("series.bundle.afdianUrlLabel")} *
                        </label>
                        <TextField.Root
                          size="2"
                          placeholder="https://afdian.com/item/..."
                          value={afdBuyUrl}
                          onChange={(e) => setAfdBuyUrl(e.target.value)}
                        />
                      </div>
                      <div className="flex flex-col gap-1">
                        <label className="text-xs text-white/70">
                          {t("series.bundle.afdianPriceLabel")}
                        </label>
                        <TextField.Root
                          size="2"
                          type="number"
                          min="0"
                          step="0.01"
                          placeholder="19.90"
                          value={afdPriceInput}
                          onChange={(e) => setAfdPriceInput(e.target.value)}
                        />
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* DodoPayments Bundle */}
              <div className="flex flex-col gap-3 rounded-xl border border-white/10 bg-white/[0.02] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CreditCardIcon size={16} className="text-emerald-300" />
                    <span className="text-sm font-medium text-white">
                      {t("series.bundle.dodoTitle")}
                    </span>
                  </div>
                  <Switch
                    checked={dodoEnabled}
                    onCheckedChange={setDodoEnabled}
                  />
                </div>
                {dodoEnabled && (
                  <>
                    <Callout.Root color="green" variant="surface" size="1">
                      <Callout.Icon>
                        <CheckCircleIcon size={16} />
                      </Callout.Icon>
                      <Callout.Text className="text-xs leading-relaxed">
                        {t("series.bundle.dodoUnlockNotice")}
                      </Callout.Text>
                    </Callout.Root>

                    {dodoSellerEnabled === false && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-400/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                        <span>{t("series.bundle.dodoNotConfigured")}</span>
                        <Button
                          size="1"
                          variant="soft"
                          onClick={() => {
                            setBundleDialogOpen(false);
                            navigate("/encrypt?tab=platform");
                          }}
                        >
                          {t("series.bundle.goConfigureDodo")}
                        </Button>
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <div className="flex flex-col gap-1">
                        <label className="text-xs text-white/70">
                          {t("series.bundle.dodoProductIdLabel")} *
                        </label>
                        <TextField.Root
                          size="2"
                          placeholder="pdt_..."
                          value={dodoProductId}
                          onChange={(e) => setDodoProductId(e.target.value)}
                        />
                      </div>
                      <div className="flex flex-col gap-1">
                        <label className="text-xs text-white/70">
                          {t("series.bundle.dodoFallbackPriceLabel")}
                        </label>
                        <div className="flex gap-1.5">
                          <Select.Root
                            value={dodoPriceCurrency}
                            onValueChange={(v) =>
                              setDodoPriceCurrency(v as CurrencyCode)
                            }
                          >
                            <Select.Trigger className="w-[88px] shrink-0" />
                            <Select.Content>
                              {SUPPORTED_CURRENCIES.map((c) => (
                                <Select.Item key={c} value={c}>
                                  {c}
                                </Select.Item>
                              ))}
                            </Select.Content>
                          </Select.Root>
                          <TextField.Root
                            size="2"
                            type="number"
                            min="0"
                            step={dodoPriceCurrency === "JPY" ? "1" : "0.01"}
                            placeholder="4.99"
                            className="flex-1"
                            value={dodoPriceInput}
                            onChange={(e) => setDodoPriceInput(e.target.value)}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <label className="text-xs text-white/70">
                        {t("series.bundle.dodoCurrenciesLabel")}
                      </label>
                      <div className="flex flex-wrap gap-3">
                        {SUPPORTED_CURRENCIES.map((curr) => (
                          <label
                            key={curr}
                            className="flex cursor-pointer items-center gap-1.5 text-xs text-white/80"
                          >
                            <Checkbox
                              checked={dodoCurrencies.includes(curr)}
                              onCheckedChange={() => toggleDodoCurrency(curr)}
                            />
                            <span>{curr}</span>
                          </label>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <label className="text-xs text-white/70">
                        {t("series.bundle.dodoOverridesLabel")}
                      </label>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {dodoCurrencies.map((curr) => (
                          <div key={curr} className="flex items-center gap-2">
                            <span className="w-10 shrink-0 font-mono text-xs text-white/60">
                              {curr}
                            </span>
                            <TextField.Root
                              size="1"
                              className="flex-1"
                              placeholder={t(
                                "series.bundle.dodoOverridePlaceholder",
                              )}
                              value={dodoOverrides[curr] ?? ""}
                              onChange={(e) =>
                                setDodoOverrides((prev) => ({
                                  ...prev,
                                  [curr]: e.target.value,
                                }))
                              }
                            />
                          </div>
                        ))}
                      </div>
                    </div>

                    {bundleConfig?.dodo.syncedPrices &&
                      Object.keys(bundleConfig.dodo.syncedPrices).length > 0 && (
                        <div className="flex flex-wrap items-center gap-2 text-xs text-white/60">
                          <span>{t("series.bundle.dodoSyncedPrices")}</span>
                          {Object.entries(bundleConfig.dodo.syncedPrices).map(
                            ([curr, info]) =>
                              info ? (
                                <Badge key={curr} color="green" variant="soft">
                                  {curr}:{" "}
                                  {formatPriceMinor(
                                    info.amountMinor,
                                    curr as CurrencyCode,
                                  )}
                                </Badge>
                              ) : null,
                          )}
                        </div>
                      )}
                  </>
                )}
              </div>
            </div>
          )}

          <div className="mt-5 flex justify-end gap-2">
            <Dialog.Close>
              <Button variant="soft" color="gray" disabled={bundleSaving}>
                {t("取消")}
              </Button>
            </Dialog.Close>
            <Button
              disabled={bundleLoading || bundleSaving}
              onClick={() => void handleSaveBundleCommerce()}
            >
              {bundleSaving ? <Spinner size="1" /> : null}
              {t("保存")}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Root>
    </SectionCard>
    </div>
  );
}
