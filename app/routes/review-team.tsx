import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Avatar, Badge, Button, Select, Tabs, TextField } from "~/components/ScaleAwareThemes";
import { MagnifyingGlassIcon, UserIcon, UserListIcon, XIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import {
  levels,
  ReviewerApi,
  type Level,
  type Member,
  type Reviewer,
} from "~/api/astrobox/reviewer";
import { AdminApi, type AdminUserSummary } from "~/api/astrobox/admin";
import { usePublicProfile } from "~/logic/account/public-profile";
import { UserDisplayName } from "~/components/UserDisplayName";
import { Panel } from "~/components/admin/AdminPage";
import Page from "~/layout/page";
import PageHeader from "~/components/page-header";
import { ReviewOperations } from "~/routes/resreview/components/ReviewOperations";
import { History } from "~/routes/resreview/components/ReviewHistory";
import { useAccountState } from "~/logic/account/store";
import { useCcI18n } from "~/i18n/core";

/** 成员 id → 显示名；找不到时展示兜底文字（历史成员 / 生产初始化）。 */
function MemberRef({
  id,
  members,
  fallback,
}: {
  id: string;
  members: Member[];
  fallback: string;
}) {
  const name = members.find((x) => x.id === id)?.name;
  return name ? <UserDisplayName username={name} /> : <>{fallback}</>;
}

function useDebouncedValue<T>(value: T, delay: number) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

/** 头像 + 显示名（主）+ 用户名（辅）；资料未加载或不存在时退回用户名。 */
function UserIdentity({
  username,
  className = "",
}: {
  username: string;
  className?: string;
}) {
  const profile = usePublicProfile(username);
  const displayName = profile.data?.displayName || username;
  return (
    <span className={`inline-flex min-w-0 items-center gap-2 ${className}`}>
      <Avatar
        size="2"
        radius="full"
        src={profile.data?.avatar || undefined}
        fallback={<UserIcon size={14} />}
        className="shrink-0"
      />
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium text-white">
          {displayName}
        </span>
        <span className="block truncate text-xs text-white/45">@{username}</span>
      </span>
    </span>
  );
}


function useMembers(actor: Reviewer, enabled = true) {
  return useQuery({
    queryKey: ["reviewer-members", actor.id],
    queryFn: ReviewerApi.members,
    enabled,
    retry: false,
    staleTime: 60_000,
    gcTime: 5 * 60_000,
  });
}

function ReviewTeamTabs({ actor }: { actor: Reviewer }) {
  const { t } = useCcI18n();
  const [username, setUsername] = useState("");
  const [selectedUser, setSelectedUser] = useState<AdminUserSummary | null>(null);
  const [searchOpen, setSearchOpen] = useState(true);
  const [level, setLevel] = useState<Level>("trial");
  const [confirm, setConfirm] = useState(false);
  const members = useMembers(actor);
  const audit = useQuery({
    queryKey: ["reviewer-audit", actor.id],
    queryFn: ReviewerApi.audit,
    retry: false,
    gcTime: 0,
  });
  const save = useMutation({
    mutationFn: () => ReviewerApi.set(username.trim(), level),
    onSuccess: (result) => {
      setConfirm(false);
      setUsername("");
      setSelectedUser(null);
      setSearchOpen(true);
      setLevel("trial");
      void members.refetch();
      toast.success(
        result.invited
          ? t("邀请已生成，请对方前往 PR 审核页确认")
          : result.withdrawn
            ? t("邀请已撤回")
            : t("审核资格已更新"),
      );
    },
    onError: (e) => toast.error(e.message),
  });
  const target = members.data?.find((m) => m.name === username.trim());
  const inviting = level !== "removed" && (!target || target.level === "removed");
  const debouncedUsername = useDebouncedValue(username.trim(), 300);
  const userSearch = useQuery({
    queryKey: ["admin", "users", "review-team-picker", debouncedUsername],
    queryFn: () => AdminApi.users.list({ search: debouncedUsername, limit: 8 }),
    enabled: !!debouncedUsername && !selectedUser && searchOpen,
    retry: false,
    staleTime: 60_000,
  });
  const candidates = userSearch.data?.items ?? [];
  // /admin/users 需要后台角色；Leader 没有该角色时退回公开资料，仍可核对用户名。
  const preview = usePublicProfile(debouncedUsername, userSearch.isError);
  const previewProfile =
    !selectedUser && userSearch.isError && username.trim() === debouncedUsername
      ? preview.data
      : undefined;
  const actionKind = confirm
    ? "confirm"
    : inviting
      ? "invite"
      : target?.invitation
        ? "withdraw"
        : "adjust";
  const pickUser = (user: AdminUserSummary) => {
    setSelectedUser(user);
    setUsername(user.username);
    setSearchOpen(false);
    setConfirm(false);
  };
  const clearUser = () => {
    setSelectedUser(null);
    setUsername("");
    setSearchOpen(true);
    setConfirm(false);
  };

  return (
    <Tabs.Root defaultValue="members">
      <Tabs.List>
        <Tabs.Trigger value="members">{t("成员")}</Tabs.Trigger>
        <Tabs.Trigger value="ops">{t("统计与追溯")}</Tabs.Trigger>
        <Tabs.Trigger value="audit">{t("最近操作")}</Tabs.Trigger>
      </Tabs.List>
      <Tabs.Content value="members">
        <div className="mt-4 flex flex-col gap-3">
          <p className="text-sm text-white/60">
            {t("新成员须在 PR 审核页接受邀请。已有成员的等级变更立即生效，只有 Core Dev 可以管理 Leader。")}
          </p>
          <div className="flex flex-col gap-2 rounded-xl border border-white/10 bg-black/15 p-3">
            <span className="text-sm font-medium text-white">{t("邀请或调整成员")}</span>
            {selectedUser ? (
              <div className="flex min-w-0 items-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1.5">
                <Avatar
                  size="2"
                  radius="full"
                  src={selectedUser.avatar || undefined}
                  fallback={<UserIcon size={14} />}
                  className="shrink-0"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-white">
                    {selectedUser.displayName || selectedUser.username}
                  </span>
                  <span className="block truncate text-xs text-white/45">
                    @{selectedUser.username} · {selectedUser.userId}
                  </span>
                </span>
                <button
                  type="button"
                  aria-label={t("清除已选用户")}
                  onClick={clearUser}
                  className="grid size-7 shrink-0 place-items-center rounded-full text-white/45 transition hover:bg-white/10 hover:text-white"
                >
                  <XIcon size={13} weight="bold" />
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                <TextField.Root
                  className="w-full min-w-0 placeholder:text-white/35"
                  placeholder={t("搜索昵称 / 用户名 / 邮箱 / userId")}
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value);
                    setSearchOpen(true);
                    setConfirm(false);
                  }}
                >
                  <TextField.Slot>
                    <MagnifyingGlassIcon size={14} />
                  </TextField.Slot>
                </TextField.Root>
                {!!debouncedUsername && searchOpen && (
                  <div className="overflow-hidden rounded-xl border border-white/10 bg-black/20">
                    {userSearch.isFetching ? (
                      <p className="px-3 py-4 text-center text-sm text-white/50">{t("搜索中")}…</p>
                    ) : userSearch.isError ? (
                      <p className="px-3 py-3 text-xs text-white/50">
                        {t("当前账号没有用户搜索权限，请直接输入准确的 AstroBox 用户名。")}
                      </p>
                    ) : candidates.length === 0 ? (
                      <p className="px-3 py-4 text-center text-sm text-white/50">{t("没有匹配的账号")}</p>
                    ) : (
                      <div className="flex max-h-56 flex-col divide-y divide-white/5 overflow-y-auto">
                        {candidates.map((user) => (
                          <button
                            key={user.userId}
                            type="button"
                            onClick={() => pickUser(user)}
                            className="flex min-w-0 items-center gap-3 px-3 py-2 text-left transition hover:bg-white/[0.04]"
                          >
                            {user.avatar ? (
                              <img
                                src={user.avatar}
                                alt=""
                                className="size-8 shrink-0 rounded-full object-cover"
                              />
                            ) : (
                              <span className="grid size-8 shrink-0 place-items-center rounded-full bg-white/10 text-white/50">
                                <UserIcon size={14} />
                              </span>
                            )}
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-medium text-white">
                                {user.displayName || user.username || user.userId}
                              </span>
                              <span className="block truncate text-xs text-white/45">
                                {[user.username && `@${user.username}`, user.email, user.userId]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </span>
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {previewProfile && (
                  <div className="flex min-w-0 items-center gap-2 text-xs text-white/60">
                    <Avatar
                      size="1"
                      radius="full"
                      src={previewProfile.avatar || undefined}
                      fallback={<UserIcon size={11} />}
                      className="shrink-0"
                    />
                    <span className="min-w-0 truncate">
                      {previewProfile.displayName || previewProfile.username} · @{previewProfile.username}
                    </span>
                  </div>
                )}
              </div>
            )}
            <div className="flex min-w-0 items-center gap-2">
              <Select.Root
                value={level}
                onValueChange={(v) => {
                  setLevel(v as Level);
                  setConfirm(false);
                }}
              >
                <Select.Trigger className="min-w-0 flex-1 sm:flex-none" />
                <Select.Content>
                  {Object.entries(levels)
                    .filter(([k]) => k !== "leader" || actor.core)
                    .map(([k, v]) => (
                      <Select.Item key={k} value={k}>
                        {v}
                      </Select.Item>
                    ))}
                </Select.Content>
              </Select.Root>
              <Button
                className="shrink-0"
                color={actionKind === "withdraw" ? "red" : actionKind === "adjust" ? "gray" : undefined}
                variant={actionKind === "invite" || actionKind === "confirm" ? undefined : "soft"}
                disabled={
                  !username.trim() ||
                  save.isPending ||
                  members.isLoading ||
                  !!members.error ||
                  (inviting && !!target?.invitation)
                }
                onClick={() => (confirm ? save.mutate() : setConfirm(true))}
              >
                {confirm ? t("确认") : inviting ? t("发出邀请") : target?.invitation ? t("撤回邀请") : t("变更资格")}
              </Button>
            </div>
            {confirm && (
              <p className="break-all text-sm text-amber-200">
                {inviting
                  ? t("邀请 {1} 成为{2}，邀请 7 天后过期", [username.trim(), levels[level]])
                  : target?.invitation
                    ? t("撤回 {1} 的邀请", [username.trim()])
                    : t("将 {1} 的资格设为「{2}」", [username.trim(), levels[level]])}
              </p>
            )}
          </div>
          {members.error?.message}
          <div className="divide-y divide-white/10 rounded-xl border border-white/10">
            {members.isLoading && <p className="p-3 text-sm text-white/60">{t("正在加载成员…")}</p>}
            {members.data?.map((m) => (
              <div key={m.id} className="p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <UserIdentity username={m.name} className="min-w-0" />
                  <Badge>
                    {m.core
                      ? "Core Dev"
                      : m.invitation
                        ? t("待接受 · {1}", [levels[m.invitation.level]])
                        : levels[m.level]}
                  </Badge>
                  {m.invitation && (
                    <span className="text-xs text-white/60">
                      {new Date(m.invitation.expires).toLocaleString()} {t("到期")}
                    </span>
                  )}
                  {m.leaderBadge && <Badge color="green">{m.leaderBadge}</Badge>}
                  {!m.core &&
                    actor.id !== m.id &&
                    ((m.invitation?.level ?? m.level) !== "leader" || actor.core) && (
                      <Button
                        size="1"
                        variant="ghost"
                        className="ml-auto!"
                        onClick={() => {
                          setSelectedUser(null);
                          setSearchOpen(false);
                          setUsername(m.name);
                          setLevel(m.invitation ? "removed" : m.level === "removed" ? "trial" : m.level);
                          setConfirm(false);
                        }}
                      >
                        {m.invitation ? t("撤回邀请") : m.level === "removed" ? t("重新邀请") : t("调整")}
                      </Button>
                    )}
                </div>
                <p className="mt-1 text-xs text-white/60">
                  {t("仓库执行")} {m.stats.success ?? 0} · {t("被否决")} {m.stats.overruled ?? 0} · {t("投票操作")}{" "}
                  {m.stats.vote ?? 0} · {t("请求复核")} {m.stats.escalate ?? 0}
                </p>
                {(!!m.history?.length || !!m.invitations?.length) && (
                  <details className="mt-1 text-xs text-white/60">
                    <summary>{t("邀请与任职记录")}</summary>
                    {m.invitations?.map((h, i) => (
                      <div key={"i" + i}>
                        {new Date(h.at).toLocaleString()} ·{" "}
                        {
                          (
                            {
                              invite: t("发出邀请"),
                              accept: t("接受邀请"),
                              decline: t("拒绝邀请"),
                              withdraw: t("撤回邀请"),
                            } as Record<string, string>
                          )[h.action]
                        }{" "}
                        · {levels[h.level]} ·{" "}
                        <MemberRef id={h.by} members={members.data} fallback={t("历史成员")} />
                      </div>
                    ))}
                    {m.history?.map((h, i) => (
                      <div key={i}>
                        {new Date(h.at).toLocaleString()} · {levels[h.level]} ·{" "}
                        <MemberRef
                          id={h.by}
                          members={members.data}
                          fallback={h.by === "system:production-bootstrap" ? t("生产初始化") : t("历史成员")}
                        />
                      </div>
                    ))}
                  </details>
                )}
              </div>
            ))}
          </div>
        </div>
      </Tabs.Content>
      <Tabs.Content value="ops">
        <ReviewOperations actor={actor} members={members.data ?? []} />
      </Tabs.Content>
      <Tabs.Content value="audit">
        <div className="mt-4 flex flex-col gap-2">
          {audit.error?.message}
          <History items={audit.data ?? []} scrollable={false} />
        </div>
      </Tabs.Content>
    </Tabs.Root>
  );
}

function ReviewTeamGate() {
  const { t } = useCcI18n();
  const account = useAccountState();
  const me = useQuery({
    queryKey: ["reviewer-me", "review-team", account.astrobox?.username],
    queryFn: ReviewerApi.me,
    retry: false,
    refetchOnMount: "always",
    gcTime: 60_000,
  });
  const actor = me.data?.actor ?? null;

  if (me.isLoading) {
    return (
      <Panel title={t("审核组")}>
        <p className="text-sm text-white/60">{t("正在核对审核资格…")}</p>
      </Panel>
    );
  }
  if (me.error) {
    return (
      <Panel
        title={t("审核组")}
        action={
          <Button size="1" variant="soft" color="gray" onClick={() => void me.refetch()}>
            {t("重试")}
          </Button>
        }
      >
        <p className="text-sm text-amber-200">{me.error.message}</p>
      </Panel>
    );
  }
  if (!actor) {
    return (
      <Panel title={t("审核组")}>
        <p className="text-sm text-white/60">
          {t("当前账号不在审核组，请前往 PR 审核页接受邀请。")}
        </p>
      </Panel>
    );
  }
  if (actor.level !== "leader") {
    return (
      <Panel title={t("我的审核身份")}>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <UserIdentity username={actor.name} className="min-w-0" />
          <Badge>{levels[actor.level]}</Badge>
          {actor.core && <Badge color="green">Core Dev</Badge>}
        </div>
        <p className="mt-2 text-sm text-white/60">
          {t("成员管理、统计与追溯、最近操作仅对 Leader 开放；等级调整请联系 Leader。")}
        </p>
      </Panel>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <UserIdentity username={actor.name} className="min-w-0" />
        <Badge>{levels[actor.level]}</Badge>
        {actor.core && <Badge color="green">Core Dev</Badge>}
      </div>
      <ReviewTeamTabs actor={actor} />
    </div>
  );
}

export default function ReviewTeamPage() {
  const { t } = useCcI18n();
  return (
    <Page>
      <div className="flex flex-col gap-4 px-3 pb-8 pt-3 sm:px-5">
        <PageHeader
          title={t("审核组管理")}
          description={t("管理 AstroBox 资源审核组成员、审核等级、统计与操作记录。")}
          icon={<UserListIcon size={25} className="text-purple-300" />}
        />
        <ReviewTeamGate />
      </div>
    </Page>
  );
}
