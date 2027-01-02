import { EnvelopeSimpleIcon, PackageIcon } from "@phosphor-icons/react";

export default function InboxIcon({ read, creator }: { read: boolean; creator: boolean }) {
  const Icon = creator ? PackageIcon : EnvelopeSimpleIcon;
  return (
    <Icon
      size={22}
      weight="fill"
      className={read ? "opacity-40" : "opacity-80"}
    />
  );
}
