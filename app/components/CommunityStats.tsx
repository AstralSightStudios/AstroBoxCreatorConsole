import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, Spinner, Table } from "~/components/ScaleAwareThemes";
import { sendApiRequest } from "~/api/astrobox/request";
import { useCcI18n } from "~/i18n/core";
import { useAccountState } from "~/logic/account/store";

type Metrics = {
  target: string; slot: number; day: string; surface: "featured" | "section" | "notes";
  title: string; impressions?: number; opens?: number; referrals?: number; downloads?: number; swipes?: number;
};

export default function CommunityStats() {
  const { t } = useCcI18n();
  const { astrobox } = useAccountState();
  const [expanded, setExpanded] = useState(false);
  const [page, setPage] = useState(0);
  const stats = useQuery({
    queryKey: ["community-stats", astrobox?.username, astrobox?.email],
    queryFn: () => sendApiRequest<{ items: Metrics[] }>("/feed/community-stats", "GET"),
    enabled: expanded && !!astrobox?.token,
  });
  if (!astrobox?.token) return null;
  const rows = stats.data?.items ?? [];
  const labels = { featured: t("发现顶部"), section: t("专题栏"), notes: t("社区笔记") };
  return <details className="mx-2 mt-3 min-w-0 rounded-2xl bg-gray-3 p-4" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary className="cursor-pointer font-medium">{t("社区内容曝光与转化")} · {t("近 30 天")}</summary>
    <p className="my-3 text-xs text-gray-11">{t("按 UTC 日期与展示位统计登录用户，卡片露出一半且持续 0.8 秒计一次曝光。同一用户同一内容和区域的同类行为每分钟计一次，下载指进入队列。")}</p>
    {stats.isLoading ? <Spinner /> : stats.isError ? <Button onClick={() => void stats.refetch()}>{t("重试")}</Button>
      : !rows.length ? <p>{t("暂无数据")}</p> : <div className="overflow-x-auto">
        <div className="grid gap-3 sm:hidden">
          {rows.slice(page * 20, page * 20 + 20).map(row => <section key={`${row.day}-${row.target}-${row.surface}-${row.slot}`}
            className="rounded-xl bg-white/5 p-3">
            <p className="text-xs text-white/60">{row.day} · {labels[row.surface]} #{row.slot}</p>
            <p className="my-2 break-words text-sm font-medium">{row.title || row.target}</p>
            <dl className="grid grid-cols-3 gap-2">
              {Object.entries({ "曝光": row.impressions ?? 0, "打开": row.opens ?? 0,
                "打开率": row.impressions ? `${((row.opens ?? 0) / row.impressions * 100).toFixed(1)}%` : "—",
                "滑后曝光": row.swipes ?? 0, "引流": row.referrals ?? 0, "下载": row.downloads ?? 0 }).map(([key, value]) =>
                <div key={key}><dt className="text-xs text-white/60">{t(key)}</dt><dd className="tabular-nums">{value}</dd></div>)}
            </dl>
          </section>)}
        </div>
        <div className="hidden sm:block">
        <Table.Root size="1" className="min-w-[600px]">
          <Table.Header><Table.Row>
            {["日期", "内容", "区域与位置", "曝光", "滑后曝光", "打开", "打开率", "引流", "下载"].map(label =>
              <Table.ColumnHeaderCell key={label}>{t(label)}</Table.ColumnHeaderCell>)}
          </Table.Row></Table.Header>
          <Table.Body>{rows.slice(page * 20, page * 20 + 20).map(row =>
            <Table.Row key={`${row.day}-${row.target}-${row.surface}-${row.slot}`}>
              <Table.Cell>{row.day}</Table.Cell>
              <Table.Cell><div className="max-w-56 truncate" title={row.target}>{row.title || row.target}</div></Table.Cell>
              <Table.Cell>{labels[row.surface]} #{row.slot}</Table.Cell>
              <Table.Cell>{row.impressions ?? 0}</Table.Cell>
              <Table.Cell>{row.swipes ?? 0}</Table.Cell>
              <Table.Cell>{row.opens ?? 0}</Table.Cell>
              <Table.Cell>{row.impressions ? `${((row.opens ?? 0) / row.impressions * 100).toFixed(1)}%` : "—"}</Table.Cell>
              <Table.Cell>{row.referrals ?? 0}</Table.Cell>
              <Table.Cell>{row.downloads ?? 0}</Table.Cell>
            </Table.Row>)}</Table.Body>
        </Table.Root>
        </div>
        <div className="mt-3 flex items-center gap-3">
          <Button variant="soft" disabled={!page} onClick={() => setPage(page - 1)}>{t("上一页")}</Button>
          {page + 1}
          <Button variant="soft" disabled={(page + 1) * 20 >= rows.length} onClick={() => setPage(page + 1)}>{t("下一页")}</Button>
        </div>
      </div>}
  </details>;
}
