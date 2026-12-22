import { sandbox } from "~/config/sandbox";
import { PUBLISH_CONFIG } from "~/config/publish";
import { loadAccountState } from "../account/store";
import type { RepoInfo } from "./github-actions";
import {
    ensureBase64,
    githubFetch,
    createPullRequest,
    isGithubStatus,
} from "./github-actions";
import { syncForkDefaultBranch } from "./fork";

export interface CatalogEntry {
    id: string;
    name: string;
    restype: string;
    repo_owner: string;
    repo_name: string;
    repo_commit_hash: string;
    icon: string;
    cover: string;
    tags: string;
    device_vendors: string;
    devices: string;
    paid_type: string;
}

export type CatalogWriteIntent =
    | { mode: "create" }
    | { mode: "edit"; originalId: string };

export interface CatalogUpdateRequest {
    repoInfo: RepoInfo & { commitSha: string };
    iconPath: string;
    coverPath: string;
    tags: string[];
    devices: Array<{ id: string; vendor?: string }>;
    itemId: string;
    itemName: string;
    restype: string;
    paidType?: string;
    intent: CatalogWriteIntent;
    /** 系列合集依赖的子资源 ID 列表；全部过审入库后系列才会自动上架。 */
    dependsOnResources?: string[];
}

export const CATALOG_CSV_COLUMNS = [
    "id",
    "name",
    "restype",
    "repo_owner",
    "repo_name",
    "repo_commit_hash",
    "icon",
    "cover",
    "tags",
    "device_vendors",
    "devices",
    "paid_type",
] as const satisfies ReadonlyArray<keyof CatalogEntry>;

export const CATALOG_CSV_HEADER = CATALOG_CSV_COLUMNS.join(",");
const CSV_STRUCTURAL_CHAR_PATTERN = /[,\r\n\0]/;

export function normalizeCatalogPaidType(paidType?: string) {
    const normalized = paidType?.trim() ?? "";
    return normalized.toLowerCase() === "free" ? "" : normalized;
}

export function normalizeCatalogEntryForCsv(entry: CatalogEntry): CatalogEntry {
    return {
        ...entry,
        paid_type: normalizeCatalogPaidType(entry.paid_type),
    };
}

export function validateCatalogEntryForCsv(entry: CatalogEntry) {
    for (const column of CATALOG_CSV_COLUMNS) {
        const value = entry[column];
        if (typeof value !== "string") {
            throw new Error(`CSV 字段 ${column} 必须是字符串，无法写入目录。`);
        }
        if (CSV_STRUCTURAL_CHAR_PATTERN.test(value)) {
            throw new Error(
                `CSV 字段 ${column} 不能包含逗号、换行或 NUL 字符，否则会破坏目录结构。请修改后重试。`,
            );
        }
    }
}

export function serializeCatalogEntry(entry: CatalogEntry) {
    const normalizedEntry = normalizeCatalogEntryForCsv(entry);
    validateCatalogEntryForCsv(normalizedEntry);
    return CATALOG_CSV_COLUMNS.map((column) => normalizedEntry[column]).join(",");
}

export function decodeCatalogContent(encoded?: string) {
    if (!encoded) return "";
    return new TextDecoder().decode(
        Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)),
    );
}

export function parseCatalogCsv(csv: string): CatalogEntry[] {
    const rows = csv
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    if (rows.length === 0) return [];
    const dataRows = rows.slice(1);
    const entries: CatalogEntry[] = [];
    for (const row of dataRows) {
        const cols = row.split(",");
        if (cols.length < 12) continue;
        entries.push({
            id: cols[0],
            name: cols[1],
            restype: cols[2],
            repo_owner: cols[3],
            repo_name: cols[4],
            repo_commit_hash: cols[5],
            icon: cols[6],
            cover: cols[7],
            tags: cols[8],
            device_vendors: cols[9],
            devices: cols[10],
            paid_type: cols[11] ?? "",
        });
    }
    return entries;
}

function getGithubTokenOrThrow() {
    const token = loadAccountState().github?.token;
    if (!token) {
        throw new Error("未登录 GitHub，无法更新目录文件。");
    }
    return token;
}

