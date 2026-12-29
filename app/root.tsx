import { checkSandbox, sandbox, sandboxPage, switchSandbox } from "./config/sandbox";
import { useCcI18n } from "~/i18n/core";
import "./app.css";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Link, Navigate, Outlet, useLocation, useNavigate } from "react-router";
import { Button, Flex, Heading, Spinner, Theme } from "@radix-ui/themes";
import { ArrowLeftIcon } from "@phosphor-icons/react";
import { CONSOLE_THEME_PROPS } from "./components/ConsoleTheme";
import UiScaleShell from "./components/UiScaleShell";
import PageTransition from "./components/transition/page-transition";
import {
    ENTER_DURATION,
    ENTER_EASE,
    EXIT_DURATION,
    EXIT_EASE,
    getExitOffset,
    getInitialOffset,
} from "./components/transition/transition-config";
import { useFrozenOutlet } from "./components/transition/use-frozen-outlet";
import Nav from "./layout/nav";
import { matchesNavPath, NAV_ITEMS_IN_ORDER } from "./layout/nav-config";
import {
    installAbEmbedBridge,
    notifyAbHostRouteChanged,
    registerAbBackHandler,
    shouldHideAfdianInEmbed,
    useAbEmbedState,
} from "./logic/ab-embed-bridge";
import AutoUpdateChecker from "./components/update/AutoUpdateChecker";
import AutoBetaUpdateChecker from "./components/update/AutoBetaUpdateChecker";
import BroadcastDialogHost from "./components/announcement/BroadcastDialogHost";
import AfdianMessageNotificationHost from "./components/afdian/AfdianMessageNotificationHost";
import AfdianAiAutoReplyHost from "./components/afdian/AfdianAiAutoReplyHost";
import { refreshAstroboxAccount } from "./logic/account/astrobox";
import { ensurePrimaryGithubIdentity } from "./logic/account/github";
import { loadStartupPage } from "./config/startupPage";
import {
    markStartupRedirectApplied,
    resetStartupRedirect,
    resolveStartupRedirectPath,
} from "./logic/startup-page";
import { NavVisibilityProvider } from "./layout/nav-visibility-context";
import { InboxDrawerProvider, useInboxDrawer } from "./components/inbox/drawer-context";
import InboxDrawer from "./components/inbox/InboxDrawer";
import { Toaster } from "sonner";
import { useUiScaleViewport } from "./components/UiScaleContext";
import SessionExpiredPrompt from "./components/session-expired-prompt";
import {
    getGithubBindingStatus,
    hasRequiredAccounts,
    useAccountState,
} from "./logic/account/store";

function InboxDrawerHost() {
  const { open, closeInbox, reuseHistoryEntry } = useInboxDrawer();
  return (
    <InboxDrawer
      open={open}
      onClose={closeInbox}
      replaceHistoryEntry={reuseHistoryEntry}
    />
  );
}

/**
 * Toast 宿主。必须挂进缩放视口的浮层宿主（.ui-scale-portal-host），
 * 不能留在 <Theme> 内部：
 *
 * Radix Themes 给根主题节点写了 `position: relative; z-index: 0`
 * （@radix-ui/themes/styles.css 的 `.radix-themes:where([data-is-root-theme='true'])`），
 * 这会让 <Theme> 的整棵子树变成一个独立层叠上下文。sonner 的
 * `[data-sonner-toaster]` 虽然声明了 z-index: 999999999，但它落在该上下文内部，
 * 对外只等价于 z-index: 0；而抽屉（SettingsDrawer / InboxDrawer 的 z-110/z-120、
 * 窄屏 vaul 侧栏的 z-40/z-50）都挂在 .ui-scale-portal-host 里，处在同一层叠
 * 上下文内且排在 <Theme> 之后，于是反过来把 toast 压住了。
 *
 * 宿主未就绪时（首帧 ref 回调之前）先内联渲染兜底：sonner 的 Toaster 是
 * useState([]) + 订阅外部 ToastState，晚挂载不会回放已发出的 toast，
 * 不兜底会静默吞掉首帧的提示。
 */
