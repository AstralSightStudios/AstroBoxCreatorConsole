import { describe, expect, test } from "bun:test";
import {
  applyExistingPackageVersionFixes,
  applyVersionCodeBackfills,
  applyWatchfaceVersionCorrections,
  collectExistingPackageVersionFixes,
  collectVersionCodeBackfills,
  type VersionCodeBackfill,
} from "../../app/logic/publish/version-code-backfill";
import type { DownloadInput } from "../../app/routes/resource/publish/components/types";

/** 真实小米表盘前 64 字节：magic + offset4 版本 02 01 01（1.1.2）。 */
const REAL_XIAOMI_HEADER = new Uint8Array([
  0x5a, 0xa5, 0x34, 0x12, 0x02, 0x01, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x08, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x02, 0x00, 0x06, 0x00, 0x38, 0x0e, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x30, 0x30, 0x30, 0x30, 0x30, 0x30, 0x30, 0x30,
  0x30, 0x30, 0x30, 0x30, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00,
]);

function binFile(name = "watchface.bin"): File {
  return new File([REAL_XIAOMI_HEADER], name, {
    type: "application/octet-stream",
  });
}

function makeRow(
  partial: Partial<DownloadInput> & { uid: string },
): DownloadInput {
  return {
    platformId: "xmws4",
    version: "1.1.2",
    file: null,
    ...partial,
  } as DownloadInput;
}

function existingRow(
  partial: Partial<DownloadInput> & { uid: string },
): DownloadInput {
  const path = partial.existingFileName ?? "downloads/watch.bin";
  return makeRow({
    existingFileName: path,
    file: {
      id: `upload-${partial.uid}`,
      name: path.split("/").pop() || "watch.bin",
      url: "",
      file: new File([new Uint8Array()], path.split("/").pop() || "watch.bin"),
      pathOverride: path,
      skipUpload: true,
    },
    ...partial,
  });
}

describe("version-code-backfill: collectVersionCodeBackfills", () => {
  test("versionCode 一律读包体，共用包体按路径去重", async () => {
    const shared = "downloads/shared.bin";
    const rows = [
      existingRow({
        uid: "a",
        version: "1.1.2",
        existingFileName: "downloads/watch.bin",
      }),
      existingRow({ uid: "b", version: "", existingFileName: shared }),
      // 展示版本与包体内部版本不一致：不能拿它反推 versionCode。
      existingRow({ uid: "c", version: "9.9.9", existingFileName: shared }),
    ];
    let loads = 0;
    const backfills = await collectVersionCodeBackfills({
      rows,
      loadPackage: async () => {
        loads += 1;
        return binFile();
      },
      catalogMode: true,
    });

    expect(loads).toBe(2);
    const byUid = new Map(backfills.map((item) => [item.uid, item]));
    expect(byUid.get("a")?.versionCode).toBe(65794);
    expect(byUid.get("b")?.versionCode).toBe(65794);
    expect(byUid.get("b")?.version).toBe("1.1.2");
    expect(byUid.get("b")?.previousVersionCode).toBe(65794);
    expect(byUid.get("c")?.versionCode).toBe(65794);
  });

  test("PR 编辑不写递增基线", async () => {
    const rows = [existingRow({ uid: "a" })];
    const backfills = await collectVersionCodeBackfills({
      rows,
      loadPackage: async () => binFile(),
      catalogMode: false,
    });
    expect(backfills[0]?.versionCode).toBe(65794);
    expect(backfills[0]?.previousVersionCode).toBeUndefined();
  });

  test("已填写或读取失败的行不产生回填", async () => {
    const rows = [
      existingRow({ uid: "filled", versionCode: 5 }),
      existingRow({ uid: "broken", existingFileName: "downloads/broken.rpk" }),
      makeRow({ uid: "local-upload", version: "1.1.2" }),
    ];
    const errors: string[] = [];
    const backfills = await collectVersionCodeBackfills({
      rows,
      loadPackage: async () => {
        throw new Error("boom");
      },
      catalogMode: false,
      onError: (row) => errors.push(row.uid),
    });
    expect(backfills).toEqual([]);
    expect(errors).toEqual(["broken"]);
  });
});

