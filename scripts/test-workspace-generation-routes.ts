import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";
import sharp from "sharp";

const dbOrigin = "https://generation-fixture.invalid";
const company = "82032921-074d-4b40-a5aa-16ffcd49d36e";
const other = "6e8d94be-5de2-486b-ae24-226728c9e1fd";
const owner = "28306730-c2c6-4490-b3cb-384c81a7058f";
const viewer = "928432f7-86a4-426d-a46c-7e2d10fcaa46";
const requestId = "3f66e2a2-ed6b-43eb-9f1c-e22cb20b4745";
const companyPostId = "726821bc-39a0-4323-b7b0-c15a786aa85a";
const trackId = "de2e43ba-8c7c-4bee-9d8a-bed6fbf66445";
const itemId = "4a8006b0-1da5-4c65-b09f-f9d151bae2c7";
const scheduledPostId = "6aa5895b-f3e9-4d41-90ba-8f4556fccfca";
const reservationId = "19e753b9-a4b0-42fe-86b7-4451994f9979";
const profileId = "company-profile";
const ownKey = "fixture-generation-only-key";
const platformKey = "fixture-platform-generation-key";
const zernioKey = "fixture-social-key-only";
process.env.SUPABASE_URL = dbOrigin;
process.env.SUPABASE_ANON_KEY = "fixture-anon";
process.env.SUPABASE_SERVICE_ROLE_KEY = "fixture-service";
process.env.CREDENTIALS_ENCRYPTION_KEY = "2a".repeat(32);
process.env.OPENROUTER_API_KEY = platformKey;
delete process.env.R2_ACCOUNT_ID;

const { encryptSecret } = await import("../server/lib/secret-crypto.js");
const source = { platform_monthly_limit: 2, own_key_enabled: true, own_api_key_ciphertext: null as string | null };
const sourceRequest = { request_id: requestId, source: "own_key", prompt: "Notícias do SimulaGol", aspect_ratio: "4:5", use_logo: false };
const rendered = await sharp({ create: { width: 40, height: 50, channels: 3, background: "#45726f" } }).png().toBuffer();
let uploadedUrl: string | null = null;
let generated: Record<string, unknown> | null = null;
let scheduledPost: Record<string, unknown> | null = null;
let track: (Record<string, unknown> & { next_slot_at: string }) | null = null;
let item: { id: string; scheduled_for: string; workspace_id: string; status: string; post_id: string | null } | null = null;
let publication: { status: string } | null = null;
let paidCalls = 0;
let publicationCalls = 0;
const http = globalThis.fetch;

globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  const bearer = request.headers.get("authorization");
  if (url.origin === "https://openrouter.ai") {
    assert.equal(bearer, "Bearer " + ownKey);
    if (url.pathname === "/api/v1/key") return Response.json({ data: {} });
    paidCalls++;
    if (url.pathname === "/api/v1/chat/completions") {
      const body = await request.json();
      assert.match(body.messages[0].content, /Brazilian Portuguese/);
      const brief = JSON.parse(body.messages[1].content);
      assert.equal(brief.brand.name, "SimulaGol");
      assert.deepEqual(brief.brand.colors, ["#45726f"]);
      assert.equal(brief.brief, sourceRequest.prompt);
      return Response.json({
        choices: [{ message: { content: JSON.stringify({ caption: "Legenda da empresa", image_prompt: "Scene with team colors" }) } }],
      });
    }
    assert.equal(url.pathname, "/api/v1/images");
    const imageRequest = await request.json();
    assert.equal(imageRequest.aspect_ratio, "4:5");
    assert.equal(imageRequest.prompt, "Scene with team colors");
    return Response.json({ data: [{ b64_json: rendered.toString("base64"), media_type: "image/png" }] });
  }
  if (url.origin === "https://zernio.com") {
    assert.equal(bearer, "Bearer " + zernioKey);
    if (url.pathname === "/api/v1/posts") {
      assert.equal(request.headers.get("x-request-id"), reservationId);
      const payload = await request.json();
      assert.deepEqual(payload.platforms, [{ accountId: "company-ig", platform: "instagram" }]);
      assert.equal(payload.content, scheduledPost?.caption);
      publicationCalls++;
      return Response.json({ post: { _id: "provider-scheduled-post", status: "published" } });
    }
    assert.equal(url.pathname, "/api/v1/accounts");
    assert.equal(url.searchParams.get("profileId"), profileId);
    return Response.json({ accounts: [
      { _id: "company-ig", platform: "instagram", profileId },
      { _id: "external-ig", platform: "instagram", profileId: "another-profile" },
    ] });
  }
  assert.equal(url.origin, dbOrigin);
  const actor = bearer === "Bearer viewer-session" ? viewer : owner;
  if (url.pathname === "/auth/v1/user") return Response.json({ id: actor, email: "workspace-fixture@example.invalid" });
  if (url.pathname === "/rest/v1/profiles") return Response.json({ id: actor, is_admin: false });
  if (url.pathname.endsWith("/rpc/workspace_post_role")) {
    const args = await request.json();
    return Response.json(args.target_workspace_id !== company ? null : actor === owner ? "owner" : "viewer");
  }
  assert.equal(bearer, "Bearer fixture-service");
  if (url.pathname.includes("/storage/v1/object/user_assets/")) {
    assert.match(url.pathname, new RegExp(`/workspaces/${company}/posts/`));
    const input = Buffer.from(await request.arrayBuffer());
    const stored = await sharp(input).metadata();
    assert.equal(stored.format, "jpeg");
    assert.equal(stored.width! / stored.height!, 4 / 5);
    uploadedUrl = url.href.replace("/object/", "/object/public/");
    return Response.json({ Key: url.pathname });
  }
  if (url.pathname.endsWith("/workspace_generation_settings")) {
    assert.equal(url.searchParams.get("workspace_id"), "eq." + company);
    return Response.json(source);
  }
  if (url.pathname.endsWith("/workspace_zernio_settings")) {
    assert.equal(url.searchParams.get("workspace_id"), "eq." + company);
    return Response.json({ api_key_ciphertext: encryptSecret(zernioKey), profile_id: profileId });
  }
  if (url.pathname.endsWith("/rpc/save_workspace_generation_key")) {
    const body = await request.json();
    assert.equal(body.p_workspace_id, company);
    assert.equal(body.p_actor_id, owner);
    assert.match(body.p_key, /^enc:v1:/);
    assert.notEqual(body.p_key, ownKey);
    source.own_api_key_ciphertext = body.p_key;
    return Response.json(true);
  }
  if (url.pathname.endsWith("/rpc/reserve_workspace_generation")) {
    const body = await request.json();
    assert.equal(body.p_actor_id, owner);
    assert.equal(body.p_workspace_id, company);
    if (generated && body.p_id === requestId) return Response.json({ status: "succeeded", post_id: companyPostId });
    assert.ok([requestId, itemId].includes(body.p_id));
    return Response.json({ status: "reserved", ciphertext: source.own_api_key_ciphertext });
  }
  if (url.pathname.endsWith("/rpc/finish_workspace_generation")) {
    const body = await request.json();
    assert.equal(body.p_workspace_id, company);
    assert.equal(body.p_caption, "Legenda da empresa");
    assert.equal(body.p_image_url, uploadedUrl);
    const post = { id: body.p_id === itemId ? scheduledPostId : companyPostId, caption: body.p_caption,
      image_url: body.p_image_url, created_at: "2026-12-09T15:00:00Z" };
    if (body.p_id === itemId) scheduledPost = post;
    else generated = post;
    return Response.json(post);
  }
  if (url.pathname.endsWith("/workspace_posts")) {
    assert.equal(url.searchParams.get("workspace_id"), "eq." + company);
    return Response.json(generated);
  }
  if (url.pathname.endsWith("/workspaces")) {
    assert.equal(url.searchParams.get("id"), "eq." + company);
    return Response.json({ name: "SimulaGol", language: "pt" });
  }
  if (url.pathname.endsWith("/workspace_brand_settings")) {
    assert.equal(url.searchParams.get("workspace_id"), "eq." + company);
    return Response.json({ company_type: "Game", brand_colors: ["#45726f"], style_description: "Sport editorial", logo_url: null });
  }
  if (url.pathname.endsWith("/platform_settings")) return Response.json(null);
  if (url.pathname.endsWith("/rpc/materialize_workspace_autopilot")) {
    const body = await request.json();
    assert.equal(body.p_track_id, trackId);
    assert.equal(body.p_workspace_id, company);
    assert.ok(track);
    if (item || body.p_slot !== track.next_slot_at) return Response.json(false);
    track.next_slot_at = body.p_next_slot;
    item = { id: itemId, scheduled_for: body.p_slot, workspace_id: company, status: "queued", post_id: null };
    return Response.json(true);
  }
  if (url.pathname.endsWith("/rpc/claim_workspace_autopilot_item")) {
    const body = await request.json();
    assert.equal(body.p_item_id, itemId);
    const before = body.p_phase === "generation" ? "queued" : "approved";
    if (item?.status !== before) return Response.json(null);
    item.status = body.p_phase === "generation" ? "generating" : "publishing";
    return Response.json({ item, track });
  }
  if (url.pathname.endsWith("/rpc/finish_workspace_autopilot_generation")) {
    const body = await request.json();
    assert.equal(body.p_item_id, itemId);
    assert.equal(body.p_post_id, scheduledPostId);
    assert.equal(item?.status, "generating");
    item = { ...item!, post_id: scheduledPostId, status: "awaiting_approval" };
    return Response.json(true);
  }
  if (url.pathname.endsWith("/rpc/review_workspace_autopilot_item")) {
    const body = await request.json();
    assert.deepEqual(body, { p_item_id: itemId, p_workspace_id: company, p_actor_id: owner, p_approve: true });
    assert.equal(item?.status, "awaiting_approval");
    item!.status = "approved";
    return Response.json(true);
  }
  if (url.pathname.endsWith("/rpc/reserve_workspace_autopilot_publication")) {
    const body = await request.json();
    assert.deepEqual(body, { p_item_id: itemId, p_workspace_id: company, p_actor_id: owner, p_post_id: scheduledPostId, p_profile_id: profileId });
    assert.equal(item?.status, "publishing");
    publication = { status: "sending" };
    return Response.json({ reserved: true, id: reservationId, caption: scheduledPost?.caption, image_url: scheduledPost?.image_url });
  }
  if (url.pathname.endsWith("/rpc/sync_workspace_autopilot_receipts")) return new Response(null, { status: 204 });
  if (url.pathname.endsWith("/workspace_post_publications")) {
    if (url.searchParams.has("next_receipt_check_at")) {
      assert.equal(request.method, "GET");
      assert.equal(url.searchParams.get("limit"), "10");
      return Response.json([]);
    }
    assert.equal(url.searchParams.get("workspace_id"), "eq." + company);
    if (request.method === "PATCH") {
      assert.equal(url.searchParams.get("id"), "eq." + reservationId);
      publication = await request.json();
      return new Response(null, { status: 204 });
    }
    return Response.json(publication);
  }
  if (url.pathname.endsWith("/workspace_autopilot_tracks")) {
    if (request.method === "POST") {
      const row = await request.json();
      assert.equal(row.workspace_id, company);
      assert.equal(row.actor_id, owner);
      assert.equal(row.profile_id, profileId);
      assert.equal(row.approval_mode, "manual");
      assert.ok(Date.parse(row.next_slot_at) > Date.now());
      track = { ...row, id: trackId };
      return Response.json({ id: trackId });
    }
    if (url.searchParams.has("or")) {
      const horizon = Date.now() + 12 * 60 * 60_000;
      return Response.json(track && Date.parse(track.next_slot_at) < horizon ? [track] : []);
    }
    assert.equal(url.searchParams.get("workspace_id"), "eq." + company);
    return Response.json(track ? [track] : []);
  }
  if (url.pathname.endsWith("/workspace_autopilot_items")) {
    if (request.method === "PATCH") {
      assert.equal(url.searchParams.get("id"), "eq." + itemId);
      assert.equal(url.searchParams.get("status"), "eq.publishing");
      item = { ...item!, ...await request.json() };
      return new Response(null, { status: 204 });
    }
    const state = url.searchParams.get("status");
    if (state) {
      const dueFilter = url.searchParams.get("scheduled_for");
      const staleFilter = url.searchParams.get("updated_at");
      const itemDue = !dueFilter || Boolean(
        item && Date.parse(item.scheduled_for) <= Date.parse(dueFilter.slice(dueFilter.indexOf(".") + 1)),
      );
      return Response.json(item && itemDue && !staleFilter && state === "eq." + item.status ? [item] : []);
    }
    assert.equal(url.searchParams.get("workspace_id"), "eq." + company);
    return Response.json([]);
  }
  throw new Error("Unexpected fixture URL: " + request.url);
};

