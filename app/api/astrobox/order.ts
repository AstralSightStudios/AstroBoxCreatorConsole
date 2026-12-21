import { sendApiRequest } from "./request";
import type { AfdianOrder } from "~/api/afdian";

export type CommercePlatform = "afd" | "dodo" | "cdk";
export type CurrencyCode = "CNY" | "USD" | "EUR" | "JPY";
export const SUPPORTED_CURRENCIES: readonly CurrencyCode[] = ["CNY", "USD", "EUR", "JPY"];

export interface SellerPlatformConfig {
    platform: CommercePlatform;
    enabled: boolean;
    buyGuideUrl: string;
    webhookPath?: string;
    webhookUrl?: string;
}

export interface UpsertSellerPlatformConfigBody {
    platform: CommercePlatform;
    enabled: boolean;
    buyGuideUrl?: string;
}

export interface SellerResourceProduct {
    resourceId: string;
    platform: CommercePlatform;
    externalProductId: string;
    title: string;
    buyUrl: string;
    enabled: boolean;
}

export interface SellerResourceSku {
    decryptLimits?: DecryptLimits;
    resourceId: string;
    platform: CommercePlatform;
    externalProductId: string;
    externalSkuId: string;
    deviceId: string;
    title: string;
    buyUrl: string;
    isPaid: boolean;
    enabled: boolean;
    sortOrder?: number;
    validationStatus?: string;
    enabledCurrencies?: CurrencyCode[];
    dodoCurrencyProductIds?: Partial<Record<CurrencyCode, string>>;
    priceMinor?: number | null;
    priceCurrency?: CurrencyCode | null;
}

export interface SellerResourceConfigListResponse {
    products: SellerResourceProduct[];
    skus: SellerResourceSku[];
}

export interface UpsertResourceProductBody {
    resourceId: string;
    platform: CommercePlatform;
    externalProductId: string;
    title?: string;
    buyUrl?: string;
    enabled?: boolean;
}

export interface UpsertResourceSkuBody {
    decryptLimits?: DecryptLimits;
    resourceId: string;
    platform: CommercePlatform;
    externalProductId: string;
    externalSkuId: string;
    deviceId: string;
    title?: string;
    buyUrl?: string;
    isPaid?: boolean;
    enabled?: boolean;
    sortOrder?: number;
    enabledCurrencies?: CurrencyCode[];
    dodoCurrencyProductIds?: Partial<Record<CurrencyCode, string>>;
    priceMinor?: number | null;
    priceCurrency?: CurrencyCode;
}

export interface DodoSellerConfigResponse {
    configured: boolean;
    enabled: boolean;
    testMode: boolean;
    hasApiKey: boolean;
    hasWebhookSecret: boolean;
    webhookUrl: string;
    lastVerifiedAt: string | null;
    lastError: string;
    sealConfigured: boolean;
}

export interface UpsertDodoSellerConfigBody {
    enabled: boolean;
    testMode: boolean;
    apiKey?: string;
    webhookSecret?: string;
}

export interface TestDodoSellerConfigResponse {
    ok: boolean;
    testMode?: boolean;
    message?: string;
    error?: string;
}

export interface SellerOverviewCounts {
    platformConfigs: { total: number; enabled: number };
    products: { total: number; enabled: number };
    skus: { total: number; enabled: number; paid: number; free: number };
    fileKeys: { total: number };
    publicOrders: { total: number; pending_binding?: number; granted?: number; rejected_seller_inactive?: number; ignored_unmapped_sku?: number };
    entitlements: { total: number; bySource: Record<string, number> };
    cdk: { total: number; available?: number; redeemed?: number };
}

export interface SellerOverviewResponse {
    sellerUserId: string;
    resourceId: string;
    counts: SellerOverviewCounts;
    recentIssueOrders: any[];
    recentPendingBindingOrders: any[];
}

export interface SellerOverviewBody {
    resourceId?: string;
    recentLimit?: number;
}

export interface SellerResourceFileKey {
    cryptoVersion?: number;
    resourceId: string;
    deviceId: string;
    encryptedFileHash: string;
    createdAt: string;
    updatedAt: string;
}

