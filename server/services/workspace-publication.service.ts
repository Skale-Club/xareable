import { z } from "zod";
import {
  workspaceCarouselUrlsSchema, workspacePostHasMatchingCover, workspacePublicationStatusSchema,
  type WorkspacePublicationStatus,
} from "../../shared/workspace-posts.js";
import { createZernioPost, findZernioPostByExternalId, getZernioPost, ZernioApiError, type ZernioPost } from "../lib/zernio.js";
import { createAdminSupabase } from "../supabase.js";
import { getWorkspaceZernioConnection, listWorkspacePublishingAccounts } from "./workspace-zernio.service.js";

const reservationSchema = z.discriminatedUnion("reserved", [
  z.object({
    reserved: z.literal(true), id: z.string().uuid(), caption: z.string(),
    image_url: z.string(), image_urls: workspaceCarouselUrlsSchema.nullable().optional(),
  }),
  z.object({ reserved: z.literal(false), status: workspacePublicationStatusSchema }),
]);
const providerIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
/** Zernio answered and refused the post: it was not accepted, so the attempt is a confirmed failure. */
const refusedStatuses = new Set([400, 401, 403, 404, 405, 413, 415, 422, 429]);

function publicationStatus(post: ZernioPost): WorkspacePublicationStatus {
  switch (post.status) {
    case "published": return "published";
    case "partial":
    case "partially_published": return "partial";
    case "failed":
    case "cancelled":
    case "canceled": return "failed";
    default: return "submitted";
  }
}

export class WorkspacePublicationError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function submitWorkspacePublication(input: {
  workspaceId: string; actorId: string; postId: string; accountIds: string[];
  schedule?: { itemId: string; profileId: string };
}): Promise<WorkspacePublicationStatus> {
  const { workspaceId, actorId, postId, accountIds } = input;
  const db = createAdminSupabase();
  const existing = await db.from("workspace_post_publications").select("status")
    .eq("workspace_id", workspaceId).eq("post_id", postId).maybeSingle();
  if (existing.error) throw new WorkspacePublicationError(503, "Publication status is unavailable.");
  if (existing.data) return workspacePublicationStatusSchema.parse(existing.data.status);

  const connection = await getWorkspaceZernioConnection(workspaceId);
  if (!connection) throw new WorkspacePublicationError(409, "Configure Zernio for this workspace first.");
  if (input.schedule && connection.profileId !== input.schedule.profileId) {
    throw new WorkspacePublicationError(409, "The Zernio profile changed. Reconfigure this track.");
  }
  const accounts = await listWorkspacePublishingAccounts(connection);
  const platforms = accounts.filter(account => accountIds.includes(account.id))
    .map(({ platform, id }) => ({ platform, accountId: id }));
  if (platforms.length !== accountIds.length || new Set(platforms.map(account => account.accountId)).size !== accountIds.length) {
    throw new WorkspacePublicationError(400, "Select active accounts from this workspace.");
  }

  const parameters = {
    p_workspace_id: workspaceId, p_actor_id: actorId, p_post_id: postId, p_profile_id: connection.profileId,
  };
  const { data, error } = input.schedule
    ? await db.rpc("reserve_workspace_autopilot_publication", { ...parameters, p_item_id: input.schedule.itemId })
    : await db.rpc("reserve_workspace_publication", parameters);
  if (error) throw new WorkspacePublicationError(503, "Could not reserve this publication.");
  if (!data) throw new WorkspacePublicationError(409, "This draft or Zernio connection is no longer available.");
  const reservation = reservationSchema.parse(data);
  if (!reservation.reserved) return reservation.status;
  if (!workspacePostHasMatchingCover(reservation)) {
    throw new WorkspacePublicationError(503, "The reserved carousel cover does not match its first slide.");
  }

  let status: WorkspacePublicationStatus = "unknown";
  let providerPostId: string | null = null;
  try {
    const reply = await createZernioPost(connection.key, {
      content: reservation.caption,
      mediaItems: (reservation.image_urls ?? [reservation.image_url]).map(url => ({ type: "image", url })),
      ...(reservation.image_urls ? { externalId: reservation.id } : {}),
      platforms,
      publishNow: true,
    }, reservation.id);
    const id = providerIdSchema.safeParse(reply.post?._id);
    if (reply.post && id.success) {
      providerPostId = id.data;
      status = publicationStatus(reply.post);
    }
  } catch (error) {
    // A refusal is final. Any other failure can occur after Zernio has accepted
    // the post: leave the reservation in place and surface the uncertainty.
    if (error instanceof ZernioApiError && refusedStatuses.has(error.status)) status = "failed";
  }
  const saved = await db.from("workspace_post_publications").update({ status, provider_post_id: providerPostId })
    .eq("workspace_id", workspaceId).eq("id", reservation.id).eq("status", "sending");
  if (saved.error) throw new WorkspacePublicationError(503, "Submission was attempted. Check its status before taking further action.");
  if (status === "unknown" && reservation.image_urls) {
    return refreshWorkspacePublication(workspaceId, postId).catch(() => status);
  }
  return status;
}