describe("version-code-backfill: applyVersionCodeBackfills", () => {
  test("只补仍为空且包体路径未变的行", () => {
    const backfill: VersionCodeBackfill = {
      uid: "a",
      fileName: "downloads/watch.bin",
      version: "1.1.2",
      versionCode: 65794,
      previousVersionCode: 65794,
    };
    const rows = [
      existingRow({ uid: "a", version: "" }),
      existingRow({ uid: "b", versionCode: 1 }),
      existingRow({ uid: "c", existingFileName: "downloads/other.bin" }),
    ];
    const result = applyVersionCodeBackfills(rows, [
      backfill,
      {
        uid: "b",
        fileName: "downloads/watch.bin",
        versionCode: 65794,
      },
    ]);

    expect(result[0].versionCode).toBe(65794);
    expect(result[0].version).toBe("1.1.2");
    expect(result[0].previousVersionCode).toBe(65794);
    expect(result[1].versionCode).toBe(1);
    expect(result[2].versionCode).toBeUndefined();
  });

  test("读取期间被替换的包体不再回填", () => {
    const rows = [
      existingRow({ uid: "a", existingFileName: "downloads/new.bin" }),
    ];
    const result = applyVersionCodeBackfills(rows, [
      { uid: "a", fileName: "downloads/old.bin", versionCode: 1 },
    ]);
    expect(result[0].versionCode).toBeUndefined();
  });

  test("没有回填结果时原样返回", () => {
    const rows = [existingRow({ uid: "a" })];
    expect(applyVersionCodeBackfills(rows, [])).toBe(rows);
  });
});

describe("version-code-backfill: 表盘包内版本与 manifest 不一致校正", () => {
  /** offset 4..6 全 0：历史 Re:Zero Q版便当 v1/v2 未写入内部版本的 .face。 */
  function zeroVersionFile(name = "ChibiBento.face"): File {
    const bytes = new Uint8Array(REAL_XIAOMI_HEADER);
    bytes[4] = 0;
    bytes[5] = 0;
    bytes[6] = 0;
    return new File([bytes], name, { type: "application/octet-stream" });
  }

  test("manifest 写 2 但包内为 0 时产出校正，并按包体版本覆盖行", async () => {
    const rows = [
      existingRow({ uid: "a", version: "2", versionCode: 2 }),
    ];
    const fixes = await collectExistingPackageVersionFixes({
      rows,
      loadPackage: async () => zeroVersionFile(),
      catalogMode: true,
      checkWatchfaceVersion: true,
    });
    expect(fixes.backfills).toEqual([]);
    expect(fixes.corrections).toHaveLength(1);
    expect(fixes.corrections[0]).toMatchObject({
      uid: "a",
      declaredVersion: "2",
      declaredVersionCode: 2,
      version: "0.0.0",
      versionCode: 0,
    });
    const updated = applyExistingPackageVersionFixes(rows, fixes);
    expect(updated[0].version).toBe("0.0.0");
    expect(updated[0].versionCode).toBe(0);
    expect(updated[0].versionLocked).toBe(true);
    expect(updated[0].versionSource).toBe("package");
  });

  test("一致的表盘和缺失 versionCode 的行一起处理且共用包体只读一次", async () => {
    const shared = "downloads/shared.face";
    const rows = [
      existingRow({ uid: "ok", version: "1.1.2", versionCode: 65794, existingFileName: shared }),
      existingRow({ uid: "missing", version: "", existingFileName: shared }),
    ];
    let loads = 0;
    const fixes = await collectExistingPackageVersionFixes({
      rows,
      loadPackage: async () => {
        loads += 1;
        return binFile();
      },
      catalogMode: false,
      checkWatchfaceVersion: true,
    });
    expect(loads).toBe(1);
    expect(fixes.corrections).toEqual([]);
    expect(fixes.backfills).toHaveLength(1);
    expect(fixes.backfills[0]).toMatchObject({ uid: "missing", versionCode: 65794 });
  });

  test("非表盘资源不触发包内版本校正，读取失败不影响其它行", async () => {
    const rows = [
      existingRow({ uid: "a", version: "1.0.0", versionCode: 1, existingFileName: "downloads/app.rpk" }),
      existingRow({ uid: "b", version: "2", versionCode: 2, existingFileName: "downloads/bad.face" }),
    ];
    const errors: string[] = [];
    const fixes = await collectExistingPackageVersionFixes({
      rows,
      loadPackage: async (row) => {
        if (row.uid === "b") throw new Error("boom");
        return new File(
          [
            new TextEncoder().encode(
              'PK\x03\x04{"package":"com.example.app","versionName":"1.0.0","versionCode":1}',
            ),
          ],
          "app.rpk",
        );
      },
      catalogMode: false,
      checkWatchfaceVersion: true,
      onError: (row) => errors.push(row.uid),
    });
    expect(fixes.corrections).toEqual([]);
    expect(errors).toEqual(["b"]);
  });

  test("读取期间被替换或手改版本号的校正不生效", () => {
    const rows = [
      existingRow({ uid: "a", version: "2", versionCode: 2, existingFileName: "downloads/new.face" }),
      existingRow({ uid: "b", version: "3", versionCode: 3 }),
    ];
    expect(
      applyWatchfaceVersionCorrections(rows, [
        { uid: "a", fileName: "downloads/old.face", version: "0.0.0", versionCode: 0, declaredVersionCode: 2 },
        { uid: "b", fileName: rows[1].existingFileName!, version: "0.0.0", versionCode: 0, declaredVersionCode: 2 },
      ]),
    ).toBe(rows);
  });
});