export interface CreateCdkBatchBody {
    resourceId: string;
    /** Omit to let the buyer select a SKU during redemption. */
    deviceId?: string;
    quantity: number;
    deviceSlots?: number;
}

export interface CreateCdkBatchResponse {
    resourceId: string;
    deviceId: string;
    batchId: string;
    codes: string[];
}

export type CdkStatus = "available" | "redeemed" | "revoked";

export interface CdkListItem {
    code: string;
    resourceId: string;
    deviceId: string;
    universal?: boolean;
    status: CdkStatus;
    batchId: string;
    redeemedByUserId: string;
    deviceSlots?: number | null;
    revokedAt?: string;
    revokeReason?: string;
    createdAt: string;
    updatedAt: string;
}

export interface ListSellerCdkBody {
    resourceId?: string;
    deviceId?: string;
    status?: CdkStatus;
    includeRevoked?: boolean;
    unredeemedOnly?: boolean;
    limit?: number;
}

export type PublicOrderStatus =
    | "pending_binding"
    | "granted"
    | "rejected_seller_inactive"
    | "ignored_unmapped_sku";

export interface SellerPublicOrder {
    platform: CommercePlatform;
    externalOrderId: string;
    externalProductId: string;
    externalSkuId: string;
    buyerPlatformUserId: string;
    buyerUserId: string;
    resourceId: string;
    deviceId: string;
    status: PublicOrderStatus;
    quantity: number;
    revokedAt: string;
    revokeReason: string;
    createdAt: string;
    updatedAt: string;
}

export function listDodoNotices(page: number) {
    return sendApiRequest<{ more: boolean; items: {
        targets?: { resourceId: string; deviceId: string }[]; buyerUserId?: string;
        _id: string; paymentId: string; resourceId?: string; deviceId?: string; eventType: string;
        occurredAt: string; reference: string; partial?: boolean;
    }[] }>(`/order/seller/dodo/notices?page=${page}`, "GET");
}

export interface ListSellerPublicOrdersBody {
    resourceId?: string;
    deviceId?: string;
    status?: PublicOrderStatus;
    limit?: number;
}

export interface SellerPublicOrderTarget {
    resourceId: string;
    deviceId: string;
    platform: CommercePlatform;
    externalOrderId: string;
    externalSkuId: string;
}

export interface RevokeSellerPublicOrderBody extends SellerPublicOrderTarget {
    reason?: string;
}

export interface DeviceBindingPolicy {
    resourceId: string;
    deviceId: string;
    enabled: boolean;
    maxDevicesPerPurchase: number;
    updatedAt: string;
}

export interface SellerDeviceBinding {
    buyerUserId: string;
    buyerName: string;
    buyerAvatar: string;
    resourceId: string;
    deviceId: string;
    deviceSerial: string;
    deviceName: string;
    boundAt: string;
    lastUsedAt: string;
    revokedAt: string;
    revokeReason: string;
}

export type DeviceBlacklistScope = "resource" | "seller";

export interface SellerDeviceBlacklistItem {
    scope: DeviceBlacklistScope;
    resourceId: string;
    deviceSerial: string;
    reason: string;
    sourceBuyerUserId: string;
    sourceDeviceName: string;
    createdAt: string;
}

export function upsertSellerPlatformConfig(body: UpsertSellerPlatformConfigBody) {
    return sendApiRequest<SellerPlatformConfig>(
        "/order/seller/platform-config/upsert",
        "POST",
        undefined,
        body,
    );
}

export function listSellerPlatformConfigs() {
    return sendApiRequest<SellerPlatformConfig[]>(
        "/order/seller/platform-config/list",
        "POST",
    );
}

export function deleteSellerPlatformConfig(body: { platform: CommercePlatform }) {
    return sendApiRequest<{ deleted: boolean }>(
        "/order/seller/platform-config/delete",
        "POST",
        undefined,
        body,
    );
}

export function getDodoSellerConfig() {
    return sendApiRequest<DodoSellerConfigResponse>(
        "/order/seller/dodo/config",
        "GET",
    );
}

