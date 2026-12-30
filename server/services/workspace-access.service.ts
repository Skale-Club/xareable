import type { User } from "@supabase/supabase-js";
import { createAdminSupabase } from "../supabase.js";
import { normalizeInviteEmail } from "../../shared/workspace-permissions.js";

/**
 * Server-side workspace access lookups. These use the service role, so every caller
 * must decide authorization from the result (see shared/workspace-permissions.ts)
 * before reading or writing anything. Tenant RLS stays untouched for ordinary users;
 * this is the "platform admin surface" that, like Xphere, sees across companies.
 */

/** True when a database error means the workspace tables are not deployed yet. */
export function isMissingWorkspaceSchema(error: { code?: string } | null): boolean {
  return ["42P01", "42883", "PGRST202", "PGRST205"].includes(error?.code ?? "");
}

export async function isPlatformAdmin(userId: string): Promise<boolean> {
  const { data, error } = await createAdminSupabase()
    .from("platform_admins")
    .select("user_id")
    .eq("user_id", userId)
    .eq("role", "platform_admin")
    .maybeSingle();
  // Missing table (migration not applied) means "no platform staff", never an error to the user.
  if (error) return false;
  return Boolean(data);
}

/** Resolve exactly one confirmed Auth email without trusting the editable profile. */
export async function findConfirmedUserByEmail(email: string) {
  return createAdminSupabase().rpc("find_confirmed_workspace_user", {
    p_email: normalizeInviteEmail(email),
  });
}

/**
 * Attaches the caller to every open, unexpired invite for their email. Only a
 * confirmed email is trusted, so nobody can claim an invite by typing someone
 * else's address into a sign-up form.
 */
export async function acceptPendingInvites(user: User) {
  if (!user.email || !user.email_confirmed_at) return { accepted: 0, invitations: [] };

  const email = normalizeInviteEmail(user.email);
  const admin = createAdminSupabase();
  const { data: accepted, error: acceptanceError } = await admin.rpc("accept_workspace_invites", {
    p_user_id: user.id,
    p_email: email,
  });
  if (acceptanceError || typeof accepted !== "number") throw new Error("Could not accept invitations.");

  // A retry after losing the response can still offer a company the caller joined.
  const { data: receipts, error: receiptError } = await admin.from("workspace_invites")
    .select("id, workspace_id")
    .eq("email", email)
    .not("accepted_at", "is", null)
    .order("accepted_at", { ascending: false })
    .order("id", { ascending: false });
  if (receiptError) throw new Error("Could not load accepted invitations.");
  if (!receipts?.length) return { accepted, invitations: [] };

  const { data: memberships, error: membershipError } = await admin.from("workspace_members")
    .select("workspace_id")
    .eq("user_id", user.id);
  if (membershipError) throw new Error("Could not load workspace memberships.");
  const workspaceIds = new Set(memberships?.map(member => member.workspace_id));
  return { accepted, invitations: receipts.filter(invite => workspaceIds.has(invite.workspace_id)) };
}
