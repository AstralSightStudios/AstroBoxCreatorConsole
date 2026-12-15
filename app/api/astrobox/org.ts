import { sendApiRequest } from "./request";

export interface OrgBadgeDTO {
    orgId: string;
    shortName: string;
    icon?: string;
    accentColor?: string;
}

export interface OrgMemberDTO {
    userId: string;
    role: "owner" | "admin" | "member";
    title: string;
    displayName: string;
    avatar: string;
    joinedAt: string;
    hasTeamSeat?: boolean;
    teamSeatExpiresAt?: string | null;
}

export interface OrgCoauthoredResourceDTO {
    id: string;
    name: string;
    restype: string;
    icon: string;
    isOwner?: boolean;
    publishedByOrg?: boolean;
    downloads: number;
    description?: string;
    views?: number;
    contributors: Array<{
        userId: string;
        displayName: string;
        avatar: string;
    }>;
}

export interface OrganizationDetailDTO {
    id: string;
    name: string;
    shortName: string;
    description: string;
    avatar: string;
    accentColor: string;
    ownerId: string;
    joinPolicy?: "open" | "invite_only";
    teamSeatSlots?: number;
    activeTeamSeatCount?: number;
    memberCount: number;
    resourceCount: number;
    viewerRole: "owner" | "admin" | "member" | null;
    viewerIsMember?: boolean;
    viewerHasTeamAccess?: boolean;
    badge: OrgBadgeDTO;
    members: OrgMemberDTO[];
    resources: OrgCoauthoredResourceDTO[];
    createdAt: string;
}

export function listMyOrganizations() {
    return sendApiRequest<{
        items: OrganizationDetailDTO[];
        invitations?: Array<{ id: string; name: string; role: string }>;
        activeOrgBadgeId: string | null;
        ownedCount?: number;
        maxOwned?: number;
        canCreateOrg?: boolean;
    }>("/org/mine/list", "POST", undefined, {});
}

export function createOrganization(payload: {
    name: string;
    shortName: string;
    description?: string;
    avatar?: string;
    accentColor?: string;
    joinPolicy?: "open" | "invite_only";
}) {
    return sendApiRequest<{ item: OrganizationDetailDTO }>(
        "/org/create",
        "POST",
        undefined,
        payload,
    );
}

export function updateOrganization(
    orgId: string,
    payload: {
        name?: string;
        shortName?: string;
        description?: string;
        avatar?: string;
        accentColor?: string;
        joinPolicy?: "open" | "invite_only";
    },
) {
    return sendApiRequest<{ item: OrganizationDetailDTO }>(
        `/org/${encodeURIComponent(orgId)}/update`,
        "POST",
        undefined,
        payload,
    );
}

export function dissolveOrganization(orgId: string) {
    return sendApiRequest<{ ok: boolean; dissolvedOrgId: string }>(
        `/org/${encodeURIComponent(orgId)}/dissolve`,
        "POST",
        undefined,
        {},
    );
}

export function addOrganizationMember(
    orgId: string,
    payload: { userIdOrUsername: string; role?: "admin" | "member"; title?: string },
) {
    return sendApiRequest<{ item: OrganizationDetailDTO }>(
        `/org/${encodeURIComponent(orgId)}/members/add`,
        "POST",
        undefined,
        payload,
    );
}

export function removeOrganizationMember(orgId: string, userId: string) {
    return sendApiRequest<{ item: OrganizationDetailDTO }>(
        `/org/${encodeURIComponent(orgId)}/members/remove`,
        "POST",
        undefined,
        { userId },
    );
}

export function bindOrganizationResource(
    orgId: string,
    payload: { resourceId: string; contributorIds: string[] },
) {
    return sendApiRequest<{ item: OrganizationDetailDTO }>(
        `/org/${encodeURIComponent(orgId)}/resources/bind`,
        "POST",
        undefined,
        payload,
    );
}

export function unbindOrganizationResource(orgId: string, resourceId: string) {
    return sendApiRequest<{ item: OrganizationDetailDTO }>(
        `/org/${encodeURIComponent(orgId)}/resources/unbind`,
        "POST",
        undefined,
        { resourceId },
    );
}

export function setActiveOrgBadge(orgId: string | null) {
    return sendApiRequest<{ ok: boolean; activeOrgBadgeId: string | null }>(
        "/org/badge/set",
        "POST",
        undefined,
        { orgId },
    );
}

export function respondToInvitation(id: string, accept: boolean) {
    return sendApiRequest<{ ok: boolean }>(`/org/${encodeURIComponent(id)}/invitation`, "POST", undefined, { accept });
}

export function editSharedInfo(org: string, payload: { resourceId: string; name: string; description: string }) {
    return sendApiRequest<{ ok: boolean }>(`/org/${encodeURIComponent(org)}/resources/info`, "POST", undefined, payload);
}

export function assignOrganizationTeamSeat(orgId: string, payload: { userId: string; durationDays?: number }) {
    return sendApiRequest<{ item: OrganizationDetailDTO }>(
        `/org/${encodeURIComponent(orgId)}/team-seat/assign`,
        "POST",
        undefined,
        payload,
    );
}

export function revokeOrganizationTeamSeat(orgId: string, userId: string) {
    return sendApiRequest<{ item: OrganizationDetailDTO }>(
        `/org/${encodeURIComponent(orgId)}/team-seat/revoke`,
        "POST",
        undefined,
        { userId },
    );
}

export function setResourcePublishedByOrg(orgId: string, payload: { resourceId: string; publishedByOrg: boolean }) {
    return sendApiRequest<{ ok: boolean; item: OrganizationDetailDTO }>(
        `/org/${encodeURIComponent(orgId)}/resources/publish-claim`,
        "POST",
        undefined,
        payload,
    );
}
