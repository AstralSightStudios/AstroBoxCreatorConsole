import { sendApiRequest } from "./request";

export const levels = {
  trial: "试用审核",
  junior: "初级审核",
  regular: "普通审核",
  leader: "Leader",
  removed: "已移除",
};
export type Level = keyof typeof levels;
export interface Reviewer {
  id: string;
  name: string;
  level: Level;
  core: boolean;
}
export interface Member extends Reviewer {
  leaderBadge?: string;
  since?: string;
  stats: Record<string, number>;
  history?: { level: Level; at: string; by: string }[];
}
export type Decision = "approve" | "changes" | "reject";
export interface ReviewEvent {
  at: string;
  name: string;
  level: Level;
  sha: string;
  action: string;
  text: string;
  decision?: string;
}
export interface ReviewCase {
  kind: "manual" | "edit" | "sensitive" | "create";
  conflict: boolean;
  message?: string;
  locked: boolean;
  assigned: string;
  execute: boolean;
  poll: boolean;
  votes: { choice: string; id: string }[];
  history: ReviewEvent[];
  allowed: Decision[];
  pending?: {
    action: Decision;
    state: "waiting" | "sent" | "executing";
    due: number;
    name: string;
    mine: boolean;
  };
}
export const ReviewerApi = {
  me: () => sendApiRequest<{ actor: Reviewer | null }>("/reviewer/me", "GET"),
  overview: (prs: number[]) =>
    sendApiRequest<
      {
        pr: number;
        sha: string;
        locked: boolean;
        assigned: string;
        escalated: boolean;
        poll: boolean;
        pending: boolean;
      }[]
    >("/reviewer/overview", "POST", undefined, { prs }),
  members: () => sendApiRequest<Member[]>("/reviewer/members", "GET"),
  set: (username: string, level: Level) =>
    sendApiRequest("/reviewer/members", "POST", undefined, { username, level }),
  audit: () => sendApiRequest<(ReviewEvent & { pr: number })[]>("/reviewer/audit", "GET"),
  read: (pr: number, sha: string) => sendApiRequest<ReviewCase>(`/reviewer/pulls/${pr}?sha=${sha}`, "GET"),
  act: (pr: number, sha: string, action: string, text: string) =>
    sendApiRequest(`/reviewer/pulls/${pr}`, "POST", undefined, { sha, action, text }),
};
