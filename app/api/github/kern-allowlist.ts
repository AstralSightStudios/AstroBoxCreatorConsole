import { githubFetch } from "~/logic/publish/github-actions";

const url = "https://api.github.com/repos/KernGameStudio/KernSponsor/contents/allowlist.json?ref=main";
type KernEntry = { status: "active" | "revoked"; Astrobox?: boolean };

export function parseKernAllowlist(value: unknown): ReadonlyMap<string, KernEntry> {
  const data = value as { schema?: unknown; updated_at?: unknown; apps?: unknown } | null;
  if (data?.schema !== 1 || typeof data.updated_at !== "string" ||
      !Number.isFinite(Date.parse(data.updated_at)) || !Array.isArray(data.apps)) {
    throw new Error("Kern 白名单格式无效");
  }
  const entries = new Map<string, KernEntry>();
  for (const item of data.apps) {
    const name = item?.package;
    if (typeof name !== "string" || name.length > 255 ||
        !/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/.test(name) ||
        entries.has(name) || (item.status !== "active" && item.status !== "revoked") ||
        (item.Astrobox !== undefined && typeof item.Astrobox !== "boolean")) {
      throw new Error("Kern 白名单存在无效或重复记录");
    }
    entries.set(name, { status: item.status, Astrobox: item.Astrobox });
  }
  return entries;
}

/** 固定读取官方仓库，不向 GitHub 发送投稿包名、包体或审核凭据。 */
export async function fetchKernAllowlist() {
  const data = await githubFetch<unknown>(url, {
    headers: { Accept: "application/vnd.github.raw+json" },
    redirect: "error",
    cache: "no-store",
  }, { timeoutMs: 15000, retries: 1 });
  return parseKernAllowlist(data);
}
