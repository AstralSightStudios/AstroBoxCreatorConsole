import { useCcI18n } from "~/i18n/core";
import { Tabs } from "@radix-ui/themes";
import { Cell, Pie, PieChart } from "recharts";
import AnimatedNumber from "~/components/animated-number";
import type {
    CreatorConsoleDashboardResponse,
    DashboardDistributionItem,
} from "~/api/astrobox/dashboard";

interface DownloadsDistributionCardProps {
    data?: CreatorConsoleDashboardResponse["distributions"];
    isPlus?: boolean;
    accessible?: boolean;
    loading?: boolean;
    error?: string;
}

interface NormalizedDistributionEntry extends DashboardDistributionItem {
    color: string;
}

type PieChartDatum = {
    name: string;
    value: number;
    color: string;
};

const FALLBACK_COLORS = [
    "#e5484d",
    "#4287f5",
    "#f5a742",
    "#2fbf71",
    "#7c7cff",
    "#f97316",
];

function normalizeEntries(entries?: DashboardDistributionItem[]) {
    if (!entries || entries.length === 0) {
        return [];
    }

    return entries.map((entry, index): NormalizedDistributionEntry => {
        const color = entry.color || FALLBACK_COLORS[index % FALLBACK_COLORS.length];
        return {
            ...entry,
            color,
        };
    });
}

function renderDistributionNumber(
    value: number | null | undefined,
    maximumFractionDigits: number,
) {
    if (typeof value !== "number" || Number.isNaN(value)) return "--";

    return (
        <AnimatedNumber
            value={value}
            initial
            locales="zh-CN"
            format={{
                useGrouping: false,
                maximumFractionDigits,
            }}
            className="font-mono-sarasa"
        />
    );
}

export default function DownloadsDistributionCard({
    data,
    isPlus,
    accessible,
    loading,
    error,
}: DownloadsDistributionCardProps) {
  const { t } = useCcI18n();
    const plusLocked = Boolean(isPlus && accessible !== true);
    const resourceEntries = normalizeEntries(data?.resources);
    const deviceEntries = normalizeEntries(data?.devices);

    const renderDistributionContent = (entries: NormalizedDistributionEntry[]) => {
        if (loading) {
            return <p className="py-6 text-size-medium text-white/60">{t("加载中...")}</p>;
        }

        if (plusLocked) {
            return (
                <p className="py-6 text-size-medium text-white/45">
                    {t("该数据为 Plus 会员专享。")}</p>
            );
        }

        if (error) {
            return (
                <p className="py-6 text-size-medium text-white/45">
                    {t("下载分布数据暂不可用。")}</p>
            );
        }

        if (entries.length === 0) {
            return (
                <p className="py-6 text-size-medium text-white/45">{t("暂无下载分布数据。")}</p>
            );
        }

        const pieData: PieChartDatum[] = entries.map(({ name, downloads, color }) => ({
            name,
            value: downloads,
            color,
        }));

        return (
            <>
                <PieChart width={150} height={150}>
                    <Pie
                        data={pieData}
                        animationDuration={200}
                        innerRadius={35}
                        stroke="none"
                        dataKey="value"
                        nameKey="name"
                    >
                        {pieData.map(({ color, name }, index) => (
                            <Cell
                                key={`${name}-${index}`}
                                fill={color}
                                style={{ outline: "none" }}
                            />
                        ))}
                    </Pie>
                </PieChart>
                <div className="flex flex-col w-full gap-2">
                    {entries.map(({ id, name, color, percentage, downloads }) => (
                        <div
                            key={id || name}
                            className="flex w-full flex-wrap items-center gap-x-2 gap-y-1"
                        >
                            <div className="flex min-w-0 basis-full items-center gap-2 md:flex-1 md:basis-auto">
                                <div
                                    className="w-2 h-2 rounded-full"
                                    style={{ backgroundColor: color }}
                                />
                                <p className="min-w-0 break-words font-[450] text-size-medium">
                                    {name}
                                </p>
                            </div>
                            <div className="ml-4 flex shrink-0 items-center gap-4 opacity-75 md:ml-auto">
                                <p className="whitespace-nowrap font-[450] text-size-medium">
                                    {t("占比")}{renderDistributionNumber(percentage, 1)}%
                                </p>
                                <p className="whitespace-nowrap font-[450] text-size-medium">
                                    {t("下载")}{renderDistributionNumber(downloads, 0)}{t("次")}</p>
                            </div>
                        </div>
                    ))}
                </div>
            </>
        );
    };

    return (
        <div className="py-1.5 w-full lg:flex-1 flex">
            <div
                //@ts-ignore
                style={{ cornerShape: "superellipse(1.75)" }}
                className="pb-4 px-3.5 bg-nav-item rounded-2xl corner-rounded w-full h-full flex flex-col"
            >
                <Tabs.Root
                    className="dashboard-tabs w-full h-full"
                    defaultValue="resdown"
                >
                    <Tabs.List className="dashboard-tabs-list">
                        <Tabs.Trigger value="resdown">{t("资源下载量")}</Tabs.Trigger>
                        <Tabs.Trigger value="devicedown">
                            {t("设备下载量")}</Tabs.Trigger>
                    </Tabs.List>
                    <Tabs.Content
                        value="resdown"
                        className="flex flex-col items-center w-full"
                    >
                        {renderDistributionContent(resourceEntries)}
                    </Tabs.Content>
                    <Tabs.Content
                        value="devicedown"
                        className="flex flex-col items-center w-full"
                    >
                        {renderDistributionContent(deviceEntries)}
                    </Tabs.Content>
                </Tabs.Root>
            </div>
        </div>
    );
}
