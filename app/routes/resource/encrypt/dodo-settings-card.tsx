import { useEffect, useState } from "react";
import {
  Badge,
  Button,
  Callout,
  Spinner,
  Switch,
  TextField,
} from "~/components/ScaleAwareThemes";
import {
  CheckCircleIcon,
  CopyIcon,
  PlugsConnectedIcon,
  TrashIcon,
  WarningOctagonIcon,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import {
  deleteDodoSellerConfig,
  getDodoSellerConfig,
  testDodoSellerConfig,
  upsertDodoSellerConfig,
  type DodoSellerConfigResponse,
} from "~/api/astrobox/order";
import { useCcI18n } from "~/i18n/core";
import { SectionCard } from "~/routes/resource/publish/components/shared";

export function DodoSettingsCard({ isVip }: { isVip: boolean }) {
  const { t } = useCcI18n();
  const [config, setConfig] = useState<DodoSellerConfigResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [testMode, setTestMode] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const loadConfig = async () => {
    setLoading(true);
    setLoadError("");
    try {
      const data = await getDodoSellerConfig();
      setConfig(data);
      setEnabled(data.configured ? data.enabled : true);
      setTestMode(data.testMode);
    } catch (err) {
      setLoadError((err as Error)?.message || "Load failed");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isVip) {
      setLoading(false);
      return;
    }
    void loadConfig();
  }, [isVip]);

  if (!isVip) return null;

  const handleCopyWebhook = async () => {
    if (!config?.webhookUrl) return;
    try {
      await navigator.clipboard.writeText(config.webhookUrl);
      toast.success(t("dodo.copied"));
    } catch {
      toast.error("Copy failed");
    }
  };

  const handleSave = async () => {
    if (!config?.configured && (!apiKey.trim() || !webhookSecret.trim())) {
      toast.error(t("dodo.requiredOnCreate"));
      return;
    }
    setSaving(true);
    try {
      const saved = await upsertDodoSellerConfig({
        enabled,
        testMode,
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        ...(webhookSecret.trim() ? { webhookSecret: webhookSecret.trim() } : {}),
      });
      setConfig(saved);
      setApiKey("");
      setWebhookSecret("");
      toast.success(t("dodo.saved"));
    } catch (err) {
      toast.error((err as Error)?.message || "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    try {
      const res = await testDodoSellerConfig();
      if (res.ok) {
        toast.success(
          t("dodo.testSuccess", {
            mode: res.testMode ? "Test / Sandbox" : "Live",
          }),
        );
      } else {
        toast.error(
          t("dodo.testFailed", {
            msg: res.message || res.error || "Unknown error",
          }),
        );
      }
    } catch (err) {
      toast.error(
        t("dodo.testFailed", { msg: (err as Error)?.message || "Unknown error" }),
      );
    } finally {
      setTesting(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await deleteDodoSellerConfig();
      setApiKey("");
      setWebhookSecret("");
      await loadConfig();
      toast.success(t("dodo.deleted"));
    } catch (err) {
      toast.error((err as Error)?.message || "Delete failed");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <SectionCard
      title={t("dodo.title")}
      description={t("dodo.description")}
      headerExtra={
        config && (
          <Badge color={config.configured ? "green" : "gray"} variant="soft">
            {config.configured ? t("dodo.configured") : t("dodo.notConfigured")}
          </Badge>
        )
      }
    >
      {loading && (
        <div className="flex items-center gap-2 px-1 py-4 text-white/60">
          <Spinner size="2" />
        </div>
      )}

      {!loading && loadError && (
        <Callout.Root color="red" variant="soft">
          <Callout.Icon>
            <WarningOctagonIcon size={16} weight="fill" />
          </Callout.Icon>
          <Callout.Text>{loadError}</Callout.Text>
        </Callout.Root>
      )}

      {!loading && !loadError && config && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-6">
            <label className="flex items-center gap-2.5 text-sm text-white/85">
              <Switch checked={enabled} onCheckedChange={setEnabled} />
              {t("dodo.enabled")}
            </label>
            <label className="flex items-center gap-2.5 text-sm text-white/85">
              <Switch checked={testMode} onCheckedChange={setTestMode} />
              {t("dodo.testMode")}
            </label>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <span className="text-xs text-white/65">
                {t("dodo.apiKey")}
                {config.hasApiKey ? ` (${t("dodo.configured")})` : ""}
              </span>
              <TextField.Root
                type="password"
                size="2"
                placeholder={t("dodo.apiKeyPlaceholder")}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-xs text-white/65">
                {t("dodo.webhookSecret")}
                {config.hasWebhookSecret ? ` (${t("dodo.configured")})` : ""}
              </span>
              <TextField.Root
                type="password"
                size="2"
                placeholder={t("dodo.webhookSecretPlaceholder")}
                value={webhookSecret}
                onChange={(e) => setWebhookSecret(e.target.value)}
              />
            </div>
          </div>

          {config.lastError && (
            <Callout.Root color="amber" variant="soft">
              <Callout.Icon>
                <WarningOctagonIcon size={15} weight="fill" />
              </Callout.Icon>
              <Callout.Text>{config.lastError}</Callout.Text>
            </Callout.Root>
          )}

          {config.webhookUrl && (
            <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
              <div className="text-xs font-medium text-white/75">
                {t("dodo.webhookUrl")}
              </div>
              <div className="mt-1.5 flex items-center gap-2">
                <code className="min-w-0 flex-1 overflow-x-auto rounded-lg bg-black/35 px-2.5 py-1.5 text-xs text-emerald-300">
                  {config.webhookUrl}
                </code>
                <Button
                  size="1"
                  variant="soft"
                  color="gray"
                  onClick={() => void handleCopyWebhook()}
                >
                  <CopyIcon size={14} />
                  {t("dodo.copy")}
                </Button>
              </div>
              <div className="mt-1.5 text-[11.5px] text-white/45">
                {t("dodo.webhookUrlHint")}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="2"
                variant="soft"
                color="green"
                onClick={() => void handleSave()}
                disabled={saving}
              >
                {saving ? <Spinner size="1" /> : <CheckCircleIcon size={15} />}
                {t("dodo.save")}
              </Button>
              {config.configured && (
                <Button
                  size="2"
                  variant="soft"
                  color="blue"
                  onClick={() => void handleTest()}
                  disabled={testing}
                >
                  {testing ? <Spinner size="1" /> : <PlugsConnectedIcon size={15} />}
                  {t("dodo.test")}
                </Button>
              )}
            </div>
            {config.configured && (
              <Button
                size="2"
                variant="soft"
                color="red"
                onClick={() => void handleDelete()}
                disabled={deleting}
              >
                {deleting ? <Spinner size="1" /> : <TrashIcon size={15} />}
                {t("dodo.delete")}
              </Button>
            )}
          </div>
        </div>
      )}
    </SectionCard>
  );
}
