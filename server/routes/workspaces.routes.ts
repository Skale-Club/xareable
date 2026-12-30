import { Router, type Response } from "express";
import { z } from "zod";
import {
  createWorkspaceSchema,
  inviteWorkspaceMemberSchema,
  updateWorkspaceMemberRoleSchema,
  type WorkspaceRole,
} from "../../shared/schema.js";
import {
  canAssignRole,
  canCreateCompany,
  canManageMembers,
  isWorkspaceRole,
  wouldRemoveLastOwner,
} from "../../shared/workspace-permissions.js";
import { requireAuth, type AuthenticatedRequest } from "../middleware/auth.middleware.js";
import { createAdminSupabase } from "../supabase.js";
import { createWorkspaceSlug } from "../services/workspaces.service.js";
import {
  acceptPendingInvites,
  findConfirmedUserByEmail,
  isMissingWorkspaceSchema,
  isPlatformAdmin,
} from "../services/workspace-access.service.js";

const router = Router();
const uuidSchema = z.string().uuid();

const WORKSPACE_COLUMNS = "id, name, slug, kind, language, timezone, is_skale_club";

const schemaUnavailable = (res: Response) =>
  res.status(503).json({ message: "Workspace setup is not available until the platform migration is applied." });

/**
 * GET /api/workspaces
 *
 * Lists only workspaces the authenticated member belongs to. The client never
 * supplies a user or workspace id, and RLS also restricts the query.
 * Also tells the UI whether this person is Skale Club platform staff.
 */
router.get("/api/workspaces", requireAuth as any, async (req, res) => {
  const authReq = req as unknown as AuthenticatedRequest;
  const { data, error } = await authReq.supabase
    .from("workspace_members")
    .select(`role, workspace:workspaces(${WORKSPACE_COLUMNS}, workspace_brand_settings(logo_url))`)
    .eq("user_id", authReq.user.id)
    .order("created_at", { ascending: true });

  if (error) {
    // Safe for the staggered deploy: the UI can ship before the migration,
    // but it must never pretend that a missing schema means no access.
    if (isMissingWorkspaceSchema(error)) {
      return res.json({ workspaces: [], schemaReady: false, isPlatformAdmin: false, canCreateCompany: false });
    }
    return res.status(500).json({ message: "Failed to load workspaces." });
  }

  const workspaces = (data || [])
    .map((membership: any) => {
      if (!membership.workspace) return null;
      const { workspace_brand_settings: brandSettings, ...workspace } = membership.workspace;
      const brand = Array.isArray(brandSettings) ? brandSettings[0] : brandSettings;
      return { ...workspace, logo_url: brand?.logo_url ?? null, role: membership.role };
    })
    .filter(Boolean);
  const platformAdmin = await isPlatformAdmin(authReq.user.id);
  return res.json({
    workspaces,
    schemaReady: true,
    isPlatformAdmin: platformAdmin,
    canCreateCompany: canCreateCompany({ isPlatformAdmin: platformAdmin }),
  });
});

/**
 * Get a workspace only through the caller's own membership. Platform staff
 * use the explicit admin routes for platform-wide access.
 */
router.get("/api/workspaces/:id", requireAuth as any, async (req, res) => {
  const authReq = req as unknown as AuthenticatedRequest;
  const id = uuidSchema.safeParse(req.params.id);
  if (!id.success) return res.status(400).json({ message: "Invalid workspace." });

  const { data, error } = await authReq.supabase
    .from("workspace_members")
    .select(`role, workspace:workspaces(${WORKSPACE_COLUMNS})`)
    .eq("user_id", authReq.user.id)
    .eq("workspace_id", id.data)
    .maybeSingle();

  if (error) {
    if (isMissingWorkspaceSchema(error)) return schemaUnavailable(res);
    return res.status(500).json({ message: "Failed to load workspace." });
  }
  if (!data?.workspace) return res.status(404).json({ message: "Workspace not found." });
  return res.json({ workspace: { ...data.workspace, role: data.role } });
});

/**
 * Provision a company with its existing, confirmed owner in one transaction.
 */
