import { useCcI18n, ccT } from "~/i18n/core";
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertDialog,
  Badge,
  Button,
  Card,
  Flex,
  Heading,
  SegmentedControl,
  Select,
  Spinner,
  Text,
  TextField,
} from "~/components/ScaleAwareThemes";
import { RocketLaunchIcon, StopCircleIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import PageHeader from "~/components/page-header";
import Page from "~/layout/page";
import {
  createResourceBoost,
  endResourceBoost,
  listBoostTargetOptions,
  listResourceBoosts,
  type ResourceBoostItem,
  type ResourceBoostListResponse,
} from "~/api/astrobox/boost";
import { useAccountState } from "~/logic/account/store";
const WEIGHTS = [
  { percent: 10, label: "温和" },
  { percent: 15, label: "标准" },
  { percent: 22, label: "强力" },
];
const creditFormat = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });
const credits = (units: number) => creditFormat.format(units / 100);
const dateTime = (value: string) => new Date(value).toLocaleString(undefined, {
  year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit",
});

function refreshInterval(data?: ResourceBoostListResponse) {
  if (!data?.quota?.tier) return false;
  const times = [
    data.quota.cancellations.resetsAt,
    ...Object.values(data.blockedTargets ?? {}),
    ...data.items.filter((item) => item.effectiveActive).flatMap((item) => [item.endsAt, item.cancelDeadlineAt]),
  ];
  const now = Date.now();
  const next = Math.min(...times.flatMap((time) => {
    const timestamp = time ? Date.parse(time) : NaN;
    return timestamp > now ? [timestamp - now] : [];
  }));
  return Number.isFinite(next) ? Math.max(1000, Math.min(86_400_000, next + 1000)) : false;
}

export default function ResourceBoostPage() {
  const { t } = useCcI18n();
  const { astrobox } = useAccountState();
  if (!astrobox?.token) {
    return (
      <Page>
        <div className="flex flex-col gap-4 px-3 pb-8 pt-3 sm:px-5">
          <PageHeader
            title={t("内容推流")}
            description={t("作品、插件、专题和活动共享推流额度。活动须已过审且未结束，活动结束后停止展示。")}
            icon={<RocketLaunchIcon size={25} className="text-purple-300" />}
          />
          <Text size="2" color="gray">{t("请登录 AstroBox 账号")}</Text>
        </div>
      </Page>
    );
  }
  const account = astrobox.username || astrobox.email;
  return <BoostContent key={account} account={account} />;
}

