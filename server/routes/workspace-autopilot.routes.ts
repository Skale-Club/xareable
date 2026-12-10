import { randomUUID } from "node:crypto";
import { Router, type RequestHandler, type Response } from "express";
import { z } from "zod";
import { workspaceAutopilotPageSchema, workspaceAutopilotTrackInput, type WorkspaceAutopilotTrackInput } from "../../shared/workspace-autopilot.js";
import { isWorkspaceRole, roleCan } from "../../shared/workspace-permissions.js";
import { config } from "../config/index.js";
import { requireAuth, type AuthenticatedRequest } from "../middleware/auth.middleware.js";
import { computeNextSlotAt } from "../services/autopost.service.js";
import { workspaceAutopilotTables, workspaceAutopilotTrackColumns } from "../services/workspace-autopilot.service.js";
import { getWorkspaceZernioConnection, listWorkspacePublishingAccounts } from "../services/workspace-zernio.service.js";
import { createAdminSupabase } from "../supabase.js";

const router = Router();
const path = "/api/workspaces/:id/autopilot";
const uuid = z.string().uuid();
const unavailable = { message: "Company Autopilot is temporarily unavailable." };
const denied = { message: "Company management access required." };
const notFound = { message: "Company workspace or track not found." };
const authenticate: RequestHandler = (req, res, next) => requireAuth(req as AuthenticatedRequest, res, next);
const authorize: RequestHandler = async (req, res, next) => {
  res.set("Cache-Control", "no-store");
  const { id, trackId, itemId } = req.params;
  if (!uuid.safeParse(id).success || (trackId && !uuid.safeParse(trackId).success) || (itemId && !uuid.safeParse(itemId).success)) {
    return res.status(404).json(notFound);
  }
  const { supabase } = req as AuthenticatedRequest;
  const { data, error } = await supabase.rpc("workspace_post_role", { target_workspace_id: id });
  if (error) return res.status(503).json(unavailable);
  if (!isWorkspaceRole(data)) return res.status(404).json(notFound);
  res.locals.workspaceRole = data;
  next();
};

router.get<{ id: string }>(path, authenticate, authorize, async (req, res) => {
  const db = createAdminSupabase();
  const [tracks, items] = await Promise.all([
    db.from(workspaceAutopilotTables.tracks).select(`${workspaceAutopilotTrackColumns},revision` as const).eq("workspace_id", req.params.id)
      .order("created_at", { ascending: false }).limit(100),
    db.from(workspaceAutopilotTables.items).select("id,track_id,scheduled_for,status,error_message,revision,post:workspace_posts(id,caption,image_url,created_at,trashed_at)")
      .eq("workspace_id", req.params.id).order("scheduled_for", { ascending: false }).limit(50),
  ]);
  if (tracks.error || items.error) return res.status(503).json(unavailable);
  const trackRows = tracks.data ?? [];
  const parsed = workspaceAutopilotPageSchema.safeParse({
    tracks: trackRows,
    items: (items.data ?? []).map(row => {
      const post = Array.isArray(row.post) ? row.post[0] : row.post;
      const track = trackRows.find(candidate => candidate.id === row.track_id);
      const dismissed = ["queued", "awaiting_approval", "approved"].includes(row.status)
        && track && (!track.is_active || track.revision !== row.revision);
      const visiblePost = post?.trashed_at === null
        ? { id: post.id, caption: post.caption, image_url: post.image_url, created_at: post.created_at }
        : null;
      return { ...row, status: dismissed ? "rejected" : row.status, post: visiblePost };
    }),
  });
  return parsed.success ? res.json(parsed.data) : res.status(503).json(unavailable);
});

