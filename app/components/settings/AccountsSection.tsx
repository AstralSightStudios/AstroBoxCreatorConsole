import { useCcI18n, ccT } from "~/i18n/core";
import { useCallback, useState } from "react";
import { Link } from "react-router";
import {
  Avatar,
  Badge,
  Button,
  Callout,
  Flex,
  Spinner,
  Text,
} from "@radix-ui/themes";
import {
  ArrowSquareOutIcon,
  GithubLogoIcon,
  SignOutIcon,
  WarningIcon,
} from "@phosphor-icons/react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";
import { AlertDialog } from "~/components/ScaleAwareThemes";
import { SectionCard } from "~/routes/resource/publish/components/shared";
import {
  clearGithubQuotas,
  forgetGithubQuota,
} from "~/logic/account/github-tokens";
import { refreshGithubQuotas } from "~/logic/account/github-quota-refresh";
import {
  cancelGithubLogin,
  startGithubLogin,
  useGithubLoginState,
} from "~/logic/account/github-login-state";
import {
  logoutAccount,
  removeGithubReader,
  useAccountState,
  type AccountProvider,
  type GithubReaderAccount,
} from "~/logic/account/store";
import { useCommunityRepoManageAccess } from "~/logic/account/repo-permission";
import {
  copyTextViaAbHost,
  openExternalUrlViaAbHost,
  shouldHideAfdianInEmbed,
  useAbEmbedState,
} from "~/logic/ab-embed-bridge";
import {
  ASTROBOX_SERVER_NODES,
  getAstroboxServerNodeId,
  getAstroboxServerUrl,
  setAstroboxServerNode,
  type AstroboxServerNodeId,
} from "~/config/abserver";
import AddGithubReaderDialog from "./AddGithubReaderDialog";
import AfdianAccountSection from "./AfdianAccountSection";
import GithubAccountsDrawer from "./GithubAccountsDrawer";
import GithubAccountStack from "./GithubAccountStack";
import {
  canAddGithubReader,
  getGithubReaderGateMessage,
} from "./github-reader-gate";

