import { sendApiRequest } from "./request";

export type FeedFeature = {
  tag: string;
  confidence: number;
  evidence: string;
  source: "rule" | "ai" | "manual";
};

export type FeedStatus = {
  enabled: boolean;
  workerEnabled: boolean;
  aiEnabled: boolean;
  aiDailyLimit: number;
  algorithmVersion: string;
  sources: Array<{ _id: { source: string; status: string }; count: number }>;
  jobs: Array<{ _id: { kind: string; state: string }; count: number }>;
  pendingProfiles: number;
  tracking: { inFlight: number; droppedSinceStart: number; failedSinceStart: number };
  metrics?: {
    latency: Record<"feed" | "ranking" | "following", { requests: number; p50Ms: number; p95Ms: number; maxMs: number }>;
    snapshots: { expired: number; contextChanged: number; invalidated: number };
    events: { accepted: number; ignored: number; impressionsRecorded: number; outcomesRecorded: number };
  };
  states: Array<{ _id: string; data?: Record<string, unknown>; updatedAt?: string }>;
};

export type FeedItem = {
  key: string;
  source: "astrobox";
  sourceId: string;
  provider: string;
  title: string;
  summary?: string;
  resourceType: string;
  sourceTags: string[];
  ruleFeatures: FeedFeature[];
  aiFeatures: FeedFeature[];
  manualFeatures: FeedFeature[] | null;
  compatibility: {
    verifiedDeviceIds: string[];
    possibleDeviceIds: string[];
    evidence: string[];
  };
  manualCompatibility?: FeedItem["compatibility"] | null;
  status: string;
  hidden: boolean;
  canonicalGroupId?: string;
  sourceRevision: string;
  detailRevision: string;
  ai: { fingerprint: string; model?: string; generatedAt?: string; error?: string };
  detail?: Record<string, unknown>;
  version?: string;
  stats?: { views: number; downloads: number; ratingCount: number; ratingSum: number; trend: number };
  lastSeenAt?: string;
  firstSeenAt?: string;
};

export type FeedJob = {
  _id: string;
  kind: string;
  state: string;
  attempts: number;
  lastError?: string;
  availableAt?: string;
  updatedAt?: string;
};

export type ContentKind = "resource" | "plugin" | "article" | "event" | "note";
export type ContentState = "draft" | "pending_review" | "active" | "limited" | "unlisted" | "removed" | "expired";
export type RiskLevel = "R0" | "R1" | "R2" | "R3" | "R4";
export type RecommendationEligibility = "eligible" | "limited" | "blocked";

export type AdminFeedCapabilities = {
  viewOverview: boolean;
  inspectDecisions: boolean;
  manageCases: boolean;
  transitionContentState: boolean;
  manageCatalog: boolean;
  managePolicies: boolean;
  manageExperiments: boolean;
  viewAudit: boolean;
};

export type AdminFeedOverview = {
  algorithmVersion: string;
  capabilities: AdminFeedCapabilities;
  generatedAt: string;
  contentPool: { breakdown: Array<{ _id: { state: string; recommendation: string }; count: number }> };
  governance: { openCases: number; overdueCases: number };
  funnel7d: {
    impressions: number;
    opens: number;
    downloads: number;
    installs: number;
    installFailures: number;
    hides: number;
    reports: number;
  };
  decisions24h: number;
  activePolicy: { policyId: string; version: string; revision: number; title: string };
  runningExperiments: Array<{ experimentId: string; name: string; surface: string; trafficPercent: number }>;
  metrics: NonNullable<FeedStatus["metrics"]>;
};

export type AdminContentRow = {
  id: string;
  kind: ContentKind;
  title: string;
  summary: string;
  source: string;
  version: number;
  state: ContentState;
  riskLevel: RiskLevel;
  policy: { safety: string; quality: string; rights: string; recommendation: RecommendationEligibility };
  updatedAt?: string;
  eligibility?: {
    state: ContentState;
    recommendation: RecommendationEligibility;
    riskLevel: RiskLevel;
    reasonCode: string;
    reasonText: string;
    expiresAt: string | null;
    surfaces: Record<string, boolean>;
  } | null;
};

