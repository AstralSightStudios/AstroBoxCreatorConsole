import { describe, expect, test } from "bun:test";
import {
  groupInboxMessages,
  initialInboxGroup,
  inboxReadHistory,
  loadInboxUnread,
  markInboxGroupRead,
} from "../../app/logic/inbox/creator-messages";
import type { InboxNotification } from "../../app/logic/inbox/types";

function message(id: string, kind = "cc-notice", readAt: string | null = null): InboxNotification {
  return {
    id, kind, readAt, userId: "author", title: "审核通知", body: "",
    metadata: {}, senderType: "system", senderId: null, createdAt: "2027-01-01",
  };
}

const feedback = {
  ...message("feedback", "beta-feedback"),
  metadata: { action: "beta-feedback", programId: "p", threadId: "t", role: "author" },
};
const tester = { ...feedback, id: "tester", metadata: { ...feedback.metadata, role: "tester" } };

describe("信箱分组", () => {
  test("首屏 60 条全是社区消息时也能找到后续的创作者通知，跨页重复通知只显示一次", async () => {
    const calls: (string | undefined)[] = [];
    const unread = await loadInboxUnread(async ({ cursor, onlyUnread }) => {
      expect(onlyUnread).toBe(true);
      calls.push(cursor);
      if (!cursor) return {
        items: Array.from({ length: 60 }, (_, i) => message(String(i), "comment-like")),
        hasMore: true, nextCursor: "second",
      };
      if (cursor === "second") return {
        items: [message("review"), tester, message("read", "cc-notice", "today")],
        hasMore: true, nextCursor: "last",
      };
      return { items: [message("review"), feedback], hasMore: false, nextCursor: null };
    });
    expect(calls).toEqual([undefined, "second", "last"]);
    const groups = groupInboxMessages(unread);
    expect(groups.creator.map((row) => row.id)).toEqual(["review", "feedback"]);
    expect(groups.astrobox).toHaveLength(61);
    expect(groups.astrobox.at(-1)).toEqual(tester);
    expect(groups.astrobox.length + groups.creator.length).toBe(unread.length);
    expect(initialInboxGroup(groups)).toBe("creator");
  });

  test("仅有社区消息、邀请和测试者反馈时，默认打开 AstroBox", async () => {
    const unread = await loadInboxUnread(async () => ({
      items: [message("reply", "comment-reply"), message("invite", "beta-invite"), tester],
      hasMore: false, nextCursor: null,
    }));
    const groups = groupInboxMessages(unread);
    expect(groups.creator).toHaveLength(0);
    expect(groups.astrobox.map((row) => row.id)).toEqual(["reply", "invite", "tester"]);
    expect(initialInboxGroup(groups)).toBe("astrobox");
  });

  test("系统通知和未知类型不会被丢弃", () => {
    const messages = [message("s", "system"), message("custom", "future-kind")];
    expect(groupInboxMessages(messages).astrobox).toEqual(messages);
    expect(initialInboxGroup(groupInboxMessages([]))).toBe("creator");
  });

  test("游标异常或网络失败时保留错误，避免误判空信箱", async () => {
    await expect(loadInboxUnread(async () => ({
      items: [], hasMore: true, nextCursor: "repeat",
    }))).rejects.toThrow("cursor");
    await expect(loadInboxUnread(async () => { throw new Error("offline"); })).rejects.toThrow("offline");
  });

  test("已读按同一规则分组并跨页去重", () => {
    const page = {
      items: [message("a", "cc-notice", "today"), message("b", "cc-notice", "today"),
        message("c"), message("d", "comment-like", "today")],
      hasMore: false, nextCursor: null,
    };
    const groups = groupInboxMessages(inboxReadHistory([page, page], [message("a")]));
    expect(groups.creator.map((m) => m.id)).toEqual(["b"]);
    expect(groups.astrobox.map((m) => m.id)).toEqual(["d"]);
  });

  test("两组批量已读互不影响，部分失败时报告错误", async () => {
    const ids: string[] = [];
    await markInboxGroupRead(
      [message("a"), tester, feedback, message("b", "comment-like"), message("c", "cc-notice", "today")],
      "creator", async (id) => { ids.push(id); },
    );
    expect(ids).toEqual(["a", "feedback"]);
    const abIds: string[] = [];
    await markInboxGroupRead([tester, feedback, message("notice", "system")], "astrobox", async (id) => { abIds.push(id); });
    expect(abIds).toEqual(["tester", "notice"]);
    await expect(markInboxGroupRead([feedback], "creator", async () => { throw new Error("failed"); }))
      .rejects.toThrow("failed");
  });
});
