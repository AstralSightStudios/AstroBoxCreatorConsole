import { Badge } from "@radix-ui/themes";

export function PullRequestTitle({ title }: { title: string }) {
  const prefix = /^(\[ABCC\])(\s+)(Add|Update)\b/i.exec(title);
  if (!prefix) return <>{title}</>;

  const [matched, label, space, action] = prefix;
  const color = action.toLowerCase() === "add" ? "green" : "blue";
  return (
    <>
      <Badge color={color} variant="solid" size="1" className="align-middle font-bold">
        {label}
      </Badge>
      {space}<strong>{action}</strong>{title.slice(matched.length)}
    </>
  );
}