export type PolicyCaseRow = {
  caseId: string;
  target: { kind: ContentKind; id: string; contentKey: string; version?: number; title?: string };
  source: string;
  category: string;
  severity: "low" | "medium" | "high" | "critical";
  status: string;
  assignedTo?: string | null;
  reportCount: number;
  overdue?: boolean;
  evidenceSummary?: Array<{ type: string; text?: string }>;
  decision: { action: string; reason: string; actor: string; at: string } | null;
  appeal: { reason: string; contentVersion: number; submittedBy: string; submittedAt: string } | null;
  dueAt: string;
  createdAt?: string;
  updatedAt?: string;
  canAppeal?: boolean;
};

export type MixPolicyConfig = {
  surface: "home" | "theme";
  slots: Array<"main" | "personalized" | "fresh" | "community" | "explore" | "editorial">;
  maxPerAuthor: number;
  maxPerCanonicalGroup: number;
  maxSameTagRun: number;
  maxSameResourceTypeRun: number;
  cooldownHours: number;
};

export type ScoreWeights = {
  relevance: number;
  quality: number;
  freshness: number;
  communityHealth: number;
  creatorReliability: number;
  exploration: number;
  editorial: number;
};

export type FeedPolicyRevision = {
  policyId: string;
  version: string;
  revision: number;
  status: string;
  title: string;
  description: string;
  mixPolicy: MixPolicyConfig;
  scoreWeights: ScoreWeights;
  startsAt: string | null;
  endsAt: string | null;
  createdBy: string;
  approvedBy: string | null;
  rollbackFromRevision: number | null;
  createdAt?: string;
};

export type FeedExperiment = {
  experimentId: string;
  name: string;
  description: string;
  surface: "home" | "following" | "theme" | "related";
  status: string;
  trafficPercent: number;
  variants: Array<{ id: string; weight: number; policyVersion?: string }>;
  stopReason?: string | null;
  createdAt?: string;
};

export type FeedAuditEntry = {
  actorId: string;
  actorRole: string;
  action: string;
  target: { kind: string; id: string; version?: number };
  before: unknown;
  after: unknown;
  reason: string;
  requestId: string;
  createdAt: string;
};

export type CreatorFeedOverview = {
  period: string;
  generatedAt: string;
  summary: {
    totalCount: number;
    eligibleCount: number;
    limitedCount: number;
    blockedCount: number;
    pendingReviewCount: number;
    activePromotions: number;
    openCases: number;
  };
  funnel: {
    impressions: number;
    opens: number;
    downloads: number;
    installs: number;
    installFailures: number;
    hides: number;
    reports: number;
    openRate: number;
    downloadRate: number;
    installRate: number;
    installFailureRate: number;
  };
  laneMix: Array<{ lane: string; count: number; ratio: number }>;
  deviceCoverage: Array<{ deviceId: string; count: number }>;
  alerts: Array<{ code: string; severity: "info" | "warn" | "high"; message: string }>;
  definitions: Record<string, string>;
};

export type CreatorContentRow = {
  contentKey: string;
  kind: ContentKind;
  id: string;
  title: string;
  summary: string;
  version: number;
  versionLabel: string;
  state: ContentState;
  recommendation: RecommendationEligibility;
  riskLevel: RiskLevel;
  reasonCode: string;
  reasonText: string;
  deviceIds: string[];
  tags: string[];
  updatedAt: string | null;
  funnel7d: {
    impressions: number;
    opens: number;
    downloads: number;
    installs: number;
    installFailures: number;
    hides: number;
    reports: number;
  };
  openCaseCount: number;
  hintCount: number;
};

export type CreatorContentDetail = {
  item: CreatorContentRow;
  eligibility: {
    state: ContentState;
    recommendation: RecommendationEligibility;
    riskLevel: RiskLevel;
    reasonCode: string;
    reasonText: string;
    expiresAt: string | null;
    surfaces: Record<string, boolean>;
  };
  funnel7d: Record<string, number>;
  funnel30d: Record<string, number>;
  laneMix: Array<{ lane: string; count: number; ratio: number }>;
  hints: Array<{ code: string; severity: "info" | "warn" | "high"; title: string; suggestion: string }>;
  cases: PolicyCaseRow[];
  recentDecisions: Array<{
    decisionId: string;
    surface: string;
    algorithmVersion: string;
    policyVersion: string;
    position: number | null;
    lane: string | null;
    explanationCodes: string[];
    reasons: Array<{ code: string; text: string }>;
    createdAt: string;
  }>;
};

function query(params: Record<string, string | number | undefined>) {
  const value = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join("&");
  return value ? `?${value}` : "";
}

