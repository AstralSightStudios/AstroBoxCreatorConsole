import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Avatar,
  Badge,
  Button,
  Card,
  Flex,
  Heading,
  Select,
  Spinner,
  Tabs,
  Text,
  TextField,
} from "~/components/ScaleAwareThemes";
import { CheckIcon, ProhibitIcon, ShieldCheckIcon, XIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import PageHeader from "~/components/page-header";
import Page from "~/layout/page";
import { listAdminEvents, reviewAdminEvent } from "~/api/astrobox/events";
import {
  listAdminArticles,
  reviewAdminArticle,
  setAdminArticleRecommendBlocked,
} from "~/api/astrobox/articles";
import {
  listAdminFeaturedNotes,
  setAdminNoteRecommendBlocked,
} from "~/api/astrobox/community-admin";

export default function AdminCommunityPage() {
  const queryClient = useQueryClient();
  const [eventStatus, setEventStatus] = useState("pending");
  const [articleStatus, setArticleStatus] = useState("pending");
  const [rejectReasons, setRejectReasons] = useState<Record<string, string>>({});
  const [articleRejectReasons, setArticleRejectReasons] = useState<Record<string, string>>({});
  const [blockedFilter, setBlockedFilter] = useState<"all" | "0" | "1">("all");

  const eventsQuery = useQuery({
    queryKey: ["admin-events", eventStatus],
    queryFn: () => listAdminEvents(eventStatus),
  });

  const articlesQuery = useQuery({
    queryKey: ["admin-articles", articleStatus],
    queryFn: () => listAdminArticles(articleStatus),
  });

  const notesQuery = useQuery({
    queryKey: ["admin-featured-notes", blockedFilter],
    queryFn: () => listAdminFeaturedNotes(blockedFilter),
  });

  const reviewArticleMutation = useMutation({
    mutationFn: ({
      articleId,
      decision,
      reason,
    }: {
      articleId: string;
      decision: "approved" | "rejected";
      reason?: string;
    }) => reviewAdminArticle(articleId, { decision, reason }),
    onSuccess: (_, vars) => {
      toast.success(vars.decision === "approved" ? "已通过该专题投稿" : "已驳回该专题投稿");
      void queryClient.invalidateQueries({ queryKey: ["admin-articles"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "审核失败"),
  });

  const reviewMutation = useMutation({
    mutationFn: ({
      eventId,
      decision,
      reason,
    }: {
      eventId: string;
      decision: "approved" | "rejected";
      reason?: string;
    }) => reviewAdminEvent(eventId, { decision, reason }),
    onSuccess: (_, vars) => {
      toast.success(vars.decision === "approved" ? "已通过该活动" : "已驳回该活动");
      void queryClient.invalidateQueries({ queryKey: ["admin-events"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "审核失败"),
  });

  const blockArticleMutation = useMutation({
    mutationFn: ({ articleId, blocked }: { articleId: string; blocked: boolean }) =>
      setAdminArticleRecommendBlocked(articleId, blocked),
    onSuccess: (_, vars) => {
      toast.success(vars.blocked ? "已移出探索页专题推荐池" : "已恢复专题进入推荐池");
      void queryClient.invalidateQueries({ queryKey: ["admin-articles"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "操作失败"),
  });

  const blockNoteMutation = useMutation({
    mutationFn: ({ commentId, blocked }: { commentId: string; blocked: boolean }) =>
      setAdminNoteRecommendBlocked({ commentId, blocked }),
    onSuccess: (_, vars) => {
      toast.success(vars.blocked ? "已移出探索页推荐池" : "已恢复进入推荐池");
      void queryClient.invalidateQueries({ queryKey: ["admin-featured-notes"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "操作失败"),
  });

  const events = eventsQuery.data?.items ?? [];
  const articles = articlesQuery.data?.items ?? [];
  const notes = notesQuery.data?.items ?? [];

  return (
    <Page>
      <div className="flex flex-col gap-4 px-3 pb-8 pt-3 sm:px-5">
        <PageHeader
          title="社区审核与推荐池"
          description="审核创作者提交的 Event 活动与社区专题投稿，并治理进入探索页推荐池的精选笔记"
          icon={<ShieldCheckIcon size={25} className="text-purple-300" />}
        />

      <Tabs.Root defaultValue="events">
        <Tabs.List>
          <Tabs.Trigger value="events">Event 审核</Tabs.Trigger>
          <Tabs.Trigger value="articles">专题投稿审核</Tabs.Trigger>
          <Tabs.Trigger value="notes">笔记推荐池治理</Tabs.Trigger>
        </Tabs.List>

        <Tabs.Content value="events">
          <Flex direction="column" gap="3" mt="4">
            <Flex justify="end">
              <Select.Root value={eventStatus} onValueChange={setEventStatus}>
                <Select.Trigger />
                <Select.Content>
                  <Select.Item value="pending">待审核</Select.Item>
                  <Select.Item value="approved">已通过</Select.Item>
                  <Select.Item value="rejected">已驳回</Select.Item>
                  <Select.Item value="all">全部状态</Select.Item>
                </Select.Content>
              </Select.Root>
            </Flex>

            {eventsQuery.isLoading ? (
              <Flex justify="center" py="8">
                <Spinner size="3" />
              </Flex>
            ) : events.length === 0 ? (
              <Card size="3">
                <Text size="2" color="gray">
                  当前筛选下暂无 Event。
                </Text>
              </Card>
            ) : (
              events.map((ev) => (
                <Card key={ev.id} size="2">
                  <Flex direction="column" gap="3">
                    <Flex gap="4" wrap="wrap" align="start">
                      <img
                        src={ev.coverUrl}
                        alt={ev.title}
                        className="h-24 w-42 shrink-0 rounded-xl object-cover bg-white/5"
                      />
                      <Flex direction="column" gap="1.5" className="min-w-0 flex-1">
                        <Flex gap="2" align="center" wrap="wrap">
                          <Badge color="indigo">{ev.badgeLabel}</Badge>
                          <Badge variant="outline" color={ev.priority === "high" ? "orange" : "gray"}>
                            {ev.priority === "high" ? "高优先度（预览图前）" : "低优先度（预览图后）"}
                          </Badge>
                          <Text size="1" color="gray">
                            作者：{ev.authorName}
                          </Text>
                        </Flex>
                        <Heading size="4">{ev.title}</Heading>
                        {ev.subtitle && (
                          <Text size="2" color="gray">
                            {ev.subtitle}
                          </Text>
                        )}
                        <Text size="1" color="gray">
                          绑定作品：{ev.resourceIds.join("、")}
                        </Text>
                      </Flex>
                    </Flex>
                    {ev.bodyMarkdown && (
                      <Text size="2" className="whitespace-pre-wrap rounded-lg bg-white/4 p-3">
                        {ev.bodyMarkdown}
                      </Text>
                    )}
                    <Flex gap="2" align="center" wrap="wrap">
                      <TextField.Root
                        className="flex-1 min-w-[200px]"
                        placeholder="驳回原因（可选）"
                        value={rejectReasons[ev.id] ?? ""}
                        onChange={(e) =>
                          setRejectReasons((prev) => ({
                            ...prev,
                            [ev.id]: e.target.value,
                          }))
                        }
                      />
                      <Button
                        color="green"
                        disabled={reviewMutation.isPending}
                        onClick={() =>
                          reviewMutation.mutate({
                            eventId: ev.id,
                            decision: "approved",
                          })
                        }
                      >
                        <CheckIcon size={14} weight="bold" /> 通过
                      </Button>
                      <Button
                        color="red"
                        variant="soft"
                        disabled={reviewMutation.isPending}
                        onClick={() =>
                          reviewMutation.mutate({
                            eventId: ev.id,
                            decision: "rejected",
                            reason: rejectReasons[ev.id],
                          })
                        }
                      >
                        <XIcon size={14} weight="bold" /> 驳回
                      </Button>
                    </Flex>
                  </Flex>
                </Card>
              ))
            )}
          </Flex>
        </Tabs.Content>

        <Tabs.Content value="articles">
          <Flex direction="column" gap="3" mt="4">
            <Flex justify="end">
              <Select.Root value={articleStatus} onValueChange={setArticleStatus}>
                <Select.Trigger />
                <Select.Content>
                  <Select.Item value="pending">待审核</Select.Item>
                  <Select.Item value="approved">已通过</Select.Item>
                  <Select.Item value="rejected">已驳回</Select.Item>
                  <Select.Item value="all">全部状态</Select.Item>
                </Select.Content>
              </Select.Root>
            </Flex>

            {articlesQuery.isLoading ? (
              <Flex justify="center" py="8">
                <Spinner size="3" />
              </Flex>
            ) : articles.length === 0 ? (
              <Card size="3">
                <Text size="2" color="gray">
                  当前筛选下暂无专题投稿。
                </Text>
              </Card>
            ) : (
              articles.map((article) => (
                <Card key={article.id} size="2">
                  <Flex direction="column" gap="3">
                    <Flex gap="4" wrap="wrap" align="start">
                      <img
                        src={article.coverUrl}
                        alt={article.title}
                        className="h-24 w-42 shrink-0 rounded-xl bg-white/5 object-cover"
                      />
                      <Flex direction="column" gap="1.5" className="min-w-0 flex-1">
                        <Flex gap="2" align="center" wrap="wrap">
                          <Badge color="indigo">{article.tag}</Badge>
                          {article.recommendBlocked && (
                            <Badge color="red">已屏蔽推流</Badge>
                          )}
                          <Text size="1" color="gray">
                            投稿人：{article.author.displayName}
                          </Text>
                        </Flex>
                        <Heading size="4">{article.title}</Heading>
                        <Text size="2" color="gray">
                          {article.introduction}
                        </Text>
                        <Text size="1" color="gray">
                          引用作品：{article.resourceIds.join("、") || "无"} · 插件：{article.pluginNames.join("、") || "无"}
                        </Text>
                      </Flex>
                    </Flex>
                    {article.bodyMarkdown && (
                      <Text size="2" className="max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-white/4 p-3">
                        {article.bodyMarkdown}
                      </Text>
                    )}
                    <Flex gap="2" align="center" wrap="wrap">
                      <TextField.Root
                        className="min-w-[200px] flex-1"
                        placeholder="驳回原因（可选）"
                        value={articleRejectReasons[article.id] ?? ""}
                        onChange={(e) =>
                          setArticleRejectReasons((prev) => ({
                            ...prev,
                            [article.id]: e.target.value,
                          }))
                        }
                      />
                      <Button
                        color="green"
                        disabled={reviewArticleMutation.isPending}
                        onClick={() =>
                          reviewArticleMutation.mutate({
                            articleId: article.id,
                            decision: "approved",
                          })
                        }
                      >
                        <CheckIcon size={14} weight="bold" /> 通过
                      </Button>
                      <Button
                        color="red"
                        variant="soft"
                        disabled={reviewArticleMutation.isPending}
                        onClick={() =>
                          reviewArticleMutation.mutate({
                            articleId: article.id,
                            decision: "rejected",
                            reason: articleRejectReasons[article.id],
                          })
                        }
                      >
                        <XIcon size={14} weight="bold" /> 驳回
                      </Button>
                      {article.status === "approved" && (
                        <Button
                          color={article.recommendBlocked ? "green" : "amber"}
                          variant="soft"
                          disabled={blockArticleMutation.isPending}
                          onClick={() =>
                            blockArticleMutation.mutate({
                              articleId: article.id,
                              blocked: !article.recommendBlocked,
                            })
                          }
                        >
                          <ProhibitIcon size={14} />
                          {article.recommendBlocked ? "恢复推流" : "移出推荐池"}
                        </Button>
                      )}
                    </Flex>
                  </Flex>
                </Card>
              ))
            )}
          </Flex>
        </Tabs.Content>

        <Tabs.Content value="notes">
          <Flex direction="column" gap="3" mt="4">
            <Flex justify="end">
              <Select.Root
                value={blockedFilter}
                onValueChange={(v) => setBlockedFilter(v as "all" | "0" | "1")}
              >
                <Select.Trigger />
                <Select.Content>
                  <Select.Item value="all">全部精选笔记</Select.Item>
                  <Select.Item value="0">正常推荐中</Select.Item>
                  <Select.Item value="1">已标记不被推荐</Select.Item>
                </Select.Content>
              </Select.Root>
            </Flex>

            {notesQuery.isLoading ? (
              <Flex justify="center" py="8">
                <Spinner size="3" />
              </Flex>
            ) : notes.length === 0 ? (
              <Card size="3">
                <Text size="2" color="gray">
                  暂无精选笔记记录。
                </Text>
              </Card>
            ) : (
              notes.map((note) => (
                <Card key={note.commentId} size="2">
                  <Flex justify="between" align="start" gap="3" wrap="wrap">
                    <Flex direction="column" gap="2" className="min-w-0 flex-1">
                      <Flex align="center" gap="2" wrap="wrap">
                        <Avatar
                          size="1"
                          radius="full"
                          src={note.senderAvatar || undefined}
                          fallback={(note.senderDisplayName || "U").slice(0, 1)}
                        />
                        <Text size="2" weight="medium">
                          {note.senderDisplayName}
                        </Text>
                        <Badge variant="soft">{note.resourceName}</Badge>
                        {note.recommendBlocked ? (
                          <Badge color="red">不被推荐</Badge>
                        ) : (
                          <Badge color="green">推荐池中</Badge>
                        )}
                      </Flex>
                      <Text size="2" className="whitespace-pre-wrap">
                        {note.content}
                      </Text>
                    </Flex>
                    <Button
                      size="2"
                      variant={note.recommendBlocked ? "soft" : "solid"}
                      color={note.recommendBlocked ? "green" : "red"}
                      disabled={blockNoteMutation.isPending}
                      onClick={() =>
                        blockNoteMutation.mutate({
                          commentId: note.commentId,
                          blocked: !note.recommendBlocked,
                        })
                      }
                    >
                      <ProhibitIcon size={14} />
                      {note.recommendBlocked ? "恢复推荐" : "标记不被推荐"}
                    </Button>
                  </Flex>
                </Card>
              ))
            )}
          </Flex>
        </Tabs.Content>
      </Tabs.Root>
      </div>
    </Page>
  );
}
