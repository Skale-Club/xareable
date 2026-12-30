/**
 * Trash routes. A restore or permanent delete only succeeds for an
 * owned post still in trash. Deleting a row transactionally queues its media.
 */
import { Router, Request, Response } from "express";
import { z } from "zod";
import { authenticateUser, AuthenticatedRequest } from "../middleware/auth.middleware.js";
import { createAdminSupabase } from "../supabase.js";
import { TRASH_RETENTION_DAYS, trashListResponseSchema } from "../../shared/schema.js";

const router = Router();
const postIdSchema = z.string().uuid();

/** Compute integer days remaining until permanent purge (clamped at 0). */
function daysRemaining(trashedAtIso: string): number {
  const trashedMs = new Date(trashedAtIso).getTime();
  const elapsedDays = Math.floor((Date.now() - trashedMs) / 86_400_000);
  return Math.max(0, TRASH_RETENTION_DAYS - elapsedDays);
}

// ─────────────────────────────────────────────────────────────────
// GET /api/trash
// ─────────────────────────────────────────────────────────────────
router.get("/api/trash", async (req: Request, res: Response): Promise<void> => {
  const authResult = await authenticateUser(req as AuthenticatedRequest);
  if (!authResult.success) {
    res.status(authResult.statusCode).json({ message: authResult.message });
    return;
  }
  const { user, supabase } = authResult;

  const { data: rows, error } = await supabase
    .from("posts")
    .select("id, created_at, image_url, thumbnail_url, content_type, slide_count, caption, trashed_at")
    .eq("user_id", user.id)
    .not("trashed_at", "is", null)
    .order("trashed_at", { ascending: false });

  if (error) {
    console.error("[Trash] Failed to fetch trashed posts:", error);
    res.status(500).json({ message: "Failed to fetch trash" });
    return;
  }

  const posts = (rows || []).map((row: any) => ({
    id: row.id,
    created_at: row.created_at,
    image_url: row.thumbnail_url || row.image_url || null,
    thumbnail_url: row.thumbnail_url || null,
    content_type: row.content_type || "image",
    slide_count: typeof row.slide_count === "number" ? row.slide_count : null,
    caption: row.caption || null,
    trashed_at: row.trashed_at as string,
    days_remaining: daysRemaining(row.trashed_at as string),
  }));

  res.json(trashListResponseSchema.parse({ posts }));
});

// ─────────────────────────────────────────────────────────────────
// POST /api/trash/:id/restore
// ─────────────────────────────────────────────────────────────────
router.post("/api/trash/:id/restore", async (req: Request, res: Response): Promise<void> => {
  const authResult = await authenticateUser(req as AuthenticatedRequest);
  if (!authResult.success) {
    res.status(authResult.statusCode).json({ message: authResult.message });
    return;
  }
  const id = postIdSchema.safeParse(req.params.id);
  if (!id.success) {
    res.status(404).json({ message: "Trashed post not found" });
    return;
  }

  const newExpiresAt = new Date(
    Date.now() + TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
  const { data: restored, error } = await createAdminSupabase().rpc("restore_trashed_post", {
    p_id: id.data,
    p_user_id: authResult.user.id,
    p_expires_at: newExpiresAt,
  });
  if (error) {
    console.error("[Trash] Restore failed:", error);
    res.status(500).json({ message: "Failed to restore post" });
    return;
  }
  if (!restored) {
    res.status(404).json({ message: "Trashed post not found" });
    return;
  }

  res.json({ success: true, id: id.data, expires_at: newExpiresAt });
});

router.delete("/api/trash/:id", async (req: Request, res: Response): Promise<void> => {
  const authResult = await authenticateUser(req as AuthenticatedRequest);
  if (!authResult.success) {
    res.status(authResult.statusCode).json({ message: authResult.message });
    return;
  }

  const id = postIdSchema.safeParse(req.params.id);
  if (!id.success) {
    res.status(404).json({ message: "Trashed post not found" });
    return;
  }

  const { data: deleted, error } = await createAdminSupabase().rpc("delete_owned_post", {
    p_id: id.data,
    p_user_id: authResult.user.id,
    p_trashed: true,
  });
  if (error) {
    console.error("[Trash] Permanent delete failed:", error);
    res.status(500).json({ message: "Failed to delete post" });
    return;
  }
  if (!deleted) {
    res.status(404).json({ message: "Trashed post not found" });
    return;
  }

  res.json({ success: true, id: id.data, deletedStorageObjectCount: 0, storageCleanupQueued: true });
});

export default router;
