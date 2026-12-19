import { useQuery } from "@tanstack/react-query";
import { getPublicProfile } from "~/api/astrobox/profile";

/**
 * 显示名与头像来自公开资料接口，变化很少：同一用户名在 30 分钟内直接复用，
 * 缓存保留 24 小时，跨页面/重新进入都不重复请求。
 */
export const PROFILE_STALE_TIME = 30 * 60_000;
export const PROFILE_GC_TIME = 24 * 60 * 60_000;

/** 按 username 解析公开资料；空用户名不发请求。 */
export function usePublicProfile(username: string, enabled = true) {
  const name = username.trim();
  return useQuery({
    queryKey: ["public-profile", name],
    queryFn: () => getPublicProfile({ username: name }),
    enabled: enabled && !!name,
    retry: false,
    staleTime: PROFILE_STALE_TIME,
    gcTime: PROFILE_GC_TIME,
  });
}
