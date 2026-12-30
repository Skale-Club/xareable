import { z } from "zod";
import { socialPlatformSchema } from "./social-platforms.js";

export const WORKSPACE_POST_PAGE_SIZE = 12;
export const WORKSPACE_CAROUSEL_MAX_SLIDES = 10;
export const WORKSPACE_VIDEO_MAX_BYTES = 300 * 1024 * 1024;
export const workspacePostFormatSchema = z.enum(["feed", "story", "reel"]);
export type WorkspacePostFormat = z.infer<typeof workspacePostFormatSchema>;
export const workspacePostImageUrlSchema = z.string().max(2048).url().startsWith("https://");
export const workspaceCarouselUrlsSchema = z.array(workspacePostImageUrlSchema).min(2).max(WORKSPACE_CAROUSEL_MAX_SLIDES)
  .refine(urls => new Set(urls).size === urls.length, "Carousel slides must be distinct.");

export const workspacePostDraftSchema = z.object({
  caption: z.string().trim().min(1).max(2200),
  image_url: workspacePostImageUrlSchema.nullable(),
  image_urls: workspaceCarouselUrlsSchema.nullable().optional(),
  format: workspacePostFormatSchema.optional(),
  video_url: workspacePostImageUrlSchema.nullable().optional(),
}).strict();
export type WorkspacePostDraft = z.infer<typeof workspacePostDraftSchema>;
const workspacePostRevisionSchema = z.number().int().positive().max(2_147_483_647);

export const updateWorkspacePostSchema = workspacePostDraftSchema.extend({
  expected_revision: workspacePostRevisionSchema.optional(),
});

export function workspacePostHasMatchingCover({ image_url, image_urls }: Pick<WorkspacePostDraft, "image_url" | "image_urls">) {
  return image_urls == null || image_url === image_urls[0];
}

/** A feed post has no video, a story has one image or one video, and a reel has one video plus an optional cover image. */
export function workspacePostMediaFitsFormat({ format = "feed", image_url, image_urls, video_url }: Omit<WorkspacePostDraft, "caption">) {
  if (format === "feed") return video_url == null;
  return image_urls == null && (format === "reel" || image_url == null || video_url == null);
}

export function workspacePostHasMedia({ format = "feed", image_url, video_url }: Pick<WorkspacePostDraft, "format" | "image_url" | "video_url">) {
  return format === "feed" ? Boolean(image_url) : Boolean(video_url || (format === "story" && image_url));
}

export const workspacePublicationStatusSchema = z.enum(["sending", "submitted", "published", "partial", "failed", "unknown"]);
export type WorkspacePublicationStatus = z.infer<typeof workspacePublicationStatusSchema>;

export const createWorkspacePostSchema = workspacePostDraftSchema.extend({ id: z.string().uuid() });
export const workspacePostSchema = workspacePostDraftSchema.extend({
  id: z.string().uuid(),
  created_at: z.string(),
  revision: workspacePostRevisionSchema.optional(),
  image_url: workspacePostDraftSchema.shape.image_url.catch(null),
  format: workspacePostFormatSchema.default("feed"),
  publication_status: workspacePublicationStatusSchema.nullable().optional(),
});
export type WorkspacePost = z.infer<typeof workspacePostSchema>;
export const workspacePostConflictSchema = z.object({
  code: z.literal("draft_conflict"),
  current: workspacePostSchema,
});

export const workspacePostsPageSchema = z.object({
  posts: z.array(workspacePostSchema),
  totalCount: z.number().int().nonnegative(),
});

export const workspacePublishInputSchema = z.object({
  account_ids: z.array(z.string().min(1).max(128)).min(1).max(10).refine(ids => new Set(ids).size === ids.length),
}).strict();

export const workspacePublishTargetsSchema = z.array(z.object({
  id: z.string(),
  platform: socialPlatformSchema,
  name: z.string(),
}));
