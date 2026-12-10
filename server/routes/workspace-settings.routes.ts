import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { workspaceLogoSchema, workspaceSettingsSchema } from "../../shared/workspace-settings.js";
import { requireAuth, type AuthenticatedRequest } from "../middleware/auth.middleware.js";
import { createAdminSupabase } from "../supabase.js";

const router = Router();
const authenticate: RequestHandler = (req, res, next) => requireAuth(req as AuthenticatedRequest, res, next);
const path = "/api/workspaces/:id/settings";
const uuid = z.string().uuid();
const unavailable = { message: "Company settings are temporarily unavailable." };
const notFound = { message: "Company workspace not found or access denied." };

router.get(path, authenticate, async (req, res) => {
  const workspaceId = uuid.safeParse(req.params.id);
  if (!workspaceId.success) return res.status(404).json(notFound);
  const { supabase } = req as AuthenticatedRequest;

  const { data: company, error } = await supabase.from("workspaces")
    .select("name, language, timezone")
    .eq("id", workspaceId.data)
    .eq("kind", "company")
    .maybeSingle();
  if (error) return res.status(503).json(unavailable);
  if (!company) return res.status(404).json(notFound);

  const { data: brand, error: brandError } = await supabase.from("workspace_brand_settings")
    .select("website_url, company_type, brand_colors, style_description")
    .eq("workspace_id", workspaceId.data)
    .maybeSingle();
  if (brandError) return res.status(503).json(unavailable);

  return res.set("Cache-Control", "no-store").json({
    ...company,
    website_url: brand?.website_url ?? "",
    company_type: brand?.company_type ?? "",
    brand_colors: brand?.brand_colors ?? [],
    style_description: brand?.style_description ?? "",
  });
});

router.put(path, authenticate, async (req, res) => {
  const workspaceId = uuid.safeParse(req.params.id);
  if (!workspaceId.success) return res.status(404).json(notFound);
  const body = workspaceSettingsSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ message: body.error.issues[0]?.message ?? "Invalid company settings." });

  const { user } = req as AuthenticatedRequest;
  const settings = body.data;
  const { data, error } = await createAdminSupabase().rpc("update_company_workspace_settings", {
    p_workspace_id: workspaceId.data,
    p_actor_id: user.id,
    p_name: settings.name,
    p_language: settings.language,
    p_timezone: settings.timezone,
    p_website_url: settings.website_url,
    p_company_type: settings.company_type,
    p_brand_colors: settings.brand_colors,
    p_style_description: settings.style_description,
  });

  if (error?.code === "P0002") return res.status(404).json(notFound);
  if (error?.code === "22023" || error?.code === "23514") {
    return res.status(400).json({ message: "Invalid company settings." });
  }
  if (error || !data) return res.status(503).json(unavailable);
  return res.set("Cache-Control", "no-store").json(data);
});

router.put(path + "/logo", authenticate, async (req, res) => {
  const workspaceId = uuid.safeParse(req.params.id);
  if (!workspaceId.success) return res.status(404).json(notFound);
  const body = workspaceLogoSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ message: "Invalid company logo." });
  const { user } = req as AuthenticatedRequest;
  const { data, error } = await createAdminSupabase().rpc("save_workspace_logo", {
    p_workspace_id: workspaceId.data,
    p_actor_id: user.id,
    p_logo_url: body.data.logo_url,
  });
  if (error) return res.status(503).json(unavailable);
  if (data !== true) return res.status(404).json(notFound);
  return res.set("Cache-Control", "no-store").json(body.data);
});

export default router;
