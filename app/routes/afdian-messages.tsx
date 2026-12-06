import { useCcI18n, ccT } from "~/i18n/core";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  Avatar,
  Badge,
  Button,
  DataList,
  Flex,
  SegmentedControl,
  Spinner,
  Switch,
  Text,
} from "@radix-ui/themes";
import { motion } from "framer-motion";
import {
  ArrowSquareOutIcon,
  ArrowClockwiseIcon,
  ArrowDownLeftIcon,
  ArrowUpIcon,
  ArrowUpRightIcon,
  CaretDownIcon,
  GearSixIcon,
  PackageIcon,
  PlusIcon,
  RobotIcon,
  TicketIcon,
  TrashIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import type { EventListeners, PartialOptions } from "overlayscrollbars";
import {
  OverlayScrollbarsComponent,
  type OverlayScrollbarsComponentRef,
} from "overlayscrollbars-react";
import BlurEffect from "react-progressive-blur";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from "react";
import { useNavigate, useSearchParams } from "react-router";
import {
  AFDIAN_DIALOGS_QUERY_KEY,
  getAfdianDialogs,
  getAfdianMessageUserDetails,
  getAfdianMessages,
  sendAfdianMessage,
  type AfdianDialogUser,
  type AfdianMessage,
  type AfdianMessagePage,
} from "~/api/afdian-messages";
import {
  AFDIAN_SESSION_QUERY_KEY,
  getAfdianErrorMessage,
  getAfdianSessionStatus,
  isAfdianNativeAvailable,
} from "~/api/afdian-account";
import {
  isAfdianLoginRequiredError,
  notifyAfdianSessionDropped,
  useAfdianSessionDropPrompt,
} from "~/logic/afdian/login-prompt";
import {
  AI_API_KEY_STATUS_QUERY_KEY,
  getAiApiKeyStatus,
} from "~/api/ai";
import { Dialog, Popover } from "~/components/ScaleAwareThemes";
import { ScrollArea } from "~/components/scroll-area";
import { useUiScaleViewport } from "~/components/UiScaleContext";
import {
  Bubble,
  BubbleContent,
  IMessageTypingIndicator,
} from "~/components/s11a/bubble";
import { AfdianDialogList } from "~/components/afdian/messages-sidebar";
import { ActivationCodeDialog } from "~/components/afdian/ActivationCodeDialog";
import type { ActivationCodeDraft } from "~/logic/afdian/activation-code";
import { useDisplayAccount } from "~/logic/account/store";
import { hasCreatorPlusOrAbove } from "~/logic/account/permissions";
import {
  clearAfdianVisibleConversation,
  setAfdianVisibleConversation,
  useAfdianAiReplyActivity,
} from "~/logic/afdian/ai-reply-activity";
import {
  isAfdianAiAutoReplySupported,
  setAfdianAiAutoReplyEnabled,
  useAfdianAiAutoReplyConfig,
} from "~/config/afdianAiAutoReply";
import {
  useSetHeaderIdentity,
  type HeaderIdentityDetail,
} from "~/layout/header-actions";
import Page from "~/layout/page";

const SIDEBAR_WIDTH_STORAGE_KEY = "afdian-messages-sidebar-width";
const SEND_SHORTCUT_STORAGE_KEY = "afdian-messages-send-shortcut";
const QUICK_REPLIES_STORAGE_KEY = "afdian-messages-quick-replies";
const SIDEBAR_MIN_WIDTH = 96;
const SIDEBAR_MAX_WIDTH = 336;
const SIDEBAR_DEFAULT_WIDTH = 280;
const SIDEBAR_COMPACT_WIDTH = 220;
const COMPLAINT_RESPONSE_WINDOW_MS = 24 * 60 * 60 * 1000;
const COMPLAINT_UNFREEZE_DELAY_MS = 10 * 24 * 60 * 60 * 1000;
const HTTP_URL_PATTERN = /https?:\/\/[^\s<>"']+/gi;
const TRAILING_URL_PUNCTUATION = /[,.!?;:，。！？；：、）》】）]+$/u;
const NARROW_PANE_EASE: [number, number, number, number] = [
  0.22, 0.82, 0.3, 1,
];
type SendShortcut = "enter" | "shift-enter";
const DEFAULT_QUICK_REPLIES = [
  "感谢你的支持！",
  "你好，有什么可以帮助你的？",
  "收到，我会尽快处理。",
  "如果还有问题，欢迎继续留言。",
] as const;
const AUTO_HIDE_SCROLLBAR_OPTIONS: PartialOptions = {
  overflow: { x: "hidden", y: "scroll" },
  scrollbars: {
    theme: "os-theme-light",
    autoHide: "scroll",
    autoHideDelay: 700,
  },
};

function clampSidebarWidth(value: number) {
  const clamped = Math.min(
    SIDEBAR_MAX_WIDTH,
    Math.max(SIDEBAR_MIN_WIDTH, value),
  );
  return clamped < SIDEBAR_COMPACT_WIDTH ? SIDEBAR_MIN_WIDTH : clamped;
}

function getStoredSidebarWidth() {
  if (typeof window === "undefined") return SIDEBAR_DEFAULT_WIDTH;
  try {
    const stored = window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY);
    if (!stored) return SIDEBAR_DEFAULT_WIDTH;
    const value = Number(stored);
    return Number.isFinite(value)
      ? clampSidebarWidth(value)
      : SIDEBAR_DEFAULT_WIDTH;
  } catch {
    return SIDEBAR_DEFAULT_WIDTH;
  }
}

function getStoredSendShortcut(): SendShortcut {
  if (typeof window === "undefined") return "enter";
  try {
    return window.localStorage.getItem(SEND_SHORTCUT_STORAGE_KEY) === "shift-enter"
      ? "shift-enter"
      : "enter";
  } catch {
    return "enter";
  }
}

function getStoredQuickReplies() {
  if (typeof window === "undefined") return [...DEFAULT_QUICK_REPLIES];
  try {
    const stored = window.localStorage.getItem(QUICK_REPLIES_STORAGE_KEY);
    if (!stored) return [...DEFAULT_QUICK_REPLIES];
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) return [...DEFAULT_QUICK_REPLIES];
    return parsed
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter(Boolean);
  } catch {
    return [...DEFAULT_QUICK_REPLIES];
  }
}

