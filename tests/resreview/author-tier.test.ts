import { expect, mock, test } from "bun:test";

const calls: string[] = [];
let vip = "CreatorPro";
let failure = false;
class ErrorResponse extends Error {
  constructor(public status: number) {
    super("temporarily unavailable");
  }
}
mock.module("../../app/api/astrobox/request", () => ({
  ApiError: ErrorResponse,
  sendApiRequest: async (url: string, _method: string, _token?: string, body?: { username?: string }) => {
    calls.push(url);
    if (url !== "/account/profile" || failure) throw new ErrorResponse(503);
    if (body?.username === "missing") throw new ErrorResponse(404);
    return { userId: "a", username: body?.username, displayName: body?.username === "xy" ? "  新名字  " : "  ", avatar: "", vip, resources: [{ id: " one ", name: "已发布作品", downloads: 42 }] };
  },
}));
const { resolveAuthorProStatuses, hasCreatorPro, authorLabel } = await import("../../app/routes/resreview/owner-pro");
const { checkPaidFreeRatioForAuthor } = await import("../../app/routes/resreview/utils/paid-ratio");

test("reviewer reads the public, effective tier without requesting admin data", async () => {
  expect((await resolveAuthorProStatuses(["xy"])).xy.state).toBe("no-auth");
  const r = await resolveAuthorProStatuses(["xy", " xy "], "reviewer");
  expect(calls).toEqual(["/account/profile"]);
  expect(r.xy).toEqual({
    state: "found",
    user: { userId: "a", displayName: "新名字", vip: "CreatorPro", avatar: "", resources: [{ id: "one", name: "已发布作品", downloads: 42 }] },
  });
  expect(
    (
      await checkPaidFreeRatioForAuthor({
        authorName: "xy",
        authorStatus: r.xy,
        astroboxToken: "reviewer",
        githubToken: "reader",
        newEntryPaidType: "paid",
        newEntryId: "x",
      })
    ).status,
  ).toBe("pro");
  expect(hasCreatorPro("CreatorPlus")).toBe(false);
});
test("transient failures, mismatches and tier changes can be rechecked", async () => {
  expect((await resolveAuthorProStatuses(["missing"], "r")).missing.state).toBe("not-found");
  failure = true;
  expect((await resolveAuthorProStatuses(["xy"], "r")).xy.state).toBe("error");
  failure = false;
  vip = "unavailable";
  expect((await resolveAuthorProStatuses(["xy"], "r")).xy.state).toBe("error");
  vip = "CreatorPlus";
  const r = await resolveAuthorProStatuses(["xy"], "r");
  expect(r.xy).toMatchObject({ state: "found", user: { vip: "CreatorPlus" } });
  expect(calls.every((p) => p === "/account/profile")).toBe(true);
});

test("use display names only for matched authors and fall back to the manifest", async () => {
  const statuses = await resolveAuthorProStatuses(["xy", "legacy", "missing"], "r");
  expect(authorLabel("xy", statuses.xy)).toBe("新名字");
  expect(authorLabel("legacy", statuses.legacy)).toBe("legacy");
  expect(authorLabel("missing", statuses.missing)).toBe("missing");
  expect(authorLabel("unbound")).toBe("unbound");
});
