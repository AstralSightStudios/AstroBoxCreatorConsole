import { useCcI18n } from "~/i18n/core";
import type { AuthorResourceInfo } from "../utils/paid-ratio";

export function AuthorResourceList({ resources }: { resources: AuthorResourceInfo[] }) {
  const { t } = useCcI18n();
  return (
    <ul className="mt-2 flex flex-col gap-1">
      {resources.map((res) => (
        <li key={res.id} className="flex flex-wrap items-center gap-x-2 text-xs">
          <span className={res.paidKind === "paid" ? "text-amber-400" : "text-emerald-400"}>
            {res.paidKind === "paid" ? t("付费") : t("免费")}
          </span>
          <bdi className="break-all text-white/70">{res.name}</bdi>
          <bdi className="break-all text-white/35">{res.id}</bdi>
        </li>
      ))}
    </ul>
  );
}