export async function refreshWorkspacePublication(workspaceId: string, postId: string): Promise<WorkspacePublicationStatus> {
  const db = createAdminSupabase();
  const { data, error } = await db.from("workspace_post_publications")
    .select("id, status, profile_id, provider_post_id, created_at")
    .eq("workspace_id", workspaceId).eq("post_id", postId).maybeSingle();
  if (error) throw new WorkspacePublicationError(503, "Publication status is unavailable.");
  if (!data) throw new WorkspacePublicationError(404, "Publication not found.");
  const status = workspacePublicationStatusSchema.parse(data.status);
  if (status === "sending" && Date.now() - Date.parse(data.created_at) > 120_000) {
    const result = await db.from("workspace_post_publications").update({ status: "unknown" })
      .eq("id", data.id).eq("workspace_id", workspaceId).eq("status", "sending").select("id").maybeSingle();
    if (result.error) throw new WorkspacePublicationError(503, "Publication status is unavailable.");
    if (result.data) return "unknown";
    return refreshWorkspacePublication(workspaceId, postId);
  }
  if (status === "unknown" && !data.provider_post_id) {
    const connection = await getWorkspaceZernioConnection(workspaceId);
    if (connection?.profileId !== data.profile_id || !connection) {
      throw new WorkspacePublicationError(409, "Restore the original Zernio profile to check this publication.");
    }
    const post = await findZernioPostByExternalId(connection.key, connection.profileId, data.id);
    if (!post || !providerIdSchema.safeParse(post._id).success) return status;
    const next = publicationStatus(post);
    const result = await db.from("workspace_post_publications")
      .update({ status: next, provider_post_id: post._id })
      .eq("workspace_id", workspaceId).eq("id", data.id).eq("status", status).is("provider_post_id", null)
      .select("id").maybeSingle();
    if (result.error) throw new WorkspacePublicationError(503, "Publication status is unavailable.");
    return result.data ? next : refreshWorkspacePublication(workspaceId, postId);
  }
  if (status !== "submitted") return status;
  const connection = await getWorkspaceZernioConnection(workspaceId);
  const providerId = providerIdSchema.safeParse(data.provider_post_id);
  if (connection?.profileId !== data.profile_id || !connection || !providerId.success) {
    throw new WorkspacePublicationError(409, "Restore the original Zernio profile to check this publication.");
  }
  const reply = await getZernioPost(connection.key, providerId.data);
  if (!reply.post || reply.post._id !== providerId.data) return status;
  const next = publicationStatus(reply.post);
  if (status === next) return status;
  const result = await db.from("workspace_post_publications").update({ status: next })
    .eq("id", data.id).eq("workspace_id", workspaceId).eq("status", status);
  if (result.error) throw new WorkspacePublicationError(503, "Publication status is unavailable.");
  return next;
}
