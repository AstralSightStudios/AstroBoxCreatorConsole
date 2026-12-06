import { describe, expect, test } from "bun:test";
import {
  getCcLangTag,
  resolveCcLangFromLocale,
  translateCc,
} from "../../app/i18n/core";
import {
  hasInternationalSupportContact,
  isInternationalSupportContact,
} from "../../app/api/astrobox/profile";

describe("CreatorConsole i18n & international support contacts", () => {
  test("resolves BCP 47 locales to supported CreatorConsole languages", () => {
    expect(resolveCcLangFromLocale("ja-JP")).toBe("ja");
    expect(resolveCcLangFromLocale("ja")).toBe("ja");
    expect(resolveCcLangFromLocale("zh-CN")).toBe("zh_CN");
    expect(resolveCcLangFromLocale("zh_TW")).toBe("zh_CN");
    expect(resolveCcLangFromLocale("en-GB")).toBe("en_US");
    expect(resolveCcLangFromLocale("fr-FR")).toBe("en_US");
    expect(getCcLangTag("ja")).toBe("ja");
    expect(getCcLangTag("en_US")).toBe("en-US");
    expect(getCcLangTag("zh_CN")).toBe("zh-CN");
  });

  test("interpolates parameters across zh_CN, en_US, and ja dictionaries", () => {
    expect(translateCc("dodo.testSuccess", { mode: "Live" }, "en_US")).toContain("Live");
    expect(translateCc("dodo.testSuccess", { mode: "Live" }, "ja")).toContain("Live");
    expect(translateCc("dodo.testSuccess", { mode: "Live" }, "zh_CN")).toContain("Live");
  });

  test("identifies international support contacts vs CN-only contacts", () => {
    expect(
      hasInternationalSupportContact([
        { type: "qq", value: "123456" },
        { type: "wechat", value: "my_wx" },
      ]),
    ).toBe(false);
    expect(
      hasInternationalSupportContact([
        { type: "qq", value: "123456" },
        { type: "discord", value: "https://discord.gg/test" },
      ]),
    ).toBe(true);
    expect(isInternationalSupportContact({ type: "email", value: "   " })).toBe(false);
    expect(isInternationalSupportContact({ type: "telegram", value: "@dev" })).toBe(true);
  });
});
