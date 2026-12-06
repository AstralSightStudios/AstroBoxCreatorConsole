import { describe, expect, test } from "bun:test";
import {
  getCcLangTag,
  resolveCcLangFromLocale,
  translateCc,
} from "../../app/i18n/core";
import phrasesEn from "../../app/i18n/phrases_en_US.json";
import phrasesJa from "../../app/i18n/phrases_ja.json";
import {
  hasInternationalSupportContact,
  isInternationalSupportContact,
} from "../../app/api/astrobox/profile";

const CJK_RE = /[\u4e00-\u9fff]/;

function extractPlaceholders(text: string): string[] {
  return Array.from(text.matchAll(/\{\d+\}/g), (m) => m[0]).sort();
}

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

  test("translates Chinese UI phrases and positional templates for en_US and ja", () => {
    const enLabel = translateCc("界面显示比例", undefined, "en_US");
    const jaLabel = translateCc("界面显示比例", undefined, "ja");
    expect(enLabel).not.toBe("界面显示比例");
    expect(CJK_RE.test(enLabel)).toBe(false);
    expect(jaLabel).not.toBe("界面显示比例");

    const enTemplate = translateCc("当前已用 {1} · {2} 张", ["12 MB", 5], "en_US");
    expect(enTemplate).toContain("12 MB");
    expect(enTemplate).toContain("5");
    expect(CJK_RE.test(enTemplate)).toBe(false);

    const jaTemplate = translateCc("当前已用 {1} · {2} 张", ["12 MB", 5], "ja");
    expect(jaTemplate).toContain("12 MB");
    expect(jaTemplate).toContain("5");

    expect(translateCc("概览", undefined, "en_US")).not.toBe("概览");
    expect(CJK_RE.test(translateCc("概览", undefined, "en_US"))).toBe(false);
  });

  test("phrase dictionaries stay aligned with matching placeholders and zero EN CJK leaks", () => {
    const enEntries = Object.entries(phrasesEn as Record<string, string>);
    const jaMap = phrasesJa as Record<string, string>;
    expect(enEntries.length).toBeGreaterThan(3000);
    expect(Object.keys(jaMap).length).toBe(enEntries.length);

    const missingInJa: string[] = [];
    const cjkLeaksInEn: string[] = [];
    const placeholderMismatches: string[] = [];

    for (const [src, enVal] of enEntries) {
      const jaVal = jaMap[src];
      if (!jaVal) {
        missingInJa.push(src);
        continue;
      }
      if (CJK_RE.test(enVal)) {
        cjkLeaksInEn.push(`${src} => ${enVal}`);
      }
      const expectedPh = extractPlaceholders(src).join(",");
      if (extractPlaceholders(enVal).join(",") !== expectedPh) {
        placeholderMismatches.push(`en: ${src} => ${enVal}`);
      }
      if (extractPlaceholders(jaVal).join(",") !== expectedPh) {
        placeholderMismatches.push(`ja: ${src} => ${jaVal}`);
      }
    }

    expect(missingInJa).toEqual([]);
    expect(cjkLeaksInEn).toEqual([]);
    expect(placeholderMismatches).toEqual([]);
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
