import { useCcI18n } from "~/i18n/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useInfiniteQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { CaretDownIcon, CaretUpIcon } from "@phosphor-icons/react";
import { ScrollArea, SegmentedControl, Skeleton } from "@radix-ui/themes";
import { toast } from "sonner";
import { InboxApi } from "~/api/astrobox/inbox";
import {
  isBetaFeedbackMetadata,
  isCcNoticeMetadata,
  type InboxNotification,
} from "~/logic/inbox/types";
import { useInboxUnread } from "~/logic/inbox/store";
import {
  groupInboxMessages,
  inboxReadHistory,
  initialInboxGroup,
  type InboxGroup,
  INBOX_PAGE_SIZE,
  markInboxGroupRead,
} from "~/logic/inbox/creator-messages";
import { useAccountState } from "~/logic/account/store";
import FloatingDrawer from "~/components/drawer/FloatingDrawer";
import InboxMessageCard from "./InboxMessageCard";
import InboxReadStack from "./InboxReadStack";
import PanelButton from "./PanelButton";
import { iconButtonClass } from "./styles";
import type { PendingAction } from "./types";

interface InboxDrawerProps {
  open: boolean;
  onClose: () => void;
  /**
   * 打开时复用一条已存在（由导航抽屉写入）的临时历史记录。
   * `true` 时用 `replaceState` 接管该记录，避免返回时要按两次。
   */
  replaceHistoryEntry?: boolean;
}

const EMPTY_MESSAGES: InboxNotification[] = [];
const INBOX_QUERY_KEY = "astrobox-inbox";
/** 打开抽屉时写入的临时历史记录标记，用于接管 Android 返回键/返回手势。 */
const INBOX_HISTORY_STATE = "__inboxDrawerOpen";

function errorText(err: unknown) {
  return err instanceof Error ? err.message : String(err);
}

