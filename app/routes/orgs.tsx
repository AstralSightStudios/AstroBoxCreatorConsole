import { useCcI18n, ccT } from "~/i18n/core";
import { Link } from "react-router";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Avatar,
  Badge,
  Button,
  Callout,
  Card,
  Checkbox,
  Dialog,
  Flex,
  Heading,
  Select,
  Spinner,
  Text,
  TextArea,
  TextField,
} from "~/components/ScaleAwareThemes";
import {
  CheckCircleIcon,
  CubeIcon,
  LockIcon,
  PencilSimpleIcon,
  PlusIcon,
  SealCheckIcon,
  TrashIcon,
  UserPlusIcon,
  UsersThreeIcon,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import PageHeader from "~/components/page-header";
import Page from "~/layout/page";
import {
  addOrganizationMember,
  assignOrganizationTeamSeat,
  bindOrganizationResource,
  createOrganization,
  dissolveOrganization,
  listMyOrganizations,
  removeOrganizationMember,
  revokeOrganizationTeamSeat,
  setActiveOrgBadge,
  setResourcePublishedByOrg,
  unbindOrganizationResource,
  updateOrganization,
  type OrganizationDetailDTO,
} from "~/api/astrobox/org";
import { getCreatorCommentsSummary } from "~/api/astrobox/interactions";
import { ApiError } from "~/api/astrobox/request";
import { respondToInvitation, editSharedInfo } from "~/api/astrobox/org";
import { hasCreatorPro } from "~/logic/account/permissions";
import { useDisplayAccount } from "~/logic/account/store";

export default function OrganizationsPage() {
  const { t } = useCcI18n();
  const queryClient = useQueryClient();
  const account = useDisplayAccount();
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [shortName, setShortName] = useState("");
  const [description, setDescription] = useState("");
  const [avatar, setAvatar] = useState("");
  const [accentColor, setAccentColor] = useState("#6366f1");

  const [editingOrg, setEditingOrg] = useState<OrganizationDetailDTO | null>(null);
  const [editName, setEditName] = useState("");
  const [editShortName, setEditShortName] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editAvatar, setEditAvatar] = useState("");
  const [editAccentColor, setEditAccentColor] = useState("#6366f1");
  const [editJoinPolicy, setEditJoinPolicy] = useState<"open" | "invite_only">("open");

  const [dissolvingOrg, setDissolvingOrg] = useState<OrganizationDetailDTO | null>(null);
  const [dissolveConfirmText, setDissolveConfirmText] = useState("");

  const [memberInputs, setMemberInputs] = useState<
    Record<string, { identity: string; title: string; role: "member" | "admin" }>
  >({});
  const [bindInputs, setBindInputs] = useState<
    Record<string, { resourceId: string; contributorIds: string[] }>
  >({});

  const orgsQuery = useQuery({
    queryKey: ["my-organizations"],
    queryFn: () => listMyOrganizations(),
  });

  const [info, setInfo] = useState<{ org: string; resourceId: string; name: string; description: string } | null>(null);
  const invitation = useMutation({
    mutationFn: ({ id, accept }: { id: string; accept: boolean }) => respondToInvitation(id, accept),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["my-organizations"] }),
    onError: err => toast.error(err.message),
  });
  const saveInfo = useMutation({
    mutationFn: ({ org, ...payload }: NonNullable<typeof info>) => editSharedInfo(org, payload),
    onSuccess: () => {
      setInfo(null);
      toast.success(t("作品信息已保存"));
      void queryClient.invalidateQueries({ queryKey: ["my-organizations"] });
    },
    onError: err => toast.error(err.message),
  });

  const resourcesQuery = useQuery({
    queryKey: ["creator-comments-summary"],
    queryFn: () => getCreatorCommentsSummary(),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      createOrganization({
        name: name.trim(),
        shortName: shortName.trim(),
        description: description.trim() || undefined,
        avatar: avatar.trim() || undefined,
        accentColor: accentColor.trim() || "#6366f1",
      }),
    onSuccess: () => {
      toast.success(t("组织已创建"));
      setCreateOpen(false);
      setName("");
      setShortName("");
      setDescription("");
      setAvatar("");
      void queryClient.invalidateQueries({ queryKey: ["my-organizations"] });
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 402) {
        toast.error(ccT("创建组织需要 CreatorPro 会员"));
        return;
      }
      if (err instanceof ApiError && err.status === 409) {
        toast.error(ccT("每人最多创建 5 个组织"));
        return;
      }
      toast.error(err instanceof Error ? err.message : ccT("创建组织失败"));
    },
  });

  const openEditDialog = (org: OrganizationDetailDTO) => {
    setEditingOrg(org);
    setEditName(org.name);
    setEditShortName(org.shortName);
    setEditDescription(org.description ?? "");
    setEditAvatar(org.avatar ?? "");
    setEditAccentColor(org.accentColor || "#6366f1");
    setEditJoinPolicy(org.joinPolicy ?? "open");
  };

  const updateMutation = useMutation({
    mutationFn: () => {
      if (!editingOrg) throw new Error(t("未选择组织"));
      return updateOrganization(editingOrg.id, {
        name: editName.trim(),
        shortName: editShortName.trim(),
        description: editDescription.trim(),
        avatar: editAvatar.trim(),
        accentColor: editAccentColor.trim() || "#6366f1",
        joinPolicy: editJoinPolicy,
      });
    },
    onSuccess: () => {
      toast.success(t("组织信息已更新"));
      setEditingOrg(null);
      void queryClient.invalidateQueries({ queryKey: ["my-organizations"] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : ccT("更新组织信息失败"));
    },
  });

  const dissolveMutation = useMutation({
    mutationFn: (orgId: string) => dissolveOrganization(orgId),
    onSuccess: () => {
      toast.success(t("组织已解散"));
      setDissolvingOrg(null);
      setDissolveConfirmText("");
      void queryClient.invalidateQueries({ queryKey: ["my-organizations"] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : ccT("解散组织失败"));
    },
  });

  const badgeMutation = useMutation({
    mutationFn: (orgId: string | null) => setActiveOrgBadge(orgId),
    onSuccess: (_, orgId) => {
      toast.success(orgId ? t("已佩戴该组织微型徽标") : t("已卸下组织微型徽标"));
      void queryClient.invalidateQueries({ queryKey: ["my-organizations"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : ccT("切换徽标失败")),
  });

  const addMemberMutation = useMutation({
    mutationFn: ({
      orgId,
      userIdOrUsername,
      role,
      title,
    }: {
      orgId: string;
      userIdOrUsername: string;
      role: "admin" | "member";
      title: string;
    }) => addOrganizationMember(orgId, { userIdOrUsername, role, title }),
    onSuccess: (_, vars) => {
      toast.success(t("已发出邀请，等待对方确认"));
      setMemberInputs((prev) => ({
        ...prev,
        [vars.orgId]: { identity: "", title: "", role: "member" },
      }));
      void queryClient.invalidateQueries({ queryKey: ["my-organizations"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : ccT("发送邀请失败")),
  });

  const removeMemberMutation = useMutation({
    mutationFn: ({ orgId, userId }: { orgId: string; userId: string }) =>
      removeOrganizationMember(orgId, userId),
    onSuccess: () => {
      toast.success(t("已移除成员"));
      void queryClient.invalidateQueries({ queryKey: ["my-organizations"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : ccT("移除失败")),
  });

  const bindResourceMutation = useMutation({
    mutationFn: ({
      orgId,
      resourceId,
      contributorIds,
    }: {
      orgId: string;
      resourceId: string;
      contributorIds: string[];
    }) => bindOrganizationResource(orgId, { resourceId, contributorIds }),
    onSuccess: (_, vars) => {
      toast.success(t("已绑定共创作品并同步至参与成员主页"));
      setBindInputs((prev) => ({
        ...prev,
        [vars.orgId]: { resourceId: "", contributorIds: [] },
      }));
      void queryClient.invalidateQueries({ queryKey: ["my-organizations"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : ccT("绑定失败")),
  });

  const unbindResourceMutation = useMutation({
    mutationFn: ({ orgId, resourceId }: { orgId: string; resourceId: string }) =>
      unbindOrganizationResource(orgId, resourceId),
    onSuccess: () => {
      toast.success(t("已解除作品共创绑定"));
      void queryClient.invalidateQueries({ queryKey: ["my-organizations"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : ccT("解绑失败")),
  });

  const assignSeatMutation = useMutation({
    mutationFn: ({ orgId, userId, durationDays = 30 }: { orgId: string; userId: string; durationDays?: number }) =>
      assignOrganizationTeamSeat(orgId, { userId, durationDays }),
    onSuccess: () => {
      toast.success(t("已为成员分配 / 续期 Team Seat（+30 天）"));
      void queryClient.invalidateQueries({ queryKey: ["my-organizations"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : ccT("分配席位失败")),
  });

  const revokeSeatMutation = useMutation({
    mutationFn: ({ orgId, userId }: { orgId: string; userId: string }) =>
      revokeOrganizationTeamSeat(orgId, userId),
    onSuccess: () => {
      toast.success(t("已回收该成员的 Team Seat"));
      void queryClient.invalidateQueries({ queryKey: ["my-organizations"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : ccT("回收席位失败")),
  });

  const publishClaimMutation = useMutation({
    mutationFn: ({ orgId, resourceId, publishedByOrg }: { orgId: string; resourceId: string; publishedByOrg: boolean }) =>
      setResourcePublishedByOrg(orgId, { resourceId, publishedByOrg }),
    onSuccess: (_, vars) => {
      toast.success(vars.publishedByOrg ? t("已切换为以组织身份发布（客户端仅显示组织名）") : t("已恢复个人署名"));
      void queryClient.invalidateQueries({ queryKey: ["my-organizations"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : ccT("更新发布主体失败")),
  });

  const orgs = orgsQuery.data?.items ?? [];
  const activeOrgBadgeId = orgsQuery.data?.activeOrgBadgeId ?? null;
  const ownedCount = orgsQuery.data?.ownedCount ?? 0;
  const maxOwned = orgsQuery.data?.maxOwned ?? 5;
  const canCreateOrg = orgsQuery.data?.canCreateOrg ?? hasCreatorPro(account.plan);
  const reachedOrgLimit = ownedCount >= maxOwned;
  const myResources = resourcesQuery.data?.resources ?? [];

  const getMemberForm = (orgId: string) =>
    memberInputs[orgId] ?? { identity: "", title: "", role: "member" as const };
  const getBindForm = (org: OrganizationDetailDTO) =>
    bindInputs[org.id] ?? {
      resourceId: "",
      contributorIds: org.members.map((m) => m.userId),
    };

  return (
    <Page>
      <div className="flex flex-col gap-4 px-3 pb-8 pt-3 sm:px-5">
        <PageHeader
          title={t("组织共创")}
          description={t("创建或管理创作团队：绑定共创作品并标注参与成员（自动汇总至每位成员个人主页）、佩戴组织微型徽标。")}
          icon={<UsersThreeIcon size={25} className="text-purple-300" />}
          action={
            <Flex align="center" gap="2" wrap="wrap">
              <Badge color="amber" variant="soft">
                {t("创建需 CreatorPro")}</Badge>
              <Badge color={reachedOrgLimit ? "red" : "indigo"} variant="soft">
                {t("已创建")} {ownedCount} / {maxOwned}
              </Badge>
              <Button
                disabled={!canCreateOrg || reachedOrgLimit}
                onClick={() => setCreateOpen(true)}
              >
                {!canCreateOrg ? <LockIcon size={15} /> : <PlusIcon size={16} />}
                {!canCreateOrg
                  ? t("需要 CreatorPro")
                  : reachedOrgLimit
                    ? t("已达上限 ({1})", [maxOwned])
                    : t("创建组织")}
              </Button>
            </Flex>
          }
        />

      {orgsQuery.data?.invitations?.map(invite => (
        <Card key={invite.id} size="3">
          <Flex align="center" gap="3" wrap="wrap">
            <Text className="flex-1" weight="medium">{invite.name} · {t("邀请你加入组织")} ({invite.role})</Text>
            <Button variant="soft" color="gray" disabled={invitation.isPending} onClick={() => invitation.mutate({ id: invite.id, accept: false })}>{t("拒绝")}</Button>
            <Button disabled={invitation.isPending} onClick={() => invitation.mutate({ id: invite.id, accept: true })}>{t("加入组织")}</Button>
          </Flex>
        </Card>
      ))}
      <Dialog.Root open={!!info} onOpenChange={open => { if (!open) setInfo(null); }}>
        <Dialog.Content maxWidth="460px">
          <Dialog.Title>{t("编辑作品展示信息")}</Dialog.Title>
          <Dialog.Description size="2">{t("所有组织成员都可以修改资源详情页的名称和简介。留空可恢复原始信息。")}</Dialog.Description>
          {info && <Flex direction="column" gap="3" mt="4">
            <TextField.Root placeholder={t("作品名称")} maxLength={80} value={info.name} onChange={e => setInfo({ ...info, name: e.target.value })} />
            <TextArea placeholder={t("作品简介")} rows={5} maxLength={500} value={info.description} onChange={e => setInfo({ ...info, description: e.target.value })} />
            <Button loading={saveInfo.isPending} onClick={() => saveInfo.mutate(info)}>{t("保存")}</Button>
          </Flex>}
        </Dialog.Content>
      </Dialog.Root>
      {!canCreateOrg && (
        <Callout.Root color="amber" variant="soft">
          <Callout.Icon>
            <LockIcon size={16} />
          </Callout.Icon>
          <Callout.Text>
            {t("创建新组织需要")} <strong>CreatorPro</strong> {t("会员（每人最多创建")} {maxOwned} {t("个）。如果你已受邀加入其他组织，仍可在此查看并佩戴组织微型徽标。")}</Callout.Text>
        </Callout.Root>
      )}

      {orgsQuery.isLoading ? (
        <Flex justify="center" py="9">
          <Spinner size="3" />
        </Flex>
      ) : orgs.length === 0 ? (
        <Card size="3">
          <Flex direction="column" align="center" gap="3" py="6">
            <UsersThreeIcon size={36} className="opacity-50" />
            <Text size="2" color="gray">
              {t("你还没有创建或加入任何组织。创建一个团队开始多人共创吧！")}</Text>
            <Button variant="soft" onClick={() => setCreateOpen(true)}>
              {t("创建第一个组织")}</Button>
          </Flex>
        </Card>
      ) : (
        <Flex direction="column" gap="4">
          {orgs.map((org) => {
            const hasTeamAccess = Boolean(org.viewerHasTeamAccess || org.viewerRole === "owner");
            const isManager = org.viewerRole === "owner" || (org.viewerRole === "admin" && hasTeamAccess);
            const isWearing = activeOrgBadgeId === org.id;
            const memberForm = getMemberForm(org.id);
            const bindForm = getBindForm(org);
            const activeSeats = org.activeTeamSeatCount ?? 0;
            const totalSlots = org.teamSeatSlots ?? 0;

            return (
              <Card key={org.id} size="3">
                <Flex direction="column" gap="4">
                  <Flex justify="between" align="start" gap="3" wrap="wrap">
                    <Flex align="center" gap="3">
                      <Avatar
                        size="4"
                        radius="large"
                        src={org.avatar || undefined}
                        fallback={org.shortName.slice(0, 2)}
                      />
                      <Flex direction="column" gap="1">
                        <Flex align="center" gap="2" wrap="wrap">
                          <Heading size="4">{org.name}</Heading>
                          <span
                            className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold text-white"
                            style={{ backgroundColor: org.accentColor }}
                          >
                            {org.shortName}
                          </span>
                          {org.viewerRole && (
                            <Badge variant="soft" color="gray">
                              {org.viewerRole === "owner"
                                ? t("创始人")
                                : org.viewerRole === "admin"
                                  ? t("管理员")
                                  : t("成员")}
                            </Badge>
                          )}
                        </Flex>
                        {org.description && (
                          <Text size="2" color="gray">
                            {org.description}
                          </Text>
                        )}
                      </Flex>
                    </Flex>

                    <Flex align="center" gap="2" wrap="wrap">
                      <Button
                        size="2"
                        variant={isWearing ? "soft" : "outline"}
                        color={isWearing ? "green" : "indigo"}
                        disabled={badgeMutation.isPending}
                        onClick={() => badgeMutation.mutate(isWearing ? null : org.id)}
                      >
                        {isWearing ? <CheckCircleIcon size={15} weight="fill" /> : <SealCheckIcon size={15} />}
                        {isWearing ? t("已佩戴徽标（点击卸下）") : t("佩戴此组织徽标")}
                      </Button>
                      {isManager && (
                        <Button
                          size="2"
                          variant="soft"
                          color="gray"
                          onClick={() => openEditDialog(org)}
                        >
                          <PencilSimpleIcon size={15} />
                          {t("编辑信息")}</Button>
                      )}
                      {org.viewerRole === "owner" && (
                        <Button
                          size="2"
                          variant="soft"
                          color="red"
                          onClick={() => {
                            setDissolvingOrg(org);
                            setDissolveConfirmText("");
                          }}
                        >
                          <TrashIcon size={15} />
                          {t("解散组织")}</Button>
                      )}
                    </Flex>
                  </Flex>

                  {/* 成员与 Team Seat 席位管理 */}
                  <Flex direction="column" gap="2" className="rounded-xl bg-white/4 p-3">
                    <Flex align="center" justify="between" wrap="wrap" gap="2">
                      <Text size="2" weight="bold">
                        {t("组织成员（")}{org.members.length}）
                      </Text>
                      <Flex align="center" gap="2" wrap="wrap">
                        <Badge variant="soft" color={org.joinPolicy === "invite_only" ? "gray" : "green"}>
                          {org.joinPolicy === "invite_only" ? t("仅限邀请加入") : t("开放加入（挂名）")}
                        </Badge>
                        <Badge variant="soft" color="indigo">
                          Team Seat：{activeSeats} / {totalSlots}
                        </Badge>
                      </Flex>
                    </Flex>
                    <Text size="1" color="gray">
                      {t("普通加入仅挂名展示；创始人天然拥有全部权限，为成员配备 Team Seat 后可访问组织全量数据并以组织身份发布资源。")}
                    </Text>
                    <Flex gap="2" wrap="wrap">
                      {org.members.map((m) => (
                        <Flex
                          key={m.userId}
                          align="center"
                          gap="2"
                          className="rounded-full bg-white/6 px-2.5 py-1"
                        >
                          <Avatar
                            size="1"
                            radius="full"
                            src={m.avatar || undefined}
                            fallback={(m.displayName || "U").slice(0, 1)}
                          />
                          <Text size="1" weight="medium">
                            {m.displayName}
                          </Text>
                          {m.title && (
                            <Text size="1" color="gray">
                              · {m.title}
                            </Text>
                          )}
                          {m.role === "owner" ? (
                            <Badge size="1" color="amber" variant="soft">{t("创始人")}</Badge>
                          ) : m.hasTeamSeat ? (
                            <Badge size="1" color="indigo" variant="soft">
                              Team Seat{m.teamSeatExpiresAt ? ` · ${new Date(m.teamSeatExpiresAt).toLocaleDateString()}` : ""}
                            </Badge>
                          ) : (
                            <Badge size="1" color="gray" variant="soft">{t("挂名")}</Badge>
                          )}
                          {isManager && m.role !== "owner" && (
                            <>
                              <Button
                                size="1"
                                variant="ghost"
                                disabled={assignSeatMutation.isPending}
                                onClick={() =>
                                  assignSeatMutation.mutate({
                                    orgId: org.id,
                                    userId: m.userId,
                                    durationDays: 30,
                                  })
                                }
                              >
                                {m.hasTeamSeat ? t("续期席位") : t("分配 Team Seat")}
                              </Button>
                              {m.hasTeamSeat && (
                                <Button
                                  size="1"
                                  variant="ghost"
                                  color="amber"
                                  disabled={revokeSeatMutation.isPending}
                                  onClick={() =>
                                    revokeSeatMutation.mutate({
                                      orgId: org.id,
                                      userId: m.userId,
                                    })
                                  }
                                >
                                  {t("回收")}
                                </Button>
                              )}
                              <button
                                type="button"
                                aria-label={t("移除成员")}
                                className="opacity-60 hover:opacity-100"
                                onClick={() =>
                                  removeMemberMutation.mutate({
                                    orgId: org.id,
                                    userId: m.userId,
                                  })
                                }
                              >
                                <TrashIcon size={12} />
                              </button>
                            </>
                          )}
                        </Flex>
                      ))}
                    </Flex>
                    {isManager && (
                      <Flex gap="2" wrap="wrap" mt="1">
                        <TextField.Root
                          className="min-w-[180px] flex-1"
                          placeholder={t("成员用户 ID 或用户名")}
                          value={memberForm.identity}
                          onChange={(e) =>
                            setMemberInputs((prev) => ({
                              ...prev,
                              [org.id]: { ...memberForm, identity: e.target.value },
                            }))
                          }
                        />
                        <TextField.Root
                          className="w-36"
                          placeholder={t("分工头衔（如 设计）")}
                          value={memberForm.title}
                          onChange={(e) =>
                            setMemberInputs((prev) => ({
                              ...prev,
                              [org.id]: { ...memberForm, title: e.target.value },
                            }))
                          }
                        />
                        <Select.Root
                          value={memberForm.role}
                          onValueChange={(v) =>
                            setMemberInputs((prev) => ({
                              ...prev,
                              [org.id]: { ...memberForm, role: v as "member" | "admin" },
                            }))
                          }
                        >
                          <Select.Trigger />
                          <Select.Content>
                            <Select.Item value="member">{t("成员")}</Select.Item>
                            <Select.Item value="admin">{t("管理员")}</Select.Item>
                          </Select.Content>
                        </Select.Root>
                        <Button
                          size="2"
                          variant="soft"
                          disabled={!memberForm.identity.trim() || addMemberMutation.isPending}
                          onClick={() =>
                            addMemberMutation.mutate({
                              orgId: org.id,
                              userIdOrUsername: memberForm.identity.trim(),
                              role: memberForm.role,
                              title: memberForm.title.trim(),
                            })
                          }
                        >
                          <UserPlusIcon size={14} />
                          {t("邀请成员")}</Button>
                      </Flex>
                    )}
                  </Flex>

                  {/* 共创作品绑定 */}
                  <Flex direction="column" gap="2" className="rounded-xl bg-white/4 p-3">
                    <Text size="2" weight="bold">
                      {t("共创作品（")}{org.resources.length}）
                    </Text>
                    {org.resources.length === 0 ? (
                      <Text size="1" color="gray">
                        {t("尚未绑定共创作品，绑定后将自动展示在参与成员的个人主页「参与共创」区块。")}</Text>
                    ) : (
                      <Flex direction="column" gap="2">
                        {org.resources.map((res) => (
                          <Flex
                            key={res.id}
                            justify="between"
                            align="center"
                            gap="3"
                            className="flex-wrap rounded-lg bg-white/5 px-3 py-2"
                          >
                            <Flex align="center" gap="2.5">
                              {res.icon ? (
                                <img
                                  src={res.icon}
                                  alt={res.name}
                                  className="h-9 w-9 rounded-lg object-cover"
                                />
                              ) : (
                                <CubeIcon size={18} />
                              )}
                              <Flex direction="column">
                                <Flex align="center" gap="2">
                                  <Text size="2" weight="medium">
                                    {res.name}
                                  </Text>
                                  {res.publishedByOrg && (
                                    <Badge size="1" color="indigo" variant="soft">{t("组织发布")}</Badge>
                                  )}
                                </Flex>
                                <Text size="1" color="gray">
                                  {t("浏览")} {res.views ?? 0} · {t("下载")} {res.downloads} · {t("参与成员：")}{res.contributors.map((c) => c.displayName).join("、")}
                                </Text>
                              </Flex>
                            </Flex>
                            {hasTeamAccess && (
                              <>
                                <Button size="1" variant="soft" asChild>
                                  <Link to={`/analysis?resourceId=${encodeURIComponent(res.id)}`}>{t("数据分析")}</Link>
                                </Button>
                                <Button size="1" variant="soft" onClick={() => setInfo({ org: org.id, resourceId: res.id, name: res.name, description: res.description ?? "" })}>{t("编辑信息")}</Button>
                                {(isManager || res.isOwner) && (
                                  <Button
                                    size="1"
                                    variant="soft"
                                    color={res.publishedByOrg ? "gray" : "indigo"}
                                    disabled={publishClaimMutation.isPending}
                                    onClick={() =>
                                      publishClaimMutation.mutate({
                                        orgId: org.id,
                                        resourceId: res.id,
                                        publishedByOrg: !res.publishedByOrg,
                                      })
                                    }
                                  >
                                    {res.publishedByOrg ? t("取消组织署名") : t("设为组织发布")}
                                  </Button>
                                )}
                                {(isManager || res.isOwner) && (
                                  <Button
                                    size="1"
                                    variant="ghost"
                                    color="red"
                                    onClick={() =>
                                      unbindResourceMutation.mutate({
                                        orgId: org.id,
                                        resourceId: res.id,
                                      })
                                    }
                                  >
                                    {t("解绑")}</Button>
                                )}
                              </>
                            )}
                          </Flex>
                        ))}
                      </Flex>
                    )}

                    {hasTeamAccess && (isManager || myResources.length > 0) && (
                      <Flex direction="column" gap="2" mt="1">
                        <Flex gap="2" wrap="wrap" align="center">
                          {myResources.length > 0 ? (
                            <Select.Root
                              value={bindForm.resourceId}
                              onValueChange={(v) =>
                                setBindInputs((prev) => ({
                                  ...prev,
                                  [org.id]: { ...bindForm, resourceId: v },
                                }))
                              }
                            >
                              <Select.Trigger placeholder={t("选择要绑定共创的作品...")} />
                              <Select.Content>
                                {myResources.map((r) => (
                                  <Select.Item key={r.resourceId} value={r.resourceId}>
                                    {r.resourceName || r.resourceId}
                                  </Select.Item>
                                ))}
                              </Select.Content>
                            </Select.Root>
                          ) : (
                            <TextField.Root
                              className="min-w-[180px] flex-1"
                              placeholder={t("输入作品 ID")}
                              value={bindForm.resourceId}
                              onChange={(e) =>
                                setBindInputs((prev) => ({
                                  ...prev,
                                  [org.id]: { ...bindForm, resourceId: e.target.value },
                                }))
                              }
                            />
                          )}
                          <Button
                            size="2"
                            variant="soft"
                            disabled={!bindForm.resourceId.trim() || bindResourceMutation.isPending}
                            onClick={() =>
                              bindResourceMutation.mutate({
                                orgId: org.id,
                                resourceId: bindForm.resourceId.trim(),
                                contributorIds: bindForm.contributorIds,
                              })
                            }
                          >
                            {t("绑定共创作品")}</Button>
                        </Flex>
                        <Flex gap="3" wrap="wrap" align="center">
                          <Text size="1" color="gray">
                            {t("署名成员（全体成员均可编辑展示信息和查看数据）")}</Text>
                          {org.members.map((m) => {
                            const checked = bindForm.contributorIds.includes(m.userId);
                            return (
                              <label key={m.userId} className="inline-flex items-center gap-1.5 text-xs">
                                <Checkbox
                                  checked={checked}
                                  onCheckedChange={(val) => {
                                    const next = val
                                      ? Array.from(new Set([...bindForm.contributorIds, m.userId]))
                                      : bindForm.contributorIds.filter((id) => id !== m.userId);
                                    setBindInputs((prev) => ({
                                      ...prev,
                                      [org.id]: { ...bindForm, contributorIds: next },
                                    }));
                                  }}
                                />
                                <span>{m.displayName}</span>
                              </label>
                            );
                          })}
                        </Flex>
                      </Flex>
                    )}
                  </Flex>
                </Flex>
              </Card>
            );
          })}
        </Flex>
      )}

      <Dialog.Root open={createOpen} onOpenChange={setCreateOpen}>
        <Dialog.Content maxWidth="460px">
          <Dialog.Title>{t("创建共创组织")}</Dialog.Title>
          <Dialog.Description size="2" color="gray">
            {t("组织名称和 2~6 字徽标简称将展示在组织主页及佩戴者的评论与个人主页上。")}</Dialog.Description>
          <Flex direction="column" gap="3" mt="4">
            <label className="flex flex-col gap-1">
              <Text size="2" weight="medium">
                {t("组织全称 *")}</Text>
              <TextField.Root
                value={name}
                maxLength={48}
                placeholder={t("例如：星际表盘工坊")}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <Flex gap="3">
              <label className="flex flex-1 flex-col gap-1">
                <Text size="2" weight="medium">
                  {t("徽标简称（2~6字）*")}</Text>
                <TextField.Root
                  value={shortName}
                  maxLength={12}
                  placeholder={t("星际工坊")}
                  onChange={(e) => setShortName(e.target.value)}
                />
              </label>
              <label className="flex w-32 flex-col gap-1">
                <Text size="2" weight="medium">
                  {t("徽标主题色")}</Text>
                <TextField.Root
                  value={accentColor}
                  placeholder="#6366f1"
                  onChange={(e) => setAccentColor(e.target.value)}
                />
              </label>
            </Flex>
            <label className="flex flex-col gap-1">
              <Text size="2" weight="medium">
                {t("组织头像 URL（可选）")}</Text>
              <TextField.Root
                value={avatar}
                placeholder="https://..."
                onChange={(e) => setAvatar(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1">
              <Text size="2" weight="medium">
                {t("团队简介")}</Text>
              <TextArea
                rows={3}
                value={description}
                maxLength={400}
                placeholder={t("介绍你们团队专注的穿戴作品方向...")}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>
            <Flex justify="end" gap="2" mt="2">
              <Dialog.Close>
                <Button variant="soft" color="gray">
                  {t("取消")}</Button>
              </Dialog.Close>
              <Button
                disabled={name.trim().length < 2 || !shortName.trim() || createMutation.isPending}
                onClick={() => createMutation.mutate()}
              >
                {t("创建")}</Button>
            </Flex>
          </Flex>
        </Dialog.Content>
      </Dialog.Root>

      {/* 编辑组织信息（ID 只读不可编辑） */}
      <Dialog.Root
        open={Boolean(editingOrg)}
        onOpenChange={(open) => {
          if (!open) setEditingOrg(null);
        }}
      >
        <Dialog.Content maxWidth="460px">
          <Dialog.Title>{t("编辑组织信息")}</Dialog.Title>
          <Dialog.Description size="2" color="gray">
            {t("修改组织名称、徽标简称、主题色、头像或简介；组织唯一 ID 不可修改。")}</Dialog.Description>
          <Flex direction="column" gap="3" mt="4">
            <label className="flex flex-col gap-1">
              <Text size="2" weight="medium" color="gray">
                {t("组织 ID（只读）")}</Text>
              <TextField.Root value={editingOrg?.id ?? ""} disabled />
            </label>
            <label className="flex flex-col gap-1">
              <Text size="2" weight="medium">
                {t("组织全称 *")}</Text>
              <TextField.Root
                value={editName}
                maxLength={48}
                placeholder={t("例如：星际表盘工坊")}
                onChange={(e) => setEditName(e.target.value)}
              />
            </label>
            <Flex gap="3">
              <label className="flex flex-1 flex-col gap-1">
                <Text size="2" weight="medium">
                  {t("徽标简称（2~6字）*")}</Text>
                <TextField.Root
                  value={editShortName}
                  maxLength={12}
                  placeholder={t("星际工坊")}
                  onChange={(e) => setEditShortName(e.target.value)}
                />
              </label>
              <label className="flex w-32 flex-col gap-1">
                <Text size="2" weight="medium">
                  {t("徽标主题色")}</Text>
                <TextField.Root
                  value={editAccentColor}
                  placeholder="#6366f1"
                  onChange={(e) => setEditAccentColor(e.target.value)}
                />
              </label>
            </Flex>
            <label className="flex flex-col gap-1">
              <Text size="2" weight="medium">
                {t("组织头像 URL（可选）")}</Text>
              <TextField.Root
                value={editAvatar}
                placeholder="https://..."
                onChange={(e) => setEditAvatar(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1">
              <Text size="2" weight="medium">
                {t("团队简介")}</Text>
              <TextArea
                rows={3}
                value={editDescription}
                maxLength={400}
                placeholder={t("介绍你们团队专注的穿戴作品方向...")}
                onChange={(e) => setEditDescription(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1">
              <Text size="2" weight="medium">
                {t("成员加入方式")}</Text>
              <Select.Root
                value={editJoinPolicy}
                onValueChange={(v) => setEditJoinPolicy(v as "open" | "invite_only")}
              >
                <Select.Trigger />
                <Select.Content>
                  <Select.Item value="open">{t("开放加入（任何人可进入挂名）")}</Select.Item>
                  <Select.Item value="invite_only">{t("仅限邀请加入")}</Select.Item>
                </Select.Content>
              </Select.Root>
            </label>
            <Flex justify="end" gap="2" mt="2">
              <Dialog.Close>
                <Button variant="soft" color="gray">
                  {t("取消")}</Button>
              </Dialog.Close>
              <Button
                disabled={
                  editName.trim().length < 2 ||
                  !editShortName.trim() ||
                  updateMutation.isPending
                }
                onClick={() => updateMutation.mutate()}
              >
                {updateMutation.isPending ? t("保存中...") : t("保存更改")}
              </Button>
            </Flex>
          </Flex>
        </Dialog.Content>
      </Dialog.Root>

      {/* 解散组织二次确认 */}
      <Dialog.Root
        open={Boolean(dissolvingOrg)}
        onOpenChange={(open) => {
          if (!open) {
            setDissolvingOrg(null);
            setDissolveConfirmText("");
          }
        }}
      >
        <Dialog.Content maxWidth="440px">
          <Dialog.Title color="red">{t("解散组织")}</Dialog.Title>
          <Dialog.Description size="2" color="gray">
            {t("确定要永久解散组织「")}<strong>{dissolvingOrg?.name}</strong>{t("」吗？")}</Dialog.Description>
          <Flex direction="column" gap="3" mt="3">
            <Callout.Root color="red" variant="soft">
              <Callout.Text>
                {t("解散后将永久删除该组织，解除全部成员关系与共创作品绑定，并自动卸下所有成员佩戴的组织徽标（关联作品、内测与活动本身不会被删除），同时释放 1 个组织创建名额。此操作不可撤销。")}</Callout.Text>
            </Callout.Root>
            <label className="flex flex-col gap-1">
              <Text size="2" weight="medium">
                {t("请输入组织名称「")}{dissolvingOrg?.name}{t("」以确认解散")}</Text>
              <TextField.Root
                value={dissolveConfirmText}
                placeholder={dissolvingOrg?.name ?? ""}
                onChange={(e) => setDissolveConfirmText(e.target.value)}
              />
            </label>
            <Flex justify="end" gap="2" mt="2">
              <Dialog.Close>
                <Button variant="soft" color="gray">
                  {t("取消")}</Button>
              </Dialog.Close>
              <Button
                color="red"
                disabled={
                  !dissolvingOrg ||
                  dissolveConfirmText.trim() !== dissolvingOrg.name.trim() ||
                  dissolveMutation.isPending
                }
                onClick={() => dissolvingOrg && dissolveMutation.mutate(dissolvingOrg.id)}
              >
                {dissolveMutation.isPending ? t("解散中...") : t("确认解散")}
              </Button>
            </Flex>
          </Flex>
        </Dialog.Content>
      </Dialog.Root>
      </div>
    </Page>
  );
}
