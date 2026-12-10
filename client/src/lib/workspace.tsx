import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { queryClient } from "@/lib/queryClient";
import type { WorkspaceRole } from "@shared/schema";

export type WorkspaceSummary = {
  id: string;
  name: string;
  slug: string;
  kind: "personal" | "company";
  language: string;
  timezone: string;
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
};

const ACTIVE_WORKSPACE_KEY = "xareable_active_workspace_id";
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
    throw Object.assign(error, { status: response.status });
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
  const workspaces = data?.workspaces ?? [];
  const personal = workspaces.find((workspace) => workspace.kind === "personal") ?? null;
  const selectedWorkspace = workspaces.find((workspace) => workspace.id === selection);
  const activeWorkspace = selectedWorkspace ?? personal;

  useEffect(() => {
    if (!selection || selectedWorkspace || !data?.schemaReady || !isFetchedAfterMount || isError) return;
    setSelection(null);
    try {
      window.localStorage.removeItem(`${ACTIVE_WORKSPACE_KEY}:${userId}`);
    } catch {
      // The invalid workspace is already cleared from the current session.
    }
  }, [data?.schemaReady, isError, isFetchedAfterMount, selectedWorkspace, selection, userId]);

  useEffect(() => {
    if (!accessToken || !userId) return;
    const controller = new AbortController();
    void workspaceRequest<{ accepted?: number }>(accessToken, "POST", "/api/workspaces/accept-invites", {
      signal: controller.signal,
    }).then(({ accepted }) => {
      if (!controller.signal.aborted && accepted) {
        void queryClient.invalidateQueries({ queryKey: workspacesQueryKey(userId) });
      }
    }).catch(() => {});
    return () => controller.abort();
  }, [accessToken, userId]);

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
      loadFailed: Boolean(selection) && !data && isError,
      schemaReady: data?.schemaReady ?? false,
      isPlatformAdmin: data?.isPlatformAdmin === true,
      canCreateCompany: data?.canCreateCompany === true,
      selectWorkspace,
      reloadWorkspaces: () => queryClient.invalidateQueries({ queryKey }),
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
