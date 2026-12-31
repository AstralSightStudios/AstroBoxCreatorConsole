import { sendApiRequest } from "./request";

export interface PublicDecryptPartnerItem {
  partnerId: string;
  displayName: string;
  description: string;
  enabled: boolean;
  allowV1: boolean;
  allowV2: boolean;
}

export interface AuthorResourcePartnerState {
  partnerId: string;
  displayName: string;
  partnerEnabled: boolean;
  effectiveAllowed: boolean;
  deniedBy: "partner_disabled" | "platform" | "author" | null;
  deniedReason: string;
  authorBlocked: boolean;
  authorReason: string;
  platformBlocked: boolean;
  platformReason: string;
  granted30d: number;
  denied30d: number;
}

export interface AuthorResourcePartnerPolicyItem {
  resourceId: string;
  blockAllPartners: boolean;
  blockAllReason: string;
  platformBlockAll: boolean;
  platformBlockAllReason: string;
  partners: AuthorResourcePartnerState[];
}

export interface AdminDecryptPartnerItem {
  partnerId: string;
  displayName: string;
  description: string;
  oauthClientId: string;
  oauthAppName: string;
  secretHint: string;
  secretVersion: number;
  requirePartnerSignature: boolean;
  enabled: boolean;
  allowV1: boolean;
  allowV2: boolean;
  rateLimitPerMinute: number;
  notes: string;
  platformRestrictionCount: number;
  authorRestrictionCount: number;
  last24h: { granted: number; denied: number };
  last7d: { granted: number; denied: number };
  createdAt?: string;
  updatedAt?: string;
}

export interface AdminPartnerCreateResult {
  partnerId: string;
  displayName: string;
  oauthClientId: string;
  secretHint: string;
  secretVersion: number;
  partnerSecret: string;
}

export interface AdminPartnerRotateResult {
  partnerId: string;
  secretHint: string;
  secretVersion: number;
  partnerSecret: string;
}

