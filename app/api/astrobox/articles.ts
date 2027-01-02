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
    aiReviewStatus?: "passed" | "rejected" | "manual" | "skipped" | null;
    aiReviewReason?: string | null;
    recommendBlocked?: boolean;
    isAnnouncement?: boolean;
    featured?: boolean;
    featuredAt?: string | null;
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

export function listAdminArticles(
    statusFilter = "pending",
    page = 1,
    featuredFilter: "all" | "true" | "false" = "all",
) {
    const params = new URLSearchParams({
        status: statusFilter,
        page: String(page),
    });
    if (featuredFilter === "true" || featuredFilter === "false") {
        params.set("featured", featuredFilter);
    }
    return sendApiRequest<{ items: CommunityArticleItem[]; more: boolean }>(
        `/admin/articles?${params.toString()}`,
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

export function setAdminArticleFeatured(articleId: string, featured: boolean) {
    return sendApiRequest<CommunityArticleItem>(
        `/admin/articles/${encodeURIComponent(articleId)}/featured`,
        "POST",
        undefined,
        { featured },
    );
}

export function deleteAdminArticle(articleId: string, reason?: string) {
    const trimmed = reason?.trim();
    return sendApiRequest<{ ok: boolean }>(
        `/admin/articles/${encodeURIComponent(articleId)}/delete`,
        "POST",
        undefined,
        trimmed ? { reason: trimmed } : {},
    );
}

export interface AdminArticleBoostItem {
    id: string;
    targetType: "article";
    authorId: string;
    authorName: string;
    authorAvatar?: string;
    articleId: string | null;
    weight: number;
    durationDays: number;
    creditUnits: number;
    startsAt: string;
    endsAt: string;
    status: "pending_review" | "active" | "rejected" | "ended";
    effectiveActive: boolean;
    note: string;
    reviewReason?: string | null;
    reviewedBy?: string | null;
    reviewedAt?: string | null;
    createdAt: string;
    updatedAt: string;
    article: {
        id: string;
        title: string;
        subtitle?: string;
        tag: string;
        introduction: string;
        coverUrl: string;
        status: ArticleStatus;
        recommendBlocked?: boolean;
        resourceIds: string[];
        pluginNames: string[];
        bodyMarkdown: string;
    } | null;
}

export function listAdminArticleBoosts(statusFilter = "pending_review", page = 1) {
    return sendApiRequest<{ items: AdminArticleBoostItem[]; more: boolean }>(
        `/admin/articles/boosts?status=${encodeURIComponent(statusFilter)}&page=${page}`,
        "GET",
    );
}

export function reviewAdminArticleBoost(
    authorId: string,
    boostId: string,
    payload: { decision: "approved" | "rejected"; reason?: string },
) {
    return sendApiRequest<{
        id: string;
        status: string;
        startsAt: string;
        endsAt: string;
        reviewReason: string | null;
        reviewedAt: string | null;
    }>(
        `/admin/articles/boosts/${encodeURIComponent(authorId)}/${encodeURIComponent(boostId)}/review`,
        "POST",
        undefined,
        payload,
    );
}
