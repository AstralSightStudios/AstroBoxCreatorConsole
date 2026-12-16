import { sendApiRequest } from "./request";

export type EventBadgeType =
    | "major_update"
    | "promotion"
    | "challenge"
    | "premiere"
    | "live_event"
    | "announcement";

export type EventPriority = "high" | "low";
export type EventStatus = "draft" | "pending" | "approved" | "rejected" | "ended";

export interface CreatorEventItem {
    translations?: import("~/components/CommunityTranslations").Translations;
    id: string;
    authorId: string;
    authorName: string;
    authorAvatar: string;
    organizationId?: string | null;
    badgeType: EventBadgeType;
    tag?: string;
    badgeLabel: string;
    title: string;
    subtitle: string;
    coverUrl: string;
    accentColor: string | null;
    textToBlack: boolean;
    bodyMarkdown?: string;
    resourceIds: string[];
    pluginNames: string[];
    priority: EventPriority;
    status: EventStatus;
    reviewReason: string | null;
    startsAt: string;
    endsAt: string;
    createdAt: string;
    updatedAt: string;
}

export interface CreateEventPayload {
    translations?: import("~/components/CommunityTranslations").Translations;
    organizationId?: string | null;
    badgeType?: EventBadgeType;
    tag?: string;
    badgeLabel: string;
    title: string;
    subtitle?: string;
    coverUrl: string;
    accentColor?: string | null;
    textToBlack?: boolean;
    bodyMarkdown?: string;
    resourceIds: string[];
    pluginNames?: string[];
    priority: EventPriority;
    startsAt: string;
    endsAt: string;
    submit?: boolean;
}

export function listCreatorEvents() {
    return sendApiRequest<{ items: CreatorEventItem[] }>(
        "/event/creator/list",
        "POST",
        undefined,
        {},
    );
}

export function createCreatorEvent(payload: CreateEventPayload) {
    return sendApiRequest<CreatorEventItem>(
        "/event/creator/create",
        "POST",
        undefined,
        payload,
    );
}

export function submitCreatorEvent(eventId: string) {
    return sendApiRequest<{ ok: boolean; status: EventStatus }>(
        "/event/creator/submit",
        "POST",
        undefined,
        { eventId },
    );
}

export function endCreatorEvent(eventId: string) {
    return sendApiRequest<{ ok: boolean; status: EventStatus }>(
        "/event/creator/end",
        "POST",
        undefined,
        { eventId },
    );
}

export function deleteCreatorEvent(eventId: string) {
    return sendApiRequest<{ ok: boolean }>(
        "/event/creator/delete",
        "POST",
        undefined,
        { eventId },
    );
}

export function updateCreatorEvent(eventId: string, payload: CreateEventPayload) {
    return sendApiRequest<CreatorEventItem>("/event/creator/update", "POST", undefined, { ...payload, eventId });
}

export function listAdminEvents(statusFilter = "pending", page = 1) {
    return sendApiRequest<{ items: CreatorEventItem[]; more: boolean }>(
        `/admin/events?status=${encodeURIComponent(statusFilter)}&page=${page}`,
        "GET",
    );
}

export function reviewAdminEvent(
    eventId: string,
    payload: { decision: "approved" | "rejected"; reason?: string; updatedAt: string },
) {
    return sendApiRequest<CreatorEventItem>(
        `/admin/events/${encodeURIComponent(eventId)}/review`,
        "POST",
        undefined,
        payload,
    );
}
