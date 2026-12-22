import { sandbox } from "~/config/sandbox";
import type { CatalogEntry } from "~/logic/publish/catalog";
import { sendApiRequest } from "./request";

export function sandboxCatalog() {
    if (!sandbox) throw new Error("请先进入测试环境");
    return sendApiRequest<{
        csv: string;
        devices: Record<string, Record<string, { id: string; name: string }>>;
    }>("/official-v2/catalog", "GET");
}

export function publishSandbox(entry: CatalogEntry, previous?: CatalogEntry, members?: string[], remove = false) {
    if (!sandbox) throw new Error("请先进入测试环境");
    return sendApiRequest<{ ok: boolean }>("/official-v2/publish", "POST", undefined, {
        entry, originalId: previous?.id, previousCommit: previous?.repo_commit_hash, members, remove,
    });
}

// Check before creating a public repository. The server checks the binding
// again at publication, along with the pinned manifest and previous revision.
export async function checkSandboxPublisher(login: string) {
    if (!sandbox) throw new Error("请先进入测试环境");
    const owner = await sendApiRequest<{ login: string }>("/official-v2/publisher", "GET");
    if (!login || owner.login.toLowerCase() !== login.toLowerCase()) {
        throw new Error("请使用当前 AstroBox 账号绑定的 GitHub 账号上传测试资源。");
    }
}
