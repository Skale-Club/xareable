import { z } from "zod";

export const WORKSPACE_POST_PAGE_SIZE = 12;

export const workspacePostDraftSchema = z.object({
  caption: z.string().trim().min(1).max(2200),
  image_url: z.string().max(2048).url().startsWith("https://").nullable(),
}).strict();
export type WorkspacePostDraft = z.infer<typeof workspacePostDraftSchema>;

export const createWorkspacePostSchema = workspacePostDraftSchema.extend({ id: z.string().uuid() });
export const workspacePostSchema = workspacePostDraftSchema.extend({
  id: z.string().uuid(),
  created_at: z.string(),
  image_url: workspacePostDraftSchema.shape.image_url.catch(null),
});
export type WorkspacePost = z.infer<typeof workspacePostSchema>;

export const workspacePostsPageSchema = z.object({
  posts: z.array(workspacePostSchema),
  totalCount: z.number().int().nonnegative(),
});
