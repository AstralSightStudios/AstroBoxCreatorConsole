import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Code, Switch, Tabs } from "@radix-ui/themes";
import { toast } from "sonner";
import {
  ArrowClockwiseIcon,
  ProhibitIcon,
  ShieldCheckIcon,
  ShieldWarningIcon,
} from "@phosphor-icons/react";
import {
  SecurityApi,
  type ProtectedLogicReleaseItem,
  type RiskLevel,
  type SecurityOverview,
  type SecurityRiskDeviceItem,
  type SecurityRiskEventItem,
} from "~/api/astrobox/security";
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

function formatBytes(n: number): string {
  if (!n) return "0 B";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

function shortHex(hex: string, keep = 10): string {
  if (!hex || hex.length <= keep * 2) return hex || "--";
  return `${hex.slice(0, keep)}...${hex.slice(-6)}`;
}

function levelColor(level: RiskLevel): "red" | "amber" | "blue" | "gray" {
  switch (level) {
    case "high":
      return "red";
    case "medium":
      return "amber";
    case "low":
      return "blue";
    default:
      return "gray";
  }
}

function levelLabel(level: RiskLevel): string {
  switch (level) {
    case "high":
      return "高风险";
    case "medium":
      return "中风险";
    case "low":
      return "低风险";
    default:
      return "无风险";
  }
}

export default function AdminSecurityPage() {
  const accountState = useAccountState();
  const isSuperAdmin = (accountState.astrobox?.roles ?? []).includes("admin");

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("events");

  const [overview, setOverview] = useState<SecurityOverview | null>(null);
  const [events, setEvents] = useState<SecurityRiskEventItem[]>([]);
  const [eventsTotal, setEventsTotal] = useState(0);
  const [devices, setDevices] = useState<SecurityRiskDeviceItem[]>([]);
  const [releases, setReleases] = useState<ProtectedLogicReleaseItem[]>([]);

  // 筛选条件
  const [filterLevel, setFilterLevel] = useState("");
  const [filterPlatform, setFilterPlatform] = useState("");
  const [filterSignal, setFilterSignal] = useState("");
  const [filterInstance, setFilterInstance] = useState("");

  // 手动封禁设备表单
  const [manualInstance, setManualInstance] = useState("");
  const [manualReason, setManualReason] = useState("");
  const [blockingInstance, setBlockingInstance] = useState<string | null>(null);
  const [mutatingReleaseId, setMutatingReleaseId] = useState<string | null>(null);

  const loadAll = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      setError("");
      try {
        const [ov, ev, dev, rel] = await Promise.all([
          SecurityApi.overview(),
          SecurityApi.events({
            level: filterLevel || undefined,
            platform: filterPlatform || undefined,
            signal: filterSignal || undefined,
            instance: filterInstance.trim() || undefined,
            limit: 100,
          }),
          SecurityApi.devices(100),
          SecurityApi.protectedReleases.list({ limit: 100 }),
        ]);
        setOverview(ov);
        setEvents(ev.items);
        setEventsTotal(ev.total);
        setDevices(dev.items);
        setReleases(rel.items);
      } catch (err) {
        setError(getErrorMessage(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [filterLevel, filterPlatform, filterSignal, filterInstance],
  );

  useEffect(() => {
    void loadAll(false);
  }, [loadAll]);

  const handleBlockDevice = async (instance: string, reason?: string) => {
    const target = instance.trim().toLowerCase();
    if (!target || target === "anonymous") {
      toast.error("请输入有效的设备实例公钥（64 位 Hex）");
      return;
    }
    setBlockingInstance(target);
    try {
      await SecurityApi.blockDevice(target, {
        reason: reason?.trim() || "管理员后台风险封禁",
      });
      toast.success(`已封禁设备 ${shortHex(target)}`);
      setManualInstance("");
      setManualReason("");
      await loadAll(true);
    } catch (err) {
      toast.error(`封禁失败：${getErrorMessage(err)}`);
    } finally {
      setBlockingInstance(null);
    }
  };

  const handleUnblockDevice = async (instance: string) => {
    setBlockingInstance(instance);
    try {
      await SecurityApi.unblockDevice(instance);
      toast.success(`已解除设备封禁 ${shortHex(instance)}`);
      await loadAll(true);
    } catch (err) {
      toast.error(`解封失败：${getErrorMessage(err)}`);
    } finally {
      setBlockingInstance(null);
    }
  };

  const handleUpdateRelease = async (
    id: string,
    patch: { enabled?: boolean; revoked?: boolean },
  ) => {
    setMutatingReleaseId(id);
    try {
      await SecurityApi.protectedReleases.update(id, patch);
      toast.success("受保护逻辑发布状态已更新");
      await loadAll(true);
    } catch (err) {
      toast.error(`更新失败：${getErrorMessage(err)}`);
    } finally {
      setMutatingReleaseId(null);
    }
  };

  return (
    <AdminPage
      title="安全风控"
      description="监控客户端受保护逻辑（ABVM1 / ABLG3）运行期反调试与篡改风险事件、设备封禁及受保护逻辑多设备 HPKE 分发状态。"
      requiredRoles={["admin", "moderator"]}
      loading={loading}
      error={error}
      onRetry={() => void loadAll(false)}
    >
      {/* 顶部关键指标总览 */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-white/10 bg-nav-item p-4">
          <div className="flex items-center justify-between text-xs text-white/55">
            <span>近 24 小时风险事件</span>
            <ShieldWarningIcon className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-white">
              {overview?.last24h.total ?? 0}
            </span>
            <span className="text-xs text-white/50">
              7 日累计 {overview?.last7d.total ?? 0}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge color="red" variant="soft">
              高 {overview?.last24h.high ?? 0}
            </Badge>
            <Badge color="amber" variant="soft">
              中 {overview?.last24h.medium ?? 0}
            </Badge>
            <Badge color="blue" variant="soft">
              低 {overview?.last24h.low ?? 0}
            </Badge>
          </div>
        </div>

        <div className="rounded-2xl border border-white/10 bg-nav-item p-4">
          <div className="flex items-center justify-between text-xs text-white/55">
            <span>7 日活跃风险设备</span>
            <ProhibitIcon className="h-4 w-4 text-red-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-white">
              {overview?.uniqueRiskyDevices7d ?? 0}
            </span>
            <span className="text-xs text-white/50">台独立实例</span>
          </div>
          <div className="mt-2 text-xs text-white/60">
            当前封禁中设备：
            <span className="ml-1 font-medium text-red-300">
              {overview?.activeBlockedDevices ?? 0}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border border-white/10 bg-nav-item p-4">
          <div className="flex items-center justify-between text-xs text-white/55">
            <span>受保护逻辑独立签名公钥</span>
            <ShieldCheckIcon className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 flex items-center gap-2">
            {overview?.protectedKey.configured ? (
              <Badge color="green" variant="soft">
                已配置
              </Badge>
            ) : (
              <Badge color="red" variant="soft">
                未配置 (Fail-Closed)
              </Badge>
            )}
            {overview?.protectedKey.configured &&
              overview.protectedKey.isolatedFromNormalKey && (
                <Badge color="cyan" variant="soft">
                  与普通热更密钥隔离
                </Badge>
              )}
          </div>
          <div className="mt-2 truncate text-xs text-white/60">
            {overview?.protectedKey.publicKeyHex ? (
              <Code size="1">{shortHex(overview.protectedKey.publicKeyHex, 12)}</Code>
            ) : (
              "未检测到 protectedSigningKey"
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-white/10 bg-nav-item p-4">
          <div className="flex items-center justify-between text-xs text-white/55">
            <span>受保护逻辑 HPKE 分发版本</span>
            <Button
              size="1"
              variant="soft"
              disabled={refreshing}
              onClick={() => void loadAll(true)}
            >
              <ArrowClockwiseIcon className="h-3.5 w-3.5" />
              刷新
            </Button>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-white">
              {overview?.activeProtectedReleases ?? 0}
            </span>
            <span className="text-xs text-white/50">个在线可用构建</span>
          </div>
          <div className="mt-2 text-xs text-white/55">
            2.2.6 / 2.2.7 保持旧链路零影响
          </div>
        </div>
      </div>

      {/* 高频风险信号标签 */}
      {overview && overview.topSignals.length > 0 && (
        <Panel
          title="近 7 日高频风险信号"
          action={
            filterSignal ? (
              <Button size="1" variant="ghost" onClick={() => setFilterSignal("")}>
                清除信号筛选
              </Button>
            ) : null
          }
        >
          <div className="flex flex-wrap gap-2">
            {overview.topSignals.map((item) => (
              <button
                key={item.signal}
                type="button"
                onClick={() => {
                  setFilterSignal((prev) => (prev === item.signal ? "" : item.signal));
                  setTab("events");
                }}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition ${
                  filterSignal === item.signal
                    ? "border-amber-400/60 bg-amber-500/20 text-amber-100"
                    : "border-white/10 bg-black/25 text-white/75 hover:border-white/25"
                }`}
              >
                <span>{item.signal}</span>
                <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[11px] text-white/90">
                  {item.count}
                </span>
              </button>
            ))}
          </div>
        </Panel>
      )}

      <Tabs.Root value={tab} onValueChange={setTab}>
        <Tabs.List>
          <Tabs.Trigger value="events">风险事件明细 ({eventsTotal})</Tabs.Trigger>
          <Tabs.Trigger value="devices">风险设备与封禁 ({devices.length})</Tabs.Trigger>
          <Tabs.Trigger value="releases">受保护逻辑版本 ({releases.length})</Tabs.Trigger>
        </Tabs.List>

        {/* Tab 1: 风险事件明细 */}
        <Tabs.Content value="events" className="mt-4 flex flex-col gap-4">
          <Panel title="筛选条件">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="风险等级">
                <select
                  className={inputClass}
                  value={filterLevel}
                  onChange={(e) => setFilterLevel(e.target.value)}
                >
                  <option value="">全部等级</option>
                  <option value="high">高风险 (High)</option>
                  <option value="medium">中风险 (Medium)</option>
                  <option value="low">低风险 (Low)</option>
                </select>
              </Field>
              <Field label="运行平台">
                <select
                  className={inputClass}
                  value={filterPlatform}
                  onChange={(e) => setFilterPlatform(e.target.value)}
                >
                  <option value="">全部平台</option>
                  <option value="android">android</option>
                  <option value="ios">ios</option>
                  <option value="macos">macos</option>
                  <option value="windows">windows</option>
                  <option value="linux">linux</option>
                </select>
              </Field>
              <Field label="信号关键字">
                <input
                  className={inputClass}
                  placeholder="如 debugger_attached / cache_tamper"
                  value={filterSignal}
                  onChange={(e) => setFilterSignal(e.target.value)}
                />
              </Field>
              <Field label="设备实例公钥">
                <input
                  className={inputClass}
                  placeholder="输入 instance hex 前缀"
                  value={filterInstance}
                  onChange={(e) => setFilterInstance(e.target.value)}
                />
              </Field>
            </div>
          </Panel>

          <Panel title={`最新风险事件（共 ${eventsTotal} 条）`}>
            {events.length === 0 ? (
              <div className="py-10 text-center text-sm text-white/50">
                当前筛选条件下暂无风险事件记录。
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                {events.map((ev) => (
                  <div
                    key={ev.id}
                    className="rounded-xl border border-white/10 bg-black/20 p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge color={levelColor(ev.level)} variant="solid">
                          {levelLabel(ev.level)}
                        </Badge>
                        <Badge color="gray" variant="soft">
                          {ev.platform} {ev.nativeVersion || "-"}
                        </Badge>
                        {ev.signatureVerified ? (
                          <Badge color="green" variant="soft">
                            设备已验签
                          </Badge>
                        ) : (
                          <Badge color="gray" variant="outline">
                            未验签
                          </Badge>
                        )}
                        {!ev.codeIntegrityOk && (
                          <Badge color="red" variant="soft">
                            代码完整性异常
                          </Badge>
                        )}
                      </div>
                      <span className="text-xs text-white/50">
                        {formatDateTime(ev.createdAt)}
                      </span>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-white/70">
                      <span>
                        实例：<Code size="1">{shortHex(ev.instance, 12)}</Code>
                      </span>
                      <span>
                        包：{ev.packageId || "--"} (build #{ev.buildNumber})
                      </span>
                      <span>缓存篡改：{ev.cacheFailures}</span>
                      <span>Trap：{ev.trapCount}</span>
                      {ev.ip && <span>IP：{ev.ip}</span>}
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap gap-1.5">
                        {ev.signals.length > 0 ? (
                          ev.signals.map((sig, i) => (
                            <Badge key={`${ev.id}-${i}`} color="amber" variant="outline">
                              {sig}
                            </Badge>
                          ))
                        ) : (
                          <span className="text-xs text-white/40">无附加信号标签</span>
                        )}
                      </div>
                      {ev.instance !== "anonymous" && (
                        <Button
                          size="1"
                          color="red"
                          variant="soft"
                          disabled={blockingInstance === ev.instance}
                          onClick={() =>
                            void handleBlockDevice(
                              ev.instance,
                              `命中风控事件 (${ev.level}): ${ev.signals.join(", ") || "runtime_risk"}`,
                            )
                          }
                        >
                          封禁此设备
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </Tabs.Content>

        {/* Tab 2: 风险设备与封禁 */}
        <Tabs.Content value="devices" className="mt-4 flex flex-col gap-4">
          <Panel title="手动封禁设备实例">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <Field label="设备实例公钥 (64 位 Hex)">
                <input
                  className={inputClass}
                  placeholder="输入客户端 X-AstroBox-Instance 公钥"
                  value={manualInstance}
                  onChange={(e) => setManualInstance(e.target.value)}
                />
              </Field>
              <Field label="封禁原因">
                <input
                  className={inputClass}
                  placeholder="例如：持续注入 Frida / 重放攻击"
                  value={manualReason}
                  onChange={(e) => setManualReason(e.target.value)}
                />
              </Field>
              <div className="flex items-end">
                <Button
                  color="red"
                  disabled={!manualInstance.trim() || !!blockingInstance}
                  onClick={() => void handleBlockDevice(manualInstance, manualReason)}
                >
                  执行封禁
                </Button>
              </div>
            </div>
          </Panel>

          <Panel title="近 30 日风险设备列表">
            {devices.length === 0 ? (
              <div className="py-10 text-center text-sm text-white/50">
                暂无已记录的风险设备或封禁设备。
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                {devices.map((dev) => (
                  <div
                    key={dev.instance}
                    className="flex flex-col gap-2 rounded-xl border border-white/10 bg-black/20 p-3.5 md:flex-row md:items-center md:justify-between"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Code size="2">{shortHex(dev.instance, 16)}</Code>
                        {dev.blocked ? (
                          <Badge color="red" variant="solid">
                            已封禁
                          </Badge>
                        ) : (
                          <Badge color="green" variant="soft">
                            正常
                          </Badge>
                        )}
                        <Badge color="gray" variant="soft">
                          {dev.lastPlatform} {dev.lastNativeVersion || "-"}
                        </Badge>
                      </div>

                      <div className="flex flex-wrap gap-3 text-xs text-white/70">
                        <span>总事件：{dev.totalEvents}</span>
                        <span className="text-red-300">高危：{dev.highCount}</span>
                        <span className="text-amber-300">中危：{dev.mediumCount}</span>
                        <span className="text-blue-300">低危：{dev.lowCount}</span>
                        <span>最近上报：{formatDateTime(dev.lastSeen)}</span>
                      </div>

                      {dev.signals.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {dev.signals.map((sig) => (
                            <Badge key={sig} color="amber" variant="outline">
                              {sig}
                            </Badge>
                          ))}
                        </div>
                      )}

                      {dev.blocked && dev.blockReason && (
                        <div className="text-xs text-red-200/85">
                          封禁原因：{dev.blockReason}
                        </div>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <Button
                        size="1"
                        variant="soft"
                        onClick={() => {
                          setFilterInstance(dev.instance);
                          setTab("events");
                        }}
                      >
                        查看事件
                      </Button>
                      {dev.blocked ? (
                        <Button
                          size="1"
                          color="green"
                          variant="soft"
                          disabled={blockingInstance === dev.instance}
                          onClick={() => void handleUnblockDevice(dev.instance)}
                        >
                          解除封禁
                        </Button>
                      ) : (
                        <Button
                          size="1"
                          color="red"
                          variant="soft"
                          disabled={blockingInstance === dev.instance}
                          onClick={() =>
                            void handleBlockDevice(
                              dev.instance,
                              `高风险设备封禁 (高危 ${dev.highCount} 次)`,
                            )
                          }
                        >
                          封禁设备
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </Tabs.Content>

        {/* Tab 3: 受保护逻辑多设备 HPKE 分发版本 */}
        <Tabs.Content value="releases" className="mt-4 flex flex-col gap-4">
          <Panel title="受保护逻辑包发布清单（多设备 HPKE 实时重封装）">
            {releases.length === 0 ? (
              <div className="py-10 text-center text-sm text-white/50">
                当前尚未发布在线受保护逻辑包，所有 2.3+ 客户端默认使用构建期静态注入的内置受保护包。
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                {releases.map((rel) => (
                  <div
                    key={rel.id}
                    className="flex flex-col gap-2 rounded-xl border border-white/10 bg-black/20 p-3.5 md:flex-row md:items-center md:justify-between"
                  >
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-white">
                          {rel.channel} / Build #{rel.buildNumber}
                        </span>
                        <Badge color="cyan" variant="soft">
                          {rel.platform}
                        </Badge>
                        {rel.revoked ? (
                          <Badge color="red" variant="solid">
                            已吊销
                          </Badge>
                        ) : rel.enabled ? (
                          <Badge color="green" variant="soft">
                            生效中
                          </Badge>
                        ) : (
                          <Badge color="gray" variant="soft">
                            已暂停
                          </Badge>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-3 text-xs text-white/65">
                        <span>包：{rel.packageId}</span>
                        <span>最低原生壳：{rel.minNativeVersion || "2.3.0"}</span>
                        <span>灰度：{Math.round(rel.rollout * 100)}%</span>
                        <span>密文大小：{formatBytes(rel.ciphertextBytes)}</span>
                        <span>SHA256：{shortHex(rel.rawModuleSha256, 8)}</span>
                      </div>
                      {rel.notes && (
                        <div className="text-xs text-white/55">{rel.notes}</div>
                      )}
                    </div>

                    {isSuperAdmin && (
                      <div className="flex shrink-0 items-center gap-3">
                        <label className="flex items-center gap-1.5 text-xs text-white/75">
                          <Switch
                            checked={rel.enabled}
                            disabled={mutatingReleaseId === rel.id}
                            onCheckedChange={(checked) =>
                              void handleUpdateRelease(rel.id, { enabled: checked })
                            }
                          />
                          启用
                        </label>
                        <Button
                          size="1"
                          color={rel.revoked ? "green" : "red"}
                          variant="soft"
                          disabled={mutatingReleaseId === rel.id}
                          onClick={() =>
                            void handleUpdateRelease(rel.id, { revoked: !rel.revoked })
                          }
                        >
                          {rel.revoked ? "取消吊销" : "紧急吊销"}
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </Tabs.Content>
      </Tabs.Root>
    </AdminPage>
  );
}
