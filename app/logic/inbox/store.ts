import { useQuery } from "@tanstack/react-query";
import { InboxApi } from "~/api/astrobox/inbox";
import { useAccountState } from "~/logic/account/store";
import { loadInboxUnread } from "./creator-messages";

// 角标和抽屉共用同一份账号级缓存，只有导航栏负责定时刷新。
export function useInboxUnread(mode: "poll" | "open" | "passive") {
  const account = useAccountState().astrobox;
  return useQuery({
    queryKey: ["astrobox-inbox-unread", account?.token],
    queryFn: ({ signal }) => loadInboxUnread(InboxApi.list, signal),
    enabled: Boolean(account?.token) && mode !== "passive",
    refetchInterval: mode === "poll" ? 60_000 : false,
    refetchOnWindowFocus: mode === "poll",
    retry: 1,
  });
}

export function useInboxUnreadCount() {
  return useInboxUnread("passive").data?.length ?? 0;
}
