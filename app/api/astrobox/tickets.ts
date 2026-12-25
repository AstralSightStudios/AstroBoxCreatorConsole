import { ASTROBOX_SERVER_CONFIG } from "~/config/abserver";
import { ApiError, sendApiRequest } from "./request";

export type TicketCategory =
  | "bug"
  | "device"
  | "account"
  | "order"
  | "resource"
  | "suggestion"
  | "other";

export type TicketPriority = "low" | "normal" | "high" | "urgent";

export type TicketStatus =
  | "open"
  | "in_progress"
  | "waiting_user"
  | "resolved"
  | "closed";

export type TicketFileKind = "bundle" | "image" | "video" | "log";
export type TicketEntryKind = "image" | "video" | "log" | "manifest" | "other";

export interface TicketUserSummary {
  userId: string;
  displayName: string;
  avatar: string;
}

export interface TicketDeviceInfo {
  name: string;
  model: string;
  firmware: string;
  deviceId: string;
  platform: string;
  osVersion: string;
  appVersion: string;
}

export interface TicketAttachmentEntry {
  path: string;
  name: string;
  kind: TicketEntryKind;
  size: number;
  contentType: string;
  url: string;
}

export interface TicketAttachment {
  id: string;
  kind: TicketFileKind;
  fileName: string;
  size: number;
  sha256: string;
  contentType: string;
  url: string;
  entries: TicketAttachmentEntry[];
}

