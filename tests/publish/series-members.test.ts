import { expect, test } from "bun:test";
import { sameSeriesMembers, seriesMemberError } from "../../app/logic/publish/series-members";
import { buildCreateSubmissionRequest, buildEditSubmissionRequest } from "../../app/logic/publish/submission-protocol";
import { inspectManifestStructure } from "../../app/logic/publish/manifest-schema";
import { canApproveSeriesChild, type OpenSubmissionMeta } from "../../app/routes/resreview/series-review";

test("series limits apply to drafts, publication, manifest and both submission modes", async () => {
  const ids = Array.from({ length: 24 }, (_, i) => "model." + i);
  expect(seriesMemberError("host", ids)).toBeNull();
  expect(seriesMemberError("host", ["model"], true)).toBeNull();
  for (const list of [["only"], ["host", "child"], ["a", "A"], [...ids, "extra"]]) {
    expect(seriesMemberError("host", list)).toBeTruthy();
    const issues = inspectManifestStructure({
      item: { restype: "series", id: "host" }, downloads: {},
      ext: { series: { items: list.map(resourceId => ({ resourceId })) } },
    });
    expect(issues.some(i => i.path === "ext.series.items")).toBeTrue();
  }
  expect(sameSeriesMembers(["a","b"],["b","a"])).toBeTrue();
  expect(sameSeriesMembers(["a","b"],["b","c"])).toBeFalse();
  expect((await buildCreateSubmissionRequest(null, ids)).depends_on_resources).toEqual(ids);
  await expect(buildCreateSubmissionRequest(null, [...ids,"extra"])).rejects.toThrow();
  await expect(buildEditSubmissionRequest({
    originalId: "host", baseEntryDigest: "digest", baseCatalogCommit: "commit",
    dependsOnResources: [...ids, "extra"],
  })).rejects.toThrow();
});

test("quick approval only includes the same author's declared new models", () => {
  const meta = (id: string, login: string, mode: string) => ({
    entry: { id, restype: id === "host" ? "series" : "watchface" },
    pull: { number: id === "host" ? 1 : 2, user: { login }, head: { sha: "sha" } },
    request: { mode, depends_on_resources: id === "host" ? ["a", "b"] : undefined },
  }) as OpenSubmissionMeta;
  const parent = meta("host", "Alice", "create");
  const members = ["a", "b"];
  expect(canApproveSeriesChild(parent, meta("a", "alice", "create"), members)).toBeTrue();
  for (const child of [meta("a", "bob", "create"), meta("b", "Alice", "edit"), meta("c", "Alice", "create")]) {
    expect(canApproveSeriesChild(parent, child, members)).toBeFalse();
  }
});
