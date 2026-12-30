import { z } from "zod";
import {
  workspaceCarouselUrlsSchema, workspacePostFormatSchema, workspacePostHasMatchingCover, workspacePostHasMedia,
  workspacePostMediaFitsFormat, workspacePublicationStatusSchema,
  type WorkspacePublicationStatus,
} from "../../shared/workspace-posts.js";
import {
  createZernioPost, findZernioPostByExternalId, getZernioPost, tiktokPostSettings, ZernioApiError,
  type ZernioCreatePostPayload, type ZernioPlatformTarget, type ZernioPost,
} from "../lib/zernio.js";
import { captureException, logger } from "../lib/observability.js";
import { createAdminSupabase } from "../supabase.js";
import { getWorkspaceZernioConnection, listWorkspacePublishingAccounts } from "./workspace-zernio.service.js";

const reservedPostSchema = z.object({
  reserved: z.literal(true), id: z.string().uuid(), caption: z.string(),
  format: workspacePostFormatSchema.default("feed"), image_url: z.string().nullable(),
  image_urls: workspaceCarouselUrlsSchema.nullable().optional(), video_url: z.string().nullable().optional(),
});
type ReservedPost = z.infer<typeof reservedPostSchema>;
const reservationSchema = z.discriminatedUnion("reserved", [
  reservedPostSchema,
  z.object({ reserved: z.literal(false), status: workspacePublicationStatusSchema }),
]);
const providerIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
/** Zernio answered and refused the post: it was not accepted, so the attempt is a confirmed failure. */
const refusedStatuses = new Set([400, 401, 403, 404, 405, 413, 415, 422, 429]);
const publications = "workspace_post_publications";
const receiptColumns = "id,workspace_id,status,profile_id,provider_post_id,created_at,next_receipt_check_at,receipt_check_attempts,receipt_alerted_at";
const pendingStatuses: WorkspacePublicationStatus[] = ["sending", "submitted", "unknown"];
const minute = 60_000;
const receiptTimeoutMs = 5_000;
const receiptLeaseMs = 30_000;
const receiptBatchSize = 10;

type Db = ReturnType<typeof createAdminSupabase>;
type Receipt = {
  id: string;
  workspace_id: string;
  status: WorkspacePublicationStatus;
  profile_id: string;
  provider_post_id: string | null;
  created_at: string;
  next_receipt_check_at: string;
  receipt_check_attempts: number;
  receipt_alerted_at: string | null;
};
type ReceiptOutcome = {
  status: WorkspacePublicationStatus;
  providerPostId: string | null;
  issue?: "missing" | "unavailable" | "profile_changed";
};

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

/**
 * Instagram turns a single video into a reel and refuses "reel" as a content
 * type; Facebook needs it. Stories show no caption on either network. TikTok
 * has no stories here: a video is a video post and images are a photo post.
 */
function providerPost(post: ReservedPost, targets: ZernioPlatformTarget[]): ZernioCreatePostPayload {
  const { format, image_url, image_urls, video_url } = post;
  const platforms = targets.map(target => {
    if (target.platform === "tiktok") {
      return { ...target, platformSpecificData: {
        ...tiktokPostSettings(Boolean(video_url)),
        ...(video_url && image_url ? { videoCoverImageUrl: image_url } : {}),
      } };
    }
    if (format === "feed") return target;
    if (format === "story") return { ...target, platformSpecificData: { contentType: "story" } };
    if (target.platform === "facebook") return { ...target, platformSpecificData: { contentType: "reel" } };
    return image_url ? { ...target, platformSpecificData: { instagramThumbnail: image_url } } : target;
  });
  return {
    ...(format === "story" ? {} : { content: post.caption }),
    mediaItems: video_url
      ? [{ type: "video", url: video_url }]
      : (image_urls ?? [image_url!]).map(url => ({ type: "image", url })),
    externalId: post.id,
    platforms,
    publishNow: true,
  };
}

