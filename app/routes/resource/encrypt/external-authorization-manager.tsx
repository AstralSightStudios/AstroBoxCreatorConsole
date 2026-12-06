import { useCcI18n } from "~/i18n/core";
import { Select, Spinner } from "~/components/ScaleAwareThemes";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalAuthorizationPanel } from "~/components/resource/ExternalAuthorizationPanel";
import { loadOwnedCatalogResourcesForCurrentUser } from "~/logic/publish/resources";
import { SectionCard } from "~/routes/resource/publish/components/shared";

export function ExternalAuthorizationManager() {
  const { t } = useCcI18n();
  const [resourceId, setResourceId] = useState("");
  const [deviceId, setDeviceId] = useState("");

  const {
    data: ownedResources = [],
    isLoading: resourcesLoading,
  } = useQuery({
    queryKey: ["ownedCatalogResources"],
    queryFn: loadOwnedCatalogResourcesForCurrentUser,
  });

  const selectedResource = useMemo(
    () => ownedResources.find((item) => item.entry.id === resourceId),
    [ownedResources, resourceId],
  );

  const deviceOptions = useMemo(() => {
    if (!selectedResource) return [] as string[];
    return selectedResource.entry.devices
      .split(";")
      .map((item) => item.trim())
      .filter(Boolean);
  }, [selectedResource]);

  const repoProof = useMemo(() => {
    const entry = selectedResource?.entry;
    if (
      !entry?.repo_owner?.trim() ||
      !entry?.repo_name?.trim() ||
      !entry?.repo_commit_hash?.trim()
    ) {
      return undefined;
    }
    return {
      repoOwner: entry.repo_owner.trim(),
      repoName: entry.repo_name.trim(),
      commitSha: entry.repo_commit_hash.trim(),
    };
  }, [selectedResource]);

  useEffect(() => {
    setDeviceId((prev) =>
      deviceOptions.includes(prev) ? prev : deviceOptions[0] ?? "",
    );
  }, [deviceOptions]);

  return (
    <SectionCard
      title={t("自有网站授权")}
      description={t("在你自己的网站售卖并核单，由你的服务器签名授权后才允许用户解密安装")}
    >
      <div className="flex flex-col gap-4">
        {resourcesLoading && (
          <div className="flex items-center gap-2 px-1 py-4 text-white/60">
            <Spinner size="2" />
            <span className="text-sm">{t("正在加载资源列表...")}</span>
          </div>
        )}

        {!resourcesLoading && ownedResources.length === 0 && (
          <div className="rounded-lg border border-dashed border-white/10 bg-black/20 px-4 py-6 text-center text-sm text-white/60">
            {t("没有可管理的已发布资源。未上架的资源可在发布页的加密配置中设置。")}</div>
        )}

        {!resourcesLoading && ownedResources.length > 0 && (
          <div className="grid gap-3 rounded-xl border border-white/10 bg-black/20 p-3.5 md:grid-cols-2">
            <label className="flex flex-col gap-1.5">
              <span className="text-xs text-white/55">{t("资源")}</span>
              <Select.Root value={resourceId} onValueChange={setResourceId}>
                <Select.Trigger placeholder={t("选择资源")} className="w-full" />
                <Select.Content position="popper">
                  {ownedResources.map((item) => (
                    <Select.Item key={item.entry.id} value={item.entry.id}>
                      {item.entry.name || item.entry.id}
                    </Select.Item>
                  ))}
                </Select.Content>
              </Select.Root>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-xs text-white/55">{t("设备")}</span>
              <Select.Root
                value={deviceId}
                onValueChange={setDeviceId}
                disabled={deviceOptions.length === 0}
              >
                <Select.Trigger placeholder={t("选择设备")} className="w-full" />
                <Select.Content position="popper">
                  {deviceOptions.map((device) => (
                    <Select.Item key={device} value={device}>
                      {device}
                    </Select.Item>
                  ))}
                </Select.Content>
              </Select.Root>
            </label>
          </div>
        )}

        {resourceId && deviceId && (
          <ExternalAuthorizationPanel
            resourceId={resourceId}
            deviceId={deviceId}
            repoProof={repoProof}
          />
        )}
      </div>
    </SectionCard>
  );
}
