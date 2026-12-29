import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  checkGithubAccountMatchesAstrobox,
  hasRequiredAccounts,
  type AccountState,
} from "../../app/logic/account/store";

function makeAstrobox(overrides: Partial<NonNullable<AccountState["astrobox"]>> = {}) {
  return {
    avatar: "",
    name: "Creator",
    username: "creator",
    plan: "CreatorPlus",
    email: "creator@example.com",
    token: "ab-token",
    refreshToken: "ab-refresh",
    roles: [],
    github: "123456",
    githubUsername: "octocat",
    ...overrides,
  };
}

function makeGithub(overrides: Partial<NonNullable<AccountState["github"]>> = {}) {
  return {
    id: "123456",
    avatar: "",
    username: "octocat",
    name: "The Octocat",
    token: "gho_token",
    scopes: ["repo"],
    ...overrides,
  };
}

describe("CreatorConsole account gate & GitHub binding match", () => {
  it("requires both AstroBox and GitHub accounts even when embedded", () => {
    expect(hasRequiredAccounts({ astrobox: makeAstrobox() })).toBe(false);
    expect(hasRequiredAccounts({ github: makeGithub() })).toBe(false);
    expect(
      hasRequiredAccounts({ astrobox: makeAstrobox(), github: makeGithub() }),
    ).toBe(true);
  });

  it("matches by numeric GitHub user ID even if username casing differs or was renamed", () => {
    const res = checkGithubAccountMatchesAstrobox(
      makeAstrobox({ github: "123456", githubUsername: "old-name" }),
      makeGithub({ id: "123456", username: "new-name" }),
    );
    expect(res.status).toBe("matched");
  });

  it("rejects mismatched GitHub account by numeric ID or username", () => {
    const byId = checkGithubAccountMatchesAstrobox(
      makeAstrobox({ github: "123456", githubUsername: "octocat" }),
      makeGithub({ id: "999999", username: "otheruser" }),
    );
    expect(byId.status).toBe("mismatch");
    expect(
      hasRequiredAccounts({
        astrobox: makeAstrobox({ github: "123456", githubUsername: "octocat" }),
        github: makeGithub({ id: "999999", username: "otheruser" }),
      }),
    ).toBe(false);

    const byName = checkGithubAccountMatchesAstrobox(
      makeAstrobox({ github: "octocat", githubUsername: "octocat" }),
      makeGithub({ id: "999999", username: "OtherUser" }),
    );
    expect(byName.status).toBe("mismatch");
  });

  it("blocks entry when AstroBox account has no bound GitHub", () => {
    const res = checkGithubAccountMatchesAstrobox(
      makeAstrobox({ github: "", githubUsername: "" }),
      makeGithub(),
    );
    expect(res.status).toBe("astrobox_unbound");
    expect(
      hasRequiredAccounts({
        astrobox: makeAstrobox({ github: "", githubUsername: "" }),
        github: makeGithub(),
      }),
    ).toBe(false);
  });

  it("marks legacy cached sessions without github.id as pending_verification until backfilled", () => {
    const res = checkGithubAccountMatchesAstrobox(
      makeAstrobox({ github: "123456", githubUsername: "" }),
      makeGithub({ id: undefined, username: "octocat" }),
    );
    expect(res.status).toBe("pending_verification");
  });

  it("does not auto-open browser before letting user copy GitHub device code", () => {
    const rootDir = resolve(import.meta.dir, "../..");
    const loginStateSrc = readFileSync(
      resolve(rootDir, "app/logic/account/github-login-state.ts"),
      "utf8",
    );
    expect(loginStateSrc).not.toContain("openExternalUrlViaAbHost(");
    expect(loginStateSrc).not.toContain("openUrl(");

    const accountsSrc = readFileSync(
      resolve(rootDir, "app/components/settings/AccountsSection.tsx"),
      "utf8",
    );
    expect(accountsSrc).toContain("复制授权码并前往 GitHub");
    expect(accountsSrc).not.toContain("已自动复用 AstroBox 客户端账号与服务节点");
    expect(accountsSrc).not.toContain("主账号负责审核/合并");
  });
});