router.post("/api/workspaces", requireAuth as any, async (req, res) => {
  const authReq = req as unknown as AuthenticatedRequest;
  if (!canCreateCompany({ isPlatformAdmin: await isPlatformAdmin(authReq.user.id) })) {
    return res.status(403).json({ message: "Only Skale Club platform staff can create company workspaces." });
  }

  const parsed = createWorkspaceSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: parsed.error.errors.map((issue) => issue.message).join(", ") });
  }

  const slug = createWorkspaceSlug(parsed.data.slug || parsed.data.name);
  if (!slug) return res.status(400).json({ message: "Choose a name containing letters or numbers." });

  const { data, error } = await createAdminSupabase()
    .rpc("provision_company_workspace", {
      p_actor_id: authReq.user.id,
      p_name: parsed.data.name,
      p_slug: slug,
      p_language: parsed.data.language ?? "en",
      p_timezone: parsed.data.timezone ?? "America/New_York",
      p_owner_email: parsed.data.owner_email,
    })
    .single<{ workspace: Record<string, unknown>; created: boolean }>();

  if (error) {
    if (isMissingWorkspaceSchema(error)) return schemaUnavailable(res);
    if (error.code === "42501") return res.status(403).json({ message: "Platform access required." });
    if (error.code === "P0002") {
      return res.status(422).json({ message: "The owner needs an existing account with a confirmed email address." });
    }
    if (error.code === "P0003") {
      return res.status(409).json({ message: "More than one account matches the owner email address." });
    }
    if (error.code === "23505") {
      return res.status(409).json({ message: "That workspace URL is already in use by a different workspace." });
    }
    if (error.code === "22023") return res.status(400).json({ message: "Choose a valid time zone." });
    return res.status(500).json({ message: "Failed to create workspace." });
  }
  if (!data) return res.status(500).json({ message: "Failed to create workspace." });
  return res.status(data.created ? 201 : 200).json({ ...data, ownerStatus: "added" });
});

/**
 * GET /api/admin/workspaces
 *
 * Platform view: every company, its member count and owners. Platform staff only,
 * and it reads through the service role, so tenant RLS is not weakened for it.
 */
router.get("/api/admin/workspaces", requireAuth as any, async (req, res) => {
  const authReq = req as unknown as AuthenticatedRequest;
  if (!(await isPlatformAdmin(authReq.user.id))) {
    return res.status(403).json({ message: "Platform access required." });
  }

  const admin = createAdminSupabase();
  const [workspaces, members] = await Promise.all([
    admin.from("workspaces").select(`${WORKSPACE_COLUMNS}, created_at, workspace_brand_settings(logo_url)`).order("created_at", { ascending: true }),
    admin.from("workspace_members").select("workspace_id, user_id, role"),
  ]);
  const failure = workspaces.error || members.error;
  if (failure) {
    if (isMissingWorkspaceSchema(failure)) return res.json({ workspaces: [], schemaReady: false });
    return res.status(500).json({ message: "Failed to load workspaces." });
  }

  const ownerIds = Array.from(new Set((members.data || []).filter((member) => member.role === "owner").map((member) => member.user_id)));
  const { data: profiles } = ownerIds.length
    ? await admin.from("profiles").select("id, email").in("id", ownerIds)
    : { data: [] as { id: string; email: string | null }[] };
  const emailById = new Map((profiles || []).map((profile) => [profile.id, profile.email]));

  // Personal workspaces are one-person spaces created by the system; the platform
  // view is about companies.
  const companies = (workspaces.data || [])
    .filter((workspace) => workspace.kind === "company")
    .map(({ workspace_brand_settings: brandSettings, ...workspace }: any) => {
      const rows = (members.data || []).filter((member) => member.workspace_id === workspace.id);
      const brand = Array.isArray(brandSettings) ? brandSettings[0] : brandSettings;
      return {
        ...workspace,
        logo_url: brand?.logo_url ?? null,
        member_count: rows.length,
        owners: rows.filter((member) => member.role === "owner").map((member) => emailById.get(member.user_id) || member.user_id),
      };
    });
  return res.json({ workspaces: companies, schemaReady: true });
});

/**
 * Record an explicit platform action when a staff member enters a company
 * they already belong to. Company membership is managed by its owners.
 */
router.post("/api/admin/workspaces/:id/enter", requireAuth as any, async (req, res) => {
  const authReq = req as unknown as AuthenticatedRequest;
  if (!(await isPlatformAdmin(authReq.user.id))) {
    return res.status(403).json({ message: "Platform access required." });
  }
  const id = uuidSchema.safeParse(req.params.id);
  if (!id.success) return res.status(400).json({ message: "Invalid workspace." });

  const { data: workspaceId, error } = await createAdminSupabase()
    .rpc("record_platform_workspace_entry", { p_actor_id: authReq.user.id, p_workspace_id: id.data });
  if (error) {
    if (isMissingWorkspaceSchema(error)) return schemaUnavailable(res);
    if (error.code === "P0002") return res.status(404).json({ message: "Workspace not found." });
    if (error.code === "42501") {
      return res.status(403).json({ message: "You must be a company member to enter this workspace." });
    }
    return res.status(500).json({ message: "Could not enter that company." });
  }
  return res.json({ ok: true, workspaceId });
});

