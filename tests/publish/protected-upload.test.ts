import { test, expect, mock, beforeEach } from "bun:test";
import axios from "axios";
import type { DownloadAssetDescriptor } from "../../app/logic/publish/manifest";
import {
  createPublishProgressEmitter,
  resolveV2ChunkSize,
  type PublishTransferProgress,
} from "../../app/logic/publish/transfer-progress";

class MockApiError extends Error {
  status?: number;
  data?: unknown;
  constructor(message: string, options?: { status?: number; data?: unknown }) {
    super(message);
    this.status = options?.status;
    this.data = options?.data;
  }
}

const calls: { url: string; method: string; body: any; options?: any }[] = [];
const packet = "private service result";
const packetBytes = new TextEncoder().encode(packet);
const hash = new Bun.CryptoHasher("sha256").update(packetBytes).digest("hex");
let enabled = true;
let watchface = false;
let chunkedPublish = false;
let injectOffsetConflictOnce = false;
let injectComplete429Once = false;
let uploadedChunks: Uint8Array[] = [];
let receivedBytes = 0;

mock.module("~/api/astrobox/request", () => ({
  ApiError: MockApiError,
  sendApiRequest: async (
    url: string,
    method: string,
    _token: unknown,
    body: any,
    options?: any,
  ) => {
    calls.push({ url, method, body, options });
    if (url.endsWith("capabilities")) {
      return {
        quickApp: enabled,
        watchface,
        ...(chunkedPublish ? { chunkedPublish: true, maxChunkBytes: 512 * 1024 } : {}),
      };
    }
    if (url.endsWith("/resource/v2/publish/init")) {
      uploadedChunks = [];
      receivedBytes = 0;
      return { uploadId: "u1234567890abcdef1234567890abcde", chunkSize: 64 * 1024, maxChunkSize: 512 * 1024 };
    }
    if (url.includes("/resource/v2/publish/chunk/")) {
      const u = new URL(url, "http://localhost");
      const offset = Number(u.searchParams.get("offset"));
      const chunk = body instanceof Uint8Array ? body : new Uint8Array(body);
      options?.onUploadProgress?.({ loaded: Math.floor(chunk.byteLength / 2), total: chunk.byteLength });
      options?.onUploadProgress?.({ loaded: chunk.byteLength, total: chunk.byteLength });
      if (injectOffsetConflictOnce && offset > 0) {
        injectOffsetConflictOnce = false;
        throw new MockApiError("offset mismatch", {
          status: 409,
          data: { error: "offset_mismatch", receivedBytes },
        });
      }
      if (offset === receivedBytes) {
        uploadedChunks.push(chunk);
        receivedBytes += chunk.byteLength;
      }
      return { receivedBytes, totalBytes: receivedBytes };
    }
    if (url.includes("/resource/v2/publish/complete/")) {
      if (injectComplete429Once) {
        injectComplete429Once = false;
        throw new MockApiError("too_many_requests", { status: 429 });
      }
      return {
        hash,
        receipt: "secret-receipt",
        downloadId: "d1234567890abcdef1234567890abcde",
        encryptedSize: packetBytes.byteLength,
      };
    }
    if (url.includes("/resource/v2/publish/result/") && method === "GET") {
      options?.onDownloadProgress?.({
        loaded: Math.floor(packetBytes.byteLength / 2),
        total: packetBytes.byteLength,
      });
      options?.onDownloadProgress?.({
        loaded: packetBytes.byteLength,
        total: packetBytes.byteLength,
      });
      return packetBytes.buffer.slice(0);
    }
    if (url.includes("/resource/v2/publish/result/") && method === "DELETE") {
      return { ok: true };
    }
    if (url.includes("/resource/v2/publish/session/") && method === "DELETE") {
      return { ok: true };
    }
    if (url.endsWith("publish")) {
      options?.onUploadProgress?.({ loaded: 50, total: 100 });
      options?.onUploadProgress?.({ loaded: 100, total: 100 });
      options?.onDownloadProgress?.({ loaded: 40, total: 80 });
      options?.onDownloadProgress?.({ loaded: 80, total: 80 });
      return { data: btoa(packet), hash, receipt: "secret-receipt" };
    }
    if (url.endsWith("register")) return { ok: true };
    throw new Error("unexpected api: " + url);
  },
}));
mock.module("../../app/logic/publish/github-actions", () => ({
  ensureBase64: (b: ArrayBuffer) => Buffer.from(b).toString("base64"),
}));

