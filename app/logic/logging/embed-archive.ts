import { gzipSync, strToU8 } from "fflate";
import { getAstroboxServerUrl, getAstroboxServerNodeId } from "~/config/abserver";
import { loadAccountState } from "~/logic/account/store";
import {
  readAllLogsFromAbHost,
  requestHttpViaAbHost,
  type AbHostContext,
} from "~/logic/ab-embed-bridge";
import {
  flushEmbeddedGlobalLogs,
  flushSessionLines,
  getEmbeddedMemoryLogs,
  getLogLevel,
} from "./core";
import { getEmbeddedResourceSessionLogs } from "./publish-flow/session";

export interface EmbeddedLogArchivePayload {
  fileName: string;
  mimeType: string;
  dataBase64: string;
  fileSize: number;
}

interface TarEntry {
  name: string;
  data: Uint8Array;
}

function writeAscii(target: Uint8Array, offset: number, text: string, maxLen: number) {
  const bytes = strToU8(text);
  const len = Math.min(bytes.length, maxLen);
  for (let i = 0; i < len; i++) {
    target[offset + i] = bytes[i]!;
  }
}

function writeOctal(target: Uint8Array, offset: number, value: number, width: number) {
  const oct = Math.max(0, Math.floor(value))
    .toString(8)
    .padStart(width - 1, "0")
    .slice(-(width - 1));
  writeAscii(target, offset, oct, width - 1);
  target[offset + width - 1] = 0;
}

/** 标准 POSIX ustar TAR 打包器（兼容 macOS/Linux tar 与 Windows 7-Zip/WinRAR）。 */
export function createTarBytes(entries: TarEntry[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  const mtimeSeconds = Math.floor(Date.now() / 1000);

  for (const entry of entries) {
    const cleanName = entry.name.replace(/^\/+/, "").slice(0, 99);
    const header = new Uint8Array(512);
    writeAscii(header, 0, cleanName, 100);
    writeOctal(header, 100, 0o644, 8);
    writeOctal(header, 108, 0, 8);
    writeOctal(header, 116, 0, 8);
    writeOctal(header, 124, entry.data.length, 12);
    writeOctal(header, 136, mtimeSeconds, 12);
    // 校验和字段先填 8 个空格
    for (let i = 148; i < 156; i++) header[i] = 0x20;
    header[156] = 0x30; // '0' regular file
    writeAscii(header, 257, "ustar", 6);
    writeAscii(header, 263, "00", 2);

    let checksum = 0;
    for (let i = 0; i < 512; i++) checksum += header[i]!;
    const chk = checksum.toString(8).padStart(6, "0").slice(-6);
    writeAscii(header, 148, chk, 6);
    header[154] = 0;
    header[155] = 0x20;

    chunks.push(header);
    chunks.push(entry.data);
    const pad = (512 - (entry.data.length % 512)) % 512;
    if (pad > 0) chunks.push(new Uint8Array(pad));
  }

  // TAR 结尾两个 512 字节全零块
  chunks.push(new Uint8Array(1024));

  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of chunks) {
    out.set(chunk, cursor);
    cursor += chunk.length;
  }
  return out;
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(
      String.fromCharCode(...bytes.subarray(i, Math.min(i + chunkSize, bytes.length))),
    );
  }
  return btoa(parts.join(""));
}

