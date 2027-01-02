import { useEffect } from "react";
import { useAccountState } from "~/logic/account/store";
import { useInboxUnread } from "./store";
import { flushCcNoticeQueue } from "./send";

export function useInboxPolling() {
  const token = useAccountState().astrobox?.token;
  const { refetch } = useInboxUnread("poll");

  useEffect(() => {
    if (!token) return;
    void flushCcNoticeQueue();
    const onFocus = () => {
      void refetch({ cancelRefetch: false });
      void flushCcNoticeQueue();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void flushCcNoticeQueue();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("focus", onFocus);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("focus", onFocus);
    };
  }, [token, refetch]);
}