export class WorkspacePublicationError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function submitWorkspacePublication(input: {
  workspaceId: string; actorId: string; postId: string; accountIds: string[];
  schedule?: { itemId: string; profileId: string };
  mcp?: { hash: string; resource: string };
}): Promise<WorkspacePublicationStatus> {
  const { workspaceId, actorId, postId, accountIds } = input;
  const db = createAdminSupabase();
  const existing = await db.from(publications).select("status")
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
  if (platforms.some(account => account.platform === "tiktok")) {
    const post = await db.from("workspace_posts").select("format").eq("workspace_id", workspaceId).eq("id", postId).maybeSingle();
    if (post.error) throw new WorkspacePublicationError(503, "Could not read this draft.");
    if (post.data?.format === "story") throw new WorkspacePublicationError(400, "TikTok does not take stories. Use a feed post or a reel.");
  }

  const parameters = {
    p_workspace_id: workspaceId, p_actor_id: actorId, p_post_id: postId, p_profile_id: connection.profileId,
  };
  const { data, error } = input.schedule
    ? await db.rpc("reserve_workspace_autopilot_publication", { ...parameters, p_item_id: input.schedule.itemId })
    : input.mcp
      ? await db.rpc("reserve_workspace_mcp_publication", { ...parameters, p_hash: input.mcp.hash, p_resource: input.mcp.resource })
      : await db.rpc("reserve_workspace_publication", parameters);
  if (error) throw new WorkspacePublicationError(503, "Could not reserve this publication.");
  if (!data) throw new WorkspacePublicationError(409, "This draft or Zernio connection is no longer available.");
  const reservation = reservationSchema.parse(data);
  if (!reservation.reserved) return reservation.status;
  if (!workspacePostHasMatchingCover(reservation)) {
    throw new WorkspacePublicationError(503, "The reserved carousel cover does not match its first slide.");
  }
  if (!workspacePostHasMedia(reservation) || !workspacePostMediaFitsFormat(reservation)) {
    throw new WorkspacePublicationError(503, "The reserved media does not match the post format.");
  }

  let status: WorkspacePublicationStatus = "unknown";
  let providerPostId: string | null = null;
  try {
    const reply = await createZernioPost(connection.key, providerPost(reservation, platforms), reservation.id);
    const id = providerIdSchema.safeParse(reply?.post?._id);
    if (reply?.post && id.success) {
      providerPostId = id.data;
      status = publicationStatus(reply.post);
    }
  } catch (error) {
    // A refusal is final. Any other failure can occur after Zernio has accepted
    // the post: leave the reservation in place and surface the uncertainty.
    if (error instanceof ZernioApiError && refusedStatuses.has(error.status)) status = "failed";
  }
  const saved = await db.from(publications).update({
    status,
    provider_post_id: providerPostId,
    ...(pendingStatuses.includes(status) ? { next_receipt_check_at: new Date().toISOString() } : {}),
  })
    .eq("workspace_id", workspaceId).eq("id", reservation.id).eq("status", "sending");
  if (saved.error) throw new WorkspacePublicationError(503, "Submission was attempted. Check its status before taking further action.");
  if (status === "unknown") {
    return refreshWorkspacePublication(workspaceId, postId).catch(() => status);
  }
  return status;
}

async function readReceipt(db: Db, workspaceId: string, postId: string): Promise<Receipt> {
  const { data, error } = await db.from(publications).select(receiptColumns)
    .eq("workspace_id", workspaceId).eq("post_id", postId).maybeSingle();
  if (error) throw new WorkspacePublicationError(503, "Publication status is unavailable.");
  if (!data) throw new WorkspacePublicationError(404, "Publication not found.");
  return { ...data, status: workspacePublicationStatusSchema.parse(data.status) } as Receipt;
}

async function fetchReceipt(receipt: Receipt): Promise<ReceiptOutcome> {
  const storedId = receipt.provider_post_id;
  const unchanged: ReceiptOutcome = {
    status: receipt.status === "sending" ? "unknown" : receipt.status,
    providerPostId: storedId,
  };
  const missing: ReceiptOutcome = { ...unchanged, status: "unknown", issue: "missing" };

  try {
    const connection = await getWorkspaceZernioConnection(receipt.workspace_id);
    if (!connection || connection.profileId !== receipt.profile_id) {
      return { ...missing, issue: "profile_changed" };
    }
    const providerId = providerIdSchema.safeParse(storedId);
    const post = providerId.success
      ? (await getZernioPost(connection.key, providerId.data, receiptTimeoutMs))?.post
      : await findZernioPostByExternalId(connection.key, connection.profileId, receipt.id);
    if (!post && !providerId.success) return missing;
    if (!post || !providerIdSchema.safeParse(post._id).success || !post.status ||
        (providerId.success && post._id !== storedId) || (post.externalId && post.externalId !== receipt.id)) {
      return { ...unchanged, issue: "unavailable" };
    }
    return { status: publicationStatus(post), providerPostId: post._id };
  } catch (error) {
    return error instanceof ZernioApiError && error.status === 404
      ? missing
      : { ...unchanged, issue: "unavailable" };
  }
}

