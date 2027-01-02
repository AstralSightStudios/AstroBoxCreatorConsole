import { isCreatorInboxMessage, type InboxListResponse, type InboxNotification } from "./types";

export const INBOX_PAGE_SIZE = 60;

type ListUnread = (params: {
  onlyUnread: true;
  limit: number;
  cursor?: string;
}) => Promise<InboxListResponse>;

export type InboxGroup = "creator" | "astrobox";

export function groupInboxMessages(messages: InboxNotification[]) {
  const groups: Record<InboxGroup, InboxNotification[]> = { creator: [], astrobox: [] };
  for (const message of messages) {
    groups[isCreatorInboxMessage(message) ? "creator" : "astrobox"].push(message);
  }
  return groups;
}

export function initialInboxGroup(unread: Record<InboxGroup, InboxNotification[]>): InboxGroup {
  return unread.creator.length === 0 && unread.astrobox.length > 0 ? "astrobox" : "creator";
}

// 跨页去重后再分组，保证两组未读数之和与入口角标一致。
export async function loadInboxUnread(list: ListUnread, signal?: AbortSignal) {
  const messages = new Map<string, InboxNotification>();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    signal?.throwIfAborted();
    const page = await list({ onlyUnread: true, limit: INBOX_PAGE_SIZE, cursor });
    for (const item of page.items) {
      if (!item.readAt && !messages.has(item.id)) {
        messages.set(item.id, item);
      }
    }
    if (!page.hasMore) break;
    if (!page.nextCursor || cursors.has(page.nextCursor)) {
      throw new Error("Invalid inbox cursor");
    }
    cursor = page.nextCursor;
    cursors.add(cursor);
  } while (cursor);
  return Array.from(messages.values());
}

export function inboxReadHistory(pages: InboxListResponse[], unread: InboxNotification[]) {
  const seen = new Set(unread.map((message) => message.id));
  return pages.flatMap((page) => page.items.filter((message) => {
    if (!message.readAt || seen.has(message.id)) return false;
    seen.add(message.id);
    return true;
  }));
}

// 全局 read-all 会跨组清除未读，只对选中组的未读消息逐条提交。
export async function markInboxGroupRead(
  messages: InboxNotification[],
  group: InboxGroup,
  markRead: (id: string) => Promise<unknown>,
) {
  const ids = groupInboxMessages(messages)[group].filter((item) => !item.readAt).map((item) => item.id);
  const batchSize = 4;
  for (let i = 0; i < ids.length; i += batchSize) {
    const results = await Promise.allSettled(ids.slice(i, i + batchSize).map((id) => markRead(id)));
    const failure = results.find((result) => result.status === "rejected");
    if (failure) throw failure.reason;
  }
}
