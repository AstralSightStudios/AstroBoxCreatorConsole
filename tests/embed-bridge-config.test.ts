import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "bun:test";
import {
  ASTROBOX_SERVER_NODES,
  getAstroboxServerNodeId,
  getAstroboxServerUrl,
  setAstroboxServerNode,
  setAstroboxServerUrl,
} from "../app/config/abserver";
import {
  isAfdianNavItem,
  isAfdianNavSection,
  NAV_SECTIONS,
} from "../app/layout/nav-config";

describe("Embed server node switching and Afdian hiding", () => {
  it("switches between whitelisted server nodes and rejects untrusted URLs", () => {
    expect(setAstroboxServerNode("waterFlames")).toBe(true);
    expect(getAstroboxServerNodeId()).toBe("waterFlames");
    expect(getAstroboxServerUrl()).toBe("https://asastrobox-api.waterflames.cn");

    expect(setAstroboxServerUrl("https://evil.example.com")).toBe(false);
    expect(getAstroboxServerUrl()).toBe("https://asastrobox-api.waterflames.cn");

    expect(setAstroboxServerNode("casAstralsight")).toBe(true);
    expect(getAstroboxServerUrl()).toBe(ASTROBOX_SERVER_NODES[0]!.serverUrl);
  });

  it("identifies Afdian nav section and items for embed hiding", () => {
    const afdianSections = NAV_SECTIONS.filter(isAfdianNavSection);
    expect(afdianSections.length).toBe(1);
    expect(afdianSections[0]!.id).toBe("afdian");
    for (const item of afdianSections[0]!.items) {
      expect(isAfdianNavItem(item)).toBe(true);
    }
    expect(isAfdianNavItem({ id: "overview", path: "/" })).toBe(false);
  });

  it("routes embedded GitHub OAuth & API requests through AstroBox Rust bridge instead of /github-login", () => {
    const rootDir = resolve(import.meta.dir, "..");
    const githubSrc = readFileSync(resolve(rootDir, "app/logic/account/github.ts"), "utf8");
    expect(githubSrc).toContain("requestHttpViaAbHost");
    expect(githubSrc).toContain("isTauriEnvironment() || isAbEmbeddedRuntime()");

    const actionsSrc = readFileSync(resolve(rootDir, "app/logic/publish/github-actions.ts"), "utf8");
    expect(actionsSrc).toContain("requestHttpViaAbHost");
    expect(actionsSrc).toContain("if (isAbEmbeddedRuntime())");

    const rawSrc = readFileSync(resolve(rootDir, "app/logic/github-raw.ts"), "utf8");
    expect(rawSrc).toContain("isEmbeddedInAstroBox()");
  });
});