/**
 * POST /api/workspaces/accept-invites
 *
 * Called after sign-in: attaches the caller to every open invite for their
 * confirmed email.
 */
router.post("/api/workspaces/accept-invites", requireAuth as any, async (req, res) => {
  const authReq = req as unknown as AuthenticatedRequest;
  res.set("Cache-Control", "no-store");
  try {
    return res.json(await acceptPendingInvites(authReq.user));
  } catch {
    return res.status(503).json({ message: "Could not check company invitations." });
  }
});

/** Loads the caller's authority over a workspace, or sends the right error. */
async function requireMemberManager(req: AuthenticatedRequest, res: Response, workspaceId: unknown) {
  const idCheck = uuidSchema.safeParse(workspaceId);
  if (!idCheck.success) {
    res.status(400).json({ message: "Invalid workspace." });
    return null;
  }
  const { data: membership, error } = await req.supabase
    .from("workspace_members")
    .select("role, workspace:workspaces!inner(kind)")
    .eq("workspace_id", idCheck.data)
    .eq("user_id", req.user.id)
    .maybeSingle<{ role: string; workspace: { kind: string } }>();
  if (error) {
    if (isMissingWorkspaceSchema(error)) schemaUnavailable(res);
    else res.status(500).json({ message: "Failed to load workspace." });
    return null;
  }

  if (!membership || !isWorkspaceRole(membership.role)) {
    res.status(404).json({ message: "Workspace not found." });
    return null;
  }
  const actor = { role: membership.role, isPlatformAdmin: false };
  if (!canManageMembers(actor)) {
    res.status(403).json({ message: "Only workspace owners can manage members." });
    return null;
  }
  if (membership.workspace.kind === "personal") {
    res.status(400).json({ message: "A personal workspace has a single member." });
    return null;
  }
  return { workspaceId: idCheck.data, actor, admin: createAdminSupabase() };
}

/** GET /api/workspaces/:id/members — members and open invites for workspace owners. */
router.get("/api/workspaces/:id/members", requireAuth as any, async (req, res) => {
  const authReq = req as unknown as AuthenticatedRequest;
  const access = await requireMemberManager(authReq, res, req.params.id);
  if (!access) return;

  const [members, invites] = await Promise.all([
    access.admin.from("workspace_members").select("user_id, role, created_at").eq("workspace_id", access.workspaceId).order("created_at", { ascending: true }),
    access.admin
      .from("workspace_invites")
      .select("id, email, role, created_at, expires_at")
      .eq("workspace_id", access.workspaceId)
      .is("accepted_at", null)
      .order("created_at", { ascending: true }),
  ]);
  if (members.error || invites.error) return res.status(500).json({ message: "Failed to load members." });

  const ids = (members.data || []).map((member) => member.user_id);
  const { data: profiles } = ids.length
    ? await access.admin.from("profiles").select("id, email").in("id", ids)
    : { data: [] as { id: string; email: string | null }[] };
  const emailById = new Map((profiles || []).map((profile) => [profile.id, profile.email]));

  return res.json({
    members: (members.data || []).map((member) => ({ ...member, email: emailById.get(member.user_id) ?? null })),
    invites: invites.data || [],
  });
});

/** POST /api/workspaces/:id/invites — add an existing user, or invite a new email. */
router.post("/api/workspaces/:id/invites", requireAuth as any, async (req, res) => {
  const authReq = req as unknown as AuthenticatedRequest;
  const access = await requireMemberManager(authReq, res, req.params.id);
  if (!access) return;

  const parsed = inviteWorkspaceMemberSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: parsed.error.errors.map((issue) => issue.message).join(", ") });
  }
  if (!canAssignRole(access.actor, parsed.data.role)) {
    return res.status(403).json({ message: "You cannot assign that role." });
  }

  const status = await addOrInviteMember(access.admin, access.workspaceId, parsed.data.email, parsed.data.role, authReq.user.id);
  if (status === "exists") return res.status(409).json({ message: "That person is already a member of this workspace." });
  if (status === "ambiguous") return res.status(409).json({ message: "More than one account matches that email address." });
  if (status === "failed") return res.status(500).json({ message: "Could not add that member." });
  return res.status(201).json({ status });
});

/** DELETE /api/workspaces/:id/invites/:inviteId — cancel an open invite. */
router.delete("/api/workspaces/:id/invites/:inviteId", requireAuth as any, async (req, res) => {
  const authReq = req as unknown as AuthenticatedRequest;
  const access = await requireMemberManager(authReq, res, req.params.id);
  if (!access) return;
  const inviteId = uuidSchema.safeParse(req.params.inviteId);
  if (!inviteId.success) return res.status(400).json({ message: "Invalid invite." });

  const { error } = await access.admin
    .from("workspace_invites")
    .delete()
    .eq("id", inviteId.data)
    .eq("workspace_id", access.workspaceId);
  if (error) return res.status(500).json({ message: "Could not cancel the invite." });
  return res.json({ ok: true });
});

