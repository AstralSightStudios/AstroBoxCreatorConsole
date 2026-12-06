import { useCcI18n } from "~/i18n/core";
import { ArrowLeftIcon } from "@phosphor-icons/react";
import { useLocation, useNavigate } from "react-router";
import { useAccountState } from "~/logic/account/store";
import {
  closeToAbHost,
  shouldHideAfdianInEmbed,
  useAbEmbedState,
} from "~/logic/ab-embed-bridge";
import {
  isAfdianNavItem,
  isNavItemPermitted,
  matchesNavPath,
  NAV_ITEMS_IN_ORDER,
} from "./nav-config";

/**
 * 移动端 Facetory 风格紧凑顶部胶囊导航（仅移动端生效，桌面端继续沿用左侧栏）。
 * 嵌入 AstroBox `/creator` 时自动带左上角返回主应用按钮，并承接宿主下发的安全区顶部内边距。
 */
export default function MobileTopNav() {
  const { t } = useCcI18n();
  const location = useLocation();
  const navigate = useNavigate();
  const accountState = useAccountState();
  const roles = accountState.astrobox?.roles ?? [];
  const embedState = useAbEmbedState();
  const { embedded, hostContext } = embedState;
  const hideAfdian = shouldHideAfdianInEmbed(embedState);

  const items = NAV_ITEMS_IN_ORDER.filter(
    (item) =>
      isNavItemPermitted(item, roles) && !(hideAfdian && isAfdianNavItem(item)),
  );
  const safeTop = hostContext?.safeAreaInsets?.top ?? 0;
  const hasHostTitlebar = Boolean(embedded && hostContext?.hasHostTitlebar);

  return (
    <header
      className="flex md:hidden shrink-0 items-center gap-1.5 border-b border-white/8 bg-[#121215]/95 px-2.5 pb-2"
      style={{
        paddingTop: hasHostTitlebar
          ? "8px"
          : safeTop > 0
            ? `${safeTop + 8}px`
            : "max(10px, env(safe-area-inset-top))",
      }}
    >
      {embedded && !hasHostTitlebar && (
        <button
          type="button"
          onClick={closeToAbHost}
          aria-label={t("返回 AstroBox")}
          className="grid size-8 shrink-0 place-items-center rounded-lg bg-white/6 text-white/85 active:scale-95"
        >
          <ArrowLeftIcon size={16} weight="bold" />
        </button>
      )}
      <nav
        aria-label={t("创作者导航")}
        className="flex flex-1 min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {items.map((item) => {
          const active = matchesNavPath(item.path, location.pathname);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => navigate(item.path)}
              className={`shrink-0 rounded-md px-2.5 py-1.5 text-[12.5px] font-medium whitespace-nowrap transition-colors ${
                active
                  ? "bg-white/14 text-white"
                  : "text-white/55 hover:text-white/85"
              }`}
            >
              {t(item.label)}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
