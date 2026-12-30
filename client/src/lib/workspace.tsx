import { createContext, useContext, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { queryClient } from "@/lib/queryClient";
import { workspaceInvitationOffers, type WorkspaceInvitation, type WorkspaceInvitationOffer } from "./workspace-invitations";
import type { WorkspaceRole } from "@shared/schema";

export type WorkspaceSummary = {
  id: string;
  name: string;
  slug: string;
  kind: "personal" | "company";
  language: string;
  timezone: string;
  logo_url?: string | null;
  is_skale_club: boolean;
  role: WorkspaceRole;
};

type WorkspacesResponse = {
  workspaces: WorkspaceSummary[];
  schemaReady: boolean;
  isPlatformAdmin?: boolean;
  canCreateCompany?: boolean;
};

type WorkspaceState = {
  activeWorkspace: WorkspaceSummary | null;
  workspaces: WorkspaceSummary[];
  loading: boolean;
  loadFailed: boolean;
  schemaReady: boolean;
  isPlatformAdmin: boolean;
  canCreateCompany: boolean;
  selectWorkspace: (workspaceId: string | null) => boolean;
  reloadWorkspaces: () => Promise<void>;
  invitationOffers: WorkspaceInvitationOffer[];
  checkingInvitations: boolean;
  invitationCheckFailed: boolean;
  inviteCheckSkipped: boolean;
  dismissInvitations: (ids: string[]) => void;
  skipInvitationCheck: () => void;
  retryInvitations: () => void;
};

export const roleLabels: Record<WorkspaceRole, string> = { owner: "Owner", manager: "Manager", creator: "Creator", viewer: "Viewer" };

const ACTIVE_WORKSPACE_KEY = "xareable_active_workspace_id";
const DISMISSED_INVITATIONS_KEY = "xareable_dismissed_invitations";
type InvitationsResponse = { accepted: number; invitations?: WorkspaceInvitation[] };
const WorkspaceContext = createContext<WorkspaceState | null>(null);

export const workspacesQueryKey = (userId: string) => ["/api/workspaces", userId] as const;
export const platformWorkspacesQueryKey = (userId: string) => ["/api/admin/workspaces", userId] as const;

function savedWorkspace(userId: string) {
  try {
    return window.localStorage.getItem(`${ACTIVE_WORKSPACE_KEY}:${userId}`);
  } catch {
    return null;
  }
}

function savedDismissedInvitations(userId: string): string[] {
  try {
    const ids: unknown = JSON.parse(window.localStorage.getItem(`${DISMISSED_INVITATIONS_KEY}:${userId}`) ?? "[]");
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export async function workspaceRequest<T>(
  accessToken: string,
  method: string,
  url: string,
  options: { body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const headers: Record<string, string> = { Authorization: `Bearer ${accessToken}` };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(url, {
    method,
    headers,
    cache: "no-store",
    signal: options.signal,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(payload?.message || response.statusText || "Workspace request failed.");
    throw Object.assign(error, { status: response.status, payload });
  }
  return payload as T;
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { session, user } = useAuth();
  const userId = user?.id ?? "";
  return (
    <WorkspaceSession key={userId} userId={userId} accessToken={session?.access_token ?? ""}>
      {children}
    </WorkspaceSession>
  );
}

function WorkspaceSession({ userId, accessToken, children }: {
  userId: string;
  accessToken: string;
  children: ReactNode;
}) {
  const queryKey = workspacesQueryKey(userId);
  const { data, isPending, isError, isFetchedAfterMount } = useQuery({
    queryKey,
    queryFn: ({ signal }) => workspaceRequest<WorkspacesResponse>(accessToken, "GET", "/api/workspaces", { signal }),
    enabled: Boolean(userId && accessToken),
    refetchOnWindowFocus: true,
    staleTime: 0,
  });
  const [selection, setSelection] = useState(() => userId ? savedWorkspace(userId) : null);
  const [dismissedInvitations, setDismissedInvitations] = useState(() => userId ? savedDismissedInvitations(userId) : []);
  const [inviteCheckSkipped, setInviteCheckSkipped] = useState(false);
  const workspaces = data?.workspaces ?? [];
  const personal = workspaces.find((workspace) => workspace.kind === "personal") ?? null;
  const selectedWorkspace = workspaces.find((workspace) => workspace.id === selection);
  const activeWorkspace = selectedWorkspace ?? personal;

  const invitesEnabled = Boolean(userId && accessToken && data?.schemaReady);
  const invitations = useQuery({
    queryKey: ["/api/workspaces/accept-invites", userId],
    enabled: invitesEnabled,
    staleTime: Infinity,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    retry: false,
    queryFn: async ({ signal }) => {
      const before = new Set(queryClient.getQueryData<WorkspacesResponse>(queryKey)?.workspaces.map(workspace => workspace.id));
      const result = await workspaceRequest<InvitationsResponse>(accessToken, "POST", "/api/workspaces/accept-invites", {
        signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
      });
      if (!result.accepted && !result.invitations?.some(invite => !before.has(invite.workspace_id))) return result.invitations ?? [];
      await queryClient.refetchQueries({ queryKey, exact: true }, { throwOnError: true });
      if (result.invitations) return result.invitations;
      // Older servers return a count instead of invitation receipts.
      return (queryClient.getQueryData<WorkspacesResponse>(queryKey)?.workspaces ?? [])
        .filter(workspace => !before.has(workspace.id))
        .map(workspace => ({ id: workspace.id, workspace_id: workspace.id }));
    },
  });
  const invitationOffers = workspaceInvitationOffers(invitations.data ?? [], workspaces, dismissedInvitations, activeWorkspace?.id);

  const dismissInvitations = (ids: string[]) => {
    const next = Array.from(new Set([...savedDismissedInvitations(userId), ...dismissedInvitations, ...ids]));
    setDismissedInvitations(next);
    try {
      window.localStorage.setItem(`${DISMISSED_INVITATIONS_KEY}:${userId}`, JSON.stringify(next));
    } catch {
      // The dismissal remains available for this session.
    }
  };

  const selectWorkspace = (workspaceId: string | null) => {
    const latest = queryClient.getQueryData<WorkspacesResponse>(queryKey)?.workspaces;
    if (workspaceId && !latest?.some((workspace) => workspace.id === workspaceId)) return false;
    setSelection(workspaceId);
    try {
      const key = `${ACTIVE_WORKSPACE_KEY}:${userId}`;
      if (workspaceId) window.localStorage.setItem(key, workspaceId);
      else window.localStorage.removeItem(key);
    } catch {
      // The current selection remains available without browser storage.
    }
    return true;
  };

  return (
    <WorkspaceContext.Provider value={{
      activeWorkspace,
      workspaces,
      loading: Boolean(userId) && (isPending || Boolean(selection && !isFetchedAfterMount && !isError)),
      loadFailed: Boolean(selection) && !selectedWorkspace && (isError || isFetchedAfterMount),
      schemaReady: data?.schemaReady ?? false,
      isPlatformAdmin: data?.isPlatformAdmin === true,
      canCreateCompany: data?.canCreateCompany === true,
      selectWorkspace,
      reloadWorkspaces: () => queryClient.invalidateQueries({ queryKey, exact: true }),
      invitationOffers,
      checkingInvitations: invitesEnabled && invitations.isFetching,
      invitationCheckFailed: invitesEnabled && (invitations.isError || invitations.isPaused),
      inviteCheckSkipped,
      dismissInvitations,
      skipInvitationCheck: () => setInviteCheckSkipped(true),
      retryInvitations: () => {
        setInviteCheckSkipped(false);
        void invitations.refetch();
      },
    }}>
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace() {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error("useWorkspace must be used within WorkspaceProvider");
  return context;
}
