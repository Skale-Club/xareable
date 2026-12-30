import { privateRestEnabled } from "../lib/private-rest.js";
import { browserAssetUrl } from "../lib/local-dev-stack.js";
import { deletePostStorageObject, LEGACY_BUCKET, type PostStorageLocation } from "../lib/r2.js";
import { createAdminSupabase } from "../supabase.js";
import { getR2Settings } from "./r2-settings.service.js";
import { TRASH_RETENTION_DAYS } from "../../shared/schema.js";

export async function purgeTrashedPostRows(): Promise<number> {
    const cutoff = new Date(Date.now() - TRASH_RETENTION_DAYS * 86_400_000).toISOString();
    const { data, error } = await createAdminSupabase().rpc("purge_trashed_posts", {
        p_cutoff: cutoff,
        p_limit: 50,
    });
    if (error) throw error;
    return data ?? 0;
}

interface CleanupItem {
    id: string;
    user_id: string;
    asset_url: string;
    object_key: string | null;
}

const UUID = "[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}";
const IMAGE = "(?:png|webp|jpe?g|avif|gif)";
const MEDIA = "(?:png|webp|jpe?g|avif|gif|mp4)";
const OWNED_POST_KEY = new RegExp(
    "^(?:" +
    UUID + "\\." + MEDIA + "(?:/" + UUID + "\\." + MEDIA + ")?|" +
    "(?:generated|base(?:/versions)?|thumbnails(?:/versions)?)/" + UUID + "\\." + IMAGE + "(?:/" + UUID + "\\." + IMAGE + ")?|" +
    "enhancement/" + UUID + "(?:-source)?\\.webp|" +
    "(?:thumbnails/)?carousel/" + UUID + "/slide-[1-9][0-9]*(?:-v[1-9][0-9]*-" + UUID + ")?(?:-thumb|-base)?\\." + IMAGE +
    ")$",
);

type Origins = {
    r2?: { publicBaseUrl: string; accountId: string; bucket: string };
    legacyBaseUrl?: string;
};

/** Verify the owner prefix, immutable post-media shape and a configured public bucket. */
export function cleanupLocation(item: CleanupItem, origins: Origins): PostStorageLocation | null {
    const { object_key: key, user_id: owner, asset_url: value } = item;
    if (!key || !key.startsWith(owner + "/") || !OWNED_POST_KEY.test(key.slice(owner.length + 1))) return null;
    try {
        const url = new URL(value);
        const canonical = url.origin + url.pathname;
        // Reject aliases such as credentials, encoded paths, or dot segments as
        // deletion candidates. The database still recognizes aliases as references.
        if (canonical !== value.split(/[?#]/, 1)[0]) return null;
        const r2 = origins.r2;
        if (r2 && canonical === r2.publicBaseUrl.replace(/\/+$/, "") + "/" + key) {
            return { backend: "r2", accountId: r2.accountId, bucket: r2.bucket, key };
        }
        if (origins.legacyBaseUrl && canonical === origins.legacyBaseUrl.replace(/\/+$/, "") + "/" + key) {
            return { backend: "supabase", baseUrl: origins.legacyBaseUrl, key };
        }
        return null;
    } catch {
        return null;
    }
}

type WorkerDependencies = {
    db: Pick<ReturnType<typeof createAdminSupabase>, "rpc">;
    getOrigins: () => Promise<Origins>;
    deleteObject: (location: PostStorageLocation) => Promise<void>;
};

function defaultDependencies(): WorkerDependencies {
    return {
        db: createAdminSupabase(),
        getOrigins: async () => ({
            r2: (await getR2Settings()) ?? undefined,
            legacyBaseUrl: !privateRestEnabled() && process.env.SUPABASE_URL
                ? browserAssetUrl(process.env.SUPABASE_URL.replace(/\/+$/, "") + "/storage/v1/object/public/" + LEGACY_BUCKET)
                : undefined,
        }),
        deleteObject: deletePostStorageObject,
    };
}

function storageLocationId(target: PostStorageLocation): string {
    return target.backend === "r2"
        ? [target.backend, target.accountId, target.bucket].join(":")
        : target.backend + ":" + target.baseUrl;
}

/** Retry exact verified objects independently. The DB lease also fences new references. */
export async function processStorageCleanup(batchSize = 50, deps = defaultDependencies()): Promise<number> {
    const { data, error } = await deps.db.rpc("pending_post_storage_cleanup", { p_limit: batchSize });
    if (error) throw error;
    const items = (data ?? []) as CleanupItem[];
    if (items.length === 0) return 0;
    const origins = await deps.getOrigins();
    let cleaned = 0;
    let failures = 0;
    for (const item of items) {
        try {
            const target = cleanupLocation(item, origins);
            const { data: token, error: claimError } = await deps.db.rpc("claim_post_storage_cleanup", {
                p_id: item.id,
                p_location: target && storageLocationId(target),
            });
            if (claimError) throw claimError;
            if (!target || !token) continue;

            let deleted = false;
            try {
                await deps.deleteObject(target);
                deleted = true;
            } catch {
                // The provider can time out after deleting. The durable fence
                // stays open and the idempotent single-key delete is retried.
            }

            const { data: acknowledged, error: finishError } = await deps.db.rpc("finish_post_storage_cleanup", {
                p_id: item.id,
                p_token: token,
                p_deleted: deleted,
            });
            if (finishError) throw finishError;
            if (acknowledged && deleted) cleaned++;
            else failures++;
        } catch {
            failures++;
        }
    }
    if (failures > 0) throw new Error("Post storage cleanup failed for " + failures + " object(s); queued for retry");
    return cleaned;
}