function sleep(ms: number) {
    return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

/**
 * POST /forks 返回 202，fork 是异步创建的。轮询默认分支的 ref，
 * 直到 fork 真正可用，避免紧接着的建分支/读文件撞上 404。
 */
async function waitForForkReady(
    token: string,
    owner: string,
    repo: string,
    branch: string,
) {
    for (let attempt = 0; attempt < 10; attempt++) {
        try {
            await getRefSha(token, owner, repo, `heads/${branch}`);
            return;
        } catch (error) {
            if (!isGithubStatus(error, 404, 409)) throw error;
        }
        await sleep(1500);
    }
    throw new Error(
        `Fork ${owner}/${repo} 创建后迟迟未就绪，请稍后重试。`,
    );
}

export async function getOrCreateFork(token: string, owner: string, repo: string) {
    const fork = await githubFetch<any>(
        `https://api.github.com/repos/${owner}/${repo}/forks`,
        {
            method: "POST",
            headers: {
                Authorization: `Bearer ${token}`,
                Accept: "application/vnd.github+json",
            },
        },
    );
    const forkOwner = fork.owner.login as string;
    const forkName = fork.name as string;
    const defaultBranch =
        (fork.default_branch as string | undefined) ||
        PUBLISH_CONFIG.defaultBranch;

    await waitForForkReady(token, forkOwner, forkName, defaultBranch);

    return {
        owner: forkOwner,
        name: forkName,
        default_branch: defaultBranch,
    };
}

export async function getRefSha(token: string, owner: string, repo: string, ref: string) {
    const data = await githubFetch<any>(
        `https://api.github.com/repos/${owner}/${repo}/git/ref/${ref}`,
        {
            headers: {
                Authorization: `Bearer ${token}`,
                Accept: "application/vnd.github+json",
            },
        },
    );
    return data.object.sha as string;
}

export async function createBranch(
    token: string,
    owner: string,
    repo: string,
    baseSha: string,
    branch: string,
) {
    return githubFetch<any>(`https://api.github.com/repos/${owner}/${repo}/git/refs`, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/vnd.github+json",
        },
        body: JSON.stringify({
            ref: `refs/heads/${branch}`,
            sha: baseSha,
        }),
    });
}

export async function getFileContent(
    token: string,
    owner: string,
    repo: string,
    path: string,
    ref: string,
) {
    return githubFetch<any>(
        `https://api.github.com/repos/${owner}/${repo}/contents/${encodeURIComponent(path)}?ref=${encodeURIComponent(ref)}`,
        {
            headers: {
                Authorization: `Bearer ${token}`,
                Accept: "application/vnd.github+json",
            },
        },
    );
}

/**
 * 读取仓库中任意大小文件的原始字节。
 *
 * contents API 对大于 1 MB 的文件直接报错，canopus 模块包普遍超过这个上限；
 * Git Data API 先按 ref 取整棵树定位 blob SHA，再取 blob（上限 100 MB）。
 */
export async function getRepoFileBytes(params: {
    token: string;
    owner: string;
    repo: string;
    path: string;
    ref: string;
}): Promise<Uint8Array> {
    const { token, owner, repo, path, ref } = params;
    const headers = {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
    };
    const tree = await githubFetch<{
        tree?: Array<{ path?: string; type?: string; sha?: string }>;
        truncated?: boolean;
    }>(
        `https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`,
        { headers },
    );
    const file = tree.tree?.find(
        (entry) => entry.type === "blob" && entry.path === path,
    );
    if (!file?.sha) {
        throw new Error(
            tree.truncated
                ? `仓库文件过多，无法定位包体 ${path}`
                : `仓库中找不到包体 ${path}`,
        );
    }
    const blob = await githubFetch<{ content?: string; encoding?: string }>(
        `https://api.github.com/repos/${owner}/${repo}/git/blobs/${file.sha}`,
        { headers },
    );
    if (blob.encoding !== "base64" || !blob.content) {
        throw new Error("无法读取仓库包体：GitHub 返回的内容格式异常");
    }
    const binary = atob(blob.content.replace(/\n/g, ""));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
}

