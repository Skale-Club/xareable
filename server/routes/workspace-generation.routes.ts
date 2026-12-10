import { Router, type RequestHandler } from "express";
import { z } from "zod";
import {
  workspaceGenerationPolicySchema, workspaceGenerationRequestSchema, type WorkspaceGenerationSettings,
} from "../../shared/workspace-generation.js";
import { isWorkspaceRole, roleCan } from "../../shared/workspace-permissions.js";
import { config } from "../config/index.js";
import { encryptSecret } from "../lib/secret-crypto.js";
import { requireAuth, type AuthenticatedRequest } from "../middleware/auth.middleware.js";
import { OPENROUTER_BASE_URL } from "../services/ai-gateway.service.js";
import { isPlatformAdmin } from "../services/workspace-access.service.js";
import { generateWorkspacePost, WorkspaceGenerationError } from "../services/workspace-generation.service.js";
import { createAdminSupabase } from "../supabase.js";

const router = Router();
const path = "/api/workspaces/:id/generation";
const policyPath = "/api/admin/workspaces/:id/generation";
const table = "workspace_generation_settings";
const uuid = z.string().uuid();
const auth: RequestHandler = (req, res, next) => requireAuth(req as AuthenticatedRequest, res, next);
const notFound = { message: "Company workspace not found." };
const unavailable = { message: "Company generation is temporarily unavailable." };
const keySchema = z.object({ api_key: z.string().trim().regex(/^[a-zA-Z0-9_-]{16,512}$/).nullable() }).strict();

const authorize: RequestHandler = async (req, res, next) => {
  res.set("Cache-Control", "no-store");
  const id = uuid.safeParse(req.params.id);
  if (!id.success) return res.status(404).json(notFound);
  const { supabase } = req as AuthenticatedRequest;
  const { data: role, error } = await supabase.rpc("workspace_post_role", { target_workspace_id: id.data });
  if (error) return res.status(503).json(unavailable);
  if (!isWorkspaceRole(role)) return res.status(404).json(notFound);
  res.locals.role = role;
  next();
};

const authorizePlatform: RequestHandler = async (req, res, next) => {
  res.set("Cache-Control", "no-store");
  const id = uuid.safeParse(req.params.id);
  if (!id.success) return res.status(404).json(notFound);
  if (!await isPlatformAdmin((req as AuthenticatedRequest).user.id)) {
    return res.status(403).json({ message: "Platform access required." });
  }
  const { data, error } = await createAdminSupabase().from("workspaces").select("id")
    .eq("id", id.data).eq("kind", "company").maybeSingle();
  if (error) return res.status(503).json(unavailable);
  if (!data) return res.status(404).json(notFound);
  next();
};

router.get<{ id: string }>(path, auth, authorize, async (req, res) => {
  const { data, error } = await createAdminSupabase().from(table)
    .select("platform_monthly_limit, own_key_enabled, own_api_key_ciphertext")
    .eq("workspace_id", req.params.id).maybeSingle();
  if (error) return res.status(503).json(unavailable);
  const settings: WorkspaceGenerationSettings = { sources: [], own_key_enabled: false, has_own_key: false };
  if (data?.platform_monthly_limit && config.OPENROUTER_API_KEY) settings.sources.push("platform");
  if (data?.own_key_enabled && config.CREDENTIALS_ENCRYPTION_KEY) {
    settings.own_key_enabled = true;
    settings.has_own_key = Boolean(data.own_api_key_ciphertext);
    if (settings.has_own_key) settings.sources.push("own_key");
  }
  return res.json(settings);
});

router.put<{ id: string }>(path + "/key", auth, authorize, async (req, res) => {
  if (!roleCan(res.locals.role, "edit_settings")) return res.status(403).json({ message: "Company management access required." });
  const parsed = keySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Enter a valid OpenRouter API key." });
  const apiKey = parsed.data.api_key;
  if (apiKey) {
    if (!config.CREDENTIALS_ENCRYPTION_KEY) return res.status(503).json(unavailable);
    const permission = await createAdminSupabase().from(table).select("own_key_enabled").eq("workspace_id", req.params.id).maybeSingle();
    if (permission.error) return res.status(503).json(unavailable);
    if (!permission.data?.own_key_enabled) return res.status(409).json({ message: "A workspace key is not enabled." });
    try {
      const reply = await fetch(OPENROUTER_BASE_URL + "/key", {
        headers: { Authorization: "Bearer " + apiKey }, redirect: "error", signal: AbortSignal.timeout(10_000),
      });
      if (reply.status === 401 || reply.status === 403) return res.status(422).json({ message: "OpenRouter rejected this API key." });
      if (!reply.ok) return res.status(502).json({ message: "Could not validate the OpenRouter API key." });
    } catch {
      return res.status(502).json({ message: "Could not validate the OpenRouter API key." });
    }
  }
  const { data, error } = await createAdminSupabase().rpc("save_workspace_generation_key", {
    p_workspace_id: req.params.id, p_actor_id: (req as unknown as AuthenticatedRequest).user.id,
    p_key: apiKey ? encryptSecret(apiKey) : null,
  });
  if (error) return res.status(503).json(unavailable);
  if (!data) return res.status(409).json({ message: "A workspace key is not enabled." });
  return res.status(204).end();
});

router.post<{ id: string }>(path + "/posts", auth, authorize, async (req, res) => {
  if (!roleCan(res.locals.role, "create_content")) return res.status(403).json({ message: "You do not have permission to generate company posts." });
  const parsed = workspaceGenerationRequestSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Enter a valid generation brief." });
  try {
    return res.status(201).json(await generateWorkspacePost(req.params.id, (req as unknown as AuthenticatedRequest).user.id, parsed.data));
  } catch (error) {
    if (error instanceof WorkspaceGenerationError) return res.status(error.status).json({ message: error.message });
    return res.status(503).json(unavailable);
  }
});

router.get<{ id: string }>(policyPath, auth, authorizePlatform, async (req, res) => {
  const { data, error } = await createAdminSupabase().from(table)
    .select("platform_monthly_limit, own_key_enabled").eq("workspace_id", req.params.id).maybeSingle();
  if (error) return res.status(503).json(unavailable);
  return res.json(data ?? { platform_monthly_limit: 0, own_key_enabled: false });
});

router.put<{ id: string }>(policyPath, auth, authorizePlatform, async (req, res) => {
  const parsed = workspaceGenerationPolicySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Enter valid generation settings." });
  const { data, error } = await createAdminSupabase().from(table)
    .upsert({ workspace_id: req.params.id, ...parsed.data })
    .select("platform_monthly_limit, own_key_enabled").single();
  if (error) return res.status(503).json(unavailable);
  return res.json(data);
});

export default router;
