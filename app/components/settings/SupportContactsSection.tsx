import { useEffect, useState } from "react";
import {
  Badge,
  Button,
  Callout,
  Select,
  Spinner,
  TextField,
} from "~/components/ScaleAwareThemes";
import {
  CheckCircleIcon,
  PlusIcon,
  TrashIcon,
  WarningIcon,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import {
  getMySupportContacts,
  hasInternationalSupportContact,
  INTERNATIONAL_CONTACT_TYPES,
  updateMySupportContacts,
  type SupportContactItem,
  type SupportContactType,
} from "~/api/astrobox/profile";
import { useCcI18n } from "~/i18n/core";
import { SectionCard } from "~/routes/resource/publish/components/shared";

const CONTACT_TYPES: readonly SupportContactType[] = [
  "discord",
  "email",
  "x",
  "telegram",
  "whatsapp",
  "website",
  "qq",
  "wechat",
];

export default function SupportContactsSection() {
  const { t } = useCcI18n();
  const [contacts, setContacts] = useState<SupportContactItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setLoadError("");
    getMySupportContacts()
      .then((res) => {
        if (!alive) return;
        setContacts(Array.isArray(res.contacts) ? res.contacts : []);
      })
      .catch((err) => {
        if (!alive) return;
        setLoadError((err as Error)?.message || "Unknown error");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const hasGlobal = hasInternationalSupportContact(contacts);

  const handleAdd = () => {
    setContacts((prev) => [
      ...prev,
      { type: "discord", value: "", label: "" },
    ]);
  };

  const handleUpdate = (
    index: number,
    patch: Partial<SupportContactItem>,
  ) => {
    setContacts((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)),
    );
  };

  const handleRemove = (index: number) => {
    setContacts((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleSave = async () => {
    const cleaned = contacts
      .map((item) => ({
        type: item.type,
        value: item.value.trim(),
        ...(item.label?.trim() ? { label: item.label.trim() } : {}),
      }))
      .filter((item) => item.value.length > 0);

    setSaving(true);
    try {
      const res = await updateMySupportContacts(cleaned);
      setContacts(res.contacts);
      toast.success(t("contacts.saved"));
    } catch (err) {
      toast.error(
        t("contacts.saveError", {
          msg: (err as Error)?.message || "Unknown error",
        }),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <SectionCard
      title={t("contacts.title")}
      description={t("contacts.description")}
    >
      {loading && (
        <div className="flex items-center gap-2 px-1 py-3 text-white/60">
          <Spinner size="2" />
        </div>
      )}

      {!loading && loadError && (
        <Callout.Root color="red" variant="soft">
          <Callout.Icon>
            <WarningIcon size={16} />
          </Callout.Icon>
          <Callout.Text>
            {t("contacts.loadError", { msg: loadError })}
          </Callout.Text>
        </Callout.Root>
      )}

      {!loading && !loadError && (
        <div className="flex flex-col gap-3">
          <Callout.Root color={hasGlobal ? "green" : "amber"} variant="soft">
            <Callout.Icon>
              {hasGlobal ? (
                <CheckCircleIcon size={16} weight="fill" />
              ) : (
                <WarningIcon size={16} weight="fill" />
              )}
            </Callout.Icon>
            <Callout.Text>
              {hasGlobal ? t("contacts.statusOk") : t("contacts.statusMissing")}
            </Callout.Text>
          </Callout.Root>

          {contacts.length === 0 && (
            <div className="rounded-lg border border-dashed border-white/10 bg-black/20 px-4 py-5 text-center text-sm text-white/55">
              {t("contacts.empty")}
            </div>
          )}

          {contacts.map((item, index) => {
            const isGlobal = INTERNATIONAL_CONTACT_TYPES.includes(item.type);
            return (
              <div
                key={index}
                className="flex flex-col gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-3 sm:flex-row sm:items-center"
              >
                <div className="flex items-center gap-2">
                  <Select.Root
                    value={item.type}
                    onValueChange={(next) =>
                      handleUpdate(index, { type: next as SupportContactType })
                    }
                  >
                    <Select.Trigger className="w-36" />
                    <Select.Content>
                      {CONTACT_TYPES.map((ct) => (
                        <Select.Item key={ct} value={ct}>
                          {ct === "whatsapp" ? "WhatsApp" : t(`contacts.type.${ct}`)}
                        </Select.Item>
                      ))}
                    </Select.Content>
                  </Select.Root>
                  <Badge color={isGlobal ? "green" : "gray"} variant="soft">
                    {isGlobal
                      ? t("contacts.internationalBadge")
                      : t("contacts.cnOnlyBadge")}
                  </Badge>
                </div>

                <TextField.Root
                  size="2"
                  className="min-w-0 flex-1"
                  placeholder={item.type === "whatsapp" ? "+14155550123" : t("contacts.valuePlaceholder")}
                  value={item.value}
                  onChange={(e) =>
                    handleUpdate(index, { value: e.target.value })
                  }
                />

                <TextField.Root
                  size="2"
                  className="sm:w-36"
                  placeholder={t("contacts.labelPlaceholder")}
                  value={item.label ?? ""}
                  onChange={(e) =>
                    handleUpdate(index, { label: e.target.value })
                  }
                />

                <Button
                  size="2"
                  variant="ghost"
                  color="red"
                  onClick={() => handleRemove(index)}
                  aria-label="Remove contact"
                >
                  <TrashIcon size={15} />
                </Button>
              </div>
            );
          })}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <Button
              size="2"
              variant="soft"
              color="gray"
              onClick={handleAdd}
              disabled={contacts.length >= 10}
            >
              <PlusIcon size={15} />
              {t("contacts.add")}
            </Button>
            <Button
              size="2"
              variant="soft"
              color="green"
              onClick={() => void handleSave()}
              disabled={saving}
            >
              {saving ? (
                <>
                  <Spinner size="1" />
                  {t("contacts.saving")}
                </>
              ) : (
                t("contacts.save")
              )}
            </Button>
          </div>
        </div>
      )}
    </SectionCard>
  );
}
