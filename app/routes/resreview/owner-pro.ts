import { useQuery } from "@tanstack/react-query";
import type { VipTier } from "~/api/astrobox/admin";
import { getPublicProfile, type ProfileResourceSummary } from "~/api/astrobox/profile";
import { ApiError } from "~/api/astrobox/request";

// /account/profile resolves the exact username and computes the active tier on the server.
// The public resource IDs also provide the input for the paid/free ratio check.
type ReviewAuthor = {
  userId: string;
  displayName?: string;
  avatar: string;
  vip: VipTier;
  resources: ProfileResourceSummary[];
};

export type AuthorProStatus =
  | { state: "loading" }
  | { state: "no-auth" }
  | { state: "not-found" }
  | { state: "error"; message: string }
  | { state: "found"; user: ReviewAuthor };

export function authorLabel(name: string, status?: AuthorProStatus | null) {
  return (status?.state === "found" && status.user.displayName?.trim()) || name;
}

const inflight = new Map<string, Promise<AuthorProStatus>>();
const tiers = new Set<string>(["None", "Pro", "CreatorPlus", "CreatorPro", "TeamSeat"]);
export const authorQueryKey = ["review-assist", "author-tier"] as const;

async function findUserByUsername(target: string): Promise<AuthorProStatus> {
  try {
    const profile = await getPublicProfile({ username: target });
    if (
      profile.username !== target ||
      !profile.userId ||
      !tiers.has(profile.vip) ||
      !Array.isArray(profile.resources)
    ) {
      return { state: "error", message: "作者资料或会员档位不完整，请重新检查" };
    }
    return {
      state: "found",
      user: {
        userId: profile.userId,
        displayName: profile.displayName?.trim() || target,
        avatar: profile.avatar,
        vip: profile.vip as VipTier,
        resources: profile.resources.map((r) => ({ ...r, id: r.id.trim() })).filter((r) => r.id),
      },
    };
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return { state: "not-found" };
    return { state: "error", message: err instanceof Error ? err.message : String(err) };
  }
}

function resolveOne(name: string, token?: string): Promise<AuthorProStatus> {
  if (!token) return Promise.resolve({ state: "no-auth" });
  // Coalesce concurrent reads of the same public data, never retain errors or old tiers.
  const existing = inflight.get(name);
  if (existing) return existing;
  const pending = findUserByUsername(name).finally(() => inflight.delete(name));
  inflight.set(name, pending);
  return pending;
}

export async function resolveAuthorProStatuses(
  names: string[],
  astroboxToken?: string,
): Promise<Record<string, AuthorProStatus>> {
  const unique = Array.from(new Set(names.map((n) => n.trim()).filter(Boolean)));
  const entries = await Promise.all(
    unique.map(async (n) => {
      const result = await resolveOne(n, astroboxToken);
      return [n, result] as const;
    }),
  );
  return Object.fromEntries(entries);
}

/** 资源信息与创作历史共用作者资料，包括权益和已发布作品。 */
export function useReviewAuthors(names: string[], astroboxToken?: string) {
  const unique = Array.from(new Set(names.map((n) => n.trim()).filter(Boolean)));
  return useQuery({
    queryKey: [...authorQueryKey, !!astroboxToken, unique],
    queryFn: () => resolveAuthorProStatuses(unique, astroboxToken),
    enabled: unique.length > 0,
    gcTime: 0,
    retry: false,
  });
}

/** 是否拥有 Creator Pro 权益。Creator Plus 不计入。 */
export function hasCreatorPro(vip: VipTier): boolean {
  return vip === "CreatorPro";
}

export function vipTierLabel(vip: VipTier): string {
  switch (vip) {
    case "CreatorPro":
      return "Creator Pro";
    case "CreatorPlus":
      return "Creator Plus";
    case "Pro":
      return "Pro";
    default:
      return "无";
  }
}