/** PATCH /api/workspaces/:id/members/:userId — change a member's role. */
router.patch("/api/workspaces/:id/members/:userId", requireAuth as any, async (req, res) => {
  const authReq = req as unknown as AuthenticatedRequest;
  const access = await requireMemberManager(authReq, res, req.params.id);
  if (!access) return;
  const userId = uuidSchema.safeParse(req.params.userId);
  const parsed = updateWorkspaceMemberRoleSchema.safeParse(req.body);
  if (!userId.success || !parsed.success) return res.status(400).json({ message: "Invalid request." });
  if (!canAssignRole(access.actor, parsed.data.role)) return res.status(403).json({ message: "You cannot assign that role." });

  const { data: rows, error } = await access.admin
    .from("workspace_members")
    .select("user_id, role")
    .eq("workspace_id", access.workspaceId);
  if (error) return res.status(500).json({ message: "Failed to load members." });
  const members = (rows || []).filter((row): row is { user_id: string; role: WorkspaceRole } => isWorkspaceRole(row.role));
  if (!members.some((member) => member.user_id === userId.data)) return res.status(404).json({ message: "Member not found." });
  if (wouldRemoveLastOwner(members, userId.data, parsed.data.role)) {
    return res.status(409).json({ message: "A workspace must keep at least one owner." });
  }

  const { error: updateError } = await access.admin
    .from("workspace_members")
    .update({ role: parsed.data.role })
    .eq("workspace_id", access.workspaceId)
    .eq("user_id", userId.data);
  if (updateError?.code === "23514") return res.status(409).json({ message: "A workspace must keep at least one owner." });
  if (updateError) return res.status(500).json({ message: "Could not change that role." });
  return res.json({ ok: true });
});

/** DELETE /api/workspaces/:id/members/:userId — remove a member. */
router.delete("/api/workspaces/:id/members/:userId", requireAuth as any, async (req, res) => {
  const authReq = req as unknown as AuthenticatedRequest;
  const access = await requireMemberManager(authReq, res, req.params.id);
  if (!access) return;
  const userId = uuidSchema.safeParse(req.params.userId);
  if (!userId.success) return res.status(400).json({ message: "Invalid request." });

  const { data: rows, error } = await access.admin
    .from("workspace_members")
    .select("user_id, role")
    .eq("workspace_id", access.workspaceId);
  if (error) return res.status(500).json({ message: "Failed to load members." });
  const members = (rows || []).filter((row): row is { user_id: string; role: WorkspaceRole } => isWorkspaceRole(row.role));
  if (!members.some((member) => member.user_id === userId.data)) return res.status(404).json({ message: "Member not found." });
  if (wouldRemoveLastOwner(members, userId.data, null)) {
    return res.status(409).json({ message: "A workspace must keep at least one owner." });
  }

  const { error: deleteError } = await access.admin
    .from("workspace_members")
    .delete()
    .eq("workspace_id", access.workspaceId)
    .eq("user_id", userId.data);
  if (deleteError?.code === "23514") return res.status(409).json({ message: "A workspace must keep at least one owner." });
  if (deleteError) return res.status(500).json({ message: "Could not remove that member." });
  return res.json({ ok: true });
});

/**
 * Adds the person immediately when they already have an account, otherwise records
 * an invite that attaches when they first sign in with that confirmed email.
 */
async function addOrInviteMember(
  admin: ReturnType<typeof createAdminSupabase>,
  workspaceId: string,
  email: string,
  role: WorkspaceRole,
  invitedBy: string,
): Promise<"added" | "invited" | "exists" | "ambiguous" | "failed"> {
  const { data: existingUserId, error: lookupError } = await findConfirmedUserByEmail(email);
  if (lookupError) return lookupError.code === "P0003" ? "ambiguous" : "failed";
  if (existingUserId) {
    const { data: existing } = await admin
      .from("workspace_members")
      .select("user_id")
      .eq("workspace_id", workspaceId)
      .eq("user_id", existingUserId)
      .maybeSingle();
    if (existing) return "exists";
    const { error } = await admin.from("workspace_members").insert({ workspace_id: workspaceId, user_id: existingUserId, role });
    return error ? "failed" : "added";
  }

  const { error } = await admin
    .from("workspace_invites")
    .insert({ workspace_id: workspaceId, email, role, invited_by: invitedBy });
  if (error) return error.code === "23505" ? "exists" : "failed";
  return "invited";
}

export default router;
