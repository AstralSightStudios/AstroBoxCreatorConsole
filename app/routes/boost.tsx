import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Badge,
  Button,
  Callout,
  Card,
  Flex,
  Heading,
  SegmentedControl,
  Select,
  Spinner,
  Text,
  TextField,
} from "@radix-ui/themes";
import { ArticleIcon, LockIcon, RocketLaunchIcon, StopCircleIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import {
  createResourceBoost,
  endResourceBoost,
  listResourceBoosts,
  type BoostTargetType,
} from "~/api/astrobox/boost";
import { listMyArticles } from "~/api/astrobox/articles";
import { getCreatorCommentsSummary } from "~/api/astrobox/interactions";
import { ApiError } from "~/api/astrobox/request";
import { hasCreatorPro } from "~/logic/account/permissions";
import { useDisplayAccount } from "~/logic/account/store";

export default function ResourceBoostPage() {
  const queryClient = useQueryClient();
  const account = useDisplayAccount();
  const [targetType, setTargetType] = useState<BoostTargetType>("resource");
  const [resourceId, setResourceId] = useState("");
  const [articleId, setArticleId] = useState("");
  const [durationDays, setDurationDays] = useState("7");
  const [weight, setWeight] = useState("0.15");
  const [note, setNote] = useState("");

  const boostsQuery = useQuery({
    queryKey: ["creator-boosts"],
    queryFn: () => listResourceBoosts(),
  });

  const resourcesQuery = useQuery({
    queryKey: ["creator-comments-summary"],
    queryFn: () => getCreatorCommentsSummary(),
  });

  const articlesQuery = useQuery({
    queryKey: ["my-articles"],
    queryFn: () => listMyArticles(),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      createResourceBoost({
        targetType,
        resourceId: targetType === "resource" ? resourceId.trim() : undefined,
        articleId: targetType === "article" ? articleId.trim() : undefined,
        durationDays: Number(durationDays) || 7,
        weight: Number(weight) || 0.15,
        note: note.trim() || undefined,
      }),
    onSuccess: () => {
      toast.success(
        targetType === "article"
          ? "已开启专题探索流加权推流"
          : "已开启作品推荐流静默加权推流",
      );
      setNote("");
      void queryClient.invalidateQueries({ queryKey: ["creator-boosts"] });
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 402) {
        toast.error("内容推流需要 CreatorPro 会员");
        return;
      }
      toast.error(err instanceof Error ? err.message : "开启推流失败");
    },
  });

  const endMutation = useMutation({
    mutationFn: (boostId: string) => endResourceBoost(boostId),
    onSuccess: () => {
      toast.success("已结束该推流任务");
      void queryClient.invalidateQueries({ queryKey: ["creator-boosts"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "操作失败"),
  });

  const data = boostsQuery.data;
  const eligible = data?.eligible ?? hasCreatorPro(account.plan);
  const resources = resourcesQuery.data?.resources ?? [];
  const approvedArticles = (articlesQuery.data?.items ?? []).filter(
    (a) => a.status === "approved" && !a.recommendBlocked,
  );
  const items = data?.items ?? [];

  const targetReady =
    targetType === "article" ? Boolean(articleId.trim()) : Boolean(resourceId.trim());

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-4 md:p-6">
      <div>
        <Flex align="center" gap="2">
          <Heading size="6">内容推流</Heading>
          <Badge color="amber" variant="soft">
            CreatorPro 专属
          </Badge>
        </Flex>
        <Text size="2" color="gray">
          为名下作品（无需撰写专题）或已过审专题文章开启探索推荐流静默算法加权，客户端不展示广告角标。
        </Text>
      </div>

      {!eligible && (
        <Callout.Root color="amber" variant="soft">
          <Callout.Icon>
            <LockIcon size={16} />
          </Callout.Icon>
          <Callout.Text>
            内容推流功能需要 <strong>CreatorPro</strong> 会员。升级后可为名下作品与已发布专题开启静默算法加权推流。
          </Callout.Text>
        </Callout.Root>
      )}

      <Card size="3">
        <Flex direction="column" gap="3">
          <Flex justify="between" align="center" wrap="wrap" gap="2">
            <Flex align="center" gap="3" wrap="wrap">
              <Heading size="4">开启新推流</Heading>
              <SegmentedControl.Root
                size="1"
                value={targetType}
                onValueChange={(v) => setTargetType(v as BoostTargetType)}
              >
                <SegmentedControl.Item value="resource">推流作品</SegmentedControl.Item>
                <SegmentedControl.Item value="article">推流专题文章</SegmentedControl.Item>
              </SegmentedControl.Root>
            </Flex>
            <Badge color="indigo" variant="soft">
              进行中 {data?.activeCount ?? 0} / {data?.maxActive ?? 5}
            </Badge>
          </Flex>

          <Flex gap="3" wrap="wrap" align="end">
            {targetType === "resource" ? (
              <label className="flex flex-1 min-w-[220px] flex-col gap-1">
                <Text size="2" weight="medium">
                  选择作品
                </Text>
                {resources.length > 0 ? (
                  <Select.Root value={resourceId} onValueChange={setResourceId}>
                    <Select.Trigger placeholder="选择要推流的作品..." />
                    <Select.Content>
                      {resources.map((res) => (
                        <Select.Item key={res.resourceId} value={res.resourceId}>
                          {res.resourceName || res.resourceId}
                        </Select.Item>
                      ))}
                    </Select.Content>
                  </Select.Root>
                ) : (
                  <TextField.Root
                    placeholder="输入作品 ID"
                    value={resourceId}
                    onChange={(e) => setResourceId(e.target.value)}
                  />
                )}
              </label>
            ) : (
              <label className="flex flex-1 min-w-[220px] flex-col gap-1">
                <Text size="2" weight="medium">
                  选择已过审专题文章
                </Text>
                {approvedArticles.length > 0 ? (
                  <Select.Root value={articleId} onValueChange={setArticleId}>
                    <Select.Trigger placeholder="选择要推流的专题..." />
                    <Select.Content>
                      {approvedArticles.map((art) => (
                        <Select.Item key={art.id} value={art.id}>
                          {art.title}
                        </Select.Item>
                      ))}
                    </Select.Content>
                  </Select.Root>
                ) : (
                  <Text size="2" color="gray">
                    暂无已过审且可推荐的专题文章，请先前往「投稿文章」发布。
                  </Text>
                )}
              </label>
            )}

            <label className="flex w-32 flex-col gap-1">
              <Text size="2" weight="medium">
                推流时长
              </Text>
              <Select.Root value={durationDays} onValueChange={setDurationDays}>
                <Select.Trigger />
                <Select.Content>
                  <Select.Item value="3">3 天</Select.Item>
                  <Select.Item value="7">7 天</Select.Item>
                  <Select.Item value="14">14 天</Select.Item>
                  <Select.Item value="30">30 天</Select.Item>
                </Select.Content>
              </Select.Root>
            </label>

            <label className="flex w-36 flex-col gap-1">
              <Text size="2" weight="medium">
                算法加权档位
              </Text>
              <Select.Root value={weight} onValueChange={setWeight}>
                <Select.Trigger />
                <Select.Content>
                  <Select.Item value="0.1">温和 (+10%)</Select.Item>
                  <Select.Item value="0.15">标准 (+15%)</Select.Item>
                  <Select.Item value="0.22">强力 (+22%)</Select.Item>
                </Select.Content>
              </Select.Root>
            </label>
          </Flex>

          <Flex gap="3" wrap="wrap" align="end">
            <label className="flex flex-1 min-w-[220px] flex-col gap-1">
              <Text size="2" weight="medium">
                备注（仅自己可见）
              </Text>
              <TextField.Root
                value={note}
                maxLength={140}
                placeholder="例如：大版本更新首周推流"
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            <Button
              disabled={!eligible || !targetReady || createMutation.isPending}
              onClick={() => createMutation.mutate()}
            >
              <RocketLaunchIcon size={15} />
              {eligible ? "开启静默推流" : "需要 CreatorPro"}
            </Button>
          </Flex>
        </Flex>
      </Card>

      <Flex direction="column" gap="3">
        <Heading size="4">推流记录</Heading>
        {boostsQuery.isLoading ? (
          <Flex justify="center" py="6">
            <Spinner size="3" />
          </Flex>
        ) : items.length === 0 ? (
          <Card size="2">
            <Text size="2" color="gray">
              暂无推流记录。
            </Text>
          </Card>
        ) : (
          items.map((item) => (
            <Card key={item.id} size="2">
              <Flex justify="between" align="center" gap="3" wrap="wrap">
                <Flex align="center" gap="3">
                  {item.resourceIcon ? (
                    <img
                      src={item.resourceIcon}
                      alt={item.resourceName}
                      className="h-11 w-11 rounded-xl bg-white/5 object-cover"
                    />
                  ) : (
                    <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/5">
                      {item.targetType === "article" ? (
                        <ArticleIcon size={18} />
                      ) : (
                        <RocketLaunchIcon size={18} />
                      )}
                    </div>
                  )}
                  <Flex direction="column" gap="1">
                    <Flex align="center" gap="2" wrap="wrap">
                      <Badge variant="soft" color={item.targetType === "article" ? "purple" : "blue"}>
                        {item.targetType === "article" ? "专题文章" : "作品"}
                      </Badge>
                      <Text weight="medium">{item.resourceName}</Text>
                      <Badge color={item.effectiveActive ? "green" : "gray"} variant="soft">
                        {item.effectiveActive ? `生效中 (+${Math.round(item.weight * 100)}%)` : "已结束"}
                      </Badge>
                    </Flex>
                    <Text size="1" color="gray">
                      {new Date(item.startsAt).toLocaleDateString()} ~ {new Date(item.endsAt).toLocaleDateString()}
                      {item.note ? ` · ${item.note}` : ""}
                    </Text>
                  </Flex>
                </Flex>

                {item.effectiveActive && (
                  <Button
                    size="2"
                    variant="soft"
                    color="amber"
                    disabled={endMutation.isPending}
                    onClick={() => endMutation.mutate(item.id)}
                  >
                    <StopCircleIcon size={14} />
                    提前停止
                  </Button>
                )}
              </Flex>
            </Card>
          ))
        )}
      </Flex>
    </div>
  );
}
