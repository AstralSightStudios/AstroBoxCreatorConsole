export const MAX_SERIES_MEMBERS = 24;

export function seriesMemberError(hostId: string, ids: readonly string[], draft = false): string | null {
  if ((!draft && ids.length < 2) || ids.length > MAX_SERIES_MEMBERS) {
    return "系列必须绑定 2 至 24 个子型号。";
  }
  const seen = new Set<string>();
  for (const raw of ids) {
    const key = raw.trim().toLowerCase();
    if (!key) return "子型号资源 ID 不能为空。";
    if (key === hostId.trim().toLowerCase()) return "系列不能绑定自身。";
    if (seen.has(key)) return "同一子型号只能绑定一次。";
    seen.add(key);
  }
  return null;
}

export function seriesDependencies(ids?: string[]) {
  if (!ids?.length) return [];
  const error = seriesMemberError("", ids);
  if (error) throw new Error(error);
  return ids.map(id => id.trim());
}

export function sameSeriesMembers(ids: string[], dependencies: string[]) {
  if (seriesMemberError("", ids) || seriesMemberError("", dependencies)) return false;
  const expected = new Set(dependencies);
  return ids.length === expected.size && ids.every(id => expected.has(id));
}
