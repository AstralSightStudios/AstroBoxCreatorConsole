import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, Button, Code, Dialog, Switch, Tabs } from "@radix-ui/themes";
import { toast } from "sonner";
import {
  ArrowClockwiseIcon,
  CopyIcon,
  KeyIcon,
  PlusIcon,
  ProhibitIcon,
  ShieldCheckIcon,
  TrashIcon,
} from "@phosphor-icons/react";
import {
  PartnerDecryptApi,
  type AdminDecryptPartnerItem,
  type AdminPartnerAuditLogItem,
  type AdminPartnerRestrictionItem,
  type AdminPartnerWasmReleaseItem,
  type PartnerDecryptOutcome,
} from "~/api/astrobox/partner-decrypt";
import {
  AdminPage,
  Field,
  Panel,
  formatDateTime,
  inputClass,
} from "~/components/admin/AdminPage";
import { useAccountState } from "~/logic/account/store";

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

function outcomeColor(
  outcome: PartnerDecryptOutcome,
): "green" | "red" | "amber" | "gray" | "blue" {
  switch (outcome) {
    case "granted":
      return "green";
    case "denied_platform":
      return "red";
    case "denied_author":
      return "amber";
    case "denied_partner":
      return "gray";
    case "denied_quota":
      return "blue";
    default:
      return "amber";
  }
}

function outcomeLabel(outcome: PartnerDecryptOutcome): string {
  switch (outcome) {
    case "granted":
      return "已放行";
    case "denied_platform":
      return "平台拦截";
    case "denied_author":
      return "作者拦截";
    case "denied_partner":
      return "通道禁用";
    case "denied_entitlement":
      return "无权益/未购";
    case "denied_quota":
      return "配额超限";
    default:
      return "其他拒绝";
  }
}

async function copyToClipboard(text: string, label = "已复制到剪贴板") {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(label);
  } catch (err) {
    toast.error(`复制失败：${getErrorMessage(err)}`);
  }
}