async function saveTrack(res: Response, workspaceId: string, actorId: string, track: WorkspaceAutopilotTrackInput, trackId?: string) {
  try {
    const db = createAdminSupabase();
    const connection = await getWorkspaceZernioConnection(workspaceId);
    if (!connection) return res.status(409).json({ message: "Configure Zernio for this workspace first." });
    const accounts = await listWorkspacePublishingAccounts(connection);
    if (!track.account_ids.every(id => accounts.some(account => account.id === id))) {
      return res.status(400).json({ message: "Select active accounts from this workspace." });
    }
    const { data: source, error } = await db.from("workspace_generation_settings")
      .select("platform_monthly_limit,own_key_enabled,own_api_key_ciphertext").eq("workspace_id", workspaceId).maybeSingle();
    if (error) return res.status(503).json(unavailable);
    const sourceAvailable = track.generation.source === "platform"
      ? source?.platform_monthly_limit && config.OPENROUTER_API_KEY
      : source?.own_key_enabled && source.own_api_key_ciphertext && config.CREDENTIALS_ENCRYPTION_KEY;
    if (!sourceAvailable) return res.status(409).json({ message: "This generation source is not enabled for the workspace." });
    const next = computeNextSlotAt(track, new Date());
    if (!next) return res.status(400).json({ message: "Enter a valid track schedule." });
    const row = {
      ...track, actor_id: actorId, revision: randomUUID(), profile_id: connection.profileId,
      next_slot_at: track.is_active ? next.toISOString() : null, consecutive_failures: 0, paused_reason: null,
    };
    const write = trackId
      ? db.from(workspaceAutopilotTables.tracks).update(row).eq("id", trackId).eq("workspace_id", workspaceId)
      : db.from(workspaceAutopilotTables.tracks).insert({ ...row, workspace_id: workspaceId });
    const result = await write.select("id").maybeSingle();
    if (result.error) return res.status(503).json(unavailable);
    return result.data ? res.status(trackId ? 200 : 201).json(result.data) : res.status(404).json(notFound);
  } catch {
    return res.status(503).json(unavailable);
  }
}

router.post<{ id: string }>(path + "/tracks", authenticate, authorize, async (req, res) => {
  if (!roleCan(res.locals.workspaceRole, "edit_settings")) return res.status(403).json(denied);
  const input = workspaceAutopilotTrackInput.safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: "Enter a valid track schedule." });
  return saveTrack(res, req.params.id, (req as unknown as AuthenticatedRequest).user.id, input.data);
});

router.put<{ id: string; trackId: string }>(path + "/tracks/:trackId", authenticate, authorize, async (req, res) => {
  if (!roleCan(res.locals.workspaceRole, "edit_settings")) return res.status(403).json(denied);
  const input = workspaceAutopilotTrackInput.safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: "Enter a valid track schedule." });
  return saveTrack(res, req.params.id, (req as unknown as AuthenticatedRequest).user.id, input.data, req.params.trackId);
});

router.post<{ id: string; trackId: string }>(path + "/tracks/:trackId/pause", authenticate, authorize, async (req, res) => {
  if (!roleCan(res.locals.workspaceRole, "edit_settings")) return res.status(403).json(denied);
  const { data, error } = await createAdminSupabase().from(workspaceAutopilotTables.tracks)
    .update({ is_active: false, next_slot_at: null, revision: randomUUID(), paused_reason: null })
    .eq("id", req.params.trackId).eq("workspace_id", req.params.id).select("id").maybeSingle();
  if (error) return res.status(503).json(unavailable);
  return data ? res.status(204).end() : res.status(404).json(notFound);
});

router.delete<{ id: string; trackId: string }>(path + "/tracks/:trackId", authenticate, authorize, async (req, res) => {
  if (!roleCan(res.locals.workspaceRole, "edit_settings")) return res.status(403).json(denied);
  const { data, error } = await createAdminSupabase().from(workspaceAutopilotTables.tracks)
    .delete().eq("id", req.params.trackId).eq("workspace_id", req.params.id).select("id").maybeSingle();
  if (error) return res.status(503).json(unavailable);
  return data ? res.status(204).end() : res.status(404).json(notFound);
});

router.post<{ id: string; itemId: string }>(path + "/items/:itemId/review", authenticate, authorize, async (req, res) => {
  if (!roleCan(res.locals.workspaceRole, "publish")) return res.status(403).json({ message: "You do not have permission to publish." });
  const input = z.object({ approve: z.boolean() }).strict().safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: "Choose an approval action." });
  const { data, error } = await createAdminSupabase().rpc("review_workspace_autopilot_item", {
    p_workspace_id: req.params.id, p_item_id: req.params.itemId, p_approve: input.data.approve,
    p_actor_id: (req as unknown as AuthenticatedRequest).user.id,
  });
  if (error) return res.status(503).json(unavailable);
  return data ? res.status(204).end() : res.status(409).json({ message: "This scheduled post can no longer be reviewed." });
});

export default router;
