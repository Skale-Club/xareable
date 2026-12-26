import { z } from "zod";
import { socialPlatformSchema } from "./social-platforms.js";

const apiKey = z.string().trim().min(10).max(512).regex(/^[!-~]+$/);
const profileId = z.string().trim().min(1).max(128);

export const workspaceZernioKeySchema = z.object({ api_key: apiKey }).strict();
export const workspaceZernioSaveSchema = workspaceZernioKeySchema.extend({ profile_id: profileId });
export const workspaceZernioProfileSchema = z.object({
  id: profileId,
  name: z.string().trim().min(1).max(200),
});
export const workspaceZernioProfilesSchema = z.object({ profiles: z.array(workspaceZernioProfileSchema) });
export const workspaceZernioSettingsSchema = z.object({
  profile: workspaceZernioProfileSchema.nullable(),
  can_save: z.boolean(),
});
export const workspaceZernioAccountsSchema = z.object({
  profile_id: profileId,
  accounts: z.array(z.object({
    id: z.string(),
    platform: z.string(),
    name: z.string(),
    username: z.string().optional(),
    active: z.boolean(),
  })),
});
export const workspaceZernioConnectSchema = z.object({ platform: socialPlatformSchema }).strict();
export type WorkspaceZernioProfile = z.infer<typeof workspaceZernioProfileSchema>;
