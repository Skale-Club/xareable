/**
 * Posts Routes - Post CRUD operations
 * Handles post retrieval and management
 */

import { getSelectedOpenAIKey, withGenerationProvider } from "../services/generation-settings.service.js";
import { Router, Request, Response } from "express";
import { cleanupExpiredPostsResponseSchema, postFeedbackRequestSchema, postsPageResponseSchema } from "../../shared/schema.js";
import { authenticateUser, AuthenticatedRequest, getOpenRouterApiKey } from "../middleware/auth.middleware.js";
import {
    ensureCaptionQuality,
    normalizeContentLanguage,
} from "../services/caption-quality.service.js";
import { uploadFile } from "../storage.js";
import { createAdminSupabase } from "../supabase.js";
import { deleteAssetsByUrl } from "../lib/r2.js";

const router = Router();

function extractPromptField(prompt: string | null | undefined, fieldLabel: string): string | null {
    if (!prompt) return null;
    const match = prompt.match(new RegExp(`^${fieldLabel}:\\s*(.+)$`, "im"));
    return match?.[1]?.trim() || null;
}

/**
 * GET /api/posts
 * Returns paginated posts for the authenticated user
 */
router.get("/api/posts", async (req: Request, res: Response): Promise<void> => {
    const authResult = await authenticateUser(req as AuthenticatedRequest);

    if (!authResult.success) {
        res.status(authResult.statusCode).json({ message: authResult.message });
        return;
    }

    const { user, supabase } = authResult;

    // Parse pagination parameters
    const requestedPage = Number.parseInt(String(req.query.page ?? "1"), 10);
    const requestedLimit = Number.parseInt(String(req.query.limit ?? "12"), 10);
    const page = Number.isFinite(requestedPage) && requestedPage > 0 ? requestedPage : 1;
    const limit = Number.isFinite(requestedLimit) && requestedLimit > 0
        ? Math.min(requestedLimit, 100)
        : 12;
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    // Helper to check for missing table errors
    const isMissingSchemaTable = (error: any, table: string) =>
        typeof error?.message === "string" &&
        error.message.includes(`Could not find the table 'public.${table}' in the schema cache`);
    const isMissingColumn = (error: any, column: string) => {
        const message = String(error?.message || "").toLowerCase();
        return message.includes("column") && message.includes(column.toLowerCase()) && message.includes("does not exist");
    };

    // Get total count
    const { count, error: countError } = await supabase
        .from("posts")
        .select("id", { count: "exact", head: true })
        .eq("user_id", user.id)
        .is("trashed_at", null);

    if (countError) {
        if (isMissingSchemaTable(countError, "posts")) {
            res.json(
                postsPageResponseSchema.parse({
                    posts: [],
                    totalCount: 0,
                })
            );
            return;
        }
        res.status(500).json({ message: "Failed to fetch posts count" });
        return;
    }

    // Get posts for current page
    let postsResult: any = await supabase
        .from("posts")
        .select("id, created_at, image_url, thumbnail_url, content_type, slide_count, caption, expires_at")
        .eq("user_id", user.id)
        .is("trashed_at", null)
        .order("created_at", { ascending: false })
        .range(from, to);

    if (postsResult.error && isMissingColumn(postsResult.error, "posts.expires_at")) {
        postsResult = await supabase
            .from("posts")
            .select("id, created_at, image_url, thumbnail_url, content_type, caption")
            .eq("user_id", user.id)
            .order("created_at", { ascending: false })
            .range(from, to);
    }

    if (
        postsResult.error &&
        (
            isMissingColumn(postsResult.error, "posts.thumbnail_url") ||
            isMissingColumn(postsResult.error, "posts.content_type")
        )
    ) {
        postsResult = await supabase
            .from("posts")
            .select("id, created_at, image_url, caption")
            .eq("user_id", user.id)
            .order("created_at", { ascending: false })
            .range(from, to);
    }

    const { data: posts, error: postsError } = postsResult;

    if (postsError) {
        if (isMissingSchemaTable(postsError, "posts")) {
            res.json(
                postsPageResponseSchema.parse({
                    posts: [],
                    totalCount: 0,
                })
            );
            return;
        }
        res.status(500).json({ message: "Failed to fetch posts" });
        return;
    }

    const galleryPosts = (posts || []).map((post: any) => ({
        id: post.id,
        created_at: post.created_at,
        image_url: post.thumbnail_url || post.image_url || null,
        original_image_url: post.image_url || null,
        thumbnail_url: post.thumbnail_url || null,
        content_type: post.content_type ?? "image",
        slide_count: post.slide_count ?? null,
        caption: post.caption || null,
        version_count: 0,
        expires_at: post.expires_at || null,
    }));

    res.json(
        postsPageResponseSchema.parse({
            posts: galleryPosts,
            totalCount: count || 0,
        })
    );
});

