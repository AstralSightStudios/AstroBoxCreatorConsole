import { sendApiRequest } from "./request";

export interface AdminFeaturedNoteItem {
    commentId: string;
    resourceId: string;
    resourceName: string;
    resourceIcon: string;
    senderId: string;
    senderDisplayName: string;
    senderAvatar: string;
    content: string;
    likes: number;
    featuredAt: string | null;
    recommendBlocked: boolean;
    recommendBlockReason: string | null;
}

export function listAdminFeaturedNotes(blocked?: "all" | "0" | "1") {
    const query = blocked && blocked !== "all" ? `?blocked=${blocked}` : "";
    return sendApiRequest<{ items: AdminFeaturedNoteItem[] }>(
        `/admin/comments/featured${query}`,
        "GET",
    );
}

export function setAdminNoteRecommendBlocked(params: {
    commentId: string;
    blocked: boolean;
    reason?: string;
}) {
    return sendApiRequest<{ ok: boolean; blocked: boolean }>(
        "/admin/comments/recommend-block",
        "POST",
        undefined,
        params,
    );
}