const { prepareProtectedUploads } = await import("../../app/logic/publish/protected-upload");
const json = JSON.stringify({
  item: { id: "app", restype: "quick_app" },
  downloads: { one: {}, two: {} },
  ext: {},
});

function asset(platformId: string, content: BlobPart = "original"): DownloadAssetDescriptor {
  return {
    platformId,
    version: "1",
    encryptOnUpload: true,
    cryptoVersion: 2,
    path: "downloads/app.rpk",
    file: new File([content], "app.rpk"),
  };
}

beforeEach(() => {
  calls.length = 0;
  enabled = true;
  watchface = false;
  chunkedPublish = false;
  injectOffsetConflictOnce = false;
  injectComplete429Once = false;
  uploadedChunks = [];
  receivedBytes = 0;
});

test("watchface rollout is independent of quick apps", async () => {
  const face = json.replace("quick_app", "watchface");
  await expect(prepareProtectedUploads(face, [asset("one")])).rejects.toThrow("尚未开启");
  expect(calls.every((c) => c.url.endsWith("capabilities"))).toBe(true);
  watchface = true;
  const result = await prepareProtectedUploads(face, [asset("one")]);
  expect(JSON.parse(result.json).ext.resourceCryptoV2.one).toBe(hash);
});

test("shared package is protected only once, only ciphertext enters Git", async () => {
  const assets = [asset("one"), asset("two")];
  const result = await prepareProtectedUploads(json, assets);
  expect(calls.filter((c) => c.url.endsWith("publish"))).toHaveLength(1);
  expect(assets[0].file).toBe(assets[1].file);
  expect(await assets[0].file.text()).toBe(packet);
  expect(result.json).not.toContain("secret-receipt");
  const manifest = JSON.parse(result.json);
  expect(manifest.ext.resourceCryptoV2).toEqual({ one: hash, two: hash });
  expect(manifest.downloads.one.sha256).toBe(hash);
  await result.register({ owner: "owner", name: "repo" }, "a".repeat(40));
  expect(calls.at(-1)?.body.devices).toEqual(["one", "two"]);
});

test("description-only edits keep V2 without uploading original or calling API", async () => {
  const result = await prepareProtectedUploads(json, [
    { ...asset("one"), skipUpload: true, existingV2Hash: hash },
  ]);
  expect(JSON.parse(result.json).downloads.one.sha256).toBe(hash);
  expect(calls).toHaveLength(0);
});

test("V1 makes no V2 requests and leaves manifest intact", async () => {
  const result = await prepareProtectedUploads(json, [{ ...asset("one"), cryptoVersion: 1 }]);
  expect(result.json).toBe(json);
  expect(calls).toHaveLength(0);
});

test("stop before upload if service disabled or a trial contains the same file", async () => {
  enabled = false;
  await expect(prepareProtectedUploads(json, [asset("one")])).rejects.toThrow("尚未开启");
  enabled = true;
  await expect(
    prepareProtectedUploads(json, [asset("one")], undefined, [
      { ...asset("two"), encryptOnUpload: false },
    ]),
  ).rejects.toThrow("试用包");
  expect(calls.every((c) => c.url.endsWith("capabilities"))).toBe(true);
});