function BoostContent({ account }: { account: string }) {
  const { t } = useCcI18n();
  const queryClient = useQueryClient();
  const boostsKey = ["creator-boosts", account];
  const [targetType, setTargetType] = useState<"resource" | "plugin" | "article" | "event">("resource");
  const [targetId, setTargetId] = useState("");
  const [search, setSearch] = useState("");
  const [targetQuery, setTargetQuery] = useState("");
  const [durationDays, setDurationDays] = useState("7");
  const [weight, setWeight] = useState("15");
  const [note, setNote] = useState("");
  const [cancelId, setCancelId] = useState<string | null>(null);
  const activeSection = useRef<HTMLElement>(null);

  const boostsQuery = useQuery({
    queryKey: boostsKey,
    queryFn: listResourceBoosts,
    refetchInterval: (query) => refreshInterval(query.state.data),
  });
  const data = boostsQuery.data;
  const quota = data?.quota;
  const eligible = !!quota?.tier;
  const targetsQuery = useQuery({
    queryKey: ["creator-boost-options", account, targetType, targetQuery],
    queryFn: () => listBoostTargetOptions(targetType, targetQuery),
    enabled: eligible,
  });

  const refreshBoosts = () => queryClient.invalidateQueries({ queryKey: boostsKey });
  // 发起或撤销后立即采用写接口返回的记录，随后重新获取共享额度和其他任务状态。
  const updateRecord = (item: ResourceBoostItem) => {
    queryClient.setQueryData<ResourceBoostListResponse>(boostsKey, previous => previous && ({
      ...previous,
      items: [item, ...previous.items.filter(entry => entry.id !== item.id)],
    }));
  };
  const createMutation = useMutation({
    mutationFn: createResourceBoost,
    onSuccess: async ({ item }) => {
      updateRecord(item);
      if (item.status === "pending_review") {
        toast.success(t("已提交推流审核，审核通过后开始计时并生效"));
      } else {
        toast.success(t("已开启推流"), item.canCancel ? {
          action: { label: t("撤销推流"), onClick: () => setCancelId(item.id) },
        } : undefined);
      }
      setNote("");
      requestAnimationFrame(() => activeSection.current?.scrollIntoView({ block: "start" }));
      await refreshBoosts();
    },
    onError: (err) => {
      toast.error(err.message || ccT("开启推流失败"));
      void refreshBoosts();
    },
  });
  const endMutation = useMutation({
    mutationFn: endResourceBoost,
    onSuccess: async ({ item }) => {
      updateRecord(item);
      toast.success(t("推流已撤销，次数与额度已退回"));
      setCancelId(null);
      await refreshBoosts();
    },
    onError: (err) => {
      toast.error(err.message || ccT("撤销推流失败"));
      setCancelId(null);
      void refreshBoosts();
    },
  });

  const targets = targetsQuery.data?.items ?? [];
  const items = data?.items ?? [];
  const active = items.filter(item => item.effectiveActive || item.status === "pending_review");
  const history = items.filter(item => !item.effectiveActive && item.status !== "pending_review");
  const cancelling = active.find(item => item.id === cancelId && item.canCancel);
  const targetLabel = targetType === "event" ? t("活动") : targetType === "article" ? t("专题文章") : targetType === "plugin" ? t("插件") : t("作品");
  const selectedDuration = quota?.durationOptions.find((option) => String(option.days) === durationDays);
  const cost = Number(durationDays) * Number(weight);
  const blockedAt = (id: string) => data?.blockedTargets?.[`${targetType}:${id}`];
  const duplicateUntil = blockedAt(targetId);
  const mutationPending = createMutation.isPending || endMutation.isPending;
  const canCreate = Boolean(quota?.tier && targets.some((target) => target.id === targetId) && selectedDuration && !duplicateUntil &&
    quota.starts.remaining > 0 && quota.credits.remaining >= cost && !mutationPending);

  function renderRecord(item: ResourceBoostItem) {
    const unlock = item.reuseAt ?? data?.blockedTargets?.[
      item.targetType === "event" ? `event:${item.eventId}` : item.targetType === "article" ? `article:${item.articleId}` : `${item.targetType ?? "resource"}:${item.resourceId}`
    ];
    const isPending = item.status === "pending_review";
    const isRejected = item.status === "rejected";
    const reason = item.cancelUnavailableReason;
    const withdrawal = isPending
      ? t("待人工审核，审核通过后从通过时刻起开始计时；审核前可随时撤回，不消耗本月撤销次数")
      : item.canCancel && item.cancelDeadlineAt
      ? t("可在 {1} 前撤销", [dateTime(item.cancelDeadlineAt)])
      : reason === "expired" ? t("已超过撤销时限")
      : reason === "membership" || !eligible ? t("撤销需要有效的创作者会员")
      : reason === "limit" || !quota?.cancellations.remaining ? t("本月撤销次数已用完")
      : item.cancelDeadlineAt ? t("已超过撤销时限") : t("当前无法撤销");
    return (
      <Card key={item.id} size="2">
        <Flex justify="between" align="center" gap="3" wrap="wrap">
          <Flex align="center" gap="3" className="min-w-0 flex-1 basis-60">
            {item.resourceIcon ? (
              <img src={item.resourceIcon} alt="" className="size-11 shrink-0 rounded-xl object-cover" />
            ) : (
              <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-white/5"><RocketLaunchIcon size={18} /></div>
            )}
            <Flex direction="column" gap="1" minWidth="0">
              <Flex align="center" gap="2" wrap="wrap">
                <Text weight="medium" className="break-all">{item.resourceName}</Text>
                <Badge color="gray" variant="outline">{item.targetType === "event" ? t("活动") : item.targetType === "article" ? t("专题") : item.targetType === "plugin" ? t("插件") : t("作品")}</Badge>
                <Badge color={isPending ? "amber" : isRejected ? "red" : item.effectiveActive ? "green" : "gray"}>
                  {isPending
                    ? t("待审核")
                    : isRejected
                      ? t("已驳回")
                      : item.cancelledAt
                        ? t("已撤销")
                        : item.paused
                          ? t("暂停展示，仍计时")
                          : item.effectiveActive
                            ? t("生效中")
                            : t("已结束")}
                </Badge>
              </Flex>
              <Text size="1" color="gray">
                {isPending
                  ? `${item.durationDays ?? 7} ${t("天")} · +${Math.round(item.weight * 100)}%`
                  : `${dateTime(item.startsAt)} – ${dateTime(item.endsAt)} · +${Math.round(item.weight * 100)}%`}
                {item.creditUnits != null ? ` · ${item.cancelledAt || isRejected ? t("已退回") : isPending ? t("预占") : t("消耗")} ${credits(item.creditUnits)} ${t("额度")}` : ""}
              </Text>
              {(item.effectiveActive || isPending) && <Text size="2" color={item.canCancel ? "amber" : "gray"}>{withdrawal}</Text>}
              {isRejected && item.reviewReason && (
                <Text size="1" color="red">{t("驳回原因：")}{item.reviewReason}</Text>
              )}
              {!isRejected && unlock && Date.parse(unlock) > Date.now() && (
                <Text size="1" color="gray">{t("下次可推流时间为 {1}", [dateTime(unlock)])}</Text>
              )}
              {item.note && <Text size="1" color="gray" className="break-all">{item.note}</Text>}
            </Flex>
          </Flex>
          {(item.effectiveActive || isPending) && (
            <Button size="2" variant="soft" color="amber" disabled={!item.canCancel || mutationPending}
              onClick={() => setCancelId(item.id)}>
              <StopCircleIcon size={16} />{isPending ? t("撤回申请") : t("撤销推流")}
            </Button>
          )}
        </Flex>
      </Card>
    );
  }

  return (
    <Page>
      <div className="flex flex-col gap-4 px-3 pb-8 pt-3 sm:px-5">
        <PageHeader
          title={t("内容推流")}
          description={t("作品、插件、专题和活动共享推流额度。活动须已过审且未结束，活动结束后停止展示。")}
          icon={<RocketLaunchIcon size={25} className="text-purple-300" />}
        />

      {boostsQuery.isLoading && <Flex justify="center" py="6"><Spinner size="3" /></Flex>}
      {boostsQuery.isError && (
        <Flex gap="3" align="center">
          <Text size="2" color="red">{boostsQuery.error.message}</Text>
          <Button variant="soft" onClick={() => void boostsQuery.refetch()}>{t("重试")}</Button>
        </Flex>
      )}
      {data && !eligible && (
        <Text size="2" color="gray">{quota ? t("推流需要 CreatorPlus 或 CreatorPro 会员") : t("暂时无法获取推流额度")}</Text>
      )}

      {active.length > 0 && (
        <section ref={activeSection} className="flex scroll-mt-16 flex-col gap-3">
          <Flex align="center" gap="2">
            <Heading size="4">{t("正在推流")}</Heading>
            <Badge color="green">{active.length}</Badge>
          </Flex>
          {active.map(renderRecord)}
        </section>
      )}

      {quota?.tier && (
        <Card size="3">
          <Flex direction="column" gap="4">
            <Flex justify="between" align="center" wrap="wrap" gap="2">
              <Heading size="4">{t("开启推流")}</Heading>
              <Badge color="indigo" variant="soft">{quota.tier}</Badge>
            </Flex>
            <Flex gap="3" wrap="wrap">
              <Text size="2">{t("近")} {quota.windowDays} {t("天剩余次数")} <strong>{quota.starts.remaining} / {quota.starts.limit}</strong></Text>
              <Text size="2">{t("剩余额度")} <strong>{credits(quota.credits.remaining)} / {credits(quota.credits.limit)}</strong></Text>
              <Text size="2" title={t("{1}（本地时间）重置", [dateTime(quota.cancellations.resetsAt)])}>
                {t("本月剩余撤销次数")} <strong>{quota.cancellations.remaining} / {quota.cancellations.limit}</strong>
              </Text>
            </Flex>
            <details className="rounded-xl bg-white/5 px-3 py-2 text-sm">
              <summary className="cursor-pointer">{t("额度、撤销与推荐规则")}</summary>
              <div className="mt-2 grid gap-2 leading-relaxed text-white/70">
                <p>{t("四类内容共享近 30 天的次数和额度。额度按天数 × 加权比例计算，到期仍计入用量。同一账号对同一内容从发起时起 30 天内只能推流一次，提前撤销也不会缩短间隔。作品推流也会提高精选笔记的推荐机会。")}</p>
                <p>{t("3、7 天方案可在 24 小时内直接撤销，14、30 天方案为 48 小时，无需审批。退还次数与额度，撤销次数按 UTC 自然月重置。30 天标准档需 4.5 点，强力档需 6.6 点，超过 CreatorPlus 上限。")}</p>
                <p>{t("推流内容在推荐流中将优先于普通推送展示。专题文章的推流申请需经管理员或版主审核后才会开始计时生效，若被驳回将自动退回次数与额度。")}</p>
              </div>
            </details>
            <SegmentedControl.Root
              value={targetType}
              onValueChange={(value) => {
                setTargetType(value === "event" || value === "article" || value === "plugin" ? value : "resource");
                setTargetId("");
                setSearch("");
                setTargetQuery("");
              }}
              aria-label={t("推流内容类型")}
            >
              <SegmentedControl.Item value="resource">{t("作品")}</SegmentedControl.Item>
              <SegmentedControl.Item value="plugin">{t("插件")}</SegmentedControl.Item>
              <SegmentedControl.Item value="article">{t("专题文章")}</SegmentedControl.Item>
              <SegmentedControl.Item value="event">{t("活动")}</SegmentedControl.Item>
            </SegmentedControl.Root>

            <Flex asChild gap="2">
              <form onSubmit={(event) => {
                event.preventDefault();
                setTargetId("");
                const query = search.trim();
                if (query === targetQuery) void targetsQuery.refetch();
                else setTargetQuery(query);
              }}>
                <TextField.Root className="min-w-0 flex-1" aria-label={t("{1}名称或 ID", [targetLabel])} placeholder={t("{1}名称或 ID", [targetLabel])} maxLength={128}
                  value={search} onChange={(event) => setSearch(event.target.value)} />
                <Button type="submit" variant="soft" loading={targetsQuery.isFetching}>{t("搜索")}</Button>
              </form>
            </Flex>

            <Flex gap="3" wrap="wrap" align="end">
              <label className="flex min-w-[200px] flex-1 flex-col gap-1">
                <Text size="2" weight="medium">{targetLabel}</Text>
                {targetsQuery.isError ? (
                  <Text size="2" color="red">{targetsQuery.error.message}</Text>
                ) : (
                  <Select.Root value={targetId} onValueChange={setTargetId} disabled={!targets.length}>
                    <Select.Trigger placeholder={targetsQuery.isPending ? t("正在加载") : targets.length ? t("选择{1}", [targetLabel]) : t("未找到可推流的{1}", [targetLabel])} />
                    <Select.Content>
                      {targets.map((target) => (
                        <Select.Item key={target.id} value={target.id}>
                          {target.title}{blockedAt(target.id) ? t("（已推流）") : ""}
                        </Select.Item>
                      ))}
                    </Select.Content>
                  </Select.Root>
                )}
              </label>
              <label className="flex w-28 flex-col gap-1">
                <Text size="2" weight="medium">{t("推流时长")}</Text>
                <Select.Root value={durationDays} onValueChange={setDurationDays}>
                  <Select.Trigger />
                  <Select.Content>
                    {quota.durationOptions.map((option) => (
                      <Select.Item key={option.days} value={String(option.days)}>{option.days} {t("天")}</Select.Item>
                    ))}
                  </Select.Content>
                </Select.Root>
              </label>
              <label className="flex w-36 flex-col gap-1">
                <Text size="2" weight="medium">{t("算法加权")}</Text>
                <Select.Root value={weight} onValueChange={setWeight}>
                  <Select.Trigger />
                  <Select.Content>
                    {WEIGHTS.map((option) => (
                      <Select.Item key={option.percent} value={String(option.percent)}>{t(option.label)} (+{option.percent}%)</Select.Item>
                    ))}
                  </Select.Content>
                </Select.Root>
              </label>
            </Flex>

            <Flex gap="3" wrap="wrap" align="end">
              <label className="flex min-w-[200px] flex-1 flex-col gap-1">
                <Text size="2" weight="medium">{t("备注（仅自己可见）")}</Text>
                <TextField.Root value={note} maxLength={140} onChange={(event) => setNote(event.target.value)} />
              </label>
              <Button disabled={!canCreate} loading={createMutation.isPending} onClick={() => {
                const target = targetType === "event" ? { targetType, eventId: targetId } : targetType === "article"
                  ? { targetType, articleId: targetId } : { targetType, resourceId: targetId };
                createMutation.mutate({ ...target, durationDays: Number(durationDays), weight: Number(weight) / 100, note: note.trim() || undefined });
              }}>
                <RocketLaunchIcon size={15} />
                {t("开启推流")}</Button>
            </Flex>
            <Flex gap="3" wrap="wrap" aria-live="polite">
              <Text size="2" color={cost > quota.credits.remaining ? "red" : "gray"}>{t("本次消耗")} {credits(cost)} {t("额度")}</Text>
              {targetType === "article" && (
                <Text size="2" color="amber">{t("专题文章推流需经人工审核，通过后才会开始计时生效；驳回自动退回额度。")}</Text>
              )}
              <Text size="1" color="gray">{t("内容下架、修改待审或停止推荐期间仍计时，不补偿。")}</Text>
              {selectedDuration && <Text size="2" color={quota.cancellations.remaining ? "gray" : "amber"}>
                {quota.cancellations.remaining ? t("发起后 {1} 小时内可撤销", [selectedDuration.cancelWithinDays * 24]) : t("本月撤销次数已用完")}
              </Text>}
              {duplicateUntil && <Text size="2" color="amber">{t("该内容可于")} {dateTime(duplicateUntil)} {t("再次推流")}</Text>}
              {!quota.starts.remaining && quota.nextReleaseAt && (
                <Text size="2" color="amber">{t("下一次配额释放于")} {dateTime(quota.nextReleaseAt)}</Text>
              )}
            </Flex>
          </Flex>
        </Card>
      )}

      {history.length > 0 && (
        <Flex direction="column" gap="3">
          <Heading size="4">{t("推流记录")}</Heading>
          {history.map(renderRecord)}
        </Flex>
      )}

      <AlertDialog.Root open={!!cancelling} onOpenChange={(open) => { if (!open && !endMutation.isPending) setCancelId(null); }}>
        <AlertDialog.Content maxWidth="420px">
          <AlertDialog.Title>{t("撤销推流")}</AlertDialog.Title>
          <AlertDialog.Description size="2">
            {t("撤销「{1}」将退回发起次数和额度，并使用本月 1 次撤销机会。", [cancelling?.resourceName ?? ""])}
            {cancelling?.reuseAt && t("下次可推流时间为 {1}", [dateTime(cancelling.reuseAt)])}</AlertDialog.Description>
          <Flex gap="3" mt="4" justify="end">
            <AlertDialog.Cancel><Button variant="soft" color="gray" disabled={endMutation.isPending}>{t("继续推流")}</Button></AlertDialog.Cancel>
            <Button color="amber" disabled={!cancelling || createMutation.isPending} loading={endMutation.isPending} onClick={() => { if (cancelling) endMutation.mutate(cancelling.id); }}>{t("确认撤销")}</Button>
          </Flex>
        </AlertDialog.Content>
      </AlertDialog.Root>
      </div>
    </Page>
  );
}
