import { workspaceAutopilotTrackSchema, type WorkspaceAutopilotItemStatus } from "../../shared/workspace-autopilot.js";
import { createAdminSupabase } from "../supabase.js";
import { captureException } from "../lib/observability.js";
import { computeNextSlotAt, GENERATION_LEAD_MS, MATERIALIZE_GRACE_MS, runAutoPostSweep } from "./autopost.service.js";
import { generateWorkspacePost, WorkspaceGenerationError } from "./workspace-generation.service.js";
import {
  refreshWorkspacePublication, submitWorkspacePublication, WorkspacePublicationError,
} from "./workspace-publication.service.js";

export const workspaceAutopilotTables = {
  tracks: "workspace_autopilot_tracks",
  items: "workspace_autopilot_items",
};
export const workspaceAutopilotTrackColumns = "id,name,cadence,timezone,posting_times,weekly_day,approval_mode,account_ids,generation,is_active,next_slot_at,consecutive_failures,paused_reason";
type Db = ReturnType<typeof createAdminSupabase>;

function safeError(error: unknown, message: string) {
  return error instanceof WorkspaceGenerationError || error instanceof WorkspacePublicationError ? error.message : message;
}

async function materialize(db: Db, now: Date) {
  const horizon = new Date(now.getTime() + GENERATION_LEAD_MS.manual);
  const { data, error } = await db.from(workspaceAutopilotTables.tracks)
    .select(`${workspaceAutopilotTrackColumns},workspace_id,revision` as const)
    .eq("is_active", true)
    .or(`and(approval_mode.eq.manual,next_slot_at.lte.${horizon.toISOString()}),and(approval_mode.eq.auto,next_slot_at.lte.${now.toISOString()})`)
    .order("next_slot_at").limit(20);
  if (error) throw error;
  let created = 0;
  for (const row of data ?? []) {
    const parsed = workspaceAutopilotTrackSchema.safeParse(row);
    if (!parsed.success || !parsed.data.next_slot_at) continue;
    const track = parsed.data;
    const slot = new Date(parsed.data.next_slot_at);
    if (slot.getTime() > now.getTime() + GENERATION_LEAD_MS[track.approval_mode]) continue;
    const expired = slot.getTime() < now.getTime() - MATERIALIZE_GRACE_MS;
    const next = computeNextSlotAt(track, expired ? now : slot);
    const result = await db.rpc("materialize_workspace_autopilot", {
      p_workspace_id: row.workspace_id, p_track_id: track.id, p_revision: row.revision,
      p_slot: slot.toISOString(), p_next_slot: next?.toISOString() ?? null, p_skip: expired,
    });
    if (result.error) throw result.error;
    if (result.data) created++;
  }
  return created;
}

async function generateQueued(db: Db) {
  const { data, error } = await db.from(workspaceAutopilotTables.items).select("id").eq("status", "queued")
    .order("scheduled_for").limit(2);
  if (error) throw error;
  let generated = 0;
  let failed = 0;
  for (const row of data ?? []) {
    const claim = await db.rpc("claim_workspace_autopilot_item", { p_item_id: row.id, p_phase: "generation" });
    if (claim.error) throw claim.error;
    if (!claim.data) continue;
    const track = workspaceAutopilotTrackSchema.parse(claim.data.track);
    let postId: string | null = null;
    let failure: string | null = null;
    try {
      const post = await generateWorkspacePost(claim.data.track.workspace_id, claim.data.track.actor_id, {
        ...track.generation, request_id: row.id,
      });
      postId = post.id;
    } catch (cause) {
      failure = safeError(cause, "Could not generate the scheduled post.");
    }
    const finish = await db.rpc("finish_workspace_autopilot_generation", {
      p_item_id: row.id, p_post_id: postId, p_error: failure,
    });
    if (finish.error) throw finish.error;
    if (finish.data) generated++;
    if (failure) failed++;
  }
  return { generated, failed };
}

async function updatePublicationItem(db: Db, id: string, expected: string, status: WorkspaceAutopilotItemStatus, message: string | null) {
  const { error } = await db.from(workspaceAutopilotTables.items)
    .update({ status, error_message: message, updated_at: new Date().toISOString() }).eq("id", id).eq("status", expected);
  if (error) throw error;
}