/**
 * POST /api/posts/:id/thumbnail
 * Upload or replace a lightweight preview image (WebP/JPEG/PNG) for a post.
 * Optional `version_number` updates `post_versions.thumbnail_url` for edited variants.
 */
router.post("/api/posts/:id/thumbnail", async (req: Request, res: Response): Promise<void> => {
    const authResult = await authenticateUser(req as AuthenticatedRequest);

    if (!authResult.success) {
        res.status(authResult.statusCode).json({ message: authResult.message });
        return;
    }

    const { user, supabase } = authResult;
    const adminSupabase = createAdminSupabase();
    const { id: postId } = req.params;
    const fileValue = typeof req.body?.file === "string" ? req.body.file.trim() : "";
    const contentTypeValue = typeof req.body?.contentType === "string" ? req.body.contentType.trim().toLowerCase() : "";
    const requestedVersion = Number(req.body?.version_number);
    const versionNumber =
        Number.isInteger(requestedVersion) && requestedVersion > 0
            ? requestedVersion
            : null;

    if (!fileValue || !contentTypeValue) {
        res.status(400).json({ message: "Missing file or contentType" });
        return;
    }

    const allowedContentTypes = new Set(["image/webp", "image/jpeg", "image/jpg", "image/png"]);
    if (!allowedContentTypes.has(contentTypeValue)) {
        res.status(400).json({ message: "Unsupported preview contentType" });
        return;
    }

    const base64Payload = fileValue.includes(",") ? fileValue.split(",")[1] || "" : fileValue;
    let fileBuffer: Buffer;
    try {
        fileBuffer = Buffer.from(base64Payload, "base64");
    } catch {
        res.status(400).json({ message: "Invalid base64 file payload" });
        return;
    }

    if (!fileBuffer || fileBuffer.length === 0) {
        res.status(400).json({ message: "Invalid empty file payload" });
        return;
    }

    if (fileBuffer.length > 8 * 1024 * 1024) {
        res.status(413).json({ message: "Preview image too large" });
        return;
    }

    const { data: post, error: postError } = await supabase
        .from("posts")
        .select("id, user_id, image_url")
        .eq("id", postId)
        .single();

    if (postError || !post) {
        res.status(404).json({ message: "Post not found" });
        return;
    }

    if (post.user_id !== user.id) {
        res.status(403).json({ message: "Access denied" });
        return;
    }

    const version = versionNumber === null ? null : (await supabase.from("post_versions")
        .select("id,image_url").eq("post_id", postId).eq("version_number", versionNumber).maybeSingle()).data;
    if ((versionNumber !== null && !version) || (req.body.version_id && req.body.version_id !== version?.id) ||
        (req.body.source_url && req.body.source_url !== (version ?? post).image_url)) {
        res.status(409).json({ message: "This version is unavailable. Reopen the post." });
        return;
    }
    let publicUrl: string;
    try {
        publicUrl = await uploadFile(
            `${user.id}/thumbnails/${version?.id ?? postId}`,
            fileBuffer,
            contentTypeValue,
        );
    } catch (error) {
        console.error("Thumbnail upload failed:", error);
        res.status(500).json({ message: "Failed to upload thumbnail" });
        return;
    }

    if (versionNumber === null) {
        const { error: updatePostError } = await adminSupabase
            .from("posts")
            .update({ thumbnail_url: publicUrl })
            .eq("image_url", post.image_url)
            .eq("id", postId)
            .eq("user_id", user.id);

        if (updatePostError) {
            res.status(500).json({ message: "Failed to update post thumbnail" });
            return;
        }
    } else {
        const { error: updateVersionError } = await adminSupabase
            .from("post_versions")
            .update({ thumbnail_url: publicUrl })
            .eq("post_id", postId)
            .eq("id", version!.id);

        if (updateVersionError) {
            const message = String(updateVersionError.message || "").toLowerCase();
            const isMissingColumn =
                message.includes("column") &&
                message.includes("thumbnail_url") &&
                message.includes("does not exist");
            const isMissingTable = message.includes("could not find the table 'public.post_versions'");

            if (!isMissingColumn && !isMissingTable) {
                res.status(500).json({ message: "Failed to update version thumbnail" });
                return;
            }
        }

    }

    res.json({ thumbnail_url: publicUrl });
});