function formatDateTime(value?: string | null) {
  if (!value) return "--";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "--";
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

function formatAmount(value?: string | null) {
  if (!value) return "--";
  if (value === "**") return ccT("未公开");
  const amount = Number(value.replaceAll(",", ""));
  if (!Number.isFinite(amount)) return value;
  return `¥${new Intl.NumberFormat("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount)}`;
}

function formatBirthday(value?: string | null) {
  if (!value) return null;
  const normalized = value.replaceAll("-", "");
  if (!/^\d{8}$/.test(normalized)) return value;
  return `${normalized.slice(0, 4)}-${normalized.slice(4, 6)}-${normalized.slice(6)}`;
}

function formatHiddenValue(value?: string | null) {
  if (!value) return null;
  return value === "**" ? ccT("未公开") : value;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function textValue(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function numberValue(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function parseAfdianOrder(content: unknown) {
  const record = asRecord(content);
  if (!record) return null;

  const productType = numberValue(record.product_type);
  const plan = asRecord(record.plan);
  const planName = textValue(plan?.name) || textValue(plan?.title);
  const skuDetails = Array.isArray(record.sku_detail)
    ? record.sku_detail
        .map((item) => asRecord(item))
        .filter((item): item is Record<string, unknown> => item !== null)
        .map((item) => ({
          name: textValue(item.name),
          count: numberValue(item.count),
        }))
        .filter((item) => item.name && item.name !== "默认型号")
    : [];
  const isProduct = productType === 1;

  return {
    amount:
      textValue(record.show_amount) ||
      textValue(record.total_amount) ||
      textValue(record.per_month),
    isProduct,
    month: numberValue(record.month),
    orderNo: textValue(record.out_trade_no),
    orderTitle:
      textValue(record.title) ||
      textValue(record.product_name) ||
      planName ||
      (isProduct ? ccT("商品订单") : ccT("发电订单")),
    remark: textValue(record.remark),
    skuDetails,
  };
}

function parseAfdianGroup(content: unknown) {
  const record = asRecord(content);
  const group = asRecord(record?.group);
  if (!group) return null;

  const title = textValue(group.title);
  const cover = textValue(group.cover);
  if (!title && !cover) return null;

  return {
    cover,
    title: title || ccT("爱发电电圈"),
  };
}

function parseAfdianComplaint(content: unknown) {
  const text = textValue(content);
  if (!text?.startsWith("用户在微信发起投诉")) return null;

  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length < 6) return null;

  lines.shift();
  const profileUrl = lines.at(-1)?.startsWith("http") ? lines.pop() : null;
  const orderNo = lines.pop() || null;
  const amount = lines.pop() || null;
  const submittedAt = lines.pop() || null;
  const complaintNo = lines.shift() || null;
  const reason = lines.join("\n") || ccT("用户申请退款");
  const userId = profileUrl?.split("/").filter(Boolean).at(-1) || null;

  return {
    amount,
    complaintNo,
    orderNo,
    reason,
    submittedAt,
    userId,
  };
}

function parseAfdianDateTime(value?: string | null) {
  if (!value) return null;
  const matched = value.match(
    /^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2}):(\d{2})$/,
  );
  if (!matched) return null;

  const [, year, month, day, hour, minute, second] = matched;
  const timestamp = new Date(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
  ).getTime();
  return Number.isFinite(timestamp) ? timestamp : null;
}

function formatRemainingDuration(duration: number) {
  const totalMinutes = Math.max(1, Math.ceil(duration / 60_000));
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;

  if (days > 0) return ccT("{1} 天 {2} 小时", [days, hours]);
  if (hours > 0) return ccT("{1} 小时 {2} 分钟", [hours, minutes]);
  return ccT("{1} 分钟", [minutes]);
}

function getComplaintStatus(submittedAt: string | null, now: number) {
  const submittedTimestamp = parseAfdianDateTime(submittedAt);
  if (submittedTimestamp === null) {
    return ccT("订单已暂时冻结，请在 24 小时内回复并联系用户撤诉。");
  }

  const defaultWithdrawAt = submittedTimestamp + COMPLAINT_RESPONSE_WINDOW_MS;
  if (now < defaultWithdrawAt) {
    return ccT("订单已暂时冻结，请在 {1} 内回复并联系用户撤诉。", [formatRemainingDuration(defaultWithdrawAt - now)]);
  }

  const unfreezeAt = defaultWithdrawAt + COMPLAINT_UNFREEZE_DELAY_MS;
  if (now < unfreezeAt) {
    return ccT("用户超过 24 小时未继续投诉，已默认撤诉。订单预计在 {1} 后自动解冻。", [formatRemainingDuration(unfreezeAt - now)]);
  }

  return ccT("用户超过 24 小时未继续投诉，已默认撤诉。订单已到达自动解冻时间。");
}

function normalizeOrderText(value: string) {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[×x]/g, "*")
    .replace(/\s+/g, "");
}

function getMessageUrls(value: string) {
  return [...value.matchAll(HTTP_URL_PATTERN)]
    .map((match) => match[0].replace(TRAILING_URL_PUNCTUATION, ""))
    .filter(Boolean);
}

function isAfdianHost(hostname: string) {
  const normalized = hostname.toLowerCase();
  return (
    normalized === "afdian.com" ||
    normalized.endsWith(".afdian.com") ||
    normalized === "ifdian.net" ||
    normalized.endsWith(".ifdian.net")
  );
}

function getAfdianUrl(value: string) {
  try {
    const url = new URL(value);
    return isAfdianHost(url.hostname) ? url : null;
  } catch {
    return null;
  }
}

function getMessageField(content: string, label: string) {
  const prefix = `${label}：`;
  const fallbackPrefix = `${label}:`;
  const line = content
    .split("\n")
    .map((item) => item.trim())
    .find((item) => item.startsWith(prefix) || item.startsWith(fallbackPrefix));
  if (!line) return null;
  const value = line.startsWith(prefix)
    ? line.slice(prefix.length)
    : line.slice(fallbackPrefix.length);
  return value.trim() || null;
}

function parseAfdianShippingMessage(content: string) {
  if (!content.includes("你购买的商品已发货")) return null;

  const productName = getMessageField(content, ccT("商品名称"));
  const orderNo = getMessageField(content, ccT("爱发电订单号"));
  const trackingNo = getMessageField(content, ccT("快递运单号"));
  const carrier = getMessageField(content, ccT("快递公司"));
  const detailsUrl = getMessageUrls(content).find((value) => {
    const url = getAfdianUrl(value);
    return url?.pathname.startsWith("/dashboard/order");
  });
  if (!productName && !orderNo && !trackingNo && !carrier) return null;

  return {
    carrier,
    detailsUrl: detailsUrl || null,
    orderNo,
    productName,
    trackingNo,
  };
}

function openExternalLink(url: string) {
  if (!isAfdianNativeAvailable()) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  openUrl(url).catch(() => {
    window.open(url, "_blank", "noopener,noreferrer");
  });
}

function MessageLink({ url, sent }: { url: string; sent: boolean }) {
  const afdianLink = Boolean(getAfdianUrl(url));

  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className={
        afdianLink
          ? `mx-0.5 inline-flex max-w-full items-center gap-1 rounded-md px-1.5 py-0.5 font-medium underline underline-offset-2 transition-colors ${
              sent
                ? "bg-white/15 text-white decoration-white/50 hover:bg-white/20 hover:decoration-white"
                : "bg-violet-400/15 text-violet-200 decoration-violet-200/40 hover:bg-violet-400/25 hover:decoration-violet-100"
            }`
          : "break-all underline decoration-white/40 underline-offset-2 transition-colors hover:decoration-white"
      }
      onClick={(event) => {
        event.preventDefault();
        openExternalLink(url);
      }}
    >
      {afdianLink ? (
        <>
          <span className="min-w-0 break-all">{url}</span>
          <ArrowSquareOutIcon size={13} className="shrink-0" />
        </>
      ) : (
        url
      )}
    </a>
  );
}

function LinkedMessageText({
  content,
  sent,
}: {
  content: string;
  sent: boolean;
}) {
  const matches = [...content.matchAll(HTTP_URL_PATTERN)];
  if (matches.length === 0) {
    return <p className="whitespace-pre-wrap text-sm leading-6">{content}</p>;
  }

  const parts = [];
  let cursor = 0;
  matches.forEach((match, index) => {
    const start = match.index ?? cursor;
    const rawUrl = match[0];
    const url = rawUrl.replace(TRAILING_URL_PUNCTUATION, "");
    parts.push(content.slice(cursor, start));
    parts.push(
      <MessageLink key={`${url}-${index}`} url={url} sent={sent} />,
    );
    parts.push(rawUrl.slice(url.length));
    cursor = start + rawUrl.length;
  });
  parts.push(content.slice(cursor));

  return <p className="whitespace-pre-wrap text-sm leading-6">{parts}</p>;
}