test("chunked V2 upload emits continuous monotonic intermediate progress across all stages", async () => {
  chunkedPublish = true;
  injectOffsetConflictOnce = true;
  injectComplete429Once = true;

  const payload = new Uint8Array(210 * 1024);
  for (let i = 0; i < payload.length; i++) payload[i] = i & 0xff;

  const events: PublishTransferProgress[] = [];
  const emitter = createPublishProgressEmitter((p) => events.push(p), { minEmitIntervalMs: 0 });

  const result = await prepareProtectedUploads(json, [asset("one", payload)], undefined, [], {
    protectRange: [0.05, 0.85],
    registerRange: [0.9, 1],
    retryDelayMs: 1,
    onTransferProgress: (p) => emitter.emit(p, true),
  });
  await result.register({ owner: "owner", name: "repo" }, "b".repeat(40));

  // Should split 210 KiB into 4 real chunks (64 KiB each) + 1 conflict resync
  const chunkCalls = calls.filter((c) => c.url.includes("/resource/v2/publish/chunk/"));
  expect(chunkCalls.length).toBeGreaterThanOrEqual(4);
  // Complete retried after 429 without restarting init
  expect(calls.filter((c) => c.url.endsWith("/resource/v2/publish/init"))).toHaveLength(1);
  expect(calls.filter((c) => c.url.includes("/resource/v2/publish/complete/"))).toHaveLength(2);
  // Binary download + cleanup called
  expect(
    calls.filter((c) => c.url.includes("/resource/v2/publish/result/") && c.method === "GET"),
  ).toHaveLength(1);

  // Verify all phases appeared and overallProgress is strictly non-decreasing with many intermediate values
  const phases = new Set(events.map((e) => e.phase));
  expect(phases.has("v2-upload")).toBe(true);
  expect(phases.has("v2-encrypt")).toBe(true);
  expect(phases.has("v2-download")).toBe(true);
  expect(phases.has("v2-verify")).toBe(true);
  expect(phases.has("v2-register")).toBe(true);

  const intermediate = events.filter((e) => e.overallProgress > 0.06 && e.overallProgress < 0.84);
  expect(intermediate.length).toBeGreaterThanOrEqual(8);
  for (let i = 1; i < events.length; i++) {
    expect(events[i]!.overallProgress).toBeGreaterThanOrEqual(events[i - 1]!.overallProgress);
  }
  expect(events.at(-1)?.overallProgress).toBe(1);
});

test("legacy V2 fallback still emits upload, encrypt, download and verify progress", async () => {
  chunkedPublish = false;
  const events: PublishTransferProgress[] = [];
  const result = await prepareProtectedUploads(json, [asset("one")], undefined, [], {
    protectRange: [0.1, 0.8],
    registerRange: [0.9, 1],
    onTransferProgress: (p) => events.push(p),
  });
  await result.register({ owner: "owner", name: "repo" }, "c".repeat(40));

  const phases = new Set(events.map((e) => e.phase));
  expect(phases.has("v2-upload")).toBe(true);
  expect(phases.has("v2-encrypt")).toBe(true);
  expect(phases.has("v2-download")).toBe(true);
  expect(phases.has("v2-verify")).toBe(true);
  expect(phases.has("v2-register")).toBe(true);
});

test("resolveV2ChunkSize adapts chunk count across package sizes", () => {
  expect(resolveV2ChunkSize(160 * 1024)).toBe(64 * 1024);
  expect(resolveV2ChunkSize(512 * 1024)).toBe(128 * 1024);
  expect(resolveV2ChunkSize(2 * 1024 * 1024)).toBe(256 * 1024);
  expect(resolveV2ChunkSize(18 * 1024 * 1024)).toBe(512 * 1024);
  expect(resolveV2ChunkSize(18 * 1024 * 1024, 256 * 1024)).toBe(256 * 1024);
});

test("multi-MB chunked V2 upload sends exact-sized ArrayBuffers through real Axios transformRequest", async () => {
  chunkedPublish = true;
  const totalSize = 2 * 1024 * 1024 + 12345; // > 2 MiB (far larger than 512 KiB server chunk cap)
  const payload = new Uint8Array(totalSize);
  for (let i = 0; i < payload.length; i++) payload[i] = (i * 31 + 7) & 0xff;

  await prepareProtectedUploads(json, [asset("one", payload)], undefined, [], {
    retryDelayMs: 1,
  });

  const chunkCalls = calls.filter((c) => c.url.includes("/resource/v2/publish/chunk/"));
  expect(chunkCalls.length).toBe(9); // ceil(2109497 / 262144) = 9

  const defaultTransforms = Array.isArray(axios.defaults.transformRequest)
    ? axios.defaults.transformRequest
    : axios.defaults.transformRequest
      ? [axios.defaults.transformRequest]
      : [];

  const reassembled = new Uint8Array(totalSize);
  let cursor = 0;
  for (const call of chunkCalls) {
    let transformed: any = call.body;
    for (const fn of defaultTransforms) {
      transformed = fn.call({}, transformed, new axios.AxiosHeaders(call.options?.headers));
    }
    expect(transformed instanceof ArrayBuffer).toBe(true);
    expect(transformed.byteLength).toBeLessThanOrEqual(512 * 1024);
    expect(transformed.byteLength).toBeGreaterThan(0);
    reassembled.set(new Uint8Array(transformed), cursor);
    cursor += transformed.byteLength;
  }

  expect(cursor).toBe(totalSize);
  expect(Buffer.compare(Buffer.from(reassembled), Buffer.from(payload))).toBe(0);
});
