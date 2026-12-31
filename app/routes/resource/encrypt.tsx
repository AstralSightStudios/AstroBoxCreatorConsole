import { FingerprintSimpleIcon } from "@phosphor-icons/react";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { getAstroboxServerUrl, subscribeAstroboxServerUrl } from "~/config/abserver";
import { getProtectedUploadCapabilities } from "~/logic/publish/protected-upload";
import { Link, useSearchParams } from "react-router";
import { Button, Tabs } from "~/components/ScaleAwareThemes";
import PageHeader from "~/components/page-header";
import Page from "~/layout/page";
import { hasCreatorPlusOrAbove } from "~/logic/account/permissions";
import { useDisplayAccount } from "~/logic/account/store";
import {
  availableEncryptTabs,
  resolveEncryptTab,
  type EncryptTab,
} from "~/logic/encrypt-tabs";
import { AfdianAutoReissueCard } from "./encrypt/afdian-auto-reissue-card";
import { AfdianReissueManager } from "./encrypt/afdian-reissue-manager";
import { CdkManager } from "./encrypt/cdk-manager";
import { EncryptedFilesCard } from "./encrypt/encrypted-files";
import { EntitlementManager } from "./encrypt/entitlement-manager";
import { ExternalAuthorizationManager } from "./encrypt/external-authorization-manager";
import { PartnerDecryptManager } from "./encrypt/partner-decrypt-manager";
import { PlatformSettingsCard } from "./encrypt/platform-settings";
import { DodoSettingsCard } from "./encrypt/dodo-settings-card";
import { InternationalContactReminder } from "~/components/resource/InternationalContactReminder";
import { useCcI18n } from "~/i18n/core";

const TAB_TRIGGER_CLASS =
  "px-4! py-2! text-sm! whitespace-nowrap text-white/55! data-[state=active]:text-white! data-[state=active]:border-b-2! data-[state=active]:border-white! rounded-none! before:content-none! transition!";

export default function ResourceEncrypt() {
  const { t } = useCcI18n();
  const displayAccount = useDisplayAccount();
  const isVip = hasCreatorPlusOrAbove(displayAccount.plan);
  const [params, setParams] = useSearchParams();
  // 补单使用开发者 API 凭据，无需爱发电网页登录会话。嵌入版保留同样的会员校验。
  const server = useSyncExternalStore(subscribeAstroboxServerUrl, getAstroboxServerUrl);
  const protection = useQuery({
    queryKey: ["protected-upload", server],
    queryFn: getProtectedUploadCapabilities,
    enabled: isVip,
    staleTime: 60_000,
    retry: false,
  });
  const tabs = availableEncryptTabs(isVip);
  const tab = resolveEncryptTab(params.get("tab"), isVip);

  // 分页签只在首次打开时才挂载（避免一进页面就并发拉取所有管理卡片的数据），
  // 挂载后保持存活、只隐藏：爱发电凭据、已拉取的订单、选中的资源切换页签不会丢。
  const [visited, setVisited] = useState<ReadonlySet<EncryptTab>>(
    () => new Set([tab]),
  );
  useEffect(() => {
    setVisited((previous) =>
      previous.has(tab) ? previous : new Set(previous).add(tab),
    );
  }, [tab]);

  const setTab = (next: string) => {
    const nextParams = new URLSearchParams(params);
    nextParams.set("tab", next);
    setParams(nextParams, { replace: true });
  };

  const panels: Record<EncryptTab, () => ReactNode> = {
    platform: () => (
      <>
        <PlatformSettingsCard isVip={isVip} />
        <DodoSettingsCard isVip={isVip} />
      </>
    ),
    files: () => <EncryptedFilesCard isVip={isVip} />,
    cdk: () => <CdkManager />,
    buyers: () => <EntitlementManager />,
    reissue: () => (
      <>
        <AfdianAutoReissueCard />
        <AfdianReissueManager />
      </>
    ),
    external: () => <ExternalAuthorizationManager />,
    partner: () => <PartnerDecryptManager />,
  };

  return (
    <Page>
      <div className="mx-auto max-w-6xl px-2 w-full pt-1.5 pb-6 flex flex-col gap-4">
        <div className="px-3 py-3.5">
          <PageHeader
            title={t("encrypt.title")}
            description={t("encrypt.description")}
            icon={<FingerprintSimpleIcon size={25} className="text-purple-300" />}
          />
        </div>

        {isVip && (
          <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white/5 p-4">
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold">{t("资源加密 V2")}</h2>
              <p className="mt-1 text-xs text-white/65">
                {t("快应用与表盘可在上传新包时选择 V2，需支持该资源的 AstroBox 2.3 或更高版本。已有购买权益继续有效。")}
              </p>
              {protection.data?.quickApp && !protection.data.watchface && (
                <p className="mt-1 text-xs text-amber-300" role="status">{t("当前仅开放快应用 V2 发布。")}</p>
              )}
              {!protection.isPending && !protection.data?.quickApp && (
                <p className="mt-1 text-xs text-amber-300" role="status">
                  {protection.isError
                    ? t("暂时无法确认 V2 发布状态，上传前会重试。")
                    : t("当前节点尚未开放 V2 发布。可以先编辑草稿，V1 发布不受影响。")}
                </p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="soft" size="2">
                <Link to="/manage?encryption=v2">{t("迁移已有资源")}</Link>
              </Button>
              <Button asChild size="2">
                <Link to="/new-resource" state={{ preferV2: true }}>{t("新建 V2 资源")}</Link>
              </Button>
            </div>
          </section>
        )}

        <InternationalContactReminder />

        <Tabs.Root value={tab} onValueChange={setTab}>
          <Tabs.List className="flex gap-0 overflow-x-auto border-b border-white/10 [scrollbar-width:none]">
            {tabs.map((item) => (
              <Tabs.Trigger key={item.key} value={item.key} className={TAB_TRIGGER_CLASS}>
                {t(`encrypt.tab.${item.key}`) || item.label}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
        </Tabs.Root>

        {tabs.map((item) => {
          if (item.key !== tab && !visited.has(item.key)) return null;
          return (
            <div
              key={item.key}
              role="tabpanel"
              hidden={item.key !== tab}
              className={item.key === tab ? "flex flex-col gap-4" : "hidden"}
            >
              {panels[item.key]()}
            </div>
          );
        })}
      </div>
    </Page>
  );
}