export type WeightRow = { key: string; title: string; creator: number; editor: number; total: number };

export const CreatorFeedApi = {
  overview: (period: "7d" | "30d" = "7d") =>
    sendApiRequest<CreatorFeedOverview>(`/creator/feed/overview${query({ period })}`, "GET"),
  content: (params: { state?: string; kind?: string; q?: string; limit?: number } = {}) =>
    sendApiRequest<{ total: number; items: CreatorContentRow[] }>(`/creator/feed/content${query(params)}`, "GET"),
  contentDetail: (kind: ContentKind, id: string) =>
    sendApiRequest<CreatorContentDetail>(`/creator/feed/content/${kind}/${encodeURIComponent(id)}`, "GET"),
  cases: (status = "all") =>
    sendApiRequest<{ items: PolicyCaseRow[] }>(`/creator/feed/cases${query({ status })}`, "GET"),
  appealCase: (caseId: string, body: { contentVersion: number; reason: string; evidence?: Array<{ type: string; uri?: string; text?: string }> }) =>
    sendApiRequest<PolicyCaseRow>(`/creator/feed/cases/${encodeURIComponent(caseId)}/appeal`, "POST", undefined, body),
  previewPromotion: (body: { targetType: "resource" | "plugin" | "article" | "event"; targetId: string; durationDays?: number; weight?: number }) =>
    sendApiRequest<{
      eligible: boolean;
      blockedReason: string | null;
      contentKey: string;
      durationDays: number;
      weight: number;
      estimatedCostUnits: number;
      estimatedReachMultiplier: number;
      quota: unknown;
    }>("/creator/feed/promotion/preview", "POST", undefined, body),
};

