import { describe, expect, test } from "bun:test";
import { serverPageSlice } from "~/logic/pagination";

describe("serverPageSlice", () => {
  test("没有数据时是空的第 1 页", () => {
    expect(serverPageSlice(undefined, { page: 1, pageSize: 20 })).toEqual({
      items: [],
      page: 1,
      pageCount: 1,
      pageSize: 20,
      total: 0,
      from: 0,
      to: 0,
    });
  });

  test("区间按服务端的总数和页码算，而不是按本页条数", () => {
    const slice = serverPageSlice(
      { items: ["a", "b", "c"], total: 1203, page: 61, pageSize: 20 },
      { page: 61, pageSize: 20 },
    );
    expect(slice.pageCount).toBe(61);
    expect(slice.from).toBe(1201);
    expect(slice.to).toBe(1203);
    expect(slice.total).toBe(1203);
  });

  test("服务端把越界页码夹回后，以服务端返回的页码为准", () => {
    const slice = serverPageSlice(
      { items: ["x"], total: 41, page: 3, pageSize: 20 },
      { page: 99, pageSize: 20 },
    );
    expect(slice.page).toBe(3);
    expect(slice.from).toBe(41);
  });

  test("页大小以服务端为准，页码不会超过总页数", () => {
    const slice = serverPageSlice(
      { items: [], total: 0, page: 7, pageSize: 50 },
      { page: 7, pageSize: 20 },
    );
    expect(slice.pageSize).toBe(50);
    expect(slice.page).toBe(1);
    expect(slice.from).toBe(0);
  });
});
