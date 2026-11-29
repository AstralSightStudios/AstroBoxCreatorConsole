import { describe, expect, test } from "bun:test";
import {
  UNLISTED_HIDDEN_TAG,
  UNLISTED_SEARCHABLE_TAG,
  inspectVisibility,
  readVisibilityFromExt,
  readVisibilityFromTags,
  setVisibilityTags,
  writeVisibilityExt,
} from "~/logic/publish/visibility";
import { NSFW_TAG, hasNsfwTag, setNsfwTag, visibleTags } from "~/logic/publish/nsfw";

describe("publish visibility system tags", () => {
  test("coexists cleanly with NSFW tag and visibleTags strips all system markers", () => {
    const base = ["表盘", "效率", "极简"];
    const withNsfw = setNsfwTag(base, true);
    const withSearchable = setVisibilityTags(withNsfw, "searchable");

    expect(hasNsfwTag(withSearchable)).toBe(true);
    expect(readVisibilityFromTags(withSearchable)).toBe("searchable");
    expect(visibleTags(withSearchable)).toEqual(base);

    const toggledNsfwOff = setNsfwTag(withSearchable, false);
    expect(hasNsfwTag(toggledNsfwOff)).toBe(false);
    expect(readVisibilityFromTags(toggledNsfwOff)).toBe("searchable");

    const switchedHidden = setVisibilityTags(toggledNsfwOff, "hidden");
    expect(switchedHidden).not.toContain(UNLISTED_SEARCHABLE_TAG);
    expect(switchedHidden).toContain(UNLISTED_HIDDEN_TAG);
    expect(readVisibilityFromTags(switchedHidden)).toBe("hidden");

    const backPublic = setVisibilityTags(switchedHidden, "public");
    expect(backPublic).toEqual(base);
  });

  test("writes and reads manifest.ext.unlisted preserving other ext keys", () => {
    const start = JSON.stringify({ nsfw: { reason: "恐怖" } }, null, 2);
    const searchable = writeVisibilityExt(start, "searchable");
    expect(readVisibilityFromExt(searchable)).toBe("searchable");
    expect(JSON.parse(searchable)).toEqual({
      nsfw: { reason: "恐怖" },
      unlisted: { mode: "searchable" },
    });

    const cleared = writeVisibilityExt(searchable, "public");
    expect(readVisibilityFromExt(cleared)).toBe("public");
    expect(JSON.parse(cleared)).toEqual({ nsfw: { reason: "恐怖" } });
  });

  test("inspectVisibility flags mismatched or conflicting tags/ext", () => {
    expect(
      inspectVisibility(["表盘", UNLISTED_SEARCHABLE_TAG], {
        unlisted: { mode: "searchable" },
      }).problems,
    ).toEqual([]);

    expect(
      inspectVisibility(["表盘", UNLISTED_HIDDEN_TAG], {}).problems.length,
    ).toBeGreaterThan(0);

    expect(
      inspectVisibility(
        ["表盘", UNLISTED_SEARCHABLE_TAG, UNLISTED_HIDDEN_TAG],
        { unlisted: { mode: "hidden" } },
      ).problems.length,
    ).toBeGreaterThan(0);

    expect(
      inspectVisibility(["表盘"], { unlisted: { mode: "searchable" } }).problems
        .length,
    ).toBeGreaterThan(0);
  });
});
