import { useCcI18n, ccT } from "~/i18n/core";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Avatar,
  Badge,
  Button,
  Callout,
  Card,
  Flex,
  Select,
  Separator,
  Spinner,
  Text,
} from "~/components/ScaleAwareThemes";
import {
  GiftIcon,
  HeartIcon,
  ProhibitIcon,
  StarIcon,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import PageHeader from "~/components/page-header";
import Page from "~/layout/page";
import {
  featureCreatorComment,
  getCreatorCommentsSummary,
  listCreatorComments,
  type CreatorCommentItem,
} from "~/api/astrobox/interactions";
import { ApiError } from "~/api/astrobox/request";
import { hasCreatorPlusOrAbove } from "~/logic/account/permissions";
import { useDisplayAccount } from "~/logic/account/store";
import NoteImage from "~/components/NoteImage";

export default function FeaturedNotesPage() {
  const { t } = useCcI18n();
  const queryClient = useQueryClient();
  const account = useDisplayAccount();
  const canFeatureNotes = hasCreatorPlusOrAbove(account.plan);
  const [selectedResourceId, setSelectedResourceId] = useState<string>("all");
  const [page, setPage] = useState(1);
  const [onlyFeatured, setOnlyFeatured] = useState(false);

  const summaryQuery = useQuery({
    queryKey: ["creator-comments-summary"],
    queryFn: () => getCreatorCommentsSummary(),
  });

  const notesQuery = useQuery({
    queryKey: ["creator-notes", selectedResourceId, onlyFeatured, page],
    queryFn: () =>
      listCreatorComments({
        resourceId: selectedResourceId === "all" ? undefined : selectedResourceId,
        onlyNotes: true,
        onlyFeatured,
        page,
        pageSize: 50,
      }),
  });

  const featureMutation = useMutation({
    mutationFn: ({ commentId, featured }: { commentId: string; featured: boolean }) =>
      featureCreatorComment({ commentId, featured }),
    onSuccess: (res, vars) => {
      toast.success(
        vars.featured
          ? res.entersExplorePool === false
            ? t("已精选到作品页（{1}/{2}），暂不参与推荐", [res.featuredCount, res.maxFeatured])
            : t("已精选入探索推荐池（当前作品 {1}/{2}）", [res.featuredCount, res.maxFeatured])
          : t("已取消精选（当前作品 {1}/{2}）", [res.featuredCount, res.maxFeatured]),
      );
      void queryClient.invalidateQueries({ queryKey: ["creator-notes"] });
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 402) {
        toast.error(ccT("精选社区笔记需要 CreatorPlus 或更高档位会员"));
        return;
      }
      if (err instanceof ApiError && err.status === 409) {
        toast.error(ccT("该作品最多精选 5 条笔记，请先取消一条旧精选后再替换"));
        return;
      }
      toast.error(err instanceof Error ? err.message : ccT("操作失败"));
    },
  });

  const comments = notesQuery.data?.comments ?? [];
  const resources = summaryQuery.data?.resources ?? [];

  return (
    <Page>
      <div className="flex flex-col gap-4 px-3 pb-8 pt-3 sm:px-5">
        <PageHeader
          title={t("精选笔记")}
          description={t("挑选高质量用户长评评测（每作品最多 5 条），进入探索页「社区笔记」推荐池为作品引流")}
          icon={<StarIcon size={25} className="text-purple-300" />}
          action={
            <Flex align="center" gap="2" wrap="wrap">
              <Select.Root
                value={selectedResourceId}
                onValueChange={value => { setSelectedResourceId(value); setPage(1); }}
              >
                <Select.Trigger placeholder={t("筛选作品")} />
                <Select.Content>
                  <Select.Item value="all">{t("全部作品")}</Select.Item>
                  {resources.map((res) => (
                    <Select.Item key={res.resourceId} value={res.resourceId}>
                      {res.resourceName}
                    </Select.Item>
                  ))}
                </Select.Content>
              </Select.Root>
              <Button
                variant={onlyFeatured ? "solid" : "soft"}
                color="amber"
                onClick={() => { setOnlyFeatured(v => !v); setPage(1); }}
              >
                <StarIcon size={15} weight={onlyFeatured ? "fill" : "regular"} />
                {t("只看已精选")}</Button>
            </Flex>
          }
        />

      {!canFeatureNotes && (
        <Callout.Root color="purple" variant="soft">
          <Callout.Text>
            {t("精选需要")} <strong>CreatorPlus</strong> {t("或更高档位会员。每件作品最多精选 5 条，已精选的笔记可随时取消。")}</Callout.Text>
        </Callout.Root>
      )}

      <Callout.Root color="amber" variant="soft">
        <Callout.Icon>
          <GiftIcon size={18} />
        </Callout.Icon>
        <Callout.Text>
          {t("小贴士：被你精选的笔记会随机进入 AstroBox 探索页「社区笔记」推荐池，相当于为你的作品持续免费推流。不妨在社区里发起一个小奖池或赠码活动，鼓励大家写出更走心的体验评测！")}</Callout.Text>
      </Callout.Root>

      {notesQuery.isLoading ? (
        <Flex justify="center" py="9">
          <Spinner size="3" />
        </Flex>
      ) : comments.length === 0 ? (
        <Card size="3">
          <Flex direction="column" align="center" py="6" gap="2">
            <Text size="3" weight="medium">
              {onlyFeatured ? t("还没有已精选的笔记") : t("暂无符合条件的长评或笔记")}
            </Text>
            <Text size="2" color="gray">
              {t("用户在资源页发布笔记或撰写 ≥ 30 字的长评后，会出现在这里供你挑选。")}</Text>
          </Flex>
        </Card>
      ) : (
        <Flex direction="column" gap="3">
          {comments.map((item: CreatorCommentItem) => {
            const count = item.featuredCount ?? 1;
            return (
              <Card key={item.id} size="2">
                <Flex direction="column" gap="3">
                  <Flex justify="between" align="start" gap="3" wrap="wrap">
                    <Flex align="center" gap="2.5">
                      <Avatar
                        size="2"
                        radius="full"
                        src={item.senderAvatar || undefined}
                        fallback={(item.senderDisplayName || "U").slice(0, 1)}
                      />
                      <div>
                        <Flex align="center" gap="2" wrap="wrap">
                          <Text size="2" weight="medium">
                            {item.senderDisplayName}
                          </Text>
                          <Badge variant="soft" color="gray">
                            {item.resourceName}
                          </Badge>
                          {item.isNote && (
                            <Badge variant="soft" color="indigo">
                              {t("社区笔记")}</Badge>
                          )}
                          {item.isFeatured && !item.isSelf && (
                            <Badge variant="solid" color={canFeatureNotes ? "amber" : "gray"}>
                              {canFeatureNotes && !item.recommendBlocked
                                ? t("已精选 · 探索推流（{1}/5）", [count])
                                : t("已精选 · 仅作品页展示（{1}/5）", [count])}
                            </Badge>
                          )}
                          {item.recommendBlocked && (
                            <Badge variant="soft" color="red">
                              <ProhibitIcon size={12} /> {t("已被管理员限制推荐")}</Badge>
                          )}
                        </Flex>
                        <Text size="1" color="gray">
                          {new Date(item.timestamp).toLocaleString()}
                        </Text>
                      </div>
                    </Flex>

                    {(!item.isSelf || item.isFeatured) && <Button
                      size="2"
                      variant={item.isFeatured ? "soft" : "solid"}
                      color={item.isFeatured ? "gray" : "amber"}
                      disabled={featureMutation.isPending || (!canFeatureNotes && !item.isFeatured)}
                      onClick={() =>
                        featureMutation.mutate({
                          commentId: item.id,
                          featured: !item.isFeatured,
                        })
                      }
                    >
                      <StarIcon
                        size={14}
                        weight={item.isFeatured ? "fill" : "regular"}
                      />
                      {item.isFeatured
                        ? t("取消精选")
                        : canFeatureNotes
                          ? t("精选入池")
                          : t("需要 CreatorPlus")}
                    </Button>}
                  </Flex>

                  <Text size="2" className="whitespace-pre-wrap leading-relaxed">
                    {item.content}
                  </Text>
                  {!!item.images?.length && <div className="flex gap-2 overflow-x-auto">
                    {item.images.map(src => <NoteImage key={src} src={src} />)}
                  </div>}

                  <Separator size="4" />
                  <Flex align="center" gap="3">
                    <Flex align="center" gap="1" className="opacity-70">
                      <HeartIcon size={14} />
                      <Text size="1">{item.likes}</Text>
                    </Flex>
                    <Text size="1" color="gray">
                      {item.content.trim().length} {t("字")}</Text>
                  </Flex>
                </Flex>
              </Card>
            );
          })}
        </Flex>
      )}
      {(page > 1 || (notesQuery.data?.total ?? 0) > 50) && <Flex justify="end" align="center" gap="2">
        <Button variant="soft" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t("上一页")}</Button>
        {page}
        <Button variant="soft" disabled={page * 50 >= (notesQuery.data?.total ?? 0)} onClick={() => setPage(page + 1)}>{t("下一页")}</Button>
      </Flex>}
      </div>
    </Page>
  );
}