function ToastHost({ appearance }: { appearance: "light" | "dark" }) {
  const { portalContainer } = useUiScaleViewport();
  const toaster = (
    <Toaster
      position="bottom-right"
      richColors
      theme={appearance}
      duration={4000}
      offset={{
        top: "max(16px, var(--ui-safe-area-top))",
        right: "max(16px, var(--ui-safe-area-right))",
        bottom: "max(16px, var(--ui-safe-area-bottom))",
        left: "max(16px, var(--ui-safe-area-left))",
      }}
    />
  );
  return portalContainer ? createPortal(toaster, portalContainer) : toaster;
}

function AstroboxAccountRefresher() {
    const hasRefreshedRef = useRef(false);

    useEffect(() => {
        if (hasRefreshedRef.current) return;
        hasRefreshedRef.current = true;
        void refreshAstroboxAccount();
    }, []);

    // 用户通常在外部浏览器里完成 Casdoor 绑定（如 GitHub），回到本应用窗口时
    // 自动重新同步一次，把最新绑定及时回填到服务端 MongoDB。节流避免频繁切窗刷屏。
    useEffect(() => {
        const REFRESH_THROTTLE_MS = 30_000;

        const handleVisible = () => {
            if (document.visibilityState === "visible") {
                void refreshAstroboxAccount({ throttleMs: REFRESH_THROTTLE_MS });
            }
        };
        const handleFocus = () => {
            void refreshAstroboxAccount({ throttleMs: REFRESH_THROTTLE_MS });
        };

        document.addEventListener("visibilitychange", handleVisible);
        window.addEventListener("focus", handleFocus);

        return () => {
            document.removeEventListener("visibilitychange", handleVisible);
            window.removeEventListener("focus", handleFocus);
        };
    }, []);

    return null;
}

