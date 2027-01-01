import { sendApiRequest } from "./request";

export const levels = {
  trial: "试用审核",
  junior: "初级审核",
  regular: "普通审核",
  leader: "Leader",
  removed: "已移除",
};
export type Level = keyof typeof levels;
export interface Reviewer {
  id: string;
  name: string;
  level: Level;
  core: boolean;
}
export interface Member extends Reviewer {
  invitation?: { level: Level; expires: string };
  invitations?: { level: Level; at: string; by: string; action: string }[];
  leaderBadge?: string;
  since?: string;
  stats: Record<string, number>;
  history?: { level: Level; at: string; by: string }[];
}
export type Decision = "approve" | "changes" | "reject";
export interface ReviewEvent {
  at: string;
  name: string;
  level: Level;
  sha: string;
  action: string;
  text: string;
  decision?: string;
  incident?: Incident;
  resource?: string;
  kind?: string;
  title?: string;
  by: string;
}
export interface AuthorIdentity {
  version: string;
  author: string;
  original: string | null;
  previous: string | null;
  submitter: string;
  linkedAccount: string | null;
  matched: boolean;
  reason: string;
  canVerify: boolean;
  canRevoke: boolean;
  verifiedBy: string | null;
  verifiedAt: string | null;
}
export interface ReviewClaim {
  by: string;
  name: string;
  sha: string;
  claimedAt: string;
  expiresAt: string;
  maxExpiresAt: string;
  mine: boolean;
}
export interface ActiveClaimInfo {
  pr: number;
  sha: string;
  title: string;
  author: string;
  claimedAt: string;
  expiresAt: string;
  maxExpiresAt: string;
  kind?: "manual" | "edit" | "sensitive" | "create";
  reused?: boolean;
}
export interface ActivePollItem {
  pr: number;
  sha: string;
  title: string;
  author: string;
  topic: string;
  startedBy: string;
  startedAt: string | null;
  votes: {
    approve: number;
    changes: number;
    reject: number;
    abstain: number;
  };
  totalVotes: number;
  myChoice: string | null;
}
export interface ActiveReview {
  pr: number;
  resource: string;
  reviewer: string;
  mine: boolean;
  author: string;
  claimedAt: string;
  expiresAt: string;
}
export interface DispatchHub {
  activeReviews?: ActiveReview[];
  canDispatch: boolean;
  claimTtlMinutes: number;
  claimMaxMinutes: number;
  activeClaim: ActiveClaimInfo | null;
  pool: {
    eligible: number;
    overdue: number;
    dueSoon: number;
    claimed: number;
    openTotal: number;
    syncedAt: string | null;
    stale: boolean;
    enabled: boolean;
  };
  polls: ActivePollItem[];
}
export interface ReviewPendingItem {
  id: string;
  action: Decision;
  state: "waiting" | "sent" | "executing";
  due: number;
  name: string;
  mine: boolean;
  reason?: string;
}
export interface PollVote {
  id: string;
  choice: string;
  name?: string;
  level?: Level;
  reason?: string;
  at?: string | null;
}
export interface ReviewCase {
  identity?: AuthorIdentity | null;
  kind: "manual" | "edit" | "sensitive" | "create";
  conflict: boolean;
  escalated: boolean;
  message?: string;
  locked: boolean;
  assigned: string;
  claim?: ReviewClaim | null;
  deferred?: { at: string; by: string; name: string } | null;
  staleWarnedAt?: string | null;
  execute: boolean;
  poll: boolean;
  mayEndPoll: boolean;
  votes: PollVote[];
  history: ReviewEvent[];
  allowed: Decision[];
  pending?: ReviewPendingItem;
  pendingList?: ReviewPendingItem[];
}
export type Invitation = { token: string; expires: string; level: Level; from: string };
export type Incident = "complaint" | "rollback" | "other";
export type IncidentInput = {
  decision: string;
  incident: Incident;
  action: "report" | "resolve" | "void";
  text: string;
};
export type Activity = {
  id: string;
  name: string;
  prs: number;
  completed: number;
  approve: number;
  reject: number;
  changes: number;
  create: number;
  edit: number;
  sensitive: number;
  votes: number;
  polls: number;
  escalations: number;
  overruled: number;
  failed: number;
  partial: number;
  cancelled: number;
  open: number;
  complaint: number;
  rollback: number;
  other: number;
  averageHours: number | null;
  timed: number;
};
export type ReportItem = {
  pr: number;
  at: string;
  by: string;
  name: string;
  action: Decision;
  decision: string;
  sha: string;
  kind?: string;
  title?: string;
  resource?: string;
  state: string;
  issues: { kind: Incident; closed: boolean }[];
};
export type Report = {
  total: number;
  rows: Activity[];
  items: ReportItem[];
  periodLabel: string;
  coreSince?: string;
  periods: { id: string; name: string; hours: number; periods: { from: number; to: number }[] }[];
};
type Configs = import("./admin").AdminResourceCommerceConfigs;
type ReviewSku = Pick<
  Configs["skus"][number],
  "deviceId" | "platform" | "externalProductId" | "externalSkuId" | "validationStatus" | "enabled" | "isPaid"
