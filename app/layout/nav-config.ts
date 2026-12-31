import { sandboxPage } from "~/config/sandbox";
import type { Icon } from "@phosphor-icons/react";
import {
  ArchiveIcon,
  CalendarStarIcon,
  PackageIcon,
  ChartBarIcon,
  ChartPieSliceIcon,
  ChatCenteredTextIcon,
  ChatsCircleIcon,
  CompassRoseIcon,
  CurrencyCircleDollarIcon,
  EnvelopeSimpleIcon,
  FingerprintSimpleIcon,
  FlaskIcon,
  FlagIcon,
  GearFineIcon,
  GitPullRequestIcon,
  IdentificationBadgeIcon,
  KeyIcon,
  LifebuoyIcon,
  NotePencilIcon,
  SparkleIcon,
  ListMagnifyingGlassIcon,
  ReceiptIcon,
  RocketLaunchIcon,
  ShieldCheckIcon,
  ShieldWarningIcon,
  StackIcon,
  UploadIcon,
  UserListIcon,
  UsersThreeIcon,
} from "@phosphor-icons/react";

export interface NavLinkConfig {
  id: string;
  path: string;
  icon: Icon;
  label: string;
  isPlus?: boolean;
  alwaysVisible?: boolean;
  fixedPosition?: boolean;
  requireRoles?: string[];
}

export interface NavSectionConfig {
  id: string;
  title?: string;
  items: NavLinkConfig[];
}

export const NAV_SECTIONS: NavSectionConfig[] = [
  {
    id: "dashboard",
    items: [
      {
        id: "overview",
        icon: ChartBarIcon,
        label: "概览",
        path: "/",
      },
      {
        id: "creator-distribution",
        icon: SparkleIcon,
        label: "内容分发",
        path: "/distribution",
      },
      {
        id: "analysis",
        icon: ChartPieSliceIcon,
        label: "数据分析",
        isPlus: true,
        path: "/analysis",
      },
      {
        id: "interactions",
        icon: ChatsCircleIcon,
        label: "互动管理",
        path: "/interactions",
      },
      {
        id: "featured-notes",
        icon: NotePencilIcon,
        label: "精选笔记",
        isPlus: true,
        path: "/featured-notes",
      },
      {
        id: "creator-events",
        icon: CalendarStarIcon,
        label: "活动 Event",
        path: "/events",
      },
      {
        id: "creator-boost",
        icon: RocketLaunchIcon,
        label: "内容推流",
        isPlus: true,
        path: "/boost",
      },
      {
        id: "creator-orgs",
        icon: UsersThreeIcon,
        label: "组织共创",
        isPlus: true,
        path: "/orgs",
      },
    ],
  },
  {
    id: "afdian",
    title: "爱发电",
    items: [
      {
        id: "afdian-income",
        icon: CurrencyCircleDollarIcon,
        label: "爱发电收入",
        path: "/afdian-income",
      },
      {
        id: "afdian-messages",
        icon: ChatsCircleIcon,
        label: "爱发电私信",
        path: "/afdian-messages",
      },
    ],
  },
  {
    id: "resource",
    title: "资源",
    items: [
      {
        id: "resource-manage",
        icon: ArchiveIcon,
        label: "已发布资源",
        path: "/manage",
      },
      {
        id: "resource-new-series",
        icon: StackIcon,
        label: "发布新系列",
        path: "/new-resource?type=series",
      },
      {
        id: "resource-review-list",
        icon: ListMagnifyingGlassIcon,
        label: "审核列表",
        path: "/publish",
      },
      {
        id: "resource-encrypt",
        icon: FingerprintSimpleIcon,
        label: "资源加解密与激活",
        path: "/encrypt",
      },
      {
        id: "beta-testing",
        icon: FlaskIcon,
        label: "测试分发",
        isPlus: true,
        path: "/beta",
      },
    ],
  },
  {
    id: "management",
    title: "管理",
    items: [
      {
        id: "settings",
        icon: GearFineIcon,
        label: "设置",
        path: "/settings",
        alwaysVisible: true,
      },
    ],
  },
  {
    id: "internal",
    title: "内部工具",
    items: [
      {
        id: "resreview",
        icon: GitPullRequestIcon,
        label: "PR审核",
        path: "/resreview",
      },
      {
        id: "review-team",
        icon: UserListIcon,
        label: "审核组管理",
        path: "/review-team",
      },
      {
        id: "review-presets",
        icon: ChatCenteredTextIcon,
        label: "预制回复",
        path: "/review-presets",
      },
      {
        id: "manage-resources",
        icon: PackageIcon,
        label: "资源管理",
        path: "/manage-resources",
      },
      {
        id: "explorepage",
        icon: CompassRoseIcon,
        label: "探索页管理",
        path: "/explorepage",
      },
    ],
  },
  {
    id: "admin",
    title: "管理后台",
    items: [
      {
        id: "admin-accounts",
        icon: UsersThreeIcon,
        label: "账号管理",
        path: "/admin/accounts",
        requireRoles: ["admin", "moderator"],
      },
      {
        id: "admin-orders",
        icon: ReceiptIcon,
        label: "订单与权益",
        path: "/admin/orders",
        requireRoles: ["admin", "moderator"],
      },
      {
        id: "admin-reports",
        icon: FlagIcon,
        label: "举报管理",
        path: "/admin/reports",
        requireRoles: ["admin", "moderator"],
      },
      {
        id: "admin-tickets",
        icon: LifebuoyIcon,
        label: "工单管理",
        path: "/admin/tickets",
        requireRoles: ["admin", "moderator"],
      },
      {
        id: "admin-inbox",
        icon: EnvelopeSimpleIcon,
        label: "信箱管理",
        path: "/admin/inbox",
        requireRoles: ["admin", "moderator"],
      },
      {
        id: "admin-account-deletion",
        icon: IdentificationBadgeIcon,
        label: "注销工单",
        path: "/admin/account-deletion",
        requireRoles: ["admin", "moderator"],
      },
      {
        id: "admin-hotupdate",
        icon: RocketLaunchIcon,
        label: "热更新管理",
        path: "/admin/hotupdate",
        requireRoles: ["admin"],
      },
      {
        id: "admin-security",
        icon: ShieldWarningIcon,
        label: "安全风控",
        path: "/admin/security",
        requireRoles: ["admin", "moderator"],
      },
      {
        id: "admin-partner-decrypt",
        icon: KeyIcon,
        label: "第三方解密",
        path: "/admin/partner-decrypt",
        requireRoles: ["admin", "moderator"],
      },
      {
        id: "admin-feed",
        icon: SparkleIcon,
        label: "Feed 工作台",
        path: "/admin/feed",
        requireRoles: ["admin", "moderator"],
      },
      {
        id: "admin-community",
        icon: ShieldCheckIcon,
        label: "社区审核",
        path: "/admin/community",
        requireRoles: ["admin", "moderator"],
      },
    ],
  },
];