export function upsertDodoSellerConfig(body: UpsertDodoSellerConfigBody) {
    return sendApiRequest<DodoSellerConfigResponse>(
        "/order/seller/dodo/config",
        "POST",
        undefined,
        body,
    );
}

export function deleteDodoSellerConfig() {
    return sendApiRequest<{ deleted: boolean }>(
        "/order/seller/dodo/config",
        "DELETE",
    );
}

export function testDodoSellerConfig() {
    return sendApiRequest<TestDodoSellerConfigResponse>(
        "/order/seller/dodo/test",
        "POST",
    );
}

export interface SellerSeriesBundleSyncedPrice {
    amountMinor: number;
    verifiedProductId: string;
    syncedAt: string;
}

export interface SellerSeriesBundleConfig {
    hostResourceId: string;
    configured: boolean;
    afdian: {
        enabled: boolean;
        buyUrl: string;
        priceMinor: number | null;
        priceCurrency: CurrencyCode;
    };
    dodo: {
        enabled: boolean;
        externalProductId: string;
        enabledCurrencies: CurrencyCode[];
        dodoCurrencyProductIds: Partial<Record<CurrencyCode, string>>;
        priceMinor: number | null;
        priceCurrency: CurrencyCode;
        syncedPrices?: Partial<Record<CurrencyCode, SellerSeriesBundleSyncedPrice>>;
    };
}

export interface UpsertSellerSeriesBundleConfigBody {
    hostResourceId: string;
    afdian?: {
        enabled: boolean;
        buyUrl?: string;
        priceMinor?: number | null;
        priceCurrency?: CurrencyCode;
    };
    dodo?: {
        enabled: boolean;
        externalProductId?: string;
        enabledCurrencies?: CurrencyCode[];
        dodoCurrencyProductIds?: Partial<Record<CurrencyCode, string>>;
        priceMinor?: number | null;
        priceCurrency?: CurrencyCode;
    };
}

export function getSellerSeriesBundleConfig(hostResourceId: string) {
    return sendApiRequest<SellerSeriesBundleConfig>(
        "/order/seller/series-bundle/get",
        "POST",
        undefined,
        { hostResourceId },
    );
}

export function upsertSellerSeriesBundleConfig(
    body: UpsertSellerSeriesBundleConfigBody,
) {
    return sendApiRequest<SellerSeriesBundleConfig>(
        "/order/seller/series-bundle/upsert",
        "POST",
        undefined,
        body,
    );
}

export function deleteSellerSeriesBundleConfig(hostResourceId: string) {
    return sendApiRequest<{ deleted: boolean }>(
        "/order/seller/series-bundle/delete",
        "POST",
        undefined,
        { hostResourceId },
    );
}

export function listSellerResourceConfigs(
    body: { resourceId?: string } = {},
    token?: string,
) {
    return sendApiRequest<SellerResourceConfigListResponse>(
        "/order/seller/resource-config/list",
        "POST",
        token,
        body,
    );
}

export function getSellerOverview(body: SellerOverviewBody = {}) {
    return sendApiRequest<SellerOverviewResponse>(
        "/order/seller/overview",
        "POST",
        undefined,
        body,
    );
}

export function listSellerResourceFileKeys(
    body: { resourceId: string; deviceId?: string; limit?: number },
    token?: string,
) {
    return sendApiRequest<SellerResourceFileKey[]>(
        "/order/seller/resource-file-key/list",
        "POST",
        token,
        body,
    );
}

export function deleteSellerResourceFileKey(body: { resourceId: string; deviceId?: string; encryptedFileHash: string }) {
    return sendApiRequest<{ deleted: boolean }>(
        "/order/seller/resource-file-key/delete",
        "POST",
        undefined,
        body,
    );
}

export function upsertResourceProduct(body: UpsertResourceProductBody) {
    return sendApiRequest<SellerResourceProduct>(
        "/order/seller/resource-product/upsert",
        "POST",
        undefined,
        body,
    );
}

export function deleteResourceProduct(body: { resourceId: string; platform: CommercePlatform; externalProductId: string }) {
    return sendApiRequest<{ deleted: boolean }>(
        "/order/seller/resource-product/delete",
        "POST",
        undefined,
        body,
    );
}