function AfdianShippingCard({
  shipping,
}: {
  shipping: NonNullable<ReturnType<typeof parseAfdianShippingMessage>>;
}) {
  const { t } = useCcI18n();
  const details = [
    [t("爱发电订单号"), shipping.orderNo],
    [t("快递运单号"), shipping.trackingNo],
    [t("快递公司"), shipping.carrier],
  ].filter((item): item is [string, string] => Boolean(item[1]));

  return (
    <div className="w-full min-w-0 overflow-hidden rounded-[18px] text-white/90">
      <div className="flex items-center gap-2 bg-violet-500 px-4 py-3 text-white">
        <PackageIcon size={20} weight="fill" />
        <p className="text-base font-medium">{t("你购买的商品已发货")}</p>
      </div>
      <div className="min-w-0 bg-[#2C2C2E] px-4 py-3.5">
        <p className="break-words text-base font-medium leading-6 text-white">
          {shipping.productName || t("商品发货信息")}
        </p>
        {details.length > 0 && (
          <dl className="mt-3 grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 border-t border-white/10 pt-3 text-sm leading-5">
            {details.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-white/45">{label}</dt>
                <dd
                  className={`min-w-0 break-all text-white/80 ${
                    label === "快递公司" ? "" : "font-mono-sarasa"
                  }`}
                >
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        )}
        {shipping.detailsUrl && (
          <button
            type="button"
            className="mt-3 flex w-full items-center justify-center gap-1.5 border-t border-white/10 pt-3 text-sm font-medium text-violet-300 transition-colors hover:text-violet-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
            onClick={() => openExternalLink(shipping.detailsUrl!)}
          >
            {t("查看订单详情")}<ArrowSquareOutIcon size={16} />
          </button>
        )}
      </div>
    </div>
  );
}

function matchesRedemptionNotice(content: unknown, notice: string) {
  const order = parseAfdianOrder(content);
  if (!order || !notice.includes("来自兑换码")) return false;

  const normalizedNotice = normalizeOrderText(notice);
  const contentMatches = [
    order.orderTitle,
    ...order.skuDetails.map((item) => item.name),
  ].every(
    (part) => !part || normalizedNotice.includes(normalizeOrderText(part)),
  );
  const countsMatch = order.skuDetails.every(
    (item) =>
      !item.count || normalizedNotice.includes(`*${item.count}`),
  );

  return contentMatches && countsMatch;
}

function AfdianOrderCard({
  content,
  usedRedemptionCode,
}: {
  content: unknown;
  usedRedemptionCode: boolean;
}) {
  const { t } = useCcI18n();
  const order = parseAfdianOrder(content);
  if (!order) return <p>{t("此订单消息没有可显示的内容")}</p>;

  const {
    amount,
    isProduct,
    month,
    orderNo,
    orderTitle,
    remark,
    skuDetails,
  } = order;
  const redeemed = usedRedemptionCode || Boolean(remark?.includes("来自兑换码"));

  return (
    <div className="w-full min-w-0 overflow-hidden rounded-[18px] text-white/90">
      <div className="min-w-0 bg-green-500 px-4 py-4 text-white">
        <div className="flex min-w-0 items-center justify-between gap-4">
          {amount ? (
            <span
              className={`text-3xl font-medium tracking-tight ${
                redeemed ? "line-through decoration-2 decoration-white/80" : ""
              }`}
            >
              ¥ {amount}
            </span>
          ) : (
            <span className="text-sm font-medium">
              {isProduct ? t("商品订单") : t("发电订单")}
            </span>
          )}
          {redeemed && (
            <span className="shrink-0 text-sm font-medium text-white/90">
              {t("使用兑换码")}</span>
          )}
        </div>
        {month && month > 0 && !isProduct && (
          <p className="mt-1 text-xs text-white/75">{month} {t("个月")}</p>
        )}
      </div>
      <div className="min-w-0 bg-[#2C2C2E] px-4 py-3.5">
        <p className="break-words text-base font-medium leading-6 text-white">
          {isProduct ? t("购买了") : t("发电了")} {orderTitle}
        </p>
        {skuDetails.length > 0 && (
          <div className="mt-3 flex min-w-0 flex-col gap-1 border-t border-white/10 pt-3 text-sm leading-5 text-white/80">
            {skuDetails.map((item, index) => (
              <p key={`${item.name}-${index}`} className="break-words">
                [{item.name}] {orderTitle}
                {item.count && item.count > 0 ? ` × ${item.count}` : ""}
              </p>
            ))}
          </div>
        )}
        {remark && (
          <div className="mt-3 border-t border-white/10 pt-3">
            <p className="mb-1 text-xs text-white/45">{t("用户填写")}</p>
            <p className="whitespace-pre-wrap break-words text-sm leading-5 text-white/80">
              {remark}
            </p>
          </div>
        )}
        {orderNo && (
          <p className="mt-3 break-all border-t border-white/10 pt-3 font-mono-sarasa text-xs leading-5 text-white/45">
            {t("订单号")} {orderNo}
          </p>
        )}
      </div>
    </div>
  );
}

function AfdianComplaintCard({ content }: { content: unknown }) {
  const { t } = useCcI18n();
  const complaint = parseAfdianComplaint(content);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  if (!complaint) return <p>{t("此投诉消息没有可显示的内容")}</p>;

  const status = getComplaintStatus(complaint.submittedAt, now);

  return (
    <div className="w-full min-w-0 overflow-hidden rounded-[18px] text-white/90">
      <div className="min-w-0 bg-red-500 px-4 py-4 text-white">
        <Flex align="center" gap="2">
          <WarningCircleIcon size={20} weight="fill" />
          <Text size="3" weight="bold" highContrast>
            {t("微信支付投诉")}</Text>
        </Flex>
        <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-5">
          {complaint.reason}
        </p>
        {complaint.amount && (
          <p className="mt-4 text-3xl font-medium tracking-tight">
            ¥ {complaint.amount}
          </p>
        )}
        <p className="mt-3 text-xs leading-5 text-white/80">
          {status}
        </p>
      </div>
      <div className="px-4 py-3">
        <DataList.Root size="1">
          {complaint.submittedAt && (
            <DataList.Item align="start">
              <DataList.Label minWidth="88px">{t("投诉时间")}</DataList.Label>
              <DataList.Value>{complaint.submittedAt}</DataList.Value>
            </DataList.Item>
          )}
          {complaint.orderNo && (
            <DataList.Item align="start">
              <DataList.Label minWidth="88px">{t("订单号")}</DataList.Label>
              <DataList.Value className="min-w-0 break-all font-mono-sarasa">
                {complaint.orderNo}
              </DataList.Value>
            </DataList.Item>
          )}
          {complaint.complaintNo && (
            <DataList.Item align="start">
              <DataList.Label minWidth="88px">{t("投诉单号")}</DataList.Label>
              <DataList.Value className="min-w-0 break-all font-mono-sarasa">
                {complaint.complaintNo}
              </DataList.Value>
            </DataList.Item>
          )}
          {complaint.userId && (
            <DataList.Item align="start">
              <DataList.Label minWidth="88px">{t("用户 ID")}</DataList.Label>
              <DataList.Value className="min-w-0 break-all font-mono-sarasa">
                {complaint.userId}
              </DataList.Value>
            </DataList.Item>
          )}
        </DataList.Root>
      </div>
    </div>
  );
}

function AfdianGroupCard({ content }: { content: unknown }) {
  const { t } = useCcI18n();
  const group = parseAfdianGroup(content);
  if (!group) return <p>{t("此电圈消息没有可显示的内容")}</p>;

  return (
    <Flex direction="column" gap="3" p="3" className="w-full min-w-0">
      <Text as="p" size="2" highContrast>
        {t("您已加入")}</Text>
      <Flex align="center" gap="3" className="min-w-0">
        <Avatar
          size="6"
          radius="medium"
          src={group.cover ?? undefined}
          fallback={group.title.slice(0, 1) || t("圈")}
          className="shrink-0"
        />
        <Text
          as="p"
          size="5"
          weight="bold"
          highContrast
          className="min-w-0 break-words leading-snug"
        >
          {group.title}
        </Text>
      </Flex>
    </Flex>
  );
}

function MessageContent({
  message,
  sent,
  usedRedemptionCode,
}: {
  message: AfdianMessage;
  sent: boolean;
  usedRedemptionCode: boolean;
}) {
  const { t } = useCcI18n();
  if (parseAfdianComplaint(message.content)) {
    return <AfdianComplaintCard content={message.content} />;
  }
  if (message.messageType === 1 || typeof message.content === "string") {
    const content = String(message.content);
    const shipping = parseAfdianShippingMessage(content);
    if (shipping) {
      return <AfdianShippingCard shipping={shipping} />;
    }
    return <LinkedMessageText content={content} sent={sent} />;
  }
  if (message.messageType === 2) {
    return (
      <AfdianOrderCard
        content={message.content}
        usedRedemptionCode={usedRedemptionCode}
      />
    );
  }
  if (message.messageType === 6) {
    return <AfdianGroupCard content={message.content} />;
  }
  if (message.messageType === 4) {
    return (
      <p className="whitespace-pre-wrap text-sm leading-6 text-white/70">
        {typeof message.content === "string"
          ? message.content
          : t("系统消息")}
      </p>
    );
  }
  return <p className="text-sm text-white/55">{t("此类消息请在爱发电中查看")}</p>;
}

function MessageBubble({
  message,
  avatar,
  fallback,
  usedRedemptionCode,
}: {
  message: AfdianMessage;
  avatar?: string | null;
  fallback: string;
  usedRedemptionCode: boolean;
}) {
  const sent = message.direction === "send";
  const isOrder = message.messageType === 2;
  const isGroup = message.messageType === 6;
  const isComplaint = Boolean(parseAfdianComplaint(message.content));
  const textContent = typeof message.content === "string" ? message.content : "";
  const isShipping = Boolean(parseAfdianShippingMessage(textContent));
  const isWideCard = isOrder || isComplaint || isShipping;
  const isCompactCard = isGroup;
  const isRichCard = isWideCard || isCompactCard;
  return (
    <div className={`flex min-w-0 items-end gap-2 ${sent ? "justify-end" : "justify-start"}`}>
      {!sent && (
        <Avatar
          size="2"
          radius="full"
          src={avatar ?? undefined}
          fallback={fallback}
          className="relative z-10 mb-5 shrink-0"
        />
      )}
      <Bubble
        platform="imessage"
        align={sent ? "end" : "start"}
        variant={isWideCard ? "secondary" : sent ? "default" : "secondary"}
        className={
          isWideCard
            ? sent
              ? "w-[90%]! max-w-[34rem]!"
              : "w-[calc(100%_-_2.5rem)]! max-w-[34rem]!"
            : isCompactCard
              ? sent
                ? "w-[22rem]! max-w-[90%]!"
                : "w-[22rem]! max-w-[calc(100%_-_2.5rem)]!"
            : ""
        }
      >
        <BubbleContent
          className={`relative overflow-visible! rounded-[18px]! ${
            isRichCard ? "w-full! p-0!" : ""
          }`}
        >
          <MessageContent
            message={message}
            sent={sent}
            usedRedemptionCode={usedRedemptionCode}
          />
        </BubbleContent>
        <p
          className={`px-1 text-[11px] text-white/40 ${
            sent ? "self-end text-right" : "self-start text-left"
          }`}
        >
          {formatDateTime(message.sentAt)}
        </p>
      </Bubble>
    </div>
  );
}

function MessageComposer({
  value,
  error,
  sending,
  disabled,
  sendShortcut,
  onSendShortcutChange,
  onHeightChange,
  onChange,
  onSend,
  canSendActivationCode,
  onSendActivationCode,
}: {
  value: string;
  error: string;
  sending: boolean;
  disabled: boolean;
  sendShortcut: SendShortcut;
  onSendShortcutChange: (shortcut: SendShortcut) => void;
  onHeightChange: (height: number) => void;
  onChange: (value: string) => void;
  onSend: () => void;
  canSendActivationCode: boolean;
  onSendActivationCode: () => void;
}) {
  const { t } = useCcI18n();
  const sendOnEnter = sendShortcut === "enter";
  const navigate = useNavigate();
  const composerRef = useRef<HTMLDivElement>(null);
  const textAreaRef = useRef<HTMLTextAreaElement>(null);
  const [inputHeight, setInputHeight] = useState(36);
  const [quickReplies, setQuickReplies] = useState<string[]>(
    getStoredQuickReplies,
  );
  const [quickReplyDrafts, setQuickReplyDrafts] = useState<string[]>([]);
  const [quickReplyDialogOpen, setQuickReplyDialogOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const aiAutoReplySupported = isAfdianAiAutoReplySupported();
  const aiAutoReplyConfig = useAfdianAiAutoReplyConfig();
  const aiApiKeyStatusQuery = useQuery({
    queryKey: AI_API_KEY_STATUS_QUERY_KEY,
    queryFn: getAiApiKeyStatus,
    enabled: aiAutoReplySupported,
    staleTime: 30_000,
    retry: false,
  });
  const hasKeywordAutoReply = aiAutoReplyConfig.keywordRules.some(
    (rule) =>
      rule.enabled && rule.keywords.length > 0 && rule.reply.trim().length > 0,
  );
  const hasAiAutoReply =
    aiApiKeyStatusQuery.data?.configured === true &&
    aiApiKeyStatusQuery.data.baseUrl ===
      aiAutoReplyConfig.baseUrl.trim().replace(/\/+$/, "") &&
    aiAutoReplyConfig.model.trim().length > 0;
  const aiAutoReplyConfigured = hasKeywordAutoReply || hasAiAutoReply;

  const resizeTextArea = useCallback(() => {
    const textArea = textAreaRef.current;
    if (!textArea) return;

    textArea.style.height = "0px";
    const nextHeight = Math.min(Math.max(textArea.scrollHeight, 36), 120);
    textArea.style.height = `${nextHeight}px`;
    textArea.style.overflowY = textArea.scrollHeight > 120 ? "auto" : "hidden";
    setInputHeight((current) => current === nextHeight ? current : nextHeight);
  }, []);

  useLayoutEffect(() => {
    resizeTextArea();
  }, [resizeTextArea, value]);

  useEffect(() => {
    window.addEventListener("resize", resizeTextArea);
    return () => window.removeEventListener("resize", resizeTextArea);
  }, [resizeTextArea]);

  useLayoutEffect(() => {
    const composer = composerRef.current;
    if (!composer) return;

    const updateHeight = () => {
      onHeightChange(Math.ceil(composer.getBoundingClientRect().height));
    };
    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    observer.observe(composer);
    return () => observer.disconnect();
  }, [onHeightChange]);

  const insertQuickReply = (reply: string) => {
    onChange(value.trimEnd() ? `${value.trimEnd()} ${reply}` : reply);
    setToolsOpen(false);
    requestAnimationFrame(() => textAreaRef.current?.focus());
  };

  const openQuickReplyManager = () => {
    setToolsOpen(false);
    setQuickReplyDrafts([...quickReplies]);
    setQuickReplyDialogOpen(true);
  };

  const openAiAutoReplySettings = () => {
    setToolsOpen(false);
    navigate("/settings");
  };

  const saveQuickReplies = () => {
    const normalized = Array.from(
      new Set(quickReplyDrafts.map((item) => item.trim()).filter(Boolean)),
    );
    setQuickReplies(normalized);
    try {
      window.localStorage.setItem(
        QUICK_REPLIES_STORAGE_KEY,
        JSON.stringify(normalized),
      );
    } catch {
      return;
    } finally {
      setQuickReplyDialogOpen(false);
    }
  };

  return (
    <>
      <div
        ref={composerRef}
        className="absolute inset-x-0 bottom-0 z-10 px-4 pb-4 pt-6 sm:px-6"
      >
        <BlurEffect
          className="!pointer-events-none h-full w-full"
          intensity={100}
          position="bottom"
        />
        <div className="afdian-composer-gradient-mask" aria-hidden="true" />
        {error && (
          <p className="relative z-20 mb-2 text-xs text-red-300">{error}</p>
        )}
        <div className="relative z-20 flex items-end gap-2.5">
          <Popover.Root open={toolsOpen} onOpenChange={setToolsOpen}>
            <Popover.Trigger disabled={sending}>
              <Button
                size="1"
                variant="soft"
                color="gray"
                radius="full"
                disabled={sending}
                aria-label={t("打开辅助功能")}
                className="mb-0.5 !size-9 shrink-0 bg-white/[0.14]! !p-0 text-white! shadow-lg shadow-black/20"
              >
                <PlusIcon size={20} weight="regular" />
              </Button>
            </Popover.Trigger>
            <Popover.Content
              side="top"
              align="start"
              sideOffset={10}
              width="320px"
              size="1"
              className="p-0!"
            >
              <ScrollArea className="max-h-96">
                <div className="px-3 py-2.5">
                  <Text size="2" weight="medium">
                    {t("私信工具")}</Text>
                </div>

                {canSendActivationCode && (
                  <Flex px="3" py="3">
                    <Button
                      type="button"
                      variant="ghost"
                      color="gray"
                      disabled={sending}
                      onClick={() => {
                        setToolsOpen(false);
                        onSendActivationCode();
                      }}
                    >
                      <TicketIcon size={17} />
                      {t("发送激活码")}</Button>
                  </Flex>
                )}

                <div className="flex items-center gap-3 border-t border-white/10 px-3 py-3">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-white/[0.08] text-white/70">
                    <RobotIcon size={17} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-white/90">
                      {t("AI 自动回复")}</p>
                    <p className="truncate text-xs text-white/45">
                      {!aiAutoReplySupported
                        ? t("仅支持桌面客户端")
                        : aiApiKeyStatusQuery.isLoading && !hasKeywordAutoReply
                          ? t("正在检查配置")
                          : aiAutoReplyConfigured
                            ? aiAutoReplyConfig.enabled
                              ? t("已开启")
                              : t("已配置")
                            : t("需要先完成配置")}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="1"
                    variant="ghost"
                    color="gray"
                    aria-label={t("配置 AI 自动回复")}
                    onClick={openAiAutoReplySettings}
                  >
                    <GearSixIcon size={15} />
                  </Button>
                  <Switch
                    size="1"
                    aria-label={t("AI 自动回复")}
                    checked={aiAutoReplyConfig.enabled}
                    disabled={
                      !aiAutoReplySupported ||
                      (!aiAutoReplyConfig.enabled && !aiAutoReplyConfigured)
                    }
                    onCheckedChange={setAfdianAiAutoReplyEnabled}
                  />
                </div>

                <div className="border-t border-white/10 px-3 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-xs font-medium text-white/65">{t("常用语")}</p>
                    <Button
                      type="button"
                      size="1"
                      variant="ghost"
                      color="gray"
                      onClick={openQuickReplyManager}
                    >
                      {t("管理")}</Button>
                  </div>
                  <div className="mt-1.5 flex flex-col gap-1">
                    {quickReplies.length === 0 ? (
                      <p className="py-2 text-center text-xs text-white/40">
                        {t("暂无常用语")}</p>
                    ) : (
                      quickReplies.map((reply) => (
                        <Button
                          key={reply}
                          type="button"
                          size="1"
                          variant="ghost"
                          color="gray"
                          radius="large"
                          className="h-auto! w-full! justify-start! whitespace-normal! px-2! py-1.5! text-left! font-normal!"
                          onClick={() => insertQuickReply(reply)}
                        >
                          {reply}
                        </Button>
                      ))
                    )}
                  </div>
                </div>

                <div className="border-t border-white/10 px-3 py-3">
                  <p className="text-xs font-medium text-white/65">{t("发送快捷键")}</p>
                  <SegmentedControl.Root
                    size="1"
                    radius="full"
                    value={sendShortcut}
                    className="mt-2 w-full"
                    onValueChange={(shortcut) =>
                      onSendShortcutChange(shortcut as SendShortcut)
                    }
                  >
                    <SegmentedControl.Item value="enter" className="flex-1">
                      Enter
                    </SegmentedControl.Item>
                    <SegmentedControl.Item
                      value="shift-enter"
                      className="flex-1"
                    >
                      Shift + Enter
                    </SegmentedControl.Item>
                  </SegmentedControl.Root>
                  <p className="mt-1.5 text-xs text-white/40">
                    {sendOnEnter
                      ? t("Enter 发送，Shift + Enter 换行")
                      : t("Shift + Enter 发送，Enter 换行")}
                  </p>
                </div>
              </ScrollArea>
            </Popover.Content>
          </Popover.Root>
          <textarea
            ref={textAreaRef}
            rows={1}
            value={value}
            disabled={sending}
            placeholder={t("输入私信内容")}
            style={{ height: inputHeight }}
            className="box-border min-h-9 max-h-[120px] min-w-0 flex-1 resize-none rounded-[18px] border-0 bg-white/[0.14] px-4 py-2 text-sm leading-5 text-white/90 shadow-lg shadow-black/20 outline-none placeholder:text-white/40 disabled:opacity-50"
            onChange={(event) => onChange(event.target.value)}
            onInput={resizeTextArea}
            onKeyDown={(event) => {
              const shouldSend = sendOnEnter
                ? event.key === "Enter" && !event.shiftKey
                : event.key === "Enter" && event.shiftKey;
              if (shouldSend) {
                event.preventDefault();
                onSend();
              }
            }}
          />
          <Button
            disabled={disabled || sending}
            onClick={onSend}
            radius="full"
            aria-label={sending ? t("正在发送") : t("发送私信")}
            title={t("发送私信")}
            className="mb-0.5 size-9! shrink-0 p-0! shadow-lg shadow-black/20"
          >
            {sending ? (
              <Spinner size="1" />
            ) : (
              <ArrowUpIcon size={20} weight="bold" />
            )}
          </Button>
        </div>
      </div>

      <Dialog.Root
        open={quickReplyDialogOpen}
        onOpenChange={setQuickReplyDialogOpen}
      >
        <Dialog.Content maxWidth="560px">
          <Dialog.Title>{t("管理常用语")}</Dialog.Title>
          <Dialog.Description size="2" className="mt-1 text-white/55">
            {t("常用语保存在当前设备，点击加号即可快速插入。")}</Dialog.Description>
          <ScrollArea className="mt-4 max-h-72">
            <div className="flex flex-col gap-2">
              {quickReplyDrafts.map((reply, index) => (
                <div key={index} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={reply}
                    maxLength={200}
                    aria-label={t("常用语 {1}", [index + 1])}
                    className="h-9 min-w-0 flex-1 rounded-lg border-0 bg-white/[0.08] px-3 text-sm text-white/90 outline-none placeholder:text-white/35"
                    placeholder={t("输入常用语")}
                    onChange={(event) =>
                      setQuickReplyDrafts((items) =>
                        items.map((item, itemIndex) =>
                          itemIndex === index ? event.target.value : item,
                        ),
                      )
                    }
                  />
                  <Button
                    type="button"
                    size="2"
                    variant="soft"
                    color="red"
                    aria-label={t("删除常用语 {1}", [index + 1])}
                    onClick={() =>
                      setQuickReplyDrafts((items) =>
                        items.filter((_, itemIndex) => itemIndex !== index),
                      )
                    }
                  >
                    <TrashIcon size={16} />
                  </Button>
                </div>
              ))}
              {quickReplyDrafts.length === 0 && (
                <p className="py-4 text-center text-sm text-white/45">
                  {t("暂无常用语")}</p>
              )}
            </div>
          </ScrollArea>
          <Button
            type="button"
            variant="soft"
            className="mt-3"
            onClick={() => setQuickReplyDrafts((items) => [...items, ""])}
          >
            <PlusIcon size={16} />
            {t("添加常用语")}</Button>
          <div className="mt-5 flex justify-end gap-2">
            <Button
              type="button"
              variant="soft"
              onClick={() => setQuickReplyDialogOpen(false)}
            >
              {t("取消")}</Button>
            <Button type="button" onClick={saveQuickReplies}>
              {t("保存")}</Button>
          </div>
        </Dialog.Content>
      </Dialog.Root>
    </>
  );
}

export default function AfdianMessagesPage() {
  const { t } = useCcI18n();
  const nativeAvailable = isAfdianNativeAvailable();
  const displayAccount = useDisplayAccount();
  const canSendActivationCode = hasCreatorPlusOrAbove(displayAccount.plan);
  const { isDesktop, isNarrow } = useUiScaleViewport();
  const setHeaderIdentity = useSetHeaderIdentity();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [narrowPane, setNarrowPane] = useState<"dialogs" | "conversation">(
    searchParams.get("userId") ? "conversation" : "dialogs",
  );
  const [selectedUserId, setSelectedUserId] = useState(
    searchParams.get("userId") || "",
  );
  const returnToDialogList = useCallback(() => {
    const nextSearchParams = new URLSearchParams(searchParams);
    nextSearchParams.delete("userId");
    setSearchParams(nextSearchParams, { replace: true });
    setNarrowPane("dialogs");
  }, [searchParams, setSearchParams]);
  const { generatingUserIds } = useAfdianAiReplyActivity();
  const [detailsUserId, setDetailsUserId] = useState("");
  const sessionQuery = useQuery({
    queryKey: AFDIAN_SESSION_QUERY_KEY,
    queryFn: getAfdianSessionStatus,
    enabled: nativeAvailable,
    staleTime: 30_000,
    retry: false,
  });
  const connected = sessionQuery.data?.connected === true;
  const dialogsQuery = useInfiniteQuery({
    queryKey: AFDIAN_DIALOGS_QUERY_KEY,
    queryFn: ({ pageParam }) => getAfdianDialogs(pageParam),
    initialPageParam: 1,
    getNextPageParam: (lastPage) =>
      lastPage.hasMore ? lastPage.page + 1 : undefined,
    enabled: nativeAvailable && connected,
    staleTime: 30_000,
    retry: 1,
  });
  const dialogs = dialogsQuery.data?.pages.flatMap((page) => page.items) ?? [];

  useEffect(() => {
    const requestedUserId = searchParams.get("userId");
    if (requestedUserId && requestedUserId !== selectedUserId) {
      setSelectedUserId(requestedUserId);
      return;
    }
    if (!selectedUserId && dialogs[0]) {
      setSelectedUserId(dialogs[0].user.userId);
      if (isDesktop) {
        const nextSearchParams = new URLSearchParams(searchParams);
        nextSearchParams.set("userId", dialogs[0].user.userId);
        setSearchParams(nextSearchParams, { replace: true });
      }
      return;
    }
    if (isDesktop && selectedUserId && !requestedUserId) {
      const nextSearchParams = new URLSearchParams(searchParams);
      nextSearchParams.set("userId", selectedUserId);
      setSearchParams(nextSearchParams, { replace: true });
    }
  }, [dialogs, isDesktop, searchParams, selectedUserId, setSearchParams]);

  useEffect(() => {
    if (!isNarrow) return;
    setNarrowPane(
      searchParams.get("userId") ? "conversation" : "dialogs",
    );
  }, [isNarrow, searchParams]);

  const selectedDialog = dialogs.find(
    (item) => item.user.userId === selectedUserId,
  );
  const selectedDialogAvatar = selectedDialog?.user.avatar;
  const selectedDialogName = selectedDialog?.user.name;
  const conversationVisible =
    Boolean(selectedDialog) && (!isNarrow || narrowPane === "conversation");
  const isAiReplyGenerating =
    conversationVisible && generatingUserIds.includes(selectedUserId);

  useLayoutEffect(() => {
    const visibleUserId = conversationVisible ? selectedUserId : null;
    setAfdianVisibleConversation(visibleUserId);
    return () => {
      if (visibleUserId) clearAfdianVisibleConversation(visibleUserId);
    };
  }, [conversationVisible, selectedUserId]);
  const userDetailsQuery = useQuery({
    queryKey: ["afdian", "message-user-details", selectedUserId],
    queryFn: () => getAfdianMessageUserDetails(selectedUserId),
    enabled:
      nativeAvailable &&
      connected &&
      Boolean(selectedUserId) &&
      detailsUserId === selectedUserId,
    staleTime: 5 * 60_000,
    retry: 1,
  });
  const headerIdentityDetails = useMemo<HeaderIdentityDetail[]>(() => {
    if (!selectedDialog) return [];
    const profile = userDetailsQuery.data;
    const details: HeaderIdentityDetail[] = [
      { label: t("用户 ID"), value: selectedDialog.user.userId },
    ];
    const addDetail = (
      label: string,
      value: string | number | null | undefined,
      options?: Pick<HeaderIdentityDetail, "expandable" | "icon">,
    ) => {
      if (value === null || value === undefined || value === "") return;
      details.push({ ...options, label, value: String(value) });
    };
    const addBadgeDetail = (
      label: string,
      values: string[],
      icon?: HeaderIdentityDetail["icon"],
    ) => {
      if (values.length === 0) return;
      details.push({
        icon,
        label,
        value: (
          <Flex
            gap="1"
            wrap="wrap"
            className="w-full min-w-0 max-w-full overflow-hidden"
          >
            {values.map((value) => (
              <Badge
                key={value}
                color="gray"
                size="1"
                variant="soft"
                title={value}
                className="block min-w-0 max-w-full! overflow-hidden! text-ellipsis! whitespace-nowrap!"
              >
                {value}
              </Badge>
            ))}
          </Flex>
        ),
      });
    };

    if (profile) {
      details.push({
        icon: <ArrowDownLeftIcon size={16} weight="bold" />,
        label: t("对方发电"),
        value: t("{1} · {2} 笔", [formatAmount(profile.sponsoredAmount), profile.sponsoredOrderCount]),
      });
      details.push({
        icon: <ArrowUpRightIcon size={16} weight="bold" />,
        label: t("我的发电"),
        value: t("{1} · {2} 笔", [formatAmount(profile.receivedAmount), profile.receivedOrderCount]),
      });
      addBadgeDetail(
        t("对方计划"),
        profile.sponsoredPlanNames,
        <ArrowDownLeftIcon size={16} weight="bold" />,
      );
      addBadgeDetail(
        t("我的计划"),
        profile.receivedPlanNames,
        <ArrowUpRightIcon size={16} weight="bold" />,
      );
      addDetail(t("最近收到"), profile.lastSponsoredAt ? formatDateTime(profile.lastSponsoredAt) : null);
      addDetail(t("最近发出"), profile.lastReceivedAt ? formatDateTime(profile.lastReceivedAt) : null);
      addDetail(t("生日"), formatBirthday(profile.birthday));
      addDetail(
        t("类型"),
        profile.creatorType === 1
          ? t("个人")
          : profile.creatorType === 2
            ? t("组织")
            : null,
      );
      addDetail(t("分类"), profile.categoryName);
      addDetail(t("月赞助"), formatHiddenValue(profile.monthlyFans));
      addDetail(t("月收入"), formatAmount(profile.monthlyIncome));
      addDetail(t("介绍"), profile.creatorDetail, { expandable: true });
    }

    addDetail(t("私信"), selectedDialog.totalCount);
    addDetail(t("未读"), selectedDialog.unreadCount);
    addDetail(t("联系时间"), formatDateTime(selectedDialog.sentAt));
    return details;
  }, [selectedDialog, userDetailsQuery.data]);
  const userDetailsError = userDetailsQuery.isError
    ? getAfdianErrorMessage(userDetailsQuery.error, t("部分用户资料暂时无法加载"))
    : null;
  const requestSelectedUserDetails = useCallback(() => {
    setDetailsUserId(selectedUserId);
  }, [selectedUserId]);

  useLayoutEffect(() => {
    if (!conversationVisible || !selectedDialogName) {
      setHeaderIdentity(null);
      return;
    }

    setHeaderIdentity({
      avatar: selectedDialogAvatar,
      cover: userDetailsQuery.data?.cover,
      description: userDetailsQuery.data?.creatorDoing,
      details: headerIdentityDetails,
      detailsError: userDetailsError,
      detailsLoading: userDetailsQuery.isLoading,
      fallback: selectedDialogName.slice(0, 1) || t("爱"),
      isVerified: userDetailsQuery.data?.isVerified,
      name: selectedDialogName,
      onBack: isNarrow ? returnToDialogList : undefined,
      onDetailsOpen: requestSelectedUserDetails,
      profileSlug: userDetailsQuery.data?.urlSlug,
    });

    return () => setHeaderIdentity(null);
  }, [
    conversationVisible,
    isNarrow,
    headerIdentityDetails,
    selectedDialogAvatar,
    selectedDialogName,
    requestSelectedUserDetails,
    returnToDialogList,
    setHeaderIdentity,
    userDetailsError,
    userDetailsQuery.data?.cover,
    userDetailsQuery.data?.creatorDoing,
    userDetailsQuery.data?.isVerified,
    userDetailsQuery.data?.urlSlug,
    userDetailsQuery.isLoading,
  ]);
  const messagesQuery = useInfiniteQuery({
    queryKey: ["afdian", "messages", selectedUserId],
    queryFn: ({ pageParam }) =>
      getAfdianMessages({
        userId: selectedUserId,
        messageType: pageParam ? "old" : "new",
        messageId: pageParam,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) =>
      lastPage.hasMore ? lastPage.oldestMessageId ?? undefined : undefined,
    enabled: nativeAvailable && connected && Boolean(selectedUserId),
    staleTime: 10_000,
    retry: 1,
  });
  useAfdianSessionDropPrompt(dialogsQuery.error, dialogsQuery.isError);
  useAfdianSessionDropPrompt(messagesQuery.error, messagesQuery.isError);
  const messages = useMemo(() => {
    const unique = new Map<string, AfdianMessage>();
    for (const item of messagesQuery.data?.pages.flatMap((page) => page.items) ?? []) {
      unique.set(item.id, item);
    }
    return [...unique.values()].sort((left, right) => {
      const leftTime = left.sentAt ? new Date(left.sentAt).getTime() : 0;
      const rightTime = right.sentAt ? new Date(right.sentAt).getTime() : 0;
      return leftTime - rightTime;
    });
  }, [messagesQuery.data]);
  const { redemptionOrderIds, hiddenRedemptionNoticeIds } = useMemo(() => {
    const orderIds = new Set<string>();
    const noticeIds = new Set<string>();
    const orders = messages.filter((message) => message.messageType === 2);

    messages.forEach((message) => {
      if (
        typeof message.content !== "string" ||
        !message.content.includes("来自兑换码")
      ) {
        return;
      }

      const matchedOrders = orders.filter((order) =>
        matchesRedemptionNotice(order.content, message.content as string),
      );
      if (matchedOrders.length === 0) return;

      noticeIds.add(message.id);
      matchedOrders.forEach((order) => orderIds.add(order.id));
    });

    return {
      redemptionOrderIds: orderIds,
      hiddenRedemptionNoticeIds: noticeIds,
    };
  }, [messages]);
  const visibleMessages = useMemo(
    () =>
      messages.filter(
        (message) => !hiddenRedemptionNoticeIds.has(message.id),
      ),
    [hiddenRedemptionNoticeIds, messages],
  );
  const workspaceRef = useRef<HTMLDivElement>(null);
  const messagesViewportRef =
    useRef<OverlayScrollbarsComponentRef<"div">>(null);
  const shouldScrollToBottomRef = useRef(true);
  const messageScrollEvents = useMemo<EventListeners>(
    () => ({
      initialized: (instance) => {
        if (!shouldScrollToBottomRef.current) return;
        const viewport = instance.elements().scrollOffsetElement;
        viewport.scrollTop = viewport.scrollHeight;
        shouldScrollToBottomRef.current = false;
      },
    }),
    [],
  );
  const [sidebarWidth, setSidebarWidth] = useState(getStoredSidebarWidth);
  const [isResizing, setIsResizing] = useState(false);
  const [draft, setDraft] = useState("");
  const [sendError, setSendError] = useState("");
  const [isSending, setIsSending] = useState(false);
  const sendingRef = useRef(false);
  const selectedUserIdRef = useRef(selectedUserId);
  const [activationCodeRecipient, setActivationCodeRecipient] =
    useState<AfdianDialogUser | null>(null);
  const [activationCodeDraft, setActivationCodeDraft] =
    useState<ActivationCodeDraft | null>(null);
  const [composerHeight, setComposerHeight] = useState(76);
  const [sendShortcut, setSendShortcut] = useState<SendShortcut>(
    getStoredSendShortcut,
  );
  const compactSidebar = !isDesktop && !isNarrow && sidebarWidth < SIDEBAR_COMPACT_WIDTH;

  useEffect(() => {
    setSidebarWidth((value) => clampSidebarWidth(value));
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        SIDEBAR_WIDTH_STORAGE_KEY,
        String(sidebarWidth),
      );
    } catch {
      return;
    }
  }, [sidebarWidth]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SEND_SHORTCUT_STORAGE_KEY, sendShortcut);
    } catch {
      return;
    }
  }, [sendShortcut]);

  useEffect(() => {
    selectedUserIdRef.current = selectedUserId;
    setDraft("");
    setSendError("");
    shouldScrollToBottomRef.current = true;
  }, [selectedUserId]);

  useEffect(() => {
    if (
      !selectedUserId ||
      messagesQuery.isLoading ||
      messagesQuery.isError ||
      messages.length === 0 ||
      !shouldScrollToBottomRef.current
    ) {
      return;
    }
    let frame = 0;
    let attempts = 0;
    const scrollToBottom = () => {
      const viewport = messagesViewportRef.current
        ?.osInstance()
        ?.elements().scrollOffsetElement;
      if (!viewport) {
        attempts += 1;
        if (attempts < 30) frame = requestAnimationFrame(scrollToBottom);
        return;
      }
      viewport.scrollTop = viewport.scrollHeight;
      shouldScrollToBottomRef.current = false;
    };
    frame = requestAnimationFrame(scrollToBottom);
    return () => cancelAnimationFrame(frame);
  }, [
    messages.length,
    messagesQuery.isError,
    messagesQuery.isLoading,
    selectedUserId,
  ]);

  useEffect(() => {
    if (!isAiReplyGenerating) return;

    let frame = 0;
    let attempts = 0;
    const scrollToTypingIndicator = () => {
      const viewport = messagesViewportRef.current
        ?.osInstance()
        ?.elements().scrollOffsetElement;
      if (!viewport) {
        attempts += 1;
        if (attempts < 30) frame = requestAnimationFrame(scrollToTypingIndicator);
        return;
      }
      viewport.scrollTop = viewport.scrollHeight;
    };
    frame = requestAnimationFrame(scrollToTypingIndicator);
    return () => cancelAnimationFrame(frame);
  }, [isAiReplyGenerating, selectedUserId]);

  const sendMessageToUser = async (userId: string, content: string) => {
    if (sendingRef.current) throw new Error(t("消息正在发送，请稍后再试"));
    sendingRef.current = true;
    setIsSending(true);
    try {
      const sentMessage = await sendAfdianMessage({
        userId,
        content,
      });
      queryClient.setQueryData<{
        pages: AfdianMessagePage[];
        pageParams: unknown[];
      }>(["afdian", "messages", userId], (current) => {
        if (!current || current.pages.length === 0) return current;
        const firstPage = current.pages[0];
        const items = firstPage.items.some((item) => item.id === sentMessage.id)
          ? firstPage.items.map((item) =>
              item.id === sentMessage.id ? sentMessage : item,
            )
          : [...firstPage.items, sentMessage];
        return {
          ...current,
          pages: [{ ...firstPage, items }, ...current.pages.slice(1)],
        };
      });
      void queryClient.invalidateQueries({
        queryKey: AFDIAN_DIALOGS_QUERY_KEY,
      });
      void queryClient.invalidateQueries({
        queryKey: ["afdian", "messages", userId],
      });
      if (selectedUserIdRef.current === userId) {
        shouldScrollToBottomRef.current = true;
        requestAnimationFrame(() => {
          if (selectedUserIdRef.current !== userId) return;
          const viewport = messagesViewportRef.current
            ?.osInstance()
            ?.elements().scrollOffsetElement;
          if (viewport) viewport.scrollTop = viewport.scrollHeight;
        });
      }
    } catch (error) {
      if (isAfdianLoginRequiredError(error)) {
        void notifyAfdianSessionDropped(queryClient);
      }
      throw error;
    } finally {
      sendingRef.current = false;
      setIsSending(false);
    }
  };

  const handleSend = async () => {
    const content = draft.trim();
    const userId = selectedUserId;
    if (!content || !userId || sendingRef.current) return;
    setSendError("");
    try {
      await sendMessageToUser(userId, content);
      if (selectedUserIdRef.current === userId) setDraft("");
    } catch (error) {
      if (selectedUserIdRef.current === userId) {
        setSendError(getAfdianErrorMessage(error, t("消息发送失败")));
      }
    }
  };

  const closeActivationCodeDialog = () => {
    setActivationCodeRecipient(null);
    setActivationCodeDraft(null);
  };

  const handleResizePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setIsResizing(true);
  };

  const handleResizePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!isResizing) return;
    const workspace = workspaceRef.current;
    if (!workspace) return;
    const nextWidth = event.clientX - workspace.getBoundingClientRect().left;
    setSidebarWidth(clampSidebarWidth(nextWidth));
  };

  const handleResizePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setIsResizing(false);
  };

  const handleDialogScroll = (target: HTMLElement) => {
    if (
      (!compactSidebar && !isNarrow) ||
      !dialogsQuery.hasNextPage ||
      dialogsQuery.isFetchingNextPage
    ) {
      return;
    }
    if (target.scrollHeight - target.scrollTop - target.clientHeight < 80) {
      void dialogsQuery.fetchNextPage();
    }
  };

  const selectDialog = (userId: string) => {
    setSelectedUserId(userId);
    setSearchParams({ userId }, { replace: true });
    if (isNarrow) setNarrowPane("conversation");
  };

  if (!nativeAvailable) {
    return (
      <Page>
        <div className="flex flex-col gap-4 px-3 pb-8 pt-[calc(var(--afdian-dialog-list-top-inset)+var(--space-3))] sm:px-5">
          <div className="rounded-xl bg-nav-item px-5 py-12 text-center text-sm text-white/55">
            {t("爱发电私信仅支持客户端。")}</div>
        </div>
      </Page>
    );
  }

  if (sessionQuery.isLoading) {
    return (
      <Page>
        <div className="flex items-center justify-center px-3 pb-20 pt-[calc(var(--afdian-dialog-list-top-inset)+var(--space-9))] text-sm text-white/50 sm:px-5">
          <Spinner />
        </div>
      </Page>
    );
  }

  if (sessionQuery.isError) {
    return (
      <Page>
        <div className="flex flex-col gap-4 px-3 pb-8 pt-[calc(var(--afdian-dialog-list-top-inset)+var(--space-3))] sm:px-5">
          <div className="rounded-xl bg-nav-item px-5 py-12 text-center text-sm text-white/55">
            {getAfdianErrorMessage(sessionQuery.error, t("无法读取爱发电登录状态"))}
          </div>
        </div>
      </Page>
    );
  }

  if (!connected) {
    return (
      <Page>
        <div className="flex flex-col gap-4 px-3 pb-8 pt-[calc(var(--afdian-dialog-list-top-inset)+var(--space-3))] sm:px-5">
          <div className="flex flex-col items-center gap-3 rounded-xl bg-nav-item px-5 py-12 text-center">
            <p className="text-white/80">{t("尚未登录爱发电")}</p>
            <p className="text-sm text-white/50">{t("登录后即可查看私信对话。")}</p>
            <Button onClick={() => navigate("/settings")}>
              {t("登录爱发电")}</Button>
          </div>
        </div>
      </Page>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {dialogsQuery.isError ? (
          <div className="flex items-center justify-between px-4 pb-3 pt-[calc(var(--afdian-dialog-list-top-inset)+var(--space-3))] text-sm text-white/60">
            <span>{t("私信列表暂时无法加载")}</span>
            <Button variant="soft" onClick={() => void dialogsQuery.refetch()}>
              <ArrowClockwiseIcon size={14} />
              {t("重试")}</Button>
          </div>
        ) : dialogsQuery.isLoading ? (
          <div className="flex items-center justify-center pb-16 pt-[calc(var(--afdian-dialog-list-top-inset)+var(--space-9))] text-sm text-white/50">
            <Spinner />
          </div>
        ) : (
          <div
            ref={workspaceRef}
            className={isResizing ? "relative flex min-h-0 flex-1 select-none" : "relative flex min-h-0 flex-1"}
          >
            {!isDesktop && (
              <motion.section
                initial={false}
                animate={
                  isNarrow
                    ? { x: narrowPane === "dialogs" ? "0%" : "-100%" }
                    : { x: 0 }
                }
                transition={{ duration: 0.26, ease: NARROW_PANE_EASE }}
                aria-hidden={isNarrow && narrowPane !== "dialogs"}
                style={isNarrow ? undefined : { width: sidebarWidth }}
                className={`flex min-h-0 flex-col overflow-hidden ${isNarrow ? `absolute inset-0 w-full bg-[var(--app-background)] ${narrowPane === "dialogs" ? "" : "pointer-events-none"}` : "shrink-0"}`}
              >
                <AfdianDialogList
                  items={dialogs}
                  selectedUserId={selectedUserId}
                  onSelect={selectDialog}
                  compact={compactSidebar}
                  onScroll={handleDialogScroll}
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
              </motion.section>
            )}

            {!isDesktop && !isNarrow && (
              <div
                role="separator"
                aria-label={t("调整对话列表宽度")}
                aria-orientation="vertical"
                aria-valuemin={SIDEBAR_MIN_WIDTH}
                aria-valuemax={SIDEBAR_MAX_WIDTH}
                aria-valuenow={sidebarWidth}
                tabIndex={0}
                className="group flex w-2 shrink-0 cursor-col-resize touch-none items-stretch justify-center outline-none"
                onPointerDown={handleResizePointerDown}
                onPointerMove={handleResizePointerMove}
                onPointerUp={handleResizePointerUp}
                onPointerCancel={handleResizePointerUp}
                onKeyDown={(event) => {
                  if (event.key === "ArrowLeft") {
                    event.preventDefault();
                    setSidebarWidth((value) => clampSidebarWidth(value - 16));
                  }
                  if (event.key === "ArrowRight") {
                    event.preventDefault();
                    setSidebarWidth((value) =>
                      value < SIDEBAR_COMPACT_WIDTH
                        ? SIDEBAR_COMPACT_WIDTH
                        : clampSidebarWidth(value + 16),
                    );
                  }
                }}
              >
                <span className="my-3 w-px bg-white/10 transition-colors group-hover:bg-white/25 group-focus:bg-white/35" />
              </div>
            )}

            <motion.section
              initial={false}
              animate={
                isNarrow
                  ? { x: narrowPane === "conversation" ? "0%" : "100%" }
                  : { x: 0 }
              }
              transition={{ duration: 0.26, ease: NARROW_PANE_EASE }}
              aria-hidden={isNarrow && narrowPane !== "conversation"}
              className={`flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${isNarrow ? `absolute inset-0 z-10 bg-[var(--app-background)] ${narrowPane === "conversation" ? "" : "pointer-events-none"}` : ""}`}
            >
              <div className="relative flex min-h-0 flex-1 flex-col">
                {messagesQuery.isLoading ? (
                  <div className="flex flex-1 items-center justify-center text-sm text-white/50">
                    <Spinner />
                  </div>
                ) : messagesQuery.isError ? (
                  <div className="flex flex-1 items-center justify-center text-sm text-white/50">
                    {t("私信内容暂时无法加载")}</div>
                ) : !selectedDialog ? (
                  <div className="flex flex-1 items-center justify-center text-sm text-white/45">
                    {t("请选择一个对话")}</div>
                ) : (
                  <OverlayScrollbarsComponent
                    defer
                    ref={messagesViewportRef}
                    className="afdian-message-scroll min-h-0 flex-1"
                    style={
                      {
                        "--afdian-composer-height": `${composerHeight}px`,
                      } as CSSProperties
                    }
                    options={AUTO_HIDE_SCROLLBAR_OPTIONS}
                    events={messageScrollEvents}
                  >
                    <div className={`flex min-h-full flex-col px-4 pb-[calc(var(--afdian-composer-height)+1rem)] ${conversationVisible ? "pt-[var(--afdian-page-header-content-inset)]" : ""}`}>
                      {messagesQuery.hasNextPage && (
                        <Button
                          variant="ghost"
                          className="my-2 flex shrink-0 self-center"
                          disabled={messagesQuery.isFetchingNextPage}
                          onClick={() => void messagesQuery.fetchNextPage()}
                        >
                          {messagesQuery.isFetchingNextPage ? <Spinner size="1" /> : t("加载更早消息")}
                        </Button>
                      )}
                      <div className="mt-auto flex flex-col gap-3 px-1 py-4 sm:px-3">
                        {visibleMessages.map((message) => (
                          <MessageBubble
                            key={message.id}
                            message={message}
                            avatar={selectedDialog.user.avatar}
                            fallback={selectedDialog.user.name.slice(0, 1) || t("爱")}
                            usedRedemptionCode={redemptionOrderIds.has(message.id)}
                          />
                        ))}
                        <IMessageTypingIndicator
                          typing={isAiReplyGenerating}
                          label={t("AI 正在为 {1} 生成回复", [selectedDialog.user.name])}
                        />
                        {visibleMessages.length === 0 && !isAiReplyGenerating && (
                          <div className="flex flex-1 items-center justify-center text-sm text-white/45">
                            {t("暂无消息内容")}</div>
                        )}
                      </div>
                    </div>
                  </OverlayScrollbarsComponent>
                )}

                {selectedDialog && !messagesQuery.isLoading && (
                  <MessageComposer
                    value={draft}
                    error={sendError}
                    sending={isSending}
                    disabled={!draft.trim()}
                    sendShortcut={sendShortcut}
                    onSendShortcutChange={setSendShortcut}
                    onHeightChange={setComposerHeight}
                    onChange={(value) => {
                      setDraft(value);
                      if (sendError) setSendError("");
                    }}
                    onSend={() => void handleSend()}
                    canSendActivationCode={canSendActivationCode}
                    onSendActivationCode={() => {
                      if (!canSendActivationCode || sendingRef.current) return;
                      setActivationCodeRecipient({ ...selectedDialog.user });
                      setActivationCodeDraft(null);
                    }}
                  />
                )}
              </div>
            </motion.section>
          </div>
        )}
      </div>
      {activationCodeRecipient && (
        <ActivationCodeDialog
          recipient={activationCodeRecipient}
          draft={activationCodeDraft}
          sending={isSending}
          connected={connected}
          onDraftChange={setActivationCodeDraft}
          onClose={closeActivationCodeDialog}
          onSend={sendMessageToUser}
        />
      )}
    </div>
  );
}
