import { open, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { createWorkspaceClient, WorkspaceApiError } from "./api.mjs";

const maxArtworkBytes = 5 * 1024 * 1024;
const artworkTypes = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};
const imageName = /^[a-z\d][a-z\d ._-]{0,199}\.(png|jpe?g|webp)$/i;
const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const imageUrlSchema = z.string().url().startsWith("https://").max(2048);

class ArtworkError extends Error {}

function matchesImageHeader(bytes, extension) {
  if (extension === "png") return bytes.subarray(0, 8).equals(pngHeader);
  if (extension === "webp") return bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP";
  return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

async function readArtwork(directory, filename) {
  if (!directory) throw new ArtworkError("Configure XAREABLE_ARTWORK_DIR before uploading artwork.");
  const extension = filename.match(imageName)?.[1].toLowerCase();
  if (!extension) throw new ArtworkError("Use a PNG, JPEG, or WebP filename in the configured artwork directory.");

  try {
    const root = await realpath(directory);
    const path = await realpath(resolve(root, filename));
    const relativePath = relative(root, path);
    if (!relativePath || relativePath.startsWith("..") || isAbsolute(relativePath)) {
      throw new ArtworkError("Artwork must stay in the configured artwork directory.");
    }
    const file = await open(path, "r");
    try {
      const stats = await file.stat();
      const { size } = stats;
      if (!stats.isFile() || !size || size > maxArtworkBytes) {
        throw new ArtworkError("Artwork must be a regular, nonempty image up to 5 MB.");
      }
      const bytes = Buffer.alloc(size + 1);
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
        if (bytesRead === 0) break;
        offset += bytesRead;
      }
      if (offset !== size) throw new ArtworkError("Artwork changed during the read. Stage a finished image and retry.");
      const artwork = bytes.subarray(0, size);
      if (!matchesImageHeader(artwork, extension)) {
        throw new ArtworkError("Artwork contents do not match the filename. Export it as PNG, JPEG, or WebP.");
      }
      return { bytes: artwork, contentType: artworkTypes[extension] };
    } finally {
      await file.close();
    }
  } catch (error) {
    if (error instanceof ArtworkError) throw error;
    throw new ArtworkError("Could not read that file from the configured artwork directory.");
  }
}

function result(handler) {
  return async (args) => {
    try {
      const data = await handler(args);
      return { structuredContent: data, content: [{ type: "text", text: JSON.stringify(data) }] };
    } catch (error) {
      const message = error instanceof WorkspaceApiError || error instanceof ArtworkError
        ? error.message
        : "Xareable request could not be completed. Check the connection and try again.";
      return { isError: true, content: [{ type: "text", text: message }] };
    }
  };
}

export function createXareableServer({
  token = process.env.XAREABLE_ACCESS_TOKEN,
  workspaceSlug = process.env.XAREABLE_WORKSPACE_SLUG,
  artworkDir = process.env.XAREABLE_ARTWORK_DIR,
  apiOrigin = process.env.XAREABLE_API_ORIGIN,
} = {}) {
  const workspace = createWorkspaceClient({ token, workspaceSlug, apiOrigin });
  const server = new McpServer({ name: "xareable", version: "0.1.0" });
  server.registerTool("get_workspace", {
    description: "Check the workspace configured for this connection and the signed-in member's role. Call before drafting to verify the intended company, normally SimulaGol.",
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, result(() => workspace.getWorkspace()));

  server.registerTool("list_posts", {
    description: "List active posts and drafts in the configured workspace, newest first. Carousel image_urls are in slide order. A null publication status means there is no publication receipt. Pass next_cursor back unchanged to read more.",
    inputSchema: { cursor: z.string().max(80).optional().describe("An opaque next_cursor from the preceding page.") },
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, result(({ cursor }) => workspace.listPosts(cursor)));

  server.registerTool("upload_artwork", {
    description: "Upload a finished feed image to Xareable's media storage. Stage the PNG, JPEG, or WebP, up to 5 MB, in the configured artwork directory first. Use the returned image_url when saving the draft; this tool uploads media only.",
    inputSchema: { filename: z.string().regex(imageName).describe("Staged file basename, for example matchday.jpg.") },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  }, result(async ({ filename }) => ({
    image_url: await workspace.uploadImage(await readArtwork(artworkDir, filename)),
  })));

  server.registerTool("save_draft", {
    description: "Create or update a company draft without scheduling or publishing it. For a carousel, provide 2 to 10 uploaded URLs in slide order and use the first as the cover. Reuse the same UUID and exact content when retrying a create.",
    inputSchema: {
      action: z.enum(["create", "update"]).describe("Create a new draft or update an existing draft."),
      id: z.string().uuid().describe("Stable draft UUID. For an update, use the ID returned by list_posts."),
      caption: z.string().trim().min(1).max(2200).describe("Final caption for this draft, up to 2200 characters."),
      image_url: imageUrlSchema.nullable().describe("Single image or first carousel slide from upload_artwork. Use null for a text-only draft."),
      image_urls: z.array(imageUrlSchema).min(2).max(10).nullable().optional()
        .describe("Carousel image URLs in slide order. Omit on update to preserve the current carousel, or pass null to clear it."),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  }, result(({ action, id, caption, image_url, image_urls }) => {
    const draft = { id, caption, imageUrl: image_url, imageUrls: image_urls };
    return action === "create" ? workspace.createDraft(draft) : workspace.updateDraft(draft);
  }));
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await createXareableServer().connect(new StdioServerTransport());
}
