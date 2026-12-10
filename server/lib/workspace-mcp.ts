import { createHash, randomBytes, randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { z } from "zod";
import { createWorkspacePostSchema, workspacePostHasMatchingCover, WORKSPACE_POST_PAGE_SIZE } from "../../shared/workspace-posts.js";
import { IMMUTABLE_CACHE_CONTROL, presignPut, putObject } from "./r2.js";
import { DEFAULT_MAX_UPLOAD_BYTES, validateBase64Upload } from "./upload-validation.js";

export const MCP_PATH = "/api/mcp";
export const MCP_SCOPE = "workspace:drafts";
export const MCP_TOKEN_TTL = 3600;
export const MCP_KEY_TTL_DAYS = 180;
export const MCP_OPAQUE_CREDENTIAL = /^[a-zA-Z0-9_-]{43}$/;

export function hashCredential(value: string) {
  return createHash("sha256").update(value).digest("base64url");
}

export function createCredential() {
  return randomBytes(32).toString("base64url");
}

export type McpActor = {
  workspace_id: string;
  user_id: string;
  name: string;
  slug: string;
  role: string;
  can_write: boolean;
};

const cursorSchema = z.object({
  created_at: z.string().datetime({ offset: true }),
  id: z.string().uuid(),
});
const mimeSchema = z.enum(["image/png", "image/jpeg", "image/webp"]);
const formats = { "image/png": "png", "image/jpeg": "jpeg", "image/webp": "webp" } as const;
const maxBase64Length = Math.ceil(DEFAULT_MAX_UPLOAD_BYTES / 3) * 4;

function result(value: Record<string, unknown>) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value) }], structuredContent: value };
}

function failure(message: string) {
  return { content: [{ type: "text" as const, text: message }], isError: true };
}

