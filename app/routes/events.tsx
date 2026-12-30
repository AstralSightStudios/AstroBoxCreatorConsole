import { sandbox } from "~/config/sandbox";
import { DiscoverCardPreview } from "~/components/DiscoverCardPreview";
import { CommunityTranslations, type Translations } from "~/components/CommunityTranslations";
import { useCcI18n, ccT } from "~/i18n/core";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertDialog,
  Badge,
  Button,
  Card,
  Dialog,
  Flex,
  Heading,
  IconButton,
  Select,
  Spinner,
  Text,
  TextArea,
  TextField,
} from "~/components/ScaleAwareThemes";
import {
  CalendarBlankIcon,
  PlusIcon,
  StopCircleIcon,
  TrashIcon,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import PageHeader from "~/components/page-header";
import Page from "~/layout/page";
import {
  createCreatorEvent,
  updateCreatorEvent,
  deleteCreatorEvent,
  endCreatorEvent,
  listCreatorEvents,
  submitCreatorEvent,
  type CreatorEventItem,
  type EventBadgeType,
  type EventPriority,
} from "~/api/astrobox/events";
import { getCreatorCommentsSummary } from "~/api/astrobox/interactions";
import { listMyOrganizations } from "~/api/astrobox/org";
import { COVER_RATIO_5_4, isCoverRatioValid } from "~/logic/community-cover";

interface CoverProbe {
  url: string;
  width: number;
  height: number;
  failed: boolean;
}

const BADGE_OPTIONS: Array<{ value: EventBadgeType; label: string }> = [
  { value: "major_update", label: "重大更新" },
  { value: "promotion", label: "限时促销" },
  { value: "challenge", label: "社区活动" },
  { value: "premiere", label: "新品首发" },
  { value: "announcement", label: "作者公告" },
];

// 下拉层通过 Portal 渲染，需单独约束长选项的宽度与行高。
const EVENT_SELECT_CONTENT =
  "max-w-[min(32rem,var(--radix-select-content-available-width))] [&_.rt-SelectViewport>div]:block! [&_.rt-SelectItem]:h-auto! [&_.rt-SelectItem]:py-2 [&_.rt-SelectItem]:[overflow-wrap:anywhere]";

const STATUS_META: Record<
  CreatorEventItem["status"],
  { label: string; color: "gray" | "amber" | "green" | "red" }
> = {
  draft: { label: "草稿", color: "gray" },
  pending: { label: "待审核", color: "amber" },
  approved: { label: "已生效", color: "green" },
  rejected: { label: "已驳回", color: "red" },
  ended: { label: "已结束", color: "gray" },
};

function localDateTime(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function defaultDateRange() {
  const now = new Date();
  const end = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);
  return {
    start: localDateTime(now),
    end: localDateTime(end),
  };
}

export default function CreatorEventsPage() {
  const { t } = useCcI18n();
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);

  const initialDates = defaultDateRange();
  const [badgeType, setBadgeType] = useState<EventBadgeType>("major_update");
  const [tag, setTag] = useState("");
  const [badgeLabel, setBadgeLabel] = useState(t("重大更新"));
  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [coverUrl, setCoverUrl] = useState("");
  const [coverProbe, setCoverProbe] = useState<CoverProbe | null>(null);
  const [pendingCoverSubmit, setPendingCoverSubmit] = useState<boolean | null>(null);
  const [bodyMarkdown, setBodyMarkdown] = useState("");
  const [priority, setPriority] = useState<EventPriority>("high");
  const [selectedResources, setSelectedResources] = useState<string[]>([]);
  const [manualResourceIds, setManualResourceIds] = useState("");
  const [organizationId, setOrganizationId] = useState<string>("none");
  const [startsAt, setStartsAt] = useState(initialDates.start);
  const [endsAt, setEndsAt] = useState(initialDates.end);
  const [translations, setTranslations] = useState<Translations>({});
  const [editing, setEditing] = useState<CreatorEventItem>();
  const openEditor = (item?: CreatorEventItem) => {
    const dates = defaultDateRange();
    setEditing(item);
    setTranslations(item?.translations ?? {});
    setTitle(item?.title ?? "");
    setSubtitle(item?.subtitle ?? "");
    setBadgeType(item?.badgeType ?? "major_update");
    setTag(item?.tag ?? "");
    setBadgeLabel(item?.badgeLabel ?? t("重大更新"));
    setOrganizationId(item?.organizationId ?? "none");
    setPriority(item?.priority ?? "high");
    setCoverUrl(item?.coverUrl ?? "");
    setBodyMarkdown(item?.bodyMarkdown ?? "");
    setSelectedResources(item?.resourceIds ?? []);
    setManualResourceIds("");
    setStartsAt(item ? localDateTime(new Date(item.startsAt)) : dates.start);
    setEndsAt(item ? localDateTime(new Date(item.endsAt)) : dates.end);
    setDialogOpen(true);
  };

  const trimmedCoverUrl = coverUrl.trim();
  const hasHttpCover = /^https?:\/\//i.test(trimmedCoverUrl);
  const activeCoverProbe = coverProbe?.url === trimmedCoverUrl ? coverProbe : null;
  const coverProbed = hasHttpCover && activeCoverProbe !== null;
  const coverRatioPassed = coverProbed
    && !activeCoverProbe.failed
    && isCoverRatioValid(activeCoverProbe.width, activeCoverProbe.height, COVER_RATIO_5_4);
  const coverStatus: "empty" | "loading" | "failed" | "ratio" | "ready" = !trimmedCoverUrl
    ? "empty"
    : !hasHttpCover
      ? "failed"
      : !activeCoverProbe
        ? "loading"
        : activeCoverProbe.failed
          ? "failed"
          : coverRatioPassed
            ? "ready"
            : "ratio";

  const eventsQuery = useQuery({
    queryKey: ["creator-events"],
    queryFn: () => listCreatorEvents(),
  });

  const resourcesQuery = useQuery({
    queryKey: ["creator-comments-summary"],
    queryFn: () => getCreatorCommentsSummary(),
  });

  const orgsQuery = useQuery({
    queryKey: ["my-organizations"],
    queryFn: () => listMyOrganizations(),
    enabled: !sandbox,
  });

  const createMutation = useMutation({
    mutationFn: async (submit: boolean) => {
      const manual = manualResourceIds
        .split(/[\s,，]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const resourceIds = Array.from(new Set([...selectedResources, ...manual]));
      if (resourceIds.length === 0) {
        throw new Error(t("请至少绑定一个作品"));
      }
      if (!title.trim() || !trimmedCoverUrl) {
        throw new Error(t("请填写活动标题和封面链接"));
      }
      if (!startsAt || !endsAt || new Date(startsAt) >= new Date(endsAt)) throw new Error(t("请检查活动起止时间"));
      const payload = {
        translations,
        organizationId: organizationId !== "none" ? organizationId : null,
        badgeType,
        tag: tag.trim(),
        badgeLabel: badgeLabel.trim() || t("作者公告"),
        title: title.trim(),
        subtitle: subtitle.trim(),
        coverUrl: trimmedCoverUrl,
        bodyMarkdown,
        resourceIds,
        priority,
        startsAt: new Date(startsAt).toISOString(),
        endsAt: new Date(endsAt).toISOString(),
      };
      if (!editing) return createCreatorEvent({ ...payload, submit });
      const updated = await updateCreatorEvent(editing.id, payload);
      if (submit && updated.status !== "pending" && updated.status !== "approved") await submitCreatorEvent(editing.id);
      return updated;
    },
    onSuccess: (_, submit) => {
      toast.success(submit ? (sandbox ? "已发布到测试环境" : t("活动已提交审核")) : t("活动草稿已保存"));
      setDialogOpen(false);
      setTitle("");
      setSubtitle("");
      setCoverUrl("");
      setBodyMarkdown("");
      setSelectedResources([]);
      setManualResourceIds("");
      setOrganizationId("none");
      void queryClient.invalidateQueries({ queryKey: ["creator-events"] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : ccT("创建失败"));
    },
  });

  const submitMutation = useMutation({
    mutationFn: (id: string) => submitCreatorEvent(id),
    onSuccess: () => {
      toast.success((sandbox ? "已发布到测试环境" : t("已提交审核")));
      void queryClient.invalidateQueries({ queryKey: ["creator-events"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : ccT("提交失败")),
  });

  const endMutation = useMutation({
    mutationFn: (id: string) => endCreatorEvent(id),
    onSuccess: () => {
      toast.success(t("活动已结束"));
      void queryClient.invalidateQueries({ queryKey: ["creator-events"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : ccT("操作失败")),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteCreatorEvent(id),
    onSuccess: () => {
      toast.success(t("活动已删除"));
      void queryClient.invalidateQueries({ queryKey: ["creator-events"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : ccT("删除失败")),
  });

  const requestSave = (submit: boolean) => {
    if (activeCoverProbe && !activeCoverProbe.failed && !coverRatioPassed) {
      setPendingCoverSubmit(submit);
      return;
    }
    createMutation.mutate(submit);
  };

  const ownedResources = resourcesQuery.data?.resources ?? [];
  const myOrgs = orgsQuery.data?.items ?? [];
  const activeOrg = myOrgs.find((o) => o.id === organizationId) ?? null;
  const selectableResources = activeOrg
    ? [
        ...ownedResources,
        ...activeOrg.resources
          .filter((r) => !ownedResources.some((o) => o.resourceId === r.id))
          .map((r) => ({ resourceId: r.id, resourceName: t("{1}（组织共创）", [r.name]) })),
      ]
    : ownedResources;
  const items = eventsQuery.data?.items ?? [];

  const toggleResource = (id: string) => {
    setSelectedResources((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  return (
    <Page>
      <div className="flex flex-col gap-4 px-3 pb-8 pt-3 sm:px-5">
        <PageHeader
          title={t("活动 Event")}
          description={sandbox ? "活动发布后直接展示在测试环境。" : t("为单个或多个作品创建 App Store 风格活动卡片，审核通过后将在探索页与资源详情页展示")}
          icon={<CalendarBlankIcon size={25} className="text-purple-300" />}
          action={
            <Button onClick={() => openEditor()}>
              <PlusIcon size={15} weight="bold" />
              {t("新建活动")}</Button>
          }
        />

      {eventsQuery.isLoading ? (
        <Flex justify="center" py="9">
          <Spinner size="3" />
        </Flex>
      ) : items.length === 0 ? (
        <Card size="3">
          <Flex direction="column" align="center" py="6" gap="2">
            <CalendarBlankIcon size={32} className="opacity-50" />
            <Text size="3" weight="medium">
              {t("还没有创建过活动")}</Text>
            <Text size="2" color="gray">
              {sandbox ? "创建测试活动后可在资源详情页查看。" : t("发布大版本更新预告或组合促销活动，审核通过后即可在资源详情页高亮露出。")}</Text>
          </Flex>
        </Card>
      ) : (
        <Flex direction="column" gap="3">
          {items.map((ev) => {
            const meta = STATUS_META[ev.status];
            return (
              <Card key={ev.id} size="2" className="@container">
                <div className="grid grid-cols-1 items-start gap-3
                  @min-[28rem]:grid-cols-[10.5rem_minmax(0,1fr)] @min-[28rem]:gap-x-4
                  @min-[44rem]:grid-cols-[10.5rem_minmax(0,1fr)_auto]">
                  <img
                    src={ev.coverUrl}
                    alt={ev.title}
                    className="aspect-[5/4] w-full rounded-xl bg-white/5 object-cover"
                  />
                  <Flex direction="column" gap="2" className="min-w-0 [overflow-wrap:anywhere]">
                    <Flex align="center" gap="2" wrap="wrap" className="[&>*]:max-w-full [&>*]:whitespace-normal!">
                      <Badge color={meta.color}>{t(meta.label)}</Badge>
                      <Badge variant="soft" color="indigo">
                        {ev.badgeLabel}
                      </Badge>
                      <Badge variant="outline" color={ev.priority === "high" ? "orange" : "gray"}>
                        {ev.priority === "high" ? t("高优先度（预览图前）") : t("低优先度（预览图后）")}
                      </Badge>
                    </Flex>
                    <Heading size="4">{ev.title}</Heading>
                    {ev.subtitle && (
                      <Text size="2" color="gray">
                        {ev.subtitle}
                      </Text>
                    )}
                    <Text size="1" color="gray">
                      {t("绑定作品（")}{ev.resourceIds.length}）：{ev.resourceIds.join("、")}
                    </Text>
                    <Text size="1" color="gray">
                      {t("时间：")}
                      <time dateTime={ev.startsAt} className="inline-block">{new Date(ev.startsAt).toLocaleString()}</time>
                      {" ~ "}
                      <time dateTime={ev.endsAt} className="inline-block">{new Date(ev.endsAt).toLocaleString()}</time>
                    </Text>
                    {ev.reviewReason && (
                      <Text size="1" color="red">
                        {t("审核说明：")}{ev.reviewReason}
                      </Text>
                    )}
                  </Flex>
                  <div className="flex flex-wrap items-center gap-2
                    @max-[28rem]:border-t @max-[28rem]:border-white/10 @max-[28rem]:pt-3 @max-[28rem]:[&>button]:min-h-10!
                    @min-[28rem]:col-start-2 @min-[44rem]:col-start-3 @min-[44rem]:max-w-72">
                    {ev.status !== "ended" && <Button variant="soft" onClick={() => openEditor(ev)}>{t("编辑")}</Button>}
                    {(ev.status === "draft" || ev.status === "rejected") && (
                      <Button
                        size="2"
                        onClick={() => submitMutation.mutate(ev.id)}
                        disabled={submitMutation.isPending}
                      >
                        {(sandbox ? "发布到测试环境" : t("提交审核"))}</Button>
                    )}
                    {ev.status === "approved" && (
                      <Button
                        size="2"
                        variant="soft"
                        color="amber"
                        onClick={() => endMutation.mutate(ev.id)}
                        disabled={endMutation.isPending}
                      >
                        <StopCircleIcon size={14} /> {t("提前结束")}</Button>
                    )}
                    <IconButton
                      size="2"
                      variant="ghost"
                      color="red"
                      aria-label={t("删除")}
                      className="m-0! ml-auto! box-border! size-8! @max-[28rem]:size-10!"
                      onClick={() => deleteMutation.mutate(ev.id)}
                      disabled={deleteMutation.isPending}
                    >
                      <TrashIcon size={16} />
                    </IconButton>
                  </div>
                </div>
              </Card>
            );
          })}
        </Flex>
      )}

      <Dialog.Root open={dialogOpen} onOpenChange={setDialogOpen}>
        <Dialog.Content
          maxWidth="min(560px, calc(var(--ui-viewport-width, 100vw) - 2rem))"
          className="@container max-sm:p-4!"
        >
          <Dialog.Title>{editing ? t("编辑活动") : t("新建作品活动（Event）")}</Dialog.Title>
          <Flex direction="column" gap="3" mt="3">
            <div className="grid grid-cols-1 gap-3 @min-[27rem]:grid-cols-2">
              <div className="flex min-w-0 flex-col gap-1">
                <Text as="label" size="1" color="gray">
                  {t("活动类型")}</Text>
                <Select.Root
                  value={badgeType}
                  onValueChange={(v) => {
                    const next = v as EventBadgeType;
                    setBadgeType(next);
                    const found = BADGE_OPTIONS.find((opt) => opt.value === next);
                    if (found) setBadgeLabel(t(found.label));
                  }}
                >
                  <Select.Trigger className="w-full! min-w-0!" />
                  <Select.Content>
                    {BADGE_OPTIONS.map((opt) => (
                      <Select.Item key={opt.value} value={opt.value}>
                        {t(opt.label)}
                      </Select.Item>
                    ))}
                  </Select.Content>
                </Select.Root>
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <Text as="label" size="1" color="gray">
                  {t("资源页展示优先度")}</Text>
                <Select.Root
                  value={priority}
                  onValueChange={(v) => setPriority(v as EventPriority)}
                >
                  <Select.Trigger className="w-full! min-w-0!" />
                  <Select.Content className={EVENT_SELECT_CONTENT}>
                    <Select.Item value="high">{t("高优先度（显示在预览图前）")}</Select.Item>
                    <Select.Item value="low">{t("低优先度（显示在预览图后）")}</Select.Item>
                  </Select.Content>
                </Select.Root>
              </div>
            </div>

            <div>
              <Text as="label" size="1" color="gray">
                {t("探索页推荐标签")}</Text>
              <TextField.Root className="mt-1 mb-3" value={tag} maxLength={24}
                onChange={e => setTag(e.target.value)}
                placeholder={t("例如表盘、工具或游戏，留空沿用关联作品的标签")} />
              <Text as="label" size="1" color="gray">
                {t("徽标文案 & 活动标题")}</Text>
              <div className="mt-1 grid grid-cols-1 gap-2 @min-[24rem]:grid-cols-[8rem_minmax(0,1fr)]">
                <TextField.Root
                  value={badgeLabel}
                  onChange={(e) => setBadgeLabel(e.target.value)}
                  placeholder={t("如：重大更新")}
                />
                <TextField.Root
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={t("活动标题（必填）")}
                />
              </div>
            </div>

            <div>
              <Text as="label" size="1" color="gray">
                {t("简介（1~2 行）")}</Text>
              <TextField.Root
                mt="1"
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
                placeholder={t("用一句话概括更新亮点或促销信息")}
              />
            </div>

            <div>
              <Text as="label" size="1" color="gray">
                {t("活动封面图 URL（必填）")}</Text>
              <TextField.Root
                mt="1"
                value={coverUrl}
                onChange={(e) => setCoverUrl(e.target.value)}
                placeholder="https://..."
                aria-invalid={coverStatus === "failed" || coverStatus === "ratio"}
              />
            </div>

            <Text
              size="1"
              color={
                coverStatus === "failed" || coverStatus === "ratio"
                  ? "amber"
                  : coverStatus === "ready"
                    ? "green"
                    : "gray"
              }
            >
              {coverStatus === "empty" && t("活动封面推荐 5:4 横版（宽:高 = 5:4）。比例不符可能影响首页推流，主体居中，底部请为标题和简介留白。")}
              {coverStatus === "loading" && t("封面加载中，请稍候")}
              {coverStatus === "failed" && t("封面加载失败，请检查封面链接。")}
              {coverStatus === "ratio" && activeCoverProbe && t(
                "当前封面为 {1}×{2}，不是推荐的 5:4 横版，可能影响首页推流。",
                [activeCoverProbe.width, activeCoverProbe.height],
              )}
              {coverStatus === "ready" && t("封面比例符合 5:4 横版要求。主体居中，底部请为标题和简介留白。")}
            </Text>
            {hasHttpCover && (
              <img
                key={trimmedCoverUrl}
                src={trimmedCoverUrl}
                alt=""
                aria-hidden
                referrerPolicy="no-referrer"
                className="pointer-events-none absolute size-0 opacity-0"
                onLoad={({ currentTarget }) => setCoverProbe({
                  url: trimmedCoverUrl,
                  width: currentTarget.naturalWidth,
                  height: currentTarget.naturalHeight,
                  failed: false,
                })}
                onError={() => setCoverProbe({
                  url: trimmedCoverUrl,
                  width: 0,
                  height: 0,
                  failed: true,
                })}
              />
            )}
            {hasHttpCover && (
              <div className="grid min-w-0 grid-cols-1 gap-3">
                <Text size="1" color="gray">{t("探索主卡")}</Text>
                <DiscoverCardPreview title={title} tag={badgeLabel} introduction={subtitle} coverUrl={coverUrl}
                  coverAspect="5 / 4"
                  accentColor="#1a1a2e" resourceIds={[...new Set([...selectedResources, ...manualResourceIds.split(/[\s,，]+/).filter(Boolean)])]} />
                <Text size="1" color="gray">{t("活动弹窗")}</Text>
                <div className="relative flex aspect-[5/4] w-full flex-col justify-end overflow-hidden rounded-3xl bg-gray-900 p-3 text-white [overflow-wrap:anywhere] @min-[24rem]:p-5">
                  <img alt="" src={coverUrl.trim()} className="absolute inset-0 size-full object-cover" />
                  <div className="absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-black/85 via-black/30 to-transparent" />
                  <div className="relative flex flex-col gap-1">
                    <span className="truncate text-[11px] font-bold uppercase tracking-wider text-white/75">{badgeLabel}</span>
                    <strong className="line-clamp-2 text-lg font-bold leading-tight @min-[24rem]:text-2xl">{title}</strong>
                    <p className="line-clamp-2 text-xs text-white/90 @min-[24rem]:text-[13px]">{subtitle}</p>
                  </div>
                </div>
              </div>
            )}
            {myOrgs.length > 0 && (
              <div>
                <Text as="label" size="1" color="gray">
                  {t("关联组织（可选：发起跨成员多作品的组织联合活动）")}</Text>
                <div className="mt-1">
                  <Select.Root value={organizationId} onValueChange={setOrganizationId}>
                    <Select.Trigger className="w-full! min-w-0!" />
                    <Select.Content className={EVENT_SELECT_CONTENT}>
                      <Select.Item value="none">{t("仅个人发布")}</Select.Item>
                      {myOrgs.map((org) => (
                        <Select.Item key={org.id} value={org.id}>
                          {org.name}（{org.shortName}）
                        </Select.Item>
                      ))}
                    </Select.Content>
                  </Select.Root>
                </div>
              </div>
            )}

            <div>
              <Text as="label" size="1" color="gray">
                {t("绑定作品（可多选，支持多作品联合促销）")}</Text>
              {selectableResources.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {selectableResources.map((res) => {
                    const active = selectedResources.includes(res.resourceId);
                    return (
                      <Button
                        key={res.resourceId}
                        type="button"
                        size="1"
                        className="h-auto! max-w-full! py-1! @max-[24rem]:min-h-9!"
                        variant={active ? "solid" : "soft"}
                        onClick={() => toggleResource(res.resourceId)}
                      >
                        <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">{res.resourceName}</span>
                      </Button>
                    );
                  })}
                </div>
              )}
              <TextField.Root
                mt="2"
                value={manualResourceIds}
                onChange={(e) => setManualResourceIds(e.target.value)}
                placeholder={t("或手动输入作品 ID（逗号分隔）")}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 @min-[30rem]:grid-cols-2 [&_input]:min-w-0!
              @max-[14rem]:[&_input]:px-1! @max-[14rem]:[&_input]:text-xs!">
              <div className="min-w-0">
                <Text as="label" size="1" color="gray">
                  {t("开始时间")}</Text>
                <TextField.Root
                  mt="1"
                  type="datetime-local"
                  value={startsAt}
                  onChange={(e) => setStartsAt(e.target.value)}
                />
              </div>
              <div className="min-w-0">
                <Text as="label" size="1" color="gray">
                  {t("结束时间")}</Text>
                <TextField.Root
                  mt="1"
                  type="datetime-local"
                  value={endsAt}
                  onChange={(e) => setEndsAt(e.target.value)}
                />
              </div>
            </div>

            <div>
              <Text as="label" size="1" color="gray">
                {t("正文详情（支持 Markdown 与 ::resource / ::plugin 指令）")}</Text>
              <TextArea
                mt="1"
                rows={4}
                value={bodyMarkdown}
                onChange={(e) => setBodyMarkdown(e.target.value)}
                placeholder={t("活动详细说明...")}
              />
            </div>

            <CommunityTranslations value={translations} onChange={setTranslations} event />
            <div className="mt-2 grid grid-cols-1 gap-2
              @min-[15rem]:grid-cols-[2fr_3fr] @max-[24rem]:[&>button]:min-h-10!
              @min-[24rem]:flex @min-[24rem]:flex-wrap @min-[24rem]:justify-end">
              <Dialog.Close>
                <Button variant="soft" color="gray">
                  {t("取消")}</Button>
              </Dialog.Close>
              <Button
                variant="soft"
                disabled={createMutation.isPending || editing?.status === "approved" || editing?.status === "pending"}
                onClick={() => requestSave(false)}
              >
                {t("存为草稿")}</Button>
              <Button
                className="col-span-full!"
                disabled={createMutation.isPending}
                onClick={() => requestSave(true)}
              >
                {sandbox ? "发布到测试环境" : t("提交审核")}</Button>
            </div>
          </Flex>
        </Dialog.Content>
      </Dialog.Root>

      <AlertDialog.Root
        open={pendingCoverSubmit !== null}
        onOpenChange={(open) => {
          if (!open) setPendingCoverSubmit(null);
        }}
      >
        <AlertDialog.Content maxWidth="420px">
          <AlertDialog.Title>{t("封面比例提醒")}</AlertDialog.Title>
          <AlertDialog.Description size="2">
            {activeCoverProbe && t(
              "当前活动封面为 {1}×{2}，不是推荐的 5:4 横版，可能影响首页推流。是否仍要继续发布？",
              [activeCoverProbe.width, activeCoverProbe.height],
            )}
          </AlertDialog.Description>
          <Flex gap="3" mt="4" justify="end">
            <AlertDialog.Cancel>
              <Button variant="soft" color="gray">
                {t("返回修改")}</Button>
            </AlertDialog.Cancel>
            <AlertDialog.Action>
              <Button
                color="amber"
                onClick={() => {
                  const next = pendingCoverSubmit;
                  setPendingCoverSubmit(null);
                  if (next !== null) createMutation.mutate(next);
                }}
              >
                {t("仍然继续")}</Button>
            </AlertDialog.Action>
          </Flex>
        </AlertDialog.Content>
      </AlertDialog.Root>
      </div>
    </Page>
  );
}
