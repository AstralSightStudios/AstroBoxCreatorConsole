import { useEffect, useState } from "react";

/** 值稳定 `delay` 毫秒后才更新，用于搜索框：每敲一个字就请求一次服务端太浪费。 */
export function useDebouncedValue<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}
