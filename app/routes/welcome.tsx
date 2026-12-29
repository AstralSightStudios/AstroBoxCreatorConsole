import { useCcI18n } from "~/i18n/core";
import { Link, useNavigate } from "react-router";
import { Button, Container, Flex, Heading } from "@radix-ui/themes";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ArrowRightIcon, GearSixIcon } from "@phosphor-icons/react";
import { useEffect, useState, type MouseEvent } from "react";
import AccountsSection from "~/components/settings/AccountsSection";
import SettingsDrawer from "~/components/settings/SettingsDrawer";
import { useAbEmbedState } from "~/logic/ab-embed-bridge";
import {
  getGithubBindingStatus,
  hasRequiredAccounts,
  useAccountState,
} from "~/logic/account/store";
import "./welcome.css";

export default function Welcome() {
  const { t } = useCcI18n();
  const navigate = useNavigate();
  const accounts = useAccountState();
  const embedState = useAbEmbedState();
  const ready = hasRequiredAccounts(accounts);
  const binding = getGithubBindingStatus(accounts);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const isMacOS =
    typeof document !== "undefined" &&
    document.documentElement.classList.contains("macos");

  // 账号全部就绪（含重启后宿主会话水合完成）时自动进入控制台，不再停留在欢迎页。
  useEffect(() => {
    if (!ready) return;
    if (embedState.embedded && !embedState.sessionReady) return;
    navigate("/", { replace: true });
  }, [ready, embedState.embedded, embedState.sessionReady, navigate]);

  const handleTitlebarMouseDown = (event: MouseEvent<HTMLElement>) => {
    if (event.button !== 0 || !("__TAURI_INTERNALS__" in window)) return;
    void getCurrentWindow().startDragging();
  };

  const disabledLabel =
    binding.status === "mismatch"
      ? t("请登录与 AstroBox 绑定的 GitHub 账号")
      : binding.status === "astrobox_unbound"
        ? t("请先为 AstroBox 账号绑定 GitHub")
        : t("请先登录 AstroBox 和 GitHub 账号");

  return (
    <div className="welcome-page">
      {isMacOS && (
        <header
          className="welcome-titlebar tauri-drag-region"
          data-tauri-drag-region
          aria-label={t("窗口标题栏")}
          onMouseDown={handleTitlebarMouseDown}
        />
      )}
      <div className="welcome-shell">
        <Container px="6" py="9" className="welcome-content">
          <Flex direction="column" gap="5">
            <Heading as="h1" style={{ fontSize: "22px" }}>
              {t("欢迎使用 CreatorConsole")}
            </Heading>
            <AccountsSection
              hideCardTitle
              hideNotificationSwitch
              hideServerNode={embedState.embedded}
              cardClassName="welcome-accounts-card"
            />
            <Flex align="center" gap="3">
              {ready ? (
                <Button size="3" radius="full" asChild>
                  <Link to="/">
                    {t("进入控制台")}
                    <ArrowRightIcon size={16} />
                  </Link>
                </Button>
              ) : (
                <Button size="3" radius="full" disabled>
                  {disabledLabel}
                  <ArrowRightIcon size={16} />
                </Button>
              )}
              <Button
                size="3"
                radius="full"
                variant="soft"
                color="gray"
                aria-label={t("账号与设置")}
                style={{ width: 40, paddingInline: 0 }}
                onClick={() => setSettingsOpen(true)}
              >
                <GearSixIcon size={18} />
              </Button>
            </Flex>
          </Flex>
        </Container>
      </div>
      <SettingsDrawer open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}
