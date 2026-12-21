import { createHash } from "node:crypto";
import sharp from "sharp";
import { z } from "zod";
import { type WorkspaceGenerationRequest } from "../../shared/workspace-generation.js";
import { workspacePostSchema } from "../../shared/workspace-posts.js";
import { config } from "../config/index.js";
import { LEGACY_BUCKET, parseAssetUrl, publicUrlForKey } from "../lib/r2.js";
import { browserAssetUrl } from "../lib/local-dev-stack.js";
import { decryptSecret } from "../lib/secret-crypto.js";
import { getStyleCatalogPayload } from "../routes/style-catalog.routes.js";
import { uploadFile } from "../storage.js";
import { createAdminSupabase } from "../supabase.js";
import { chatCompletion } from "./ai-gateway.service.js";
import { cropToExactAspectRatio } from "./image-crop.service.js";
import { applyLogoOverlay } from "./image-optimization.service.js";
import { OpenRouterImageProvider } from "./image-provider.js";

const planSchema = z.object({
  caption: z.string().trim().min(1).max(2200),
  image_prompt: z.string().trim().min(1).max(5000),
});
const languages = { pt: "Brazilian Portuguese", es: "Spanish", en: "English" };
const errors: Record<string, [number, string]> = {
  denied: [403, "You do not have permission to generate company posts."],
  disabled: [409, "This generation source is not enabled for the workspace."],
  limit: [429, "This workspace has reached its monthly generation limit."],
  busy: [409, "Another post is being generated in this workspace."],
  running: [409, "This request is still running. Check the posts list shortly."],
  conflict: [409, "This generation request identifier is already in use."],
  failed: [409, "This generation request already ended. Start a new attempt."],
};

export class WorkspaceGenerationError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

async function loadWorkspaceLogo(workspaceId: string, url: string | undefined, signal: AbortSignal) {
  const asset = await parseAssetUrl(url);
  const prefix = `workspaces/${workspaceId}/logo/`;
  if (!asset || !url || !asset.key.startsWith(prefix) ||
      !/^[a-f0-9-]{36}\.(png|jpg|jpeg|webp|gif)$/.test(asset.key.slice(prefix.length))) {
    throw new WorkspaceGenerationError(422, "Upload a logo for this workspace first.");
  }
  const canonical = asset.backend === "r2"
    ? await publicUrlForKey(asset.key)
    : createAdminSupabase().storage.from(LEGACY_BUCKET).getPublicUrl(asset.key).data.publicUrl;
  if (url !== browserAssetUrl(canonical)) throw new WorkspaceGenerationError(422, "Upload a logo for this workspace first.");
  const response = await fetch(canonical, { redirect: "error", signal });
  if (!response.ok) throw new WorkspaceGenerationError(422, "Could not load this workspace's logo.");
  return sharp(Buffer.from(await response.arrayBuffer())).resize({ width: 1024, height: 1024, fit: "inside", withoutEnlargement: true }).png().toBuffer();
}

export async function generateWorkspacePost(workspaceId: string, actorId: string, input: WorkspaceGenerationRequest) {
  const sb = createAdminSupabase();
  const platformKey = config.OPENROUTER_API_KEY;
  if (input.source === "platform" && !platformKey) {
    throw new WorkspaceGenerationError(409, errors.disabled[1]);
  }
  const reservation = await sb.rpc("reserve_workspace_generation", {
    p_workspace_id: workspaceId, p_actor_id: actorId, p_id: input.request_id, p_source: input.source,
    p_hash: createHash("sha256").update(JSON.stringify(input)).digest("hex"),
  });
  if (reservation.error) throw new WorkspaceGenerationError(503, "Company generation is temporarily unavailable.");
  const result = reservation.data;
  if (result?.status === "succeeded") {
    const { data, error } = await sb.from("workspace_posts").select("id, caption, image_url, created_at")
      .eq("workspace_id", workspaceId).eq("id", result.post_id).is("trashed_at", null).maybeSingle();
    if (error || !data) throw new WorkspaceGenerationError(409, "This generation result is no longer available.");
    return workspacePostSchema.parse(data);
  }
  if (result?.status !== "reserved") {
    const [status, message] = errors[result?.status] ?? [503, "Company generation is temporarily unavailable."];
    throw new WorkspaceGenerationError(status, message);
  }

  const signal = AbortSignal.timeout(150_000);
  try {
    const apiKey = input.source === "platform" ? platformKey : decryptSecret(result.ciphertext);
    if (!apiKey) throw new WorkspaceGenerationError(503, "This workspace's generation credentials are unavailable.");
    const [workspace, brand, styleCatalog] = await Promise.all([
      sb.from("workspaces").select("name, language").eq("id", workspaceId).eq("kind", "company").single(),
      sb.from("workspace_brand_settings").select("company_type, brand_colors, style_description, logo_url")
        .eq("workspace_id", workspaceId).maybeSingle(),
      getStyleCatalogPayload(),
    ]);
    if (workspace.error || brand.error) throw new WorkspaceGenerationError(503, "Company brand settings are unavailable.");
    const logo = input.use_logo ? await loadWorkspaceLogo(workspaceId, brand.data?.logo_url, signal) : null;
    const language = languages[workspace.data.language as keyof typeof languages] ?? languages.en;
    const planReply = await chatCompletion({
      apiKey,
      model: styleCatalog.ai_models?.text_generation ?? "gemini-2.5-flash",
      maxTokens: 2500,
      fallbackModels: [],
      signal,
      responseFormat: { type: "json_object" },
      messages: [{
        role: "system",
        content: `Create a branded image post. Return JSON with exactly caption and image_prompt.
Write the caption and any visible image text in ${language}. Keep the caption under 2200 characters.
Use the supplied brand and brief as creative input. Do not invent prices, claims or links.
Describe the composition and provide exact visible copy when requested. Leave out artwork logos. The application overlays the logo.`,
      }, {
        role: "user",
        content: JSON.stringify({
          brand: {
            name: workspace.data.name, type: brand.data?.company_type,
            colors: brand.data?.brand_colors, style: brand.data?.style_description,
          },
          aspectRatio: input.aspect_ratio,
          brief: input.prompt,
        }),
      }],
    });
    const plan = planSchema.parse(JSON.parse(planReply.text));
    const image = await new OpenRouterImageProvider().generate({
      apiKey, prompt: plan.image_prompt, aspectRatio: input.aspect_ratio, resolution: "1K",
      model: styleCatalog.ai_models?.image_generation, signal,
    });
    const cropped = await cropToExactAspectRatio(image.buffer, input.aspect_ratio);
    const composed = logo ? await applyLogoOverlay(cropped, logo) : cropped;
    const jpeg = await sharp(composed).flatten({ background: "#ffffff" }).jpeg({ quality: 90 }).toBuffer();
    const imageUrl = await uploadFile(`workspaces/${workspaceId}/posts`, jpeg, "image/jpeg");
    const finish = await sb.rpc("finish_workspace_generation", {
      p_workspace_id: workspaceId, p_id: input.request_id, p_caption: plan.caption, p_image_url: imageUrl,
    });
    if (finish.error || !finish.data) throw new WorkspaceGenerationError(503, "Could not save this company post.");
    return workspacePostSchema.parse(finish.data);
  } catch (error) {
    await sb.from("workspace_generation_jobs").update({ status: "failed" })
      .eq("workspace_id", workspaceId).eq("id", input.request_id).eq("status", "running");
    if (error instanceof WorkspaceGenerationError) throw error;
    throw new WorkspaceGenerationError(502, "Could not generate the image and caption.");
  }
}
