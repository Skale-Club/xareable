import { Router, type RequestHandler, type Response } from "express";
import { z } from "zod";
import {
  workspaceZernioAccountsSchema, workspaceZernioConnectSchema, workspaceZernioKeySchema, workspaceZernioProfileSchema,
  workspaceZernioSaveSchema, type WorkspaceZernioProfile,
} from "../../shared/workspace-zernio.js";
import { isWorkspaceRole, roleCan } from "../../shared/workspace-permissions.js";
import { config } from "../config/index.js";
import { encryptSecret, decryptSecret } from "../lib/secret-crypto.js";
import { getZernioConnectUrl, listZernioProfiles, listZernioAccounts, ZernioApiError } from "../lib/zernio.js";
import { requireAuth, type AuthenticatedRequest } from "../middleware/auth.middleware.js";
import { createAdminSupabase } from "../supabase.js";

const router = Router();
const path = "/api/workspaces/:id/zernio";
const table = "workspace_zernio_settings";
const uuid = z.string().uuid();
const authenticate: RequestHandler = (req, res, next) => requireAuth(req as AuthenticatedRequest, res, next);
const unavailable = { message: "Zernio settings are temporarily unavailable." };
const denied = { message: "You cannot manage this workspace's Zernio connection." };

const authorize: RequestHandler = async (req, res, next) => {
  res.set("Cache-Control", "no-store");
  const id = uuid.safeParse(req.params.id);
  if (!id.success) {
    res.status(404).json({ message: "Workspace not found." });
    return;
  }
  const { supabase } = req as AuthenticatedRequest;
  const { data: role, error } = await supabase.rpc("workspace_post_role", { target_workspace_id: id.data });
  if (error) {
    res.status(503).json(unavailable);
    return;
  }
  if (!isWorkspaceRole(role) || !roleCan(role, "edit_settings")) {
    res.status(403).json(denied);
    return;
  }
  next();
};

function providerError(res: Response, error: unknown) {
  if (error instanceof ZernioApiError && [401, 403].includes(error.status)) {
    return res.status(422).json({ message: "Zernio rejected this API key or profile." });
  }
  if (error instanceof ZernioApiError && error.status === 429) {
    return res.status(429).json({ message: "Zernio is rate limiting requests. Try again shortly." });
  }
  return res.status(502).json({ message: "Could not reach Zernio. Try again shortly." });
}

async function getProfiles(key: string): Promise<WorkspaceZernioProfile[]> {
  const { profiles } = await listZernioProfiles(key);
  return z.array(z.object({ _id: z.string().optional(), id: z.string().optional(), name: z.string() }))
    .parse(profiles)
    .map(profile => workspaceZernioProfileSchema.parse({ id: profile._id ?? profile.id, name: profile.name }));
}

async function saveSettings(req: AuthenticatedRequest, res: Response, profile: WorkspaceZernioProfile | null, key: string | null) {
  const { data, error } = await createAdminSupabase().rpc("save_workspace_zernio_settings", {
    p_workspace_id: req.params.id,
    p_actor_id: req.user.id,
    p_api_key_ciphertext: key ? encryptSecret(key) : null,
    p_profile_id: profile?.id ?? null,
    p_profile_name: profile?.name ?? null,
  });
  if (error?.code === "23505") return res.status(409).json({ message: "This Zernio profile is assigned to another workspace." });
  if (error) return res.status(503).json(unavailable);
  if (data !== true) return res.status(403).json(denied);
  return res.json({ profile, can_save: Boolean(config.CREDENTIALS_ENCRYPTION_KEY) });
}

router.get(path, authenticate, authorize, async (req, res) => {
  const { data, error } = await createAdminSupabase().from(table)
    .select("profile_id, profile_name").eq("workspace_id", req.params.id).maybeSingle();
  if (error) return res.status(503).json(unavailable);
  return res.json({
    profile: data ? { id: data.profile_id, name: data.profile_name } : null,
    can_save: Boolean(config.CREDENTIALS_ENCRYPTION_KEY),
  });
});

router.post(path + "/profiles", authenticate, authorize, async (req, res) => {
  const parsed = workspaceZernioKeySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Enter a valid Zernio API key." });
  if (!config.CREDENTIALS_ENCRYPTION_KEY) return res.status(503).json(unavailable);
  try {
    return res.json({ profiles: await getProfiles(parsed.data.api_key) });
  } catch (error) {
    return providerError(res, error);
  }
});

router.put(path, authenticate, authorize, async (req, res) => {
  const parsed = workspaceZernioSaveSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Enter a Zernio key and select a profile." });
  if (!config.CREDENTIALS_ENCRYPTION_KEY) return res.status(503).json(unavailable);
  const { api_key, profile_id } = parsed.data;
  let profiles: WorkspaceZernioProfile[];
  try {
    profiles = await getProfiles(api_key);
  } catch (error) {
    return providerError(res, error);
  }
  const profile = profiles.find(item => item.id === profile_id);
  if (!profile) return res.status(422).json({ message: "Choose a profile available to this Zernio key." });
  return saveSettings(req as AuthenticatedRequest, res, profile, api_key);
});

router.delete(path, authenticate, authorize, (req, res) => saveSettings(req as AuthenticatedRequest, res, null, null));

async function getConnection(req: AuthenticatedRequest, res: Response) {
  const { data, error } = await createAdminSupabase().from(table)
    .select("api_key_ciphertext, profile_id").eq("workspace_id", req.params.id).maybeSingle();
  if (error || !data) {
    if (error) res.status(503).json(unavailable);
    else res.status(404).json({ message: "Connect Zernio to this workspace first." });
    return null;
  }
  try {
    const key = decryptSecret(data.api_key_ciphertext);
    if (key) return { key, profileId: data.profile_id as string };
  } catch {
    // An unreadable secret must not fall back to another connection.
  }
  res.status(503).json(unavailable);
  return null;
}

router.get(path + "/accounts", authenticate, authorize, async (req, res) => {
  const connection = await getConnection(req as AuthenticatedRequest, res);
  if (!connection) return;
  try {
    const { accounts } = await listZernioAccounts(connection.key, connection.profileId);
    const safe = accounts.map(account => ({
      id: account._id ?? (account as { id?: string }).id,
      platform: account.platform,
      name: account.displayName || account.username || account.platform,
      active: account.isActive !== false,
    }));
    return res.json(workspaceZernioAccountsSchema.parse({ profile_id: connection.profileId, accounts: safe }));
  } catch (failure) {
    return providerError(res, failure);
  }
});

router.post(path + "/connect", authenticate, authorize, async (req, res) => {
  const parsed = workspaceZernioConnectSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Choose Instagram or Facebook." });
  if (!config.APP_URL) return res.status(503).json(unavailable);
  const connection = await getConnection(req as AuthenticatedRequest, res);
  if (!connection) return;
  try {
    const redirect = new URL("/settings?tab=social", config.APP_URL);
    const { authUrl } = await getZernioConnectUrl(connection.key, parsed.data.platform, connection.profileId, redirect.href);
    const destination = new URL(authUrl);
    const allowedHosts = ["zernio.com", "instagram.com", "facebook.com"];
    if (destination.protocol !== "https:" || destination.username || destination.password ||
      !allowedHosts.some(host => destination.hostname === host || destination.hostname.endsWith("." + host))) {
      return res.status(502).json({ message: "Zernio returned an invalid connection link." });
    }
    return res.json({ auth_url: destination.href });
  } catch (failure) {
    return providerError(res, failure);
  }
});

export default router;
