import { Badge } from "@radix-ui/themes";
import { useCcI18n } from "~/i18n/core";

export function PullRequestTitle({ title }: { title: string }) {
  const { t } = useCcI18n();
  const match = /^\[ABCC\]\s*(Add(?: new)?|Update|Delete)\s+resource\s*[:：]\s*(.+)$/i.exec(title);
  if (!match) return <>{title}</>;
  const action = match[1].toLowerCase();
  const add = action.startsWith("add");
  const remove = action === "delete";
  return (
    <>
      <Badge color={add ? "green" : remove ? "red" : "blue"} variant="solid" size="1" className="align-middle font-bold">
        {add ? t("新增") : remove ? t("删除") : t("更新")}
      </Badge>{" "}
      {match[2]}
    </>
  );
}
