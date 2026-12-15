import { ShieldCheckIcon } from "@phosphor-icons/react";
import { Button, TextField } from "~/components/ScaleAwareThemes";
import { useCcI18n } from "~/i18n/core";
import {
  decryptLimitInputs,
  isValidDecryptLimit,
  limitDimensions,
  limitPeriods,
  type DecryptLimitInputs,
} from "~/logic/publish/decrypt-limits";

interface Props {
  scope: "external" | "afd";
  value: DecryptLimitInputs;
  onChange: (value: DecryptLimitInputs) => void;
  disabled?: boolean;
}

export function DecryptLimitFields({ scope, value, onChange, disabled }: Props) {
  const { t } = useCcI18n();
  const inputs = limitDimensions.flatMap(dimension => Object.values(value[dimension]));
  const invalid = inputs.some(input => !isValidDecryptLimit(input));

  return (
    <fieldset disabled={disabled} className="grid min-w-0 gap-3 rounded-xl border border-white/10 bg-black/15 p-3">
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-sm font-medium">
            <ShieldCheckIcon size={16} className="text-indigo-300" />
            {t("decryptLimits.title")}
          </span>
          <Button type="button" size="1" variant="ghost" color="gray"
            disabled={disabled || !inputs.some(Boolean)} onClick={() => onChange(decryptLimitInputs())}>
            {t("decryptLimits.clear")}
          </Button>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-white/60">{t(`decryptLimits.${scope}`)}</p>
      </div>
      {limitDimensions.map(dimension => (
        <div key={dimension}>
          <p className="mb-1.5 text-xs font-medium text-white/85">{t(`decryptLimits.${dimension}`)}</p>
          <div className="grid grid-cols-3 gap-2">
            {limitPeriods.map(period => {
              const input = value[dimension][period];
              const valid = isValidDecryptLimit(input);
              const periodLabel = t(`decryptLimits.${period}`);
              return (
                <label key={period} className="grid min-w-0 gap-1">
                  <span className="text-xs text-white/55">{periodLabel}</span>
                  <TextField.Root
                    size="2"
                    radius="large"
                    inputMode="numeric"
                    autoComplete="off"
                    aria-label={`${t(`decryptLimits.${dimension}`)} · ${periodLabel}`}
                    aria-invalid={!valid}
                    className={valid ? "min-w-0" : "min-w-0 !border-red-400/70"}
                    placeholder={t("decryptLimits.unlimited")}
                    value={input}
                    onChange={event => onChange({
                      ...value,
                      [dimension]: { ...value[dimension], [period]: event.target.value },
                    })}
                  />
                </label>
              );
            })}
          </div>
        </div>
      ))}
      {invalid && <p role="alert" className="text-xs text-red-300">{t("decryptLimits.invalid")}</p>}
      <p className="text-xs leading-relaxed text-white/55">{t("decryptLimits.help")}</p>
    </fieldset>
  );
}
