import { useCcI18n } from "~/i18n/core";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Avatar, Badge, Button, Spinner } from "@radix-ui/themes";
import { CaretDownIcon, PushPinSimpleIcon } from "@phosphor-icons/react";
import type { PartialOptions } from "overlayscrollbars";
import { OverlayScrollbarsComponent } from "overlayscrollbars-react";
import { useNavigate, useSearchParams } from "react-router";
import {
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  AFDIAN_DIALOGS_QUERY_KEY,
  getAfdianDialogs,
  type AfdianDialog,
} from "~/api/afdian-messages";
import { ContextMenu } from "~/components/ScaleAwareThemes";
import {
  AFDIAN_SESSION_QUERY_KEY,
  getAfdianErrorMessage,
  getAfdianSessionStatus,
  isAfdianNativeAvailable,
} from "~/api/afdian-account";
import { useAfdianSessionDropPrompt } from "~/logic/afdian/login-prompt";

const DIALOG_LIST_SCROLLBAR_OPTIONS: PartialOptions = {
  overflow: { x: "hidden", y: "scroll" },
  scrollbars: {
    theme: "os-theme-light",
    autoHide: "scroll",
    autoHideDelay: 700,
  },
};
const PINNED_DIALOGS_STORAGE_KEY = "afdian-messages-pinned-dialogs";
const DEFAULT_PINNED_DIALOG_ID = "27f7cea2370d11e8ae8852540025c377";

function readPinnedDialogIds() {
  if (typeof window === "undefined") return [DEFAULT_PINNED_DIALOG_ID];

  try {
    const stored = window.localStorage.getItem(PINNED_DIALOGS_STORAGE_KEY);
    if (!stored) return [DEFAULT_PINNED_DIALOG_ID];

    const parsed: unknown = JSON.parse(stored);
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === "string")
      : [DEFAULT_PINNED_DIALOG_ID];
  } catch {
    return [DEFAULT_PINNED_DIALOG_ID];
  }
}