async function publishDue(db: Db, now: Date) {
  const { data, error } = await db.from(workspaceAutopilotTables.items)
    .select("id").eq("status", "approved").lte("scheduled_for", now.toISOString()).order("scheduled_for").limit(10);
  if (error) throw error;
  let published = 0;
  let failed = 0;
  for (const row of data ?? []) {
    const claim = await db.rpc("claim_workspace_autopilot_item", { p_item_id: row.id, p_phase: "publication" });
    if (claim.error) throw claim.error;
    if (!claim.data) continue;
    const { track, item } = claim.data;
    let status: WorkspaceAutopilotItemStatus = "failed";
    let message: string | null = null;
    try {
      if (!item.post_id) throw new WorkspacePublicationError(409, "The scheduled post is unavailable.");
      const outcome = await submitWorkspacePublication({
        workspaceId: item.workspace_id, actorId: track.actor_id, postId: item.post_id,
        accountIds: track.account_ids, schedule: { itemId: item.id, profileId: track.profile_id },
      });
      status = outcome === "sending" ? "submitted" : outcome;
    } catch (cause) {
      message = safeError(cause, "Could not submit the scheduled post.");
      // Once a reservation exists the provider may have received the post.
      if (item.post_id) {
        const receipt = await db.from("workspace_post_publications").select("status")
          .eq("workspace_id", item.workspace_id).eq("post_id", item.post_id).maybeSingle();
        if (receipt.error || receipt.data) status = "submitted";
      }
    }
    await updatePublicationItem(db, item.id, "publishing", status, message);
    if (status === "published") published++;
    if (status === "failed") failed++;
  }
  return { published, failed };
}

async function reconcileItems(db: Db, now: Date) {
  const expiry = new Date(now.getTime() - 5 * 60_000).toISOString();
  const approvalExpiry = new Date(now.getTime() - MATERIALIZE_GRACE_MS).toISOString();
  const [unconfirmed, stalled, expired] = await Promise.all([
    db.from(workspaceAutopilotTables.items).select("id,workspace_id,post_id,status")
      .lt("updated_at", expiry).in("status", ["submitted", "publishing"]).order("updated_at").limit(10),
    db.from(workspaceAutopilotTables.items).select("id").eq("status", "generating").lt("updated_at", expiry).limit(10),
    db.from(workspaceAutopilotTables.items).select("id").eq("status", "awaiting_approval").lt("scheduled_for", approvalExpiry).limit(10),
  ]);
  if (unconfirmed.error || stalled.error || expired.error) throw unconfirmed.error ?? stalled.error ?? expired.error;
  for (const row of stalled.data ?? []) {
    await db.rpc("finish_workspace_autopilot_generation", {
      p_item_id: row.id, p_post_id: null, p_error: "Generation stopped before the draft was ready.",
    });
  }
  for (const row of expired.data ?? []) {
    await updatePublicationItem(db, row.id, "awaiting_approval", "failed", "The scheduled publication window has passed.");
  }
  for (const row of unconfirmed.data ?? []) {
    let outcome: WorkspaceAutopilotItemStatus = "unknown";
    try {
      if (row.post_id) {
        const status = await refreshWorkspacePublication(row.workspace_id, row.post_id);
        outcome = status === "sending" ? "submitted" : status;
      }
    } catch (error) {
      if (!(error instanceof WorkspacePublicationError) || error.status !== 404) outcome = "submitted";
    }
    await updatePublicationItem(db, row.id, row.status, outcome, null);
  }
}

let generationRunning = false;

export async function runWorkspaceAutopilotSweep() {
  const now = new Date();
  const db = createAdminSupabase();
  let materialized = 0;
  let generated = 0;
  let published = 0;
  let failed = 0;
  try {
    const result = await publishDue(db, now);
    published += result.published;
    failed += result.failed;
  } catch (error) {
    failed++;
    captureException(error, { job: "autopost_sweep", phase: "workspace_publication" });
  }
  try {
    await reconcileItems(db, now);
    materialized = await materialize(db, now);
  } catch (error) {
    failed++;
    captureException(error, { job: "autopost_sweep", phase: "workspace_materialize" });
  }
  if (!generationRunning) {
    generationRunning = true;
    try {
      const result = await generateQueued(db);
      generated += result.generated;
      failed += result.failed;
    } catch (error) {
      failed++;
      captureException(error, { job: "autopost_sweep", phase: "workspace_generation" });
    } finally {
      generationRunning = false;
    }
  }
  return { materialized, generated, published, failed };
}

export async function runAutopilotSweep() {
  const [personal, company] = await Promise.all([runAutoPostSweep(), runWorkspaceAutopilotSweep()]);
  return {
    ...personal,
    materialized: personal.materialized + company.materialized,
    generated: personal.generated + company.generated,
    published: personal.published + company.published,
    failed: personal.failed + company.failed,
    company,
  };
}