export function upsertResourceSku(body: UpsertResourceSkuBody) {
    return sendApiRequest<SellerResourceSku>(
        "/order/seller/resource-sku/upsert",
        "POST",
        undefined,
        body,
    );
}

export function deleteResourceSku(body: { resourceId: string; platform: CommercePlatform; externalProductId: string; externalSkuId: string; deviceId: string }) {
    return sendApiRequest<{ deleted: boolean }>(
        "/order/seller/resource-sku/delete",
        "POST",
        undefined,
        body,
    );
}

export function createCdkBatch(body: CreateCdkBatchBody) {
    return sendApiRequest<CreateCdkBatchResponse>(
        "/order/seller/cdk/create-batch",
        "POST",
        undefined,
        body,
    );
}

export function listSellerCdks(body: ListSellerCdkBody = {}) {
    return sendApiRequest<CdkListItem[]>(
        "/order/seller/cdk/list",
        "POST",
        undefined,
        body,
    );
}

export type EntitlementSourceType = "order" | "cdk";
export type SellerEntitlementStatus = "active" | "revoked";

/** 一条买家权益记录（同一买家同一设备可能有订单、CDK 多条来源）。 */
export interface SellerEntitlement {
    buyerUserId: string;
    /** 买家显示名，没有则退回用户名；账号已删除时为空。 */
    buyerName: string;
    buyerAvatar: string;
    sellerUserId: string;
    resourceId: string;
    deviceId: string;
    sourceType: EntitlementSourceType;
    sourcePlatform: CommercePlatform;
    sourceRef: string;
    quantity?: number;
    deviceSlots?: number | null;
    /** 未吊销为空串。 */
    revokedAt: string;
    revokeReason: string;
    createdAt: string;
    updatedAt: string;
}

export interface ListSellerEntitlementsBody {
    resourceId?: string;
    deviceId?: string;
    buyerUserId?: string;
    status?: SellerEntitlementStatus;
    limit?: number;
}

export interface EntitlementTarget {
    resourceId: string;
    deviceId: string;
    buyerUserId: string;
}

export interface RevokeEntitlementBody extends EntitlementTarget {
    reason?: string;
}

export interface EntitlementChangeResult extends EntitlementTarget {
    /** 本次实际改动的记录数；已是目标状态时为 0。 */
    affected: number;
}

export function listSellerEntitlements(body: ListSellerEntitlementsBody = {}) {
    return sendApiRequest<SellerEntitlement[]>(
        "/order/seller/entitlement/list",
        "POST",
        undefined,
        body,
    );
}

/** 吊销买家对某资源某设备的安装权限（软删除，可恢复）。 */
export function revokeSellerEntitlement(body: RevokeEntitlementBody) {
    return sendApiRequest<EntitlementChangeResult>(
        "/order/seller/entitlement/revoke",
        "POST",
        undefined,
        body,
    );
}

export function restoreSellerEntitlement(body: EntitlementTarget) {
    return sendApiRequest<EntitlementChangeResult>(
        "/order/seller/entitlement/restore",
        "POST",
        undefined,
        body,
    );
}

export function listSellerPublicOrders(body: ListSellerPublicOrdersBody = {}) {
    return sendApiRequest<SellerPublicOrder[]>(
        "/order/seller/public-order/list",
        "POST",
        undefined,
        body,
    );
}

export function revokeSellerPublicOrder(body: RevokeSellerPublicOrderBody) {
    return sendApiRequest<{
        resourceId: string;
        deviceId: string;
        externalOrderId: string;
        externalSkuId: string;
        affected: number;
    }>("/order/seller/public-order/revoke", "POST", undefined, body);
}

export function restoreSellerPublicOrder(body: SellerPublicOrderTarget) {
    return sendApiRequest<{
        resourceId: string;
        deviceId: string;
        externalOrderId: string;
        externalSkuId: string;
        affected: number;
        grantedImmediately: boolean;
    }>("/order/seller/public-order/restore", "POST", undefined, body);
}

