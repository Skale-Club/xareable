import assert from "node:assert/strict";
import { test } from "node:test";

process.env.NODE_ENV = "test";
process.env.SUPABASE_URL = "https://db.example.invalid";
process.env.SUPABASE_ANON_KEY = "fixture-anon";
process.env.SUPABASE_SERVICE_ROLE_KEY = "fixture-service";

const { cleanupLocation, processStorageCleanup } = await import("../server/services/storage-cleanup.service.js");
type Dependencies = NonNullable<Parameters<typeof processStorageCleanup>[1]>;

const owner = "11111111-aaaa-4111-8111-111111111111";
const key = owner + "/generated/22222222-aaaa-4222-8222-222222222222.webp";
const cdn = "https://cdn.example.invalid/media";
const legacyBaseUrl = "https://dev.example.invalid/storage/v1/object/public/user_assets";
const origins = { r2: { publicBaseUrl: cdn, accountId: "fixture", bucket: "test" }, legacyBaseUrl };
const item = { id: "r2", user_id: owner, object_key: key, asset_url: cdn + "/" + key };
const legacyItem = { ...item, id: "legacy", asset_url: legacyBaseUrl + "/" + key };
const unknownItem = { ...item, id: "unknown", asset_url: "https://external.example.invalid/media/" + key };

test("cleanup verifies both storage location and the immutable owner key", () => {
    assert.deepEqual(cleanupLocation(item, origins), { backend: "r2", accountId: "fixture", bucket: "test", key });
    assert.deepEqual(cleanupLocation(legacyItem, origins), { backend: "supabase", baseUrl: legacyBaseUrl, key });
    for (const url of [unknownItem.asset_url, cdn + "suffix/" + key, cdn + "/ignored/../" + key,
        cdn + "/" + key.replace("/generated/", "/%67enerated/"),
        "https://user:pass@cdn.example.invalid/media/" + key]) {
        assert.equal(cleanupLocation({ ...item, asset_url: url }, origins), null);
    }
    assert.equal(cleanupLocation({ ...item, user_id: "other" }, origins), null);
    const logo = owner + "/logo.png";
    assert.equal(cleanupLocation({ ...item, object_key: logo, asset_url: cdn + "/" + logo }, origins), null);
    assert.equal(cleanupLocation(item, {}), null);
});

test("a failed exact object retries independently and the worker preserves unverified entries", async () => {
    const pending = new Map([[item.id, item], [legacyItem.id, legacyItem], [unknownItem.id, unknownItem]]);
    const writes: Array<[string, unknown]> = [];
    const calls: string[] = [];
    const db = {
        async rpc(name: string, args: { p_id?: string; p_location?: string | null; p_deleted?: boolean }) {
            switch (name) {
                case "pending_post_storage_cleanup":
                    return { data: [...pending.values()], error: null };
                case "claim_post_storage_cleanup":
                    writes.push([args.p_id!, args.p_location]);
                    return { data: args.p_location ? "lease-" + args.p_id : null, error: null };
                case "finish_post_storage_cleanup":
                    writes.push([args.p_id!, args.p_deleted]);
                    if (args.p_deleted) pending.delete(args.p_id!);
                    return { data: true, error: null };
                default:
                    throw new Error("Unexpected RPC " + name);
            }
        },
    } as unknown as Dependencies["db"];
    let r2Down = true;
    const deps: Dependencies = {
        db,
        getOrigins: async () => origins,
        deleteObject: async (target) => {
            calls.push(target.backend + ":" + target.key);
            if (target.backend === "r2" && r2Down) throw new Error("storage offline");
        },
    };

    await assert.rejects(processStorageCleanup(50, deps), /failed for 1 object/);
    assert.deepEqual(writes, [["r2", "r2:fixture:test"], ["r2", false],
        ["legacy", "supabase:" + legacyBaseUrl], ["legacy", true], ["unknown", null]]);
    assert.deepEqual([...pending.keys()], ["r2", "unknown"]);

    r2Down = false;
    assert.equal(await processStorageCleanup(50, deps), 1);
    assert.deepEqual(calls, ["r2:" + key, "supabase:" + key, "r2:" + key]);
    assert.deepEqual([...pending.keys()], ["unknown"]);
});