/**
 * POST /api/posts/:id/remake-caption
 * Regenerates only the caption for an existing post.
 */
router.post("/api/posts/:id/remake-caption", async (req: Request, res: Response): Promise<void> => {
    const authResult = await authenticateUser(req as AuthenticatedRequest);

    if (!authResult.success) {
        res.status(authResult.statusCode).json({ message: authResult.message });
        return;
    }

    const { user, supabase } = authResult;
    const { id: postId } = req.params;
    const contentLanguage = normalizeContentLanguage(req.body?.content_language);
    const requestedVersion = Number(req.body?.version_number);
    const versionNumber = Number.isInteger(requestedVersion) && requestedVersion > 0 ? requestedVersion : null;

    const [{ data: post, error: postError }, { data: brand }, { data: profile }] = await Promise.all([
        supabase
            .from("posts")
            .select("id, user_id, caption, ai_prompt_used")
            .eq("id", postId)
            .single(),
        supabase
            .from("brands")
            .select("company_name, company_type")
            .eq("user_id", user.id)
            .single(),
        supabase
            .from("profiles")
            .select("is_admin, is_affiliate, api_key, openrouter_api_key")
            .eq("id", user.id)
            .single(),
    ]);

    if (postError || !post) {
        res.status(404).json({ message: "Post not found" });
        return;
    }
    if (post.user_id !== user.id) {
        res.status(403).json({ message: "Access denied" });
        return;
    }
    if (!brand) {
        res.status(400).json({ message: "Brand profile not found" });
        return;
    }

    let versionEditPrompt: string | null = null;
    if (versionNumber !== null) {
        const { data: version } = await supabase
            .from("post_versions")
            .select("id,edit_prompt")
            .eq("post_id", postId)
            .eq("version_number", versionNumber)
            .single();
        if (!version || (req.body.version_id && req.body.version_id !== version.id)) {
            res.status(409).json({ message: "This version is unavailable. Reopen the post." });
            return;
        }
        versionEditPrompt = version.edit_prompt || null;
    }

    return withGenerationProvider(user.id, async () => {
        // Phase 21.1 (GATE-06) affiliate-aware key gate. Affiliates resolve their own
        // OpenRouter key (profiles.openrouter_api_key); everyone else keeps the
        // platform_settings Gemini key for the GATE-07 "direct" rollback path.
        // Caption remake is 100% gateway work with no video or direct-Google leg, so
        // a Gemini-only gate here would block every affiliate who left the
        // (now optional, video-scoped) Settings Gemini field empty.
        const isAffiliate = profile?.is_affiliate === true;
        let apiKey = "";
        let openRouterApiKey = "";
        const usesOpenAI = Boolean(getSelectedOpenAIKey());
        if (isAffiliate && !usesOpenAI) {
            const { key, error } = await getOpenRouterApiKey(profile);
            if (error) {
                res.status(400).json({ message: error });
                return;
            }
            openRouterApiKey = key;
        } else if (!usesOpenAI) {
            const { getPlatformSetting } = await import("../services/app-settings.service.js");
            const platformKey = await getPlatformSetting("gemini_api_key");
            apiKey = platformKey && platformKey.trim().length > 0 ? platformKey.trim() : "";
            if (!apiKey) {
                res.status(400).json({
                    message: "Gemini API key not configured. Ask the platform admin to set it in /admin → API Keys.",
                });
                return;
            }
        }

        const subjectDefinition = extractPromptField(post.ai_prompt_used, "Subject") || versionEditPrompt || undefined;
        const offerText = extractPromptField(post.ai_prompt_used, "Exact text") || undefined;
        const scenarioType = extractPromptField(post.ai_prompt_used, "Scenario") || "caption-remake";

        const remadeCaption = await ensureCaptionQuality({
            apiKey,
            openRouterApiKey,
            brandName: brand.company_name,
            companyType: brand.company_type,
            contentLanguage,
            scenarioType,
            subjectDefinition,
            offerText,
            promptContext: [
                "Goal: Refresh the caption while preserving the visible subject, offer, and brand tone.",
                `Generation intent: ${post.ai_prompt_used || "none"}`,
                `Current version edit context: ${versionEditPrompt || "none"}`,
                versionNumber !== null ? `Visible version: v${versionNumber}` : "Visible version: original",
            ].join("\n"),
            candidateCaption: post.caption,
            mode: "remake",
            forceRewrite: true,
        });

        if (!remadeCaption) {
            res.status(500).json({ message: "Could not remake caption right now" });
            return;
        }

        const adminSupabase = createAdminSupabase();
        const { data: updatedPost, error: updateError } = await adminSupabase
            .from("posts")
            .update({ caption: remadeCaption })
            .eq("id", postId)
            .eq("user_id", user.id)
            .select("id")
            .single();

        if (updateError || !updatedPost?.id) {
            console.error("Failed to persist remade caption:", updateError);
            res.status(500).json({ message: "Failed to save remade caption" });
            return;
        }

        res.json({ caption: remadeCaption });
    });
});

