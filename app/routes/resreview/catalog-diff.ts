import {
  CATALOG_CSV_COLUMNS,
  normalizeCatalogEntryForCsv,
  parseCatalogCsv,
  type CatalogEntry,
} from "~/logic/publish/catalog";

const CATALOG_CSV_HEADER = CATALOG_CSV_COLUMNS.join(",");

export type CatalogField = keyof CatalogEntry;

/**
 * 以分号分隔、适合用胶囊（tag 样式）展示的列表型字段。
 * tags / device_vendors / devices 在目录里都是 `;` 连接。
 */
export const CATALOG_LIST_FIELDS: ReadonlySet<CatalogField> = new Set<CatalogField>([
  "tags",
  "device_vendors",
  "devices",
]);

/** 目录 CSV 的全部字段，按写入顺序排列，即横向表格的列顺序。 */
export const CATALOG_FIELDS: readonly CatalogField[] = CATALOG_CSV_COLUMNS;

/** 审核预览只保留发生变化的列，顺序仍与目录 CSV 完全一致。 */
export function changedCatalogFields(
  changed: ReadonlySet<CatalogField>,
): CatalogField[] {
  return CATALOG_FIELDS.filter((field) => changed.has(field));
}

export interface CatalogFieldChange {
  /** 目录 CSV 的原始字段名，直接作为表格行头展示。 */
  field: CatalogField;
  oldValue: string;
  newValue: string;
}

export type CatalogRowMode = "create" | "edit" | "delete";

/** 按目录列顺序把 `;` 分隔的字段值拆成去空 token。 */
export function splitSemicolonTokens(value: string): string[] {
  return value
    .split(";")
    .map((token) => token.trim())
    .filter(Boolean);
}

export interface CatalogCsvFieldDiff {
  resourceId: string;
  field: CatalogField;
  oldValue: string;
  newValue: string;
}

function parseCatalogPatchRow(raw: string): CatalogEntry | undefined {
  const row = raw.trim();
  if (!row || row === CATALOG_CSV_HEADER) return undefined;
  try {
    return parseCatalogCsv(`${CATALOG_CSV_HEADER}\n${row}`)[0];
  } catch {
    return undefined;
  }
}

/**
 * 把资源目录 CSV 的 GitHub patch 归纳成字段级差异。
 *
 * 审核页不再原样铺开一整条 12 列 CSV：单删单增的行直接逐列比较；批量修改
 * 按资源 ID 配对，找不到原行的新增或找不到新行的删除分别按新增/删除处理。
 * 非标准 CSV 返回 null，由调用方回退原始 diff。
 */
export function parseCatalogCsvPatch(
  patch: string,
): CatalogCsvFieldDiff[] | null {
  const removed: string[] = [];
  const added: string[] = [];
  for (const line of patch.split(/\r?\n/)) {
    if (line.startsWith("---") || line.startsWith("+++")) continue;
    if (line.startsWith("-")) {
      const row = line.slice(1);
      if (row.trim() !== CATALOG_CSV_HEADER) removed.push(row);
    } else if (line.startsWith("+")) {
      const row = line.slice(1);
      if (row.trim() !== CATALOG_CSV_HEADER) added.push(row);
    }
  }
  if (removed.length + added.length === 0) return null;
  const removedEntries = removed.map(parseCatalogPatchRow);
  const addedEntries = added.map(parseCatalogPatchRow);
  if (
    removedEntries.some((entry) => !entry) ||
    addedEntries.some((entry) => !entry)
  ) {
    return null;
  }

  const result: CatalogCsvFieldDiff[] = [];
  const append = (
    resourceId: string,
    changes: Array<{ field: CatalogField; oldValue: string; newValue: string }>,
  ) => {
    for (const change of changes) {
      result.push({ resourceId, ...change });
    }
  };
  const oldRows = removedEntries.filter((entry): entry is CatalogEntry => Boolean(entry));
  const newRows = addedEntries.filter((entry): entry is CatalogEntry => Boolean(entry));

  // 单删单增最常见（同一行被替换）。即使改了 id，也按一次行替换直接逐列比较。
  if (oldRows.length === 1 && newRows.length === 1) {
    append(
      newRows[0]!.id || oldRows[0]!.id,
      diffCatalogEntries(oldRows[0], newRows[0]!),
    );
    return result;
  }

  const oldById = new Map(oldRows.map((entry) => [entry.id, entry]));
  const matched = new Set<string>();
  for (const next of newRows) {
    const base = oldById.get(next.id);
    if (base) matched.add(next.id);
    append(next.id, diffCatalogEntries(base, next));
  }
  for (const base of oldRows) {
    if (matched.has(base.id)) continue;
    append(
      base.id,
      changedCatalogFields(
        new Set(diffCatalogEntries(undefined, base).map((change) => change.field)),
      ).map((field) => ({ field, oldValue: base[field] ?? "", newValue: "" })),
    );
  }
  return result;
}

/**
 * 逐字段比较目录行。`base` 缺省表示新增资源，此时所有非空字段都算「新增」。
 * 比较前统一走 `normalizeCatalogEntryForCsv`，避免 `paid_type: "free"` 与空串
 * 这类等价写法被误判成字段变化。
 */
export function diffCatalogEntries(
  base: CatalogEntry | undefined,
  next: CatalogEntry,
): CatalogFieldChange[] {
  const normalizedNext = normalizeCatalogEntryForCsv(next);
  const normalizedBase = base ? normalizeCatalogEntryForCsv(base) : undefined;

  const changes: CatalogFieldChange[] = [];
  for (const field of CATALOG_CSV_COLUMNS) {
    const oldValue = normalizedBase?.[field] ?? "";
    const newValue = normalizedNext[field] ?? "";
    if (oldValue === newValue) continue;
    changes.push({ field, oldValue, newValue });
  }
  return changes;
}
