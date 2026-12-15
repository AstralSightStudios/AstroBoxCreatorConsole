import type { DecryptLimits, DecryptPeriodLimits, SellerResourceSku } from "~/api/astrobox/order";

export const limitDimensions = ["perIp", "distinctIps"] as const;
export const limitPeriods = ["daily", "weekly", "monthly"] as const;

export type DecryptLimitInputs = Record<keyof DecryptLimits, Record<keyof DecryptPeriodLimits, string>>;

export function decryptLimitInputs(limits?: DecryptLimits): DecryptLimitInputs {
  const fields = (periods?: DecryptPeriodLimits) => ({
    daily: String(periods?.daily ?? ""),
    weekly: String(periods?.weekly ?? ""),
    monthly: String(periods?.monthly ?? ""),
  });
  return { perIp: fields(limits?.perIp), distinctIps: fields(limits?.distinctIps) };
}

export function isValidDecryptLimit(input: string) {
  const value = input.trim();
  return value === "" || (/^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 10000);
}

export function parseDecryptLimits(inputs: DecryptLimitInputs): DecryptLimits | null {
  const limits: DecryptLimits = {
    perIp: { daily: null, weekly: null, monthly: null },
    distinctIps: { daily: null, weekly: null, monthly: null },
  };
  for (const dimension of limitDimensions) {
    for (const period of limitPeriods) {
      const value = inputs[dimension][period].trim();
      if (!isValidDecryptLimit(value)) return null;
      limits[dimension][period] = value ? Number(value) : null;
    }
  }
  return limits;
}

export function findAfdianLimits(
  skus: readonly SellerResourceSku[],
  deviceId: string,
  row: Pick<SellerResourceSku, "externalProductId" | "externalSkuId">,
) {
  const product = row.externalProductId.trim();
  const skuId = row.externalSkuId.trim();
  const matches = skus.filter(sku => sku.platform === "afd" &&
    sku.externalProductId === product && sku.externalSkuId === skuId);
  return (matches.find(sku => sku.deviceId === deviceId) ?? matches[0])?.decryptLimits;
}

export function limitsForSkuSave(
  skus: readonly SellerResourceSku[],
  deviceId: string,
  targetDeviceId: string,
  row: Pick<SellerResourceSku, "externalProductId" | "externalSkuId"> & { limitInputs?: DecryptLimitInputs },
): DecryptLimits | undefined {
  if (row.limitInputs) {
    const limits = parseDecryptLimits(row.limitInputs);
    if (!limits) throw new RangeError("Invalid decryption limits");
    return limits;
  }
  if (skus.some(sku => sku.platform === "afd" && sku.deviceId === targetDeviceId &&
    sku.externalProductId === row.externalProductId.trim() && sku.externalSkuId === row.externalSkuId.trim())) {
    return undefined;
  }
  const inherited = findAfdianLimits(skus, deviceId, row);
  if (inherited && limitDimensions.some(dimension => limitPeriods.some(period => inherited[dimension][period] != null))) {
    return inherited;
  }
}
