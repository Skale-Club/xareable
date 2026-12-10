import { z } from "zod";

export const workspaceGenerationSourceSchema = z.enum(["platform", "own_key"]);
export const workspaceGenerationPolicySchema = z.object({
  platform_monthly_limit: z.number().int().min(0).max(10000),
  own_key_enabled: z.boolean(),
}).strict();
export const workspaceGenerationSettingsSchema = z.object({
  sources: z.array(workspaceGenerationSourceSchema),
  own_key_enabled: z.boolean(),
  has_own_key: z.boolean(),
});
export const workspaceGenerationOptionsSchema = z.object({
  prompt: z.string().trim().min(2).max(6000),
  source: workspaceGenerationSourceSchema,
  aspect_ratio: z.enum(["1:1", "4:5", "9:16", "16:9"]),
  use_logo: z.boolean(),
}).strict();
export const workspaceGenerationRequestSchema = workspaceGenerationOptionsSchema.extend({
  request_id: z.string().uuid(),
});
export type WorkspaceGenerationRequest = z.infer<typeof workspaceGenerationRequestSchema>;
export type WorkspaceGenerationPolicy = z.infer<typeof workspaceGenerationPolicySchema>;
export type WorkspaceGenerationSettings = z.infer<typeof workspaceGenerationSettingsSchema>;
