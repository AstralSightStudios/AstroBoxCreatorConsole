import { describe, expect, test } from "bun:test";
import {
  COVER_RATIO_1_1,
  COVER_RATIO_5_4,
  isCoverRatioValid,
} from "../../app/logic/community-cover";

describe("community cover ratio", () => {
  test("accepts landscape 5:4 within tolerance", () => {
    expect(isCoverRatioValid(1000, 800, COVER_RATIO_5_4)).toBe(true);
    expect(isCoverRatioValid(1280, 1024, COVER_RATIO_5_4)).toBe(true);
    expect(isCoverRatioValid(1024, 820, COVER_RATIO_5_4)).toBe(true);
  });

  test("rejects portrait, square and wide ratios for 5:4", () => {
    expect(isCoverRatioValid(800, 1000, COVER_RATIO_5_4)).toBe(false);
    expect(isCoverRatioValid(1000, 1000, COVER_RATIO_5_4)).toBe(false);
    expect(isCoverRatioValid(1920, 1080, COVER_RATIO_5_4)).toBe(false);
    expect(isCoverRatioValid(1000, 700, COVER_RATIO_5_4)).toBe(false);
  });

  test("accepts only square covers for 1:1 announcements", () => {
    expect(isCoverRatioValid(900, 900, COVER_RATIO_1_1)).toBe(true);
    expect(isCoverRatioValid(1000, 800, COVER_RATIO_1_1)).toBe(false);
    expect(isCoverRatioValid(1001, 1000, COVER_RATIO_1_1)).toBe(true);
  });

  test("rejects invalid dimensions", () => {
    expect(isCoverRatioValid(0, 800, COVER_RATIO_5_4)).toBe(false);
    expect(isCoverRatioValid(1000, -1, COVER_RATIO_5_4)).toBe(false);
    expect(isCoverRatioValid(Number.NaN, 800, COVER_RATIO_5_4)).toBe(false);
  });
});
