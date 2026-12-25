import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowClockwiseIcon,
  CheckCircleIcon,
  CopyIcon,
  DeviceMobileIcon,
  FileArchiveIcon,
  ImageIcon,
  LockSimpleIcon,
  PaperPlaneRightIcon,
  TagIcon,
  UserCheckIcon,
  XIcon,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import { Button, IconButton, Spinner, Tooltip } from "~/components/ScaleAwareThemes";
import {
  AdminPage,
  Panel,
  formatDateTime,
  inputClass,
  textareaClass,
} from "~/components/admin/AdminPage";
import { TicketAttachmentsViewer } from "~/components/admin/TicketBundleViewer";
import { useCcI18n } from "~/i18n/core";
import { useAccountState } from "~/logic/account/store";
import { pickFiles } from "~/logic/publish/file-picker";
import {
  AdminTicketsApi,
  type AdminTicketDetailResponse,
  type AdminTicketStats,
  type AdminTicketSummary,
  type TicketCategory,
  type TicketPriority,
  type TicketStatus,
} from "~/api/astrobox/tickets";

const STATUS_LABELS: Record<TicketStatus, string> = {
  open: "待处理",
  in_progress: "处理中",
  waiting_user: "待用户补充",
  resolved: "已解决",
  closed: "已关闭",
};

const STATUS_TONES: Record<TicketStatus, string> = {
  open: "bg-amber-500/15 text-amber-100",
  in_progress: "bg-sky-500/15 text-sky-100",
  waiting_user: "bg-purple-500/15 text-purple-100",
  resolved: "bg-emerald-500/15 text-emerald-100",
  closed: "bg-white/10 text-white/60",
};

const PRIORITY_LABELS: Record<TicketPriority, string> = {
  low: "低",
  normal: "普通",
  high: "高",
  urgent: "紧急",
};

const PRIORITY_TONES: Record<TicketPriority, string> = {
  low: "bg-white/10 text-white/65",
  normal: "bg-white/10 text-white/80",
  high: "bg-orange-500/20 text-orange-200",
  urgent: "bg-red-500/20 text-red-200",
};

const CATEGORY_LABELS: Record<TicketCategory, string> = {
  bug: "功能异常",
  device: "设备连接",
  account: "账号问题",
  order: "订单与赞助",
  resource: "资源与插件",
  suggestion: "建议反馈",
  other: "其他",
};

const QUICK_REPLIES = [
  {
    label: "请补充复现录屏/日志",
    body: "你好，我们已收到工单。为了更快定位问题，请补充复现步骤或录制一段短视频，并勾选附带应用日志回复此工单。",
  },
  {
    label: "已定位将在下版本修复",
    body: "感谢反馈！我们已根据你提交的日志与信息定位到该问题，修复将在下一个版本中发布。",
  },
  {
    label: "请尝试更新至最新版本",
    body: "请先将 AstroBox 更新至最新版本并重启设备后再试一次，如果问题仍然存在请随时在此回复。",
  },
];

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function decodeJwtUserId(token?: string | null) {
  if (!token) return "";
  try {
    const parts = token.split(".");
    if (parts.length < 2) return "";
    const base64 = parts[1]!.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const payload = JSON.parse(atob(padded)) as { id?: unknown; sub?: unknown };
    if (typeof payload.id === "string") return payload.id;
    if (typeof payload.sub === "string") return payload.sub;
    return "";
  } catch {
    return "";
  }
}

