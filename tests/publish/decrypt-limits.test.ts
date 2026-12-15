import { expect, test } from "bun:test";
import type { DecryptLimits, SellerResourceSku } from "../../app/api/astrobox/order";
import {
  decryptLimitInputs,
  findAfdianLimits,
  limitsForSkuSave,
  parseDecryptLimits,
} from "../../app/logic/publish/decrypt-limits";
import {
  clearExternalAuthorizationDraft,
  getExternalAuthorizationDraft,
  setExternalAuthorizationDraft,
} from "../../app/logic/publish/external-authorization-drafts";

const limits: DecryptLimits = {
  perIp: { daily: 1, weekly: 100, monthly: 10000 },
  distinctIps: { daily: null, weekly: 3, monthly: 12 },
};
const sku: SellerResourceSku = {
  platform: "afd", resourceId: "resource", deviceId: "device-a",
  externalProductId: "plan", externalSkuId: "sku", title: "", buyUrl: "",
  isPaid: true, enabled: true, decryptLimits: limits,
};

test("all six settings round trip, including the two endpoints and unlimited values", () => {
  const fields = decryptLimitInputs(limits);
  expect(fields.distinctIps.daily).toBe("");
  expect(parseDecryptLimits(fields)).toEqual(limits);
  expect(parseDecryptLimits(decryptLimitInputs())).toEqual({
    perIp: { daily: null, weekly: null, monthly: null },
    distinctIps: { daily: null, weekly: null, monthly: null },
  });
});

test("invalid limits never become unlimited or rounded on save", () => {
  for (const input of ["0", "-1", "10001", "1.2", "1e2", "x"]) {
    const fields = decryptLimitInputs(limits);
    fields.distinctIps.weekly = input;
    expect(parseDecryptLimits(fields)).toBeNull();
    expect(() => limitsForSkuSave([sku], "device-a", "device-b", { ...sku, limitInputs: fields })).toThrow();
  }
});

test("website drafts preserve their limits separately for each device", () => {
  const draft = { resourceId: "site-resource", deviceId: "watch", issuer: "shop",
    publicKey: "fixture", authorizationUrl: "https://example.com/auth", decryptLimits: limits };
  setExternalAuthorizationDraft(draft);
  try {
    expect(getExternalAuthorizationDraft(draft.resourceId, "watch")?.decryptLimits).toEqual(limits);
    expect(getExternalAuthorizationDraft(draft.resourceId, "band")).toBeNull();
  } finally {
    clearExternalAuthorizationDraft(draft.resourceId, draft.deviceId);
  }
});

test("only newly mapped devices inherit existing limits and unrelated SKUs are ignored", () => {
  expect(limitsForSkuSave([sku], "device-a", "device-a", sku)).toBeUndefined();
  expect(limitsForSkuSave([sku], "device-a", "device-b", sku)).toEqual(limits);
  expect(findAfdianLimits([sku], "device-b", { ...sku, externalProductId: "other" })).toBeUndefined();
  expect(findAfdianLimits([sku], "device-b", { ...sku, externalSkuId: "other" })).toBeUndefined();
  expect(findAfdianLimits([{ ...sku, platform: "dodo" }], "device-a", sku)).toBeUndefined();
});

test("clearing is explicit for both individual and batch saves", () => {
  const cleared = { ...sku, limitInputs: decryptLimitInputs() };
  for (const target of ["device-a", "device-b"]) {
    expect(limitsForSkuSave([sku], "device-a", target, cleared)).toEqual(parseDecryptLimits(cleared.limitInputs));
  }
});
