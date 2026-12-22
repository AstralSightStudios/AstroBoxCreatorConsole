import { expect, mock, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { authorQueryKey } from "../../app/routes/resreview/owner-pro";
import type { PrResourcePreview } from "../../app/routes/resreview/types";

// 服务端渲染不会执行下载副作用，直接把要加载的地址交给 img 以核对封面来源。
mock.module("../../app/routes/resreview/components/ResourceImagesSection", () => ({
  useEagerMedia: (url: string, enabled: boolean) => url.endsWith("/missing.png")
    ? { src: "", status: "error" }
    : { src: enabled ? url : "", status: "ready" },
}));
const { CreationHistoryTab } = await import("../../app/routes/resreview/components/CreationHistoryTab");
const { CreationHistoryCard } = await import("../../app/routes/resreview/components/CreationHistoryCard");

function renderHistory(withCatalog: boolean) {
  const client = new QueryClient();
  const preview = {
    entry: { id: "pending", paid_type: "free" },
    manifest: { item: { author: [
      { name: "owner", bindABAccount: true },
      { name: "guest", bindABAccount: true },
    ] } },
  } as PrResourcePreview;
  client.setQueryData([...authorQueryKey, true, ["owner"]], {
    owner: {
      state: "found",
      user: {
        vip: "CreatorPro",
        resources: [
          { id: "old", name: "已发布作品", restype: "watchface", downloads: 42 },
          { id: "other", name: "仅在个人主页可见", icon: "https://example.org/icon.png", downloads: 3 },
        ],
      },
    },
  });
  if (withCatalog) {
    client.setQueryData([...authorQueryKey, "history", "owner", ["old", "other"], true], [
      { id: "old", paid_type: "paid", repo_owner: "owner", repo_name: "demo", repo_commit_hash: "abc1234", cover: "media/my cover.png" },
    ]);
  }
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <CreationHistoryTab
        resources={[preview, preview]}
        loadingDetail
        astroboxToken="reviewer"
        githubToken="reader"
      />
    </QueryClientProvider>,
  );
  client.clear();
  return html;
}

test("免费投稿的 Creator Pro 作者在目录返回前即可查看历史，每位归属作者只展示一次", () => {
  const html = renderHistory(false);
  expect(html.match(/<li /g)).toHaveLength(2);
  expect(html).toContain(">已发布作品<");
  expect(html).toContain("下载量 42");
  expect(html.match(/>审核历史<\/button>/g)).toHaveLength(2);
  expect(html).not.toMatch(/<button[^>]*disabled[^>]*>审核历史/);
  expect(html).not.toContain("pending");
  expect(html).not.toContain("guest");
});

test("使用发布版本的封面和付费标记，缺行的作品回退到图标且不误判为免费", () => {
  const html = renderHistory(true);
  expect(html).toContain('src="https://raw.githubusercontent.com/owner/demo/abc1234/media/my%20cover.png"');
  expect(html).toContain("表盘");
  expect(html).toContain("放大卡片");
  expect(html).not.toContain("预览大图");
  expect(html).toContain('src="https://example.org/icon.png"');
  expect(html).toContain("付费");
  expect(html).toContain("仅在个人主页可见");
  expect(html).not.toContain("免费");
});

test("封面请求失败时使用同一发布版本的图标，非首屏卡片先保留占位", () => {
  const resource = { id: "old", name: "示例", restype: "quick_app", icon: "", downloads: 7 };
  const entry = {
    ...resource, repo_owner: "owner", repo_name: "demo", repo_commit_hash: "abc1234",
    cover: "media/missing.png", icon: "media/icon.png", tags: "", device_vendors: "",
    devices: "", paid_type: "free",
  };
  const card = (eager: boolean) => renderToStaticMarkup(
    <CreationHistoryCard resource={resource} entry={entry} eager={eager} loadingCatalog={false} expanded={false} onView={() => {}} />,
  );
  expect(card(true)).toContain('src="https://raw.githubusercontent.com/owner/demo/abc1234/media/icon.png"');
  expect(card(true)).toContain("免费");
  expect(card(false)).not.toContain("<img");
});
