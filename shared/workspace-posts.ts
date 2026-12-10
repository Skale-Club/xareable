import { z } from "zod";

export const WORKSPACE_POST_PAGE_SIZE = 12;
export const WORKSPACE_CAROUSEL_MAX_SLIDES = 10;
export const workspacePostImageUrlSchema = z.string().max(2048).url().startsWith("https://");
export const workspaceCarouselUrlsSchema = z.array(workspacePostImageUrlSchema).min(2).max(WORKSPACE_CAROUSEL_MAX_SLIDES)
  .refine(urls => new Set(urls).size === urls.length, "Carousel slides must be distinct.");

export const workspacePostDraftSchema = z.object({
  caption: z.string().trim().min(1).max(2200),
  image_url: workspacePostImageUrlSchema.nullable(),
  image_urls: workspaceCarouselUrlsSchema.nullable().optional(),
}).strict();
export type WorkspacePostDraft = z.infer<typeof workspacePostDraftSchema>;

export function workspacePostHasMatchingCover({ image_url, image_urls }: Pick<WorkspacePostDraft, "image_url" | "image_urls">) {
  return image_urls == null || image_url === image_urls[0];
}

export const workspacePublicationStatusSchema = z.enum(["sending", "submitted", "published", "partial", "failed", "unknown"]);
export type WorkspacePublicationStatus = z.infer<typeof workspacePublicationStatusSchema>;

export const createWorkspacePostSchema = workspacePostDraftSchema.extend({ id: z.string().uuid() });
export const workspacePostSchema = workspacePostDraftSchema.extend({
  id: z.string().uuid(),
  created_at: z.string(),
  image_url: workspacePostDraftSchema.shape.image_url.catch(null),
  publication_status: workspacePublicationStatusSchema.nullable().optional(),
});
export type WorkspacePost = z.infer<typeof workspacePostSchema>;

export const workspacePostsPageSchema = z.object({
  posts: z.array(workspacePostSchema),
  totalCount: z.number().int().nonnegative(),
});

export const workspacePublishInputSchema = z.object({
  account_ids: z.array(z.string().min(1).max(128)).min(1).max(10).refine(ids => new Set(ids).size === ids.length),
}).strict();

export const workspacePublishTargetsSchema = z.array(z.object({
  id: z.string(),
  platform: z.enum(["instagram", "facebook"]),
  name: z.string(),
}));