export function AfdianDialogList({
  items,
  selectedUserId,
  onSelect,
  compact,
  footer,
  onScroll,
  underHeader = false,
}: {
  items: AfdianDialog[];
  selectedUserId: string;
  onSelect: (userId: string) => void;
  compact: boolean;
  footer?: ReactNode;
  onScroll?: (element: HTMLElement) => void;
  underHeader?: boolean;
}) {
  const { t } = useCcI18n();
  const [pinnedUserIds, setPinnedUserIds] = useState(readPinnedDialogIds);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        PINNED_DIALOGS_STORAGE_KEY,
        JSON.stringify(pinnedUserIds),
      );
    } catch {
      // 本地存储不可用时保留当前会话内的置顶状态
    }
  }, [pinnedUserIds]);

  const { pinnedItems, regularItems } = useMemo(() => {
    const itemsByUserId = new Map(
      items.map((item) => [item.user.userId, item]),
    );

    return {
      pinnedItems: pinnedUserIds.flatMap((userId) => {
        const item = itemsByUserId.get(userId);
        return item ? [item] : [];
      }),
      regularItems: items.filter(
        (item) => !pinnedUserIds.includes(item.user.userId),
      ),
    };
  }, [items, pinnedUserIds]);

  const togglePinned = (userId: string) => {
    setPinnedUserIds((current) =>
      current.includes(userId)
        ? current.filter((value) => value !== userId)
        : [userId, ...current],
    );
  };

  return (
    <OverlayScrollbarsComponent
      defer
      className={`min-h-0 flex-1 ${underHeader ? "afdian-dialog-list-under-header" : ""}`}
      options={DIALOG_LIST_SCROLLBAR_OPTIONS}
      events={
        onScroll
          ? {
              scroll: (instance) => {
                onScroll(instance.elements().scrollOffsetElement);
              },
            }
          : undefined
      }
    >
      <div
        className={`flex min-h-full flex-col ${
          compact ? "items-center gap-2 px-1" : "gap-1"
        } ${underHeader ? "pt-[var(--afdian-dialog-list-top-inset)]" : ""}`}
      >
        {pinnedItems.length > 0 && (
          <div
            className={`mx-auto grid ${
              compact
                ? "w-full max-w-16 grid-cols-1 gap-2 pb-2"
                : pinnedItems.length === 1
                  ? "w-1/3 grid-cols-1 gap-2 pb-2"
                  : pinnedItems.length === 2
                    ? "w-2/3 grid-cols-2 gap-2 pb-2"
                    : "w-full grid-cols-3 gap-2 pb-2"
            }`}
          >
            {pinnedItems.map((item) => {
              const selected = item.user.userId === selectedUserId;
              return (
                <div
                  key={item.user.userId}
                  className="min-w-0"
                >
                  <ContextMenu.Root>
                    <ContextMenu.Trigger className="contents">
                      <button
                        type="button"
                        className={`flex w-full min-w-0 flex-col items-center gap-1.5 rounded-xl py-2 text-center transition-colors ${
                          selected
                            ? "bg-white/10 text-white"
                            : "text-white/55 hover:bg-white/[0.05]"
                        }`}
                        onClick={() => onSelect(item.user.userId)}
                      >
                        <span className="relative">
                          <Avatar
                            size={compact ? "4" : "3"}
                            radius="full"
                            src={item.user.avatar ?? undefined}
                            fallback={item.user.name.slice(0, 1) || t("爱")}
                          />
                          {item.unreadCount > 0 && (
                            <Badge
                              color="red"
                              variant="solid"
                              className="absolute -right-2 -top-2 min-w-4 justify-center px-1 text-[10px]"
                            >
                              {item.unreadCount > 99 ? "99+" : item.unreadCount}
                            </Badge>
                          )}
                        </span>
                        <span className="w-full truncate px-1 text-xs">
                          {item.user.name}
                        </span>
                      </button>
                    </ContextMenu.Trigger>
                    <ContextMenu.Content size="1">
                      <ContextMenu.Item
                        onSelect={() => togglePinned(item.user.userId)}
                      >
                        <PushPinSimpleIcon size={16} />
                        {t("取消置顶")}</ContextMenu.Item>
                    </ContextMenu.Content>
                  </ContextMenu.Root>
                </div>
              );
            })}
          </div>
        )}
        {compact && pinnedItems.length > 0 && regularItems.length > 0 && (
          <div
            aria-hidden="true"
            className="mb-2 h-px w-16 shrink-0 bg-white/10"
          />
        )}
        {regularItems.map((item) => {
          const selected = item.user.userId === selectedUserId;
          return (
            <ContextMenu.Root key={item.user.userId}>
              <ContextMenu.Trigger className="contents">
                <button
                  type="button"
                  className={
                    compact
                      ? `flex w-16 shrink-0 flex-col items-center gap-2 rounded-xl px-1.5 py-3 text-center transition-colors ${
                          selected
                            ? "bg-white/10 text-white"
                            : "text-white/55 hover:bg-white/[0.05]"
                        }`
                      : `flex shrink-0 items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                          selected ? "bg-white/10" : "hover:bg-white/[0.05]"
                        }`
                  }
                  onClick={() => onSelect(item.user.userId)}
                >
                  <span className="relative">
                    <Avatar
                      size={compact ? "4" : "3"}
                      radius="full"
                      src={item.user.avatar ?? undefined}
                      fallback={item.user.name.slice(0, 1) || t("爱")}
                    />
                    {item.unreadCount > 0 && (
                      <Badge
                        color="red"
                        variant="solid"
                        className={`absolute justify-center px-1 text-[10px] ${
                          compact ? "-right-2 -top-2 min-w-4" : "-right-2 -top-2"
                        }`}
                      >
                        {item.unreadCount > 99 ? "99+" : item.unreadCount}
                      </Badge>
                    )}
                  </span>
                  {compact ? (
                    <span className="w-full truncate text-xs">
                      {item.user.name}
                    </span>
                  ) : (
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-sm text-white/85">
                          {item.user.name}
                        </span>
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-white/40">
                        {item.preview || t("暂无消息摘要")}
                      </span>
                    </span>
                  )}
                </button>
              </ContextMenu.Trigger>
              <ContextMenu.Content size="1">
                <ContextMenu.Item onSelect={() => togglePinned(item.user.userId)}>
                  <PushPinSimpleIcon size={16} />
                  {t("置顶")}</ContextMenu.Item>
              </ContextMenu.Content>
            </ContextMenu.Root>
          );
        })}
        {items.length === 0 && (
          <p className="px-3 py-8 text-center text-sm text-white/45">
            {t("暂无私信对话")}</p>
        )}
        {footer}
      </div>
    </OverlayScrollbarsComponent>
  );
}

