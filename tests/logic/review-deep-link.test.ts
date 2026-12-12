import { expect, test } from "bun:test";
import { reviewPathFromDeepLink } from "../../app/logic/review-deep-link";
import android from "../../src-tauri/tauri.android.conf.json";

test("Android 注册的审核链接指向对应的 PR 详情", () => {
    const [domain] = android.plugins["deep-link"].mobile;
    expect(domain.scheme).toEqual(["astroboxcc"]);
    expect(domain.host).toBe("open");
    const url = `${domain.scheme[0]}://${domain.host}?pr=123`;
    expect(reviewPathFromDeepLink(url)).toBe("/resreview/detail?pr=123");
    expect(reviewPathFromDeepLink("astroboxcc://open/?pr=7")).toBe("/resreview/detail?pr=7");
});

test("登录回调、无效主机和无效 PR 不触发审核跳转", () => {
    for (const url of [
        "astroboxcc://auth/callback?pr=1",
        "astroboxcc://open.example?pr=1",
        "astroboxcc://open/other?pr=1",
        "https://open?pr=1",
        "astroboxcc://open",
        "astroboxcc://open?pr=0",
        "astroboxcc://open?pr=-1",
        "astroboxcc://open?pr=1.2",
        "astroboxcc://open?pr=9007199254740992",
        "astroboxcc://open?pr=1&pr=2",
    ]) {
        expect(reviewPathFromDeepLink(url)).toBeNull();
    }
});