export function buildWorkspaceMcp(db: SupabaseClient, actor: McpActor, hash: string, resource: string, store = putObject, prepare = presignPut) {
  const server = new McpServer({ name: "Xareable", version: "1.0.0" }, {
    instructions: "This connection is limited to one company workspace. Create a draft and share it for review. Publishing happens in Xareable's approval workflow.",
  });
  const auth = { p_hash: hash, p_resource: resource };
  const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

  server.registerTool("get_workspace", {
    description: "Return the company workspace and the current role for this connection.",
    inputSchema: {}, annotations: readOnly,
  }, () => result({ id: actor.workspace_id, name: actor.name, slug: actor.slug, role: actor.role, can_write: actor.can_write }));

  server.registerTool("list_posts", {
    description: "List active posts and drafts, newest first. Carousel image_urls are in slide order. Pass next_cursor unchanged to read more. A null publication status means there is no publication receipt.",
    inputSchema: { cursor: z.string().max(256).optional() }, annotations: readOnly,
  }, async ({ cursor }) => {
    let before: z.infer<typeof cursorSchema> | undefined;
    if (cursor) {
      try {
        before = cursorSchema.parse(JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")));
      } catch {
        return failure("Invalid cursor. Use the next_cursor returned by list_posts.");
      }
    }
    const { data, error } = await db.rpc("mcp_list_posts_v2", { ...auth, p_before: before?.created_at ?? null, p_before_id: before?.id ?? null });
    if (error) return failure("Posts are temporarily unavailable.");
    const rows = data ?? [];
    const posts = rows.slice(0, WORKSPACE_POST_PAGE_SIZE);
    const last = posts.at(-1);
    const next = rows.length > posts.length && last
      ? Buffer.from(JSON.stringify({ created_at: last.created_at, id: last.id })).toString("base64url")
      : null;
    return result({ posts, next_cursor: next });
  });

  if (!actor.can_write) return server;

  server.registerTool("save_draft", {
    description: "Create or update a company draft without scheduling or publishing. For a carousel, pass 2 to 10 uploaded image URLs in image_urls in slide order, with the first URL as image_url. On an update, omit image_urls to keep the current carousel or pass null to clear it. Reuse the draft UUID and exact content when retrying a create.",
    inputSchema: createWorkspacePostSchema.extend({ action: z.enum(["create", "update"]) }).shape,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ id, action, caption, image_url, image_urls }) => {
    if (!workspacePostHasMatchingCover({ image_url, image_urls })) {
      return failure("Use the first carousel slide as the cover image.");
    }
    const { data, error } = await db.rpc("mcp_save_draft_v2", {
      ...auth, p_id: id, p_action: action, p_caption: caption, p_image_url: image_url,
      p_image_urls: image_urls ?? null, p_set_image_urls: image_urls !== undefined,
    });
    if (error?.code === "23514") {
      if (error.message.includes("workspace_posts_carousel_media_check")) {
        return failure("Keep the first carousel slide as the cover, replace the slide list, or clear the carousel.");
      }
      return failure("This draft is locked for review or publication.");
    }
    if (error || !data) return failure("The draft could not be saved.");
    if (data.error === "not_found") return failure("Draft not found in this workspace.");
    if (data.error === "conflict") return failure("This draft identifier is already in use.");
    if (data.error) return failure("The draft cannot be changed by this connection.");
    return result(data);
  });

  server.registerTool("upload_artwork", {
    description: "Upload a finished PNG, JPEG or WebP of up to 5 MiB. For a local file, supply its byte length and PUT the file to the returned upload_url using exactly the returned headers. Wait for success before saving a draft with image_url. Alternatively provide base64 data, without a data URL prefix. Uploaded artwork is accessible to anyone with its image_url.",
    inputSchema: {
      content_type: mimeSchema,
      content_length: z.number().int().min(1).max(DEFAULT_MAX_UPLOAD_BYTES).optional(),
      data: z.string().min(4).max(maxBase64Length).optional(),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async ({ content_type, content_length, data }) => {
    if ((data === undefined) === (content_length === undefined)) return failure("Provide either content_length for a signed upload or base64 data for a direct upload.");
    const format = formats[content_type];
    const key = `workspaces/${actor.workspace_id}/posts/${randomUUID()}.${format === "jpeg" ? "jpg" : format}`;
    const { data: current, error } = await db.rpc("mcp_connection_actor", auth).maybeSingle<McpActor>();
    if (error || !current?.can_write) return failure("This connection can no longer upload artwork.");

    if (content_length !== undefined) {
      try {
        const upload = await prepare({ key, contentType: content_type, contentLength: content_length, expiresIn: 120 });
        return result({ upload_url: upload.uploadUrl, headers: upload.headers, image_url: upload.publicUrl, expires_in: upload.expiresIn });
      } catch {
        return failure("Signed uploads are unavailable. Pass base64 data to upload directly.");
      }
    }
    const validated = validateBase64Upload(data, content_type, mimeSchema.options);
    if (!validated.ok) return failure(validated.message);
    if (validated.buffer.toString("base64").replace(/=+$/, "") !== data?.replace(/=+$/, "")) return failure("Invalid base64 image data.");
    let pixels: Buffer;
    try {
      const image = sharp(validated.buffer, { limitInputPixels: 16_000_000, failOn: "error" });
      const metadata = await image.metadata();
      if (metadata.format !== format || (metadata.pages ?? 1) !== 1) return failure("Upload a static image matching its declared format.");
      pixels = await image.rotate().toFormat(format).toBuffer();
    } catch {
      return failure("Image is corrupt or exceeds 16 megapixels.");
    }
    if (pixels.length > DEFAULT_MAX_UPLOAD_BYTES) return failure("The processed image exceeds 5 MiB.");
    try {
      const image_url = await store({
        key, body: pixels, contentType: content_type, cacheControl: IMMUTABLE_CACHE_CONTROL,
      });
      return result({ image_url });
    } catch {
      return failure("The artwork could not be stored.");
    }
  });
  return server;
}
