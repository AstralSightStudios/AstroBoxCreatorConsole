import { describe, expect, test } from "bun:test";
import { mapWithConcurrency } from "../../app/routes/resreview/utils/concurrency";

describe("mapWithConcurrency", () => {
  test("空数组直接返回空结果", async () => {
    expect(await mapWithConcurrency([], 4, async (x: number) => x)).toEqual([]);
  });

  test("限制在途并发且结果保持输入顺序", async () => {
    const items = [1, 2, 3, 4, 5, 6, 7];
    let active = 0;
    let peak = 0;
    const result = await mapWithConcurrency(
      items,
      3,
      (item) =>
        new Promise<number>((resolve) => {
          active += 1;
          peak = Math.max(peak, active);
          // 故意让后面的任务先完成，验证输出顺序仍按输入排列。
          setTimeout(() => {
            active -= 1;
            resolve(item * 10);
          }, (items.length - item) * 5);
        }),
    );

    expect(result).toEqual(items.map((i) => i * 10));
    expect(peak).toBe(3);
  });

  test("limit 大于任务数时按任务数启动", async () => {
    let active = 0;
    let peak = 0;
    const result = await mapWithConcurrency([1, 2], 8, async (item) => {
      active += 1;
      peak = Math.max(peak, active);
      await Promise.resolve();
      active -= 1;
      return item;
    });
    expect(result).toEqual([1, 2]);
    expect(peak).toBe(2);
  });
});
