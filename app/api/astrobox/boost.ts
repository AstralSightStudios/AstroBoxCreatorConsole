import { sendApiRequest } from "./request";

export interface ResourceBoostItem {
    id: string;
    targetType?: "resource" | "plugin" | "article" | "event";
    resourceId: string;
    articleId?: string | null;
    eventId?: string | null;
    resourceName: string;
    resourceIcon: string;
    weight: number;
    startsAt: string;
    endsAt: string;
    status: "pending_review" | "active" | "rejected" | "ended";
    effectiveActive: boolean;
    paused?: boolean;
    note: string;
    reviewReason?: string | null;
    reviewedAt?: string | null;
    createdAt: string;
    durationDays?: number;
    creditUnits?: number;
    cancelledAt?: string | null;
    cancelDeadlineAt?: string;
    reuseAt?: string;
    cancelUnavailableReason?: "inactive" | "expired" | "membership" | "limit" | null;
    canCancel?: boolean;
}

interface BoostAllowance {
    used: number;
    limit: number;
    remaining: number;
}

export interface ResourceBoostListResponse {
    items: ResourceBoostItem[];
    activeCount: number;
    maxActive: number;
    eligible: boolean;
    quota?: {
        tier: "CreatorPlus" | "CreatorPro" | null;
        windowDays: number;
        starts: BoostAllowance;
        credits: BoostAllowance;
        cancellations: BoostAllowance & { resetsAt: string };
        nextReleaseAt: string | null;
        durationOptions: readonly { days: number; cancelWithinDays: number }[];
    };
    blockedTargets?: Record<string, string>;
}

export function listResourceBoosts() {
    return sendApiRequest<ResourceBoostListResponse>("/feed/boost/list", "POST", undefined, {});
}

export function listBoostTargetOptions(targetType: "resource" | "plugin" | "article" | "event", query: string) {
    return sendApiRequest<{ items: { id: string; title: string }[] }>(
        "/feed/boost/options", "POST", undefined, { targetType, query },
    );
}

type BoostTarget = { targetType?: "resource" | "plugin"; resourceId: string } | { targetType: "article"; articleId: string } | { targetType: "event"; eventId: string };

export function createResourceBoost(payload: BoostTarget & {
    durationDays?: number;
    weight?: number;
    note?: string;
}) {
    return sendApiRequest<{ item: ResourceBoostItem }>("/feed/boost/create", "POST", undefined, payload);
}

export function endResourceBoost(boostId: string) {
    return sendApiRequest<{ item: ResourceBoostItem }>("/feed/boost/end", "POST", undefined, { boostId });
}
