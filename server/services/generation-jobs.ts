import { createAdminSupabase } from "../supabase.js";
import { getBillingModel } from "../stripe.js";
import type { prepareUsageEvent } from "../quota.js";
import { captureException } from "../lib/observability.js";

type Kind = "generate" | "carousel" | "enhance";
type Usage = Awaited<ReturnType<typeof prepareUsageEvent>>;
type Db = ReturnType<typeof createAdminSupabase>;

// The unique claim precedes every provider call. A timeout cannot be interpreted as proof
// that a paid request failed. Keep uncertain jobs for reconciliation instead of replaying them.
export async function claimGeneration(userId: string, key: string, kind: Kind, db: Db = createAdminSupabase()) {
  const { data, error } = await db.from("generation_jobs")
    .insert({ user_id: userId, idem: key, kind }).select("post_id").single();
  if (error?.code === "23505") return null;
  if (error || !data) throw new Error("Generation queue unavailable");
  return String(data.post_id);
}

async function finish(db: Db, userId: string, key: string) {
  const { data, error } = await db.rpc("finish_generation", { p_user: userId, p_key: key });
  if (error || !data) throw new Error("Generation saved for reconciliation");
  return data;
}

export async function settleGeneration(key: string, usage: Usage, debit: boolean, post?: Record<string, unknown>) {
  const db = createAdminSupabase();
  const { error, data } = await db.from("generation_jobs")
    .update({ state: "ready", post_id: usage.post_id, result: { usage, post, debit, model: await getBillingModel() } })
    .eq("user_id", usage.user_id).eq("idem", key).eq("state", "running").select("idem").single();
  if (error || !data) throw new Error("Could not checkpoint the generation result");
  return finish(db, usage.user_id, key);
}

export async function recoverGenerations(db: Db = createAdminSupabase()) {
  const { data, error } = await db.from("generation_jobs").select("user_id,idem")
    .eq("state", "ready").order("created_at").limit(25);
  if (error) throw error;
  let failed = 0;
  for (const job of data ?? []) {
    try { await finish(db, job.user_id, job.idem); } catch { failed++; }
  }
  const stale = await db.from("generation_jobs").update({ state: "review" })
    .eq("state", "running").lt("created_at", new Date(Date.now() - 3600_000).toISOString()).select("idem");
  if (stale.error) throw stale.error;
  failed += stale.data.length;
  if (failed) captureException(new Error("Generation reconciliation required"), { failed });
  return { failed, checked: data?.length ?? 0 };
}
