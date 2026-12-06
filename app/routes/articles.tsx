import { useCcI18n, ccT } from "~/i18n/core";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Badge,
  Button,
  Card,
  Dialog,
  Flex,
  Heading,
  Spinner,
  Switch,
  Text,
  TextArea,
  TextField,
} from "~/components/ScaleAwareThemes";
import {
  ArticleIcon,
  CubeIcon,
  PaperPlaneTiltIcon,
  PlusIcon,
  PuzzlePieceIcon,
  TrashIcon,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import PageHeader from "~/components/page-header";
import Page from "~/layout/page";
import {
  createMyArticle,
  deleteMyArticle,
  listMyArticles,
  submitMyArticle,
  type ArticleStatus,
} from "~/api/astrobox/articles";

const STATUS_META: Record<
  ArticleStatus,
  { label: string; color: "gray" | "amber" | "green" | "red" }
> = {
  draft: { label: "草稿", color: "gray" },
  pending: { label: "审核中", color: "amber" },
  approved: { label: "已发布", color: "green" },
  rejected: { label: "已驳回", color: "red" },
};

export default function ArticlesPage() {
  const { t } = useCcI18n();
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);

  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [tag, setTag] = useState(t("专题推荐"));
  const [introduction, setIntroduction] = useState("");
  const [coverUrl, setCoverUrl] = useState("");
  const [accentColor, setAccentColor] = useState("");
  const [textToBlack, setTextToBlack] = useState(false);
  const [bodyMarkdown, setBodyMarkdown] = useState("");
  const [insertResourceId, setInsertResourceId] = useState("");
  const [insertPluginName, setInsertPluginName] = useState("");

  const articlesQuery = useQuery({
    queryKey: ["my-articles"],
    queryFn: () => listMyArticles(),
  });

  const createMutation = useMutation({
    mutationFn: (submitImmediately: boolean) =>
      createMyArticle({
        title: title.trim(),
        subtitle: subtitle.trim() || undefined,
        tag: tag.trim() || t("社区专题"),
        introduction: introduction.trim(),
        coverUrl: coverUrl.trim(),
        accentColor: accentColor.trim() || undefined,
        textToBlack,
        bodyMarkdown,
        submitImmediately,
      }),
    onSuccess: (_, submitImmediately) => {
      toast.success(submitImmediately ? t("专题已提交审核") : t("已保存为草稿"));
      setDialogOpen(false);
      setTitle("");
      setSubtitle("");
      setIntroduction("");
      setCoverUrl("");
      setAccentColor("");
      setTextToBlack(false);
      setBodyMarkdown("");
      void queryClient.invalidateQueries({ queryKey: ["my-articles"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : ccT("创建专题失败")),
  });

  const submitMutation = useMutation({
    mutationFn: (id: string) => submitMyArticle(id),
    onSuccess: () => {
      toast.success(t("已提交审核"));
      void queryClient.invalidateQueries({ queryKey: ["my-articles"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : ccT("提交失败")),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteMyArticle(id),
    onSuccess: () => {
      toast.success(t("已删除专题"));
      void queryClient.invalidateQueries({ queryKey: ["my-articles"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : ccT("删除失败")),
  });

  const appendResourceDirective = () => {
    const id = insertResourceId.trim();
    if (!id) return;
    setBodyMarkdown((prev) => `${prev}${prev.endsWith("\n") || !prev ? "" : "\n\n"}::resource{id="${id}"}\n`);
    setInsertResourceId("");
  };

  const appendPluginDirective = () => {
    const name = insertPluginName.trim();
    if (!name) return;
    setBodyMarkdown((prev) => `${prev}${prev.endsWith("\n") || !prev ? "" : "\n\n"}::plugin{name="${name}"}\n`);
    setInsertPluginName("");
  };

  const canSubmit =
    title.trim().length >= 2 &&
    introduction.trim().length >= 5 &&
    /^https?:\/\//.test(coverUrl.trim()) &&
    bodyMarkdown.trim().length >= 20;

  const items = articlesQuery.data?.items ?? [];

  return (
    <Page>
      <div className="flex flex-col gap-4 px-3 pb-8 pt-3 sm:px-5">
        <PageHeader
          title={t("投稿文章")}
          description={t("所有登录用户均可投稿社区专题。正文中引用过的作品将自动反向关联到作品详情页「关联专题」中。")}
          icon={<ArticleIcon size={25} className="text-purple-300" />}
          action={
            <Button onClick={() => setDialogOpen(true)}>
              <PlusIcon size={16} />
              {t("撰写新专题")}</Button>
          }
        />

      {articlesQuery.isLoading ? (
        <Flex justify="center" py="9">
          <Spinner size="3" />
        </Flex>
      ) : items.length === 0 ? (
        <Card size="3">
          <Flex direction="column" align="center" gap="3" py="6">
            <ArticleIcon size={36} className="opacity-50" />
            <Text size="2" color="gray">
              {t("还没有投稿过专题文章，分享你的作品盘点、评测或使用指南吧。")}</Text>
            <Button variant="soft" onClick={() => setDialogOpen(true)}>
              {t("开始撰写")}</Button>
          </Flex>
        </Card>
      ) : (
        <Flex direction="column" gap="3">
          {items.map((article) => {
            const statusMeta = STATUS_META[article.status ?? "draft"];
            return (
              <Card key={article.id} size="2">
                <Flex gap="4" wrap="wrap" align="start">
                  <img
                    src={article.coverUrl}
                    alt={article.title}
                    className="h-24 w-42 shrink-0 rounded-xl bg-white/5 object-cover"
                  />
                  <Flex direction="column" gap="1.5" className="min-w-0 flex-1">
                    <Flex align="center" gap="2" wrap="wrap">
                      <Badge color="indigo">{article.tag}</Badge>
                      <Badge color={statusMeta.color} variant="soft">
                        {t(statusMeta.label)}
                      </Badge>
                    </Flex>
                    <Heading size="4">{article.title}</Heading>
                    <Text size="2" color="gray">
                      {article.introduction}
                    </Text>
                    {(article.resourceIds.length > 0 || article.pluginNames.length > 0) && (
                      <Text size="1" color="gray">
                        {t("关联作品：")}{article.resourceIds.length} {t("个 · 关联插件：")}{article.pluginNames.length} {t("个")}</Text>
                    )}
                    {article.reviewReason && (
                      <Text size="1" color="red">
                        {t("审核意见：")}{article.reviewReason}
                      </Text>
                    )}
                  </Flex>
                  <Flex gap="2" align="center">
                    {(article.status === "draft" || article.status === "rejected") && (
                      <Button
                        size="2"
                        variant="soft"
                        disabled={submitMutation.isPending}
                        onClick={() => submitMutation.mutate(article.id)}
                      >
                        <PaperPlaneTiltIcon size={14} />
                        {t("提交审核")}</Button>
                    )}
                    <Button
                      size="2"
                      variant="ghost"
                      color="red"
                      disabled={deleteMutation.isPending}
                      onClick={() => deleteMutation.mutate(article.id)}
                    >
                      <TrashIcon size={14} />
                    </Button>
                  </Flex>
                </Flex>
              </Card>
            );
          })}
        </Flex>
      )}

      <Dialog.Root open={dialogOpen} onOpenChange={setDialogOpen}>
        <Dialog.Content maxWidth="640px">
          <Dialog.Title>{t("撰写社区专题")}</Dialog.Title>
          <Dialog.Description size="2" color="gray">
            {t("支持 Markdown 排版与")} <code>::resource&#123;id=&quot;...&quot;&#125;</code>、<code>::plugin&#123;name=&quot;...&quot;&#125;</code> {t("卡片引用。")}</Dialog.Description>

          <Flex direction="column" gap="3" mt="4">
            <Flex gap="3" wrap="wrap">
              <label className="flex flex-1 min-w-[220px] flex-col gap-1">
                <Text size="2" weight="medium">
                  {t("专题标题 *")}</Text>
                <TextField.Root
                  value={title}
                  maxLength={80}
                  placeholder={t("例如：十款提升手表效率的实用小工具")}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>
              <label className="flex w-40 flex-col gap-1">
                <Text size="2" weight="medium">
                  {t("分类标签 *")}</Text>
                <TextField.Root
                  value={tag}
                  maxLength={24}
                  placeholder={t("专题推荐")}
                  onChange={(e) => setTag(e.target.value)}
                />
              </label>
            </Flex>

            <label className="flex flex-col gap-1">
              <Text size="2" weight="medium">
                {t("导语简介 *")}</Text>
              <TextField.Root
                value={introduction}
                maxLength={300}
                placeholder={t("一句话概括专题亮点，将显示在探索页封面上")}
                onChange={(e) => setIntroduction(e.target.value)}
              />
            </label>

            <Flex gap="3" wrap="wrap" align="end">
              <label className="flex flex-1 min-w-[260px] flex-col gap-1">
                <Text size="2" weight="medium">
                  {t("封面图 URL（建议 16:9 横图）*")}</Text>
                <TextField.Root
                  value={coverUrl}
                  placeholder="https://..."
                  onChange={(e) => setCoverUrl(e.target.value)}
                />
              </label>
              <label className="flex w-36 flex-col gap-1">
                <Text size="2" weight="medium">
                  {t("主题底色")}</Text>
                <TextField.Root
                  value={accentColor}
                  placeholder="#1e293b"
                  onChange={(e) => setAccentColor(e.target.value)}
                />
              </label>
            </Flex>

            <Flex align="center" gap="2">
              <Switch checked={textToBlack} onCheckedChange={setTextToBlack} />
              <Text size="2" color="gray">
                {t("浅色封面图（使用深色封面文字）")}</Text>
            </Flex>

            <Flex direction="column" gap="2" className="rounded-xl border border-white/10 p-3">
              <Text size="2" weight="medium">
                {t("快捷插入站内引用卡片")}</Text>
              <Flex gap="2" wrap="wrap">
                <TextField.Root
                  className="flex-1 min-w-[180px]"
                  placeholder={t("作品 ID，如 res_xxxx")}
                  value={insertResourceId}
                  onChange={(e) => setInsertResourceId(e.target.value)}
                />
                <Button variant="soft" size="2" type="button" onClick={appendResourceDirective}>
                  <CubeIcon size={14} />
                  {t("插入作品卡")}</Button>
              </Flex>
              <Flex gap="2" wrap="wrap">
                <TextField.Root
                  className="flex-1 min-w-[180px]"
                  placeholder={t("插件清单名，如 MiBandTools")}
                  value={insertPluginName}
                  onChange={(e) => setInsertPluginName(e.target.value)}
                />
                <Button variant="soft" size="2" type="button" onClick={appendPluginDirective}>
                  <PuzzlePieceIcon size={14} />
                  {t("插入插件卡")}</Button>
              </Flex>
            </Flex>

            <label className="flex flex-col gap-1">
              <Text size="2" weight="medium">
                {t("正文 Markdown（至少 20 字）*")}</Text>
              <TextArea
                rows={8}
                value={bodyMarkdown}
                placeholder={t("使用 Markdown 编写正文...")}
                onChange={(e) => setBodyMarkdown(e.target.value)}
              />
            </label>

            <Flex justify="end" gap="2" mt="2">
              <Dialog.Close>
                <Button variant="soft" color="gray">
                  {t("取消")}</Button>
              </Dialog.Close>
              <Button
                variant="soft"
                disabled={!canSubmit || createMutation.isPending}
                onClick={() => createMutation.mutate(false)}
              >
                {t("存为草稿")}</Button>
              <Button
                disabled={!canSubmit || createMutation.isPending}
                onClick={() => createMutation.mutate(true)}
              >
                {t("直接提交审核")}</Button>
            </Flex>
          </Flex>
        </Dialog.Content>
      </Dialog.Root>
      </div>
    </Page>
  );
}
