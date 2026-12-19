import { usePublicProfile } from "~/logic/account/public-profile";

/**
 * 显示 AstroBox 账号的 displayName；解析不到时回退 username。
 * title 始终保留 username，悬停可确认具体账号。
 */
export function UserDisplayName({
  username,
  className = "",
}: {
  username: string;
  className?: string;
}) {
  const profile = usePublicProfile(username);
  return (
    <span className={className} title={username}>
      {profile.data?.displayName || username}
    </span>
  );
}