/**
 * Phase 26 (POL-09): sets/clears the single overwritable thumbs-up/down vote
 * on a post. Not an event log — one row, one value, always overwritten.
 * Ownership is checked explicitly below (post.user_id !== user.id, 403) AND
 * the update itself is re-scoped by user_id — belt-and-braces, RLS aside.
 */
router.patch("/api/posts/:id/feedback", async (req: Request, res: Response): Promise<void> => {
    const authResult = await authenticateUser(req as AuthenticatedRequest);
    if (!authResult.success) { res.status(authResult.statusCode).json({ message: authResult.message }); return; } const { user, supabase } = authResult;
    const parsed = postFeedbackRequestSchema.safeParse(req.body); if (!parsed.success) { res.status(400).json({ message: "Invalid feedback value" }); return; }
    const { data: post } = await supabase.from("posts").select("*").eq("id", req.params.id).single();
    if (!post || post.user_id !== user.id) { res.status(post ? 403 : 404).json({ message: post ? "Access denied" : "Post not found" }); return; }
    const { data: updatedPost } = await supabase.from("posts").update({ feedback: parsed.data.feedback }).eq("id", req.params.id).eq("user_id", user.id).select("id, feedback").single();
    if (!updatedPost) { res.status(500).json({ message: "Failed to save feedback" }); return; }
    res.json({ id: updatedPost.id, feedback: updatedPost.feedback });
});

/**
 * DELETE /api/posts/:id/versions/:versionNumber
 * Deletes a single version from a post (must belong to authenticated user).
 * - versionNumber=0 promotes the oldest retained version.
 *   Remaining versions keep their numbers.
 * - versionNumber>=1 means a specific version from post_versions.
 * Storage files (image + thumbnail) are cleaned up.
 */
