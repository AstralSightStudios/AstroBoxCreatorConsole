import { describe, expect, test } from "bun:test";
import {
  applyPaidPackageEncryptionDefaults,
  shouldAutoEncryptPaidPackages,
  type PaidEncryptionRow,
} from "../../app/logic/publish/paid-encryption";

type Row = PaidEncryptionRow & {
  uid: string;
  platformId: string;
  version: string;
};

function row(overrides: Partial<Row> = {}): Row {
  return {
    uid: "row-1",
    platformId: "watch",
    version: "1.0.0",
    file: { id: "upload-1", file: new File([], "app.rpk") },
    ...overrides,
  };
}

describe("付费资源包体自动加密", () => {
  test("付费与强制付费且具备加密权限时自动生效", () => {
    expect(shouldAutoEncryptPaidPackages("paid", true)).toBe(true);
    expect(shouldAutoEncryptPaidPackages("force_paid", true)).toBe(true);
    expect(shouldAutoEncryptPaidPackages("free", true)).toBe(false);
    expect(shouldAutoEncryptPaidPackages("", true)).toBe(false);
    expect(shouldAutoEncryptPaidPackages("paid", false)).toBe(false);
  });

  test("只为本次上传的新包体开启加密", () => {
    const pending = row({ uid: "pending", encryptOnUpload: false });
    const already = row({ uid: "already", encryptOnUpload: true });
    const existing = row({
      uid: "existing",
      file: { id: "old", skipUpload: true },
      encryptOnUpload: false,
    });
    const empty = row({ uid: "empty", file: null, encryptOnUpload: false });

    const rows = [pending, already, existing, empty];
    const next = applyPaidPackageEncryptionDefaults(
      rows,
      "paid",
      true,
    );
    expect(next.map((item) => item.encryptOnUpload)).toEqual([
      true,
      true,
      false,
      false,
    ]);
    expect(next).not.toBe(rows);
  });

  test("没有需要修改的行时保持原数组引用", () => {
    const rows = [
      row({ uid: "existing", file: { skipUpload: true } }),
      row({ uid: "empty", file: null }),
    ];
    expect(
      applyPaidPackageEncryptionDefaults(rows, "force_paid", true),
    ).toBe(rows);
  });

  test("免费资源或没有加密权限时不改动", () => {
    const rows = [row({ encryptOnUpload: false })];
    expect(applyPaidPackageEncryptionDefaults(rows, "free", true)).toBe(rows);
    expect(applyPaidPackageEncryptionDefaults(rows, "paid", false)).toBe(rows);
  });
});
