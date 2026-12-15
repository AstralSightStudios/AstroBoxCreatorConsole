import { useCcI18n, ccT } from "~/i18n/core";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { DecryptLimitFields } from "./DecryptLimitFields";
import { decryptLimitInputs, parseDecryptLimits, type DecryptLimitInputs } from "~/logic/publish/decrypt-limits";
import {
  CheckCircleIcon,
  CopyIcon,
  GlobeHemisphereEastIcon,
  WarningOctagonIcon,
} from "@phosphor-icons/react";
import {
  AlertDialog,
  Badge,
  Button,
  Callout,
  Checkbox,
  Spinner,
  Switch,
  TextArea,
  TextField,
} from "~/components/ScaleAwareThemes";
import {
  EXTERNAL_AUTHORIZATION_DEVICE_NOT_DECLARED,
  EXTERNAL_AUTHORIZATION_PROOF_REQUIRED,
  disableExternalAuthorization,
  listExternalAuthorizations,
  upsertExternalAuthorization,
  type ExternalAuthorizationConfig,
  type ExternalAuthorizationRepoProof,
  type ExternalBuyUrlParam,
  type ExternalBuyUrlParamSource,
} from "~/api/astrobox/order";
import {
  clearExternalAuthorizationDraft,
  getExternalAuthorizationDraft,
  setExternalAuthorizationDraft,
  subscribeExternalAuthorizationDrafts,
  type ExternalAuthorizationDraft,
} from "~/logic/publish/external-authorization-drafts";

interface ExternalAuthorizationPanelProps {
  resourceId: string;
  deviceId: string;
  /** 编辑待审核 PR 或已有远端提交时透传，用于向服务端证明未合入/已下架资源的仓库所有权。 */
  repoProof?: ExternalAuthorizationRepoProof;
  /** 发布/更新流程中为 true：若设备尚未合入目录，自动暂存草稿待发布推送新 commit 后自动登记。 */
  allowDraftFallback?: boolean;
}

interface BuyUrlParamOptionMeta {
  source: ExternalBuyUrlParamSource;
  label: string;
  description: string;
  defaultParamName: string;
}

const BUY_URL_PARAM_OPTIONS: BuyUrlParamOptionMeta[] = [
  {
    source: "astroboxUserId",
    label: "AstroBox 账号 ID",
    description: "当前登录用户的 AstroBox 用户 ID（与挑战中的 sub 一致）",
    defaultParamName: "astrobox_user_id",
  },
  {
    source: "deviceSerial",
    label: "当前目标设备序列号",
    description: "已连接目标设备的硬件序列号（未连接或无法读取时跳过）",
    defaultParamName: "device_serial",
  },
  {
    source: "deviceModel",
    label: "当前目标设备型号",
    description: "当前要购买/安装的目标设备型号标识",
    defaultParamName: "device_model",
  },
  {
    source: "resourceId",
    label: "当前资源 ID",
    description: "当前资源的 AstroBox 资源 ID",
    defaultParamName: "resource_id",
  },
];

const BUY_URL_PARAM_NAME_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/;

type BuyUrlParamDraftMap = Record<
  ExternalBuyUrlParamSource,
  { enabled: boolean; paramName: string }
>;

function createEmptyBuyUrlParamMap(): BuyUrlParamDraftMap {
  return {
    astroboxUserId: { enabled: false, paramName: "astrobox_user_id" },
    deviceSerial: { enabled: false, paramName: "device_serial" },
    deviceModel: { enabled: false, paramName: "device_model" },
    resourceId: { enabled: false, paramName: "resource_id" },
  };
}

function buyUrlParamMapFromList(list?: ExternalBuyUrlParam[]): BuyUrlParamDraftMap {
  const map = createEmptyBuyUrlParamMap();
  for (const item of list ?? []) {
    if (map[item.source]) {
      map[item.source] = {
        enabled: true,
        paramName: item.paramName || map[item.source].paramName,
      };
    }
  }
  return map;
}

