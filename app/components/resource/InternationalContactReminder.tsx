import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { Button, Callout } from "~/components/ScaleAwareThemes";
import { WarningIcon } from "@phosphor-icons/react";
import { getMySupportContacts } from "~/api/astrobox/profile";
import { useCcI18n } from "~/i18n/core";

export function InternationalContactReminder() {
  const { t } = useCcI18n();
  const navigate = useNavigate();
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let alive = true;
    getMySupportContacts()
      .then((res) => {
        if (alive) setMissing(!res.hasInternationalContact);
      })
      .catch(() => {
        /* non-blocking reminder */
      });
    return () => {
      alive = false;
    };
  }, []);

  if (!missing) return null;

  return (
    <Callout.Root color="amber" variant="soft">
      <Callout.Icon>
        <WarningIcon size={16} weight="fill" />
      </Callout.Icon>
      <div className="flex flex-1 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-medium">{t("contacts.reminder.title")}</div>
          <div className="mt-0.5 text-xs opacity-85">{t("contacts.reminder.desc")}</div>
        </div>
        <Button
          size="1"
          variant="soft"
          color="amber"
          onClick={() => navigate("/settings#support-contacts")}
        >
          {t("contacts.reminder.action")}
        </Button>
      </div>
    </Callout.Root>
  );
}
