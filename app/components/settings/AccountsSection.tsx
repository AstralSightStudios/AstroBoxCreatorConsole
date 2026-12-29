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
  CopyIcon,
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
  getGithubBindingStatus,
  logoutAccount,
  removeGithubReader,
  useAccountState,
  type AccountProvider,
  type GithubReaderAccount,
} from "~/logic/account/store";
import { refreshAstroboxAccount } from "~/logic/account/astrobox";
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
  hideServerNode = false,
  cardClassName = "bg-[var(--gray-a3)]! border-[var(--gray-a5)]!",
}: {
  hideCardTitle?: boolean;
  hideNotificationSwitch?: boolean;
  hideServerNode?: boolean;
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
  const [refreshingBinding, setRefreshingBinding] = useState(false);
  const binding = getGithubBindingStatus(accounts);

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

  const handleCopyUserCode = async (silent = false): Promise<boolean> => {
    const code = githubSession?.userCode;
    if (!code) return false;
    if (embedState.embedded && (await copyTextViaAbHost(code))) {
      if (!silent) toast.success(t("已复制授权码"));
      return true;
    }
    try {
      await navigator.clipboard.writeText(code);
      if (!silent) toast.success(t("已复制授权码"));
      return true;
    } catch {
      if (!silent) toast.error(ccT("复制失败，请手动复制"));
      return false;
    }
  };

  const handleCopyAndOpenAuthorization = async () => {
    const copied = await handleCopyUserCode(true);
    if (copied) {
      toast.success(t("已复制授权码，请在新页面粘贴完成授权"));
    }
    await handleOpenAuthorization();
  };

  const handleSwitchMismatchedGithub = () => {
    cancelGithubLogin();
    clearGithubQuotas();
    logoutAccount("github");
    void startGithubLogin();
  };

  const handleRefreshBinding = async () => {
    setRefreshingBinding(true);
    try {
      await refreshAstroboxAccount({ throttleMs: 0 });
    } finally {
      setRefreshingBinding(false);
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
                  : t("未登录")}
              </p>
            </div>
            {accounts.astrobox?.token?.trim() ? (
              !embedState.embedded && (
                <Button
                  variant="soft"
                  color="red"
                  onClick={() => setLogoutProvider("astrobox")}
                >
                  <SignOutIcon size={15} />
                  {t("退出登录")}</Button>
              )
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
                  ? `@${accounts.github.username}`
                  : (() => {
                      const hint =
                        binding.boundGithubUsername ||
                        (embedState.hostGithubUsername &&
                        !/^\d+$/.test(embedState.hostGithubUsername)
                          ? embedState.hostGithubUsername
                          : "");
                      return hint
                        ? t("请登录已绑定的 GitHub 账号 @{1}", [hint])
                        : t("未登录");
                    })()}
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
            <Flex
              direction="column"
              gap="3"
              px="3"
              py="3"
              my="2"
              className="rounded-lg border border-white/10 bg-white/[0.04]"
              aria-live="polite"
            >
              <Text size="2" color="gray" highContrast>
                {t("请先复制下方授权码，再前往 GitHub 粘贴完成授权：")}
              </Text>
              <Flex align="center" gap="2">
                <code className="min-w-0 flex-1 rounded-md border border-white/10 bg-black/30 px-3 py-2 text-center text-lg font-semibold tracking-[0.18em] text-white select-all">
                  {githubSession.userCode}
                </code>
                <Button
                  variant="soft"
                  color="gray"
                  aria-label={t("复制授权码")}
                  onClick={() => void handleCopyUserCode()}
                >
                  <CopyIcon size={15} />
                  {t("复制")}
                </Button>
              </Flex>
              <Flex gap="2" wrap="wrap">
                <Button onClick={() => void handleCopyAndOpenAuthorization()}>
                  <CopyIcon size={15} />
                  {t("复制授权码并前往 GitHub")}
                  <ArrowSquareOutIcon size={15} />
                </Button>
                <Button
                  variant="soft"
                  color="gray"
                  onClick={() => cancelGithubLogin()}
                >
                  {t("取消")}
                </Button>
              </Flex>
            </Flex>
          )}
          {binding.status === "mismatch" && (
            <Callout.Root color="red" role="alert" my="2">
              <Callout.Icon>
                <WarningIcon />
              </Callout.Icon>
              <Callout.Text>
                <Flex direction="column" gap="2" align="start">
                  <Text size="2">
                    {binding.boundGithubUsername
                      ? t("当前登录的 GitHub（@{1}）与 AstroBox 绑定的账号（@{2}）不一致，请切换账号后继续。", [
                          binding.loggedInGithubUsername || "",
                          binding.boundGithubUsername,
                        ])
                      : t("当前登录的 GitHub（@{1}）与 AstroBox 绑定的 GitHub 账号不一致，请切换账号后继续。", [
                          binding.loggedInGithubUsername || "",
                        ])}
                  </Text>
                  <Button size="1" color="red" variant="soft" onClick={handleSwitchMismatchedGithub}>
                    {t("退出并切换 GitHub")}
                  </Button>
                </Flex>
              </Callout.Text>
            </Callout.Root>
          )}
          {binding.status === "astrobox_unbound" && (
            <Callout.Root color="amber" role="alert" my="2">
              <Callout.Icon>
                <WarningIcon />
              </Callout.Icon>
              <Callout.Text>
                <Flex direction="column" gap="2" align="start">
                  <Text size="2">
                    {t("当前 AstroBox 账号尚未绑定 GitHub，请先在 AstroBox 账号设置中绑定后再登录。")}
                  </Text>
                  <Button
                    size="1"
                    color="amber"
                    variant="soft"
                    disabled={refreshingBinding}
                    onClick={() => void handleRefreshBinding()}
                  >
                    {refreshingBinding && <Spinner size="1" />}
                    {t("刷新绑定状态")}
                  </Button>
                </Flex>
              </Callout.Text>
            </Callout.Root>
          )}
          {primaryLoginError && (
            <Callout.Root color="red" role="alert" my="2">
              <Callout.Icon>
                <WarningIcon />
              </Callout.Icon>
              <Callout.Text>
                {primaryLoginError || t("GitHub 登录失败，请重试。")}
              </Callout.Text>
            </Callout.Root>
          )}

          {!hideServerNode && (
            <div className="border-t border-[var(--gray-a5)] px-2 pt-3">
              <Flex justify="between" align="center" gap="3" wrap="wrap">
                <Text size="2" weight="medium">
                  {t("账号系统服务节点")}</Text>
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
          )}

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