export default function AdminTicketsPage() {
  const { t } = useCcI18n();
  const accountState = useAccountState();
  const myUserId = useMemo(
    () => decodeJwtUserId(accountState.astrobox?.token),
    [accountState.astrobox?.token],
  );

  // 列表筛选状态
  const [statusFilter, setStatusFilter] = useState<TicketStatus | "active" | "">("active");
  const [categoryFilter, setCategoryFilter] = useState<TicketCategory | "">("");
  const [priorityFilter, setPriorityFilter] = useState<TicketPriority | "">("");
  const [assigneeFilter, setAssigneeFilter] = useState<string>("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [page, setPage] = useState(1);

  const [tickets, setTickets] = useState<AdminTicketSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<AdminTicketStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  // 详情状态
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminTicketDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // 编辑工单元信息
  const [savingMeta, setSavingMeta] = useState(false);
  const [tagsDraft, setTagsDraft] = useState("");
  const [resolutionDraft, setResolutionDraft] = useState("");

  // 回复表单
  const [replyMode, setReplyMode] = useState<"public" | "internal">("public");
  const [replyBody, setReplyBody] = useState("");
  const [replyNextStatus, setReplyNextStatus] = useState<TicketStatus | "">("");
  const [replyFiles, setReplyFiles] = useState<File[]>([]);
  const [sendingReply, setSendingReply] = useState(false);

  const loadList = useCallback(
    async (overrides?: {
      page?: number;
      status?: TicketStatus | "active" | "";
      assigneeId?: string;
      unreadOnly?: boolean;
    }) => {
      const nextPage = overrides?.page ?? page;
      const nextStatus = overrides?.status !== undefined ? overrides.status : statusFilter;
      const nextAssignee = overrides?.assigneeId !== undefined ? overrides.assigneeId : assigneeFilter;
      const nextUnread = overrides?.unreadOnly !== undefined ? overrides.unreadOnly : unreadOnly;

      setLoading(true);
      setError("");
      try {
        const res = await AdminTicketsApi.list({
          status: nextStatus || undefined,
          category: categoryFilter || undefined,
          priority: priorityFilter || undefined,
          assigneeId: nextAssignee || undefined,
          unreadOnly: nextUnread,
          q: keyword,
          page: nextPage,
          pageSize: 30,
        });
        setTickets(res.items);
        setTotal(res.total);
        setStats(res.stats);
        setPage(res.page);
      } catch (err) {
        setError(getErrorMessage(err));
      } finally {
        setLoading(false);
      }
    },
    [assigneeFilter, categoryFilter, keyword, page, priorityFilter, statusFilter, unreadOnly],
  );

  const loadDetail = useCallback(async (ticketId: string) => {
    setDetailLoading(true);
    try {
      const res = await AdminTicketsApi.get(ticketId);
      setDetail(res);
      setTagsDraft(res.ticket.tags.join(", "));
      setResolutionDraft(res.ticket.resolutionNote || "");
      // 同步更新列表里的未读状态
      setTickets((prev) =>
        prev.map((item) =>
          item.id === ticketId ? { ...item, unread: false, staffUnread: false } : item,
        ),
      );
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadList({ page: 1 });
  }, []);

  useEffect(() => {
    if (selectedId) {
      void loadDetail(selectedId);
    } else {
      setDetail(null);
    }
  }, [selectedId, loadDetail]);

  const syncTicketInList = (updated: AdminTicketSummary) => {
    setTickets((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
  };

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t("已复制"));
    } catch {
      toast.error(t("复制失败"));
    }
  };

  const handleClaim = async () => {
    if (!detail) return;
    setSavingMeta(true);
    try {
      const res = await AdminTicketsApi.claim(detail.ticket.id);
      setDetail((cur) =>
        cur
          ? {
              ticket: res.ticket,
              messages: res.systemMessage
                ? [...cur.messages, res.systemMessage]
                : cur.messages,
            }
          : cur,
      );
      syncTicketInList(res.ticket);
      toast.success(t("已认领工单"));
      void loadList();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSavingMeta(false);
    }
  };

  const handleUpdateMeta = async (patch: {
    status?: TicketStatus;
    priority?: TicketPriority;
    assigneeId?: string | null;
    tags?: string[];
    resolutionNote?: string;
    notifyUser?: boolean;
  }) => {
    if (!detail) return;
    setSavingMeta(true);
    try {
      const res = await AdminTicketsApi.update(detail.ticket.id, patch);
      setDetail((cur) =>
        cur
          ? {
              ticket: res.ticket,
              messages: res.systemMessage
                ? [...cur.messages, res.systemMessage]
                : cur.messages,
            }
          : cur,
      );
      setTagsDraft(res.ticket.tags.join(", "));
      setResolutionDraft(res.ticket.resolutionNote || "");
      syncTicketInList(res.ticket);
      toast.success(t("工单已更新"));
      void loadList();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSavingMeta(false);
    }
  };

  const handlePickReplyImages = async () => {
    const picked = await pickFiles({
      multiple: true,
      accept: "png,jpg,jpeg,webp,gif",
      title: t("选择回复附图"),
    });
    if (picked.length > 0) {
      setReplyFiles((prev) => [...prev, ...picked].slice(0, 6));
    }
  };

  const handleSendReply = async () => {
    if (!detail || sendingReply) return;
    if (!replyBody.trim() && replyFiles.length === 0) return;

    setSendingReply(true);
    try {
      const uploadedIds: string[] = [];
      for (const file of replyFiles) {
        const uploaded = await AdminTicketsApi.uploadImage(file);
        uploadedIds.push(uploaded.id);
      }

      const res = await AdminTicketsApi.reply(detail.ticket.id, {
        body: replyBody.trim(),
        attachments: uploadedIds,
        internalNote: replyMode === "internal",
        nextStatus:
          replyMode === "public" && replyNextStatus ? replyNextStatus : undefined,
        notifyUser: replyMode === "public",
      });

      setDetail((cur) =>
        cur
          ? {
              ticket: res.ticket,
              messages: [...cur.messages, res.message],
            }
          : cur,
      );
      syncTicketInList(res.ticket);
      setReplyBody("");
      setReplyFiles([]);
      setReplyNextStatus("");
      toast.success(replyMode === "internal" ? t("已添加内部备注") : t("已回复用户"));
      void loadList();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSendingReply(false);
    }
  };

  const activeTicket = detail?.ticket ?? null;
  const totalPages = Math.max(1, Math.ceil(total / 30));

  const statCards = useMemo(() => {
    if (!stats) return [];
    return [
      {
        key: "active",
        label: t("活跃工单"),
        value: stats.active,
        active: statusFilter === "active" && !unreadOnly && !assigneeFilter,
        onClick: () => {
          setStatusFilter("active");
          setUnreadOnly(false);
          setAssigneeFilter("");
          void loadList({ page: 1, status: "active", unreadOnly: false, assigneeId: "" });
        },
      },
      {
        key: "open",
        label: t("待处理"),
        value: stats.byStatus.open,
        tone: "text-amber-200",
        active: statusFilter === "open",
        onClick: () => {
          setStatusFilter("open");
          setUnreadOnly(false);
          void loadList({ page: 1, status: "open", unreadOnly: false });
        },
      },
      {
        key: "unread",
        label: t("未读消息"),
        value: stats.unread,
        tone: "text-sky-200",
        active: unreadOnly,
        onClick: () => {
          setStatusFilter("");
          setUnreadOnly(true);
          void loadList({ page: 1, status: "", unreadOnly: true });
        },
      },
      {
        key: "mine",
        label: t("指派给我"),
        value: stats.assignedToMe,
        tone: "text-purple-200",
        active: assigneeFilter === "me",
        onClick: () => {
          setStatusFilter("active");
          setAssigneeFilter("me");
          setUnreadOnly(false);
          void loadList({ page: 1, status: "active", assigneeId: "me", unreadOnly: false });
        },
      },
      {
        key: "resolved",
        label: t("已解决"),
        value: stats.byStatus.resolved,
        tone: "text-emerald-200",
        active: statusFilter === "resolved",
        onClick: () => {
          setStatusFilter("resolved");
          setUnreadOnly(false);
          void loadList({ page: 1, status: "resolved", unreadOnly: false });
        },
      },
    ];
  }, [assigneeFilter, loadList, stats, statusFilter, t, unreadOnly]);

  return (
    <AdminPage
      title={t("工单管理")}
      description={t("处理用户提交的问题工单，在线查看诊断包内的截图、视频与脱敏日志，回复将通过站内信与系统推送送达用户。")}
      loading={loading && tickets.length === 0 && !stats}
      error={error}
      onRetry={() => void loadList()}
    >
      {/* 顶部统计概览 */}
      {statCards.length > 0 && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {statCards.map((card) => (
            <button
              key={card.key}
              type="button"
              onClick={card.onClick}
              className={`flex flex-col gap-1 rounded-2xl border px-3.5 py-2.5 text-left transition ${
                card.active
                  ? "border-white/30 bg-white/[0.08]"
                  : "border-white/10 bg-nav-item hover:border-white/20"
              }`}
            >
              <span className="text-xs text-white/55">{card.label}</span>
              <span className={`text-xl font-semibold ${card.tone ?? "text-white"}`}>
                {card.value}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* 筛选栏 */}
      <Panel
        title={t("工单队列 ({1})", [total])}
        action={
          <Button size="1" variant="soft" onClick={() => void loadList()} disabled={loading}>
            <ArrowClockwiseIcon size={14} />
            {t("刷新")}
          </Button>
        }
      >
        <div className="grid grid-cols-[repeat(auto-fit,minmax(145px,1fr))] gap-2">
          <select
            className={inputClass}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as TicketStatus | "active" | "")}
          >
            <option value="active">{t("活跃工单")}</option>
            <option value="">{t("全部状态")}</option>
            {(Object.keys(STATUS_LABELS) as TicketStatus[]).map((st) => (
              <option key={st} value={st}>
                {t(STATUS_LABELS[st])}
              </option>
            ))}
          </select>

          <select
            className={inputClass}
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as TicketCategory | "")}
          >
            <option value="">{t("全部分类")}</option>
            {(Object.keys(CATEGORY_LABELS) as TicketCategory[]).map((cat) => (
              <option key={cat} value={cat}>
                {t(CATEGORY_LABELS[cat])}
              </option>
            ))}
          </select>

          <select
            className={inputClass}
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value as TicketPriority | "")}
          >
            <option value="">{t("全部优先级")}</option>
            {(Object.keys(PRIORITY_LABELS) as TicketPriority[]).map((pri) => (
              <option key={pri} value={pri}>
                {t(PRIORITY_LABELS[pri])}
              </option>
            ))}
          </select>

          <select
            className={inputClass}
            value={assigneeFilter}
            onChange={(e) => setAssigneeFilter(e.target.value)}
          >
            <option value="">{t("全部负责人")}</option>
            <option value="me">{t("指派给我")}</option>
            <option value="unassigned">{t("未认领")}</option>
          </select>

          <input
            className={inputClass}
            placeholder={t("搜索工单号 / 标题 / userId")}
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void loadList({ page: 1 });
            }}
          />

          <div className="flex items-center gap-2">
            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-white/75">
              <input
                type="checkbox"
                checked={unreadOnly}
                onChange={(e) => setUnreadOnly(e.target.checked)}
              />
              <span>{t("仅未读")}</span>
            </label>
            <Button className="ml-auto" onClick={() => void loadList({ page: 1 })} disabled={loading}>
              {t("查询")}
            </Button>
          </div>
        </div>
      </Panel>

      {/* 双栏主工作台 */}
      <div className="grid gap-4 lg:grid-cols-[360px_minmax(0,1fr)]">
        {/* 左侧工单列表 */}
        <section className="flex flex-col gap-2 rounded-2xl border border-white/10 bg-nav-item p-3">
          {tickets.length === 0 ? (
            <div className="py-12 text-center text-sm text-white/45">
              {loading ? t("加载中...") : t("当前筛选下暂无工单")}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {tickets.map((item) => {
                const selected = item.id === selectedId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    className={`flex w-full flex-col gap-1.5 rounded-xl border px-3 py-2.5 text-left transition ${
                      selected
                        ? "border-sky-400/50 bg-sky-500/10"
                        : "border-white/10 bg-black/20 hover:border-white/20 hover:bg-white/[0.04]"
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      {item.staffUnread && (
                        <span className="size-2 shrink-0 rounded-full bg-sky-400" />
                      )}
                      <span className="font-mono-sarasa text-[11px] text-white/55">
                        {item.ticketNo}
                      </span>
                      <span className={`rounded-full px-1.5 py-0.5 text-[10px] ${STATUS_TONES[item.status]}`}>
                        {t(STATUS_LABELS[item.status])}
                      </span>
                      {item.priority !== "normal" && (
                        <span className={`rounded-full px-1.5 py-0.5 text-[10px] ${PRIORITY_TONES[item.priority]}`}>
                          {t(PRIORITY_LABELS[item.priority])}
                        </span>
                      )}
                      {item.hasBundle && (
                        <FileArchiveIcon size={12} className="ml-auto text-sky-300" />
                      )}
                    </div>

                    <p className="truncate text-sm font-medium text-white">{item.title}</p>

                    <p className="line-clamp-1 text-xs text-white/55">
                      {item.lastMessagePreview || t("(仅附件)")}
                    </p>

                    <div className="flex items-center justify-between gap-2 text-[11px] text-white/45">
                      <span className="truncate">
                        {item.user.displayName || item.userId} · {t(CATEGORY_LABELS[item.category])}
                      </span>
                      <span className="shrink-0">{formatDateTime(item.lastMessageAt)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {totalPages > 1 && (
            <div className="mt-2 flex items-center justify-between border-t border-white/10 pt-2 text-xs text-white/60">
              <Button
                size="1"
                variant="soft"
                disabled={page <= 1 || loading}
                onClick={() => void loadList({ page: page - 1 })}
              >
                {t("上一页")}
              </Button>
              <span>
                {page} / {totalPages}
              </span>
              <Button
                size="1"
                variant="soft"
                disabled={page >= totalPages || loading}
                onClick={() => void loadList({ page: page + 1 })}
              >
                {t("下一页")}
              </Button>
            </div>
          )}
        </section>

        {/* 右侧处理工作区 */}
        <section className="flex min-w-0 flex-col gap-3 rounded-2xl border border-white/10 bg-nav-item p-4">
          {!selectedId ? (
            <div className="grid min-h-[420px] place-items-center text-sm text-white/45">
              {t("请从左侧选择一条工单查看详情并处理")}
            </div>
          ) : detailLoading && !activeTicket ? (
            <div className="grid min-h-[420px] place-items-center">
              <Spinner />
            </div>
          ) : activeTicket ? (
            <>
              {/* 工单标题与基础信息 */}
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/10 pb-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 font-mono-sarasa text-xs text-white/60">
                      {activeTicket.ticketNo}
                      <Tooltip content={t("复制工单号")}>
                        <IconButton
                          size="1"
                          variant="ghost"
                          color="gray"
                          onClick={() => void handleCopy(activeTicket.ticketNo)}
                        >
                          <CopyIcon size={12} />
                        </IconButton>
                      </Tooltip>
                    </span>
                    <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_TONES[activeTicket.status]}`}>
                      {t(STATUS_LABELS[activeTicket.status])}
                    </span>
                    <span className={`rounded-full px-2 py-0.5 text-xs ${PRIORITY_TONES[activeTicket.priority]}`}>
                      {t("优先级")}: {t(PRIORITY_LABELS[activeTicket.priority])}
                    </span>
                    <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs text-white/75">
                      {t(CATEGORY_LABELS[activeTicket.category])}
                    </span>
                  </div>

                  <h2 className="mt-1.5 text-lg font-semibold text-white">{activeTicket.title}</h2>

                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-white/55">
                    <span className="inline-flex items-center gap-1">
                      {t("提交人")}: {activeTicket.user.displayName || activeTicket.userId}
                      <span className="font-mono-sarasa text-white/40">({activeTicket.userId})</span>
                      <IconButton
                        size="1"
                        variant="ghost"
                        color="gray"
                        onClick={() => void handleCopy(activeTicket.userId)}
                      >
                        <CopyIcon size={11} />
                      </IconButton>
                    </span>
                    <span>
                      {t("创建于")} {formatDateTime(activeTicket.createdAt)}
                    </span>
                    {activeTicket.assignee && (
                      <span>
                        {t("负责人")}: {activeTicket.assignee.displayName || activeTicket.assignee.userId}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {activeTicket.assigneeId !== myUserId && (
                    <Button size="1" variant="soft" onClick={() => void handleClaim()} disabled={savingMeta}>
                      <UserCheckIcon size={14} />
                      {t("认领给我")}
                    </Button>
                  )}
                  {activeTicket.status !== "resolved" && activeTicket.status !== "closed" && (
                    <Button
                      size="1"
                      color="green"
                      variant="soft"
                      disabled={savingMeta}
                      onClick={() =>
                        void handleUpdateMeta({
                          status: "resolved",
                          resolutionNote: resolutionDraft.trim() || undefined,
                          notifyUser: true,
                        })
                      }
                    >
                      <CheckCircleIcon size={14} />
                      {t("标记已解决")}
                    </Button>
                  )}
                </div>
              </div>

              {/* 控制条：状态 / 优先级 / 标签 / 结论 */}
              <div className="grid gap-2 rounded-xl border border-white/10 bg-black/20 p-3 sm:grid-cols-2 xl:grid-cols-4">
                <label className="flex flex-col gap-1 text-xs text-white/60">
                  <span>{t("工单状态")}</span>
                  <select
                    className={`${inputClass} min-h-8 text-xs`}
                    value={activeTicket.status}
                    disabled={savingMeta}
                    onChange={(e) =>
                      void handleUpdateMeta({
                        status: e.target.value as TicketStatus,
                        notifyUser: true,
                      })
                    }
                  >
                    {(Object.keys(STATUS_LABELS) as TicketStatus[]).map((st) => (
                      <option key={st} value={st}>
                        {t(STATUS_LABELS[st])}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-xs text-white/60">
                  <span>{t("优先级")}</span>
                  <select
                    className={`${inputClass} min-h-8 text-xs`}
                    value={activeTicket.priority}
                    disabled={savingMeta}
                    onChange={(e) =>
                      void handleUpdateMeta({ priority: e.target.value as TicketPriority })
                    }
                  >
                    {(Object.keys(PRIORITY_LABELS) as TicketPriority[]).map((pri) => (
                      <option key={pri} value={pri}>
                        {t(PRIORITY_LABELS[pri])}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-xs text-white/60">
                  <span className="flex items-center gap-1">
                    <TagIcon size={12} />
                    {t("标签 (逗号分隔)")}
                  </span>
                  <div className="flex gap-1">
                    <input
                      className={`${inputClass} min-h-8 text-xs`}
                      value={tagsDraft}
                      placeholder="ios, bluetooth"
                      onChange={(e) => setTagsDraft(e.target.value)}
                    />
                    <Button
                      size="1"
                      variant="soft"
                      disabled={savingMeta}
                      onClick={() =>
                        void handleUpdateMeta({
                          tags: tagsDraft
                            .split(/[,，\s]+/)
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                    >
                      {t("保存")}
                    </Button>
                  </div>
                </label>

                <label className="flex flex-col gap-1 text-xs text-white/60">
                  <span>{t("处理结论说明")}</span>
                  <div className="flex gap-1">
                    <input
                      className={`${inputClass} min-h-8 text-xs`}
                      value={resolutionDraft}
                      placeholder={t("可选，结单时展示给用户")}
                      onChange={(e) => setResolutionDraft(e.target.value)}
                    />
                    <Button
                      size="1"
                      variant="soft"
                      disabled={savingMeta}
                      onClick={() =>
                        void handleUpdateMeta({ resolutionNote: resolutionDraft.trim() })
                      }
                    >
                      {t("保存")}
                    </Button>
                  </div>
                </label>
              </div>

              {/* 设备与运行环境卡片 */}
              {activeTicket.device && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-xs text-white/70">
                  <span className="inline-flex items-center gap-1 font-medium text-white/85">
                    <DeviceMobileIcon size={14} className="text-sky-300" />
                    {t("环境与设备")}
                  </span>
                  {activeTicket.device.platform && (
                    <span>
                      {t("平台")}: {activeTicket.device.platform}
                    </span>
                  )}
                  {activeTicket.device.appVersion && (
                    <span>
                      AstroBox {activeTicket.device.appVersion}
                    </span>
                  )}
                  {activeTicket.device.name && (
                    <span>
                      {t("设备")}: {activeTicket.device.name}
                    </span>
                  )}
                  {activeTicket.device.model && (
                    <span>
                      {t("型号")}: {activeTicket.device.model}
                    </span>
                  )}
                  {activeTicket.device.firmware && (
                    <span>
                      {t("固件")}: {activeTicket.device.firmware}
                    </span>
                  )}
                </div>
              )}

              {/* 对话与诊断包时间线 */}
              <div className="flex max-h-[520px] flex-col gap-3 overflow-y-auto rounded-xl border border-white/10 bg-black/15 p-3">
                {detail?.messages.map((msg) => {
                  if (msg.role === "system") {
                    return (
                      <div key={msg.id} className="flex justify-center">
                        <span className="rounded-full bg-white/10 px-3 py-1 text-[11px] text-white/60">
                          {msg.body} · {formatDateTime(msg.createdAt)}
                        </span>
                      </div>
                    );
                  }

                  const isStaff = msg.role === "staff";
                  return (
                    <div
                      key={msg.id}
                      className={`rounded-xl border p-3 ${
                        msg.internalNote
                          ? "border-amber-400/35 bg-amber-500/10"
                          : isStaff
                            ? "border-sky-400/25 bg-sky-500/[0.08]"
                            : "border-white/10 bg-white/[0.03]"
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-medium text-white">
                          {msg.sender.displayName || msg.senderId}
                        </span>
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                            msg.internalNote
                              ? "bg-amber-500/25 text-amber-100"
                              : isStaff
                                ? "bg-sky-500/25 text-sky-100"
                                : "bg-white/10 text-white/70"
                          }`}
                        >
                          {msg.internalNote
                            ? t("内部备注 · 仅团队可见")
                            : isStaff
                              ? t("管理 / Mod")
                              : t("用户")}
                        </span>
                        <span className="ml-auto text-[11px] text-white/45">
                          {formatDateTime(msg.createdAt)}
                        </span>
                      </div>

                      {msg.body && (
                        <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-white/90">
                          {msg.body}
                        </p>
                      )}

                      <TicketAttachmentsViewer attachments={msg.attachments} />
                    </div>
                  );
                })}
              </div>

              {/* 回复编辑器 */}
              <div className="flex flex-col gap-2.5 rounded-xl border border-white/10 bg-black/20 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setReplyMode("public")}
                      className={`rounded-lg px-3 py-1 text-xs font-medium transition ${
                        replyMode === "public"
                          ? "bg-sky-500/25 text-sky-100"
                          : "bg-white/5 text-white/60 hover:bg-white/10"
                      }`}
                    >
                      {t("公开回复 (通知用户)")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setReplyMode("internal")}
                      className={`inline-flex items-center gap-1 rounded-lg px-3 py-1 text-xs font-medium transition ${
                        replyMode === "internal"
                          ? "bg-amber-500/25 text-amber-100"
                          : "bg-white/5 text-white/60 hover:bg-white/10"
                      }`}
                    >
                      <LockSimpleIcon size={12} />
                      {t("内部备注 (仅管理/Mod)")}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {QUICK_REPLIES.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() =>
                          setReplyBody((prev) => (prev ? `${prev}\n${preset.body}` : preset.body))
                        }
                        className="rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1 text-[11px] text-white/70 hover:bg-white/10"
                      >
                        + {t(preset.label)}
                      </button>
                    ))}
                  </div>
                </div>

                <textarea
                  className={textareaClass}
                  rows={4}
                  placeholder={
                    replyMode === "internal"
                      ? t("记录排查进度、原因分析或交接说明（用户不可见）...")
                      : t("输入要回复给用户的内容...")
                  }
                  value={replyBody}
                  disabled={sendingReply}
                  onChange={(e) => setReplyBody(e.target.value)}
                />

                {replyFiles.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {replyFiles.map((file, index) => (
                      <span
                        key={`${file.name}-${index}`}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-xs text-white/80"
                      >
                        <ImageIcon size={13} />
                        <span className="max-w-[160px] truncate">{file.name}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setReplyFiles((prev) => prev.filter((_, idx) => idx !== index))
                          }
                          className="text-white/50 hover:text-white"
                        >
                          <XIcon size={12} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="1"
                      variant="soft"
                      disabled={sendingReply}
                      onClick={() => void handlePickReplyImages()}
                    >
                      <ImageIcon size={14} />
                      {t("附带截图")}
                    </Button>

                    {replyMode === "public" && (
                      <select
                        className={`${inputClass} w-auto min-h-8 text-xs`}
                        value={replyNextStatus}
                        disabled={sendingReply}
                        onChange={(e) => setReplyNextStatus(e.target.value as TicketStatus | "")}
                      >
                        <option value="">{t("发送后保持/切为处理中")}</option>
                        <option value="waiting_user">{t("发送后切为：待用户补充")}</option>
                        <option value="resolved">{t("发送后切为：已解决")}</option>
                        <option value="closed">{t("发送后切为：已关闭")}</option>
                      </select>
                    )}
                  </div>

                  <Button
                    color={replyMode === "internal" ? "amber" : undefined}
                    disabled={sendingReply || (!replyBody.trim() && replyFiles.length === 0)}
                    onClick={() => void handleSendReply()}
                  >
                    <PaperPlaneRightIcon size={14} weight="fill" />
                    {sendingReply
                      ? t("发送中...")
                      : replyMode === "internal"
                        ? t("保存内部备注")
                        : t("发送公开回复")}
                  </Button>
                </div>
              </div>
            </>
          ) : null}
        </section>
      </div>
    </AdminPage>
  );
}