router.delete("/api/posts/:id/versions/:versionNumber", async (req: Request, res: Response): Promise<void> => {
    const authResult = await authenticateUser(req as AuthenticatedRequest);

    if (!authResult.success) {
        res.status(authResult.statusCode).json({ message: authResult.message });
        return;
    }

    const { user, supabase } = authResult;
    const postId = req.params.id as string;
    const versionNumber = /^\d+$/.test(String(req.params.versionNumber)) ? Number(req.params.versionNumber) : NaN;

    if (!Number.isSafeInteger(versionNumber) || versionNumber < 0) {
        res.status(400).json({ message: "Invalid version number" });
        return;
    }

    // Verify post ownership
    const { data: post, error: postError } = await supabase
        .from("posts")
        .select("id, user_id, image_url, thumbnail_url")
        .eq("id", postId)
        .single();

    if (postError || !post) {
        res.status(404).json({ message: "Post not found" });
        return;
    }

    if (post.user_id !== user.id) {
        res.status(403).json({ message: "Access denied" });
        return;
    }

    if (versionNumber === 0 && req.body?.source_url && req.body.source_url !== post.image_url) {
        res.status(409).json({ message: "The original has changed. Reopen the post." });
        return;
    }

    // Asset URLs, not storage paths — deleteAssetsByUrl routes each to R2 or
    // the legacy Supabase bucket depending on which one actually holds it.
    const filesToDelete: (string | null | undefined)[] = [];

    // Use admin client for mutations — no UPDATE RLS policy on posts or post_versions
    const adminSb = createAdminSupabase();

    if (versionNumber === 0) {
        // The oldest retained version may be newer than V1.
        const { data: v1, error: v1Error } = await supabase
            .from("post_versions")
            .select("id, image_url, thumbnail_url")
            .eq("post_id", postId)
            .order("version_number", { ascending: true })
            .limit(1)
            .single();

        if (v1Error || !v1) {
            res.status(400).json({ message: "Cannot delete the original when there are no other versions" });
            return;
        }

        let { data: promoted, error: updateError } = await adminSb.rpc("promote_post_version", {
            p_post_id: postId, p_user_id: user.id, p_original_url: post.image_url, p_version_id: v1.id,
        });
        // Until 20261228042000 is applied, promote in two guarded steps as before.
        if (updateError?.code === "PGRST202") {
            const { data: full } = await adminSb.from("post_versions")
                .select("image_url, thumbnail_url, base_image_url, typography_meta").eq("id", v1.id).single();
            const moved = full && await adminSb.from("posts").update({
                image_url: full.image_url, thumbnail_url: full.thumbnail_url || null,
                base_image_url: full.base_image_url, typography_meta: full.typography_meta,
            }).eq("id", postId).eq("user_id", user.id).eq("image_url", post.image_url).select("id").maybeSingle();
            updateError = moved?.error ?? null;
            promoted = Boolean(moved?.data);
            if (promoted) await adminSb.from("post_versions").delete().eq("id", v1.id);
        }

        if (updateError) {
            console.error(`[Delete Original] Failed to promote:`, updateError);
            res.status(500).json({ message: "Failed to promote version" });
            return;
        }

        if (!promoted) {
            res.status(409).json({ message: "The original has changed. Reopen the post." });
            return;
        }
        filesToDelete.push(...[post.image_url, post.thumbnail_url].filter(url => url !== v1.image_url && url !== v1.thumbnail_url));
    } else {
        // Deleting a specific version from post_versions
        const { data: targetVersion, error: versionError } = await supabase
            .from("post_versions")
            .select("id, image_url, thumbnail_url")
            .eq("post_id", postId)
            .eq("version_number", versionNumber)
            .single();

        if (versionError || !targetVersion || (req.body?.version_id && req.body.version_id !== targetVersion.id)) {
            res.status(404).json({ message: "Version not found" });
            return;
        }

        const { data: removed, error: deleteError } = await adminSb
            .from("post_versions")
            .delete()
            .eq("post_id", postId)
            .eq("id", targetVersion.id)
            .select("id").maybeSingle();

        if (deleteError) {
            res.status(500).json({ message: "Failed to delete version" });
            return;
        }

        if (!removed) {
            res.status(409).json({ message: "This version is unavailable. Reopen the post." });
            return;
        }
        filesToDelete.push(...[targetVersion.image_url, targetVersion.thumbnail_url].filter(url => url !== post.image_url && url !== post.thumbnail_url));
    }

    // Avoid renumbering versions referenced by other open viewers.
    const { data: remainingVersions } = await adminSb
        .from("post_versions")
        .select("image_url, thumbnail_url")
        .eq("post_id", postId)
        .order("version_number", { ascending: true });

    // Older posts sometimes share a thumbnail with one of their versions.
    if (remainingVersions) {
        const retained = new Set(remainingVersions.flatMap(v => [v.image_url, v.thumbnail_url]));
        await deleteAssetsByUrl(filesToDelete.filter(url => !retained.has(url)));
    }

    res.json({ success: true, message: "Version deleted", remaining_count: remainingVersions?.length || 0 });
});

/**
 * DELETE /api/posts/:id
 * Deletes a post by ID (must belong to authenticated user)
 * Also deletes associated images from storage
 */
