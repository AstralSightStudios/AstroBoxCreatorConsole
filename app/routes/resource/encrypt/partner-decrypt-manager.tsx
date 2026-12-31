import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ArrowClockwiseIcon,
  MagnifyingGlassIcon,
  ProhibitIcon,
  ShieldCheckIcon,
  ShieldWarningIcon,
} from "@phosphor-icons/react";
import {
  Badge,
  Button,
  Callout,
  Spinner,
  Switch,
  TextField,
} from "~/components/ScaleAwareThemes";
import { useCcI18n } from "~/i18n/core";
import {
  PartnerDecryptApi,
  type AuthorResourcePartnerPolicyItem,
  type AuthorResourcePartnerState,
} from "~/api/astrobox/partner-decrypt";
import {
  loadOwnedCatalogResourcesForCurrentUser,
  type ResourceCatalogContext,
} from "~/logic/publish/resources";
import { ResourceIcon } from "~/routes/manage-resources/components/ResourceVisuals";
import { indexItemIconUrl } from "~/logic/catalog/index-v2";
import { SectionCard } from "~/routes/resource/publish/components/shared";

function getErrorMessage(error: unknown): string {
  const anyErr = error as any;
  const data = anyErr?.response?.data;
  if (data) {
    if (typeof data === "string") return data;
    if (typeof data.message === "string") return data.message;
    if (typeof data.error === "string") return data.error;
  }
  return error instanceof Error ? error.message : String(error);
}

function StatusBadge({ state }: { state: AuthorResourcePartnerState }) {
  const { t } = useCcI18n();
  if (state.platformBlocked) {
    return (
      <Badge color="red" variant="soft">
        {t("平台已限制")}
      </Badge>
    );
  }
  if (!state.partnerEnabled) {
    return (
      <Badge color="gray" variant="soft">
        {t("通道已停用")}
      </Badge>
    );
  }
  if (!state.effectiveAllowed) {
    return (
      <Badge color="amber" variant="soft">
        {t("已禁止")}
      </Badge>
    );
  }
  return (
    <Badge color="green" variant="soft">
      {t("允许解密")}
    </Badge>
  );
}

