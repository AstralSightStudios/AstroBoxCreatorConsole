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
} from "@radix-ui/themes";
import {
  CheckCircleIcon,
  CubeIcon,
  LockIcon,
  PlusIcon,
  SealCheckIcon,
  TrashIcon,
  UserPlusIcon,
  UsersThreeIcon,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import {
  addOrganizationMember,
  bindOrganizationResource,
  createOrganization,
  listMyOrganizations,
  removeOrganizationMember,
  setActiveOrgBadge,
  unbindOrganizationResource,
  type OrganizationDetailDTO,
} from "~/api/astrobox/org";
import { getCreatorCommentsSummary } from "~/api/astrobox/interactions";
import { ApiError } from "~/api/astrobox/request";
import { hasCreatorPro } from "~/logic/account/permissions";
import { useDisplayAccount } from "~/logic/account/store";

export default function OrganizationsPage() {
  const queryClient = useQueryClient();
  const account = useDisplayAccount();
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [shortName, setShortName] = useState("");
  const [description, setDescription] = useState("");
  const [avatar, setAvatar] = useState("");
  const [accentColor, setAccentColor] = useState("#6366f1");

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
      toast.success("组织已创建");
      setCreateOpen(false);
      setName("");
      setShortName("");
      setDescription("");
      setAvatar("");
      void queryClient.invalidateQueries({ queryKey: ["my-organizations"] });
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 402) {
        toast.error("创建组织需要 CreatorPro 会员");
        return;
      }
      if (err instanceof ApiError && err.status === 409) {
        toast.error("每人最多创建 5 个组织");
        return;
      }
      toast.error(err instanceof Error ? err.message : "创建组织失败");
    },
  });

  const badgeMutation = useMutation({
    mutationFn: (orgId: string | null) => setActiveOrgBadge(orgId),
    onSuccess: (_, orgId) => {
      toast.success(orgId ? "已佩戴该组织微型徽标" : "已卸下组织微型徽标");
      void queryClient.invalidateQueries({ queryKey: ["my-organizations"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "切换徽标失败"),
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
      toast.success("已添加组织成员");
      setMemberInputs((prev) => ({
        ...prev,
        [vars.orgId]: { identity: "", title: "", role: "member" },
      }));
      void queryClient.invalidateQueries({ queryKey: ["my-organizations"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "添加成员失败"),
  });

  const removeMemberMutation = useMutation({
    mutationFn: ({ orgId, userId }: { orgId: string; userId: string }) =>
      removeOrganizationMember(orgId, userId),
    onSuccess: () => {
      toast.success("已移除成员");
      void queryClient.invalidateQueries({ queryKey: ["my-organizations"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "移除失败"),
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
      toast.success("已绑定共创作品并同步至参与成员主页");
      setBindInputs((prev) => ({
        ...prev,
        [vars.orgId]: { resourceId: "", contributorIds: [] },
      }));
      void queryClient.invalidateQueries({ queryKey: ["my-organizations"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "绑定失败"),
  });

  const unbindResourceMutation = useMutation({
    mutationFn: ({ orgId, resourceId }: { orgId: string; resourceId: string }) =>
      unbindOrganizationResource(orgId, resourceId),
    onSuccess: () => {
      toast.success("已解除作品共创绑定");
      void queryClient.invalidateQueries({ queryKey: ["my-organizations"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "解绑失败"),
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
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 p-4 md:p-6">
      <Flex justify="between" align="center" gap="3" wrap="wrap">
        <div>
          <Flex align="center" gap="2" wrap="wrap">
            <Heading size="6">组织共创</Heading>
            <Badge color="amber" variant="soft">
              创建需 CreatorPro
            </Badge>
            <Badge color={reachedOrgLimit ? "red" : "indigo"} variant="soft">
              已创建 {ownedCount} / {maxOwned}
            </Badge>
          </Flex>
          <Text size="2" color="gray">
            创建或管理创作团队：绑定共创作品并标注参与成员（自动汇总至每位成员个人主页）、佩戴组织微型徽标。
          </Text>
        </div>
        <Button
          disabled={!canCreateOrg || reachedOrgLimit}
          onClick={() => setCreateOpen(true)}
        >
          {!canCreateOrg ? <LockIcon size={15} /> : <PlusIcon size={16} />}
          {!canCreateOrg
            ? "需要 CreatorPro"
            : reachedOrgLimit
              ? `已达上限 (${maxOwned})`
              : "创建组织"}
        </Button>
      </Flex>

      {!canCreateOrg && (
        <Callout.Root color="amber" variant="soft">
          <Callout.Icon>
            <LockIcon size={16} />
          </Callout.Icon>
          <Callout.Text>
            创建新组织需要 <strong>CreatorPro</strong> 会员（每人最多创建 {maxOwned} 个）。如果你已受邀加入其他组织，仍可在此查看并佩戴组织微型徽标。
          </Callout.Text>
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
              你还没有创建或加入任何组织。创建一个团队开始多人共创吧！
            </Text>
            <Button variant="soft" onClick={() => setCreateOpen(true)}>
              创建第一个组织
            </Button>
          </Flex>
        </Card>
      ) : (
        <Flex direction="column" gap="4">
          {orgs.map((org) => {
            const isManager = org.viewerRole === "owner" || org.viewerRole === "admin";
            const isWearing = activeOrgBadgeId === org.id;
            const memberForm = getMemberForm(org.id);
            const bindForm = getBindForm(org);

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
                                ? "创始人"
                                : org.viewerRole === "admin"
                                  ? "管理员"
                                  : "成员"}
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

                    <Button
                      size="2"
                      variant={isWearing ? "soft" : "outline"}
                      color={isWearing ? "green" : "indigo"}
                      disabled={badgeMutation.isPending}
                      onClick={() => badgeMutation.mutate(isWearing ? null : org.id)}
                    >
                      {isWearing ? <CheckCircleIcon size={15} weight="fill" /> : <SealCheckIcon size={15} />}
                      {isWearing ? "已佩戴徽标（点击卸下）" : "佩戴此组织徽标"}
                    </Button>
                  </Flex>

                  {/* 成员管理 */}
                  <Flex direction="column" gap="2" className="rounded-xl bg-white/4 p-3">
                    <Text size="2" weight="bold">
                      组织成员（{org.members.length}）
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
                          {isManager && m.role !== "owner" && (
                            <button
                              type="button"
                              aria-label="移除成员"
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
                          )}
                        </Flex>
                      ))}
                    </Flex>
                    {isManager && (
                      <Flex gap="2" wrap="wrap" mt="1">
                        <TextField.Root
                          className="min-w-[180px] flex-1"
                          placeholder="成员用户 ID 或用户名"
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
                          placeholder="分工头衔（如 设计）"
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
                            <Select.Item value="member">成员</Select.Item>
                            <Select.Item value="admin">管理员</Select.Item>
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
                          邀请成员
                        </Button>
                      </Flex>
                    )}
                  </Flex>

                  {/* 共创作品绑定 */}
                  <Flex direction="column" gap="2" className="rounded-xl bg-white/4 p-3">
                    <Text size="2" weight="bold">
                      共创作品（{org.resources.length}）
                    </Text>
                    {org.resources.length === 0 ? (
                      <Text size="1" color="gray">
                        尚未绑定共创作品，绑定后将自动展示在参与成员的个人主页「参与共创」区块。
                      </Text>
                    ) : (
                      <Flex direction="column" gap="2">
                        {org.resources.map((res) => (
                          <Flex
                            key={res.id}
                            justify="between"
                            align="center"
                            gap="3"
                            className="rounded-lg bg-white/5 px-3 py-2"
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
                                <Text size="2" weight="medium">
                                  {res.name}
                                </Text>
                                <Text size="1" color="gray">
                                  参与成员：{res.contributors.map((c) => c.displayName).join("、")}
                                </Text>
                              </Flex>
                            </Flex>
                            {isManager && (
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
                                解绑
                              </Button>
                            )}
                          </Flex>
                        ))}
                      </Flex>
                    )}

                    {isManager && (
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
                              <Select.Trigger placeholder="选择要绑定共创的作品..." />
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
                              placeholder="输入作品 ID"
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
                            绑定共创作品
                          </Button>
                        </Flex>
                        <Flex gap="3" wrap="wrap" align="center">
                          <Text size="1" color="gray">
                            参与制作成员：
                          </Text>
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
          <Dialog.Title>创建共创组织</Dialog.Title>
          <Dialog.Description size="2" color="gray">
            组织名称和 2~6 字徽标简称将展示在组织主页及佩戴者的评论与个人主页上。
          </Dialog.Description>
          <Flex direction="column" gap="3" mt="4">
            <label className="flex flex-col gap-1">
              <Text size="2" weight="medium">
                组织全称 *
              </Text>
              <TextField.Root
                value={name}
                maxLength={48}
                placeholder="例如：星际表盘工坊"
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <Flex gap="3">
              <label className="flex flex-1 flex-col gap-1">
                <Text size="2" weight="medium">
                  徽标简称（2~6字）*
                </Text>
                <TextField.Root
                  value={shortName}
                  maxLength={12}
                  placeholder="星际工坊"
                  onChange={(e) => setShortName(e.target.value)}
                />
              </label>
              <label className="flex w-32 flex-col gap-1">
                <Text size="2" weight="medium">
                  徽标主题色
                </Text>
                <TextField.Root
                  value={accentColor}
                  placeholder="#6366f1"
                  onChange={(e) => setAccentColor(e.target.value)}
                />
              </label>
            </Flex>
            <label className="flex flex-col gap-1">
              <Text size="2" weight="medium">
                组织头像 URL（可选）
              </Text>
              <TextField.Root
                value={avatar}
                placeholder="https://..."
                onChange={(e) => setAvatar(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1">
              <Text size="2" weight="medium">
                团队简介
              </Text>
              <TextArea
                rows={3}
                value={description}
                maxLength={400}
                placeholder="介绍你们团队专注的穿戴作品方向..."
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>
            <Flex justify="end" gap="2" mt="2">
              <Dialog.Close>
                <Button variant="soft" color="gray">
                  取消
                </Button>
              </Dialog.Close>
              <Button
                disabled={name.trim().length < 2 || !shortName.trim() || createMutation.isPending}
                onClick={() => createMutation.mutate()}
              >
                创建
              </Button>
            </Flex>
          </Flex>
        </Dialog.Content>
      </Dialog.Root>
    </div>
  );
}
