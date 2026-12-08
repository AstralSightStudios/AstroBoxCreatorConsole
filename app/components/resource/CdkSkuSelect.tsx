import { Select, TextField } from "~/components/ScaleAwareThemes";
import { useCcI18n } from "~/i18n/core";

const UNIVERSAL = "__cdk_universal__";
const MANUAL = "__cdk_manual__";

export function CdkSkuSelect({
  id,
  deviceId,
  onDeviceChange,
  devices,
  names,
  disabled,
  container,
}: {
  id: string;
  deviceId: string | undefined;
  onDeviceChange: (deviceId: string | undefined) => void;
  devices: string[];
  names?: ReadonlyMap<string, string>;
  disabled?: boolean;
  container?: HTMLElement | null;
}) {
  const { t } = useCcI18n();
  const hasCatalogDevices = devices.length > 0;
  const value = deviceId === undefined ? UNIVERSAL : hasCatalogDevices ? deviceId : MANUAL;

  return (
    <>
      <Select.Root
        value={value}
        onValueChange={(selection) => {
          onDeviceChange(selection === UNIVERSAL ? undefined : selection === MANUAL ? "" : selection);
        }}
        disabled={disabled}
      >
        <Select.Trigger id={id} className="w-full" placeholder={t("选择设备")} />
        <Select.Content position="popper" container={container}>
          <Select.Item value={UNIVERSAL}>{t("通用 CDK（兑换时选择款式）")}</Select.Item>
          {devices.map((device) => (
            <Select.Item key={device} value={device}>{names?.get(device) || device}</Select.Item>
          ))}
          {!hasCatalogDevices && <Select.Item value={MANUAL}>{t("设备 ID")}</Select.Item>}
        </Select.Content>
      </Select.Root>
      {!hasCatalogDevices && deviceId !== undefined && (
        <TextField.Root
          aria-label={t("设备 ID")}
          placeholder={t("设备 ID")}
          value={deviceId}
          onChange={(event) => onDeviceChange(event.target.value)}
          disabled={disabled}
        />
      )}
    </>
  );
}
