/**
 * 有界并发地映射一组任务，结果保持输入顺序。
 *
 * 用于自动检查里并行拉取包体/图片，同时把在途请求数限制在 GitHub 能稳定
 * 承受的范围内，避免瞬时并发过高触发 raw CDN 429 或 REST 二次限流。
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const concurrency = Math.max(1, Math.min(Math.floor(limit), items.length));
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  const runners = Array.from({ length: concurrency }, async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  });

  await Promise.all(runners);
  return results;
}
