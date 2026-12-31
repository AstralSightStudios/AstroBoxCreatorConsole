import { StrictMode } from "react";
import ReactDOM from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import RootLayout from "~/root";
import RouteErrorFallback from "~/components/RouteErrorFallback";
import Home from "~/routes/index";
import CreatorDistributionPage from "~/routes/distribution";
import Analysis from "~/routes/analysis";
import Interactions from "~/routes/interactions";
import FeaturedNotesPage from "~/routes/featured-notes";
import CreatorEventsPage from "~/routes/events";
import ResourceBoostPage from "~/routes/boost";
import OrganizationsPage from "~/routes/orgs";
import AdminCommunityPage from "~/routes/admin/community";
import AfdianIncomePage from "~/routes/afdian-income";
import AfdianMessagesPage from "~/routes/afdian-messages";
import Profile from "~/routes/profile";
import ManageResourcesPage from "~/routes/manage-resources/page";
import ManageResourceDetailPage from "~/routes/manage-resources/detail";
import ResourceEncrypt from "~/routes/resource/encrypt";
import ResourceManage from "~/routes/resource/manage";
import ResourcePublish from "~/routes/resource/publish";
import WallpaperEditorPage from "~/routes/resource/wallpaper";
import Settings from "~/routes/settings";
import AdminAccountsPage from "~/routes/admin/accounts";
import AdminInboxPage from "~/routes/admin/inbox";
import AdminOrdersPage from "~/routes/admin/orders";
import AdminReportsPage from "~/routes/admin/reports";
import AdminTicketsPage from "~/routes/admin/tickets";
import AdminHotUpdatePage from "~/routes/admin/hotupdate";
import AdminSecurityPage from "~/routes/admin/security";
import AdminPartnerDecryptPage from "~/routes/admin/partner-decrypt";
import AdminAccountDeletionPage from "~/routes/admin/account-deletion";
import AdminFeedPage from "~/routes/admin/feed";
import ReviewTeamPage from "~/routes/review-team";
import ResourceReviewPage from "~/routes/resreview/page";
import ReviewPresetsPage from "~/routes/review-presets";
import ExplorePageManager from "~/routes/explorepage";
import BetaProgramsPage from "~/routes/beta/page";
import BetaProgramDetailPage from "~/routes/beta/detail";
import LoginCallback from "./pages/callback";
import LoginPage from "./routes/login";
import Welcome from "~/routes/welcome";
import { isDesktopMac } from "~/config/uiScale";
import { installFrontendLogBridge } from "~/logic/logging";
import {
  installAbStorageBridge,
  isAbEmbeddedRuntime,
} from "~/logic/ab-embed-bridge";
import {
  NewResourcePublishPage,
  ResourceEditPage,
} from "./routes/resource/publish/new";

const isEmbeddedInAstroBox = isAbEmbeddedRuntime();
// 嵌入 AstroBox 内使用时，宿主标题栏已负责 macOS 红绿灯避让与窗口拖拽，iframe 内不再启用 .macos 避让样式。
const isMacOS =
  !isEmbeddedInAstroBox &&
  typeof navigator !== "undefined" &&
  isDesktopMac({
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    maxTouchPoints: navigator.maxTouchPoints,
  });

if (typeof document !== "undefined") {
  if (isEmbeddedInAstroBox) {
    document.documentElement.dataset.abEmbed = "true";
  }
  if (isMacOS) {
    document.documentElement.classList.add("macos");
  }
}

installAbStorageBridge();
installFrontendLogBridge();

const queryClient = new QueryClient();

const router = createBrowserRouter([
  {
    path: "/",
    element: <RootLayout />,
    errorElement: <RouteErrorFallback />,
    children: [
      { index: true, element: <Home /> },
      { path: "distribution", element: <CreatorDistributionPage /> },
      { path: "analysis", element: <Analysis /> },
      { path: "interactions", element: <Interactions /> },
      { path: "featured-notes", element: <FeaturedNotesPage /> },
      { path: "events", element: <CreatorEventsPage /> },
      { path: "boost", element: <ResourceBoostPage /> },
      { path: "orgs", element: <OrganizationsPage /> },
      { path: "afdian-income", element: <AfdianIncomePage /> },
      { path: "afdian-messages", element: <AfdianMessagesPage /> },
      { path: "publish", element: <ResourcePublish /> },
      { path: "manage", element: <ResourceManage /> },
      { path: "encrypt", element: <ResourceEncrypt /> },
      { path: "manage-resources", element: <ManageResourcesPage /> },
      { path: "manage-resources/detail", element: <ManageResourceDetailPage /> },
      { path: "beta", element: <BetaProgramsPage /> },
      { path: "beta/detail", element: <BetaProgramDetailPage /> },
      { path: "profile", element: <Profile /> },
      { path: "settings", element: <Settings /> },
      { path: "resreview", element: <ResourceReviewPage /> },
      { path: "resreview/list", element: <ResourceReviewPage /> },
      { path: "resreview/plugins", element: <ResourceReviewPage /> },
      { path: "resreview/detail", element: <ResourceReviewPage /> },
      { path: "review-presets", element: <ReviewPresetsPage /> },
      { path: "explorepage", element: <ExplorePageManager /> },
      { path: "admin/accounts", element: <AdminAccountsPage /> },
      { path: "admin/orders", element: <AdminOrdersPage /> },
      { path: "admin/reports", element: <AdminReportsPage /> },
      { path: "admin/tickets", element: <AdminTicketsPage /> },
      { path: "admin/inbox", element: <AdminInboxPage /> },
      { path: "admin/account-deletion", element: <AdminAccountDeletionPage /> },
      { path: "admin/hotupdate", element: <AdminHotUpdatePage /> },
      { path: "admin/security", element: <AdminSecurityPage /> },
      { path: "admin/partner-decrypt", element: <AdminPartnerDecryptPage /> },
      { path: "admin/feed", element: <AdminFeedPage /> },
      { path: "admin/community", element: <AdminCommunityPage /> },
      { path: "review-team", element: <ReviewTeamPage /> },
      { path: "new-resource", element: <NewResourcePublishPage /> },
      { path: "publish/edit", element: <ResourceEditPage /> },
      { path: "publish/wallpaper", element: <WallpaperEditorPage /> },
      { path: "manage/edit", element: <ResourceEditPage /> },
      { path: "login", element: <LoginPage /> },
      { path: "welcome", element: <Welcome /> },
    ],
  },
  {
    path: "/callback",
    element: <LoginCallback />,
  },
]);

ReactDOM.createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <div className="bg-bg">
        {isMacOS && (
          <div className="tauri-drag-bar" data-tauri-drag-region aria-hidden />
        )}
        <RouterProvider router={router} />
      </div>
    </QueryClientProvider>
  </StrictMode>,
);
