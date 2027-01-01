import { adminPackageTarget, fetchReviewPackage, packageTarget, type PackageScope } from "~/api/astrobox/review-package";
import type { PrResourcePreview, ResourcePackagePreview } from "./types";
import { AdminApi } from "~/api/astrobox/admin";
import { decryptAes256Ecb } from "~/logic/publish/decryption";

export type ReviewDecryptOutcome =
  | { status: "decrypted"; bytes: Uint8Array }
  /** 服务端没登记这份密文：不是加密包体，或作者换了包体却没重新登记密钥。 */
  | { status: "noKey" }
  | { status: "failed"; reason: string };

type FetchKey = (body: {
  resourceId: string;
  encryptedFileHash: string;
}) => Promise<{ key: string }>;

function httpStatus(error: unknown) {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : undefined;
}

/**
 * 按密文哈希向服务端取审核解密密钥。返回 `null` 表示这份内容不是已登记
 * 的加密包体（普通明文包也会走这里，因此 404 不是错误）。
 *
 * 取密钥失败时直接抛错，交给调用方决定是中止下载还是降级保存原包。
 */
export async function resolveReviewPackageKey(
  resourceId: string,
  encryptedFileHash: string,
  fetchKey: FetchKey = AdminApi.review.resourceFileKey,
): Promise<string | null> {
  try {
    const { key } = await fetchKey({ resourceId, encryptedFileHash });
    return key;
  } catch (error) {
    switch (httpStatus(error)) {
      case 404:
        return null;
      case 403:
        throw new Error("没有审核解密权限（需要 admin / moderator 角色）");
      case 409:
        if ((error as { data?: { error?: string } })?.data?.error === "v2_export_disabled" ||
            (error instanceof Error && error.message === "v2_export_disabled")) {
          throw new Error("V2 受保护包不支持导出，请勿按普通包下载。");
        }
        throw new Error("同一份密文登记了不同的密钥");
      default:
        throw new Error(
          `取密钥失败：${error instanceof Error ? error.message : String(error)}`,
        );
    }
  }
}

/**
 * 审核时解开加密包体：按密文哈希向服务端取密钥（需要审核角色，每次都记审计），
 * 解出明文后由调用方照常跑包体内容校验或直接落盘。
 */
export async function decryptReviewPackage(
  ciphertext: Uint8Array,
  resourceId: string,
  encryptedFileHash: string,
  fetchKey: FetchKey = AdminApi.review.resourceFileKey,
): Promise<ReviewDecryptOutcome> {
  let key: string | null;
  try {
    key = await resolveReviewPackageKey(resourceId, encryptedFileHash, fetchKey);
  } catch (error) {
    return {
      status: "failed",
      reason: error instanceof Error ? error.message : String(error),
    };
  }
  if (key === null) return { status: "noKey" };
  try {
    return { status: "decrypted", bytes: await decryptAes256Ecb(ciphertext, key) };
  } catch (error) {
    return { status: "failed", reason: error instanceof Error ? error.message : String(error) };
  }
}

/** The server verifies the submitted version and delivers that file only. */
export async function readScopedPackage(
  scope: PackageScope,
  resourceId: string,
  file: string,
  kind: "正式包" | "试用包",
  hash: string,
): Promise<ReviewDecryptOutcome> {
  try {
    const bytes = await fetchReviewPackage(packageTarget(scope, resourceId, file, kind, hash));
    return { status: "decrypted", bytes };
  } catch (error) {
    return { status: "failed", reason: error instanceof Error ? error.message : String(error) };
  }
}

/** 沿用包体下载的审核接口，受委托的审核员只能申请当前 PR 对应版本的明文。 */
export async function requestReviewRpk(
  preview: PrResourcePreview,
  pkg: Pick<ResourcePackagePreview, "fileName" | "kind">,
  resourceId: string,
  hash: string,
): Promise<ReviewDecryptOutcome> {
  if (preview.reviewScope) {
    return readScopedPackage(preview.reviewScope, resourceId, pkg.fileName, pkg.kind, hash);
  }
  try {
    const bytes = await fetchReviewPackage(adminPackageTarget({
      resourceId,
      repoOwner: preview.entry.repo_owner,
      repoName: preview.entry.repo_name,
      ref: preview.entry.repo_commit_hash || preview.ref,
      file: pkg.fileName,
      hash,
    }));
    return { status: "decrypted", bytes };
  } catch (error) {
    return { status: "failed", reason: error instanceof Error ? error.message : "申请审核解密失败" };
  }
}