function buyUrlParamListFromMap(map: BuyUrlParamDraftMap): ExternalBuyUrlParam[] {
  const result: ExternalBuyUrlParam[] = [];
  for (const option of BUY_URL_PARAM_OPTIONS) {
    const entry = map[option.source];
    if (!entry?.enabled) continue;
    result.push({
      source: option.source,
      paramName: entry.paramName.trim(),
    });
  }
  return result;
}

interface FormState {
  decryptLimits: DecryptLimitInputs;
  displayName: string;
  authorizationUrl: string;
  buyUrl: string;
  buyUrlParams: BuyUrlParamDraftMap;
  issuer: string;
  publicKey: string;
  enabled: boolean;
}

const EMPTY_FORM: FormState = {
  decryptLimits: decryptLimitInputs(),
  displayName: "",
  authorizationUrl: "",
  buyUrl: "",
  buyUrlParams: createEmptyBuyUrlParamMap(),
  issuer: "",
  publicKey: "",
  enabled: true,
};

function formFromConfig(config: ExternalAuthorizationConfig): FormState {
  return {
    decryptLimits: decryptLimitInputs(config.decryptLimits),
    displayName: config.displayName,
    authorizationUrl: config.authorizationUrl,
    buyUrl: config.buyUrl,
    buyUrlParams: buyUrlParamMapFromList(config.buyUrlParams),
    issuer: config.issuer,
    publicKey: config.publicKey.trim(),
    enabled: config.enabled,
  };
}

function isHttpsUrl(value: string) {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

async function copyText(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(ccT("已复制{1}", [label]));
  } catch {
    toast.error(ccT("复制失败，请手动选择复制"));
  }
}

export const externalAuthorizationQueryKey = (resourceId: string) => [
  "externalAuthorizations",
  resourceId,
];

