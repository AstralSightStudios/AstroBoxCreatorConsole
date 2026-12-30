export const COVER_RATIO_5_4 = 5 / 4;
export const COVER_RATIO_1_1 = 1;
export const COVER_RATIO_TOLERANCE = 0.02;

export function isCoverRatioValid(
  width: number,
  height: number,
  targetRatio: number,
  tolerance = COVER_RATIO_TOLERANCE,
): boolean {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return false;
  }
  return Math.abs(width / height - targetRatio) <= targetRatio * tolerance;
}
