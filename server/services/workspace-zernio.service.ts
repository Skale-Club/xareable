import { isSocialPlatform } from "../../shared/social-platforms.js";
import { decryptSecret } from "../lib/secret-crypto.js";
import { listZernioAccounts } from "../lib/zernio.js";
import { createAdminSupabase } from "../supabase.js";

export async function getWorkspaceZernioConnection(workspaceId: string) {
  const { data, error } = await createAdminSupabase().from("workspace_zernio_settings")
    .select("api_key_ciphertext, profile_id").eq("workspace_id", workspaceId).maybeSingle();
  if (error) throw new Error("Company Zernio settings are unavailable.");
  if (!data) return null;
  const key = decryptSecret(data.api_key_ciphertext);
  if (!key) throw new Error("Company Zernio key is unavailable.");
  return { key, profileId: data.profile_id as string };
}

export async function listWorkspacePublishingAccounts(connection: { key: string; profileId: string }) {
  const { accounts } = await listZernioAccounts(connection.key, connection.profileId);
  return accounts.flatMap(account => {
    const id = account._id ?? (account as { id?: string }).id;
    const { platform } = account;
    if (!id || account.isActive === false || !isSocialPlatform(platform)) return [];
    return [{ id, platform, name: account.displayName || account.username || platform }];
  });
}