async function reconcileReceipt(db: Db, receipt: Receipt, now: Date) {
  if (!pendingStatuses.includes(receipt.status) || Date.parse(receipt.next_receipt_check_at) > now.getTime()) return null;

  // Use the due time as a short lease. Manual checks and overlapping sweeps
  // compete for the same row, and expired claims cannot overwrite newer results.
  const leaseUntil = new Date(now.getTime() + receiptLeaseMs).toISOString();
  const claim = await db.from(publications).update({ next_receipt_check_at: leaseUntil })
    .eq("id", receipt.id).eq("status", receipt.status).eq("next_receipt_check_at", receipt.next_receipt_check_at)
    .select("id").maybeSingle();
  if (claim.error) throw new WorkspacePublicationError(503, "Publication status is unavailable.");
  if (!claim.data) return null;

  const outcome = await fetchReceipt(receipt);
  const attempts = outcome.issue ? Math.min(receipt.receipt_check_attempts + 1, 7) : 0;
  const delayMinutes = attempts ? Math.min(2 ** (attempts - 1), 60) : 5;
  const ageMs = Math.max(0, now.getTime() - Date.parse(receipt.created_at));
  const unresolved = pendingStatuses.includes(outcome.status);
  const alert = unresolved && ageMs >= 60 * minute && !receipt.receipt_alerted_at;
  const saved = await db.from(publications).update({
    status: outcome.status,
    provider_post_id: outcome.providerPostId,
    next_receipt_check_at: new Date(now.getTime() + delayMinutes * minute).toISOString(),
    receipt_check_attempts: attempts,
    ...(alert ? { receipt_alerted_at: now.toISOString() } : {}),
  })
    .eq("id", receipt.id).eq("status", receipt.status).eq("next_receipt_check_at", leaseUntil)
    .select("id").maybeSingle();
  if (saved.error) throw new WorkspacePublicationError(503, "Publication status is unavailable.");
  if (!saved.data) return null;

  if (alert) logger.warn("workspace_publication_receipt_unresolved", {
    workspaceId: receipt.workspace_id, receiptId: receipt.id, status: outcome.status, ageMs, issue: outcome.issue,
  });
  return { ...outcome, ...(unresolved ? { unresolvedAgeMs: ageMs } : {}) };
}

export async function refreshWorkspacePublication(workspaceId: string, postId: string): Promise<WorkspacePublicationStatus> {
  const db = createAdminSupabase();
  const receipt = await readReceipt(db, workspaceId, postId);
  if (!pendingStatuses.includes(receipt.status) || Date.parse(receipt.next_receipt_check_at) > Date.now()) return receipt.status;
  const outcome = await reconcileReceipt(db, receipt, new Date());
  if (outcome?.issue === "profile_changed") {
    throw new WorkspacePublicationError(409, "Restore the original Zernio profile to check this publication.");
  }
  return outcome?.status ?? (await readReceipt(db, workspaceId, postId)).status;
}

export async function reconcileWorkspacePublicationReceipts(db: Db, now: Date) {
  const { data, error } = await db.from(publications).select(receiptColumns).in("status", pendingStatuses)
    .lte("next_receipt_check_at", now.toISOString()).order("next_receipt_check_at").order("id").limit(receiptBatchSize);
  if (error) throw new WorkspacePublicationError(503, "Publication receipts are unavailable.");

  const results = await Promise.all((data as Receipt[] ?? []).map(async receipt => {
    try {
      return await reconcileReceipt(db, receipt, now);
    } catch (error) {
      captureException(error, { job: "autopost_sweep", phase: "workspace_receipts", receiptId: receipt.id });
      return { issue: "unavailable" as const, status: receipt.status, unresolvedAgeMs: now.getTime() - Date.parse(receipt.created_at) };
    }
  }));
  const checked = results.filter(result => result !== null);
  const published = checked.filter(result => result.status === "published").length;
  const rejected = checked.filter(result => result.status === "failed" || result.status === "partial").length;
  const unavailable = checked.filter(result => result.issue === "unavailable" || result.issue === "profile_changed").length;
  const unknown = checked.filter(result => result.status === "unknown").length;
  const oldestUnresolvedAgeMs = Math.max(0, ...checked.map(result => result.unresolvedAgeMs ?? 0));
  return { checked: checked.length, published, failed: rejected + unavailable, rejected, unavailable, unknown, oldestUnresolvedAgeMs };
}