export default function AccountsSection({
  hideCardTitle = false,
  hideNotificationSwitch = false,
  cardClassName = "bg-[var(--gray-a3)]! border-[var(--gray-a5)]!",
}: {
  hideCardTitle?: boolean;
  hideNotificationSwitch?: boolean;
  cardClassName?: string;
}) {
  const { t } = useCcI18n();
  const accounts = useAccountState();
  const embedState = useAbEmbedState();
  const hideAfdian = shouldHideAfdianInEmbed(embedState);
  const [serverNode, setServerNode] = useState<AstroboxServerNodeId>(() =>
    getAstroboxServerNodeId(getAstroboxServerUrl()),
  );
  const effectiveNodeId = embedState.hostContext?.accountSource ?? serverNode;
  const activeNodeMeta =
    ASTROBOX_SERVER_NODES.find((n) => n.id === effectiveNodeId) ??
    ASTROBOX_SERVER_NODES[0]!;
  const githubLogin = useGithubLoginState();
  const access = useCommunityRepoManageAccess();

  const [logoutProvider, setLogoutProvider] = useState<AccountProvider | null>(
    null,
  );
  const [accountsDrawerOpen, setAccountsDrawerOpen] = useState(false);
  const [addReaderOpen, setAddReaderOpen] = useState(false);
  const [readerToRemove, setReaderToRemove] =
    useState<GithubReaderAccount | null>(null);
  const [refreshingQuota, setRefreshingQuota] = useState(false);

  const githubBusy =
    githubLogin.status === "requesting" || githubLogin.status === "waiting";
  const primaryLogin =
    githubLogin.target === "primary" ? githubLogin : null;
  const githubSession =
    primaryLogin?.status === "waiting" ? primaryLogin.session : undefined;
  const primaryLoginError =
    primaryLogin?.status === "error" ? primaryLogin.error : undefined;

  const readers = accounts.githubReaders ?? [];
  const canAddReader =
    canAddGithubReader(access) && Boolean(accounts.github?.token?.trim());
  const gateMessage = getGithubReaderGateMessage(access);

  const handleRefreshQuota = useCallback(async () => {
    setRefreshingQuota(true);
    try {
      await refreshGithubQuotas();
    } finally {
      setRefreshingQuota(false);
    }
  }, []);

  const handleAddedReader = useCallback(
    (reader: GithubReaderAccount) => {
      setAddReaderOpen(false);
      toast.success(t("已添加读取账号 @{1}", [reader.username]));
      void handleRefreshQuota();
    },
    [handleRefreshQuota],
  );

  const handleOpenAddReader = () => {
    setAccountsDrawerOpen(false);
    setAddReaderOpen(true);
  };

  const confirmRemoveReader = () => {
    if (!readerToRemove) return;
    removeGithubReader(readerToRemove.username);
    forgetGithubQuota(readerToRemove.username);
    toast.success(t("已移除读取账号 @{1}", [readerToRemove.username]));
    setReaderToRemove(null);
  };

  const handleLogout = () => {
    if (!logoutProvider) return;
    if (logoutProvider === "github") {
      cancelGithubLogin();
      clearGithubQuotas();
    }
    logoutAccount(logoutProvider);
    setLogoutProvider(null);
    window.location.reload();
  };

  const handleOpenAuthorization = async () => {
    const url =
      githubSession?.verificationUriComplete ||
      githubSession?.verificationUri;
    if (!url) return;
    if (embedState.embedded && (await openExternalUrlViaAbHost(url))) {
      return;
    }
    try {
      await openUrl(url);
    } catch {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };

  const handleCopyUserCode = async () => {
    const code = githubSession?.userCode;
    if (!code) return;
    if (embedState.embedded && (await copyTextViaAbHost(code))) {
      toast.success(t("已复制设备授权码"));
      return;
    }
    try {
      await navigator.clipboard.writeText(code);
      toast.success(t("已复制设备授权码"));
    } catch {
      toast.error(ccT("复制失败，请手动复制"));
    }
  };

  const handleLogoutPrimaryClick = () => {
    setAccountsDrawerOpen(false);
    setLogoutProvider("github");
  };

  return (
    <>
      <SectionCard
        title={
          hideCardTitle ? undefined : (
            <Text color="gray" highContrast>
              {t("账号")}</Text>
          )
        }
        description={
          <Text color="gray">
            {embedState.embedded
              ? `已自动复用 AstroBox 客户端账号与服务节点（${activeNodeMeta.label}）。GitHub 仅在提审/管理仓库 PR 时按需授权${embedState.hostGithubUsername ? t("（已绑定 @{1}）", [embedState.hostGithubUsername]) : ""}。`
              : t("AstroBox 和 GitHub 主账号必须登录；读取账号仅对具备社区仓库审核权限的主账号开放，用于审核者绕过 API 速率限制。")}
          </Text>
        }
        className={cardClassName}
      >
        <div>
          <div className="flex items-center gap-3 px-2 py-3">
            <Avatar
              size="3"
              radius="full"
              src={accounts.astrobox?.avatar || undefined}
              fallback="AB"
            />
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-[var(--gray-12)]">
                AstroBox <Badge color="gray">{t("必需")}</Badge>
              </p>
              <p className="truncate text-xs text-[var(--gray-11)]">
                {accounts.astrobox?.token?.trim()
                  ? accounts.astrobox?.name ||
                    accounts.astrobox?.username ||
                    "AstroBox"
                  : t("登录后使用数据分析与创作者服务")}
              </p>
            </div>
            {accounts.astrobox?.token?.trim() ? (
              <Button
                variant="soft"
                color="red"
                onClick={() => setLogoutProvider("astrobox")}
              >
                <SignOutIcon size={15} />
                {t("退出登录")}</Button>
            ) : (
              <Button asChild>
                <Link to="/login">{t("登录 AstroBox")}</Link>
              </Button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 border-t border-[var(--gray-a5)] px-2 py-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-[var(--gray-12)]">
              <GithubLogoIcon size={22} weight="duotone" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-[var(--gray-12)]">
                GitHub
                <Badge color="gray">{t("必需")}</Badge>
              </p>
              <p className="truncate text-xs text-[var(--gray-11)]">
                {accounts.github?.token?.trim()
                  ? t("@{1} · 主账号负责审核/合并；读取账号分摊内容浏览额度", [accounts.github.username])
                  : t("登录后发布和管理资源；审核者可以添加读取账号分摊额度")}
              </p>
            </div>
            {accounts.github?.token?.trim() ? (
              <GithubAccountStack
                primary={accounts.github}
                readers={readers}
                canAdd={canAddReader}
                addDisabledReason={gateMessage}
                onManage={() => setAccountsDrawerOpen(true)}
                onAdd={handleOpenAddReader}
              />
            ) : (
              <Button
                disabled={githubBusy}
                onClick={() => void startGithubLogin()}
              >
                {githubBusy && <Spinner size="1" />}
                {githubBusy ? t("等待授权") : t("登录 GitHub")}
              </Button>
            )}
          </div>

          {githubSession && (
            <Flex direction="column" gap="3" px="2" py="3" aria-live="polite">
              <Text size="2">
                {t("在浏览器中输入以下代码，完成 GitHub 授权。")}</Text>
              <Text size="5" weight="bold" asChild>
                <code>{githubSession.userCode}</code>
              </Text>
              <Flex gap="3" wrap="wrap">
                <Button
                  variant="soft"
                  onClick={() => void handleOpenAuthorization()}
                >
                  <ArrowSquareOutIcon />
                  {t("打开授权页面")}</Button>
                <Button
                  variant="soft"
                  color="gray"
                  onClick={() => void handleCopyUserCode()}
                >
                  {t("复制授权码")}</Button>
              </Flex>
            </Flex>
          )}
          {primaryLoginError && (
            <Callout.Root color="red" role="alert">
              <Callout.Icon>
                <WarningIcon />
              </Callout.Icon>
              <Callout.Text>
                {primaryLoginError || t("GitHub 登录失败，请重试。")}
              </Callout.Text>
            </Callout.Root>
          )}

          <div className="border-t border-[var(--gray-a5)] pt-3">
            <Flex justify="between" align="center" gap="3" wrap="wrap">
              <div className="flex flex-col gap-0.5">
                <Text size="2" weight="medium">
                  {t("账号系统服务节点")}</Text>
                <Text size="1" color="gray">
                  {embedState.embedded
                    ? t("跟随 AstroBox 客户端节点：{1}", [activeNodeMeta.label])
                    : t("切换 AstroBox 账号与社区接口节点，切换后立即生效")}
                </Text>
              </div>
              {embedState.embedded ? (
                <Badge color="indigo" variant="soft">
                  {activeNodeMeta.label}
                </Badge>
              ) : (
                <Flex gap="2" wrap="wrap">
                  {ASTROBOX_SERVER_NODES.map((node) => (
                    <Button
                      key={node.id}
                      size="1"
                      variant={effectiveNodeId === node.id ? "solid" : "soft"}
                      color={effectiveNodeId === node.id ? "indigo" : "gray"}
                      onClick={() => {
                        setAstroboxServerNode(node.id);
                        setServerNode(node.id);
                        toast.success(t("已切换至 {1}", [node.label]));
                      }}
                    >
                      {node.label}
                    </Button>
                  ))}
                </Flex>
              )}
            </Flex>
          </div>

          {!hideAfdian && (
            <div id="afdian-account" className="border-t border-[var(--gray-a5)]">
              <AfdianAccountSection showNotifications={!hideNotificationSwitch} />
            </div>
          )}
        </div>
      </SectionCard>

      <GithubAccountsDrawer
        open={accountsDrawerOpen}
        onClose={() => setAccountsDrawerOpen(false)}
        primary={accounts.github}
        readers={readers}
        access={access}
        canAdd={canAddReader}
        onAdd={handleOpenAddReader}
        onRemoveReader={setReaderToRemove}
        onLogoutPrimary={handleLogoutPrimaryClick}
        onRefreshQuota={handleRefreshQuota}
        refreshingQuota={refreshingQuota}
      />

      <AddGithubReaderDialog
        open={addReaderOpen}
        onOpenChange={setAddReaderOpen}
        primary={accounts.github}
        canAdd={canAddReader}
        gateMessage={gateMessage}
        onAdded={handleAddedReader}
      />

      <AlertDialog.Root
        open={readerToRemove !== null}
        onOpenChange={(open) => {
          if (!open) setReaderToRemove(null);
        }}
      >
        <AlertDialog.Content>
          <AlertDialog.Title>{t("移除读取账号")}</AlertDialog.Title>
          <AlertDialog.Description>
            {t("移除 @")}{readerToRemove?.username}{" "}
            {t("后，它不会再参与内容浏览。若要彻底撤销，请到 GitHub 设置中删除该 Token 或撤销 OAuth 授权。")}</AlertDialog.Description>
          <Flex gap="3" mt="4" justify="end">
            <AlertDialog.Cancel>
              <Button variant="soft" color="gray">
                {t("取消")}</Button>
            </AlertDialog.Cancel>
            <AlertDialog.Action>
              <Button color="red" onClick={confirmRemoveReader}>
                {t("移除")}</Button>
            </AlertDialog.Action>
          </Flex>
        </AlertDialog.Content>
      </AlertDialog.Root>

      <AlertDialog.Root
        open={logoutProvider !== null}
        onOpenChange={(open) => {
          if (!open) setLogoutProvider(null);
        }}
      >
        <AlertDialog.Content>
          <AlertDialog.Title>
            {t("退出")} {logoutProvider === "astrobox" ? "AstroBox" : "GitHub"} {t("账号")}</AlertDialog.Title>
          <AlertDialog.Description>
            {logoutProvider === "github"
              ? t("退出后会同时移除所有读取账号，审核与合并将不可用。")
              : t("退出后需要重新登录，才能继续使用控制台。")}
          </AlertDialog.Description>
          <Flex gap="3" mt="4" justify="end">
            <AlertDialog.Cancel>
              <Button variant="soft" color="gray">
                {t("取消")}</Button>
            </AlertDialog.Cancel>
            <AlertDialog.Action>
              <Button color="red" onClick={handleLogout}>
                {t("退出登录")}</Button>
            </AlertDialog.Action>
          </Flex>
        </AlertDialog.Content>
      </AlertDialog.Root>
    </>
  );
}
