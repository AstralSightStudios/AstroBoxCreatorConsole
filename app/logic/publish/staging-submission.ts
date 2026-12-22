import { sandbox } from "~/config/sandbox";
import { PUBLISH_CONFIG } from "~/config/publish";
import { log } from "~/logic/logging";
import { flowSpan } from "~/logic/logging/publish-flow/session";
import { loadAccountState } from "../account/store";
import {
    createCommit,
    createPullRequest,
    createTree,
    getBranchHead,
    getCommitTreeSha,
    githubFetch,
    updateRef,
    type RepoInfo,
} from "./github-actions";
import {
    createBranch,
    fetchCatalogEntries,
    findCatalogEntryById,
    getOrCreateFork,
    getRefSha,
    normalizeCatalogPaidType,
    type CatalogEntry,
    type CatalogUpdateRequest,
} from "./catalog";
import { syncForkDefaultBranch } from "./fork";
import {
    buildClientInfo,
    buildCreateSubmissionRequest,
    buildDeleteSubmissionRequest,
    buildDeletionSubmissionPath,
    buildEditSubmissionRequest,
    buildSubmissionCsv,
    buildSubmissionPath,
    buildSubmissionRequest,
    canonicalCatalogEntryDigest,
    isSubmissionFilePath,
    parseSubmissionCsv,
    parseSubmissionRequestJson,
    submissionCsvPath,
    submissionRequestPath,
    type SubmissionMode,
    type SubmissionRequest,
} from "./submission-protocol";

function getGithubTokenOrThrow() {
    const token = loadAccountState().github?.token;
    if (!token) throw new Error("未登录 GitHub，无法提交资源请求。");
    return token;
}

function requireGithubLogin() {
    const login = loadAccountState().github?.username?.trim();
    if (!login) throw new Error("GitHub 账号缺少用户名，无法创建提交路径。");
    return login;
}

