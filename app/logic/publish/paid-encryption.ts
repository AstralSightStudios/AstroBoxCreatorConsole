import {
  canTogglePackageEncryption,
  type PackageSharingRow,
} from "./package-sharing";
import { isPaidDirectoryType } from "./paid-type-consistency";

export interface PaidEncryptionRow extends PackageSharingRow {
  encryptOnUpload?: boolean;
}

/**
 * 付费 / 强制付费资源是否应自动为本次上传的包体开启加密。
 *
 * Sandbox 或当前账号没有加密权限时仍遵守原有功能门槛，不在后台偷偷写入
 * 一个界面不可见、服务端也无法使用的加密状态。
 */
export function shouldAutoEncryptPaidPackages(
  paidType: string | undefined,
  encryptionAvailable: boolean,
): boolean {
  return encryptionAvailable && isPaidDirectoryType(paidType);
}

/**
 * 给可重新上传的正式包体补齐默认加密状态。
 *
 * 只处理本次会上传的新包体：编辑模式下沿用仓库旧文件的行无法原地重新加密，
 * 保持原状；没有包体的行等导入文件时再由上传入口自动开启。
 * 函数在无需修改时返回原数组，方便 React 保持状态引用稳定。
 */
export function applyPaidPackageEncryptionDefaults<T extends PaidEncryptionRow>(
  rows: T[],
  paidType: string | undefined,
  encryptionAvailable: boolean,
): T[] {
  if (!shouldAutoEncryptPaidPackages(paidType, encryptionAvailable)) return rows;

  let changed = false;
  const next = rows.map((row) => {
    if (row.encryptOnUpload === true || !canTogglePackageEncryption(row)) {
      return row;
    }
    changed = true;
    return { ...row, encryptOnUpload: true };
  });
  return changed ? next : rows;
}
