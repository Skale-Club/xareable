import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { isWorkspaceRole, roleCan } from "../../shared/workspace-permissions.js";
import { workspacePublishInputSchema } from "../../shared/workspace-posts.js";
import { requireAuth, type AuthenticatedRequest } from "../middleware/auth.middleware.js";
import {
  refreshWorkspacePublication, submitWorkspacePublication, WorkspacePublicationError,
} from "../services/workspace-publication.service.js";
import { getWorkspaceZernioConnection, listWorkspacePublishingAccounts } from "../services/workspace-zernio.service.js";

const router = Router();
const path = "/api/workspaces/:id/posts";
const uuid = z.string().uuid();
const unavailable = { message: "Company publishing is temporarily unavailable." };
const authenticate: RequestHandler = (req, res, next) => requireAuth(req as AuthenticatedRequest, res, next);
const authorize: RequestHandler = async (req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (!uuid.safeParse(req.params.id).success || (req.params.postId && !uuid.safeParse(req.params.postId).success)) {
    return res.status(404).json({ message: "Company post or workspace not found." });
  }
  const { supabase } = req as AuthenticatedRequest;
  const { data, error } = await supabase.rpc("workspace_post_role", { target_workspace_id: req.params.id });
  if (error) return res.status(503).json(unavailable);
  if (!isWorkspaceRole(data)) return res.status(404).json({ message: "Company workspace not found." });
  if (!roleCan(data, "publish")) return res.status(403).json({ message: "You do not have permission to publish." });
  next();
};

router.get<{ id: string }>(path + "/publish-targets", authenticate, authorize, async (req, res) => {
  try {
    const connection = await getWorkspaceZernioConnection(req.params.id);
    return res.json(connection ? await listWorkspacePublishingAccounts(connection) : []);
  } catch {
    return res.status(503).json(unavailable);
  }
});

router.post<{ id: string; postId: string }>(path + "/:postId/publish", authenticate, authorize, async (req, res) => {
  const parsed = workspacePublishInputSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Select valid publishing accounts." });
  try {
    const status = await submitWorkspacePublication({
      workspaceId: req.params.id, actorId: (req as unknown as AuthenticatedRequest).user.id,
      postId: req.params.postId, accountIds: parsed.data.account_ids,
    });
    return res.json({ status });
  } catch (error) {
    if (error instanceof WorkspacePublicationError) return res.status(error.status).json({ message: error.message });
    return res.status(503).json(unavailable);
  }
});

router.post<{ id: string; postId: string }>(path + "/:postId/refresh-publication", authenticate, authorize, async (req, res) => {
  try {
    const status = await refreshWorkspacePublication(req.params.id, req.params.postId);
    return res.json({ status });
  } catch (error) {
    if (error instanceof WorkspacePublicationError) return res.status(error.status).json({ message: error.message });
    return res.status(503).json(unavailable);
  }
});

export default router;
