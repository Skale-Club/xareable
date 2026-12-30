import type { WorkspaceSummary } from "./workspace";

export type WorkspaceInvitation = { id: string; workspace_id: string };
export type WorkspaceInvitationOffer = { id: string; workspace: WorkspaceSummary };

export function workspaceInvitationOffers(
  invitations: readonly WorkspaceInvitation[],
  workspaces: readonly WorkspaceSummary[],
  dismissed: readonly string[],
  activeWorkspaceId?: string,
): WorkspaceInvitationOffer[] {
  const seen = new Set<string>();
  const companyById = new Map(workspaces.filter(workspace => workspace.kind === "company").map(workspace => [workspace.id, workspace]));
  const offers: WorkspaceInvitationOffer[] = [];
  for (const invite of invitations) {
    const workspace = companyById.get(invite.workspace_id);
    if (!workspace || workspace.id === activeWorkspaceId || seen.has(workspace.id)) continue;
    seen.add(workspace.id);
    if (!dismissed.includes(invite.id)) offers.push({ id: invite.id, workspace });
  }
  return offers;
}