// —— 已购用户管理：服务端搜索 + 分页（旧列表接口最多 500 行，搜索只能在这 500 行里找）——

export interface ManagePage<T> {
    total: number;
    /** 服务端实际返回的页码（请求页码越界时会被夹回最后一页）。 */
    page: number;
    pageSize: number;
    items: T[];
}

export interface ManagePageQuery {
    search?: string;
    /** 按设备显示名命中搜索词的设备款式 ID（服务端不知道设备的显示名）。 */
    searchDeviceIds?: string[];
    page?: number;
    pageSize?: number;
}

export type SellerManageStatus = "active" | "revoked";

export interface SellerEntitlementGroupItem {
    buyerUserId: string;
    buyerName: string;
    buyerAvatar: string;
    resourceId: string;
    deviceId: string;
    sources: SellerEntitlement[];
    bindings: Array<SellerDeviceBinding & { blacklisted: boolean }>;
}

export interface SellerManageCounts {
    entitlementGroups: { total: number; active: number; revoked: number };
    boundDevices: number;
    pendingOrders: { total: number; active: number; revoked: number };
    unredeemedCdks: { total: number; active: number; revoked: number };
    blacklist: number;
}

export function pageSellerEntitlementGroups(
    body: ManagePageQuery & { resourceId: string; deviceId?: string; status?: SellerManageStatus },
) {
    return sendApiRequest<ManagePage<SellerEntitlementGroupItem>>(
        "/order/seller/entitlement/group-page",
        "POST",
        undefined,
        body,
    );
}

export function pageSellerPublicOrders(
    body: ManagePageQuery & { resourceId: string; deviceId?: string; status?: SellerManageStatus },
) {
    return sendApiRequest<ManagePage<SellerPublicOrder>>(
        "/order/seller/public-order/page",
        "POST",
        undefined,
        body,
    );
}

export function pageSellerCdks(
    body: ManagePageQuery & {
        resourceId?: string;
        deviceId?: string;
        status?: CdkStatus;
        unredeemedOnly?: boolean;
    },
) {
    return sendApiRequest<ManagePage<CdkListItem>>(
        "/order/seller/cdk/page",
        "POST",
        undefined,
        body,
    );
}

export function pageSellerDeviceBlacklist(
    body: Pick<ManagePageQuery, "search" | "page" | "pageSize"> & {
        resourceId?: string;
        scope?: DeviceBlacklistScope;
    },
) {
    return sendApiRequest<ManagePage<SellerDeviceBlacklistItem>>(
        "/order/seller/device-blacklist/page",
        "POST",
        undefined,
        body,
    );
}

export function getSellerManageCounts(body: { resourceId: string; deviceId?: string }) {
    return sendApiRequest<SellerManageCounts>(
        "/order/seller/manage/counts",
        "POST",
        undefined,
        body,
    );
}

export function revokeSellerCdk(body: {
    resourceId: string;
    code: string;
    reason?: string;
}) {
    return sendApiRequest<{
        resourceId: string;
        code: string;
        status: CdkStatus;
    }>("/order/seller/cdk/revoke", "POST", undefined, body);
}

export function restoreSellerCdk(body: { resourceId: string; code: string }) {
    return sendApiRequest<{
        resourceId: string;
        code: string;
        status: CdkStatus;
    }>("/order/seller/cdk/restore", "POST", undefined, body);
}

export function listDeviceBindingPolicies(body: { resourceId: string }) {
    return sendApiRequest<DeviceBindingPolicy[]>(
        "/order/seller/device-binding-policy/list",
        "POST",
        undefined,
        body,
    );
}

export function upsertDeviceBindingPolicy(body: {
    resourceId: string;
    deviceIds: string[];
    enabled: boolean;
    maxDevicesPerPurchase: number;
}) {
    return sendApiRequest<DeviceBindingPolicy[]>(
        "/order/seller/device-binding-policy/upsert",
        "POST",
        undefined,
        body,
    );
}

export function listSellerDeviceBindings(body: {
    resourceId: string;
    deviceId?: string;
    buyerUserId?: string;
    limit?: number;
}) {
    return sendApiRequest<SellerDeviceBinding[]>(
        "/order/seller/device-binding/list",
        "POST",
        undefined,
        body,
    );
}