async function probeUrlsViaHost(urls: string[]) {
  const results: Array<{
    url: string;
    status: number;
    latencyMs: number;
    error?: string;
  }> = [];

  await Promise.all(
    urls.slice(0, 8).map(async (url) => {
      const started = performance.now();
      try {
        const res = await requestHttpViaAbHost(
          {
            url,
            method: "HEAD",
            headers: { "User-Agent": "AstroBoxCreatorConsole/Diagnostics" },
            responseType: "text",
          },
          8_000,
        );
        results.push({
          url,
          status: res.status,
          latencyMs: Math.round(performance.now() - started),
        });
      } catch (err) {
        results.push({
          url,
          status: 0,
          latencyMs: Math.round(performance.now() - started),
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }),
  );

  return results;
}

/**
 * 嵌入模式构建与桌面客户端同款的 `.tar.gz` 完整日志诊断包：
 * - `diagnostics.txt` + `diagnostics.json`（宿主版本、平台、设备视口、账号节点、网络连通性探测、脱敏账号摘要）
 * - `logs/<YYYY-MM-DD>.log`（最近 7 天宿主落盘日志 + 当前内存会话日志）
 * - `logs/resource/<session>.log`（资源发布/编辑全流程会话日志）
 */
export async function buildEmbeddedLogsArchive(
  clientDiagnostics: Record<string, unknown>,
  hostContext: AbHostContext | null,
): Promise<EmbeddedLogArchivePayload> {
  flushSessionLines();
  await flushEmbeddedGlobalLogs();

  const probeUrls = Array.isArray(clientDiagnostics.probeUrls)
    ? (clientDiagnostics.probeUrls as unknown[]).filter(
        (item): item is string => typeof item === "string" && item.trim().length > 0,
      )
    : [];

  const [hostLogs, probes] = await Promise.all([
    readAllLogsFromAbHost().catch(() => ({ daily: [], resource: [] })),
    probeUrlsViaHost(probeUrls).catch(() => []),
  ]);

  const accounts = loadAccountState();
  const redactedAccounts = {
    astroboxLoggedIn: Boolean(accounts.astrobox?.token),
    astroboxUsername: accounts.astrobox?.username || undefined,
    astroboxPlan: accounts.astrobox?.plan || undefined,
    astroboxRoles: accounts.astrobox?.roles ?? [],
    githubLoggedIn: Boolean(accounts.github?.token),
    githubUsername: accounts.github?.username || undefined,
    githubScopes: accounts.github?.scopes ?? [],
    githubReaderCount: accounts.githubReaders?.length ?? 0,
    serverNode: getAstroboxServerNodeId(),
    serverUrl: getAstroboxServerUrl(),
  };

  const generatedAt = new Date().toISOString();
  const diagnosticsObj = {
    generatedAt,
    runtime: "astrobox-embedded",
    logLevel: getLogLevel(),
    hostContext: hostContext
      ? {
          appVersion: hostContext.appVersion,
          platform: hostContext.platform,
          isMobileViewport: hostContext.isMobileViewport,
          appearance: hostContext.appearance,
          locale: hostContext.locale,
          accountSource: hostContext.accountSource,
          apiBaseUrl: hostContext.apiBaseUrl,
        }
      : null,
    accounts: redactedAccounts,
    clientDiagnostics,
    networkProbes: probes,
  };

  const txtLines = [
    "================================================================",
    "AstroBox CreatorConsole (Embedded) Diagnostic Report",
    "================================================================",
    `Generated At : ${generatedAt}`,
    `Host App     : AstroBox v${hostContext?.appVersion ?? "unknown"}`,
    `Platform     : ${hostContext?.platform ?? "unknown"}`,
    `Log Level    : ${getLogLevel().toUpperCase()}`,
    `Server Node  : ${redactedAccounts.serverNode} (${redactedAccounts.serverUrl})`,
    `AstroBox     : ${redactedAccounts.astroboxLoggedIn ? `${redactedAccounts.astroboxUsername ?? "signed-in"} (${redactedAccounts.astroboxPlan ?? "None"})` : "signed-out"}`,
    `GitHub       : ${redactedAccounts.githubLoggedIn ? `@${redactedAccounts.githubUsername ?? "signed-in"} (readers: ${redactedAccounts.githubReaderCount})` : "signed-out"}`,
    `User Agent   : ${String(clientDiagnostics.userAgent ?? "")}`,
    "",
    "--- Network Probes (via AstroBox Rust) ---",
    ...(probes.length
      ? probes.map(
          (p) =>
            `${p.url} -> ${p.status ? `HTTP ${p.status}` : "ERR"} (${p.latencyMs}ms)${p.error ? ` | ${p.error}` : ""}`,
        )
      : ["(no probes)"]),
    "",
  ];

  const entries: TarEntry[] = [
    { name: "diagnostics.txt", data: strToU8(txtLines.join("\n")) },
    {
      name: "diagnostics.json",
      data: strToU8(`${JSON.stringify(diagnosticsObj, null, 2)}\n`),
    },
  ];

  const seenDaily = new Set<string>();
  for (const file of hostLogs.daily) {
    if (!file.content) continue;
    seenDaily.add(file.name);
    entries.push({ name: `logs/${file.name}`, data: strToU8(file.content) });
  }

  // 若宿主尚未落盘（例如首次启动瞬时导出），把当前内存会话日志兜底写入
  const memoryLines = getEmbeddedMemoryLogs();
  if (memoryLines.length > 0 && seenDaily.size === 0) {
    const today = new Date().toISOString().slice(0, 10);
    entries.push({
      name: `logs/${today}.log`,
      data: strToU8(`${memoryLines.join("\n")}\n`),
    });
  }

  const seenResource = new Set<string>();
  for (const file of hostLogs.resource) {
    if (!file.content) continue;
    seenResource.add(file.name);
    entries.push({
      name: `logs/resource/${file.name}`,
      data: strToU8(file.content),
    });
  }
  for (const memSession of getEmbeddedResourceSessionLogs()) {
    if (seenResource.has(memSession.name) || !memSession.content) continue;
    entries.push({
      name: `logs/resource/${memSession.name}`,
      data: strToU8(memSession.content),
    });
  }

  const tarBytes = createTarBytes(entries);
  const gzBytes = gzipSync(tarBytes, { level: 6 });

  const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
  return {
    fileName: `astroboxcc-logs-${stamp}.tar.gz`,
    mimeType: "application/gzip",
    dataBase64: uint8ArrayToBase64(gzBytes),
    fileSize: gzBytes.byteLength,
  };
}
