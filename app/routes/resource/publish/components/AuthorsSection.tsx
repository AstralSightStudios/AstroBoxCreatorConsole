import { useCcI18n } from "~/i18n/core";
import {
    ArrowCounterClockwiseIcon,
    CrownIcon,
    LinkSimpleIcon,
    MinusIcon,
    PlusIcon,
    UserIcon,
    WarningDiamondIcon,
} from "@phosphor-icons/react";
import {
    AlertDialog,
    Button,
    Callout,
    Select,
    Switch,
} from "~/components/ScaleAwareThemes";
import { useQuery } from "@tanstack/react-query";
import { listMyOrganizations } from "~/api/astrobox/org";
import {
    type Dispatch,
    type SetStateAction,
    useState,
} from "react";
import { type AuthorInput } from "./types";
import {
    type FieldHelpItem,
    FieldHelpButton,
    FieldHelpDialog,
    SectionCard,
} from "./shared";
import {
    authorNameFromSearchResult,
    withBoundFirstAuthor,
} from "~/logic/publish/author-match";
import { log } from "~/logic/logging";
import { logFieldChange } from "~/logic/logging/publish-flow";
import { AuthorNameInput } from "./AuthorNameInput";
import type { AuthorSearchItem } from "~/api/astrobox/profile";

const AUTHOR_FIELD_HELP: FieldHelpItem[] = [
    {
        group: "署名",
        label: "作者名称",
        icon: <UserIcon size={16} weight="duotone" />,
        description:
            "请填 AstroBox 用户名（username，不是显示名）。第一个作者默认填入当前登录的 AstroBox 用户名；第二个作者及以后可直接按用户名搜索创作者并选择。",
        links: [
            {
                label: "发布免费资源 · 填写作者与外链",
                href: "https://abox.run/docs/creator-tools/resource-management/free-resources#3-%E5%A1%AB%E5%86%99%E4%BD%9C%E8%80%85%E4%B8%8E%E5%A4%96%E9%93%BE",
            },
        ],
    },
    {
        group: "署名",
        label: "关联 AstroBox 账号",
        icon: <LinkSimpleIcon size={16} weight="duotone" />,
        description:
            "开启后该署名会关联到一个真实的 AstroBox 账号，用户点击可跳转到其主页。第一个作者固定关联当前账号，无法关闭。",
    },
    {
        group: "资源归属",
        label: "第一个作者",
        icon: <CrownIcon size={16} weight="duotone" />,
        description:
            "代表你自己，固定关联当前 AstroBox 账号。尽量不要改名或移除：资源归属、Creator Pro 权益与免费 / 付费比例全靠这条关联，一旦断开资源就归属不到任何账号，PR 审核也会被退回。至少需要保留一个作者。",
    },
];

interface AuthorsSectionProps {
    authors: AuthorInput[];
    setAuthors: Dispatch<SetStateAction<AuthorInput[]>>;
    defaultAuthorName?: string;
    extRaw?: string;
    onExtRawChange?: (next: string) => void;
}

function readPublisherOrgId(extRaw: string | undefined): string {
    if (!extRaw?.trim()) return "";
    try {
        const parsed = JSON.parse(extRaw);
        return typeof parsed?.publisherOrgId === "string" ? parsed.publisherOrgId.trim() : "";
    } catch {
        return "";
    }
}

function writePublisherOrg(extRaw: string | undefined, org: { id: string; name: string } | null): string {
    let base: Record<string, unknown> = {};
    if (extRaw?.trim()) {
        try {
            const parsed = JSON.parse(extRaw);
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                base = { ...parsed };
            }
        } catch {
            base = {};
        }
    }
    if (org) {
        base.publisherOrgId = org.id;
        base.publisherOrgName = org.name;
    } else {
        delete base.publisherOrgId;
        delete base.publisherOrgName;
    }
    return Object.keys(base).length > 0 ? JSON.stringify(base, null, 2) : "";
}

