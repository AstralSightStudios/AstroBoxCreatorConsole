import { sendApiRequest } from "./request";

export type ArticleStatus = "draft" | "pending" | "approved" | "rejected";

export interface CommunityArticleItem {
    translations?: import("~/components/CommunityTranslations").Translations;
    id: string;
    source: "server";
    title: string;
    subtitle?: string;
    tag: string;
    introduction: string;
    coverUrl: string;
    coverMediaId?: string;
    accentColor?: string;
    textToBlack: boolean;
    bodyMarkdown?: string;
    author: {
        userId: string;
        displayName: string;
        avatar?: string;
    };
    resourceIds: string[];
    pluginNames: string[];
    status?: ArticleStatus;
    reviewReason?: string | null;
    recommendBlocked?: boolean;
    publishedAt: string;
    createdAt: string;
    updatedAt: string;
}

export interface CreateArticlePayload {
    translations?: import("~/components/CommunityTranslations").Translations;
    title: string;
    subtitle?: string;
    tag?: string;
    introduction: string;
    coverUrl: string;
    accentColor?: string;
    textToBlack?: boolean;
    bodyMarkdown: string;
    resourceIds?: string[];
    pluginNames?: string[];
    submitImmediately?: boolean;
}

export function listMyArticles() {
    return sendApiRequest<{ items: CommunityArticleItem[] }>(
        "/article/mine/list",
        "POST",
        undefined,
        {},
    );
}

export function createMyArticle(payload: CreateArticlePayload) {
    return sendApiRequest<{ item: CommunityArticleItem }>(
        "/article/mine/create",
        "POST",
        undefined,
        payload,
    );
}

export function updateMyArticle(id: string, payload: CreateArticlePayload) {
    return sendApiRequest<{ item: CommunityArticleItem }>("/article/mine/update", "POST", undefined, {
        ...payload, id,
    });
}

export function submitMyArticle(id: string) {
    return sendApiRequest<{ item: CommunityArticleItem }>(
        "/article/mine/submit",
        "POST",
        undefined,
        { id },
    );
}

export function deleteMyArticle(id: string) {
    return sendApiRequest<{ ok: boolean }>(
        "/article/mine/delete",
        "POST",
        undefined,
        { id },
    );
}

export function listAdminArticles(statusFilter = "pending", page = 1) {
    return sendApiRequest<{ items: CommunityArticleItem[]; more: boolean }>(
        `/admin/articles?status=${encodeURIComponent(statusFilter)}&page=${page}`,
        "GET",
    );
}

export function reviewAdminArticle(
    articleId: string,
    payload: { decision: "approved" | "rejected"; reason?: string; updatedAt: string },
) {
    return sendApiRequest<CommunityArticleItem>(
        `/admin/articles/${encodeURIComponent(articleId)}/review`,
        "POST",
        undefined,
        payload,
    );
}

export function setAdminArticleRecommendBlocked(articleId: string, blocked: boolean) {
    return sendApiRequest<CommunityArticleItem>(
        `/admin/articles/${encodeURIComponent(articleId)}/recommend-block`,
        "POST",
        undefined,
        { blocked },
    );
}
