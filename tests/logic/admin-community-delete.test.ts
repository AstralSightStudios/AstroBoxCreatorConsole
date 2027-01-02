import { beforeEach, describe, expect, mock, test } from "bun:test";

type Call = { url: string; method: string; data: unknown };
const calls: Call[] = [];

const sendApiRequest = mock(async (url: string, method: string, _token?: string, data?: unknown) => {
    calls.push({ url, method, data });
    if (url.startsWith("/admin/articles/")) return { ok: true };
    if (url.startsWith("/admin/comments/")) return { ok: true, deletedCount: 2 };
    throw new Error(`unexpected ${url}`);
});

mock.module("../../app/api/astrobox/request", () => ({
    sendApiRequest,
    ApiError: class extends Error {},
}));

const { deleteAdminArticle } = await import("../../app/api/astrobox/articles");
const { deleteAdminNote } = await import("../../app/api/astrobox/community-admin");
const { AdminApi } = await import("../../app/api/astrobox/admin");

beforeEach(() => {
    calls.length = 0;
});

describe("管理员删除文章与笔记 API", () => {
    test("deleteAdminArticle 调用管理员删除文章接口并透传可选原因", async () => {
        expect(await deleteAdminArticle("art-123")).toEqual({ ok: true });
        expect(await deleteAdminArticle("art/456", "  违规引流  ")).toEqual({ ok: true });

        expect(calls).toEqual([
            { url: "/admin/articles/art-123/delete", method: "POST", data: {} },
            { url: "/admin/articles/art%2F456/delete", method: "POST", data: { reason: "违规引流" } },
        ]);
    });

    test("deleteAdminNote 与 AdminApi.comments.delete 调用管理员删除笔记/评论接口", async () => {
        expect(await deleteAdminNote("note-1")).toEqual({ ok: true, deletedCount: 2 });
        expect(await deleteAdminNote("note-2", "刷屏")).toEqual({ ok: true, deletedCount: 2 });
        expect(await AdminApi.comments.delete("comment-3", "report_moderation")).toEqual({
            ok: true,
            deletedCount: 2,
        });

        expect(calls).toEqual([
            { url: "/admin/comments/note-1/delete", method: "POST", data: {} },
            { url: "/admin/comments/note-2/delete", method: "POST", data: { reason: "刷屏" } },
            {
                url: "/admin/comments/comment-3/delete",
                method: "POST",
                data: { reason: "report_moderation" },
            },
        ]);
    });
});
