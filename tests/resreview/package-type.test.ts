import { describe, expect, test } from "bun:test";
import { detectPackageType } from "../../app/routes/resreview/rule-checks";
import { pack } from "../publish/canopus-fixtures";

/** 与真实 .canopus 一致的清单：target 绑定版本，带完整版本信息。 */
const canopusBytes = pack({
  schema: 1,
  module_id: "hello_module",
  version: "1.2.0",
  version_code: 12,
  canopus_abi: "2",
  artifacts: [{ target_id: "xiaomi-band-11-4.100.155", path: "artifacts/xiaomi-band-11-4.100.155/module.elf" }],
});

describe("审核页包体类型识别", () => {
  test("清单完整的 tar 识别为 Canopus 模块", async () => {
    expect(await detectPackageType(canopusBytes, "module.canopus", canopusBytes.length)).toBe("canopus");
  });

  test("GNU tar 魔数（ustar 后跟空格）同样识别", async () => {
    const gnu = new Uint8Array(canopusBytes);
    gnu[262] = 0x20; // GNU magic 的第 6 字节
    gnu[263] = 0;
    expect(await detectPackageType(gnu, "module.canopus")).toBe("canopus");
  });

  test("有 tar 头但清单不合法时回退 binary", async () => {
    const broken = pack({ module_id: "hello_module" });
    expect(await detectPackageType(broken, "broken.canopus")).toBe("binary");
  });

  test("非 tar 二进制仍是 binary，表盘与 zip 识别不受影响", async () => {
    expect(await detectPackageType(new Uint8Array([1, 2, 3]), "x.bin")).toBe("binary");
    expect(await detectPackageType(new Uint8Array([0x5a, 0xa5, 0x34, 0x12]), "x.bin")).toBe("watchface");
    expect(await detectPackageType(new TextEncoder().encode("PK\x03\x04data"), "x.zip")).toBe("zip");
  });
});