export default function InboxDrawer({
  open,
  onClose,
  replaceHistoryEntry = false,
}: InboxDrawerProps) {
  const { t } = useCcI18n();
  const { markRead, remove } = InboxApi;
  const navigate = useNavigate();
  const token = useAccountState().astrobox?.token;
  const {
    data: unreadData,
    error: unreadError,
    isFetching: fetchingUnread,
    refetch: refreshUnread,
  } = useInboxUnread(open ? "open" : "passive");
  const {
    data: history,
    error: historyError,
    isFetching: fetchingHistory,
    refetch,
    hasNextPage,
    fetchNextPage,
  } = useInfiniteQuery({
    queryKey: [INBOX_QUERY_KEY, token],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => InboxApi.list({ limit: INBOX_PAGE_SIZE, cursor: pageParam }),
    getNextPageParam: (page, _pages, _param, params) =>
      page.hasMore && page.nextCursor && !params.includes(page.nextCursor)
        ? page.nextCursor
        : undefined,
    enabled: open && Boolean(token),
    refetchOnWindowFocus: false,
    retry: 1,
  });
  const allUnread = unreadData ?? EMPTY_MESSAGES;
  const unreadGroups = useMemo(() => groupInboxMessages(allUnread), [allUnread]);
  const readGroups = useMemo(
    () => groupInboxMessages(inboxReadHistory(history?.pages ?? [], allUnread)),
    [history, allUnread],
  );
  const [selectedGroup, setSelectedGroup] = useState<InboxGroup | null>(null);
  const group = selectedGroup ?? initialInboxGroup(unreadGroups);
  const unreadMessages = unreadGroups[group];
  const readMessages = readGroups[group];
  const count = unreadMessages.length;

  // 每次打开时优先显示有未读的组，读完当前组后保留当前位置。
  useEffect(() => {
    if (!open) setSelectedGroup(null);
    else if (unreadData && !fetchingUnread && !selectedGroup) setSelectedGroup(group);
  }, [open, unreadData, fetchingUnread, selectedGroup, group]);

  const items = useMemo(() => [...unreadMessages, ...readMessages], [unreadMessages, readMessages]);
  const isLoading = fetchingUnread || fetchingHistory;
  const inboxError = unreadError ?? historyError;
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [readStackExpanded, setReadStackExpanded] = useState(false);
  const [bulkPending, setBulkPending] = useState(false);
  const pendingActionsRef = useRef<Map<string, PendingAction>>(new Map());
  const [pendingActions, setPendingActions] = useState<
    Map<string, PendingAction>
  >(new Map());
  // 抽屉当前是否持有一条临时历史记录（打开时写入，关闭时消费）。
  const historyEntryActiveRef = useRef(false);

  // Android 系统返回手势/返回键：打开抽屉时压入一条临时历史记录，返回时
  // 消费它并关闭抽屉，而不是让 WebView 退到上一层页面。窄屏下信箱由导航
  // 抽屉内的入口打开，此时 openInbox 已把导航的临时记录交接过来，用
  // replaceState 复用，保证一次返回只关闭信箱。
  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    if (historyEntryActiveRef.current) return;

    const currentState =
      (window.history.state as Record<string, unknown> | null) ?? {};
    const nextState = { ...currentState, [INBOX_HISTORY_STATE]: true };
    if (replaceHistoryEntry) {
      window.history.replaceState(nextState, "");
    } else {
      window.history.pushState(nextState, "");
    }
    historyEntryActiveRef.current = true;

    return () => {
      if (!historyEntryActiveRef.current) return;
      historyEntryActiveRef.current = false;
      // 只有当前历史项仍是本抽屉写入的那条时才回退。若抽屉打开期间发生了
      // 路由导航（导航会替换掉这条临时记录），就不能再 back，否则会把刚
      // 打开的目标页面退掉。
      const state = window.history.state as Record<string, unknown> | null;
      if (state?.[INBOX_HISTORY_STATE]) {
        window.history.back();
      }
    };
  }, [open, replaceHistoryEntry]);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const handlePopState = () => {
      if (!historyEntryActiveRef.current) return;
      // 系统返回已经消费了临时记录，这里只负责关闭抽屉；不要再触发 back。
      historyEntryActiveRef.current = false;
      onClose();
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [onClose]);

  const canCollapseReadMessages = readMessages.length > 1;

  useEffect(() => {
    if (readMessages.length <= 1) {
      setReadStackExpanded(false);
    }
  }, [readMessages.length]);

  useEffect(() => {
    if (readStackExpanded || !canCollapseReadMessages || !expandedId) return;
    if (!readMessages.some((message) => message.id === expandedId)) return;
    setExpandedId(null);
  }, [canCollapseReadMessages, expandedId, readMessages, readStackExpanded]);

  const handleMarkRead = useCallback(
    async (message: InboxNotification) => {
      if (message.readAt || pendingActionsRef.current.has(message.id)) return;
      pendingActionsRef.current.set(message.id, "read");
      setPendingActions(new Map(pendingActionsRef.current));
      try {
        await markRead(message.id);
        await Promise.all([refetch(), refreshUnread()]);
      } catch (err) {
        toast.error(errorText(err));
      } finally {
        pendingActionsRef.current.delete(message.id);
        setPendingActions(new Map(pendingActionsRef.current));
      }
    },
    [markRead, refetch, refreshUnread],
  );

  // 关闭抽屉时，若仍有展开中的未读消息，先补记已读。
  useEffect(() => {
    if (!open) {
      const expanded = expandedId
        ? items.find((message) => message.id === expandedId)
        : null;
      if (expanded && !expanded.readAt) {
        void handleMarkRead(expanded);
      }
      setExpandedId(null);
      setReadStackExpanded(false);
      pendingActionsRef.current.clear();
      setPendingActions(new Map());
    }
  }, [expandedId, handleMarkRead, items, open]);

  const handleMarkAllRead = useCallback(async () => {
    if (bulkPending || pendingActionsRef.current.size || !count) return;
    setBulkPending(true);
    try {
      await markInboxGroupRead(allUnread, group, markRead);
      toast.success(t("本组已全部标记为已读"));
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      await Promise.all([refetch(), refreshUnread()]);
      setBulkPending(false);
    }
  }, [bulkPending, count, markRead, allUnread, group, refetch, refreshUnread, t]);

  const handleDeleteMessage = useCallback(
    async (id: string) => {
      if (pendingActionsRef.current.has(id)) return;
      pendingActionsRef.current.set(id, "delete");
      setPendingActions(new Map(pendingActionsRef.current));
      try {
        await remove(id);
        await Promise.all([refetch(), refreshUnread()]);
      } catch (err) {
        toast.error(errorText(err));
      } finally {
        pendingActionsRef.current.delete(id);
        setPendingActions(new Map(pendingActionsRef.current));
      }
    },
    [refetch, refreshUnread, remove],
  );

  const handleToggleMessage = useCallback(
    (id: string) => {
      if (expandedId === id) {
        const target = items.find((message) => message.id === id);
        if (target && !target.readAt) {
          void handleMarkRead(target);
        }
        setExpandedId(null);
        return;
      }
      const prev = expandedId
        ? items.find((message) => message.id === expandedId)
        : null;
      if (prev && !prev.readAt) {
        void handleMarkRead(prev);
      }
      setExpandedId(id);
    },
    [expandedId, handleMarkRead, items],
  );

  const handleOpenResource = useCallback(
    (message: InboxNotification) => {
      if (isBetaFeedbackMetadata(message.metadata)) {
        const { programId, threadId } = message.metadata;
        const replaceHistory = historyEntryActiveRef.current;
        if (replaceHistory) {
          historyEntryActiveRef.current = false;
        }
        onClose();
        navigate(
          `/beta/detail?id=${encodeURIComponent(programId)}&tab=feedback&thread=${encodeURIComponent(threadId)}`,
          replaceHistory ? { replace: true } : undefined,
        );
        return;
      }
      const meta = isCcNoticeMetadata(message.metadata)
        ? message.metadata
        : null;
      if (!meta) return;
      const approved = meta.subtype === "review-approved";
      // 抽屉打开时当前历史项是临时记录，用 replace 让目标路由直接接管它；
      // 同时释放引用，避免关闭抽屉的清理逻辑再 back 一次。
      const replaceHistory = historyEntryActiveRef.current;
      if (replaceHistory) {
        historyEntryActiveRef.current = false;
      }
      onClose();
      navigate(
        approved ? "/manage" : "/publish",
        replaceHistory ? { replace: true } : undefined,
      );
    },
    [navigate, onClose],
  );

  const panelContent = (
    <>
      <header className="flex items-start justify-between gap-3 px-5.5 pt-5.5">
        <div className="min-w-0 flex-1">
          <h1 className="text-[17px] font-[700] leading-none text-[color:var(--text-color)]">
            {t("信箱")}</h1>
          <p className="mt-1 text-[12px] opacity-50">{allUnread.length} {t("条未读")}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <PanelButton
            onClick={() => void handleMarkAllRead()}
            disabled={count === 0 || pendingActions.size > 0}
            loading={bulkPending}
          >
            {t("本组全部已读")}</PanelButton>
        </div>
      </header>
      <div className="px-3.5">
        <SegmentedControl.Root
          className="w-full"
          size="2"
          radius="large"
          value={group}
          disabled={bulkPending}
          onValueChange={(value) => {
            if (value !== "creator" && value !== "astrobox") return;
            setExpandedId(null);
            setReadStackExpanded(false);
            setSelectedGroup(value);
          }}
        >
          {(["creator", "astrobox"] as const).map((key) => (
            <SegmentedControl.Item key={key} value={key}>
              <span className="inline-flex items-center gap-1.5">
                {key === "creator" ? t("创作者控制台") : "AstroBox"}
                <span className="text-xs tabular-nums opacity-75">
                  {unreadGroups[key].length}
                  <span className="sr-only">{t("条未读")}</span>
                </span>
              </span>
            </SegmentedControl.Item>
          ))}
        </SegmentedControl.Root>
      </div>

      {/* scrollbars="vertical"：不挂载 Radix 的横向滚动条，viewport 的
          overflow-x 会恒为 hidden，即使内容意外超宽也不会出现 x 轴滑动。
          宽度锁定靠 app.css 的 .inbox-scroll-area 规则（见那里的说明）。 */}
      <ScrollArea
        key={group}
        scrollbars="vertical"
        data-vaul-no-drag
        className="inbox-scroll-area min-h-0 flex-1 overscroll-y-contain touch-pan-y"
      >
        <div inert={bulkPending} className="flex w-full min-w-0 flex-col gap-2 px-3.5 pb-3.5">
          {isLoading && items.length === 0 ? (
            <div
              className="flex flex-col gap-2"
              role="status"
              aria-live="polite"
              aria-busy="true"
            >
              <span className="sr-only">{t("加载中")}</span>
              {Array.from({ length: 3 }).map((_, index) => (
                <div
                  key={`inbox-message-skeleton-${index}`}
                  className="flex items-start gap-3 rounded-[14px] squircle bg-[var(--nav-btn-bg)] p-3"
                  aria-hidden="true"
                >
                  <Skeleton className="size-[22px] shrink-0 rounded-full" />
                  <div className="flex min-w-0 flex-1 flex-col gap-2">
                    <Skeleton className="h-4 w-2/3" />
                    <Skeleton className="h-3 w-full" />
                    <Skeleton className="h-3 w-1/3" />
                  </div>
                </div>
              ))}
            </div>
          ) : items.length === 0 && !inboxError && !hasNextPage ? (
            <div className="py-16 text-center text-sm opacity-45">
              {t("暂无通知")}</div>
          ) : (
            <>
              {unreadMessages.map((message) => (
                <InboxMessageCard
                  key={message.id}
                  message={message}
                  expanded={expandedId === message.id}
                  pendingAction={pendingActions.get(message.id)}
                  onMarkRead={(m) => void handleMarkRead(m)}
                  onDeleteMessage={(id) => void handleDeleteMessage(id)}
                  onToggleMessage={handleToggleMessage}
                  onOpenResource={handleOpenResource}
                />
              ))}

              {readMessages.length > 0 && (
                <div className="flex flex-col gap-2 pt-1">
                  <div className="flex items-center justify-between px-2 pt-2.5">
                    <div className="min-w-0 flex-1">
                      <h2 className="text-[17px] font-[700] leading-none text-[color:var(--text-color)]">
                        {t("已读通知")}</h2>
                      <p className="mt-1 text-[12px] opacity-50">
                        {readMessages.length} {t("条通知")}</p>
                    </div>
                    {canCollapseReadMessages ? (
                      <motion.button
                        whileTap={{ scale: 0.94 }}
                        type="button"
                        aria-label={
                          readStackExpanded
                            ? t("收起已读通知")
                            : t("展开已读通知")
                        }
                        className={iconButtonClass}
                        onClick={() => setReadStackExpanded((prev) => !prev)}
                      >
                        {readStackExpanded ? (
                          <CaretUpIcon size={18} weight="bold" />
                        ) : (
                          <CaretDownIcon size={18} weight="bold" />
                        )}
                      </motion.button>
                    ) : null}
                  </div>

                  <div className="relative">
                    <InboxReadStack
                      messages={readMessages}
                      expanded={readStackExpanded || !canCollapseReadMessages}
                      expandedId={expandedId}
                      pendingActions={pendingActions}
                      onMarkRead={(m) => void handleMarkRead(m)}
                      onDeleteMessage={(id) => void handleDeleteMessage(id)}
                      onToggleMessage={handleToggleMessage}
                      onOpenResource={handleOpenResource}
                    />
                    {canCollapseReadMessages && !readStackExpanded ? (
                      <button
                        type="button"
                        className="tauri-no-drag absolute inset-0 z-20 rounded-[14px]"
                        aria-label={t("展开 {1} 条已读通知", [readMessages.length])}
                        onClick={() => setReadStackExpanded(true)}
                      />
                    ) : null}
                  </div>
                </div>
              )}
            </>
          )}
          {inboxError ? (
            <PanelButton
              fullWidth
              loading={isLoading}
              onClick={() => void Promise.all([refetch(), refreshUnread()])}
            >
              {t("加载失败，点击重试")}
            </PanelButton>
          ) : hasNextPage ? (
            <PanelButton
              fullWidth
              loading={fetchingHistory}
              onClick={() => void fetchNextPage()}
            >
              {t("加载更多")}
            </PanelButton>
          ) : null}
        </div>
      </ScrollArea>
    </>
  );

  return (
    <FloatingDrawer
      open={open}
      onClose={onClose}
      title={t("信箱")}
      description={t("查看创作者和 AstroBox 通知")}
      handleLabel={t("收起信箱")}
      sideOnDesktop
      historyDismiss={false}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-2.5 pb-[max(0.875rem,var(--ui-safe-area-bottom))]">
        {panelContent}
      </div>
    </FloatingDrawer>
  );
}