export interface AdminPartnerRestrictionItem {
  id: string;
  scope: "platform" | "author";
  partnerId: string;
  resourceId: string;
  blocked: boolean;
  reason: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export type PartnerDecryptOutcome =
  | "granted"
  | "denied_platform"
  | "denied_author"
  | "denied_partner"
  | "denied_entitlement"
  | "denied_quota"
  | "denied_other";

export interface AdminPartnerAuditLogItem {
  id: string;
  partnerId: string;
  userId: string;
  resourceId: string;
  deviceId: string;
  fileHash: string;
  cryptoVersion: number;
  outcome: PartnerDecryptOutcome;
  reason: string;
  ip: string;
  createdAt: string;
}

export interface AdminPartnerWasmReleaseItem {
  id: string;
  partnerId: string;
  channel: string;
  version: string;
  buildNumber: number;
  abiVersion: number;
  sha256: string;
  sizeBytes: number;
  signature: string;
  downloadUrl: string;
  hostedLocally: boolean;
  mandatory: boolean;
  enabled: boolean;
  revoked: boolean;
  notes: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

function buildQuery(params: Record<string, unknown>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    query.set(key, String(value));
  }
  const text = query.toString();
  return text ? `?${text}` : "";
}

export const PartnerDecryptApi = {
  author: {
    listPartners: () =>
      sendApiRequest<{ items: PublicDecryptPartnerItem[] }>(
        "/resource/partner-decrypt/partners",
        "GET",
      ),
    listPolicies: (resourceIds: string[]) =>
      sendApiRequest<{
        partners: PublicDecryptPartnerItem[];
        items: AuthorResourcePartnerPolicyItem[];
      }>("/resource/partner-decrypt/policies/list", "POST", undefined, {
        resourceIds,
      }),
    upsertPolicy: (body: {
      resourceId: string;
      partnerId: string;
      blocked: boolean;
      reason?: string;
    }) =>
      sendApiRequest<{
        ok: true;
        scope: "author";
        partnerId: string;
        resourceId: string;
        blocked: boolean;
        reason: string;
      }>("/resource/partner-decrypt/policy/upsert", "POST", undefined, body),
  },
  admin: {
    listPartners: () =>
      sendApiRequest<{ items: AdminDecryptPartnerItem[] }>(
        "/admin/partner-decrypt/partners",
        "GET",
      ),
    createPartner: (body: {
      partnerId: string;
      displayName: string;
      description?: string;
      oauthClientId: string;
      oauthAppName?: string;
      requirePartnerSignature?: boolean;
      enabled?: boolean;
      allowV1?: boolean;
      allowV2?: boolean;
      rateLimitPerMinute?: number;
      notes?: string;
    }) =>
      sendApiRequest<AdminPartnerCreateResult>(
        "/admin/partner-decrypt/partners",
        "POST",
        undefined,
        body,
      ),
    updatePartner: (
      partnerId: string,
      patch: {
        displayName?: string;
        description?: string;
        oauthClientId?: string;
        oauthAppName?: string;
        requirePartnerSignature?: boolean;
        enabled?: boolean;
        allowV1?: boolean;
        allowV2?: boolean;
        rateLimitPerMinute?: number;
        notes?: string;
      },
    ) =>
      sendApiRequest<AdminDecryptPartnerItem>(
        `/admin/partner-decrypt/partners/${encodeURIComponent(partnerId)}`,
        "PATCH",
        undefined,
        patch,
      ),
    rotateSecret: (partnerId: string) =>
      sendApiRequest<AdminPartnerRotateResult>(
        `/admin/partner-decrypt/partners/${encodeURIComponent(partnerId)}/rotate-secret`,
        "POST",
      ),
    listRestrictions: (query?: {
      partnerId?: string;
      resourceId?: string;
      scope?: string;
      limit?: number;
    }) =>
      sendApiRequest<{ items: AdminPartnerRestrictionItem[] }>(
        `/admin/partner-decrypt/restrictions${buildQuery(query ?? {})}`,
        "GET",
      ),
    upsertPlatformRestriction: (body: {
      partnerId: string;
      resourceId: string;
      blocked: boolean;
      reason?: string;
    }) =>
      sendApiRequest<AdminPartnerRestrictionItem>(
        "/admin/partner-decrypt/restrictions/upsert",
        "POST",
        undefined,
        body,
      ),
    listLogs: (query?: {
      partnerId?: string;
      resourceId?: string;
      userId?: string;
      outcome?: string;
      limit?: number;
      offset?: number;
    }) =>
      sendApiRequest<{ total: number; items: AdminPartnerAuditLogItem[] }>(
        `/admin/partner-decrypt/logs${buildQuery(query ?? {})}`,
        "GET",
      ),
    wasmReleases: {
      list: (query?: { partnerId?: string; channel?: string; limit?: number }) =>
        sendApiRequest<{ items: AdminPartnerWasmReleaseItem[] }>(
          `/admin/partner-decrypt/wasm-releases${buildQuery(query ?? {})}`,
          "GET",
        ),
      create: (body: {
        partnerId: string;
        channel?: string;
        version: string;
        buildNumber: number;
        abiVersion?: number;
        wasmBase64?: string;
        downloadUrl?: string;
        sha256?: string;
        sizeBytes?: number;
        mandatory?: boolean;
        enabled?: boolean;
        notes?: string;
      }) =>
        sendApiRequest<AdminPartnerWasmReleaseItem>(
          "/admin/partner-decrypt/wasm-releases",
          "POST",
          undefined,
          body,
        ),
      update: (
        id: string,
        patch: {
          enabled?: boolean;
          revoked?: boolean;
          mandatory?: boolean;
          downloadUrl?: string;
          notes?: string;
        },
      ) =>
        sendApiRequest<AdminPartnerWasmReleaseItem>(
          `/admin/partner-decrypt/wasm-releases/${encodeURIComponent(id)}`,
          "PATCH",
          undefined,
          patch,
        ),
      remove: (id: string) =>
        sendApiRequest<{ deleted: true }>(
          `/admin/partner-decrypt/wasm-releases/${encodeURIComponent(id)}`,
          "DELETE",
        ),
    },
  },
};