export function PartnerDecryptManager() {
  const { t } = useCcI18n();
  const queryClient = useQueryClient();
  const [keyword, setKeyword] = useState("");
  const [mutatingKey, setMutatingKey] = useState<string | null>(null);

  const ownedQuery = useQuery({
    queryKey: ["ownedCatalogResources"],
    queryFn: loadOwnedCatalogResourcesForCurrentUser,
  });

  const ownedResources = ownedQuery.data ?? [];
  const resourceIds = useMemo(
    () => ownedResources.map((r) => r.entry.id),
    [ownedResources],
  );

  const policiesQuery = useQuery({
    queryKey: ["authorPartnerDecryptPolicies", resourceIds],
    queryFn: () => PartnerDecryptApi.author.listPolicies(resourceIds),
    enabled: !ownedQuery.isLoading,
  });

  const policyMap = useMemo(() => {
    const map = new Map<string, AuthorResourcePartnerPolicyItem>();
    for (const item of policiesQuery.data?.items ?? []) {
      map.set(item.resourceId, item);
    }
    return map;
  }, [policiesQuery.data]);

  const partners = policiesQuery.data?.partners ?? [];

  const filteredResources = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    if (!q) return ownedResources;
    return ownedResources.filter(
      (item) =>
        item.entry.name.toLowerCase().includes(q) ||
        item.entry.id.toLowerCase().includes(q),
    );
  }, [ownedResources, keyword]);

  const upsertMutation = useMutation({
    mutationFn: (vars: {
      resourceId: string;
      partnerId: string;
      blocked: boolean;
      reason?: string;
    }) => PartnerDecryptApi.author.upsertPolicy(vars),
    onMutate: (vars) => {
      setMutatingKey(`${vars.resourceId}::${vars.partnerId}`);
    },
    onSuccess: (_data, vars) => {
      toast.success(
        vars.blocked
          ? t("已禁止该第三方工具解密此资源")
          : t("已恢复允许该第三方工具解密此资源"),
      );
      void queryClient.invalidateQueries({
        queryKey: ["authorPartnerDecryptPolicies"],
      });
    },
    onError: (err) => {
      toast.error(`${t("保存失败")}：${getErrorMessage(err)}`);
    },
    onSettled: () => {
      setMutatingKey(null);
    },
  });

  const handleToggle = (
    resourceId: string,
    partnerId: string,
    nextBlocked: boolean,
  ) => {
    upsertMutation.mutate({
      resourceId,
      partnerId,
      blocked: nextBlocked,
    });
  };

  const isLoading = ownedQuery.isLoading || policiesQuery.isLoading;

  return (
    <SectionCard
      title={t("第三方解密权限")}
      description={t(
        "控制经过 AstroBox OAuth 授权的第三方工具（如 OronBox）是否可以解密你的加密资源。平台级限制优先级高于作者设置，无法在此覆盖。",
      )}
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-[220px] flex-1">
            <TextField.Root
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder={t("按资源名称或 ID 搜索...")}
            >
              <TextField.Slot>
                <MagnifyingGlassIcon size={15} />
              </TextField.Slot>
            </TextField.Root>
          </div>
          <Button
            size="2"
            variant="soft"
            color="gray"
            disabled={policiesQuery.isFetching}
            onClick={() => void policiesQuery.refetch()}
          >
            <ArrowClockwiseIcon size={15} />
            {t("刷新")}
          </Button>
        </div>

        {policiesQuery.isError && (
          <Callout.Root color="red" variant="soft">
            <Callout.Icon>
              <ShieldWarningIcon size={16} />
            </Callout.Icon>
            <Callout.Text>
              {t("加载第三方解密策略失败：")}
              {getErrorMessage(policiesQuery.error)}
            </Callout.Text>
          </Callout.Root>
        )}

        {isLoading && (
          <div className="flex items-center gap-2 px-1 py-6 text-white/60">
            <Spinner size="2" />
            <span className="text-sm">{t("正在加载资源与第三方解密策略...")}</span>
          </div>
        )}

        {!isLoading && ownedResources.length === 0 && (
          <div className="rounded-lg border border-dashed border-white/10 bg-black/20 px-4 py-8 text-center text-sm text-white/60">
            {t("当前账号下暂无已上架的可管理资源。")}
          </div>
        )}

        {!isLoading && ownedResources.length > 0 && partners.length === 0 && (
          <div className="rounded-lg border border-dashed border-white/10 bg-black/20 px-4 py-8 text-center text-sm text-white/60">
            {t("当前暂未登记任何第三方解密合作方。")}
          </div>
        )}

        {!isLoading && filteredResources.length > 0 && partners.length > 0 && (
          <div className="flex flex-col gap-3">
            {filteredResources.map((item: ResourceCatalogContext) => {
              const policy = policyMap.get(item.entry.id);
              const blockAll = Boolean(policy?.blockAllPartners);
              const platformBlockAll = Boolean(policy?.platformBlockAll);
              const allBusy = mutatingKey === `${item.entry.id}::*`;

              return (
                <div
                  key={item.entry.id}
                  className="rounded-xl border border-white/10 bg-black/20 p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <ResourceIcon
                        rawUrl={indexItemIconUrl(item.entry)}
                        className="h-9 w-9 shrink-0 rounded-lg"
                      />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-white">
                          {item.entry.name || item.entry.id}
                        </div>
                        <div className="truncate font-mono text-xs text-white/45">
                          {item.entry.id}
                        </div>
                      </div>
                    </div>

                    <label className="flex items-center gap-2 text-xs text-white/80">
                      <Switch
                        checked={!blockAll && !platformBlockAll}
                        disabled={allBusy || platformBlockAll}
                        onCheckedChange={(checked) =>
                          handleToggle(item.entry.id, "*", !checked)
                        }
                      />
                      <span>
                        {platformBlockAll
                          ? t("平台已全局限制外部解密")
                          : blockAll
                            ? t("已禁止全部外部工具解密")
                            : t("允许外部工具解密")}
                      </span>
                    </label>
                  </div>

                  {platformBlockAll && (
                    <div className="mt-3 flex items-center gap-2 rounded-lg border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                      <ProhibitIcon size={15} className="shrink-0" />
                      <span>
                        {t("AstroBox 平台已限制该资源通过所有第三方工具解密")}
                        {policy?.platformBlockAllReason
                          ? `：${policy.platformBlockAllReason}`
                          : ""}
                      </span>
                    </div>
                  )}

                  <div className="mt-3 flex flex-col gap-2">
                    {(policy?.partners ??
                      partners.map((p) => ({
                        partnerId: p.partnerId,
                        displayName: p.displayName,
                        partnerEnabled: p.enabled,
                        effectiveAllowed: p.enabled && !blockAll && !platformBlockAll,
                        deniedBy: null,
                        deniedReason: "",
                        authorBlocked: false,
                        authorReason: "",
                        platformBlocked: platformBlockAll,
                        platformReason: policy?.platformBlockAllReason ?? "",
                        granted30d: 0,
                        denied30d: 0,
                      }))).map((state) => {
                      const busy =
                        mutatingKey === `${item.entry.id}::${state.partnerId}`;
                      const checked =
                        !state.authorBlocked && !blockAll && !state.platformBlocked;
                      const disabled =
                        busy || state.platformBlocked || blockAll;

                      return (
                        <div
                          key={state.partnerId}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/5 bg-white/[0.03] px-3 py-2.5"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <ShieldCheckIcon
                                size={15}
                                className={
                                  state.effectiveAllowed
                                    ? "text-emerald-400"
                                    : "text-white/40"
                                }
                              />
                              <span className="text-sm font-medium text-white">
                                {state.displayName}
                              </span>
                              <span className="font-mono text-xs text-white/45">
                                ({state.partnerId})
                              </span>
                              <StatusBadge state={state} />
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-white/50">
                              <span>
                                {t("近 30 天解密：")}
                                {state.granted30d}
                              </span>
                              {state.denied30d > 0 && (
                                <span>
                                  {t("拦截：")}
                                  {state.denied30d}
                                </span>
                              )}
                              {state.platformBlocked && state.platformReason && (
                                <span className="text-red-300">
                                  {t("平台原因：")}
                                  {state.platformReason}
                                </span>
                              )}
                              {!state.platformBlocked &&
                                blockAll && (
                                  <span className="text-amber-300">
                                    {t("已被上方「禁止全部外部工具」开关拦截")}
                                  </span>
                                )}
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <Switch
                              checked={checked}
                              disabled={disabled}
                              onCheckedChange={(allow) =>
                                handleToggle(
                                  item.entry.id,
                                  state.partnerId,
                                  !allow,
                                )
                              }
                            />
                            <span className="w-16 text-right text-xs text-white/65">
                              {state.platformBlocked
                                ? t("平台锁定")
                                : checked
                                  ? t("已允许")
                                  : t("已禁止")}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </SectionCard>
  );
}
