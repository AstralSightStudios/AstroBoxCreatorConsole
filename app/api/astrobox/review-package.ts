import { getAstroboxServerUrl } from "~/config/abserver";
import { getAstroboxToken } from "~/logic/account/store";

export interface PackageScope {
  pr: number;
  sha: string;
  canReadPackage: boolean;
}

export function packageTarget(
  scope: PackageScope,
  resourceId: string,
  file: string,
  kind: "正式包" | "试用包",
  hash: string,
) {
  if (!scope.canReadPackage) throw new Error("普通审核及以上可获取解密包体");
  const token = getAstroboxToken();
  if (!token) throw new Error("请先登录 AstroBox");
  const query = new URLSearchParams({
    sha: scope.sha,
    resourceId,
    file,
    hash,
    kind: kind === "试用包" ? "trial" : "full",
  });
  return {
    url: `${getAstroboxServerUrl()}/reviewer/pulls/${scope.pr}/package?${query}`,
    headers: { "X-AstroBox-Token": token },
  };
}

export function adminPackageTarget(input: {
  resourceId: string;
  repoOwner: string;
  repoName: string;
  ref: string;
  file: string;
  hash: string;
}) {
  const token = getAstroboxToken();
  if (!token) throw new Error("请先登录 AstroBox");
  const query = new URLSearchParams({
    resourceId: input.resourceId,
    repoOwner: input.repoOwner,
    repoName: input.repoName,
    ref: input.ref,
    file: input.file,
    hash: input.hash,
  });
  return {
    url: `${getAstroboxServerUrl()}/admin/review/package?${query}`,
    headers: { "X-AstroBox-Token": token },
  };
}

export async function fetchReviewPackage(target: ReturnType<typeof packageTarget>) {
  const response = await fetch(target.url, {
    headers: target.headers,
    redirect: "error",
    cache: "no-store",
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new Error(data?.message || `包体读取失败（HTTP ${response.status}），请刷新投稿`);
  }
  if (!response.headers.get("content-type")?.startsWith("application/octet-stream")) {
    throw new Error("审核包体响应格式异常");
  }
  return new Uint8Array(await response.arrayBuffer());
}
