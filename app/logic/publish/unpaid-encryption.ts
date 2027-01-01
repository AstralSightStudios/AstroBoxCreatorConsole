/**
 * 「更新仓库」前的付费配置检查。
 *
 * 加密只能保证包体不能被直接安装；用户能不能拿到解密密钥，服务端看的是
 * 同一个资源 ID 下该设备有没有付费 SKU（或自有网站授权）。只上传了密钥、
 * 没配 SKU 时，服务端会把它当成免费资源，任何用户无需购买即可拿到密钥下载。
 * 换过资源 ID、SKU 还留在旧 ID 上也是同样的结果，所以必须按本次提交的 ID 查。
 * 例外情况：
 * - 已上架资源随类型一起换 ID（migratingFromId）：提交前登记了迁移，服务端在
 *   新 ID 第一次被访问时就先把旧 ID 上的付费配置搬过来，旧 ID 上的配置也算数；
 * - 创作者使用自建激活、第三方授权或包体内激活校验：不依赖平台 SKU，
 *   弹窗只负责提醒并允许确认继续。
 */
import {
  listExternalAuthorizations,
  listSellerResourceConfigs,
  type SellerResourceSku,
} from "~/api/astrobox/order";
import { listExternalAuthorizationDrafts } from "./external-authorization-drafts";

export type UnpaidEncryptionCheck =
  | { status: "ok" }
  /** 这些加密设备在该资源 ID 下没有任何付费配置 */
  | { status: "unprotected"; resourceId: string; deviceIds: string[] }
  /** 查询付费配置失败，无法确认；deviceIds 为全部加密设备 */
  | { status: "unknown"; resourceId: string; deviceIds: string[]; error: string };

/**
 * 找出启用了加密、但在 resourceId 下没有付费保护的设备。
 *
 * 与服务端判定保持一致：SKU 只看 isPaid，不看 enabled（停用的付费映射仍然拦截）；
 * 卖家不是资源作者的映射（rejected_resource_owner）服务端会忽略，不算保护。
 * 自有网站授权配置只要存在（含停用、含待发布时登记的草稿）即视为受保护。
 */
export function findUnprotectedEncryptedDevices(input: {
  resourceId: string;
  encryptedDeviceIds: string[];
  skus: Pick<SellerResourceSku, "resourceId" | "deviceId" | "isPaid" | "validationStatus">[];
  externalAuthorizations: Array<{ resourceId: string; deviceId: string }>;
}): string[] {
  const resourceId = input.resourceId.trim();
  const protectedDevices = new Set<string>();
  for (const sku of input.skus) {
    if (
      sku.resourceId === resourceId &&
      sku.isPaid &&
      sku.validationStatus !== "rejected_resource_owner"
    ) {
      protectedDevices.add(sku.deviceId);
    }
  }
  for (const config of input.externalAuthorizations) {
    if (config.resourceId === resourceId) protectedDevices.add(config.deviceId);
  }

  const encrypted = new Set(
    input.encryptedDeviceIds.map((deviceId) => deviceId.trim()).filter(Boolean),
  );
  return Array.from(encrypted).filter((deviceId) => !protectedDevices.has(deviceId));
}

type Protection = {
  skus: Pick<SellerResourceSku, "resourceId" | "deviceId" | "isPaid" | "validationStatus">[];
  externalAuthorizations: Array<{ resourceId: string; deviceId: string }>;
};

/** 换 ID 迁移时旧 ID 上的付费配置合入后会落到新 ID 上，按新 ID 计入。 */
export function combineProtection(
  resourceId: string,
  current: Protection,
  inherited: Protection | null,
): Protection {
  const asCurrent = <T extends { resourceId: string }>(items: T[]) =>
    items.map((item) => ({ ...item, resourceId }));
  return {
    skus: [...current.skus, ...asCurrent(inherited?.skus ?? [])],
    externalAuthorizations: [
      ...current.externalAuthorizations,
      ...asCurrent(inherited?.externalAuthorizations ?? []),
    ],
  };
}

async function listProtection(resourceId: string): Promise<Protection> {
  const [resourceConfigs, externalConfigs] = await Promise.all([
    listSellerResourceConfigs({ resourceId }),
    // 自有网站授权是可选功能，列表拿不到时只按 SKU 判断
    listExternalAuthorizations({ resourceId })
      .then((result) => result.configs)
      .catch(() => []),
  ]);
  return {
    skus: resourceConfigs.skus,
    externalAuthorizations: [
      ...externalConfigs,
      ...listExternalAuthorizationDrafts(resourceId),
    ],
  };
}

export async function checkUnpaidEncryption(
  resourceId: string,
  encryptedDeviceIds: string[],
  options: { migratingFromId?: string | null } = {},
): Promise<UnpaidEncryptionCheck> {
  const id = resourceId.trim();
  if (!id || encryptedDeviceIds.length === 0) return { status: "ok" };
  const fromId = options.migratingFromId?.trim() ?? "";

  try {
    const [current, inherited] = await Promise.all([
      listProtection(id),
      fromId && fromId !== id ? listProtection(fromId) : null,
    ]);
    const deviceIds = findUnprotectedEncryptedDevices({
      resourceId: id,
      encryptedDeviceIds,
      ...combineProtection(id, current, inherited),
    });
    return deviceIds.length > 0
      ? { status: "unprotected", resourceId: id, deviceIds }
      : { status: "ok" };
  } catch (error) {
    return {
      status: "unknown",
      resourceId: id,
      deviceIds: findUnprotectedEncryptedDevices({
        resourceId: id,
        encryptedDeviceIds,
        skus: [],
        externalAuthorizations: [],
      }),
      error: (error as Error)?.message || String(error),
    };
  }
}
