import { ArticlePreview } from "~/components/ArticlePreview";
import { CommunityTranslations } from "~/components/CommunityTranslations";
import NoteImage from "~/components/NoteImage";
import { useCcI18n, ccT } from "~/i18n/core";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertDialog,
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
import { CheckIcon, ProhibitIcon, ShieldCheckIcon, StarIcon, TrashIcon, XIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import PageHeader from "~/components/page-header";
import Page from "~/layout/page";
import { useAccountState } from "~/logic/account/store";
import { listAdminEvents, reviewAdminEvent } from "~/api/astrobox/events";
import {
  type CommunityArticleItem,
  deleteAdminArticle,
  listAdminArticleBoosts,
  listAdminArticles,
  reviewAdminArticle,
  reviewAdminArticleBoost,
  setAdminArticleFeatured,
  setAdminArticleRecommendBlocked,
} from "~/api/astrobox/articles";
import {
  type AdminFeaturedNoteItem,
  deleteAdminNote,
  listAdminFeaturedNotes,
  setAdminNoteRecommendBlocked,
} from "~/api/astrobox/community-admin";

export default function AdminCommunityPage() {
  const { t } = useCcI18n();
  const queryClient = useQueryClient();
  const accountState = useAccountState();
  const roles = accountState.astrobox?.roles ?? [];
  const isAdmin = roles.includes("admin");
  const canDeleteContent = isAdmin || roles.includes("moderator");
  const [eventStatus, setEventStatus] = useState("pending");
  const [articleStatus, setArticleStatus] = useState("all");
  const [articleFeaturedFilter, setArticleFeaturedFilter] = useState<"all" | "true" | "false">("all");
  const [boostStatus, setBoostStatus] = useState("pending_review");
  const [rejectReasons, setRejectReasons] = useState<Record<string, string>>({});
  const [articleRejectReasons, setArticleRejectReasons] = useState<Record<string, string>>({});
  const [boostRejectReasons, setBoostRejectReasons] = useState<Record<string, string>>({});
  const [pendingDeleteArticle, setPendingDeleteArticle] = useState<CommunityArticleItem | null>(null);
  const [deleteArticleReason, setDeleteArticleReason] = useState("");
  const [pendingDeleteNote, setPendingDeleteNote] = useState<AdminFeaturedNoteItem | null>(null);
  const [deleteNoteReason, setDeleteNoteReason] = useState("");
  const [notesPage, setNotesPage] = useState(1);
  const [eventsPage, setEventsPage] = useState(1);
  const [articlesPage, setArticlesPage] = useState(1);
  const [boostsPage, setBoostsPage] = useState(1);
  const [blockedFilter, setBlockedFilter] = useState<"all" | "0" | "1">("all");

  const eventsQuery = useQuery({
    queryKey: ["admin-events", eventStatus, eventsPage],
    queryFn: () => listAdminEvents(eventStatus, eventsPage),
  });

  const articlesQuery = useQuery({
    queryKey: ["admin-articles", articleStatus, articleFeaturedFilter, articlesPage],
    queryFn: () => listAdminArticles(articleStatus, articlesPage, articleFeaturedFilter),
  });

  const articleBoostsQuery = useQuery({
    queryKey: ["admin-article-boosts", boostStatus, boostsPage],
    queryFn: () => listAdminArticleBoosts(boostStatus, boostsPage),
  });

  const notesQuery = useQuery({
    queryKey: ["admin-featured-notes", blockedFilter, notesPage],
    queryFn: () => listAdminFeaturedNotes(blockedFilter, notesPage),
  });

  const reviewArticleMutation = useMutation({
    mutationFn: ({
      articleId,
      decision,
      updatedAt,
      reason,
    }: {
      articleId: string;
      decision: "approved" | "rejected";
      updatedAt: string;
      reason?: string;
    }) => reviewAdminArticle(articleId, { decision, reason, updatedAt }),
    onSuccess: (_, vars) => {
      toast.success(vars.decision === "approved" ? t("已通过该专题投稿") : t("已驳回该专题投稿"));
      void queryClient.invalidateQueries({ queryKey: ["admin-articles"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : ccT("审核失败")),
  });

  const reviewArticleBoostMutation = useMutation({
    mutationFn: ({
      authorId,
      boostId,
      decision,
      reason,
    }: {
      authorId: string;
      boostId: string;
      decision: "approved" | "rejected";
      reason?: string;
    }) => reviewAdminArticleBoost(authorId, boostId, { decision, reason }),
    onSuccess: (_, vars) => {
      toast.success(
        vars.decision === "approved"
          ? t("已通过该文章推流申请，推流已开始生效")
          : t("已驳回该文章推流申请，额度已退回"),
      );
      void queryClient.invalidateQueries({ queryKey: ["admin-article-boosts"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : ccT("审核失败")),
  });

  const reviewMutation = useMutation({
    mutationFn: ({
      eventId,
      decision,
      updatedAt,
      reason,
    }: {
      eventId: string;
      decision: "approved" | "rejected";
      updatedAt: string;
      reason?: string;
    }) => reviewAdminEvent(eventId, { decision, reason, updatedAt }),
    onSuccess: (_, vars) => {
      toast.success(vars.decision === "approved" ? t("已通过该活动") : t("已驳回该活动"));
      void queryClient.invalidateQueries({ queryKey: ["admin-events"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : ccT("审核失败")),
  });

  const blockArticleMutation = useMutation({
    mutationFn: ({ articleId, blocked }: { articleId: string; blocked: boolean }) =>
      setAdminArticleRecommendBlocked(articleId, blocked),
    onSuccess: (_, vars) => {
      toast.success(vars.blocked ? t("已移出探索页专题推荐池") : t("已恢复专题进入推荐池"));
      void queryClient.invalidateQueries({ queryKey: ["admin-articles"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : ccT("操作失败")),
  });

  const featureArticleMutation = useMutation({
    mutationFn: ({ articleId, featured }: { articleId: string; featured: boolean }) =>
      setAdminArticleFeatured(articleId, featured),
    onSuccess: (_, vars) => {
      toast.success(vars.featured ? t("已设为管理员精选，可进入靠前推荐位") : t("已取消管理员精选"));
      void queryClient.invalidateQueries({ queryKey: ["admin-articles"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : ccT("操作失败")),
  });

  const deleteArticleMutation = useMutation({
    mutationFn: ({ articleId, reason }: { articleId: string; reason?: string }) =>
      deleteAdminArticle(articleId, reason),
    onSuccess: () => {
      toast.success(t("已永久删除该专题文章"));
      setPendingDeleteArticle(null);
      setDeleteArticleReason("");
      void queryClient.invalidateQueries({ queryKey: ["admin-articles"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-article-boosts"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : ccT("删除失败")),
  });

  const blockNoteMutation = useMutation({
    mutationFn: ({ commentId, blocked }: { commentId: string; blocked: boolean }) =>
      setAdminNoteRecommendBlocked({ commentId, blocked }),
    onSuccess: (_, vars) => {
      toast.success(vars.blocked ? t("已移出探索页推荐池") : t("已恢复进入推荐池"));
      void queryClient.invalidateQueries({ queryKey: ["admin-featured-notes"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : ccT("操作失败")),
  });

  const deleteNoteMutation = useMutation({
    mutationFn: ({ commentId, reason }: { commentId: string; reason?: string }) =>
      deleteAdminNote(commentId, reason),
    onSuccess: () => {
      toast.success(t("已永久删除该笔记"));
      setPendingDeleteNote(null);
      setDeleteNoteReason("");
      void queryClient.invalidateQueries({ queryKey: ["admin-featured-notes"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : ccT("删除失败")),
  });

  const events = eventsQuery.data?.items ?? [];
  const articles = articlesQuery.data?.items ?? [];
  const articleBoosts = articleBoostsQuery.data?.items ?? [];
  const notes = notesQuery.data?.items ?? [];

  return (
    <Page>
      <div className="flex flex-col gap-4 px-3 pb-8 pt-3 sm:px-5">
        <PageHeader
          title={t("社区审核与推荐池")}
          description={t("审核创作者提交的 Event 活动与社区专题投稿，并治理进入探索页推荐池的精选笔记")}
          icon={<ShieldCheckIcon size={25} className="text-purple-300" />}
        />

      <Tabs.Root defaultValue="events">
        <Tabs.List>
          <Tabs.Trigger value="events">{t("Event 审核")}</Tabs.Trigger>
          <Tabs.Trigger value="article-boosts">{t("文章推流审核")}</Tabs.Trigger>
          <Tabs.Trigger value="articles">{t("专题文章治理")}</Tabs.Trigger>
          <Tabs.Trigger value="notes">{t("笔记推荐池治理")}</Tabs.Trigger>
        </Tabs.List>

        <Tabs.Content value="events">
          <Flex direction="column" gap="3" mt="4">
            <Flex justify="end">
              <Select.Root value={eventStatus} onValueChange={value => { setEventStatus(value); setEventsPage(1); }}>
                <Select.Trigger />
                <Select.Content>
                  <Select.Item value="pending">{t("待审核")}</Select.Item>
                  <Select.Item value="approved">{t("已通过")}</Select.Item>
                  <Select.Item value="rejected">{t("已驳回")}</Select.Item>
                  <Select.Item value="all">{t("全部状态")}</Select.Item>
                </Select.Content>
              </Select.Root>
            </Flex>

            <Flex align="center" gap="2">
              <Button disabled={eventsPage === 1} onClick={() => setEventsPage(eventsPage - 1)}>{t("上一页")}</Button>
              {eventsPage}
              <Button disabled={!eventsQuery.data?.more} onClick={() => setEventsPage(eventsPage + 1)}>{t("下一页")}</Button>
            </Flex>
            {eventsQuery.isLoading ? (
              <Flex justify="center" py="8">
                <Spinner size="3" />
              </Flex>
            ) : events.length === 0 ? (
              <Card size="3">
                <Text size="2" color="gray">
                  {t("当前筛选下暂无 Event。")}</Text>
              </Card>
            ) : (
              events.map((ev) => (
                <Card key={ev.id} size="2">
                  <Flex direction="column" gap="3">
                    <Flex gap="4" wrap="wrap" align="start">
                      <img
                        src={ev.coverUrl}
                        alt={ev.title}
                        className="h-24 w-full sm:w-42 shrink-0 rounded-xl object-contain bg-white/5"
                      />
                      <Flex direction="column" gap="1.5" className="min-w-0 flex-1">
                        <Flex gap="2" align="center" wrap="wrap">
                          <Badge color="indigo">{ev.badgeLabel}</Badge>
                          {ev.tag && <Badge color="gray">{ev.tag}</Badge>}
                          <Badge variant="outline" color={ev.priority === "high" ? "orange" : "gray"}>
                            {ev.priority === "high" ? t("高优先度（预览图前）") : t("低优先度（预览图后）")}
                          </Badge>
                          <Text size="1" color="gray">
                            {t("作者：")}{ev.authorName}
                          </Text>
                        </Flex>
                        <Heading size="4">{ev.title}</Heading>
                        {ev.subtitle && (
                          <Text size="2" color="gray">
                            {ev.subtitle}
                          </Text>
                        )}
                        <Text size="1" color="gray">
                          {t("绑定作品：")}{ev.resourceIds.join("、")}
                        </Text>
                      </Flex>
                    </Flex>
                    <CommunityTranslations value={ev.translations ?? {}} event />
                    {ev.bodyMarkdown && (
                      <Text size="2" className="whitespace-pre-wrap rounded-lg bg-white/4 p-3">
                        {ev.bodyMarkdown}
                      </Text>
                    )}
                    <Flex gap="2" align="center" wrap="wrap">
                      <TextField.Root
                        className="flex-1 min-w-[200px]"
                        placeholder={t("驳回原因（可选）")}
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
                        disabled={reviewMutation.isPending || ev.status !== "pending"}
                        onClick={() =>
                          reviewMutation.mutate({
                            updatedAt: ev.updatedAt,
                            eventId: ev.id,
                            decision: "approved",
                          })
                        }
                      >
                        <CheckIcon size={14} weight="bold" /> {t("通过")}</Button>
                      <Button
                        color="red"
                        variant="soft"
                        disabled={reviewMutation.isPending || ev.status !== "pending"}
                        onClick={() =>
                          reviewMutation.mutate({
                            updatedAt: ev.updatedAt,
                            eventId: ev.id,
                            decision: "rejected",
                            reason: rejectReasons[ev.id],
                          })
                        }
                      >
                        <XIcon size={14} weight="bold" /> {t("驳回")}</Button>
                    </Flex>
                  </Flex>
                </Card>
              ))
            )}
          </Flex>
        </Tabs.Content>

        <Tabs.Content value="article-boosts">
          <Flex direction="column" gap="3" mt="4">
            <Flex justify="between" align="center" gap="2" wrap="wrap">
              <Text size="2" color="gray">
                {t("专题文章经 AI 初审可直接发布，但能否上推流（Boost）需人工审核。通过后从通过时刻起开始计时。")}
              </Text>
              <Select.Root
                value={boostStatus}
                onValueChange={(value) => {
                  setBoostStatus(value);
                  setBoostsPage(1);
                }}
              >
                <Select.Trigger />
                <Select.Content>
                  <Select.Item value="pending_review">{t("待审核")}</Select.Item>
                  <Select.Item value="active">{t("推流中")}</Select.Item>
                  <Select.Item value="rejected">{t("已驳回")}</Select.Item>
                  <Select.Item value="ended">{t("已结束")}</Select.Item>
                  <Select.Item value="all">{t("全部状态")}</Select.Item>
                </Select.Content>
              </Select.Root>
            </Flex>

            <Flex align="center" gap="2">
              <Button disabled={boostsPage === 1} onClick={() => setBoostsPage(boostsPage - 1)}>{t("上一页")}</Button>
              {boostsPage}
              <Button disabled={!articleBoostsQuery.data?.more} onClick={() => setBoostsPage(boostsPage + 1)}>{t("下一页")}</Button>
            </Flex>

            {articleBoostsQuery.isLoading ? (
              <Flex justify="center" py="8">
                <Spinner size="3" />
              </Flex>
            ) : articleBoosts.length === 0 ? (
              <Card size="3">
                <Text size="2" color="gray">{t("当前筛选下暂无文章推流申请。")}</Text>
              </Card>
            ) : (
              articleBoosts.map((boost) => (
                <Card key={boost.id} size="2">
                  <Flex direction="column" gap="3">
                    <Flex gap="4" wrap="wrap" align="start">
                      {boost.article?.coverUrl && (
                        <img
                          src={boost.article.coverUrl}
                          alt={boost.article.title}
                          className="size-24 shrink-0 rounded-xl bg-white/5 object-contain"
                        />
                      )}
                      <Flex direction="column" gap="1.5" className="min-w-0 flex-1">
                        <Flex gap="2" align="center" wrap="wrap">
                          <Badge
                            color={
                              boost.status === "pending_review"
                                ? "amber"
                                : boost.status === "active"
                                  ? "green"
                                  : boost.status === "rejected"
                                    ? "red"
                                    : "gray"
                            }
                          >
                            {boost.status === "pending_review"
                              ? t("待审核")
                              : boost.status === "active"
                                ? t("推流中")
                                : boost.status === "rejected"
                                  ? t("已驳回")
                                  : t("已结束")}
                          </Badge>
                          <Badge color="indigo" variant="soft">
                            +{Math.round(boost.weight * 100)}% · {boost.durationDays} {t("天")}
                          </Badge>
                          {boost.article?.tag && <Badge color="gray">{boost.article.tag}</Badge>}
                          <Text size="1" color="gray">
                            {t("申请人：")}{boost.authorName}
                          </Text>
                        </Flex>
                        <Heading size="4">{boost.article?.title ?? boost.articleId ?? boost.id}</Heading>
                        {boost.article?.introduction && (
                          <Text size="2" color="gray">{boost.article.introduction}</Text>
                        )}
                        {boost.note && (
                          <Text size="1" color="gray">{t("备注：")}{boost.note}</Text>
                        )}
                        {boost.reviewReason && (
                          <Text size="1" color="red">{t("审核意见：")}{boost.reviewReason}</Text>
                        )}
                      </Flex>
                    </Flex>
                    {boost.article && (
                      <details>
                        <summary className="cursor-pointer text-sm">{t("展开查看专题正文")}</summary>
                        <Text size="2" className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap rounded-lg bg-white/4 p-3">
                          {boost.article.bodyMarkdown}
                        </Text>
                      </details>
                    )}
                    {boost.status === "pending_review" && (
                      <Flex gap="2" align="center" wrap="wrap">
                        <TextField.Root
                          className="min-w-[200px] flex-1"
                          placeholder={t("驳回原因（可选）")}
                          value={boostRejectReasons[boost.id] ?? ""}
                          onChange={(e) =>
                            setBoostRejectReasons((prev) => ({
                              ...prev,
                              [boost.id]: e.target.value,
                            }))
                          }
                        />
                        <Button
                          color="green"
                          disabled={reviewArticleBoostMutation.isPending}
                          onClick={() =>
                            reviewArticleBoostMutation.mutate({
                              authorId: boost.authorId,
                              boostId: boost.id,
                              decision: "approved",
                            })
                          }
                        >
                          <CheckIcon size={14} weight="bold" /> {t("通过并生效")}
                        </Button>
                        <Button
                          color="red"
                          variant="soft"
                          disabled={reviewArticleBoostMutation.isPending}
                          onClick={() =>
                            reviewArticleBoostMutation.mutate({
                              authorId: boost.authorId,
                              boostId: boost.id,
                              decision: "rejected",
                              reason: boostRejectReasons[boost.id],
                            })
                          }
                        >
                          <XIcon size={14} weight="bold" /> {t("驳回")}
                        </Button>
                      </Flex>
                    )}
                  </Flex>
                </Card>
              ))
            )}
          </Flex>
        </Tabs.Content>

        <Tabs.Content value="articles">
          <Flex direction="column" gap="3" mt="4">
            <Flex justify="between" align="center" gap="3" wrap="wrap">
              <Text size="2" color="gray">
                {t("仅存在有效 Boost 的专题文章允许进入首页推荐；管理员可在此审核、治理或永久删除任意文章。")}
              </Text>
              <Flex gap="2" align="center">
                <Select.Root
                  value={articleFeaturedFilter}
                  onValueChange={(value) => {
                    setArticleFeaturedFilter(value as "all" | "true" | "false");
                    setArticlesPage(1);
                  }}
                >
                  <Select.Trigger />
                  <Select.Content>
                    <Select.Item value="all">{t("全部推荐层级")}</Select.Item>
                    <Select.Item value="true">{t("仅看管理员精选")}</Select.Item>
                    <Select.Item value="false">{t("仅看未精选")}</Select.Item>
                  </Select.Content>
                </Select.Root>
                <Select.Root value={articleStatus} onValueChange={value => { setArticleStatus(value); setArticlesPage(1); }}>
                  <Select.Trigger />
                  <Select.Content>
                    <Select.Item value="all">{t("全部状态")}</Select.Item>
                    <Select.Item value="approved">{t("已通过")}</Select.Item>
                    <Select.Item value="pending">{t("待审核")}</Select.Item>
                    <Select.Item value="rejected">{t("已驳回")}</Select.Item>
                  </Select.Content>
                </Select.Root>
              </Flex>
            </Flex>

            <Flex align="center" gap="2">
              <Button disabled={articlesPage === 1} onClick={() => setArticlesPage(articlesPage - 1)}>{t("上一页")}</Button>
              {articlesPage}
              <Button disabled={!articlesQuery.data?.more} onClick={() => setArticlesPage(articlesPage + 1)}>{t("下一页")}</Button>
            </Flex>
            {articlesQuery.isLoading ? (
              <Flex justify="center" py="8">
                <Spinner size="3" />
              </Flex>
            ) : articles.length === 0 ? (
              <Card size="3">
                <Text size="2" color="gray">
                  {t("当前筛选下暂无专题投稿。")}</Text>
              </Card>
            ) : (
              articles.map((article) => (
                <Card key={article.id} size="2">
                  <Flex direction="column" gap="3">
                    <Flex gap="4" wrap="wrap" align="start">
                      <img
                        src={article.coverUrl}
                        alt={article.title}
                        className="size-24 shrink-0 rounded-xl bg-white/5 object-contain"
                      />
                      <Flex direction="column" gap="1.5" className="min-w-0 flex-1">
                        <Flex gap="2" align="center" wrap="wrap">
                          <Badge color="indigo">{article.tag}</Badge>
                          {article.isAnnouncement && (
                            <Badge color="blue">{t("官方公告")}</Badge>
                          )}
                          {article.featured && (
                            <Badge color="amber">{t("管理员精选")}</Badge>
                          )}
                          {article.recommendBlocked && (
                            <Badge color="red">{t("已屏蔽推流")}</Badge>
                          )}
                          <Text size="1" color="gray">
                            {t("投稿人：")}{article.author.displayName}
                          </Text>
                        </Flex>
                        <Heading size="4">{article.title}</Heading>
                        <Text size="2" color="gray">
                          {article.introduction}
                        </Text>
                        <Text size="1" color="gray">
                          {t("引用作品：")}{article.resourceIds.join("、") || t("无")} {t("· 插件：")}{article.pluginNames.join("、") || t("无")}
                        </Text>
                      </Flex>
                    </Flex>
                    <details>
                      <summary className="cursor-pointer text-sm">{t("核对封面、正文和引用卡片")}</summary>
                      <ArticlePreview article={{ ...article, bodyMarkdown: article.bodyMarkdown || "" }} />
                    </details>
                    <CommunityTranslations value={article.translations ?? {}} />
                    {article.bodyMarkdown && (
                      <Text size="2" className="max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-white/4 p-3">
                        {article.bodyMarkdown}
                      </Text>
                    )}
                    <Flex gap="2" align="center" wrap="wrap">
                      <TextField.Root
                        className="min-w-[200px] flex-1"
                        placeholder={t("驳回原因（可选）")}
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
                        disabled={reviewArticleMutation.isPending || article.status === "approved"}
                        onClick={() =>
                          reviewArticleMutation.mutate({
                            updatedAt: article.updatedAt,
                            articleId: article.id,
                            decision: "approved",
                          })
                        }
                      >
                        <CheckIcon size={14} weight="bold" /> {article.status === "rejected" ? t("恢复发布") : t("通过")}</Button>
                      <Button
                        color="red"
                        variant="soft"
                        disabled={reviewArticleMutation.isPending || article.status === "rejected"}
                        onClick={() =>
                          reviewArticleMutation.mutate({
                            updatedAt: article.updatedAt,
                            articleId: article.id,
                            decision: "rejected",
                            reason: articleRejectReasons[article.id],
                          })
                        }
                      >
                        <XIcon size={14} weight="bold" /> {article.status === "approved" ? t("下架驳回") : t("驳回")}</Button>
                      {article.status === "approved" && isAdmin && !article.isAnnouncement && (
                        <Button
                          color={article.featured ? "gray" : "amber"}
                          variant={article.featured ? "soft" : "solid"}
                          disabled={featureArticleMutation.isPending}
                          onClick={() =>
                            featureArticleMutation.mutate({
                              articleId: article.id,
                              featured: !article.featured,
                            })
                          }
                        >
                          <StarIcon size={14} weight={article.featured ? "fill" : "regular"} />
                          {article.featured ? t("取消精选") : t("精选上靠前位")}
                        </Button>
                      )}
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
                          {article.recommendBlocked ? t("恢复推流") : t("移出推荐池")}
                        </Button>
                      )}
                      {canDeleteContent && (
                        <Button
                          color="red"
                          variant="solid"
                          disabled={deleteArticleMutation.isPending}
                          onClick={() => {
                            setPendingDeleteArticle(article);
                            setDeleteArticleReason(articleRejectReasons[article.id] ?? "");
                          }}
                        >
                          <TrashIcon size={14} />
                          {t("删除文章")}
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
                onValueChange={(v) => { setBlockedFilter(v as "all" | "0" | "1"); setNotesPage(1); }}
              >
                <Select.Trigger />
                <Select.Content>
                  <Select.Item value="all">{t("全部精选笔记")}</Select.Item>
                  <Select.Item value="0">{t("正常推荐中")}</Select.Item>
                  <Select.Item value="1">{t("已标记不被推荐")}</Select.Item>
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
                  {t("暂无精选笔记记录。")}</Text>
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
                          <Badge color="red">{t("不被推荐")}</Badge>
                        ) : (
                          <Badge color="green">{t("推荐池中")}</Badge>
                        )}
                      </Flex>
                      <Text size="2" className="whitespace-pre-wrap">
                        {note.content}
                      </Text>
                      {!!note.images?.length && <div className="flex flex-wrap gap-2">
                        {note.images.map((src, index) => <NoteImage key={index} src={src} />)}
                      </div>}
                    </Flex>
                    <Flex gap="2" align="center" wrap="wrap">
                      <Button
                        size="2"
                        variant={note.recommendBlocked ? "soft" : "solid"}
                        color={note.recommendBlocked ? "green" : "amber"}
                        disabled={blockNoteMutation.isPending}
                        onClick={() =>
                          blockNoteMutation.mutate({
                            commentId: note.commentId,
                            blocked: !note.recommendBlocked,
                          })
                        }
                      >
                        <ProhibitIcon size={14} />
                        {note.recommendBlocked ? t("恢复推荐") : t("标记不被推荐")}
                      </Button>
                      {canDeleteContent && (
                        <Button
                          size="2"
                          variant="solid"
                          color="red"
                          disabled={deleteNoteMutation.isPending}
                          onClick={() => {
                            setPendingDeleteNote(note);
                            setDeleteNoteReason("");
                          }}
                        >
                          <TrashIcon size={14} />
                          {t("删除笔记")}
                        </Button>
                      )}
                    </Flex>
                  </Flex>
                </Card>
              ))
            )}
            <Flex justify="end" align="center" gap="2">
              <Button variant="soft" disabled={notesPage <= 1} onClick={() => setNotesPage(notesPage - 1)}>{t("上一页")}</Button>
              {notesPage}
              <Button variant="soft" disabled={!notesQuery.data?.more} onClick={() => setNotesPage(notesPage + 1)}>{t("下一页")}</Button>
            </Flex>
          </Flex>
        </Tabs.Content>
      </Tabs.Root>

      <AlertDialog.Root
        open={pendingDeleteArticle !== null}
        onOpenChange={(open) => {
          if (!open && !deleteArticleMutation.isPending) {
            setPendingDeleteArticle(null);
            setDeleteArticleReason("");
          }
        }}
      >
        <AlertDialog.Content maxWidth="480px">
          <AlertDialog.Title>{t("确认永久删除这篇文章？")}</AlertDialog.Title>
          <AlertDialog.Description>
            {t("删除后无法恢复，文章正文及其关联评论、运营加权将被一并清除。")}
          </AlertDialog.Description>
          {pendingDeleteArticle && (
            <div className="mt-3 flex min-w-0 flex-col gap-2 rounded-xl border border-white/10 bg-black/25 px-3 py-2.5">
              <p className="break-words text-sm font-medium text-white">
                {pendingDeleteArticle.title}
              </p>
              <p className="line-clamp-3 break-words text-[13px] leading-relaxed text-white/60">
                {pendingDeleteArticle.introduction}
              </p>
              <div className="flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-xs text-white/45">
                <span>{t("投稿人：")}{pendingDeleteArticle.author.displayName}</span>
                <span>{pendingDeleteArticle.tag}</span>
              </div>
            </div>
          )}
          <div className="mt-3">
            <TextField.Root
              placeholder={t("删除原因（可选，记入审计日志）")}
              value={deleteArticleReason}
              onChange={(e) => setDeleteArticleReason(e.target.value)}
            />
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <AlertDialog.Cancel>
              <Button variant="soft" color="gray" disabled={deleteArticleMutation.isPending}>
                {t("取消")}
              </Button>
            </AlertDialog.Cancel>
            <Button
              color="red"
              disabled={deleteArticleMutation.isPending || !pendingDeleteArticle}
              onClick={() => {
                if (!pendingDeleteArticle) return;
                deleteArticleMutation.mutate({
                  articleId: pendingDeleteArticle.id,
                  reason: deleteArticleReason,
                });
              }}
            >
              {t("确认删除")}
            </Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Root>

      <AlertDialog.Root
        open={pendingDeleteNote !== null}
        onOpenChange={(open) => {
          if (!open && !deleteNoteMutation.isPending) {
            setPendingDeleteNote(null);
            setDeleteNoteReason("");
          }
        }}
      >
        <AlertDialog.Content maxWidth="480px">
          <AlertDialog.Title>{t("确认永久删除这条笔记？")}</AlertDialog.Title>
          <AlertDialog.Description>
            {t("删除后无法恢复，该笔记及其全部回复将被一并清除。")}
          </AlertDialog.Description>
          {pendingDeleteNote && (
            <div className="mt-3 flex min-w-0 flex-col gap-2 rounded-xl border border-white/10 bg-black/25 px-3 py-2.5">
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-white/55">
                <span>{pendingDeleteNote.senderDisplayName}</span>
                <span>{pendingDeleteNote.resourceName}</span>
              </div>
              <p className="max-h-32 overflow-y-auto whitespace-pre-wrap break-words text-[13px] leading-relaxed text-white/75">
                {pendingDeleteNote.content}
              </p>
            </div>
          )}
          <div className="mt-3">
            <TextField.Root
              placeholder={t("删除原因（可选，记入审计日志）")}
              value={deleteNoteReason}
              onChange={(e) => setDeleteNoteReason(e.target.value)}
            />
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <AlertDialog.Cancel>
              <Button variant="soft" color="gray" disabled={deleteNoteMutation.isPending}>
                {t("取消")}
              </Button>
            </AlertDialog.Cancel>
            <Button
              color="red"
              disabled={deleteNoteMutation.isPending || !pendingDeleteNote}
              onClick={() => {
                if (!pendingDeleteNote) return;
                deleteNoteMutation.mutate({
                  commentId: pendingDeleteNote.commentId,
                  reason: deleteNoteReason,
                });
              }}
            >
              {t("确认删除")}
            </Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Root>
      </div>
    </Page>
  );
}