export default function AdminPartnerDecryptPage() {
  const accountState = useAccountState();
  const isSuperAdmin = (accountState.astrobox?.roles ?? []).includes("admin");

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("partners");

  const [partners, setPartners] = useState<AdminDecryptPartnerItem[]>([]);
  const [restrictions, setRestrictions] = useState<AdminPartnerRestrictionItem[]>([]);
  const [logs, setLogs] = useState<AdminPartnerAuditLogItem[]>([]);
  const [logsTotal, setLogsTotal] = useState(0);
  const [wasmReleases, setWasmReleases] = useState<AdminPartnerWasmReleaseItem[]>([]);

  // 发布新 WASM 模块表单
  const [wasmPartnerId, setWasmPartnerId] = useState("oronbox");
  const [wasmChannel, setWasmChannel] = useState("stable");
  const [wasmVersion, setWasmVersion] = useState("1.0.0");
  const [wasmBuildNumber, setWasmBuildNumber] = useState("1");
  const [wasmAbiVersion, setWasmAbiVersion] = useState("1");
  const [wasmMandatory, setWasmMandatory] = useState(false);
  const [wasmNotes, setWasmNotes] = useState("");
  const [wasmFileName, setWasmFileName] = useState("");
  const [wasmBase64, setWasmBase64] = useState("");
  const [wasmExternalUrl, setWasmExternalUrl] = useState("");
  const [uploadingWasm, setUploadingWasm] = useState(false);
  const [mutatingWasmId, setMutatingWasmId] = useState<string | null>(null);

  // 限制列表筛选
  const [filterScope, setFilterScope] = useState("");
  const [filterPartnerId, setFilterPartnerId] = useState("");
  const [filterResourceId, setFilterResourceId] = useState("");

  // 日志筛选
  const [logPartnerId, setLogPartnerId] = useState("");
  const [logResourceId, setLogResourceId] = useState("");
  const [logOutcome, setLogOutcome] = useState("");

  // 新增平台级资源限制表单
  const [newRestrictPartnerId, setNewRestrictPartnerId] = useState("oronbox");
  const [newRestrictResourceId, setNewRestrictResourceId] = useState("");
  const [newRestrictReason, setNewRestrictReason] = useState("");
  const [savingRestriction, setSavingRestriction] = useState(false);

  // 新增合作方表单
  const [createOpen, setCreateOpen] = useState(false);
  const [newPartnerId, setNewPartnerId] = useState("");
  const [newDisplayName, setNewDisplayName] = useState("");
  const [newOauthClientId, setNewOauthClientId] = useState("");
  const [newOauthAppName, setNewOauthAppName] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newAllowV1, setNewAllowV1] = useState(true);
  const [newAllowV2, setNewAllowV2] = useState(true);
  const [newRequireSig, setNewRequireSig] = useState(true);
  const [creatingPartner, setCreatingPartner] = useState(false);

  // 一次性展示密钥弹窗
  const [revealedSecret, setRevealedSecret] = useState<{
    title: string;
    partnerId: string;
    secret: string;
    version: number;
  } | null>(null);

  const [mutatingPartnerId, setMutatingPartnerId] = useState<string | null>(null);
  const [removingRuleKey, setRemovingRuleKey] = useState<string | null>(null);

  const loadAll = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      setError("");
      try {
        const [pRes, rRes, lRes, wRes] = await Promise.all([
          PartnerDecryptApi.admin.listPartners(),
          PartnerDecryptApi.admin.listRestrictions({
            scope: filterScope || undefined,
            partnerId: filterPartnerId || undefined,
            resourceId: filterResourceId.trim() || undefined,
            limit: 300,
          }),
          PartnerDecryptApi.admin.listLogs({
            partnerId: logPartnerId || undefined,
            resourceId: logResourceId.trim() || undefined,
            outcome: logOutcome || undefined,
            limit: 100,
          }),
          PartnerDecryptApi.admin.wasmReleases.list({ limit: 100 }),
        ]);
        setPartners(pRes.items);
        setRestrictions(rRes.items);
        setLogs(lRes.items);
        setLogsTotal(lRes.total);
        setWasmReleases(wRes.items);
      } catch (err) {
        setError(getErrorMessage(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [
      filterScope,
      filterPartnerId,
      filterResourceId,
      logPartnerId,
      logResourceId,
      logOutcome,
    ],
  );

  useEffect(() => {
    void loadAll(false);
  }, [loadAll]);

  const totals = useMemo(() => {
    const activePartners = partners.filter((p) => p.enabled).length;
    const granted24h = partners.reduce((acc, p) => acc + p.last24h.granted, 0);
    const denied24h = partners.reduce((acc, p) => acc + p.last24h.denied, 0);
    const platformRules = restrictions.filter((r) => r.scope === "platform").length;
    const authorRules = restrictions.filter((r) => r.scope === "author").length;
    return { activePartners, granted24h, denied24h, platformRules, authorRules };
  }, [partners, restrictions]);

  const handlePatchPartner = async (
    partnerId: string,
    patch: {
      enabled?: boolean;
      allowV1?: boolean;
      allowV2?: boolean;
      requirePartnerSignature?: boolean;
    },
  ) => {
    setMutatingPartnerId(partnerId);
    try {
      await PartnerDecryptApi.admin.updatePartner(partnerId, patch);
      toast.success(`已更新合作方 ${partnerId}`);
      await loadAll(true);
    } catch (err) {
      toast.error(`更新失败：${getErrorMessage(err)}`);
    } finally {
      setMutatingPartnerId(null);
    }
  };

  const handleRotateSecret = async (partnerId: string) => {
    setMutatingPartnerId(partnerId);
    try {
      const res = await PartnerDecryptApi.admin.rotateSecret(partnerId);
      setRevealedSecret({
        title: "通道密钥已轮换（仅展示一次）",
        partnerId: res.partnerId,
        secret: res.partnerSecret,
        version: res.secretVersion,
      });
      await loadAll(true);
    } catch (err) {
      toast.error(`轮换密钥失败：${getErrorMessage(err)}`);
    } finally {
      setMutatingPartnerId(null);
    }
  };

  const handleCreatePartner = async () => {
    const pid = newPartnerId.trim().toLowerCase();
    const dname = newDisplayName.trim();
    const cid = newOauthClientId.trim();
    if (!pid || !dname || !cid) {
      toast.error("请完整填写 partnerId、显示名称和 Casdoor OAuth Client ID");
      return;
    }
    setCreatingPartner(true);
    try {
      const res = await PartnerDecryptApi.admin.createPartner({
        partnerId: pid,
        displayName: dname,
        oauthClientId: cid,
        oauthAppName: newOauthAppName.trim() || pid,
        description: newDescription.trim(),
        allowV1: newAllowV1,
        allowV2: newAllowV2,
        requirePartnerSignature: newRequireSig,
      });
      setCreateOpen(false);
      setNewPartnerId("");
      setNewDisplayName("");
      setNewOauthClientId("");
      setNewOauthAppName("");
      setNewDescription("");
      setRevealedSecret({
        title: "合作方已创建，请立即保存通道密钥（仅展示一次）",
        partnerId: res.partnerId,
        secret: res.partnerSecret,
        version: res.secretVersion,
      });
      await loadAll(true);
    } catch (err) {
      toast.error(`创建失败：${getErrorMessage(err)}`);
    } finally {
      setCreatingPartner(false);
    }
  };

  const handleAddPlatformRestriction = async () => {
    const resId = newRestrictResourceId.trim();
    const pid = newRestrictPartnerId.trim().toLowerCase();
    if (!resId || !pid) {
      toast.error("请选择合作方并填写资源 ID");
      return;
    }
    setSavingRestriction(true);
    try {
      await PartnerDecryptApi.admin.upsertPlatformRestriction({
        partnerId: pid,
        resourceId: resId,
        blocked: true,
        reason: newRestrictReason.trim(),
      });
      toast.success(`已添加平台级限制：${pid} × ${resId}`);
      setNewRestrictResourceId("");
      setNewRestrictReason("");
      await loadAll(true);
    } catch (err) {
      toast.error(`添加限制失败：${getErrorMessage(err)}`);
    } finally {
      setSavingRestriction(false);
    }
  };

  const handleRemovePlatformRestriction = async (
    rule: AdminPartnerRestrictionItem,
  ) => {
    const key = `${rule.partnerId}::${rule.resourceId}`;
    setRemovingRuleKey(key);
    try {
      await PartnerDecryptApi.admin.upsertPlatformRestriction({
        partnerId: rule.partnerId,
        resourceId: rule.resourceId,
        blocked: false,
      });
      toast.success(`已解除平台限制：${rule.partnerId} × ${rule.resourceId}`);
      await loadAll(true);
    } catch (err) {
      toast.error(`解除限制失败：${getErrorMessage(err)}`);
    } finally {
      setRemovingRuleKey(null);
    }
  };

  const handleSelectWasmFile = async (file: File | null) => {
    if (!file) {
      setWasmFileName("");
      setWasmBase64("");
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      toast.error("WASM 模块文件不能超过 4 MB");
      return;
    }
    const buf = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < buf.length; i += chunk) {
      binary += String.fromCharCode(...buf.subarray(i, i + chunk));
    }
    setWasmFileName(`${file.name} (${(file.size / 1024).toFixed(1)} KB)`);
    setWasmBase64(btoa(binary));
  };

  const handlePublishWasmRelease = async () => {
    const buildNum = Number.parseInt(wasmBuildNumber.trim(), 10);
    const abiNum = Number.parseInt(wasmAbiVersion.trim(), 10) || 1;
    if (!wasmVersion.trim() || !Number.isInteger(buildNum) || buildNum < 1) {
      toast.error("请填写有效的版本号与正整数构建号");
      return;
    }
    if (!wasmBase64 && !wasmExternalUrl.trim()) {
      toast.error("请选择 .wasm 文件上传，或填写外部 HTTPS 下载地址");
      return;
    }
    setUploadingWasm(true);
    try {
      await PartnerDecryptApi.admin.wasmReleases.create({
        partnerId: wasmPartnerId.trim().toLowerCase(),
        channel: wasmChannel.trim().toLowerCase() || "stable",
        version: wasmVersion.trim(),
        buildNumber: buildNum,
        abiVersion: abiNum,
        wasmBase64: wasmBase64 || undefined,
        downloadUrl: wasmExternalUrl.trim() || undefined,
        mandatory: wasmMandatory,
        notes: wasmNotes.trim(),
      });
      toast.success(`已发布 WASM 模块 v${wasmVersion.trim()} (build ${buildNum})`);
      setWasmFileName("");
      setWasmBase64("");
      setWasmExternalUrl("");
      setWasmNotes("");
      setWasmBuildNumber(String(buildNum + 1));
      await loadAll(true);
    } catch (err) {
      toast.error(`发布失败：${getErrorMessage(err)}`);
    } finally {
      setUploadingWasm(false);
    }
  };

  const handlePatchWasmRelease = async (
    id: string,
    patch: { enabled?: boolean; revoked?: boolean; mandatory?: boolean },
  ) => {
    setMutatingWasmId(id);
    try {
      await PartnerDecryptApi.admin.wasmReleases.update(id, patch);
      toast.success("WASM 模块状态已更新");
      await loadAll(true);
    } catch (err) {
      toast.error(`更新失败：${getErrorMessage(err)}`);
    } finally {
      setMutatingWasmId(null);
    }
  };

  const handleDeleteWasmRelease = async (id: string) => {
    setMutatingWasmId(id);
    try {
      await PartnerDecryptApi.admin.wasmReleases.remove(id);
      toast.success("WASM 模块版本已删除");
      await loadAll(true);
    } catch (err) {
      toast.error(`删除失败：${getErrorMessage(err)}`);
    } finally {
      setMutatingWasmId(null);
    }
  };

  return (
    <AdminPage
      title="第三方解密通道管理"
      description="管理 OronBox 等外部工具的专属解密通道（astrobox-partner-decrypt-v1）、平台级资源限制规则、资源作者设置视图及解密审计日志。"
      requiredRoles={["admin", "moderator"]}
      loading={loading}
      error={error}
      onRetry={() => void loadAll(false)}
    >
      {/* 一次性密钥弹窗 */}
      <Dialog.Root
        open={revealedSecret !== null}
        onOpenChange={(open) => {
          if (!open) setRevealedSecret(null);
        }}
      >
        <Dialog.Content maxWidth="520px">
          <Dialog.Title>{revealedSecret?.title}</Dialog.Title>
          <Dialog.Description size="2" className="text-white/70">
            合作方 <Code>{revealedSecret?.partnerId}</Code>（密钥版本 v
            {revealedSecret?.version}）。关闭弹窗后无法再次查看明文密钥，请妥善交付给合作方服务端配置。
          </Dialog.Description>
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-white/15 bg-black/40 p-3">
            <code className="min-w-0 flex-1 break-all font-mono text-xs text-emerald-300">
              {revealedSecret?.secret}
            </code>
            <Button
              size="2"
              variant="soft"
              onClick={() =>
                revealedSecret &&
                void copyToClipboard(revealedSecret.secret, "通道密钥已复制")
              }
            >
              <CopyIcon size={14} />
              复制
            </Button>
          </div>
          <div className="mt-4 flex justify-end">
            <Button onClick={() => setRevealedSecret(null)}>我已保存</Button>
          </div>
        </Dialog.Content>
      </Dialog.Root>

      {/* 新增合作方弹窗 */}
      <Dialog.Root open={createOpen} onOpenChange={setCreateOpen}>
        <Dialog.Content maxWidth="520px">
          <Dialog.Title>登记第三方解密合作方</Dialog.Title>
          <Dialog.Description size="2" className="text-white/65">
            需先在 Casdoor 为该合作方创建独立的 OAuth 应用，并将对应的 Client ID 绑定到此处。
          </Dialog.Description>
          <div className="mt-4 flex flex-col gap-3">
            <Field label="Partner ID（小写字母/数字/连字符）">
              <input
                className={inputClass}
                value={newPartnerId}
                onChange={(e) => setNewPartnerId(e.target.value)}
                placeholder="例如：oronbox"
              />
            </Field>
            <Field label="显示名称">
              <input
                className={inputClass}
                value={newDisplayName}
                onChange={(e) => setNewDisplayName(e.target.value)}
                placeholder="例如：OronBox"
              />
            </Field>
            <Field label="Casdoor OAuth Client ID">
              <input
                className={inputClass}
                value={newOauthClientId}
                onChange={(e) => setNewOauthClientId(e.target.value)}
                placeholder="20 位十六进制 Client ID"
              />
            </Field>
            <Field label="Casdoor Application 名称（可选）">
              <input
                className={inputClass}
                value={newOauthAppName}
                onChange={(e) => setNewOauthAppName(e.target.value)}
                placeholder="例如：oronbox"
              />
            </Field>
            <Field label="说明（资源作者可见）">
              <input
                className={inputClass}
                value={newDescription}
                onChange={(e) => setNewDescription(e.target.value)}
                placeholder="简要说明该第三方工具的用途"
              />
            </Field>
            <div className="flex flex-wrap gap-5 pt-1 text-xs text-white/80">
              <label className="flex items-center gap-2">
                <Switch checked={newAllowV1} onCheckedChange={setNewAllowV1} />
                允许 V1 解密
              </label>
              <label className="flex items-center gap-2">
                <Switch checked={newAllowV2} onCheckedChange={setNewAllowV2} />
                允许 V2 解密
              </label>
              <label className="flex items-center gap-2">
                <Switch
                  checked={newRequireSig}
                  onCheckedChange={setNewRequireSig}
                />
                强制服务端 HMAC 签名
              </label>
            </div>
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <Button
              variant="soft"
              color="gray"
              onClick={() => setCreateOpen(false)}
            >
              取消
            </Button>
            <Button
              disabled={creatingPartner}
              onClick={() => void handleCreatePartner()}
            >
              {creatingPartner ? "创建中..." : "创建并生成密钥"}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Root>

      {/* 顶部概览卡片 */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-white/10 bg-nav-item p-4">
          <div className="flex items-center justify-between text-xs text-white/55">
            <span>已接入合作方</span>
            <KeyIcon className="h-4 w-4 text-purple-300" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-white">
              {totals.activePartners}
            </span>
            <span className="text-xs text-white/50">
              / {partners.length} 个已启用
            </span>
          </div>
        </div>

        <div className="rounded-2xl border border-white/10 bg-nav-item p-4">
          <div className="flex items-center justify-between text-xs text-white/55">
            <span>近 24 小时解密放行</span>
            <ShieldCheckIcon className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-white">
              {totals.granted24h}
            </span>
            <span className="text-xs text-white/50">
              拦截 {totals.denied24h}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border border-white/10 bg-nav-item p-4">
          <div className="flex items-center justify-between text-xs text-white/55">
            <span>平台级限制规则</span>
            <ProhibitIcon className="h-4 w-4 text-red-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-white">
              {totals.platformRules}
            </span>
            <span className="text-xs text-white/50">条最高优先级拦截</span>
          </div>
        </div>

        <div className="rounded-2xl border border-white/10 bg-nav-item p-4">
          <div className="flex items-center justify-between text-xs text-white/55">
            <span>作者自设限制</span>
            <ProhibitIcon className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-white">
              {totals.authorRules}
            </span>
            <span className="text-xs text-white/50">条资源限制</span>
          </div>
        </div>
      </div>

      {/* 主切换区 */}
      <Tabs.Root value={tab} onValueChange={setTab}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Tabs.List>
            <Tabs.Trigger value="partners">
              合作方通道（{partners.length}）
            </Tabs.Trigger>
            <Tabs.Trigger value="restrictions">
              资源限制规则（{restrictions.length}）
            </Tabs.Trigger>
            <Tabs.Trigger value="wasm">
              WASM 模块版本（{wasmReleases.length}）
            </Tabs.Trigger>
            <Tabs.Trigger value="logs">
              解密审计日志（{logsTotal}）
            </Tabs.Trigger>
          </Tabs.List>

          <div className="flex items-center gap-2">
            {isSuperAdmin && (
              <Button size="2" onClick={() => setCreateOpen(true)}>
                <PlusIcon size={15} />
                新增合作方
              </Button>
            )}
            <Button
              size="2"
              variant="soft"
              color="gray"
              disabled={refreshing}
              onClick={() => void loadAll(true)}
            >
              <ArrowClockwiseIcon size={15} />
              刷新
            </Button>
          </div>
        </div>

        {/* Tab 1: 合作方通道 */}
        <Tabs.Content value="partners" className="mt-4 flex flex-col gap-3">
          {partners.length === 0 ? (
            <Panel title="合作方列表">
              <div className="py-6 text-center text-sm text-white/55">
                暂未登记任何第三方解密合作方。
              </div>
            </Panel>
          ) : (
            partners.map((partner) => {
              const busy = mutatingPartnerId === partner.partnerId;
              return (
                <Panel
                  key={partner.partnerId}
                  title={`${partner.displayName} (${partner.partnerId})`}
                  action={
                    <div className="flex items-center gap-2">
                      <Badge
                        color={partner.enabled ? "green" : "red"}
                        variant="soft"
                      >
                        {partner.enabled ? "已启用" : "已停用"}
                      </Badge>
                      {isSuperAdmin && (
                        <Button
                          size="1"
                          variant="soft"
                          color="amber"
                          disabled={busy}
                          onClick={() =>
                            void handleRotateSecret(partner.partnerId)
                          }
                        >
                          轮换密钥 (v{partner.secretVersion})
                        </Button>
                      )}
                    </div>
                  }
                >
                  {partner.description && (
                    <p className="mb-3 text-xs text-white/55">
                      {partner.description}
                    </p>
                  )}
                  <div className="grid grid-cols-1 gap-3 text-xs text-white/75 md:grid-cols-3">
                    <div className="rounded-lg bg-black/25 p-3">
                      <div className="text-white/45">Casdoor OAuth Client ID</div>
                      <div className="mt-1 flex items-center gap-2 font-mono text-white">
                        <span>{partner.oauthClientId}</span>
                        <button
                          type="button"
                          className="text-white/50 hover:text-white"
                          onClick={() =>
                            void copyToClipboard(
                              partner.oauthClientId,
                              "Client ID 已复制",
                            )
                          }
                        >
                          <CopyIcon size={13} />
                        </button>
                      </div>
                      <div className="mt-1 text-white/45">
                        App：{partner.oauthAppName || "--"} · 密钥提示：
                        <span className="font-mono text-white/70">
                          {partner.secretHint}
                        </span>
                      </div>
                    </div>

                    <div className="rounded-lg bg-black/25 p-3">
                      <div className="text-white/45">调用统计</div>
                      <div className="mt-1 text-white">
                        24h：放行 {partner.last24h.granted} / 拦截{" "}
                        {partner.last24h.denied}
                      </div>
                      <div className="mt-1 text-white/60">
                        7d：放行 {partner.last7d.granted} / 拦截{" "}
                        {partner.last7d.denied}
                      </div>
                    </div>

                    <div className="rounded-lg bg-black/25 p-3">
                      <div className="text-white/45">资源限制统计</div>
                      <div className="mt-1 text-white">
                        平台限制 {partner.platformRestrictionCount} 个 · 作者限制{" "}
                        {partner.authorRestrictionCount} 个
                      </div>
                      <div className="mt-1 text-white/60">
                        限频：{partner.rateLimitPerMinute} 次/分钟/用户
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center gap-6 border-t border-white/10 pt-3 text-xs text-white/80">
                    <label className="flex items-center gap-2">
                      <Switch
                        checked={partner.enabled}
                        disabled={!isSuperAdmin || busy}
                        onCheckedChange={(enabled) =>
                          void handlePatchPartner(partner.partnerId, { enabled })
                        }
                      />
                      通道总开关
                    </label>
                    <label className="flex items-center gap-2">
                      <Switch
                        checked={partner.allowV1}
                        disabled={!isSuperAdmin || busy}
                        onCheckedChange={(allowV1) =>
                          void handlePatchPartner(partner.partnerId, { allowV1 })
                        }
                      />
                      允许 V1 解密
                    </label>
                    <label className="flex items-center gap-2">
                      <Switch
                        checked={partner.allowV2}
                        disabled={!isSuperAdmin || busy}
                        onCheckedChange={(allowV2) =>
                          void handlePatchPartner(partner.partnerId, { allowV2 })
                        }
                      />
                      允许 V2（ABX2）解密
                    </label>
                    <label className="flex items-center gap-2">
                      <Switch
                        checked={partner.requirePartnerSignature}
                        disabled={!isSuperAdmin || busy}
                        onCheckedChange={(requirePartnerSignature) =>
                          void handlePatchPartner(partner.partnerId, {
                            requirePartnerSignature,
                          })
                        }
                      />
                      强制服务端 HMAC 签名
                    </label>
                  </div>
                </Panel>
              );
            })
          )}
        </Tabs.Content>

        {/* Tab 2: 资源限制规则 */}
        <Tabs.Content value="restrictions" className="mt-4 flex flex-col gap-4">
          <Panel title="新增平台级资源限制">
            <p className="mb-3 text-xs text-white/55">
              限制 OronBox 或全部外部解密工具（*）解密特定资源；平台级限制具有最高优先级，资源作者无法解除。
            </p>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
              <Field label="目标外部解密工具">
                <select
                  className={inputClass}
                  value={newRestrictPartnerId}
                  onChange={(e) => setNewRestrictPartnerId(e.target.value)}
                >
                  <option value="*">*（全部外部解密工具）</option>
                  {partners.map((p) => (
                    <option key={p.partnerId} value={p.partnerId}>
                      {p.displayName} ({p.partnerId})
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="资源 ID">
                <input
                  className={inputClass}
                  value={newRestrictResourceId}
                  onChange={(e) => setNewRestrictResourceId(e.target.value)}
                  placeholder="输入精确资源 ID"
                />
              </Field>
              <Field label="限制原因（作者可见）">
                <input
                  className={inputClass}
                  value={newRestrictReason}
                  onChange={(e) => setNewRestrictReason(e.target.value)}
                  placeholder="例如：仅限 AstroBox 官方客户端安装"
                />
              </Field>
              <div className="flex items-end">
                <Button
                  color="red"
                  disabled={savingRestriction}
                  onClick={() => void handleAddPlatformRestriction()}
                >
                  <ProhibitIcon size={15} />
                  {savingRestriction ? "保存中..." : "添加平台限制"}
                </Button>
              </div>
            </div>
          </Panel>

          <Panel title="全部生效中的限制规则">
            <p className="mb-3 text-xs text-white/55">
              同时展示平台管理员限制与资源作者自设限制，便于统一排查与审计。
            </p>
            <div className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <select
                className={inputClass}
                value={filterScope}
                onChange={(e) => setFilterScope(e.target.value)}
              >
                <option value="">全部来源（平台 + 作者）</option>
                <option value="platform">仅平台级限制</option>
                <option value="author">仅资源作者限制</option>
              </select>
              <select
                className={inputClass}
                value={filterPartnerId}
                onChange={(e) => setFilterPartnerId(e.target.value)}
              >
                <option value="">全部合作方</option>
                <option value="*">*（全部外部工具）</option>
                {partners.map((p) => (
                  <option key={p.partnerId} value={p.partnerId}>
                    {p.displayName} ({p.partnerId})
                  </option>
                ))}
              </select>
              <input
                className={inputClass}
                value={filterResourceId}
                onChange={(e) => setFilterResourceId(e.target.value)}
                placeholder="按资源 ID 筛选..."
              />
            </div>

            {restrictions.length === 0 ? (
              <div className="py-6 text-center text-sm text-white/55">
                暂无匹配的限制规则。
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-white/10 text-white/55">
                    <tr>
                      <th className="py-2 pr-3">来源</th>
                      <th className="py-2 pr-3">合作方</th>
                      <th className="py-2 pr-3">资源 ID</th>
                      <th className="py-2 pr-3">原因</th>
                      <th className="py-2 pr-3">更新时间</th>
                      <th className="py-2 text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 text-white/85">
                    {restrictions.map((rule) => {
                      const key = `${rule.partnerId}::${rule.resourceId}`;
                      return (
                        <tr key={rule.id}>
                          <td className="py-2.5 pr-3">
                            <Badge
                              color={rule.scope === "platform" ? "red" : "amber"}
                              variant="soft"
                            >
                              {rule.scope === "platform" ? "平台限制" : "作者设置"}
                            </Badge>
                          </td>
                          <td className="py-2.5 pr-3 font-mono">
                            {rule.partnerId === "*"
                              ? "*（全部外部工具）"
                              : rule.partnerId}
                          </td>
                          <td className="py-2.5 pr-3 font-mono">
                            {rule.resourceId}
                          </td>
                          <td className="py-2.5 pr-3 text-white/65">
                            {rule.reason || "--"}
                          </td>
                          <td className="py-2.5 pr-3 text-white/50">
                            {formatDateTime(rule.updatedAt)}
                          </td>
                          <td className="py-2.5 text-right">
                            {rule.scope === "platform" ? (
                              <Button
                                size="1"
                                variant="soft"
                                color="gray"
                                disabled={removingRuleKey === key}
                                onClick={() =>
                                  void handleRemovePlatformRestriction(rule)
                                }
                              >
                                <TrashIcon size={13} />
                                解除
                              </Button>
                            ) : (
                              <span className="text-white/40">由作者管理</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </Tabs.Content>

        {/* Tab 3: WASM 解密模块版本 */}
        <Tabs.Content value="wasm" className="mt-4 flex flex-col gap-4">
          {isSuperAdmin && (
            <Panel title="发布新版本 WASM 解密模块（ABVM1）">
              <p className="mb-3 text-xs text-white/55">
                上传编译好的零导入 Core WASM 解密模块（≤ 4 MB），服务端自动计算 SHA-256 并使用平台 Ed25519 私钥签名；合作方调用{" "}
                <Code>/partner/decrypt/wasm/check-update</Code> 即可获取最新签名下载地址。
              </p>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <Field label="适用合作方">
                  <select
                    className={inputClass}
                    value={wasmPartnerId}
                    onChange={(e) => setWasmPartnerId(e.target.value)}
                  >
                    <option value="*">*（全部合作方通用）</option>
                    {partners.map((p) => (
                      <option key={p.partnerId} value={p.partnerId}>
                        {p.displayName} ({p.partnerId})
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="渠道（channel）">
                  <input
                    className={inputClass}
                    value={wasmChannel}
                    onChange={(e) => setWasmChannel(e.target.value)}
                    placeholder="stable"
                  />
                </Field>
                <Field label="版本号（version）">
                  <input
                    className={inputClass}
                    value={wasmVersion}
                    onChange={(e) => setWasmVersion(e.target.value)}
                    placeholder="1.0.0"
                  />
                </Field>
                <Field label="递增构建号（buildNumber）">
                  <input
                    className={inputClass}
                    type="number"
                    min={1}
                    value={wasmBuildNumber}
                    onChange={(e) => setWasmBuildNumber(e.target.value)}
                  />
                </Field>
                <Field label="ABI 版本（abiVersion）">
                  <input
                    className={inputClass}
                    type="number"
                    min={1}
                    value={wasmAbiVersion}
                    onChange={(e) => setWasmAbiVersion(e.target.value)}
                  />
                </Field>
                <Field label="选择 .wasm 文件（服务端直接托管）">
                  <input
                    type="file"
                    accept=".wasm,application/wasm"
                    className={inputClass}
                    onChange={(e) =>
                      void handleSelectWasmFile(e.target.files?.[0] ?? null)
                    }
                  />
                  {wasmFileName && (
                    <span className="mt-1 block text-xs text-emerald-300">
                      已加载：{wasmFileName}
                    </span>
                  )}
                </Field>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                <Field label="或外部 HTTPS 下载地址（可选，留空由服务端直出）">
                  <input
                    className={inputClass}
                    value={wasmExternalUrl}
                    onChange={(e) => setWasmExternalUrl(e.target.value)}
                    placeholder="留空则通过签名接口直接下载"
                  />
                </Field>
                <Field label="版本说明（notes）">
                  <input
                    className={inputClass}
                    value={wasmNotes}
                    onChange={(e) => setWasmNotes(e.target.value)}
                    placeholder="例如：首发 ABVM1 虚拟化 V1/V2 解密模块"
                  />
                </Field>
              </div>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-xs text-white/80">
                  <Switch
                    checked={wasmMandatory}
                    onCheckedChange={setWasmMandatory}
                  />
                  标记为强制更新（mandatory）
                </label>
                <Button
                  disabled={uploadingWasm}
                  onClick={() => void handlePublishWasmRelease()}
                >
                  <PlusIcon size={15} />
                  {uploadingWasm ? "发布中..." : "发布并签名 WASM 版本"}
                </Button>
              </div>
            </Panel>
          )}

          <Panel title="已发布的 WASM 解密模块版本">
            {wasmReleases.length === 0 ? (
              <div className="py-6 text-center text-sm text-white/55">
                暂未发布任何第三方 WASM 解密模块版本。
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-white/10 text-white/55">
                    <tr>
                      <th className="py-2 pr-3">合作方 / 渠道</th>
                      <th className="py-2 pr-3">版本 / 构建 / ABI</th>
                      <th className="py-2 pr-3">SHA-256 / 体积</th>
                      <th className="py-2 pr-3">托管方式</th>
                      <th className="py-2 pr-3">状态控制</th>
                      <th className="py-2 text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 text-white/85">
                    {wasmReleases.map((rel) => {
                      const busy = mutatingWasmId === rel.id;
                      return (
                        <tr key={rel.id}>
                          <td className="py-2.5 pr-3 font-mono">
                            <div>
                              {rel.partnerId === "*" ? "*（通用）" : rel.partnerId}
                            </div>
                            <div className="text-white/45">{rel.channel}</div>
                          </td>
                          <td className="py-2.5 pr-3">
                            <div className="font-semibold">
                              v{rel.version} (b{rel.buildNumber})
                            </div>
                            <div className="text-white/50">
                              ABI v{rel.abiVersion}
                              {rel.notes ? ` · ${rel.notes}` : ""}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3 font-mono">
                            <button
                              type="button"
                              className="inline-flex items-center gap-1 text-white/80 hover:text-white"
                              onClick={() =>
                                void copyToClipboard(rel.sha256, "SHA-256 已复制")
                              }
                            >
                              <span>
                                {rel.sha256.slice(0, 12)}...{rel.sha256.slice(-6)}
                              </span>
                              <CopyIcon size={12} />
                            </button>
                            <div className="text-white/45">
                              {(rel.sizeBytes / 1024).toFixed(1)} KB
                            </div>
                          </td>
                          <td className="py-2.5 pr-3">
                            <Badge
                              color={rel.hostedLocally ? "blue" : "purple"}
                              variant="soft"
                            >
                              {rel.hostedLocally ? "服务端签名直出" : "外部 CDN"}
                            </Badge>
                          </td>
                          <td className="py-2.5 pr-3">
                            <div className="flex flex-wrap items-center gap-3">
                              <label className="flex items-center gap-1.5">
                                <Switch
                                  size="1"
                                  checked={rel.enabled}
                                  disabled={!isSuperAdmin || busy}
                                  onCheckedChange={(enabled) =>
                                    void handlePatchWasmRelease(rel.id, { enabled })
                                  }
                                />
                                启用
                              </label>
                              <label className="flex items-center gap-1.5">
                                <Switch
                                  size="1"
                                  checked={rel.mandatory}
                                  disabled={!isSuperAdmin || busy}
                                  onCheckedChange={(mandatory) =>
                                    void handlePatchWasmRelease(rel.id, {
                                      mandatory,
                                    })
                                  }
                                />
                                强更
                              </label>
                              <label className="flex items-center gap-1.5">
                                <Switch
                                  size="1"
                                  color="red"
                                  checked={rel.revoked}
                                  disabled={!isSuperAdmin || busy}
                                  onCheckedChange={(revoked) =>
                                    void handlePatchWasmRelease(rel.id, { revoked })
                                  }
                                />
                                吊销
                              </label>
                            </div>
                          </td>
                          <td className="py-2.5 text-right">
                            {isSuperAdmin && (
                              <Button
                                size="1"
                                variant="soft"
                                color="red"
                                disabled={busy}
                                onClick={() => void handleDeleteWasmRelease(rel.id)}
                              >
                                <TrashIcon size={13} />
                                删除
                              </Button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </Tabs.Content>

        {/* Tab 4: 解密审计日志 */}
        <Tabs.Content value="logs" className="mt-4">
          <Panel title="第三方解密审计日志">
            <p className="mb-3 text-xs text-white/55">
              保留近 90 天通过专属解密通道发起的发证与拦截记录。
            </p>
            <div className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <select
                className={inputClass}
                value={logPartnerId}
                onChange={(e) => setLogPartnerId(e.target.value)}
              >
                <option value="">全部合作方</option>
                {partners.map((p) => (
                  <option key={p.partnerId} value={p.partnerId}>
                    {p.displayName} ({p.partnerId})
                  </option>
                ))}
              </select>
              <input
                className={inputClass}
                value={logResourceId}
                onChange={(e) => setLogResourceId(e.target.value)}
                placeholder="按资源 ID 筛选..."
              />
              <select
                className={inputClass}
                value={logOutcome}
                onChange={(e) => setLogOutcome(e.target.value)}
              >
                <option value="">全部结果</option>
                <option value="granted">已放行</option>
                <option value="denied_platform">平台拦截</option>
                <option value="denied_author">作者拦截</option>
                <option value="denied_partner">通道禁用</option>
                <option value="denied_entitlement">无权益/未购</option>
                <option value="denied_quota">配额超限</option>
                <option value="denied_other">其他拒绝</option>
              </select>
            </div>

            {logs.length === 0 ? (
              <div className="py-6 text-center text-sm text-white/55">
                暂无匹配的审计记录。
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-white/10 text-white/55">
                    <tr>
                      <th className="py-2 pr-3">时间</th>
                      <th className="py-2 pr-3">合作方</th>
                      <th className="py-2 pr-3">结果</th>
                      <th className="py-2 pr-3">资源 / 设备</th>
                      <th className="py-2 pr-3">版本</th>
                      <th className="py-2 pr-3">用户 ID</th>
                      <th className="py-2 pr-3">原因 / IP</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 text-white/85">
                    {logs.map((row) => (
                      <tr key={row.id}>
                        <td className="py-2 pr-3 whitespace-nowrap text-white/55">
                          {formatDateTime(row.createdAt)}
                        </td>
                        <td className="py-2 pr-3 font-mono">{row.partnerId}</td>
                        <td className="py-2 pr-3">
                          <Badge
                            color={outcomeColor(row.outcome)}
                            variant="soft"
                          >
                            {outcomeLabel(row.outcome)}
                          </Badge>
                        </td>
                        <td className="py-2 pr-3 font-mono">
                          <div>{row.resourceId}</div>
                          {row.deviceId && (
                            <div className="text-white/45">{row.deviceId}</div>
                          )}
                        </td>
                        <td className="py-2 pr-3">
                          {row.cryptoVersion ? `V${row.cryptoVersion}` : "--"}
                        </td>
                        <td className="py-2 pr-3 font-mono text-white/65">
                          {row.userId || "--"}
                        </td>
                        <td className="py-2 pr-3 text-white/60">
                          <div>{row.reason || "--"}</div>
                          {row.ip && (
                            <div className="font-mono text-white/40">
                              {row.ip}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </Tabs.Content>
      </Tabs.Root>
    </AdminPage>
  );
}
