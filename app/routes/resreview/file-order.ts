const MANIFEST_FILE_NAME = "manifest_v2.json";

function isManifestPath(path: string): boolean {
  return (
    path.split(/[\\/]/).pop()?.toLowerCase() ===
    MANIFEST_FILE_NAME.toLowerCase()
  );
}

/**
 * 审核页文件展示顺序：manifest_v2.json 永远排第一，其余文件保持 GitHub
 * 返回的稳定顺序。修改 manifest 是审核入口，不能埋在大批资源文件之后。
 */
export function orderReviewPaths(paths: readonly string[]): string[] {
  return [...paths].sort(
    (left, right) => Number(isManifestPath(right)) - Number(isManifestPath(left)),
  );
}

export function orderReviewFiles<T extends { filename: string }>(
  files: readonly T[],
): T[] {
  const ranks = new Map(
    orderReviewPaths(files.map((file) => file.filename)).map((path, index) => [
      path,
      index,
    ]),
  );
  return [...files].sort(
    (left, right) =>
      (ranks.get(left.filename) ?? 0) - (ranks.get(right.filename) ?? 0),
  );
}