export interface AdminTicketSummary {
  id: string;
  ticketNo: string;
  userId: string;
  user: TicketUserSummary;
  category: TicketCategory;
  priority: TicketPriority;
  status: TicketStatus;
  title: string;
  assigneeId: string | null;
  assignee: TicketUserSummary | null;
  tags: string[];
  device: TicketDeviceInfo | null;
  messageCount: number;
  lastMessageAt: string;
  lastMessagePreview: string;
  lastSenderRole: "user" | "staff";
  unread: boolean;
  userUnread: boolean;
  staffUnread: boolean;
  hasBundle: boolean;
  resolvedAt: string | null;
  resolvedBy: string | null;
  closedAt: string | null;
  closedBy: string | null;
  resolutionNote: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdminTicketMessage {
  id: string;
  ticketId: string;
  senderId: string;
  sender: TicketUserSummary;
  role: "user" | "staff" | "system";
  internalNote: boolean;
  body: string;
  attachments: TicketAttachment[];
  createdAt: string;
}

export interface AdminTicketStats {
  byStatus: Record<TicketStatus, number>;
  total: number;
  active: number;
  unread: number;
  assignedToMe: number;
}

export interface AdminTicketListResponse {
  total: number;
  page: number;
  pageSize: number;
  stats: AdminTicketStats;
  items: AdminTicketSummary[];
}

export interface AdminTicketDetailResponse {
  ticket: AdminTicketSummary;
  messages: AdminTicketMessage[];
}

export function resolveTicketUrl(
  path: string | null | undefined,
  extraQuery?: Record<string, string>,
) {
  if (!path) return "";
  const base = /^https?:\/\//.test(path)
    ? path
    : `${ASTROBOX_SERVER_CONFIG.serverUrl.replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`;
  if (!extraQuery) return base;
  const url = new URL(base);
  for (const [k, v] of Object.entries(extraQuery)) {
    url.searchParams.set(k, v);
  }
  return url.toString();
}

export function formatTicketSize(bytes: number | null | undefined) {
  const n = Number(bytes ?? 0);
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

async function sha256Hex(file: Blob) {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function buildQuery(params: Record<string, string | number | boolean | undefined>) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === "" || v === false) continue;
    sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

export const AdminTicketsApi = {
  list(params: {
    status?: TicketStatus | "active" | "";
    category?: TicketCategory | "";
    priority?: TicketPriority | "";
    assigneeId?: string;
    userId?: string;
    unreadOnly?: boolean;
    q?: string;
    page?: number;
    pageSize?: number;
  } = {}) {
    return sendApiRequest<AdminTicketListResponse>(
      `admin/tickets${buildQuery({
        status: params.status || undefined,
        category: params.category || undefined,
        priority: params.priority || undefined,
        assigneeId: params.assigneeId?.trim() || undefined,
        userId: params.userId?.trim() || undefined,
        unreadOnly: params.unreadOnly ? "true" : undefined,
        q: params.q?.trim() || undefined,
        page: params.page,
        pageSize: params.pageSize,
      })}`,
      "GET",
    );
  },

  stats() {
    return sendApiRequest<AdminTicketStats>("admin/tickets/stats", "GET");
  },

  get(ticketId: string) {
    return sendApiRequest<AdminTicketDetailResponse>(
      `admin/tickets/${encodeURIComponent(ticketId)}`,
      "GET",
    );
  },

  reply(
    ticketId: string,
    body: {
      body: string;
      attachments?: string[];
      internalNote?: boolean;
      nextStatus?: TicketStatus;
      notifyUser?: boolean;
    },
  ) {
    return sendApiRequest<{ ticket: AdminTicketSummary; message: AdminTicketMessage }>(
      `admin/tickets/${encodeURIComponent(ticketId)}/reply`,
      "POST",
      undefined,
      body,
    );
  },

  update(
    ticketId: string,
    body: {
      status?: TicketStatus;
      priority?: TicketPriority;
      assigneeId?: string | null;
      tags?: string[];
      resolutionNote?: string;
      notifyUser?: boolean;
    },
  ) {
    return sendApiRequest<{ ticket: AdminTicketSummary; systemMessage: AdminTicketMessage | null }>(
      `admin/tickets/${encodeURIComponent(ticketId)}`,
      "PATCH",
      undefined,
      body,
    );
  },

  claim(ticketId: string) {
    return sendApiRequest<{ ticket: AdminTicketSummary; systemMessage: AdminTicketMessage | null }>(
      `admin/tickets/${encodeURIComponent(ticketId)}/claim`,
      "POST",
      undefined,
      {},
    );
  },

  async uploadImage(file: File, onProgress?: (fraction: number) => void): Promise<TicketAttachment> {
    const sha256 = await sha256Hex(file);
    const init = await sendApiRequest<{ uploadId: string; chunkSize: number }>(
      "admin/tickets/upload/init",
      "POST",
      undefined,
      { kind: "image", fileName: file.name || "reply-image.png", size: file.size },
    );

    let offset = 0;
    let failures = 0;
    onProgress?.(0);
    while (offset < file.size) {
      const end = Math.min(file.size, offset + init.chunkSize);
      const chunk = file.slice(offset, end, "application/octet-stream");
      try {
        const res = await sendApiRequest<{ receivedBytes: number }>(
          `admin/tickets/upload/chunk/${init.uploadId}?offset=${offset}`,
          "PUT",
          undefined,
          chunk,
        );
        offset = res.receivedBytes;
        failures = 0;
        onProgress?.(offset / file.size);
      } catch (error) {
        const received =
          error instanceof ApiError && error.status === 409
            ? Number((error.data as { receivedBytes?: number } | undefined)?.receivedBytes)
            : Number.NaN;
        if (Number.isFinite(received)) {
          offset = received;
          continue;
        }
        failures += 1;
        if (failures > 3) throw error;
        await new Promise((resolve) => setTimeout(resolve, 600 * failures));
      }
    }

    onProgress?.(1);
    return sendApiRequest<TicketAttachment>("admin/tickets/upload/complete", "POST", undefined, {
      uploadId: init.uploadId,
      sha256,
    });
  },

  async fetchLogPreview(entryUrl: string): Promise<{ text: string; truncated: boolean }> {
    const url = resolveTicketUrl(entryUrl, { preview: "1" });
    const resp = await fetch(url);
    if (!resp.ok) {
      throw new Error(`无法加载日志文件 (HTTP ${resp.status})`);
    }
    const text = await resp.text();
    return {
      text,
      truncated: resp.headers.get("X-Truncated") === "true",
    };
  },
};