export function AuthorsSection({
    authors,
    setAuthors,
    defaultAuthorName = "",
    extRaw,
    onExtRawChange,
}: AuthorsSectionProps) {
  const { t } = useCcI18n();
    const orgsQuery = useQuery({
        queryKey: ["my-organizations"],
        queryFn: () => listMyOrganizations(),
        enabled: Boolean(onExtRawChange),
        staleTime: 60_000,
    });
    const publishableOrgs = (orgsQuery.data?.items ?? []).filter(
        (org) => org.viewerHasTeamAccess || org.viewerRole === "owner",
    );
    const publisherOrgId = readPublisherOrgId(extRaw);
    const [helpOpen, setHelpOpen] = useState(false);
    const [pendingFirstAuthorName, setPendingFirstAuthorName] = useState("");
    const [confirmEditFirstAuthor, setConfirmEditFirstAuthor] = useState(false);
    const [confirmRemoveFirstAuthor, setConfirmRemoveFirstAuthor] =
        useState(false);
    const [firstAuthorEditConfirmed, setFirstAuthorEditConfirmed] =
        useState(false);

    const addAuthor = () => {
        log.info("form/authors", "添加作者");
        setAuthors((prev) => [...prev, { name: "", bindABAccount: true }]);
    };

    // 从创作者搜索结果点选：回填署名并默认关联 AstroBox 账号。第一个作者固定为
    // 当前账号，不参与搜索，所以这里只会作用在第二作者及以后。
    const pickSearchedAuthor = (index: number, author: AuthorSearchItem) => {
        const name = authorNameFromSearchResult(author);
        if (!name) return;
        log.info("form/authors", "通过搜索选择作者", {
            data: { index: index + 1, name, userId: author.userId },
        });
        logFieldChange(`author-name-${index}`, t("作者名称(#{1})", [index + 1]), name);
        setAuthors((prev) =>
            prev.map((item, idx) =>
                idx === index ? { ...item, name, bindABAccount: true } : item,
            ),
        );
    };

    return (
        <SectionCard
            title={t("作者")}
            description={t("第一个作者代表你自己，其他作者请填 AstroBox 用户名。点击右上角问号查看完整说明。")}
            fieldKey="authors"
            headerExtra={
                <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                        type="button"
                        variant="soft"
                        size="1"
                        className="text-xs!"
                        onClick={addAuthor}
                    >
                        <PlusIcon size={14} weight="bold" />
                        {t("添加作者")}</Button>
                    <FieldHelpButton
                        onClick={() => setHelpOpen(true)}
                        title={t("作者字段说明")}
                    />
                </div>
            }
        >
            {onExtRawChange && publishableOrgs.length > 0 && (
                <div className="mb-3 flex flex-col gap-2 rounded-lg border border-white/10 bg-white/[0.03] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-medium text-white/80">
                            {t("发布主体")}
                        </span>
                        <Select.Root
                            value={publisherOrgId || "__personal__"}
                            onValueChange={(value) => {
                                if (value === "__personal__") {
                                    onExtRawChange(writePublisherOrg(extRaw, null));
                                    return;
                                }
                                const org = publishableOrgs.find((o) => o.id === value);
                                if (org) {
                                    onExtRawChange(writePublisherOrg(extRaw, { id: org.id, name: org.name }));
                                }
                            }}
                        >
                            <Select.Trigger />
                            <Select.Content>
                                <Select.Item value="__personal__">{t("以个人身份发布")}</Select.Item>
                                {publishableOrgs.map((org) => (
                                    <Select.Item key={org.id} value={org.id}>
                                        {t("以组织发布：")}{org.name}
                                    </Select.Item>
                                ))}
                            </Select.Content>
                        </Select.Root>
                    </div>
                    <p className="m-0 text-xs leading-relaxed text-white/55">
                        {publisherOrgId
                            ? t("已选择以组织身份发布：在 AstroBox 客户端中此资源将仅显示该组织名称，并跳转至组织主页；下方第一作者仍保留当前账号以校验仓库与团队权限。")
                            : t("团队创始人与持有有效 Team Seat 的成员可选择以组织身份发布资源。")}
                    </p>
                </div>
            )}
            {authors.length === 0 ? (
                <p className="rounded-lg border border-dashed border-white/10 px-3 py-4 text-sm text-white/45">
                    {t("还未添加作者")}</p>
            ) : (
                <div className="flex flex-col gap-2">
                    {authors.map((author, index) => {
                        const isFirst = index === 0;
                        const canRemove = authors.length > 1;
                        return (
                            <div
                                key={`author-${index}`}
                                className="flex flex-col gap-2.5 rounded-lg border border-white/10 bg-black/20 p-2.5"
                            >
                                <div className="flex items-center gap-2">
                                    <span className="shrink-0 text-xs font-medium text-white/55">
                                        {t("作者")} {index + 1}
                                    </span>
                                    {isFirst && (
                                        <span className="shrink-0 text-xs text-amber-100/80">
                                            {t("当前 AstroBox 账号")}</span>
                                    )}
                                    <button
                                        type="button"
                                        aria-label={t("删除作者 {1}", [index + 1])}
                                        title={
                                            canRemove
                                                ? t("删除")
                                                : t("至少需要保留一个作者")
                                        }
                                        disabled={!canRemove}
                                        className="ml-auto shrink-0 rounded-lg p-1 text-red-400 transition hover:bg-red-500/10 hover:text-red-300 disabled:opacity-30 disabled:hover:bg-transparent"
                                        onClick={() => {
                                            if (isFirst) {
                                                setConfirmRemoveFirstAuthor(true);
                                                return;
                                            }
                                            log.info("form/authors", "移除作者", {
                                                data: {
                                                    name:
                                                        author.name ||
                                                        `#${index + 1}`,
                                                },
                                            });
                                            // 删掉的若是第一个作者，原本的第二个
                                            // 会升到第一位：它的绑定开关同样是
                                            // 禁用的，这里按不变量补齐，否则开关会
                                            // 停在「禁用 + 关闭」而没人能改回来。
                                            setAuthors((prev) =>
                                                withBoundFirstAuthor(
                                                    prev.filter(
                                                        (_, idx) =>
                                                            idx !== index,
                                                    ),
                                                ),
                                            );
                                        }}
                                    >
                                        <MinusIcon size={16} weight="bold" />
                                    </button>
                                </div>

                                <div className="flex flex-col gap-2.5 md:flex-row md:flex-wrap md:items-center md:gap-x-4 md:gap-y-2">
                                    <div className="flex min-w-0 items-center gap-2 md:grow md:shrink md:basis-[300px]">
                                        <AuthorNameInput
                                            value={author.name}
                                            placeholder={
                                                isFirst
                                                    ? t("当前 AstroBox 账号")
                                                    : t("AstroBox 用户名，可搜索创作者")
                                            }
                                            enableSearch={!isFirst}
                                            onChange={(nextValue) => {
                                                if (
                                                    isFirst &&
                                                    !firstAuthorEditConfirmed
                                                ) {
                                                    setPendingFirstAuthorName(
                                                        nextValue,
                                                    );
                                                    setConfirmEditFirstAuthor(
                                                        true,
                                                    );
                                                    return;
                                                }
                                                logFieldChange(
                                                    `author-name-${index}`,
                                                    t("作者名称(#{1})", [index + 1]),
                                                    nextValue,
                                                );
                                                setAuthors((prev) =>
                                                    prev.map((item, idx) =>
                                                        idx === index
                                                            ? {
                                                                  ...item,
                                                                  name: nextValue,
                                                              }
                                                            : item,
                                                    ),
                                                );
                                            }}
                                            onPick={(picked) =>
                                                pickSearchedAuthor(
                                                    index,
                                                    picked,
                                                )
                                            }
                                        />
                                        {isFirst &&
                                        defaultAuthorName &&
                                        author.name.trim() !==
                                            defaultAuthorName ? (
                                            <Button
                                                type="button"
                                                variant="surface"
                                                color="gray"
                                                size="1"
                                                className="shrink-0"
                                                aria-label={t("恢复默认名称")}
                                                title={t("恢复默认名称")}
                                                onClick={() => {
                                                    log.info(
                                                        "form/authors",
                                                        "恢复第一个作者默认名称",
                                                        {
                                                            data: {
                                                                name: defaultAuthorName,
                                                            },
                                                        },
                                                    );
                                                    setFirstAuthorEditConfirmed(
                                                        false,
                                                    );
                                                    setAuthors((prev) =>
                                                        prev.map((item, idx) =>
                                                            idx === 0
                                                                ? {
                                                                      ...item,
                                                                      name: defaultAuthorName,
                                                                  }
                                                                : item,
                                                        ),
                                                    );
                                                }}
                                            >
                                                <ArrowCounterClockwiseIcon
                                                    size={14}
                                                />
                                            </Button>
                                        ) : null}
                                    </div>

                                    <div className="flex shrink-0 items-center gap-2 md:ml-auto">
                                        <span className="text-xs text-white/65">
                                            {t("关联账号")}</span>
                                        <Switch
                                            checked={author.bindABAccount}
                                            disabled={isFirst}
                                            title={
                                                isFirst
                                                    ? t("第一个作者固定关联当前 AstroBox 账号")
                                                    : t("关联到一个真实的 AstroBox 账号")
                                            }
                                            onCheckedChange={(checked) => {
                                                if (isFirst) return;
                                                log.info(
                                                    "form/authors",
                                                    "切换关联 AstroBox 账号",
                                                    {
                                                        data: {
                                                            name:
                                                                author.name ||
                                                                `#${index + 1}`,
                                                            bindABAccount: Boolean(
                                                                checked,
                                                            ),
                                                        },
                                                    },
                                                );
                                                setAuthors((prev) =>
                                                    prev.map((item, idx) =>
                                                        idx === index
                                                            ? {
                                                                  ...item,
                                                                  bindABAccount:
                                                                      Boolean(
                                                                          checked,
                                                                      ),
                                                              }
                                                            : item,
                                                    ),
                                                );
                                            }}
                                        />
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            <FieldHelpDialog
                open={helpOpen}
                onOpenChange={setHelpOpen}
                title={t("作者字段说明")}
                items={AUTHOR_FIELD_HELP}
            />

            <AlertDialog.Root
                open={confirmEditFirstAuthor}
                onOpenChange={setConfirmEditFirstAuthor}
            >
                <AlertDialog.Content maxWidth="440px">
                    <AlertDialog.Title className="flex items-center gap-2 text-amber-100">
                        <WarningDiamondIcon size={20} weight="fill" />
                        {t("确认修改第一个作者？")}</AlertDialog.Title>
                    <Callout.Root color="amber" size="1" className="mt-3">
                        <Callout.Icon>
                            <WarningDiamondIcon size={16} weight="fill" />
                        </Callout.Icon>
                        <Callout.Text>
                            {t("尽量不要修改第一个作者。它代表你自己，改名为「")}{pendingFirstAuthorName.trim() || t("空")}
                            {t("」后，资源将不再随你的账号关联，Creator Pro 权益与免费 / 付费比例都会随之失效，且无法一键恢复。")}</Callout.Text>
                    </Callout.Root>
                    <div className="mt-4 flex justify-end gap-3">
                        <AlertDialog.Cancel>
                            <Button variant="soft" color="gray">
                                {t("保持默认")}</Button>
                        </AlertDialog.Cancel>
                        <AlertDialog.Action>
                            <Button
                                variant="solid"
                                color="red"
                                onClick={() => {
                                    setFirstAuthorEditConfirmed(true);
                                    log.info(
                                        "form/authors",
                                        "修改第一个作者名称",
                                        {
                                            data: {
                                                name: pendingFirstAuthorName,
                                            },
                                        },
                                    );
                                    setAuthors((prev) =>
                                        prev.map((item, idx) =>
                                            idx === 0
                                                ? {
                                                      ...item,
                                                      name: pendingFirstAuthorName,
                                                  }
                                                : item,
                                        ),
                                    );
                                }}
                            >
                                {t("仍然修改")}</Button>
                        </AlertDialog.Action>
                    </div>
                </AlertDialog.Content>
            </AlertDialog.Root>

            <AlertDialog.Root
                open={confirmRemoveFirstAuthor}
                onOpenChange={setConfirmRemoveFirstAuthor}
            >
                <AlertDialog.Content maxWidth="440px">
                    <AlertDialog.Title className="flex items-center gap-2 text-red-200">
                        <WarningDiamondIcon size={20} weight="fill" />
                        {t("确认移除第一个作者？")}</AlertDialog.Title>
                    <Callout.Root color="red" size="1" className="mt-3">
                        <Callout.Icon>
                            <WarningDiamondIcon size={16} weight="fill" />
                        </Callout.Icon>
                        <Callout.Text>
                            {t("尽量不要移除第一个作者。它代表你自己且固定关联你的 AstroBox 账号，移除后资源将归属不到任何账号， Creator Pro 权益与免费 / 付费比例都会失效。若只是不想署名，建议改名而不是移除。")}</Callout.Text>
                    </Callout.Root>
                    <div className="mt-4 flex justify-end gap-3">
                        <AlertDialog.Cancel>
                            <Button variant="soft" color="gray">
                                {t("取消")}</Button>
                        </AlertDialog.Cancel>
                        <AlertDialog.Action>
                            <Button
                                variant="solid"
                                color="red"
                                onClick={() => {
                                    log.info("form/authors", "移除第一个作者");
                                    setAuthors((prev) =>
                                        withBoundFirstAuthor(
                                            prev.filter(
                                                (_, idx) => idx !== 0,
                                            ),
                                        ),
                                    );
                                }}
                            >
                                {t("仍然移除")}</Button>
                        </AlertDialog.Action>
                    </div>
                </AlertDialog.Content>
            </AlertDialog.Root>
        </SectionCard>
    );
}
