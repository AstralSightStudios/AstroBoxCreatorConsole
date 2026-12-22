import { sandbox } from "./sandbox";

export type RepoEnvId = "testenv" | "official";

export interface RepoEnvDefinition {
    id: RepoEnvId;
    label: string;
    description: string;
    owner: string;
    repoName: string;
    defaultBranch: string;
    exploreFilePath: string;
}

export const REPO_ENVS: Record<RepoEnvId, RepoEnvDefinition> = {
    official: {
        id: "official",
        label: "AstroBox-Repo",
        description: "正式环境",
        owner: "AstralSightStudios",
        repoName: "AstroBox-Repo",
        defaultBranch: "main",
        exploreFilePath: "explore_v2.json",
    },
    testenv: {
        id: "testenv",
        label: "OfficialV2 · 测试",
        description: "测试环境",
        owner: "sandbox",
        repoName: "official-v2",
        defaultBranch: "main",
        exploreFilePath: "explore_v2.json",
    },
};

export function loadRepoEnvId(): RepoEnvId {
    return sandbox ? "testenv" : "official";
}

export function loadRepoEnv(): RepoEnvDefinition {
    return REPO_ENVS[loadRepoEnvId()];
}

export const useRepoEnvId = loadRepoEnvId;
export const useRepoEnv = loadRepoEnv;
