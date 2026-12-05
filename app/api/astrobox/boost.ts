import { sendApiRequest } from "./request";

export interface ResourceBoostItem {
    id: string;
    resourceId: string;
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
    resourceId: string;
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
