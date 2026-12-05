import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Badge,
  Button,
  Card,
  Flex,
  Heading,
  Select,
  Spinner,
  Text,
  TextField,
} from "@radix-ui/themes";
import { RocketLaunchIcon, StopCircleIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import {
  createResourceBoost,
  endResourceBoost,
  listResourceBoosts,
} from "~/api/astrobox/boost";
import { getCreatorCommentsSummary } from "~/api/astrobox/interactions";

export default function ResourceBoostPage() {
  const queryClient = useQueryClient();
  const [resourceId, setResourceId] = useState("");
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

  const createMutation = useMutation({
    mutationFn: () =>
      createResourceBoost({
        resourceId: resourceId.trim(),
        durationDays: Number(durationDays) || 7,
        weight: Number(weight) || 0.15,
        note: note.trim() || undefined,
      }),
    onSuccess: () => {
      toast.success("已开启推荐流静默加权推流");
      setNote("");
      void queryClient.invalidateQueries({ queryKey: ["creator-boosts"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "开启推流失败"),
  });

  const endMutation = useMutation({
    mutationFn: (boostId: string) => endResourceBoost(boostId),
    onSuccess: () => {
      toast.success("已结束该推流任务");
      void queryClient.invalidateQueries({ queryKey: ["creator-boosts"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "操作失败"),
  });

  const resources = resourcesQuery.data?.resources ?? [];
  const data = boostsQuery.data;
  const items = data?.items ?? [];

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-4 md:p-6">
      <div>
        <Heading size="6">作品推流</Heading>
        <Text size="2" color="gray">
          无需撰写专题文章，可直接为名下作品配置探索推荐流的静默算法加权（客户端不展示任何广告角标）。
        </Text>
      </div>

      <Card size="3">
        <Flex direction="column" gap="3">
          <Flex justify="between" align="center" wrap="wrap" gap="2">
            <Heading size="4">开启新推流</Heading>
            <Badge color="indigo" variant="soft">
              进行中 {data?.activeCount ?? 0} / {data?.maxActive ?? 5}
            </Badge>
          </Flex>

          <Flex gap="3" wrap="wrap" align="end">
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
              disabled={!resourceId.trim() || createMutation.isPending}
              onClick={() => createMutation.mutate()}
            >
              <RocketLaunchIcon size={15} />
              开启静默推流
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
                      <RocketLaunchIcon size={18} />
                    </div>
                  )}
                  <Flex direction="column" gap="1">
                    <Flex align="center" gap="2">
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