export async function fetchCatalogEntries(options?: {
    token?: string;
    owner?: string;
    repo?: string;
    ref?: string;
    path?: string;
}) {
    const token = options?.token ?? getGithubTokenOrThrow();
    const owner = options?.owner ?? PUBLISH_CONFIG.upstreamRepoOwner;
    const repo = options?.repo ?? PUBLISH_CONFIG.upstreamRepoName;
    const ref = options?.ref ?? PUBLISH_CONFIG.defaultBranch;
    const path = options?.path ?? PUBLISH_CONFIG.catalogFilePath;

    if (sandbox) {
        const { sandboxCatalog } = await import("~/api/astrobox/sandbox");
        const { csv: csvContent } = await sandboxCatalog();
        return { entries: parseCatalogCsv(csvContent), csvContent, sha: undefined, owner, repo, ref };
    }
    const fileData = await getFileContent(token, owner, repo, path, ref);
    const csvContent = decodeCatalogContent(fileData.content);
    return {
        entries: parseCatalogCsv(csvContent),
        csvContent,
        sha: fileData.sha as string | undefined,
        owner,
        repo,
        ref,
    };
}

/**
 * 按资源 ID 在目录条目里查找已合入条目。
 *
 * ID 比较大小写不敏感，与提交协议（staging-submission）里的冲突检测保持一致：
 * 同一个资源在索引里只有一行，大小写漂移不应导致漏匹配，否则基线会被误判成
 * 「索引里不存在」而放行一个本该递增的版本。
 */
export function findCatalogEntryById(
    entries: CatalogEntry[],
    resourceId: string,
): CatalogEntry | undefined {
    const target = resourceId.trim().toLowerCase();
    if (!target) return undefined;
    return entries.find((entry) => entry.id.trim().toLowerCase() === target);
}

async function updateFile(
    token: string,
    owner: string,
    repo: string,
    path: string,
    branch: string,
    content: string,
    sha: string,
    message: string,
) {
    return githubFetch<any>(
        `https://api.github.com/repos/${owner}/${repo}/contents/${encodeURIComponent(path)}`,
        {
            method: "PUT",
            headers: {
                Authorization: `Bearer ${token}`,
                Accept: "application/vnd.github+json",
            },
            body: JSON.stringify({
                message,
                content,
                sha,
                branch,
            }),
        },
    );
}

/** 直接把纯文本内容写到指定分支（内部负责 base64 编码），用于目录行回退等修正操作。 */
export async function writeRepoFile(params: {
    token: string;
    owner: string;
    repo: string;
    path: string;
    branch: string;
    content: string;
    sha: string;
    message: string;
}) {
    return updateFile(
        params.token,
        params.owner,
        params.repo,
        params.path,
        params.branch,
        ensureBase64(params.content),
        params.sha,
        params.message,
    );
}

function appendOrReplaceCsvRow(
    existingCsv: string,
    entry: CatalogEntry,
    intent: CatalogWriteIntent,
) {
    const normalizedEntry = normalizeCatalogEntryForCsv(entry);
    validateCatalogEntryForCsv(normalizedEntry);

    const rows = existingCsv.split(/\r?\n/).filter((line) => line.trim().length > 0);
    const header = rows[0] || "";
    const dataRows = rows.slice(1);
    const entries = parseCatalogCsv([header || CATALOG_CSV_HEADER, ...dataRows].join("\n"));
    const targets = entries.filter((item) => item.id.trim() === normalizedEntry.id);
    const originalId = intent.mode === "edit" ? intent.originalId.trim() : "";
    const originals = entries.filter((item) => item.id.trim() === originalId);

    if (targets.length > 1) {
        throw new Error(`index_v2.csv 中资源 ID "${normalizedEntry.id}" 存在重复行。`);
    }
    if (targets[0] && (intent.mode === "create" || normalizedEntry.id !== originalId)) {
        throw new Error(
            `资源 ID "${normalizedEntry.id}" 已被「${targets[0].name || targets[0].id}」占用。`,
        );
    }
    if (intent.mode === "edit" && originals.length !== 1) {
        throw new Error(
            originals.length === 0
                ? `未在 index_v2.csv 中找到原资源 ID "${originalId}"。`
                : `index_v2.csv 中原资源 ID "${originalId}" 存在重复行。`,
        );
    }

    const rowString = CATALOG_CSV_COLUMNS.map((column) => normalizedEntry[column]).join(",");
    const filtered = dataRows.filter((line) => {
        const id = line.split(",", 1)[0]?.trim();
        return id !== (intent.mode === "edit" ? originalId : normalizedEntry.id);
    });
    filtered.push(rowString);
    return [header || CATALOG_CSV_HEADER, ...filtered].join("\n");
}