export const NAV_ITEMS_IN_ORDER = NAV_SECTIONS.flatMap(
  (section) => section.items,
);

/**
 * 导航项 id 的历史别名。改名后必须把旧 id 映射到新 id，
 * 否则用户已保存的排序 / 显隐偏好会对不上：排序里旧 id 失效会把该项目挤到分组末尾。
 */
export const NAV_ITEM_ID_ALIASES: Record<string, string> = {
  cloudcontrol: "manage-resources",
};

export const NAV_PRIMARY_ACTION: NavLinkConfig = {
  id: "publish-new-resource",
  path: "/new-resource",
  icon: UploadIcon,
  label: "发布新资源",
  fixedPosition: true,
};

export function hasRequiredNavRole(
  item: NavLinkConfig,
  roles: readonly string[],
) {
  if (!item.requireRoles?.length) return true;
  return item.requireRoles.some((role) => roles.includes(role));
}

/**
 * 与 PR 审核一致的策略：侧栏默认展示所有入口，
 * 页面进入后再按自身权限（角色 / 仓库权限）给出提示或拦截。
 */
export function isNavItemPermitted(item: NavLinkConfig, roles: readonly string[]) {
  return sandboxPage(item.path) && hasRequiredNavRole(item, roles);
}

export function sortNavItems<T extends { id: string }>(
  items: readonly T[],
  itemOrder: readonly string[],
): T[] {
  if (itemOrder.length === 0) return [...items];

  const orderIndexes = new Map(
    itemOrder.map((itemId, index) => [itemId, index]),
  );
  return [...items].sort((first, second) => {
    const firstIndex = orderIndexes.get(first.id) ?? Number.MAX_SAFE_INTEGER;
    const secondIndex = orderIndexes.get(second.id) ?? Number.MAX_SAFE_INTEGER;
    return firstIndex - secondIndex;
  });
}

export function normalizePath(path?: string) {
  if (!path) {
    return "/";
  }

  const value = path.trim();
  if (!value || value === "/") {
    return "/";
  }

  const leading = value.startsWith("/") ? value : `/${value}`;
  const normalized = leading.replace(/\/+$/, "");
  return normalized || "/";
}

export function matchesNavPath(navPath: string, pathname: string) {
  const normalizedNav = normalizePath(navPath);
  const normalizedPath = normalizePath(pathname);
  if (normalizedNav === "/") {
    return normalizedPath === "/";
  }

  return (
    normalizedPath === normalizedNav ||
    normalizedPath.startsWith(`${normalizedNav}/`)
  );
}

export function findNavIndex(
  pathname: string,
  itemOrder: readonly string[] = [],
) {
  const normalized = normalizePath(pathname);
  const orderedItems = sortNavItems(NAV_ITEMS_IN_ORDER, itemOrder);
  for (let index = 0; index < orderedItems.length; index += 1) {
    const navItem = orderedItems[index];
    if (matchesNavPath(navItem.path, normalized)) {
      return index;
    }
  }

  return null;
}

export function getSegments(pathname: string) {
  return normalizePath(pathname)
    .split("/")
    .filter((segment) => segment.length > 0);
}

export function isAfdianNavSection(section: Pick<NavSectionConfig, "id">) {
  return section.id === "afdian";
}

export function isAfdianNavItem(item: Pick<NavLinkConfig, "id" | "path">) {
  return item.id.startsWith("afdian-") || item.path.startsWith("/afdian");
}