router.delete("/api/posts/:id", async (req: Request, res: Response): Promise<void> => {
    const authResult = await authenticateUser(req as AuthenticatedRequest);

    if (!authResult.success) {
        res.status(authResult.statusCode).json({ message: authResult.message });
        return;
    }

    const { user, supabase } = authResult;
    const { id } = req.params;

    // Verify ownership before deletion and get image URLs
    const { data: post, error: fetchError } = await supabase
        .from("posts")
        .select("id, user_id, image_url, thumbnail_url")
        .eq("id", id)
        .single();

    if (fetchError || !post) {
        res.status(404).json({ message: "Post not found" });
        return;
    }

    if (post.user_id !== user.id) {
        res.status(403).json({ message: "Access denied" });
        return;
    }

    // Get all version image URLs before deletion
    const { data: versions } = await supabase
        .from("post_versions")
        .select("image_url, thumbnail_url")
        .eq("post_id", id);

    // Collect all asset URLs to delete from storage
    const filesToDelete: (string | null | undefined)[] = [
        post.image_url,
        post.thumbnail_url,
        ...(versions || []).flatMap((version) => [version.image_url, version.thumbnail_url]),
    ];

    // Delete the post (cascade will delete versions)
    const { error: deleteError } = await supabase
        .from("posts")
        .delete()
        .eq("id", id);

    if (deleteError) {
        res.status(500).json({ message: "Failed to delete post" });
        return;
    }

    // Delete files from storage (non-blocking, don't fail if this errors)
    const cleanup = await deleteAssetsByUrl(filesToDelete);
    const deletedCount = cleanup.r2 + cleanup.supabase;
    if (deletedCount > 0) {
        console.log(`[Storage Cleanup] Deleted ${deletedCount} files for post ${id}`);
    }

    res.json({ success: true, message: "Post deleted" });
});

/**
 * POST /api/posts/cleanup
 * Admin endpoint to trigger cleanup of expired posts
 * Requires admin privileges
 */
router.post("/api/posts/cleanup", async (req: Request, res: Response): Promise<void> => {
    const authResult = await authenticateUser(req as AuthenticatedRequest);

    if (!authResult.success) {
        res.status(authResult.statusCode).json({ message: authResult.message });
        return;
    }

    const adminSupabase = createAdminSupabase();

    // Check if user is admin
    const { data: profile, error: profileError } = await authResult.supabase
        .from("profiles")
        .select("is_admin")
        .eq("id", authResult.user.id)
        .single();

    if (profileError || !profile?.is_admin) {
        res.status(403).json({ message: "Admin access required" });
        return;
    }

    // Delete expired posts
    const now = new Date().toISOString();
    const { data: expiredPosts, error: fetchError } = await adminSupabase
        .from("posts")
        .select("id, image_url, thumbnail_url")
        .not("expires_at", "is", null)
        .lte("expires_at", now);

    if (fetchError) {
        res.status(500).json({ message: "Failed to fetch expired posts" });
        return;
    }

    if (!expiredPosts || expiredPosts.length === 0) {
        res.json(cleanupExpiredPostsResponseSchema.parse({
            success: true,
            deletedCount: 0,
            deletedStorageObjectCount: 0,
            message: "No expired posts to clean up",
        }));
        return;
    }

    const expiredPostIds = expiredPosts.map((post) => post.id);
    const { data: expiredVersions, error: versionsError } = await adminSupabase
        .from("post_versions")
        .select("image_url, thumbnail_url")
        .in("post_id", expiredPostIds);

    if (versionsError) {
        res.status(500).json({ message: "Failed to fetch expired post versions" });
        return;
    }

    const expiredCleanup = await deleteAssetsByUrl([
        ...expiredPosts.flatMap((post) => [post.image_url, post.thumbnail_url]),
        ...(expiredVersions || []).flatMap((version) => [version.image_url, version.thumbnail_url]),
    ]);

    // Delete expired posts
    const { error: deleteError } = await adminSupabase
        .from("posts")
        .delete()
        .in("id", expiredPostIds);

    if (deleteError) {
        res.status(500).json({ message: "Failed to delete expired posts" });
        return;
    }

    res.json(cleanupExpiredPostsResponseSchema.parse({
        success: true,
        deletedCount: expiredPosts.length,
        deletedStorageObjectCount: expiredCleanup.r2 + expiredCleanup.supabase,
        message: `Cleaned up ${expiredPosts.length} expired post(s)`,
    }));
});

export default router;