export default function RootLayout() {
  const { t, lang } = useCcI18n();
    const location = useLocation();
    const frozenOutlet = useFrozenOutlet();
    const accounts = useAccountState();
    const bindingCheck = getGithubBindingStatus(accounts);
    const canUseConsole = hasRequiredAccounts(accounts);
    const isWelcome = location.pathname === "/welcome";
    const embedState = useAbEmbedState();
    // 嵌入模式等待宿主水合存储与会话，或旧缓存正在补拉绑定/GitHub ID 时先展示加载态，避免误踢回 /welcome。
    const awaitingSessionHydration =
        (embedState.embedded && !embedState.sessionReady) ||
        bindingCheck.status === "pending_verification";
    // 未登录时只保留欢迎页与内置登录页；设置（含退出登录后）一律回到欢迎页，
    // 设置内容改由欢迎页的设置抽屉承载。
    const isSetupPage = isWelcome || location.pathname === "/login";
    const needsLogin = !awaitingSessionHydration && !canUseConsole && !isSetupPage;
    // 启动页：仅在本次启动首次落到概览页时跳转一次（登录完成后落地也走这里）。
    const startupRedirectPath = resolveStartupRedirectPath({
        pathname: location.pathname,
        canUseConsole,
        startupPage: loadStartupPage(),
    });

    const navigate = useNavigate();
    const hideAfdian = shouldHideAfdianInEmbed(embedState);

    useEffect(() => {
        if (accounts.github?.token?.trim() && !accounts.github.id) {
            void ensurePrimaryGithubIdentity();
        }
    }, [accounts.github?.token, accounts.github?.id]);
    const [verifiedToken, setVerifiedToken] = useState("");
    const token = accounts.astrobox?.token;
    useEffect(() => {
        if (!sandbox || !token || (embedState.embedded && !embedState.connected)) return;
        let active = true;
        const deny = () => setVerifiedToken("");
        const verify = () => {
            if (document.visibilityState === "hidden") return;
            void checkSandbox().then(() => { if (active) setVerifiedToken(token); })
                .catch(() => { if (active) deny(); });
        };
        verify();
        window.addEventListener("abcc-sandbox-denied", deny);
        document.addEventListener("visibilitychange", verify);
        return () => {
            active = false;
            window.removeEventListener("abcc-sandbox-denied", deny);
            document.removeEventListener("visibilitychange", verify);
        };
    }, [token, embedState.embedded, embedState.connected]);
    const isBlockedAfdianRoute =
        hideAfdian &&
        (location.pathname === "/afdian-income" ||
            location.pathname === "/afdian-messages" ||
            location.pathname.startsWith("/afdian-"));

    useEffect(() => {
        installAbEmbedBridge();
    }, []);

    useEffect(() => {
        if (!embedState.embedded) return;
        const getHistoryIdx = () =>
            typeof window !== "undefined" &&
            typeof window.history.state === "object" &&
            window.history.state !== null &&
            typeof (window.history.state as { idx?: unknown }).idx === "number"
                ? (window.history.state as { idx: number }).idx
                : 0;

        return registerAbBackHandler(() => {
            if (getHistoryIdx() > 0) {
                navigate(-1);
                return true;
            }
            return false;
        });
    }, [embedState.embedded, navigate]);

    useEffect(() => {
        if (!embedState.embedded) return;
        const matched = NAV_ITEMS_IN_ORDER.find((item) =>
            matchesNavPath(item.path, location.pathname),
        );
        const idx =
            typeof window !== "undefined" &&
            typeof window.history.state === "object" &&
            window.history.state !== null &&
            typeof (window.history.state as { idx?: unknown }).idx === "number"
                ? (window.history.state as { idx: number }).idx
                : 0;
        notifyAbHostRouteChanged({
            path: location.pathname,
            title: matched?.label ? t(matched.label) : undefined,
            canGoBack: idx > 0,
        });
    }, [embedState.embedded, embedState.connected, location.pathname, lang, t]);

    useEffect(() => {
        if (startupRedirectPath) markStartupRedirectApplied();
    }, [startupRedirectPath]);

    // 账号被清空（退出登录）时归还启动页机会：本次会话里重新登录后仍落到启动页。
    const hadConsoleAccessRef = useRef(canUseConsole);
    useEffect(() => {
        if (hadConsoleAccessRef.current && !canUseConsole) {
            resetStartupRedirect();
        }
        hadConsoleAccessRef.current = canUseConsole;
    }, [canUseConsole]);
    const isWallpaperEditor = location.pathname === "/publish/wallpaper";
    // 全局固定深色：欢迎页与设置抽屉的表面色是硬编码深色，跟随系统浅色会让
    // Radix token 翻成 light，产出白底 + 黑字压黑底的崩坏界面。
    const appearance = "dark";
    // 公共页面（欢迎/设置/登录）的进出方向：进入欢迎页视为「返回」，欢迎页从上方落下、
    // 当前页向下退场；其余（进入设置/登录）视为前进，向上位移。
    const publicTransitionDirection: 1 | -1 = isWelcome ? -1 : 1;

    if (sandbox && (!token || verifiedToken !== token)) {
        return <Theme {...CONSOLE_THEME_PROPS}><Flex direction="column" gap="3" p="5" align="start">
            测试环境需要已放行的 AstroBox 账号
            <Button onClick={() => window.location.reload()}>重试</Button>
            {!embedState.embedded && <Button variant="soft" onClick={() => switchSandbox()}>返回正式环境</Button>}
        </Flex></Theme>;
    }
    return (
        <UiScaleShell disabled={canUseConsole && isWallpaperEditor}>
            <Theme {...CONSOLE_THEME_PROPS}>
                {sandbox && <div className="fixed right-4 bottom-4 z-[9999]">
                    <Button color="amber" size="1" disabled={embedState.embedded} onClick={() => switchSandbox()}>
                        {embedState.embedded ? "测试环境 · 随 AstroBox 切换" : "测试环境 · 退出"}
                    </Button>
                </div>}
                <AstroboxAccountRefresher />
                {!embedState.embedded && <AutoUpdateChecker />}
                {!sandbox && !embedState.embedded && <AutoBetaUpdateChecker />}
                {!sandbox && canUseConsole && (
                    <>
                        <BroadcastDialogHost />
                        {!hideAfdian && <AfdianMessageNotificationHost />}
                        {!hideAfdian && <AfdianAiAutoReplyHost />}
                    </>
                )}
                {awaitingSessionHydration ? (
                    <Flex
                        align="center"
                        justify="center"
                        height="100%"
                        width="100%"
                    >
                        <Spinner size="3" />
                    </Flex>
                ) : needsLogin ? (
                    <Navigate to="/welcome" replace />
                ) : isBlockedAfdianRoute || !sandboxPage(location.pathname) ? (
                    <Navigate to="/" replace />
                ) : startupRedirectPath && sandboxPage(startupRedirectPath) ? (
                    // 先于常规内容渲染跳转，避免概览页闪一帧再跳走。
                    <Navigate to={startupRedirectPath} replace />
                ) : isWelcome || !canUseConsole ? (
                    <div className="relative h-full min-h-0 w-full overflow-hidden">
                        <AnimatePresence
                            mode="sync"
                            initial={false}
                            custom={publicTransitionDirection}
                        >
                            <motion.div
                                key={location.pathname}
                                custom={publicTransitionDirection}
                                className="absolute inset-0 h-full w-full"
                                variants={{
                                    initial: (direction: 1 | -1) => ({
                                        y: getInitialOffset("y", direction),
                                        opacity: 0,
                                    }),
                                    animate: {
                                        y: 0,
                                        opacity: 1,
                                        transition: { duration: ENTER_DURATION, ease: ENTER_EASE },
                                    },
                                    exit: (direction: 1 | -1) => ({
                                        y: getExitOffset("y", direction),
                                        opacity: 0,
                                        transition: { duration: EXIT_DURATION, ease: EXIT_EASE },
                                    }),
                                }}
                                initial="initial"
                                animate="animate"
                                exit="exit"
                            >
                                {isWelcome ? (
                                    <div className="h-full w-full overflow-x-hidden overflow-y-auto">
                                        {frozenOutlet}
                                    </div>
                                ) : (
                                    <Flex asChild direction="column" height="100%">
                                        <main>
                                            <div className="mx-auto flex w-full max-w-[424px] flex-col px-4 pt-9 pb-4">
                                                <Flex align="center" gap="2">
                                                    <Button variant="ghost" color="gray" asChild>
                                                        <Link to="/welcome" aria-label={t("返回欢迎页")}>
                                                            <ArrowLeftIcon size={18} />
                                                        </Link>
                                                    </Button>
                                                    <Heading as="h1" size="5">{t("登录 AstroBox")}</Heading>
                                                </Flex>
                                            </div>
                                            <div className="relative flex-1 min-h-0 overflow-hidden">
                                                <div className="absolute inset-0 h-full w-full overflow-y-auto">
                                                    {frozenOutlet}
                                                </div>
                                            </div>
                                        </main>
                                    </Flex>
                                )}
                            </motion.div>
                        </AnimatePresence>
                    </div>
                ) : isWallpaperEditor ? (
                    <main className="h-full min-h-0 w-full overflow-hidden">
                        <Outlet />
                    </main>
                ) : (
                    <NavVisibilityProvider>
                        {/* 信箱浮层必须挂在 <Nav /> 之外：窄屏 Nav 自身就是 vaul
                            Drawer，信箱留在它子树里会共享同一套浮层判定，点消息会
                            连带收起侧栏并把信箱一起卸载。结构对齐 AstroBox 端
                            （InboxButton 挂在页面 header，全链路无 Drawer）。 */}
                        <InboxDrawerProvider>
                            <div className="flex h-full min-h-0 w-full flex-col md:flex-row">
                                <Nav />
                                <main className="flex-1 h-full min-h-0 min-w-0">
                                    <PageTransition />
                                </main>
                            </div>
                            <InboxDrawerHost />
                        </InboxDrawerProvider>
                    </NavVisibilityProvider>
                )}
                <SessionExpiredPrompt />
                <ToastHost appearance={appearance} />
            </Theme>
        </UiScaleShell>
    );
}