export function buildSubmissionEntry(payload: CatalogUpdateRequest): CatalogEntry {
    const vendors = Array.from(
        new Set(payload.devices.map((device) => device.vendor).filter(Boolean)),
    ).join(";");
    const deviceIds = Array.from(
        new Set(payload.devices.map((device) => device.id)),
    ).join(";");
    return {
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
}

interface OpenPull {
    number: number;
    title: string;
}

/** REST 兜底也要翻页，避免批量查询失败时漏掉排在第 100 条之后的提交。 */
async function listPullPages<T>(token: string, endpoint: string): Promise<T[]> {
    const { targetPrRepoOwner: owner, targetPrRepoName: repo } = PUBLISH_CONFIG;
    const url = new URL(`https://api.github.com/repos/${owner}/${repo}/pulls${endpoint}`);
    url.searchParams.set("per_page", "100");
    const rows: T[] = [];
    for (let page = 1; ; page++) {
        url.searchParams.set("page", String(page));
        const items = await githubFetch<T[]>(url.href, {
            headers: { Authorization: `Bearer ${token}` },
        });
        rows.push(...items);
        if (items.length < 100) return rows;
    }
}

async function listOpenPulls(token: string): Promise<OpenPull[]> {
    const pulls = await listPullPages<{ number: number; title?: string }>(
        token, "?state=open",
    );
    return pulls.map((pull) => ({ number: pull.number, title: pull.title ?? "" }));
}

/** 经 Git Blobs API 读取文件内容（pull files 端点只给 sha）。 */
async function fetchBlobText(token: string, sha: string): Promise<string> {
    const blob = await githubFetch<{ content?: string; encoding?: string }>(
        `https://api.github.com/repos/${PUBLISH_CONFIG.targetPrRepoOwner}/${PUBLISH_CONFIG.targetPrRepoName}/git/blobs/${sha}`,
        { headers: { Authorization: `Bearer ${token}` } },
    );
    if (blob.encoding !== "base64" || !blob.content) return "";
    const bytes = Uint8Array.from(atob(blob.content.replace(/\n/g, "")), (ch) =>
        ch.charCodeAt(0),
    );
    return new TextDecoder().decode(bytes);
}

function sameResourceId(left: string, right: string): boolean {
    return left.trim().toLowerCase() === right.trim().toLowerCase();
}

export interface PendingSubmissionConflict {
    prNumber: number;
    prTitle: string;
    /** 命中的 PR 是否与本次提交路径完全相同（同用户重复提交场景）。 */
    samePath: boolean;
}

/** 重复提交守卫：携带冲突 PR 信息，发布页据此提供「继续编辑原 PR」入口。 */
export class PendingSubmissionConflictError extends Error {
    constructor(
        message: string,
        readonly conflict: PendingSubmissionConflict,
    ) {
        super(message);
        this.name = "PendingSubmissionConflictError";
    }
}

/**
 * 扫描所有开放 PR，检测与本次提交的冲突：
 * - B1 同路径：同一 tmp/{login}/{repo} 路径已有未处理请求（含解析失败兜底，
 *   行为与旧版 hasPendingSubmissionPath 一致）；
 * - B2 跨用户：任何开放 PR 的提交明细指向同一资源 ID（edit 的 original_id 或
 *   csv 行 id），无论路径是否相同。
 * 解析失败的历史/脏数据一律跳过，不阻塞正常提交。
 */
async function findPendingSubmissionConflicts(
    token: string,
    submissionPath: string,
    entry: CatalogEntry,
): Promise<PendingSubmissionConflict | null> {
    // 提交必须重新读取开放列表，不能复用管理页的预检缓存或在途请求。
    let pulls: OpenPullWithFiles[];
    try {
        pulls = await fetchOpenSubmissionPulls(token);
    } catch (error) {
        log.warn("pr/conflicts", "批量获取开放 PR 失败，回退 REST 查重", {
            data: { error: String(error) },
        });
        return findConflictViaRest(await listOpenPulls(token));
    }

    // 路径本身已足以判重，文件损坏或 blob 不可读时也能引导用户回到原 PR。
    const samePath = pulls.find((pull) =>
        pull.files.some((path) => path.startsWith(`${submissionPath}/`)),
    );
    if (samePath) {
        return { prNumber: samePath.number, prTitle: samePath.title, samePath: true };
    }

    const { references, fallbackPulls } = await readSubmissionBlobs(token, pulls);
    return matchId(references) ?? findConflictViaRest(fallbackPulls);

    function matchId(references: OpenSubmissionReference[]) {
        // 管理页还会索引删除申请的 original_id，提交查重只看 edit 与 CSV。
        const match = references.find((ref) =>
            ref.match.mode !== "delete" && sameResourceId(ref.resourceId, entry.id),
        )?.match;
        return match
            ? { prNumber: match.prNumber, prTitle: match.prTitle, samePath: false }
            : null;
    }

    function findConflictViaRest(pending: OpenPull[]) {
        return scanRestPulls(pending, async (pull) => {
            const result = await pullResourceReferences(token, pull, submissionPath);
            if (result.samePath) {
                return { prNumber: pull.number, prTitle: pull.title, samePath: true };
            }
            return matchId(result.references);
        });
    }
}

export interface OpenSubmissionLookupProgress {
    done: number;
    total: number;
}

export type OpenSubmissionMode = SubmissionMode | "unknown";

export interface OpenSubmissionMatch {
    prNumber: number;
    prTitle: string;
    mode: OpenSubmissionMode;
}

/** 并发扫描开放 PR 时同时读取的文件数上限，避免触发二级速率限制。 */
const OPEN_SUBMISSION_LOOKUP_CONCURRENCY = 4;

interface OpenSubmissionReference {
    resourceId: string;
    match: OpenSubmissionMatch;
}

/** 每份提交文件最多引用一个资源。保留来源模式，供预检和提交分别判定。 */
function collectSubmissionReferences(
    references: OpenSubmissionReference[],
    pull: OpenPull,
    filePath: string,
    text: string,
) {
    try {
        let resourceId: string | null;
        let mode: OpenSubmissionMode = "unknown";
        if (filePath.endsWith(".json")) {
            const request = parseSubmissionRequestJson(text);
            if (request.mode === "create") return;
            resourceId = request.original_id;
            mode = request.mode;
        } else {
            resourceId = parseSubmissionCsv(text).id;
        }
        if (!resourceId?.trim()) return;
        references.push({
            resourceId: resourceId.trim(),
            match: { prNumber: pull.number, prTitle: pull.title, mode },
        });
    } catch {
        // 历史/脏数据解析失败：跳过该文件，不误判为冲突。
    }
}

/** 通过 REST 读取一个 PR 的提交明细。文件列表读取失败时交由调用方处理。 */
async function pullResourceReferences(
    token: string,
    pull: OpenPull,
    submissionPath?: string,
) {
    const files = await listPullPages<{ filename?: string; sha?: string }>(
        token, `/${pull.number}/files`,
    );
    const references: OpenSubmissionReference[] = [];
    if (submissionPath && files.some((file) => file.filename?.startsWith(`${submissionPath}/`))) {
        return { samePath: true, references };
    }
    for (const file of files) {
        const path = file.filename ?? "";
        if (!isSubmissionFilePath(path) || !file.sha) continue;
        try {
            const text = await fetchBlobText(token, file.sha);
            if (text) collectSubmissionReferences(references, pull, path, text);
        } catch {
            // 保持对不可读的历史文件的兼容。
        }
    }
    return { samePath: false, references };
}

/** REST 回退时最多同时处理 4 个 PR，命中即停止分配新任务。 */
async function scanRestPulls<T>(
    pulls: OpenPull[],
    visit: (pull: OpenPull) => Promise<T | null>,
): Promise<T | null> {
    let next = 0;
    let found: T | null = null;
    const worker = async () => {
        while (found === null && next < pulls.length) {
            try {
                const match = await visit(pulls[next++]);
                if (match !== null && found === null) found = match;
            } catch (error) {
                // Promise.all 会立即返回失败，其他 worker 不应继续拉取剩余 PR。
                next = pulls.length;
                throw error;
            }
        }
    };
    await Promise.all(
        Array.from({ length: Math.min(OPEN_SUBMISSION_LOOKUP_CONCURRENCY, pulls.length) }, worker),
    );
    return found;
}

interface OpenSubmissionIndex {
    key: string;
    fetchedAt: number;
    matches: Map<string, OpenSubmissionMatch>;
}

/** 开放 PR 预检索引的复用窗口；管理页停留期间点击编辑可直接命中。 */
const OPEN_SUBMISSION_INDEX_TTL_MS = 60_000;
/** 单资源查询结果（含“无冲突”）的短缓存。 */
const OPEN_SUBMISSION_LOOKUP_TTL_MS = 30_000;
/** GraphQL 单次查询里批量读取的提交文件数；过大容易被网关截断。 */
const OPEN_SUBMISSION_GRAPHQL_BLOB_CHUNK = 50;
/** GraphQL 不可用后的降级窗口，避免每次点击都先失败一次再走 REST。 */
const OPEN_SUBMISSION_GRAPHQL_FAILURE_COOLDOWN_MS = 60_000;

let openSubmissionGraphqlDisabledUntil = 0;
let openSubmissionIndex: OpenSubmissionIndex | null = null;
let openSubmissionIndexInFlight:
    | { key: string; promise: Promise<OpenSubmissionIndex> }
    | null = null;
const openSubmissionLookupCache = new Map<
    string,
    { fetchedAt: number; value: OpenSubmissionMatch | null }
>();

function openSubmissionCacheKey() {
    const login =
        loadAccountState().github?.username?.trim().toLowerCase() ?? "";
    return `${PUBLISH_CONFIG.targetPrRepoOwner}/${PUBLISH_CONFIG.targetPrRepoName}|${login}`;
}

interface GraphqlPullNode {
    number?: number | null;
    title?: string | null;
    headRefOid?: string | null;
    files?: {
        pageInfo?: { hasNextPage?: boolean };
        nodes?: Array<{ path?: string | null } | null> | null;
    } | null;
}

interface GraphqlPullConnection {
    pageInfo?: {
        hasNextPage?: boolean | null;
        endCursor?: string | null;
    } | null;
    nodes?: Array<GraphqlPullNode | null> | null;
}

interface OpenPullWithFiles extends OpenPull {
    headRefOid: string;
    files: string[];
}

interface OpenPullsData {
    repository?: {
        pullRequests?: GraphqlPullConnection | null;
    } | null;
}

interface GraphqlResponse<T> {
    data?: T | null;
    errors?: Array<{ message?: string | null }> | null;
}

async function githubGraphql<T>(
    token: string,
    query: string,
    options: { variables?: Record<string, unknown>; allowPartialData?: boolean } = {},
): Promise<T> {
    const response = await githubFetch<GraphqlResponse<T>>(
        "https://api.github.com/graphql",
        {
            method: "POST",
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({ query, variables: options.variables }),
        },
        // 只读批量查询有 REST 兜底，避免默认的多轮超时和退避叠加。
        { retries: 0, timeoutMs: 15_000 },
    );
    if (response.errors?.length && !(options.allowPartialData && response.data)) {
        throw new Error(
            response.errors
                .map((error) => error.message ?? "GraphQL 请求失败")
                .join("；"),
        );
    }
    if (!response.data) {
        throw new Error("GitHub GraphQL 返回为空。");
    }
    return response.data;
}

const OPEN_SUBMISSION_PULLS_QUERY = `
query OpenSubmissionPulls($owner: String!, $repo: String!, $cursor: String) {
  repository(owner: $owner, name: $repo) {
    pullRequests(states: OPEN, first: 100, after: $cursor) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number
        title
        headRefOid
        files(first: 100) { pageInfo { hasNextPage } nodes { path } }
      }
    }
  }
}`;

/** 一次 GraphQL 查询拿到所有开放 PR 的提交文件路径。 */
async function fetchOpenSubmissionPulls(
    token: string,
): Promise<OpenPullWithFiles[]> {
    const owner = PUBLISH_CONFIG.targetPrRepoOwner;
    const repo = PUBLISH_CONFIG.targetPrRepoName;
    const result: OpenPullWithFiles[] = [];
    let cursor: string | null = null;

    while (true) {
        const data: OpenPullsData = await githubGraphql<OpenPullsData>(
            token,
            OPEN_SUBMISSION_PULLS_QUERY,
            { variables: { owner, repo, cursor } },
        );
        const connection: GraphqlPullConnection | null | undefined =
            data.repository?.pullRequests;
        if (!Array.isArray(connection?.nodes)) {
            throw new Error("GitHub 未返回开放 PR 列表。");
        }
        for (const node of connection.nodes) {
            if (!node?.number) throw new Error("GitHub 返回的开放 PR 数据不完整。");
            const paths = node.files?.nodes?.map((file) => file?.path ?? "");
            // PR 文件列表缺失或被截断时，保留已知路径，并通过 REST 补查该 PR。
            const complete = paths && paths.every(Boolean) && !node.files?.pageInfo?.hasNextPage;
            result.push({
                number: node.number,
                title: node.title ?? "",
                headRefOid: complete ? node.headRefOid?.trim() ?? "" : "",
                files: paths ?? [],
            });
        }

        if (!connection.pageInfo?.hasNextPage) break;
        const nextCursor: string | null | undefined = connection.pageInfo.endCursor;
        if (!nextCursor || nextCursor === cursor) {
            throw new Error("GitHub 未返回有效的开放 PR 分页游标。");
        }
        cursor = nextCursor;
    }
    return result;
}

function buildSubmissionBlobQuery(
    owner: string,
    repo: string,
    items: Array<{ pull: OpenPullWithFiles; path: string }>,
) {
    const fields = items
        .map((item, index) => {
            const expression = `${item.pull.headRefOid}:${item.path}`;
            return `    f${index}: object(expression: ${JSON.stringify(expression)}) { ... on Blob { text } }`;
        })
        .join("\n");
    return `query OpenSubmissionBlobs {\n  repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(repo)}) {\n${fields}\n  }\n}`;
}

/** 每批读取 50 个文件，仅对缺失内容的 PR 回退 REST。 */
async function readSubmissionBlobs(token: string, pulls: OpenPullWithFiles[]) {
    const references: OpenSubmissionReference[] = [];
    const pending: Array<{ pull: OpenPullWithFiles; path: string }> = [];
    const missingPrNumbers = new Set<number>();

    for (const pull of pulls) {
        if (!pull.headRefOid) {
            missingPrNumbers.add(pull.number);
            continue;
        }
        for (const path of pull.files) {
            if (!isSubmissionFilePath(path)) continue;
            pending.push({ pull, path });
        }
    }

    const owner = PUBLISH_CONFIG.targetPrRepoOwner;
    const repo = PUBLISH_CONFIG.targetPrRepoName;
    for (
        let start = 0;
        start < pending.length;
        start += OPEN_SUBMISSION_GRAPHQL_BLOB_CHUNK
    ) {
        const chunk = pending.slice(
            start,
            start + OPEN_SUBMISSION_GRAPHQL_BLOB_CHUNK,
        );
        try {
            const data = await githubGraphql<{
                repository?: Record<
                    string,
                    { text?: string | null } | null
                > | null;
            }>(token, buildSubmissionBlobQuery(owner, repo, chunk), {
                // alias 之间相互独立，部分失败时只补查缺失项所属的 PR。
                allowPartialData: true,
            });
            const repository = data.repository ?? {};
            chunk.forEach((item, index) => {
                const text = repository[`f${index}`]?.text;
                if (!text) {
                    missingPrNumbers.add(item.pull.number);
                    return;
                }
                collectSubmissionReferences(references, item.pull, item.path, text);
            });
        } catch (error) {
            log.warn(
                "publish/edit-entry",
                "批量读取提交明细失败，改为 REST 兜底",
                {
                    data: {
                        error: (error as Error)?.message ?? String(error),
                        files: chunk.length,
                    },
                },
            );
            for (const item of chunk) {
                missingPrNumbers.add(item.pull.number);
            }
        }
    }

    // GraphQL 读不到的 PR 走原有 REST 链路；通常只有极少数历史/异常 PR。
    const fallbackPulls = pulls.filter((pull) =>
        missingPrNumbers.has(pull.number),
    );
    return { references, fallbackPulls };
}

/** 管理页构建「资源 ID → 开放 PR」预检索引，允许跳过暂时无法获取的 PR。 */
async function buildOpenSubmissionIndex(token: string): Promise<OpenSubmissionIndex> {
    const key = openSubmissionCacheKey();
    const pulls = await fetchOpenSubmissionPulls(token);
    const { references, fallbackPulls } = await readSubmissionBlobs(token, pulls);
    await scanRestPulls(fallbackPulls, async (pull) => {
        try {
            const result = await pullResourceReferences(token, pull);
            references.push(...result.references);
        } catch (error) {
            log.warn("publish/edit-entry", `读取开放 PR #${pull.number} 的提交明细失败，已跳过`, {
                data: { error: String(error) },
            });
        }
        return null;
    });

    const matches = new Map<string, OpenSubmissionMatch>();
    for (const { resourceId, match } of references) {
        const id = resourceId.toLowerCase();
        if (!matches.has(id)) matches.set(id, match);
    }
    return { key, fetchedAt: Date.now(), matches };
}

async function ensureOpenSubmissionIndex(
    token: string,
): Promise<OpenSubmissionIndex> {
    if (Date.now() < openSubmissionGraphqlDisabledUntil) {
        throw new Error("GitHub GraphQL 暂不可用，使用 REST 兜底。");
    }
    const key = openSubmissionCacheKey();
    const cached = openSubmissionIndex;
    if (
        cached &&
        cached.key === key &&
        Date.now() - cached.fetchedAt < OPEN_SUBMISSION_INDEX_TTL_MS
    ) {
        return cached;
    }
    const pending = openSubmissionIndexInFlight;
    if (pending?.key === key) return pending.promise;

    const promise = buildOpenSubmissionIndex(token);
    openSubmissionIndexInFlight = { key, promise };
    try {
        const index = await promise;
        openSubmissionIndex = index;
        return index;
    } finally {
        if (openSubmissionIndexInFlight?.promise === promise) {
            openSubmissionIndexInFlight = null;
        }
    }
}

/** 清空开放 PR 预检缓存；创建/更新 PR 后调用，避免命中旧结果。 */
export function invalidateOpenSubmissionCache() {
    openSubmissionIndex = null;
    openSubmissionIndexInFlight = null;
    openSubmissionLookupCache.clear();
}

/**
 * 后台预取「开放 PR → 资源 ID」索引。
 *
 * 管理页列表加载完成后调用；用户点击编辑时通常已经命中，不再触发任何扫描。
 */
export async function prefetchOpenSubmissionIndex(
    token?: string,
): Promise<void> {
    if (sandbox) return;
    const authToken = token ?? loadAccountState().github?.token;
    if (!authToken) return;
    const startedAt = performance.now();
    try {
        const index = await ensureOpenSubmissionIndex(authToken);
        log.info("publish/edit-entry", "开放 PR 预检索引已就绪", {
            data: {
                matchedResources: index.matches.size,
                durationMs: Math.round(performance.now() - startedAt),
            },
        });
    } catch (error) {
        openSubmissionGraphqlDisabledUntil =
            Date.now() + OPEN_SUBMISSION_GRAPHQL_FAILURE_COOLDOWN_MS;
        log.warn("publish/edit-entry", "开放 PR 预检索引构建失败", {
            data: { error: (error as Error)?.message ?? String(error) },
        });
    }
}

/**
 * 查找引用该资源 ID 的开放提交。优先使用 GraphQL 批量索引（2～3 次请求），
 * GraphQL 不可用时回退原有 4 并发 REST 扫描。
 *
 * 返回结果同时用于「管理」页进入编辑前的预检：已有进行中 PR 时直接引导到
 * 审核页继续编辑。解析失败的历史/脏数据跳过；无命中返回 null。
 */
export async function findOpenSubmissionForResourceId(
    token: string,
    resourceId: string,
    onProgress?: (progress: OpenSubmissionLookupProgress) => void,
): Promise<OpenSubmissionMatch | null> {
    if (sandbox) return null;
    const target = resourceId.trim().toLowerCase();
    if (!target) return null;
    const key = openSubmissionCacheKey();
    const lookupKey = `${key}|${target}`;
    const now = Date.now();

    const cachedLookup = openSubmissionLookupCache.get(lookupKey);
    if (
        cachedLookup &&
        now - cachedLookup.fetchedAt < OPEN_SUBMISSION_LOOKUP_TTL_MS
    ) {
        return cachedLookup.value;
    }

    if (
        openSubmissionIndex?.key === key &&
        now - openSubmissionIndex.fetchedAt < OPEN_SUBMISSION_INDEX_TTL_MS
    ) {
        const value = openSubmissionIndex.matches.get(target) ?? null;
        openSubmissionLookupCache.set(lookupKey, { fetchedAt: now, value });
        return value;
    }

    const startedAt = performance.now();
    try {
        const index = await ensureOpenSubmissionIndex(token);
        const value = index.matches.get(target) ?? null;
        openSubmissionLookupCache.set(lookupKey, {
            fetchedAt: Date.now(),
            value,
        });
        log.info("publish/edit-entry", "GraphQL 开放 PR 预检完成", {
            data: {
                resourceId,
                durationMs: Math.round(performance.now() - startedAt),
                matched: Boolean(value),
                matchedResources: index.matches.size,
            },
        });
        return value;
    } catch (error) {
        openSubmissionGraphqlDisabledUntil =
            Date.now() + OPEN_SUBMISSION_GRAPHQL_FAILURE_COOLDOWN_MS;
        log.warn(
            "publish/edit-entry",
            "GraphQL 预检失败，回退 REST 扫描",
            {
                data: { error: (error as Error)?.message ?? String(error) },
            },
        );
    }

    const pulls = await listOpenPulls(token);
    const total = pulls.length;
    onProgress?.({ done: 0, total });
    let done = 0;
    const found = await scanRestPulls(pulls, async (pull) => {
        const { references } = await pullResourceReferences(token, pull);
        done += 1;
        onProgress?.({ done, total });
        return references.find((ref) => sameResourceId(ref.resourceId, target))?.match ?? null;
    });
    openSubmissionLookupCache.set(lookupKey, {
        fetchedAt: Date.now(),
        value: found,
    });
    log.info("publish/edit-entry", "REST 开放 PR 预检完成", {
        data: {
            resourceId,
            durationMs: Math.round(performance.now() - startedAt),
            matched: Boolean(found),
            pulls: total,
        },
    });
    return found;
}

async function commitFilesToBranch(params: {
    token: string;
    owner: string;
    repo: string;
    branch: string;
    /** 新分支直接指向最终提交。更新已有 PR 时必须读取分支当前 HEAD。 */
    newBranchBase?: string;
    files: Array<{ path: string; content: string }>;
    message: string;
}) {
    const { token, owner, repo, branch, files, message } = params;
    const repoInfo: RepoInfo = { owner, name: repo, branch };
    const head = params.newBranchBase
        ? {
            commitSha: params.newBranchBase,
            treeSha: await getCommitTreeSha(repoInfo, params.newBranchBase, token),
        }
        : await getBranchHead(repoInfo, token);

    // resource.csv 与 request.json 都是小文本，可直接随 tree 写入。
    const treeSha = await createTree(
        repoInfo,
        head.treeSha,
        files.map(({ path, content }) => ({ path, content, mode: "100644", type: "blob" })),
        token,
    );
    const commitSha = await createCommit(
        repoInfo,
        message,
        treeSha,
        head.commitSha,
        token,
    );
    if (params.newBranchBase) {
        await createBranch(token, owner, repo, commitSha, branch);
    } else {
        await updateRef(repoInfo, commitSha, token);
    }
    return commitSha;
}

/**
 * 准备创建提交分支所需的 fork 和基准提交。
 *
 * syncForkDefaultBranch 在同步失败时会静默降级（见 fork.ts），fork 可能仍停留在
 * 落后于上游的旧提交上。若在这种 fork HEAD 上切分支，会生成一个基于「上游已清理
 * 过 tmp 路径」历史的 PR，合并时必然触发 modify/delete 冲突（如 #822 事故）。
 * 因此在切分支前强校验 fork 已追平上游；未追平则中止并提示重试，绝不静默产出冲突 PR。
 */
async function prepareSubmissionBase(params: {
    token: string;
    upstreamOwner: string;
    upstreamRepo: string;
    defaultBranch: string;
    branchPrefix: string;
}) {
    const {
        token,
        upstreamOwner,
        upstreamRepo,
        defaultBranch,
        branchPrefix,
    } = params;
    const fork = await getOrCreateFork(token, upstreamOwner, upstreamRepo);
    log.info("publish/fork", `fork 就绪 ${fork.owner}/${fork.name}`, {
        data: { defaultBranch: fork.default_branch },
    });
    const verifiedHead = await syncForkDefaultBranch({
        token,
        forkOwner: fork.owner,
        forkRepo: fork.name,
        branch: fork.default_branch,
        upstreamOwner,
        upstreamRepo,
    });
    // 同步时已核实同名分支的 HEAD，无需立刻再查两次。其余情况（含强推）必须复核。
    let baseCommit = verifiedHead;
    if (!baseCommit || fork.default_branch !== defaultBranch) {
        const [forkHead, upstreamHead] = await Promise.all([
            getRefSha(token, fork.owner, fork.name, `heads/${fork.default_branch}`),
            getRefSha(token, upstreamOwner, upstreamRepo, `heads/${defaultBranch}`),
        ]);
        if (!forkHead || !upstreamHead) {
            throw new Error("无法确认 fork 是否已同步到上游，请重试。");
        }
        if (forkHead !== upstreamHead) {
            throw new Error(
                `Fork ${fork.owner}/${fork.name} 未能同步到上游最新提交` +
                `（上游 ${upstreamHead.slice(0, 7)}，fork ${forkHead.slice(0, 7)}）。` +
                `基于陈旧分支创建提交会产生合并冲突，已中止本次提交，请重试。`,
            );
        }
        baseCommit = forkHead;
    }
    return {
        forkOwner: fork.owner,
        forkRepo: fork.name,
        branchName: `${branchPrefix}-${Date.now()}`,
        baseCommit,
    };
}

export async function createSubmissionBranch(
    payload: CatalogUpdateRequest,
    onProgress?: (stage: "catalog" | "conflicts" | "fork" | "commit") => void,
) {
    const token = getGithubTokenOrThrow();
    const githubLogin = requireGithubLogin();
    const entry = buildSubmissionEntry(payload);
    const upstreamOwner = PUBLISH_CONFIG.upstreamRepoOwner;
    const upstreamRepo = PUBLISH_CONFIG.upstreamRepoName;
    const defaultBranch = PUBLISH_CONFIG.defaultBranch;

    onProgress?.("catalog");
    const [latest, upstreamCommit] = await Promise.all([
        fetchCatalogEntries({ token }),
        getRefSha(token, upstreamOwner, upstreamRepo, `heads/${defaultBranch}`),
    ]);

    const intent = payload.intent;
    if (intent.mode === "create") {
        const duplicateId = latest.entries.find(
            (item) => item.id.trim() === entry.id.trim(),
        );
        if (duplicateId) {
            throw new Error(
                `资源 ID "${entry.id}" 已被「${duplicateId.name || duplicateId.id}」占用。`,
            );
        }
        const duplicateRepo = latest.entries.find(
            (item) =>
                item.repo_owner.toLowerCase() === entry.repo_owner.toLowerCase() &&
                item.repo_name.toLowerCase() === entry.repo_name.toLowerCase(),
        );
        if (duplicateRepo) {
            throw new Error(
                `仓库 ${entry.repo_owner}/${entry.repo_name} 已经在 AstroBox 的软件索引里，被资源「${duplicateRepo.name || duplicateRepo.id}」占用，请更换仓库名。`,
            );
        }
    } else {
        const originalId = intent.originalId.trim();
        const original = latest.entries.find(
            (item) => item.id.trim() === originalId,
        );
        if (!original) {
            throw new Error(`未在目录中找到原资源 ID "${originalId}"。`);
        }
    }

    const submissionPath = buildSubmissionPath(
        githubLogin,
        entry.repo_name,
    );

    // 重复提交守卫：create/edit 都要查。同路径 = 同用户重复开 PR；
    // 跨用户 = 别人正开着另一个 PR 改同一资源。
    onProgress?.("conflicts");
    const conflict = await flowSpan("pr/conflicts", "检查进行中的提交", () =>
        findPendingSubmissionConflicts(token, submissionPath, entry),
    );
    if (conflict) {
        if (conflict.samePath) {
            throw new PendingSubmissionConflictError(
                `路径 ${submissionPath} 已有未处理的提交（PR #${conflict.prNumber}）。` +
                `请等待审核处理，或在发布页点击「继续编辑原 PR」更新该提交。`,
                conflict,
            );
        }
        throw new PendingSubmissionConflictError(
            `资源 "${entry.id}" 已有进行中的提交 PR #${conflict.prNumber}《${conflict.prTitle}》。` +
            `请等待其处理完成，或联系该 PR 的作者。`,
            conflict,
        );
    }

    onProgress?.("fork");
    const { forkOwner, forkRepo, branchName, baseCommit } =
        await prepareSubmissionBase({
            token,
            upstreamOwner,
            upstreamRepo,
            defaultBranch,
            branchPrefix: "astrobox-submit",
        });

    let request: SubmissionRequest;
    if (intent.mode === "create") {
        request = await buildCreateSubmissionRequest(
            upstreamCommit,
            payload.dependsOnResources,
        );
    } else {
        const originalId = intent.originalId.trim();
        const original = latest.entries.find(
            (item) => item.id.trim() === originalId,
        )!;
        request = await buildEditSubmissionRequest({
            originalId,
            baseEntryDigest: await canonicalCatalogEntryDigest(original),
            baseCatalogCommit: upstreamCommit,
            dependsOnResources: payload.dependsOnResources,
        });
    }

    onProgress?.("commit");
    await commitFilesToBranch({
        token,
        owner: forkOwner,
        repo: forkRepo,
        branch: branchName,
        newBranchBase: baseCommit,
        message: `submit: ${entry.id}`,
        files: [
            {
                path: submissionCsvPath(submissionPath),
                content: buildSubmissionCsv(entry),
            },
            {
                path: submissionRequestPath(submissionPath),
                content: buildSubmissionRequest(request),
            },
        ],
    });

    return {
        forkOwner,
        forkRepo,
        branch: branchName,
        submissionPath,
        request,
        entry,
    };
}

export interface PreparedDeletionSubmission {
    entry: CatalogEntry;
    token: string;
    forkOwner: string;
    forkRepo: string;
    branch: string;
    submissionPath: string;
    request: SubmissionRequest;
}

/**
 * 准备删除申请的分支与两个提交文件，但不创建 PR。
 *
 * 创建者选择“同时删除 GitHub 仓库”时，客户端需要先删仓库、再创建 PR。把分支和
 * 文件准备拆出来，仓库删除失败时不会留下 PR；仓库删除成功后若 PR 创建失败，
 * 也可以复用同一分支重试，避免重复删除仓库。
 */
export async function createDeletionSubmissionBranch(
    resource: CatalogEntry,
): Promise<PreparedDeletionSubmission> {
    const token = getGithubTokenOrThrow();
    const githubLogin = requireGithubLogin();
    const upstreamOwner = PUBLISH_CONFIG.upstreamRepoOwner;
    const upstreamRepo = PUBLISH_CONFIG.upstreamRepoName;
    const defaultBranch = PUBLISH_CONFIG.defaultBranch;

    const latest = await fetchCatalogEntries({ token });
    const entry = findCatalogEntryById(latest.entries, resource.id);
    if (!entry) {
        throw new Error("该资源已不在目录中，可能已被删除。");
    }
    if (
        entry.repo_owner.trim().toLowerCase() !==
        githubLogin.trim().toLowerCase()
    ) {
        throw new Error("该资源不属于当前 GitHub 账号，无法删除。");
    }

    const upstreamCommit = await getRefSha(
        token,
        upstreamOwner,
        upstreamRepo,
        `heads/${defaultBranch}`,
    );
    const submissionPath = buildDeletionSubmissionPath(
        githubLogin,
        entry.id,
        Date.now(),
    );
    const { forkOwner, forkRepo, branchName, baseCommit } =
        await prepareSubmissionBase({
            token,
            upstreamOwner,
            upstreamRepo,
            defaultBranch,
            branchPrefix: "astrobox-delete",
        });

    const request = await buildDeleteSubmissionRequest({
        originalId: entry.id,
        baseEntryDigest: await canonicalCatalogEntryDigest(entry),
        baseCatalogCommit: upstreamCommit,
    });

    await commitFilesToBranch({
        token,
        owner: forkOwner,
        repo: forkRepo,
        branch: branchName,
        newBranchBase: baseCommit,
        message: `delete: ${entry.id}`,
        files: [
            {
                path: submissionCsvPath(submissionPath),
                content: buildSubmissionCsv(entry),
            },
            {
                path: submissionRequestPath(submissionPath),
                content: buildSubmissionRequest(request),
            },
        ],
    });

    log.info("publish/delete", `删除申请分支已创建 ${branchName}`, {
        data: { resourceId: entry.id, submissionPath },
    });
    return {
        entry,
        token,
        forkOwner,
        forkRepo,
        branch: branchName,
        submissionPath,
        request,
    };
}

export async function createSubmissionPullRequest(params: {
    forkOwner: string;
    forkRepo: string;
    branch: string;
    token: string;
    title: string;
    body?: string;
}) {
    const pr = await createPullRequest({
        token: params.token,
        baseOwner: PUBLISH_CONFIG.targetPrRepoOwner,
        baseRepo: PUBLISH_CONFIG.targetPrRepoName,
        baseBranch: PUBLISH_CONFIG.defaultBranch,
        headOwner: params.forkOwner,
        headRepo: params.forkRepo,
        headBranch: params.branch,
        title: params.title,
        body: params.body,
    });
    // 新 PR 已进入开放列表，旧预检索引不再可信。
    invalidateOpenSubmissionCache();
    return pr;
}

export async function updateSubmissionEntryOnBranch(params: {
    token: string;
    owner: string;
    repo: string;
    branch: string;
    entry: CatalogEntry;
    request: SubmissionRequest;
    submissionPath: string;
}) {
    const { token, owner, repo, branch, entry, request, submissionPath } = params;
    // 每次写入 request.json 都刷新 client 信息，确保反映当前使用的 CC 版本
    // 与构建来源（编辑旧 PR 时可为历史请求补上缺失的 client 字段）。
    const refreshed: SubmissionRequest = {
        ...request,
        client: await buildClientInfo(),
    };
    await commitFilesToBranch({
        token,
        owner,
        repo,
        branch,
        message: `update: submission ${entry.id}`,
        files: [
            {
                path: submissionCsvPath(submissionPath),
                content: buildSubmissionCsv(entry),
            },
            {
                path: submissionRequestPath(submissionPath),
                content: buildSubmissionRequest(refreshed),
            },
        ],
    });
}
