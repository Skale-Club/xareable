import { z } from "zod";
import { AUTO_POST_APPROVAL_MODES, AUTO_POST_TIME_REGEX, AUTO_POST_TRACK_CADENCES, isValidIanaTimeZone } from "./schema.js";
import { workspaceGenerationOptionsSchema } from "./workspace-generation.js";
import { workspacePostSchema, workspacePublishInputSchema } from "./workspace-posts.js";

const track = z.object({
  name: z.string().trim().min(1).max(100),
  cadence: z.enum(AUTO_POST_TRACK_CADENCES),
  timezone: z.string().trim().max(100).refine(isValidIanaTimeZone),
  posting_times: z.array(z.string().regex(AUTO_POST_TIME_REGEX)).min(1).max(4)
    .refine(times => new Set(times).size === times.length),
  weekly_day: z.number().int().min(0).max(6).nullable(),
  approval_mode: z.enum(AUTO_POST_APPROVAL_MODES),
  account_ids: workspacePublishInputSchema.shape.account_ids,
  generation: workspaceGenerationOptionsSchema,
  is_active: z.boolean(),
}).strict();
export const workspaceAutopilotTrackInput = track.refine(value => value.cadence === "weekly" ? value.weekly_day !== null : value.weekly_day === null);
export const workspaceAutopilotTrackSchema = track.extend({
  id: z.string().uuid(),
  next_slot_at: z.string().nullable(),
  consecutive_failures: z.number().int().min(0),
  paused_reason: z.string().nullable(),
}).strip();
export const workspaceAutopilotItemStatus = z.enum([
  "queued", "generating", "awaiting_approval", "approved", "publishing", "submitted",
  "published", "partial", "failed", "unknown", "rejected",
]);
export const workspaceAutopilotItemSchema = z.object({
  id: z.string().uuid(),
  track_id: z.string().uuid(),
  scheduled_for: z.string(),
  status: workspaceAutopilotItemStatus,
  error_message: z.string().nullable(),
  post: workspacePostSchema.nullable(),
});
export const workspaceAutopilotPageSchema = z.object({
  tracks: z.array(workspaceAutopilotTrackSchema),
  items: z.array(workspaceAutopilotItemSchema),
});
export type WorkspaceAutopilotTrackInput = z.infer<typeof workspaceAutopilotTrackInput>;
export type WorkspaceAutopilotTrack = z.infer<typeof workspaceAutopilotTrackSchema>;
export type WorkspaceAutopilotItemStatus = z.infer<typeof workspaceAutopilotItemStatus>;
