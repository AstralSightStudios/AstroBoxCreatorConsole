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
    images?: string[];
    likes: number;
    featuredAt: string | null;
    recommendBlocked: boolean;
    recommendBlockReason: string | null;
}

export function listAdminFeaturedNotes(blocked?: "all" | "0" | "1", page = 1) {
    const query = `?page=${page}` + (blocked && blocked !== "all" ? `&blocked=${blocked}` : "");
    return sendApiRequest<{ items: AdminFeaturedNoteItem[]; more: boolean }>(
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

export function deleteAdminNote(commentId: string, reason?: string) {
    const trimmed = reason?.trim();
    return sendApiRequest<{ ok: boolean; deletedCount: number }>(
        `/admin/comments/${encodeURIComponent(commentId)}/delete`,
        "POST",
        undefined,
        trimmed ? { reason: trimmed } : {},
    );
}
