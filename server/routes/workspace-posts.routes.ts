import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { isWorkspaceRole, roleCan } from "../../shared/workspace-permissions.js";
import {
  createWorkspacePostSchema, updateWorkspacePostSchema, workspacePostHasMatchingCover, workspacePostMediaFitsFormat,
  WORKSPACE_POST_PAGE_SIZE, type WorkspacePostDraft,
} from "../../shared/workspace-posts.js";
import { requireAuth, type AuthenticatedRequest } from "../middleware/auth.middleware.js";

const router = Router();
const authenticate: RequestHandler = (req, res, next) => requireAuth(req as AuthenticatedRequest, res, next);
const path = "/api/workspaces/:id/posts";
const uuid = z.string().uuid();
const pageSchema = z.coerce.number().int().min(1).max(1000000).default(1);
const viewSchema = z.enum(["active", "trash"]).default("active");
const trashSchema = z.object({ trashed: z.boolean() }).strict();
const columns = "id, caption, image_url, image_urls, format, video_url, created_at, revision";
const columnsWithPublication = `${columns}, workspace_post_publications(status)` as const;

function withPublicationStatus<T extends { workspace_post_publications?: { status: string } | { status: string }[] | null }>(
  { workspace_post_publications: publication, ...post }: T,
) {
  return { ...post, publication_status: (Array.isArray(publication) ? publication[0] : publication)?.status ?? null };
}
// Legacy clients validate responses strictly. Send the added field only to clients that opt in.
function withRequestedRevision<T extends { revision: number }>(post: T, include: boolean) {
  if (include) return post;
  const { revision, ...legacyPost } = post;
  return legacyPost;
}

const notFound = { message: "Company workspace not found or access denied." };
const unavailable = { message: "Company posts are temporarily unavailable." };
const invalidDraft = { message: "Invalid company post draft. Use two to ten distinct HTTPS images for a carousel and set its first slide as the cover." };
const invalidMedia = { message: "Use one image or a carousel for a feed post, one image or one video for a story, and one video for a reel." };
/** An update without a format keeps the stored one, so the database constraint decides. */
const mediaFits = (draft: WorkspacePostDraft) => draft.format === undefined || workspacePostMediaFitsFormat(draft);

const authorize: RequestHandler = async (req, res, next) => {
  const workspaceId = uuid.safeParse(req.params.id);
  res.set("Cache-Control", "no-store");
  if (!workspaceId.success) {
    res.status(404).json(notFound);
    return;
  }
  const { supabase } = req as AuthenticatedRequest;
  const { data: role, error } = await supabase.rpc("workspace_post_role", { target_workspace_id: workspaceId.data });
  if (error) {
    res.status(503).json(unavailable);
    return;
  }
  if (!isWorkspaceRole(role)) {
    res.status(404).json(notFound);
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD" && !roleCan(role, "create_content")) {
    res.status(403).json({ message: "You do not have permission to edit company posts." });
    return;
  }
  next();
};

router.get(path, authenticate, authorize, async (req, res) => {
  const page = pageSchema.safeParse(req.query.page);
  if (!page.success) return res.status(400).json({ message: "Invalid company posts page." });
  const view = viewSchema.safeParse(req.query.view);
  if (!view.success) return res.status(400).json({ message: "Invalid company posts view." });
  const { supabase } = req as AuthenticatedRequest;
  const from = (page.data - 1) * WORKSPACE_POST_PAGE_SIZE;
  const query = supabase.from("workspace_posts")
    .select(columnsWithPublication, { count: "exact" })
    .eq("workspace_id", req.params.id);
  const visible = view.data === "trash"
    ? query.not("trashed_at", "is", null).order("trashed_at", { ascending: false })
    : query.is("trashed_at", null).order("created_at", { ascending: false });
  const { data, count, error } = await visible
    .order("id", { ascending: false })
    .range(from, from + WORKSPACE_POST_PAGE_SIZE - 1);
  if (error) return res.status(503).json(unavailable);
  const posts = (data ?? []).map(post => withRequestedRevision(withPublicationStatus(post), req.query.include_revision === "1"));
  return res.json({ posts, totalCount: count ?? 0 });
});