export function revokeSellerDeviceBinding(body: {
    resourceId: string;
    deviceId: string;
    buyerUserId: string;
    deviceSerial: string;
    reason?: string;
}) {
    return sendApiRequest<{ affected: number }>(
        "/order/seller/device-binding/revoke",
        "POST",
        undefined,
        body,
    );
}

export function restoreSellerDeviceBinding(body: {
    resourceId: string;
    deviceId: string;
    buyerUserId: string;
    deviceSerial: string;
}) {
    return sendApiRequest<{ affected: number }>(
        "/order/seller/device-binding/restore",
        "POST",
        undefined,
        body,
    );
}

export function unbindSellerDeviceBinding(body: {
    resourceId: string;
    deviceId: string;
    buyerUserId: string;
    deviceSerial: string;
}) {
    return sendApiRequest<{ affected: number }>(
        "/order/seller/device-binding/unbind",
        "POST",
        undefined,
        body,
    );
}

export function listSellerDeviceBlacklist(
    body: {
        resourceId?: string;
        scope?: DeviceBlacklistScope;
        limit?: number;
    } = {},
) {
    return sendApiRequest<SellerDeviceBlacklistItem[]>(
        "/order/seller/device-blacklist/list",
        "POST",
        undefined,
        body,
    );
}

export function addSellerDeviceBlacklist(body: {
    scope: DeviceBlacklistScope;
    resourceId?: string;
    deviceSerial: string;
    reason?: string;
    sourceBuyerUserId?: string;
    sourceDeviceName?: string;
    alsoRevokeBindings?: boolean;
}) {
    return sendApiRequest<{
        scope: DeviceBlacklistScope;
        resourceId: string;
        deviceSerial: string;
        revokedBindings: number;
    }>("/order/seller/device-blacklist/add", "POST", undefined, body);
}

export function removeSellerDeviceBlacklist(body: {
    scope: DeviceBlacklistScope;
    resourceId?: string;
    deviceSerial: string;
}) {
    return sendApiRequest<{ deleted: boolean }>(
        "/order/seller/device-blacklist/remove",
        "POST",
        undefined,
        body,
    );
}

export interface AfdianReissueCandidate {
  key: string;
  externalOrderId: string;
  externalProductId: string;
  externalSkuId: string;
  buyerPlatformUserId: string;
  buyerUserId: string;
  resourceId: string;
  deviceId: string;
  purchaseTime: string;
  amount: string;
  canReissue: boolean;
  reason: string;
}

export interface AfdianReconcileResponse {
  candidates: AfdianReissueCandidate[];
  skippedOrders: number;
  matchedItems: number;
}

export interface AfdianReissueItem {
  order: AfdianOrder;
  externalSkuId: string;
  resourceId: string;
  deviceId: string;
}

export interface AfdianReissueResult {
  key: string;
  externalOrderId: string;
  externalSkuId: string;
  resourceId: string;
  deviceId: string;
  ok: boolean;
  status: string;
  reason: string;
  buyerUserId: string;
}

export interface AfdianReissueResponse {
  results: AfdianReissueResult[];
  succeeded: number;
  skipped: number;
  failed: number;
}

export function reconcileAfdianOrders(body: { orders: AfdianOrder[] }) {
  return sendApiRequest<AfdianReconcileResponse>(
    "/order/seller/afdian/reconcile",
    "POST",
    undefined,
    body,
  );
}

export function reissueAfdianOrders(body: { items: AfdianReissueItem[] }) {
  return sendApiRequest<AfdianReissueResponse>(
    "/order/seller/afdian/reissue",
    "POST",
    undefined,
    body,
  );
}

// ---- 爱发电自动补单（服务端托管凭据，每 15 分钟补一次） ----

export interface AfdianAutoReissueStats {
  fetched: number;
  matched: number;
  checked: number;
  granted: number;
  waitingBinding: number;
  failed: number;
  truncated: boolean;
}

