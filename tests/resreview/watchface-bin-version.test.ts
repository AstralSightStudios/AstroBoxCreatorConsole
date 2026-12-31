import { describe, expect, test } from "bun:test";
import {
  compareWatchfaceVersion,
  readPackageVersion,
} from "../../app/logic/publish/package-version";

/**
 * PR #4524（Re:Zero Q版便当 979826215704）的前 64 字节真实表盘头。
 * offset 0..3 是魔数 5a a5 34 12，offset 4..6 是 bin_ver（patch, minor, major），
 * offset 40..51 是 12 位表盘 ID。
 */
function chibiBentoFace(binVer: [number, number, number]): File {
  const bytes = new Uint8Array(64);
  bytes.set([0x5a, 0xa5, 0x34, 0x12], 0);
  bytes.set(binVer, 4);
  bytes.set([0x00, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00], 16);
  bytes[32] = 0x5c;
  bytes[33] = 0xba;
  bytes[34] = 0x17;
  bytes.set(new TextEncoder().encode("979826215704"), 40);
  return new File([bytes], "ChibiBento.face", { type: "application/octet-stream" });
}

describe("PR 审核：表盘包内 bin_ver 与 manifest versionCode", () => {
  test("v1/v2 未写 bin_ver（00 00 00）但 manifest 写 1/2 时会被检查出来", async () => {
    const info = await readPackageVersion(chibiBentoFace([0, 0, 0]));
    expect(info.source).toBe("xiaomi-bin");
    expect(info.identity).toBe("979826215704");
    expect(info.versionCode).toBe(0);
    expect(compareWatchfaceVersion(info, [1]).status).toBe("mismatch");
    expect(compareWatchfaceVersion(info, [2]).status).toBe("mismatch");
  });

  test("v3 修复写入 03 00 00 后与 manifest versionCode 3 一致", async () => {
    const info = await readPackageVersion(chibiBentoFace([3, 0, 0]));
    expect(info.version).toBe("0.0.3");
    expect(info.versionCode).toBe(3);
    expect(compareWatchfaceVersion(info, [3]).status).toBe("match");
  });
});