export default function AfdianMessagesSidebar() {
  const { t } = useCcI18n();
  const nativeAvailable = isAfdianNativeAvailable();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const sessionQuery = useQuery({
    queryKey: AFDIAN_SESSION_QUERY_KEY,
    queryFn: getAfdianSessionStatus,
    enabled: nativeAvailable,
    staleTime: 30_000,
    retry: false,
  });
  const dialogsQuery = useInfiniteQuery({
    queryKey: AFDIAN_DIALOGS_QUERY_KEY,
    queryFn: ({ pageParam }) => getAfdianDialogs(pageParam),
    initialPageParam: 1,
    getNextPageParam: (lastPage) =>
      lastPage.hasMore ? lastPage.page + 1 : undefined,
    enabled: nativeAvailable && sessionQuery.data?.connected === true,
    staleTime: 30_000,
    retry: 1,
  });
  const dialogs = dialogsQuery.data?.pages.flatMap((page) => page.items) ?? [];
  const selectedUserId = searchParams.get("userId") || "";
  useAfdianSessionDropPrompt(dialogsQuery.error, dialogsQuery.isError);

  const selectDialog = (userId: string) => {
    const nextSearchParams = new URLSearchParams(searchParams);
    nextSearchParams.set("userId", userId);
    setSearchParams(nextSearchParams, { replace: true });
  };

  let content;

  if (!nativeAvailable) {
    content = (
      <p className="px-3 pb-8 pt-[calc(var(--afdian-dialog-list-top-inset)+var(--space-8))] text-center text-sm text-white/45">
        {t("爱发电私信仅支持客户端")}</p>
    );
  } else if (sessionQuery.isLoading || dialogsQuery.isLoading) {
    content = (
      <div className="flex flex-1 items-center justify-center pt-[var(--afdian-dialog-list-top-inset)] text-white/50">
        <Spinner />
      </div>
    );
  } else if (sessionQuery.isError) {
    content = (
      <div className="flex flex-col items-center gap-3 px-3 pb-8 pt-[calc(var(--afdian-dialog-list-top-inset)+var(--space-8))] text-center text-sm text-white/50">
        <p>{getAfdianErrorMessage(sessionQuery.error, t("无法读取爱发电登录状态"))}</p>
        <Button size="1" variant="soft" onClick={() => void sessionQuery.refetch()}>
          {t("重试")}</Button>
      </div>
    );
  } else if (!sessionQuery.data?.connected) {
    content = (
      <div className="flex flex-col items-center gap-3 px-3 pb-8 pt-[calc(var(--afdian-dialog-list-top-inset)+var(--space-8))] text-center">
        <p className="text-sm text-white/80">{t("尚未登录爱发电")}</p>
        <p className="text-sm text-white/45">{t("登录后即可查看私信对话。")}</p>
        <Button size="1" onClick={() => navigate("/settings")}>
          {t("登录爱发电")}</Button>
      </div>
    );
  } else if (dialogsQuery.isError) {
    content = (
      <div className="flex flex-col items-center gap-3 px-3 pb-8 pt-[calc(var(--afdian-dialog-list-top-inset)+var(--space-8))] text-center text-sm text-white/50">
        <p>{t("私信列表暂时无法加载")}</p>
        <Button size="1" variant="soft" onClick={() => void dialogsQuery.refetch()}>
          {t("重试")}</Button>
      </div>
    );
  } else {
    content = (
      <AfdianDialogList
        items={dialogs}
        selectedUserId={selectedUserId}
        onSelect={selectDialog}
        compact={false}
        underHeader
        footer={
          dialogsQuery.hasNextPage ? (
            <div className="flex justify-center px-3 py-3">
              <Button
                size="1"
                variant="soft"
                color="gray"
                radius="full"
                disabled={dialogsQuery.isFetchingNextPage}
                onClick={() => void dialogsQuery.fetchNextPage()}
              >
                {dialogsQuery.isFetchingNextPage ? (
                  <Spinner size="1" />
                ) : (
                  <CaretDownIcon size={14} weight="bold" />
                )}
                {dialogsQuery.isFetchingNextPage
                  ? t("正在加载")
                  : t("加载更多对话")}
              </Button>
            </div>
          ) : null
        }
      />
    );
  }

  return (
    <section
      className="flex min-h-0 flex-1 flex-col"
      style={
        {
          "--afdian-dialog-list-top-inset":
            "calc(2.75rem + var(--space-2))",
        } as CSSProperties
      }
    >
      {content}
    </section>
  );
}
