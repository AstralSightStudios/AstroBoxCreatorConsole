import { sendApiRequest } from "./request";

export type BoostTargetType = "resource" | "article";

export interface ResourceBoostItem {
    id: string;
    targetType: BoostTargetType;
    resourceId: string;
    articleId: string | null;
    resourceName: string;
    resourceIcon: string;
    weight: number;
    startsAt: string;
    endsAt: string;
    status: "active" | "ended";
    effectiveActive: boolean;
    note: string;
    createdAt: string;
}

export interface ResourceBoostListResponse {
    items: ResourceBoostItem[];
    activeCount: number;
    maxActive: number;
    eligible?: boolean;
}

export function listResourceBoosts() {
    return sendApiRequest<ResourceBoostListResponse>(
        "/feed/boost/list",
        "POST",
        undefined,
        {},
    );
}

export function createResourceBoost(payload: {
    targetType?: BoostTargetType;
    resourceId?: string;
    articleId?: string;
    durationDays?: number;
    weight?: number;
    note?: string;
}) {
    return sendApiRequest<{ item: ResourceBoostItem }>(
        "/feed/boost/create",
        "POST",
        undefined,
        payload,
    );
}

export function endResourceBoost(boostId: string) {
    return sendApiRequest<{ item: ResourceBoostItem }>(
        "/feed/boost/end",
        "POST",
        undefined,
        { boostId },
    );
}