> & { hasBuyUrl: boolean };
interface ReviewCommerce {
  resourceId: string;
  skus: ReviewSku[];
  inheritedSkus: ReviewSku[];
  fileKeys: Pick<Configs["fileKeys"][number], "deviceId" | "firstOwnerId" | "encryptedFileHash">[];
  products: Pick<Configs["products"][number], "platform" | "externalProductId" | "validationStatus">[];
  externalAuthorizations: { deviceId: string; sellerUserId: string; enabled: boolean }[];
}
export interface ServerReviewCheckResponse {
  pr: number;
  sha: string;
  engineVersion: number;
  computedAt: string;
  durationMs: number;
  cached: boolean;
  trigger: "worker" | "on_demand" | "manual_refresh";
  resources: Array<{
    resourceId: string;
    result: import("~/routes/resreview/rule-checks").ResourceRuleCheckResult;
  }>;
}
export const ReviewerApi = {
  commerce: (pr: number, sha: string) =>
    sendApiRequest<ReviewCommerce>(`/reviewer/pulls/${pr}/commerce?sha=${sha}`, "GET"),
  checks: (pr: number, sha: string) =>
    sendApiRequest<ServerReviewCheckResponse>(`/reviewer/pulls/${pr}/checks?sha=${encodeURIComponent(sha)}`, "GET"),
  refreshChecks: (pr: number, sha: string) =>
    sendApiRequest<ServerReviewCheckResponse>(`/reviewer/pulls/${pr}/checks/refresh`, "POST", undefined, { sha }),
  report: (params: string) => sendApiRequest<Report>("/reviewer/report?" + params, "GET"),
  trace: (pr: number) => sendApiRequest<ReviewEvent[]>(`/reviewer/trace/${pr}`, "GET"),
  incident: (pr: number, input: IncidentInput) =>
    sendApiRequest(`/reviewer/incidents/${pr}`, "POST", undefined, input),
  respond: (token: string, accept: boolean) =>
    sendApiRequest("/reviewer/invitation", "POST", undefined, { token, accept }),
  me: () => sendApiRequest<{ actor: Reviewer | null; invitation?: Invitation | null }>("/reviewer/me", "GET"),
  overview: (prs: number[]) =>
    sendApiRequest<
      {
        pr: number;
        sha: string;
        locked: boolean;
        assigned: string;
        escalated: boolean;
        poll: boolean;
        pending: boolean;
        claim?: {
          by: string;
          name: string;
          mine: boolean;
          expiresAt: string;
        } | null;
        deferredAt?: string | null;
        staleWarnedAt?: string | null;
      }[]
    >("/reviewer/overview", "POST", undefined, { prs }),
  hub: () => sendApiRequest<DispatchHub>("/reviewer/hub", "GET"),
  claimNext: (skipPr?: number) =>
    sendApiRequest<{ task: ActiveClaimInfo | null; reason?: string }>(
      "/reviewer/dispatch/claim",
      "POST",
      undefined,
      skipPr ? { skipPr } : {},
    ),
  heartbeatClaim: (pr: number, sha: string) =>
    sendApiRequest<{
      pr: number;
      sha: string;
      claimedAt: string;
      expiresAt: string;
      maxExpiresAt: string;
    }>("/reviewer/dispatch/heartbeat", "POST", undefined, { pr, sha }),
  releaseClaim: (pr: number, skip = false) =>
    sendApiRequest<{ ok: boolean }>("/reviewer/dispatch/release", "POST", undefined, { pr, skip }),
  members: () => sendApiRequest<Member[]>("/reviewer/members", "GET"),
  set: (username: string, level: Level) =>
    sendApiRequest<{ invited?: boolean; withdrawn?: boolean }>("/reviewer/members", "POST", undefined, {
      username,
      level,
    }),
  audit: () => sendApiRequest<(ReviewEvent & { pr: number })[]>("/reviewer/audit", "GET"),
  read: (pr: number, sha: string) => sendApiRequest<ReviewCase>(`/reviewer/pulls/${pr}?sha=${sha}`, "GET"),
  act: (
    pr: number,
    sha: string,
    action: string,
    text: string,
    identityVersion?: string,
    decisionId?: string,
    reason?: string,
  ) =>
    sendApiRequest<{ ok: true; receipt?: { id: string; due: number; serverNow: number } }>(
      `/reviewer/pulls/${pr}`, "POST", undefined, { sha, action, text, identityVersion, decisionId, reason },
    ),
  withdraw: (pr: number, sha: string, id: string) =>
    sendApiRequest<{ ok: true; draft?: string }>(`/reviewer/pulls/${pr}/withdraw`, "POST", undefined, { sha, id }),
};