export const FeedAdminApi = {
  overview: () => sendApiRequest<AdminFeedOverview>("/admin/feed/overview", "GET"),
  syncProjections: () => sendApiRequest<{ synced: number }>("/admin/feed/sync-projections", "POST", undefined, {}),
  content: (params: { kind?: string; state?: string; recommendation?: string; riskLevel?: string; q?: string; limit?: number } = {}) =>
    sendApiRequest<{ total: number; items: AdminContentRow[] }>(`/admin/feed/content${query(params)}`, "GET"),
  transitionState: (
    kind: ContentKind,
    id: string,
    body: {
      state: ContentState;
      recommendation?: RecommendationEligibility;
      riskLevel?: RiskLevel;
      reasonCode: string;
      reasonText?: string;
      expiresAt?: string | null;
    },
  ) => sendApiRequest<{ ok: boolean; eligibility: unknown }>(`/admin/feed/content/${kind}/${encodeURIComponent(id)}/state`, "POST", undefined, body),
  decisions: (params: { contentKey?: string; userId?: string; surface?: string; limit?: number } = {}) =>
    sendApiRequest<{
      items: Array<{
        decisionId: string;
        userId: string | null;
        surface: string;
        deviceIds: string[];
        algorithmVersion: string;
        policyVersion: string;
        experiment: { id: string; variant: string } | null;
        itemCount: number;
        matchedItem: { key: string; position: number; lane: string; explanationCodes: string[]; visibilityState: string } | null;
        topItems: Array<{ key: string; position: number; lane: string; explanationCodes: string[] }>;
        createdAt: string;
      }>;
    }>(`/admin/feed/decisions${query(params)}`, "GET"),
  cases: (params: { status?: string; severity?: string; source?: string; limit?: number } = {}) =>
    sendApiRequest<{ items: PolicyCaseRow[] }>(`/admin/feed/cases${query(params)}`, "GET"),
  assignCase: (caseId: string, assigneeId?: string) =>
    sendApiRequest<{ ok: boolean; policyCase: PolicyCaseRow }>(`/admin/feed/cases/${encodeURIComponent(caseId)}/assign`, "POST", undefined, { assigneeId }),
  resolveCase: (
    caseId: string,
    body: {
      status: "actioned" | "dismissed";
      action: string;
      reason: string;
      targetState?: ContentState;
      recommendation?: RecommendationEligibility;
      riskLevel?: RiskLevel;
    },
  ) => sendApiRequest<{ ok: boolean; policyCase: PolicyCaseRow }>(`/admin/feed/cases/${encodeURIComponent(caseId)}/resolve`, "POST", undefined, body),
  policies: (policyId?: string) =>
    sendApiRequest<{ defaults: { mixPolicy: MixPolicyConfig; scoreWeights: ScoreWeights }; items: FeedPolicyRevision[] }>(`/admin/feed/policies${query({ policyId })}`, "GET"),
  previewPolicy: (body: { policyId?: string; mixPolicy: MixPolicyConfig; scoreWeights?: Partial<ScoreWeights> }) =>
    sendApiRequest<{
      dryRun: boolean;
      conflicts: Array<{ code: string; severity: "warn" | "error"; message: string }>;
      hasBlockingConflicts: boolean;
      coverage: { catalogCount: number; beforeTopCount: number; afterTopCount: number; changedSlots: number; top20TurnoverRate: number };
      rankShifts: Array<{ key: string; title: string; beforeRank: number | null; afterRank: number; lane: string }>;
    }>("/admin/feed/policies/preview", "POST", undefined, body),
  publishPolicy: (body: {
    policyId: string;
    title: string;
    description?: string;
    mixPolicy: MixPolicyConfig;
    scoreWeights?: Partial<ScoreWeights>;
    activate?: boolean;
    reason?: string;
  }) => sendApiRequest<{ ok: boolean; revision: FeedPolicyRevision }>("/admin/feed/policies", "POST", undefined, body),
  rollbackPolicy: (policyId: string, body: { targetRevision: number; reason: string }) =>
    sendApiRequest<{ ok: boolean; revision: FeedPolicyRevision }>(`/admin/feed/policies/${encodeURIComponent(policyId)}/rollback`, "POST", undefined, body),
  experiments: () => sendApiRequest<{ items: FeedExperiment[] }>("/admin/feed/experiments", "GET"),
  createExperiment: (body: {
    name: string;
    description?: string;
    surface: "home" | "following" | "theme" | "related";
    trafficPercent: number;
    variants: Array<{ id: string; weight: number; policyVersion?: string }>;
    activate?: boolean;
  }) => sendApiRequest<{ ok: boolean; experiment: FeedExperiment }>("/admin/feed/experiments", "POST", undefined, body),
  stopExperiment: (experimentId: string, reason: string) =>
    sendApiRequest<{ ok: boolean; experiment: FeedExperiment }>(`/admin/feed/experiments/${encodeURIComponent(experimentId)}/stop`, "POST", undefined, { reason }),
  audit: (params: { targetId?: string; actorId?: string; action?: string; limit?: number } = {}) =>
    sendApiRequest<{ items: FeedAuditEntry[] }>(`/admin/feed/audit${query(params)}`, "GET"),
  weights: (params: { source: string; q: string; page: number; active: string }) =>
    sendApiRequest<{ items: WeightRow[]; more: boolean }>(`/admin/feed/weights${query(params)}`, "GET"),
  setWeight: (key: string, percent: number) =>
    sendApiRequest<{ ok: boolean }>("/admin/feed/weights", "POST", undefined, { key, percent }),
  status: () => sendApiRequest<FeedStatus>("/admin/feed/status", "GET"),
  items: (params: { source?: string; status?: string; q?: string; page?: number; after?: string; limit?: number } = {}) =>
    sendApiRequest<{ items: FeedItem[]; total?: number; page?: number; more?: boolean; nextCursor: string | null }>(`/admin/feed/items${query(params)}`, "GET"),
  item: (key: string) => sendApiRequest<FeedItem>(`/admin/feed/items/${encodeURIComponent(key)}`, "GET"),
  patchItem: (key: string, body: Partial<Pick<FeedItem, "hidden" | "canonicalGroupId" | "manualFeatures" | "manualCompatibility">>) =>
    sendApiRequest<FeedItem>(`/admin/feed/items/${encodeURIComponent(key)}`, "PATCH", undefined, body),
  enrich: (key: string) => sendApiRequest<{ queued: boolean }>(`/admin/feed/items/${encodeURIComponent(key)}/enrich`, "POST", undefined, {}),
  jobs: () => sendApiRequest<{ items: FeedJob[] }>("/admin/feed/jobs", "GET"),
  retryJob: (jobId: string) => sendApiRequest<{ queued: boolean }>("/admin/feed/jobs/retry", "POST", undefined, { jobId }),
  run: (task: "official" | "devices" | "enrichment" | "stats" | "profiles") =>
    sendApiRequest<{ queued: boolean }>("/admin/feed/run", "POST", undefined, { task }),
};
