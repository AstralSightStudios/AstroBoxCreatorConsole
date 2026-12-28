import { sandbox } from "~/config/sandbox";
import { articleParts, ArticlePreview } from "~/components/ArticlePreview";
import { CommunityTranslations, type Translations } from "~/components/CommunityTranslations";
import { useCcI18n, ccT } from "~/i18n/core";
import { useRef, useState } from "react";
import { insertArticleMedia, selectedArticleImage, type ArticleMediaKind } from "~/logic/publish/article-layout";
import { pickArticleMedia } from "~/logic/publish/article-media";
import { sendApiRequest } from "~/api/astrobox/request";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Badge,
  Button,
  Card,
  Dialog,
  DropdownMenu,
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
  CaretDownIcon,
  ClockIcon,
  CubeIcon,
  ImageIcon,
  SmileyIcon,
  StickerIcon,
  VideoCameraIcon,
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
  updateMyArticle,
  type CommunityArticleItem,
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
  const [coverId, setCoverId] = useState("");
  const retriedCover = useRef("");
  const [upload, setUpload] = useState<ArticleMediaKind | null>(null);
  const [percent, setPercent] = useState(0);
  const editor = useRef<HTMLTextAreaElement>(null);
  const emojiRangeRef = useRef<{ start: number; end: number } | null>(null);
  const media = useQuery({
    queryKey: ["article-media-capabilities"],
    queryFn: () => sendApiRequest<{ articleMedia: boolean; articleStickers?: boolean }>("/ugc/capabilities", "GET"),
    enabled: dialogOpen,
    retry: false,
  });
  const [accentColor, setAccentColor] = useState("");
  const [textToBlack, setTextToBlack] = useState(false);
  const [bodyMarkdown, setBodyMarkdown] = useState("");
  const [insertResourceId, setInsertResourceId] = useState("");
  const [insertPluginName, setInsertPluginName] = useState("");

  const [resourceIds, setResourceIds] = useState<string[]>([]);
  const [pluginNames, setPluginNames] = useState<string[]>([]);
  const [editing, setEditing] = useState("");
  const [preview, setPreview] = useState(false);
  const [loadedCover, setLoadedCover] = useState("");
  const [translations, setTranslations] = useState<Translations>({});
  const [coverWarning, setCoverWarning] = useState(false);
  const openEditor = (item?: CommunityArticleItem) => {
    setTranslations(item?.translations ?? {});
    const inline = articleParts([item?.bodyMarkdown, ...Object.values(item?.translations ?? {}).map(entry => entry.bodyMarkdown)].join("\n")).refs;
    setResourceIds(item?.resourceIds.filter(id => !inline.some(r => r.kind === "resource" && r.value === id)) ?? []);
    setPluginNames(item?.pluginNames.filter(name => !inline.some(r => r.kind === "plugin" && r.value === name)) ?? []);
    setInsertPluginName("");
    setInsertResourceId("");
    setEditing(item?.id ?? "");
    setTitle(item?.title ?? "");
    setTag(item?.tag || t("专题推荐"));
    setSubtitle(item?.subtitle ?? "");
    setIntroduction(item?.introduction ?? "");
    setCoverUrl(item?.coverUrl ?? "");
    setCoverId(item?.coverMediaId ?? "");
    retriedCover.current = "";
    setAccentColor(item?.accentColor ?? "");
    setTextToBlack(!!item?.textToBlack);
    setBodyMarkdown(item?.bodyMarkdown ?? "");
    setPreview(false);
    setLoadedCover("");
    setDialogOpen(true);
  };
  const { length } = articleParts(bodyMarkdown);
  const { refs } = articleParts([bodyMarkdown, ...Object.values(translations).map(entry => entry.bodyMarkdown)].join("\n"), resourceIds, pluginNames);
  const articlesQuery = useQuery({
    queryKey: ["my-articles"],
    queryFn: () => listMyArticles(),
  });

  const createMutation = useMutation({
    mutationFn: async (submitImmediately: boolean) => {
      const payload = {
        title: title.trim(),
        subtitle: subtitle.trim(),
        tag: tag.trim() || t("社区专题"),
        introduction: introduction.trim(),
        coverUrl: coverId || coverUrl.trim(),
        accentColor: accentColor.trim(),
        textToBlack,
        resourceIds, pluginNames,
        translations,
        bodyMarkdown,
      };
      if (!editing) return createMyArticle({ ...payload, submitImmediately });
      const saved = await updateMyArticle(editing, payload);
      return submitImmediately ? submitMyArticle(editing) : saved;
    },
    onSuccess: (res, submitImmediately) => {
      if (!submitImmediately) {
        toast.success(t("已保存为草稿"));
      } else if (res.item.status === "approved") {
        toast.success(sandbox ? "已发布到测试环境" : t("文章已通过 AI 初审并发布，如需推流可在「内容推流」提交审核"));
      } else if (res.item.status === "rejected") {
        toast.error(res.item.reviewReason || t("文章未通过 AI 安全初审，请修改后重试"));
        void queryClient.invalidateQueries({ queryKey: ["my-articles"] });
        return;
      } else {
        toast.success(t("文章已转入人工审核，请耐心等待"));
      }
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
    onSuccess: (res) => {
      if (res.item.status === "approved") {
        toast.success(sandbox ? "已发布到测试环境" : t("文章已通过 AI 初审并发布"));
      } else if (res.item.status === "rejected") {
        toast.error(res.item.reviewReason || t("文章未通过 AI 安全初审，请修改后重试"));
      } else {
        toast.success(t("文章已转入人工审核，请耐心等待"));
      }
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
    if (!id || /["{}]/.test(id) || refs.length >= 4) return;
    setBodyMarkdown((prev) => `${prev}${prev.endsWith("\n") || !prev ? "" : "\n\n"}::resource{id="${id}"}\n`);
    setInsertResourceId("");
  };

  const appendPluginDirective = () => {
    const name = insertPluginName.trim();
    if (!name || /["{}]/.test(name) || refs.length >= 4) return;
    setBodyMarkdown((prev) => `${prev}${prev.endsWith("\n") || !prev ? "" : "\n\n"}::plugin{name="${name}"}\n`);
    setInsertPluginName("");
  };

  const insertMedia = async (kind: ArticleMediaKind, savedRange?: { start: number; end: number } | null) => {
    if (upload || createMutation.isPending) return;
    if (kind === "video" && (bodyMarkdown.match(/::media\{id="ugv:/g)?.length ?? 0) >= 2) {
      return void toast.error(t("最多 2 个视频，每个不超过 12 MiB、2 分钟，限 H.264 MP4 / 1080p"));
    }
    const at = savedRange?.end ?? editor.current?.selectionEnd ?? bodyMarkdown.length;
    const start = savedRange?.start ?? editor.current?.selectionStart ?? at;
    const reuse = kind !== "cover" && kind !== "video" ? selectedArticleImage(bodyMarkdown.slice(start, at)) : undefined;
    setUpload(kind);
    setPercent(0);
    try {
      const result = reuse ? { id: reuse, url: "" }
        : await pickArticleMedia(kind === "video", setPercent, kind !== "cover" && media.data?.articleStickers);
      if (!result) return;
      if (kind === "cover") {
        setCoverId(result.id);
        setLoadedCover("");
        setCoverUrl(result.url);
      } else {
        const { value, caret } = insertArticleMedia(bodyMarkdown, reuse ? start : at, at, kind, result.id);
        if (value.length > 40000) throw new Error(t("正文超过 40000 字符"));
        setBodyMarkdown(value);
        requestAnimationFrame(() => {
          editor.current?.focus();
          editor.current?.setSelectionRange(caret, caret);
        });
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("上传失败"));
    } finally {
      setUpload(null);
    }
  };
  const canSubmit =
    !upload && title.trim().length >= 2 &&
    introduction.trim().length >= 5 &&
    /^https?:\/\//.test(coverUrl.trim()) &&
    length >= 20 && refs.length <= 4 && tag.trim() && loadedCover === coverUrl.trim();

  const items = articlesQuery.data?.items ?? [];

  return (
    <Page>
      <div className="flex flex-col gap-4 px-3 pb-8 pt-3 sm:px-5">
        <PageHeader
          title={t("投稿文章")}
          description={t("所有登录用户均可发布社区专题：文章经 AI 基础安全初审通过后直接发布；如需推流（Boost）则需经人工审核。正文中引用过的作品将自动反向关联到作品详情页「关联专题」中。")}
          icon={<ArticleIcon size={25} className="text-purple-300" />}
          action={
            <Button onClick={() => openEditor()}>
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
            <Button variant="soft" onClick={() => openEditor()}>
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
                    className="size-24 shrink-0 rounded-xl bg-white/5 object-contain"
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
                    <Button variant="soft" onClick={() => openEditor(article)}>{t("编辑与预览")}</Button>
                    {(article.status === "draft" || article.status === "rejected") && (
                      <Button
                        size="2"
                        variant="soft"
                        disabled={submitMutation.isPending}
                        onClick={() => submitMutation.mutate(article.id)}
                      >
                        <PaperPlaneTiltIcon size={14} />
                        {(sandbox ? "发布到测试环境" : t("发布文章"))}</Button>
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

      <Dialog.Root open={dialogOpen} onOpenChange={open => { if (!upload) setDialogOpen(open); }}>
        <Dialog.Content maxWidth="640px" style={{ width: "min(640px, calc(100vw - 32px))", overflowWrap: "anywhere" }}>
          <Dialog.Title>{t("撰写社区专题")}</Dialog.Title>
          <Dialog.Description size="2" color="gray" className="break-all whitespace-normal">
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

            <TextField.Root value={subtitle} maxLength={140} placeholder={t("详情页副标题（选填）")} onChange={e => setSubtitle(e.target.value)} />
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
              <label className="flex flex-1 basis-60 min-w-0 flex-col gap-1">
                <Text size="2" weight="medium">
                  {t("封面图 *")}</Text>
                <TextField.Root
                  value={coverId ? "" : coverUrl}
                  disabled={!!upload}
                  placeholder={coverId ? t("已上传封面，可粘贴链接替换") : "https://..."}
                  onChange={(e) => { setCoverId(""); setCoverUrl(e.target.value); }}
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

            {media.data?.articleMedia && <Button type="button" variant="soft" disabled={!!upload || createMutation.isPending}
              loading={upload === "cover"} onClick={() => void insertMedia("cover")}>
              <ImageIcon />{t("上传封面")}
            </Button>}
            <Text size="1" color="gray">
              {t("探索主卡接近方形，专题栏为方形，详情封面随屏幕宽度裁切。请将主体放在中央，底部为标题和简介留白。")}
            </Text>
            {/^https?:\/\//i.test(coverUrl.trim()) && <Flex gap="3" align="center">
              <img key={coverUrl} alt="" src={coverUrl.trim()} referrerPolicy="no-referrer" className="size-24 shrink-0 rounded-xl object-contain"
                onLoad={({currentTarget}) => {
                  setLoadedCover(coverUrl.trim());
                  const { naturalWidth, naturalHeight } = currentTarget;
                  setCoverWarning(Math.min(naturalWidth, naturalHeight) < 640 || naturalWidth > naturalHeight * 2 || naturalHeight > naturalWidth * 2);
                }} onError={() => {
                  setLoadedCover("");
                  if (!coverId || retriedCover.current === coverId) return;
                  retriedCover.current = coverId;
                  void sendApiRequest<{ url: string }>("/ugc/article-url", "POST", undefined, { id: coverId })
                    .then(({ url }) => setCoverUrl(current => current === coverUrl ? url : current))
                    .catch(() => toast.error(t("尚未加载到封面，请检查图片链接。")));
                }} />
              <Text size="1" color={loadedCover === coverUrl.trim() ? "gray" : "amber"}>
                {loadedCover === coverUrl.trim() ? (sandbox ? "封面加载成功" : t("封面将与正文一并审核，请确保主体清晰且裁切后仍完整。")) : t("尚未加载到封面，请检查图片链接。")}
              </Text>
            </Flex>}
            <Flex align="center" gap="2">
              <Switch checked={textToBlack} onCheckedChange={setTextToBlack} />
              <Text size="2" color="gray">
                {t("探索卡片使用深色文字（详情页始终为白字）")}</Text>
            </Flex>

            <Flex direction="column" gap="2" className="rounded-xl border border-white/10 p-3">
              <Text size="2" weight="medium">
                {t("快捷插入站内引用卡片")}</Text>
              <Flex gap="2" wrap="wrap">
                <TextField.Root
                  className="flex-1 basis-full sm:basis-44 min-w-0"
                  placeholder={t("作品 ID，如 res_xxxx")}
                  value={insertResourceId}
                  onChange={(e) => setInsertResourceId(e.target.value)}
                />
                <Button variant="soft" size="2" type="button" disabled={!!upload || !insertResourceId.trim() || refs.length >= 4} onClick={appendResourceDirective}>
                  <CubeIcon size={14} />
                  {t("插入作品卡")}</Button>
                <Button size="2" variant="outline" disabled={!insertResourceId.trim() || refs.length >= 4}
                  onClick={() => { setResourceIds([...new Set([...resourceIds, insertResourceId.trim()])]); setInsertResourceId(""); }}>
                  {t("仅关联")}</Button>
              </Flex>
              <Flex gap="2" wrap="wrap">
                <TextField.Root
                  className="flex-1 basis-full sm:basis-44 min-w-0"
                  placeholder={t("插件清单名，如 MiBandTools")}
                  value={insertPluginName}
                  onChange={(e) => setInsertPluginName(e.target.value)}
                />
                <Button variant="soft" size="2" type="button" disabled={!!upload || !insertPluginName.trim() || refs.length >= 4} onClick={appendPluginDirective}>
                  <PuzzlePieceIcon size={14} />
                  {t("插入插件卡")}</Button>
                <Button size="2" variant="outline" disabled={!insertPluginName.trim() || refs.length >= 4}
                  onClick={() => { setPluginNames([...new Set([...pluginNames, insertPluginName.trim()])]); setInsertPluginName(""); }}>
                  {t("仅关联")}</Button>
              </Flex>
              <Flex wrap="wrap" gap="2">
                {resourceIds.map(id => <Button variant="soft" size="1" key={id} onClick={() => setResourceIds(resourceIds.filter(i => i !== id))}>
                  <CubeIcon />{id} ×</Button>)}
                {pluginNames.map(name => <Button variant="soft" size="1" key={"plugin:" + name} onClick={() => setPluginNames(pluginNames.filter(n => n !== name))}>
                  <PuzzlePieceIcon />{name} ×</Button>)}
              </Flex>
            </Flex>

            <label className="flex flex-col gap-1">
              <Text size="2" weight="medium">
                {t("正文 Markdown（至少 20 字）*")}</Text>
              <TextArea
                ref={editor} rows={8} maxLength={40000} readOnly={!!upload}
                value={bodyMarkdown}
                placeholder={t("使用 Markdown 编写正文...")}
                onChange={(e) => setBodyMarkdown(e.target.value)}
              />
            </label>

            {media.data?.articleMedia && <Flex align="center" wrap="wrap" gap="2">
              <Button type="button" variant="soft" disabled={!!upload || createMutation.isPending}
                loading={upload === "image"} onPointerDown={event => event.preventDefault()} onClick={() => void insertMedia("image")}>
                <ImageIcon />{t("插入图片")}{media.data.articleStickers && " / GIF"}
              </Button>
              {media.data.articleStickers && (
                <DropdownMenu.Root>
                  <DropdownMenu.Trigger disabled={!!upload || createMutation.isPending}>
                    <Button
                      type="button"
                      variant="soft"
                      disabled={!!upload || createMutation.isPending}
                      loading={upload === "emoji" || upload === "sticker"}
                      onPointerDown={() => {
                        if (editor.current) {
                          emojiRangeRef.current = {
                            start: editor.current.selectionStart,
                            end: editor.current.selectionEnd,
                          };
                        }
                      }}
                    >
                      <SmileyIcon />{t("表情")}<CaretDownIcon size={12} />
                    </Button>
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Content align="start">
                    <DropdownMenu.Item onSelect={() => void insertMedia("emoji", emojiRangeRef.current)}>
                      <SmileyIcon size={15} />
                      {t("行内表情")}
                    </DropdownMenu.Item>
                    <DropdownMenu.Item onSelect={() => void insertMedia("sticker", emojiRangeRef.current)}>
                      <StickerIcon size={15} />
                      {t("单行表情")}
                    </DropdownMenu.Item>
                  </DropdownMenu.Content>
                </DropdownMenu.Root>
              )}
              <Button type="button" variant="soft" disabled={!!upload || createMutation.isPending}
                onClick={() => void insertMedia("video")}>
                {upload === "video" ? <><Spinner />{percent}%</> : <><VideoCameraIcon />{t("插入视频")}</>}
              </Button>
              {media.data.articleStickers && <Text size="1" color="gray">
                {t("正文 GIF 不超过 6 MiB")} · {t("选中完整图片标记后，可切换排版。")}
              </Text>}
              <Text size="1" color="gray">{t("最多 2 个视频，每个不超过 12 MiB、2 分钟，限 H.264 MP4 / 1080p")}</Text>
            </Flex>}
            {coverWarning && <Text color="amber">{t("建议封面短边至少 640 像素，避免过宽或过高，检查预览中的裁切。")}</Text>}
            <CommunityTranslations value={translations} onChange={setTranslations} />
            <Flex gap="2" align="center" justify="between">
              <Text size="2" color={refs.length > 4 ? "red" : "gray"}>{t("正文")} {length} · {t("作品与插件合计")} {refs.length}/4</Text>
              <Button variant="soft" onClick={() => setPreview(!preview)}>{preview ? t("收起预览") : t("预览")}</Button>
            </Flex>
            {preview && <ArticlePreview article={{ title, subtitle, tag, introduction, translations, bodyMarkdown, textToBlack, coverUrl, accentColor, resourceIds, pluginNames }} />}
            {editing && <Text color="amber" size="1">{sandbox ? "保存为草稿后需重新发布。" : t("保存修改会使原文章退回草稿，重新通过 AI 初审后发布。")}</Text>}
            {!sandbox && (
              <Flex align="center" gap="1.5">
                <ClockIcon size={13} className="shrink-0 opacity-60" />
                <Text size="1" color="gray">
                  {t("文章经 AI 安全初审通过后直接发布；如需使用推流（Boost）功能，需在「内容推流」提交人工审核。")}
                </Text>
              </Flex>
            )}
            <Flex justify="end" gap="2" mt="2" wrap="wrap">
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
                {sandbox ? "发布到测试环境" : t("立即发布")}</Button>
            </Flex>
          </Flex>
        </Dialog.Content>
      </Dialog.Root>
      </div>
    </Page>
  );
}