/** 服务端不会返回 token，连掩码都没有。 */
export interface AfdianAutoReissueStatus {
  configured: boolean;
  enabled: boolean;
  afdianUserId: string;
  intervalMinutes: number;
  /** ok / network / rejected / seller_inactive / error / disabled；还没跑过为空。 */
  lastStatus: string;
  lastError: string;
  lastRunAt: string;
  lastSuccessAt: string;
  nextRunAt: string;
  lastStats: AfdianAutoReissueStats;
}

export function getAfdianAutoReissueStatus() {
  return sendApiRequest<AfdianAutoReissueStatus>(
    "/order/seller/afdian/auto-reissue/status",
    "POST",
  );
}

export function saveAfdianAutoReissue(body: { afdianUserId: string; token: string }) {
  return sendApiRequest<AfdianAutoReissueStatus>(
    "/order/seller/afdian/auto-reissue/save",
    "POST",
    undefined,
    body,
  );
}

export function removeAfdianAutoReissue() {
  return sendApiRequest<{ ok: boolean }>(
    "/order/seller/afdian/auto-reissue/remove",
    "POST",
  );
}

// ---- 创作者自有网站授权 ----

export interface DecryptPeriodLimits {
    daily: number | null;
    weekly: number | null;
    monthly: number | null;
}

export interface DecryptLimits {
    perIp: DecryptPeriodLimits;
    distinctIps: DecryptPeriodLimits;
}

export type ExternalBuyUrlParamSource =
    | "astroboxUserId"
    | "deviceSerial"
    | "deviceModel"
    | "resourceId";

export interface ExternalBuyUrlParam {
    source: ExternalBuyUrlParamSource;
    paramName: string;
}

export interface ExternalAuthorizationConfig {
    id: string;
    resourceId: string;
    deviceId: string;
    enabled: boolean;
    displayName: string;
    authorizationUrl: string;
    buyUrl: string;
    buyUrlParams?: ExternalBuyUrlParam[];
    issuer: string;
    kid: string;
    publicKey: string;
    revision: number;
    decryptLimits: DecryptLimits;
    createdAt: string;
    updatedAt: string;
}

export interface ExternalAuthorizationPlatformInfo {
    protocol: string;
    issuer: string;
    alg: string;
    kid: string;
    publicKey: string;
    challengeTyp: string;
    grantTyp: string;
}

export interface UpsertExternalAuthorizationBody {
    resourceId: string;
    deviceId: string;
    enabled?: boolean;
    displayName?: string;
    authorizationUrl: string;
    buyUrl?: string;
    buyUrlParams?: ExternalBuyUrlParam[];
    issuer: string;
    publicKey: string;
    decryptLimits?: DecryptLimits;
    // 资源未上架时的所有权证明
    repoOwner?: string;
    repoName?: string;
    commitSha?: string;
}

export interface ExternalAuthorizationRepoProof {
    repoOwner: string;
    repoName: string;
    commitSha: string;
}

// 服务端对未上架资源缺少 repo 证明时返回的原因，用于识别「需要发布时再登记」
export const EXTERNAL_AUTHORIZATION_PROOF_REQUIRED =
    "repo ownership proof required for unlisted resource";

// 服务端对已上架资源新增了尚未合入目录的设备时返回的原因
export const EXTERNAL_AUTHORIZATION_DEVICE_NOT_DECLARED =
    "deviceId not declared in manifest downloads";

export function listExternalAuthorizations(body: { resourceId?: string } = {}) {
    return sendApiRequest<{
        platform: ExternalAuthorizationPlatformInfo;
        configs: ExternalAuthorizationConfig[];
    }>("/order/seller/external-authorization/list", "POST", undefined, body);
}

export function upsertExternalAuthorization(body: UpsertExternalAuthorizationBody) {
    return sendApiRequest<ExternalAuthorizationConfig>(
        "/order/seller/external-authorization/upsert",
        "POST",
        undefined,
        body,
    );
}

export function disableExternalAuthorization(body: { resourceId: string; deviceId: string }) {
    return sendApiRequest<ExternalAuthorizationConfig>(
        "/order/seller/external-authorization/disable",
        "POST",
        undefined,
        body,
    );
}