const { default: generation } = await import("../server/routes/workspace-generation.routes.js");
const { default: autopilot } = await import("../server/routes/workspace-autopilot.routes.js");
const { runWorkspaceAutopilotSweep } = await import("../server/services/workspace-autopilot.service.js");
const { setExceptionForwarder } = await import("../server/lib/observability.js");
const exceptions: unknown[] = [];
setExceptionForwarder(error => exceptions.push(error));
const app = express();
app.use(express.json(), generation, autopilot);
const server = app.listen(0, "127.0.0.1");
try {
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/api/workspaces`;
  const root = `${base}/${company}`;
  const send = (method: string, path: string, body?: unknown, user = "owner-session") => http(path, {
    method, headers: { authorization: "Bearer " + user, "content-type": "application/json" },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  assert.deepEqual(await (await send("GET", root + "/generation")).json(),
    { sources: ["platform"], own_key_enabled: true, has_own_key: false });
  assert.equal((await send("PUT", root + "/generation/key", { api_key: ownKey }, "viewer-session")).status, 403);
  assert.equal((await send("PUT", root + "/generation/key", { api_key: ownKey })).status, 204);
  assert.deepEqual(await (await send("GET", root + "/generation")).json(),
    { sources: ["platform", "own_key"], own_key_enabled: true, has_own_key: true });
  assert.equal((await send("POST", base + "/" + other + "/generation/posts", sourceRequest)).status, 404);
  assert.equal((await send("POST", root + "/generation/posts", sourceRequest, "viewer-session")).status, 403);
  assert.equal(paidCalls, 0);
  const first = await send("POST", root + "/generation/posts", sourceRequest);
  assert.equal(first.status, 201);
  assert.deepEqual(await first.json(), Object.assign({}, generated, { format: "feed" }));
  assert.deepEqual(await (await send("POST", root + "/generation/posts", sourceRequest)).json(), Object.assign({}, generated, { format: "feed" }));
  assert.equal(paidCalls, 2);
  const trackRequest = {
    name: "Company news", cadence: "daily", timezone: "America/Sao_Paulo", posting_times: ["09:00"], weekly_day: null,
    approval_mode: "manual", account_ids: ["company-ig"], is_active: true,
    generation: { source: "own_key", prompt: sourceRequest.prompt, aspect_ratio: "4:5", use_logo: false },
  };
  assert.equal((await send("POST", root + "/autopilot/tracks", trackRequest, "viewer-session")).status, 403);
  assert.equal((await send("POST", root + "/autopilot/tracks", { ...trackRequest, account_ids: ["external-ig"] })).status, 400);
  assert.equal((await send("POST", root + "/autopilot/tracks", trackRequest)).status, 201);
  const list = await (await send("GET", root + "/autopilot")).json();
  assert.equal(list.tracks[0].id, trackId);
  assert.equal(list.tracks[0].profile_id, undefined);
  assert.deepEqual(list.items, []);
  assert.ok(track);
  (track as unknown as { next_slot_at: string }).next_slot_at = new Date(Date.now() - 60000).toISOString();
  const emptyReceipts = { checked: 0, published: 0, failed: 0, rejected: 0, unavailable: 0, unknown: 0, oldestUnresolvedAgeMs: 0 };
  assert.deepEqual(await runWorkspaceAutopilotSweep(), { receipts: emptyReceipts, materialized: 1, generated: 1, published: 0, failed: 0 });
  assert.deepEqual(await runWorkspaceAutopilotSweep(), { receipts: emptyReceipts, materialized: 0, generated: 0, published: 0, failed: 0 });
  assert.equal(publicationCalls, 0);
  assert.equal((await send("POST", root + "/autopilot/items/" + itemId + "/review", { approve: true }, "viewer-session")).status, 403);
  assert.equal((await send("POST", root + "/autopilot/items/" + itemId + "/review", { approve: true })).status, 204);
  assert.deepEqual(await runWorkspaceAutopilotSweep(), { receipts: emptyReceipts, materialized: 0, generated: 0, published: 1, failed: 0 });
  assert.deepEqual(await runWorkspaceAutopilotSweep(), { receipts: emptyReceipts, materialized: 0, generated: 0, published: 0, failed: 0 });
  assert.equal(publicationCalls, 1);
  assert.equal(paidCalls, 4);
  assert.deepEqual(exceptions, []);
  console.log("PASS workspace generation and Autopilot: encrypted keys, branded image and caption, scoped tracks, approval, and one scheduled submission");
} finally {
  globalThis.fetch = http;
  await new Promise<void>((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
}