// 创作者自有网站授权：作者在自己的网站售卖并核单，AstroBox 验证作者签名的授权凭证后才发放解密密钥。
export function ExternalAuthorizationPanel({
  resourceId,
  deviceId,
  repoProof,
  allowDraftFallback = false,
}: ExternalAuthorizationPanelProps) {
  const { t } = useCcI18n();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<FormState>(EMPTY_FORM);

  const draft = useSyncExternalStore(
    subscribeExternalAuthorizationDrafts,
    () => getExternalAuthorizationDraft(resourceId, deviceId),
  );

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: externalAuthorizationQueryKey(resourceId),
    queryFn: () => listExternalAuthorizations({ resourceId }),
    enabled: Boolean(resourceId),
  });

  const config = useMemo(
    () => data?.configs.find((item) => item.deviceId === deviceId) ?? null,
    [data, deviceId],
  );

  useEffect(() => {
    if (draft) {
      setForm({
        decryptLimits: decryptLimitInputs(draft.decryptLimits ?? config?.decryptLimits),
        displayName: draft.displayName ?? "",
        authorizationUrl: draft.authorizationUrl,
        buyUrl: draft.buyUrl ?? "",
        buyUrlParams: buyUrlParamMapFromList(draft.buyUrlParams),
        issuer: draft.issuer,
        publicKey: draft.publicKey,
        enabled: draft.enabled ?? true,
      });
      return;
    }
    setForm(config ? formFromConfig(config) : EMPTY_FORM);
    // 只在切换资源/设备或服务端配置版本变化时重置表单，后台重新拉取不覆盖正在编辑的内容
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config?.id, config?.revision, resourceId, deviceId, draft]);

  const serializedBuyUrlParams = useMemo(
    () => buyUrlParamListFromMap(form.buyUrlParams),
    [form.buyUrlParams],
  );
  const limits = parseDecryptLimits(form.decryptLimits);

  const saveMutation = useMutation({
    mutationFn: (payload: ExternalAuthorizationDraft) =>
      upsertExternalAuthorization({
        ...payload,
        ...(repoProof?.repoOwner && repoProof.repoName && repoProof.commitSha
          ? {
              repoOwner: repoProof.repoOwner,
              repoName: repoProof.repoName,
              commitSha: repoProof.commitSha,
            }
          : {}),
      }),
    onSuccess: (saved) => {
      clearExternalAuthorizationDraft(saved.resourceId, saved.deviceId);
      toast.success(t("自有网站授权已保存并生效"));
      return queryClient.invalidateQueries({
        queryKey: externalAuthorizationQueryKey(saved.resourceId),
      });
    },
    onError: (err, payload) => {
      const message = (err as Error)?.message || t("保存失败");
      const shouldStageDraft =
        message === EXTERNAL_AUTHORIZATION_PROOF_REQUIRED ||
        (allowDraftFallback && message === EXTERNAL_AUTHORIZATION_DEVICE_NOT_DECLARED);
      if (shouldStageDraft) {
        setExternalAuthorizationDraft(payload);
        toast.info(
          message === EXTERNAL_AUTHORIZATION_DEVICE_NOT_DECLARED
            ? ccT("该设备尚未合入目录，配置将在本次发布提交后自动登记")
            : ccT("资源尚未上架，配置将在发布提交加密密钥后自动登记"),
        );
        return;
      }
      toast.error(`保存失败：${message}`);
    },
  });

  const disableMutation = useMutation({
    mutationFn: () => disableExternalAuthorization({ resourceId, deviceId }),
    onSuccess: () => {
      toast.success(t("已停用自有网站授权，该设备仍保持受保护"));
      queryClient.invalidateQueries({
        queryKey: externalAuthorizationQueryKey(resourceId),
      });
    },
    onError: (err) => toast.error(`停用失败：${(err as Error)?.message || ""}`),
  });

  const validationError = (() => {
    if (!isHttpsUrl(form.authorizationUrl.trim())) return t("授权 API 必须是 HTTPS 地址");
    if (form.buyUrl.trim() && !isHttpsUrl(form.buyUrl.trim())) return t("购买页必须是 HTTPS 地址");
    if (!form.issuer.trim()) return t("请填写签发者（issuer）");
    if (/PRIVATE KEY/i.test(form.publicKey)) return t("这里只能填写公钥，切勿粘贴私钥");
    if (!/BEGIN (RSA )?PUBLIC KEY/.test(form.publicKey)) return t("请粘贴 PEM 格式的 RSA 公钥");
    const seenNames = new Set<string>();
    for (const item of serializedBuyUrlParams) {
      if (!BUY_URL_PARAM_NAME_PATTERN.test(item.paramName)) {
        return `购买页 URL 参数名「${item.paramName || t("(空)")}」仅支持字母、数字、_、-、.`;
      }
      const lower = item.paramName.toLowerCase();
      if (seenNames.has(lower)) {
        return t("购买页 URL 参数名「{1}」重复", [item.paramName]);
      }
      seenNames.add(lower);
    }
    return "";
  })();

  const update = (patch: Partial<FormState>) =>
    setForm((previous) => ({ ...previous, ...patch }));

  const updateBuyUrlParam = (
    source: ExternalBuyUrlParamSource,
    patch: Partial<{ enabled: boolean; paramName: string }>,
  ) =>
    setForm((previous) => ({
      ...previous,
      buyUrlParams: {
        ...previous.buyUrlParams,
        [source]: {
          ...previous.buyUrlParams[source],
          ...patch,
        },
      },
    }));

  if (!resourceId) {
    return (
      <div className="rounded-lg border border-dashed border-white/10 px-4 py-4 text-sm text-white/55">
        {t("请先填写资源 ID")}</div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs leading-relaxed text-white/55">
        {t("用户在你的网站购买后，AstroBox 会把一份平台签名的一次性凭证发送到你的授权 API； 你的服务器核对该 AstroBox 用户的订单后，用自己的私钥签发授权，AstroBox 验证通过才会解密安装。 私钥只保存在你的服务器上，这里只登记公钥。")}</p>

      {data?.platform && (
        <div className="rounded-xl border border-white/10 bg-black/20 p-3 text-xs text-white/60">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>
              {t("平台 issuer：")}<code className="text-white/80">{data.platform.issuer}</code>
            </span>
            <span className="break-all">
              {t("平台 kid：")}<code className="text-white/80">{data.platform.kid}</code>
            </span>
            <Button
              size="1"
              variant="ghost"
              onClick={() => copyText(data.platform.publicKey, t("平台公钥"))}
            >
              <CopyIcon size={13} />
              {t("复制平台公钥")}</Button>
          </div>
        </div>
      )}

      {isLoading && (
        <div className="flex items-center gap-2 text-white/60">
          <Spinner size="2" />
          <span className="text-sm">{t("正在加载...")}</span>
        </div>
      )}

      {error && (
        <Callout.Root color="red" variant="soft" className="bg-transparent! p-3!">
          <Callout.Icon>
            <WarningOctagonIcon size={16} weight="fill" />
          </Callout.Icon>
          <Callout.Text>
            {t("加载失败：")}{(error as Error).message}
            <Button type="button" size="1" variant="soft" className="ml-2" onClick={() => void refetch()}>
              {t("重试")}
            </Button>
          </Callout.Text>
        </Callout.Root>
      )}

      {config && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-white/60">
          <Badge color={config.enabled ? "green" : "gray"} variant="soft">
            {config.enabled ? t("已启用") : t("已停用")}
          </Badge>
          <span>{t("版本")} {config.revision}</span>
          <span className="break-all">
            {t("公钥 kid：")}<code className="text-white/80">{config.kid}</code>
          </span>
          <Button size="1" variant="ghost" onClick={() => copyText(config.kid, "kid")}>
            <CopyIcon size={13} />
          </Button>
        </div>
      )}

      {draft && (
        <Callout.Root color="amber" variant="soft" className="bg-transparent! p-3!">
          <Callout.Icon>
            <GlobeHemisphereEastIcon size={16} />
          </Callout.Icon>
          <Callout.Text>
            {t("资源尚未上架：该配置尚未生效，将在本次发布提交加密密钥后自动登记。发布结果会提示登记成功或失败。")}</Callout.Text>
        </Callout.Root>
      )}

      {!isLoading && (
        <div className="grid gap-2 sm:grid-cols-2">
          <TextField.Root
            size="2"
            placeholder={t("网站名称（显示给用户，可选）")}
            value={form.displayName}
            onChange={(event) => update({ displayName: event.target.value })}
            radius="large"
          />
          <TextField.Root
            size="2"
            placeholder={t("签发者 issuer，例如 https://shop.example.com")}
            value={form.issuer}
            onChange={(event) => update({ issuer: event.target.value })}
            radius="large"
          />
          <TextField.Root
            size="2"
            placeholder={t("授权 API（HTTPS，不带查询参数）")}
            value={form.authorizationUrl}
            onChange={(event) => update({ authorizationUrl: event.target.value })}
            radius="large"
          />
          <TextField.Root
            size="2"
            placeholder={t("购买页链接（HTTPS，可选）")}
            value={form.buyUrl}
            onChange={(event) => update({ buyUrl: event.target.value })}
            radius="large"
          />
          <div className="sm:col-span-2 rounded-xl border border-white/10 bg-black/20 p-3 flex flex-col gap-2.5">
            <div className="flex flex-col gap-0.5">
              <span className="text-xs font-medium text-white/85">
                {t("购买链接 URL 参数声明（可选）")}</span>
              <span className="text-xs leading-relaxed text-white/50">
                {t("勾选需要传给购买页的参数并设置 URL 参数名。客户端跳转前会弹窗告知用户将被传递的数据项，经用户确认后附带到链接中（核单签发授权时仍以平台签名挑战里的")}{" "}
                <code className="text-white/70">sub</code> {t("为准）。")}</span>
            </div>
            <div className="flex flex-col gap-2">
              {BUY_URL_PARAM_OPTIONS.map((option) => {
                const entry = form.buyUrlParams[option.source];
                return (
                  <div
                    key={option.source}
                    className="flex flex-col gap-1.5 rounded-lg border border-white/8 bg-white/[0.02] px-2.5 py-2 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <label className="flex items-start gap-2 cursor-pointer min-w-0">
                      <Checkbox
                        className="mt-0.5"
                        checked={entry.enabled}
                        onCheckedChange={(checked) =>
                          updateBuyUrlParam(option.source, {
                            enabled: checked === true,
                            paramName: entry.paramName || option.defaultParamName,
                          })
                        }
                      />
                      <span className="flex flex-col min-w-0">
                        <span className="text-xs font-medium text-white/85">
                          {t(option.label)}
                        </span>
                        <span className="text-[11px] text-white/45">
                          {t(option.description)}
                        </span>
                      </span>
                    </label>
                    <div className="sm:w-48 shrink-0">
                      <TextField.Root
                        size="1"
                        radius="large"
                        disabled={!entry.enabled}
                        placeholder={option.defaultParamName}
                        value={entry.paramName}
                        onChange={(event) =>
                          updateBuyUrlParam(option.source, {
                            paramName: event.target.value,
                          })
                        }
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          <TextArea
            className="sm:col-span-2 font-mono"
            rows={6}
            placeholder={t("-----BEGIN PUBLIC KEY-----\n（RSA 2048–4096 位公钥）\n-----END PUBLIC KEY-----")}
            value={form.publicKey}
            onChange={(event) => update({ publicKey: event.target.value })}
          />
          <div className="min-w-0 sm:col-span-2">
            <DecryptLimitFields
              scope="external"
              value={form.decryptLimits}
              onChange={decryptLimits => update({ decryptLimits })}
              disabled={saveMutation.isPending || disableMutation.isPending}
            />
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-sm text-white/80">
          <Switch
            checked={form.enabled}
            onCheckedChange={(checked) => update({ enabled: checked })}
          />
          {t("启用")}</label>
        <div className="flex items-center gap-2">
          {config?.enabled && (
            <AlertDialog.Root>
              <AlertDialog.Trigger>
                <Button size="2" variant="soft" color="red" disabled={disableMutation.isPending || saveMutation.isPending}>
                  {t("停用")}</Button>
              </AlertDialog.Trigger>
              <AlertDialog.Content maxWidth="440px">
                <AlertDialog.Title>{t("停用自有网站授权？")}</AlertDialog.Title>
                <AlertDialog.Description size="2">
                  {t("停用后该设备的加密资源仍然受保护，不会变成免费；没有其他购买渠道权益的用户将暂时无法解密。")}</AlertDialog.Description>
                <div className="mt-4 flex justify-end gap-2">
                  <AlertDialog.Cancel>
                    <Button variant="soft" color="gray">{t("取消")}</Button>
                  </AlertDialog.Cancel>
                  <AlertDialog.Action>
                    <Button color="red" onClick={() => disableMutation.mutate()}>
                      {t("停用")}</Button>
                  </AlertDialog.Action>
                </div>
              </AlertDialog.Content>
            </AlertDialog.Root>
          )}
          <Button
            size="2"
            variant="soft"
            color="green"
            disabled={isLoading || !!error || !limits || disableMutation.isPending || saveMutation.isPending || Boolean(validationError)}
            title={validationError || undefined}
            onClick={() => {
              if (!limits) return;
              saveMutation.mutate({
                resourceId,
                deviceId,
                enabled: form.enabled,
                displayName: form.displayName.trim(),
                authorizationUrl: form.authorizationUrl.trim(),
                buyUrl: form.buyUrl.trim(),
                buyUrlParams: serializedBuyUrlParams,
                issuer: form.issuer.trim(),
                publicKey: form.publicKey.trim(),
                decryptLimits: limits,
              });
            }}
          >
            {saveMutation.isPending ? (
              <Spinner size="2" />
            ) : (
              <>
                <CheckCircleIcon size={15} />
                {config ? t("保存（会使进行中的验证失效）") : t("保存并启用保护")}
              </>
            )}
          </Button>
        </div>
      </div>
      {validationError && (form.authorizationUrl || form.publicKey) && (
        <p className="text-xs text-amber-300">{validationError}</p>
      )}
    </div>
  );
}
