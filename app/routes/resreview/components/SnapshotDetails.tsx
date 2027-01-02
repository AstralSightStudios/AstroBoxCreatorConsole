import type { CatalogEntry } from "~/logic/publish/catalog";
import type { ManifestV2 } from "~/logic/publish/manifest-loader";
import { useCcI18n } from "~/i18n/core";
import { diffCatalogEntries } from "../catalog-diff";
import { buildResourceRawUrl } from "../utils";
import { ProxiedImage } from "./ProxiedMedia";
import { RepoFileChanges } from "./RepoFileChanges";

type Field = { path: string; before?: string; after?: string };
type Version = { entry?: CatalogEntry; manifest?: ManifestV2 };

// 递归比较 JSON 中的实际字段，保留空值、数组顺序、未知扩展以及增删的设备。
export function manifestChanges(before: unknown, after: unknown) {
  const fields: Field[] = [];
  function visit(path: string, a: unknown, b: unknown, depth: number) {
    if (Object.is(a, b)) return;
    const left = a !== null && typeof a === "object" ? a : undefined;
    const right = b !== null && typeof b === "object" ? b : undefined;
    if (depth < 32 && (left || right) && (left || a === undefined) && (right || b === undefined)
      && (!left || !right || Array.isArray(left) === Array.isArray(right))) {
      const keys = new Set([...Object.keys(left ?? {}), ...Object.keys(right ?? {})]);
      if (keys.size || (left && right)) {
        const get = (obj: object | undefined, key: string) =>
          obj && Object.hasOwn(obj, key) ? (obj as Record<string, unknown>)[key] : undefined;
        for (const key of keys) {
          const next = Array.isArray(left ?? right) ? path + "[" + key + "]"
            : /^[\w-]+$/.test(key) ? (path ? path + "." : "") + key : path + "[" + JSON.stringify(key) + "]";
          visit(next, get(left, key), get(right, key), depth + 1);
        }
        return;
      }
    }
    const format = (value: unknown) => typeof value === "string" && value.trim() ? value : JSON.stringify(value);
    fields.push({ path, before: format(a), after: format(b) });
  }
  visit("", before, after, 0);
  return fields;
}

function FieldList({ title, fields }: { title: string; fields: Field[] }) {
  const { t } = useCcI18n();
  return (
    <section className="rounded-lg border border-white/10 bg-white/[0.03] px-3 text-xs">
      <h4 className="flex items-center justify-between py-2.5 font-medium text-white/90">
        {title} · {fields.length}
      </h4>
      {!!fields.length && <div className="grid grid-cols-2 gap-x-3 pb-2">
        <span className="text-rose-200">{t("上一版")}</span>
        <span className="text-emerald-200">{t("本次提交")}</span>
      </div>}
      {fields.map(({ path, before, after }) => (
        <div key={path} className="grid grid-cols-2 gap-x-3 gap-y-1 border-t border-white/10 py-2">
          <div className="col-span-2 break-all text-white/60">{path}</div>
          <span className="whitespace-pre-wrap break-all text-rose-200">{before ?? "—"}</span>
          <span className="whitespace-pre-wrap break-all text-emerald-200">{after ?? "—"}</span>
        </div>
      ))}
    </section>
  );
}

function AssetStrip({ version }: { version: Version }) {
  const { t } = useCcI18n();
  const { entry, manifest } = version;
  if (!entry?.repo_commit_hash) return <div />;
  const item = manifest?.item;
  const paths = [item?.icon || entry.icon, ...(Array.isArray(item?.preview) ? item.preview : [])];
  return (
    <div className="flex min-w-0 gap-1.5 overflow-x-auto">
      {paths.map((path, index) => typeof path === "string" && path.trim() && (
        <ProxiedImage key={index} rawUrl={buildResourceRawUrl(entry, entry.repo_commit_hash, path)}
          filename={index ? t("预览图") + " " + index : t("图标")} className="h-20 max-w-full shrink-0 object-contain" />
      ))}
    </div>
  );
}

export function SnapshotDetails({ before, after, mode, fieldNames }: {
  before: Version;
  after: Version;
  mode: "create" | "edit" | "delete";
  fieldNames: Record<keyof CatalogEntry, string>;
}) {
  const { t } = useCcI18n();
  const old = before.entry;
  const next = after.entry;
  const complete = mode !== "edit" || (!!old && !!next);
  const catalog = next ? diffCatalogEntries(old, next) : old ? diffCatalogEntries(undefined, old) : [];
  const hasManifest = (!old || before.manifest) && (!next || after.manifest);
  const sameRepo = old && next && old.repo_owner === next.repo_owner && old.repo_name === next.repo_name;
  const compare = sameRepo && !!old.repo_commit_hash && !!next.repo_commit_hash;
  const versions = compare ? [after] : [before, after].filter(v => v.entry?.repo_commit_hash);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <AssetStrip version={before} />
        <AssetStrip version={after} />
      </div>
      {complete && <FieldList title={t("目录变更")} fields={catalog.map(({ field, oldValue, newValue }) => {
        const display = (value: string) => value || (field === "paid_type" ? t("免费") : "—");
        return { path: t(fieldNames[field]), before: old ? display(next ? oldValue : newValue) : undefined,
          after: next ? display(newValue) : undefined };
      })} />}
      {complete && hasManifest && (
        <FieldList title={t("清单变更")} fields={manifestChanges(before.manifest, after.manifest)} />
      )}
      {versions.map(({ entry, manifest }, index) => entry && (
        <section key={index} className="space-y-2">
          <h4 className="break-all text-xs font-medium text-white/80">
            {compare ? t("资源仓库改动") : (entry === old ? t("上一版文件") : t("本次提交文件"))}
            <span className="ml-2 text-white/50">{entry.repo_owner}/{entry.repo_name} · {entry.repo_commit_hash.slice(0, 7)}</span>
          </h4>
          {compare && old.repo_commit_hash === entry.repo_commit_hash
            ? <p className="text-xs text-white/50">{t("无文件变更")}</p>
            : <RepoFileChanges owner={entry.repo_owner} repo={entry.repo_name} commitHash={entry.repo_commit_hash}
                baseCommitHash={compare ? old.repo_commit_hash : undefined} manifest={manifest}
                isNew={!compare} defaultExpanded={false} />}
        </section>
      ))}
    </div>
  );
}
