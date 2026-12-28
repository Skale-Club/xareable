import assert from "node:assert/strict";
import test from "node:test";
import { saveDraft, loadDraft, clearDraft, type CreatorDraft } from "../client/src/components/post-creator/use-creator-draft";
import { isKnownClientRoute } from "../server/frontend-routes";
import { updateBillingSpendingControlsRequestSchema } from "../shared/schema";
import { consumeGeneration } from "../client/src/lib/generation-response";
import { checkoutRequest, checkoutStatus } from "../shared/checkout";

test("confirmation requires a matching paid checkout and an applied credit or subscription", () => {
  const session = { metadata: { userId: "owner", type: "credit_purchase" }, mode: "payment", status: "complete", payment_status: "paid" };
  assert.equal(checkoutRequest.safeParse({ sessionId: "success=1" }).success, false);
  assert.equal(checkoutStatus(session, "other", true), null);
  assert.equal(checkoutStatus(session, "owner", false), "pending");
  assert.equal(checkoutStatus({ ...session, payment_status: "unpaid" }, "owner", true), "pending");
  assert.equal(checkoutStatus({ ...session, status: "expired" }, "owner", false), "expired");
  assert.equal(checkoutStatus(session, "owner", true), "confirmed");
  assert.equal(checkoutStatus({ ...session, mode: "subscription", payment_status: "no_payment_required",
    metadata: { userId: "owner", type: "plan_subscription" } }, "owner", true), "confirmed");
});

test("a draft can only be read or cleared by the account that saved it", () => {
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    setItem: (k: string, v: string) => storage.set(k, v), getItem: (k: string) => storage.get(k),
    removeItem: (k: string) => storage.delete(k),
  } });
  try {
    const draft: Omit<CreatorDraft, "savedAt"> = {
      contentType: "image", step: 2, referenceText: "sale", selectedTextStyleIds: [], slideCount: 3, postMood: "promo",
      aspectRatio: "1:1", imageResolution: "1K", videoDuration: "8", videoResolution: "720p", useText: true,
      copyText: "", useLogo: false, logoPosition: "bottom-right", contentLanguage: "pt", sceneryId: null,
    };
    saveDraft("one", draft);
    assert.equal(loadDraft("two"), null);
    clearDraft("two");
    assert.equal(loadDraft("one")?.referenceText, "sale");
    clearDraft("one");
    assert.equal(loadDraft("one"), null);
    for (const change of [{ copyText: null }, { attachments: [{}] }, { step: -1 }, { savedAt: "2000-01-01T00:00:00Z" }]) {
      saveDraft("one", draft);
      const [key, raw] = [...storage][0];
      storage.set(key, JSON.stringify({ ...JSON.parse(raw), ...change }));
      assert.equal(loadDraft("one"), null);
      assert.equal(storage.size, 0);
    }
  } finally { Reflect.deleteProperty(globalThis, "localStorage"); }
});

test("streamed work must complete; original errors and replayed results survive", async () => {
  const stream = (text: string) => new Response(text, { headers: { "Content-Type": "text/event-stream" } });
  const progress = 'event: progress\ndata: {"progress":40}\n\n';
  await assert.rejects(consumeGeneration(stream(progress), {}), /interrupted/);
  await assert.rejects(consumeGeneration(stream('event: error\ndata: {"message":"No credits"}\n\n'), {}), /No credits/);
  const results: number[] = [];
  const callbacks = { onComplete: (data: { version_number: number }) => results.push(data.version_number) };
  await consumeGeneration(stream(progress + 'event: complete\ndata: {"version_number":2}\n\n'), callbacks);
  await consumeGeneration(Response.json({ idempotent: true, version: { version_number: 3 } }), callbacks);
  assert.deepEqual(results, [2, 3]);
});

test("a schedule is never silently converted to immediate publication", async () => {
  process.env.SUPABASE_URL = "https://fixture.invalid";
  process.env.SUPABASE_ANON_KEY = "fixture-anon";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "fixture-service";
  const { buildZernioPostPayload } = await import("../server/services/social-publish.service");
  const post = { id: "p", user_id: "u", content_type: "image" as const, image_url: "photo", caption: "offer" };
  const build = (scheduled_for?: string) => buildZernioPostPayload(post, [], [], { scheduled_for });
  assert.equal(build().publishNow, true);
  for (const offset of [-1000, 45000, 60000]) {
    assert.throws(() => build(new Date(Date.now() + offset).toISOString()), /minute/);
  }
  const later = new Date(Date.now() + 120000).toISOString();
  assert.equal(build(later).scheduledFor, later);
});

test("checkout returns to billing and zero cannot disable a spending limit", () => {
  assert.ok(isKnownClientRoute("/billing"));
  const parse = (amount: number | null, enabled: boolean) => updateBillingSpendingControlsRequestSchema.safeParse({
    usage_budget_micros: amount, usage_budget_enabled: enabled, usage_alert_micros: null,
  }).success;
  assert.ok(parse(1, true));
  assert.ok(parse(null, false));
  assert.equal(parse(0, true), false);
  assert.equal(parse(0, false), false);
});