router.post(path, authenticate, authorize, async (req, res) => {
  const parsed = createWorkspacePostSchema.safeParse(req.body);
  if (!parsed.success || !workspacePostHasMatchingCover(parsed.data)) return res.status(400).json(invalidDraft);
  if (!workspacePostMediaFitsFormat(parsed.data)) return res.status(400).json(invalidMedia);
  const { user, supabase } = req as AuthenticatedRequest;
  const { data, error } = await supabase.from("workspace_posts")
    .insert({ ...parsed.data, workspace_id: req.params.id }).select(columns).single();
  if (error?.code === "23505") {
    const existing = await supabase.from("workspace_posts").select(columns)
      .eq("workspace_id", req.params.id).eq("id", parsed.data.id).eq("created_by", user.id).maybeSingle();
    if (existing.error) return res.status(503).json(unavailable);
    if (existing.data?.caption === parsed.data.caption && existing.data.image_url === parsed.data.image_url &&
      (existing.data.format ?? "feed") === (parsed.data.format ?? "feed") &&
      (existing.data.video_url ?? null) === (parsed.data.video_url ?? null) &&
      JSON.stringify(existing.data.image_urls ?? null) === JSON.stringify(parsed.data.image_urls ?? null)) {
      return res.json(withRequestedRevision(existing.data, req.query.include_revision === "1"));
    }
    return res.status(409).json({ message: "This draft identifier is already in use." });
  }
  if (error?.code === "42501") return res.status(403).json(notFound);
  if (error || !data) return res.status(503).json(unavailable);
  return res.status(201).json(withRequestedRevision(data, req.query.include_revision === "1"));
});

router.put(path + "/:postId", authenticate, authorize, async (req, res) => {
  const postId = uuid.safeParse(req.params.postId);
  if (!postId.success) return res.status(404).json({ message: "Company post not found." });
  const parsed = updateWorkspacePostSchema.safeParse(req.body);
  if (!parsed.success || !workspacePostHasMatchingCover(parsed.data)) return res.status(400).json(invalidDraft);
  if (!mediaFits(parsed.data)) return res.status(400).json(invalidMedia);
  const { expected_revision, ...draft } = parsed.data;
  const { supabase } = req as AuthenticatedRequest;
  const findActive = () => supabase.from("workspace_posts").select(columnsWithPublication)
    .eq("workspace_id", req.params.id).eq("id", postId.data).is("trashed_at", null).maybeSingle();

  let revision = expected_revision;
  if (revision === undefined) {
    // Older clients do not send a snapshot revision. Guard overlapping requests
    // with the revision observed when this request starts instead.
    const current = await findActive();
    if (current.error) return res.status(503).json(unavailable);
    if (!current.data) return res.status(404).json({ message: "Company post not found." });
    revision = current.data.revision;
  }
  const { data, error } = await supabase.from("workspace_posts")
    .update(draft).eq("workspace_id", req.params.id).eq("id", postId.data)
    .is("trashed_at", null).eq("revision", revision)
    .select(columns).maybeSingle();
  if (error?.code === "42501") return res.status(403).json(notFound);
  if (error?.code === "23514" && error.message.includes("workspace_posts_format_media_check")) return res.status(400).json(invalidMedia);
  if (error?.code === "23514") return res.status(409).json({ message: error.message });
  if (error) return res.status(503).json(unavailable);
  if (data) return res.json(withRequestedRevision(data, req.query.include_revision === "1"));
  const current = await findActive();
  if (current.error) return res.status(503).json(unavailable);
  if (!current.data) return res.status(404).json({ message: "Company post not found." });
  return res.status(409).json({
    code: "draft_conflict",
    message: "This draft changed after you opened it.",
    current: withPublicationStatus(current.data),
  });
});

router.patch(path + "/:postId/trash", authenticate, authorize, async (req, res) => {
  const postId = uuid.safeParse(req.params.postId);
  if (!postId.success) return res.status(404).json({ message: "Company post not found." });
  const parsed = trashSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Invalid trash action." });
  const { supabase } = req as AuthenticatedRequest;
  const { data, error } = await supabase.rpc("set_workspace_post_trashed", {
    target_workspace_id: req.params.id,
    target_post_id: postId.data,
    to_trash: parsed.data.trashed,
  });
  if (error) return res.status(503).json(unavailable);
  if (data !== true) return res.status(404).json({ message: "Company post not found." });
  return res.status(204).end();
});

export default router;
