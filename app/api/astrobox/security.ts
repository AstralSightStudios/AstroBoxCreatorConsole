import { sendApiRequest } from "./request";

export type RiskLevel = "none" | "low" | "medium" | "high";

export interface RiskLevelSummary {
  low: number;
  medium: number;
  high: number;
  total: number;
}

export interface ProtectedKeyStatus {
  configured: boolean;
  publicKeyHex: string | null;
  configuredPublicKey: string | null;
  isolatedFromNormalKey: boolean;
}

export interface SecurityOverview {
  last24h: RiskLevelSummary;
  last7d: RiskLevelSummary;
  uniqueRiskyDevices7d: number;
  activeBlockedDevices: number;
  activeProtectedReleases: number;
  topSignals: { signal: string; count: number }[];
  protectedKey: ProtectedKeyStatus;
}

export interface SecurityRiskEventItem {
  id: string;
  instance: string;
  signatureVerified: boolean;
  level: RiskLevel;
  platform: string;
  nativeVersion: string;
  enginePatch: string;
  packageId: string;
  buildNumber: number;
  signals: string[];
  cacheFailures: number;
  trapCount: number;
  codeIntegrityOk: boolean;
  ip: string;
  createdAt: string;
}

export interface SecurityRiskDeviceItem {
  instance: string;
  totalEvents: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  verifiedCount: number;
  lastSeen: string | null;
  lastPlatform: string;
  lastNativeVersion: string;
  lastIp: string;
  signals: string[];
  blocked: boolean;
  blockReason: string;
  blockedAt: string | null;
  blockExpiresAt: string | null;
}

export interface ProtectedLogicReleaseItem {
  id: string;
  channel: string;
  platform: string;
  packageId: string;
  buildNumber: number;
  minHostApiLevel: number;
  minNativeVersion: string;
  maxNativeVersion: string;
  engineCompatHash: number;
  rawModuleSha256: string;
  encryptedPayloadSha256: string;
  ciphertextBytes: number;
  rollout: number;
  enabled: boolean;
  revoked: boolean;
  notes: string;
  createdBy: string | null;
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

export const SecurityApi = {
  overview: () => sendApiRequest<SecurityOverview>("/admin/security/overview", "GET"),
  events: (query: {
    level?: string;
    platform?: string;
    signal?: string;
    instance?: string;
    limit?: number;
    offset?: number;
  }) =>
    sendApiRequest<{ total: number; items: SecurityRiskEventItem[] }>(
      `/admin/security/events${buildQuery(query)}`,
      "GET",
    ),
  devices: (limit = 100) =>
    sendApiRequest<{ items: SecurityRiskDeviceItem[] }>(
      `/admin/security/devices${buildQuery({ limit })}`,
      "GET",
    ),
  blockDevice: (instance: string, body: { reason?: string; expiresAt?: string | null }) =>
    sendApiRequest<{ instance: string; active: boolean; reason: string }>(
      `/admin/security/devices/${encodeURIComponent(instance)}/block`,
      "POST",
      undefined,
      body,
    ),
  unblockDevice: (instance: string) =>
    sendApiRequest<{ unblocked: true }>(
      `/admin/security/devices/${encodeURIComponent(instance)}/block`,
      "DELETE",
    ),
  protectedReleases: {
    list: (query?: { channel?: string; limit?: number }) =>
      sendApiRequest<{ items: ProtectedLogicReleaseItem[] }>(
        `/admin/security/protected-releases${buildQuery(query ?? {})}`,
        "GET",
      ),
    update: (
      id: string,
      body: { enabled?: boolean; revoked?: boolean; rollout?: number; notes?: string },
    ) =>
      sendApiRequest<ProtectedLogicReleaseItem>(
        `/admin/security/protected-releases/${encodeURIComponent(id)}`,
        "PATCH",
        undefined,
        body,
      ),
    remove: (id: string) =>
      sendApiRequest<{ deleted: true }>(
        `/admin/security/protected-releases/${encodeURIComponent(id)}`,
        "DELETE",
      ),
  },
};