export async function updateCatalogCsv(payload: CatalogUpdateRequest) {
    const token = getGithubTokenOrThrow();
    const upstreamOwner = PUBLISH_CONFIG.upstreamRepoOwner;
    const upstreamRepo = PUBLISH_CONFIG.upstreamRepoName;
    const vendors = Array.from(
        new Set(payload.devices.map((d) => d.vendor).filter(Boolean)),
    ).join(";");
    const deviceIds = Array.from(new Set(payload.devices.map((d) => d.id))).join(";");

    const entry: CatalogEntry = {
        id: payload.itemId.trim(),
        name: payload.itemName.trim(),
        restype: payload.restype,
        repo_owner: payload.repoInfo.owner,
        repo_name: payload.repoInfo.name,
        repo_commit_hash: payload.repoInfo.commitSha.slice(0, 7),
        icon: payload.iconPath,
        cover: payload.coverPath,
        tags: payload.tags.join(";"),
        device_vendors: vendors,
        devices: deviceIds,
        paid_type: normalizeCatalogPaidType(payload.paidType),
    };
    validateCatalogEntryForCsv(entry);

    const fork = await getOrCreateFork(token, upstreamOwner, upstreamRepo);

    // 先把 fork 的默认分支对齐到上游最新（fast-forward 不成则强制对齐，避免陈旧
    // 或已分叉的 fork 让新 PR 落后一大截），再从 fork 自己的 HEAD 建分支。
    // 直接用上游 HEAD SHA 在陈旧 fork 上建分支会因对象不存在而 422。
    await syncForkDefaultBranch({
        token,
        forkOwner: fork.owner,
        forkRepo: fork.name,
        branch: fork.default_branch,
        upstreamOwner,
        upstreamRepo,
    });
    const forkHeadSha = await getRefSha(
        token,
        fork.owner,
        fork.name,
        `heads/${fork.default_branch}`,
    );
    const branchName = `astrobox-submit-${Date.now()}`;
    await createBranch(token, fork.owner, fork.name, forkHeadSha, branchName);

    const fileData = await getFileContent(
        token,
        fork.owner,
        fork.name,
        PUBLISH_CONFIG.catalogFilePath,
        branchName,
    );
    const csvContent = decodeCatalogContent(fileData.content);

    const updatedCsv = appendOrReplaceCsvRow(csvContent, entry, payload.intent);
    const encoded = ensureBase64(updatedCsv);

    await updateFile(
        token,
        fork.owner,
        fork.name,
        PUBLISH_CONFIG.catalogFilePath,
        branchName,
        encoded,
        fileData.sha,
        `catalog: add ${entry.id}`,
    );

    return {
        forkOwner: fork.owner,
        forkRepo: fork.name,
        branch: branchName,
    };
}

export async function createCatalogPullRequest({
    forkOwner,
    forkRepo,
    branch,
    token,
    title,
    body,
}: {
    forkOwner: string;
    forkRepo: string;
    branch: string;
    token: string;
    title: string;
    body?: string;
}) {
    return createPullRequest({
        token,
        baseOwner: PUBLISH_CONFIG.targetPrRepoOwner,
        baseRepo: PUBLISH_CONFIG.targetPrRepoName,
        baseBranch: PUBLISH_CONFIG.defaultBranch,
        headOwner: forkOwner,
        headRepo: forkRepo,
        headBranch: branch,
        title,
        body,
    });
}

export async function updateCatalogEntryOnBranch(params: {
    token: string;
    owner: string;
    repo: string;
    branch: string;
    entry: CatalogEntry;
    intent: CatalogWriteIntent;
}) {
    const { token, owner, repo, branch, entry, intent } = params;
    validateCatalogEntryForCsv(entry);

    const fileData = await getFileContent(
        token,
        owner,
        repo,
        PUBLISH_CONFIG.catalogFilePath,
        branch,
    );
    const csvContent = decodeCatalogContent(fileData.content);
    const updatedCsv = appendOrReplaceCsvRow(csvContent, entry, intent);
    const encoded = ensureBase64(updatedCsv);

    await updateFile(
        token,
        owner,
        repo,
        PUBLISH_CONFIG.catalogFilePath,
        branch,
        encoded,
        fileData.sha,
        `catalog: update ${entry.id}`,
    );
}
