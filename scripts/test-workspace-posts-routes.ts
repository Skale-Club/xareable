import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import express from "express";
import { isKnownClientRoute } from "../server/frontend-routes.js";

for (const path of ["/dashboard", "/trash", "/autopilot", "/settings", "/workspace-settings", "/admin/workspaces"]) {
  assert.equal(isKnownClientRoute(path), true, `Direct navigation must serve the app for ${path}`);
}

const origin = "https://workspace-fixture.invalid";
const studio = "693b2bae-5552-44e0-8ae9-3ff839f00a37";
const post = "7df20a44-7846-4aff-8029-1e9a5c45c792";
const carouselId = "b45822fb-624b-4de4-a648-07fa340e90d2";
const approvalId = "c910caf3-f3eb-47ba-9747-4c04c83beb53";
const publicationId = "1b06b096-a4c2-49b3-8d54-af82203e2b37";
const owner = "b59d58e6-11c4-431b-bade-46a4db5bf7b1";
const viewer = "89e81e7f-29c7-4f36-9d4f-31ee0c2dc904";
process.env.SUPABASE_URL = origin;
process.env.SUPABASE_ANON_KEY = "fixture-anon";
process.env.SUPABASE_SERVICE_ROLE_KEY = "fixture-service";

const http = globalThis.fetch;
let isTrashed = false;
const transitions: boolean[] = [];
const seenFilters: Array<string | null> = [];
const slides = Array.from({ length: 6 }, (_, index) => `https://cdn.example.invalid/slide-${index + 1}.png`);
const reordered = [slides[0], slides[2], slides[1], ...slides.slice(3)];
const draft = { id: carouselId, caption: "Create your first club", image_url: slides[0], image_urls: slides };
let storedDraft: typeof draft | undefined;
let savedPublication: { status: string; provider_post_id: string | null } | undefined;
let providerCalls = 0;
let providerTimesOut = false;
let receipts: Array<{ _id: string; externalId: string; status: string }> = [];

globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  if (url.origin === "https://zernio.com") {
    if (url.pathname === "/api/v1/accounts") {
      return Response.json({ accounts: [{ _id: "fixture-instagram", platform: "instagram", profileId: "fixture-profile" }] });
    }
    assert.equal(url.pathname, "/api/v1/posts");
    if (request.method === "GET") {
      assert.equal(url.searchParams.get("profileId"), "fixture-profile");
      assert.equal(url.searchParams.get("externalId"), publicationId);
      return Response.json({ posts: receipts });
    }
    assert.equal(request.headers.get("x-request-id"), publicationId);
    assert.equal(request.headers.get("Idempotency-Key"), publicationId);
    const payload = await request.json();
    assert.deepEqual(payload.mediaItems, slides.map(url => ({ url, type: "image" })));
    assert.deepEqual(payload.platforms, [{ platform: "instagram", accountId: "fixture-instagram" }]);
    assert.equal(payload.content, draft.caption);
    assert.equal(payload.externalId, publicationId);
    providerCalls++;
    if (providerTimesOut) throw new DOMException("Timed out before receipt", "AbortError");
    return Response.json({ post: { _id: "fixture-published", status: "published" } });
  }
  assert.equal(url.origin, origin);
  const userId = request.headers.get("authorization") === "Bearer viewer-session" ? viewer : owner;

  if (url.pathname === "/auth/v1/user") return Response.json({ id: userId, email: "fixture@example.invalid" });
  if (url.pathname === "/rest/v1/profiles") return Response.json({ id: userId, is_admin: false });
  if (url.pathname === "/rest/v1/rpc/workspace_post_role") {
    const params = await request.json();
    return Response.json(params.target_workspace_id === studio ? (userId === viewer ? "viewer" : "owner") : null);
  }
  if (url.pathname === "/rest/v1/rpc/set_workspace_post_trashed") {
    const params = await request.json();
    assert.equal(userId, owner);
    assert.equal(params.target_workspace_id, studio);
    assert.equal(params.target_post_id, post);
    assert.equal(typeof params.to_trash, "boolean");
    transitions.push(params.to_trash);
    isTrashed = params.to_trash;
    return Response.json(true);
  }
  if (url.pathname === "/rest/v1/workspace_zernio_settings") {
    return Response.json([{ api_key_ciphertext: "fixture-key", profile_id: "fixture-profile" }]);
  }
  if (url.pathname === "/rest/v1/workspace_post_publications") {
    if (request.method === "PATCH") {
      assert.equal(url.searchParams.get("id"), "eq." + publicationId);
      const statusFilter = url.searchParams.get("status");
      assert.equal(statusFilter, url.searchParams.has("select") ? "eq.unknown" : "eq.sending");
      if (statusFilter === "eq.unknown") assert.equal(url.searchParams.get("provider_post_id"), "is.null");
      savedPublication = await request.json();
      return statusFilter === "eq.unknown" ? Response.json([{ id: publicationId }]) : new Response(null, { status: 204 });
    }
    return Response.json(savedPublication ? [{ ...savedPublication, id: publicationId, profile_id: "fixture-profile" }] : []);
  }
  if (url.pathname === "/rest/v1/rpc/reserve_workspace_publication") {
    assert.deepEqual(await request.json(), {
      p_workspace_id: studio, p_actor_id: owner, p_post_id: carouselId, p_profile_id: "fixture-profile",
    });
    return Response.json({ ...draft, reserved: true, id: publicationId });
  }

  assert.equal(url.pathname, "/rest/v1/workspace_posts");
  if (request.method === "POST") {
    const input = await request.json();
    assert.equal(input.workspace_id, studio);
    if (storedDraft) return Response.json({ code: "23505", message: "Identifier already exists" }, { status: 409 });
    storedDraft = input;
    return Response.json(storedDraft);
  }
  assert.equal(url.searchParams.get("workspace_id"), "eq." + studio);
  if (url.searchParams.get("id") === "eq." + carouselId) {
    if (request.method === "PATCH") {
      const body = await request.json();
      storedDraft = { ...storedDraft, ...body };
      return Response.json(storedDraft);
    }
    assert.equal(url.searchParams.get("created_by"), "eq." + owner);
    return Response.json(storedDraft ? [storedDraft] : []);
  }
  assert.match(url.searchParams.get("select") ?? "", /image_urls, ?format, ?video_url|image_urls,format,video_url/);
  const filter = url.searchParams.get("trashed_at");
  seenFilters.push(filter);
  const matches = isTrashed === (filter === "not.is.null");
  return Response.json(matches ? [{ id: post, caption: "Company draft", image_url: null, created_at: "2026-12-09" }] : [], {
    headers: { "content-range": matches ? "0-0/1" : "*/0" },
  });
};

const { default: workspacePosts } = await import("../server/routes/workspace-posts.routes.js");
const app = express();
app.use(express.json(), workspacePosts);
const server = app.listen(0, "127.0.0.1");

try {
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/api/workspaces`;
  const posts = `${base}/${studio}/posts`;
  const query = (url: string, token = "owner-session") => http(url, { headers: { authorization: "Bearer " + token } });
  const move = (token: string, value: boolean | string) => http(`${posts}/${post}/trash`, {
    method: "PATCH",
    headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify({ trashed: value }),
  });

  assert.equal((await http(posts)).status, 401);
  assert.equal((await query(`${base}/${viewer}/posts`)).status, 404);
  assert.equal((await query(posts + "?view=unknown")).status, 400);
  assert.equal((await move("viewer-session", true)).status, 403);
  assert.equal((await move("owner-session", "true")).status, 400);
  assert.equal((await (await query(posts)).json()).totalCount, 1);
  assert.equal((await move("owner-session", true)).status, 204);
  assert.equal((await (await query(posts)).json()).totalCount, 0);
  assert.equal((await (await query(posts + "?view=trash", "viewer-session")).json()).totalCount, 1);
  assert.equal((await move("owner-session", false)).status, 204);
  assert.equal((await (await query(posts + "?view=trash")).json()).totalCount, 0);
  assert.equal((await (await query(posts)).json()).totalCount, 1);
  assert.deepEqual(transitions, [true, false]);
  assert.deepEqual(seenFilters, ["is.null", "is.null", "not.is.null", "not.is.null", "is.null"]);

  const write = (method: string, url: string, body: unknown, token = "owner-session") => http(url, {
    method, headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  assert.equal((await write("POST", posts, draft, "viewer-session")).status, 403);
  assert.equal((await write("POST", posts, { ...draft, image_url: slides[1] })).status, 400);
  assert.equal((await write("POST", posts, { ...draft, image_urls: [slides[0], slides[0]] })).status, 400);
  assert.equal((await write("POST", posts, { ...draft, image_urls: [slides[0]] })).status, 400);
  assert.equal((await write("POST", posts, { ...draft, image_urls: [slides[0], "http://cdn.example.invalid/b.png"] })).status, 400);
  const created = await write("POST", posts, draft);
  assert.equal(created.status, 201);
  assert.deepEqual((await created.json()).image_urls, slides);
  assert.equal((await write("POST", posts, draft)).status, 200);
  assert.equal((await write("POST", posts, { ...draft, image_urls: reordered })).status, 409);
  const edited = await write("PUT", `${posts}/${carouselId}`, { caption: "Edited", image_url: slides[0] });
  assert.equal(edited.status, 200);
  assert.deepEqual((await edited.json()).image_urls, slides);
  const singleImage = await write("PUT", `${posts}/${carouselId}`, { caption: "Edited", image_url: slides[0], image_urls: null });
  assert.equal(singleImage.status, 200);
  assert.equal((await singleImage.json()).image_urls, null);

  const video = "https://cdn.example.invalid/reel.mp4";
  const media = (fields: Record<string, unknown>) => ({ id: carouselId, caption: "Edited", image_url: null, ...fields });
  for (const invalid of [
    { video_url: video }, { format: "feed", video_url: video }, { format: "story", image_url: slides[0], video_url: video },
    { format: "reel", image_url: slides[0], image_urls: slides, video_url: video }, { format: "clip" },
    { format: "reel", video_url: "http://cdn.example.invalid/reel.mp4" },
  ]) assert.equal((await write("POST", posts, media(invalid))).status, 400);
  const { id: _id, ...reel } = media({ format: "reel", video_url: video });
  const reelSaved = await write("PUT", `${posts}/${carouselId}`, reel);
  assert.equal(reelSaved.status, 200);
  assert.deepEqual([(await reelSaved.json())].map(row => [row.format, row.video_url]), [["reel", video]]);
  assert.equal((await write("POST", posts, media({ format: "reel", video_url: video }))).status, 200);
  assert.equal((await write("POST", posts, media({ format: "story", video_url: video }))).status, 409);

  const { refreshWorkspacePublication, submitWorkspacePublication } = await import("../server/services/workspace-publication.service.js");
  const publication = { workspaceId: studio, actorId: owner, postId: carouselId, accountIds: ["fixture-instagram"] };
  assert.equal(await submitWorkspacePublication(publication), "published");
  assert.deepEqual(savedPublication, { status: "published", provider_post_id: "fixture-published" });
  assert.equal(await submitWorkspacePublication(publication), "published");
  assert.equal(providerCalls, 1);
  savedPublication = undefined;
  providerTimesOut = true;
  const refresh = () => refreshWorkspacePublication(studio, carouselId);
  assert.equal(await submitWorkspacePublication(publication), "unknown");
  assert.equal(await submitWorkspacePublication(publication), "unknown");
  const received = { _id: "fixture-delayed", externalId: publicationId, status: "published" };
  receipts = [{ ...received, externalId: "another-reservation" }];
  assert.equal(await refresh(), "unknown");
  receipts = [received, { ...received, _id: "duplicate-receipt" }];
  assert.equal(await refresh(), "unknown");
  receipts = [received];
  assert.equal(await refresh(), "published");
  assert.deepEqual(savedPublication, { status: "published", provider_post_id: "fixture-delayed" });
  assert.equal(await submitWorkspacePublication(publication), "published");
  assert.equal(providerCalls, 2, "An ambiguous reservation must never create another provider post.");
  console.log("PASS workspace routes, ordered publication and timeout recovery without a duplicate send");
} finally {
  globalThis.fetch = http;
  await new Promise<void>((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
}

const db = new PGlite();
try {
  await db.exec(`
    create role service_role bypassrls;
    create role authenticated;
    create role anon;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated;
    create table public.workspaces (id uuid primary key, kind text);
    create table public.workspace_members (workspace_id uuid, user_id uuid, role text);
    grant select on public.workspaces, public.workspace_members to authenticated;
    create table public.workspace_zernio_settings (workspace_id uuid, profile_id text);
  `);
  for (const migration of ["20261209005000_workspace_posts.sql", "20261209006000_workspace_post_trash.sql",
    "20261209009000_workspace_publications.sql", "20261209011000_workspace_autopilot.sql"]) {
    await db.exec(await readFile(new URL(`../supabase/migrations/${migration}`, import.meta.url), "utf8"));
  }
  await db.query("insert into auth.users values ($1), ($2)", [owner, viewer]);
  await db.query("insert into workspaces values ($1, 'company')", [studio]);
  await db.query("insert into workspace_members values ($1, $2, 'owner'), ($1, $3, 'viewer')", [studio, owner, viewer]);
  await db.query("insert into workspace_zernio_settings values ($1, 'fixture-profile')", [studio]);
  await db.query("insert into workspace_posts (id, workspace_id, created_by, caption, image_url) values ($1, $2, $3, 'Existing draft', $4)",
    [post, studio, owner, slides[0]]);
  await db.exec(await readFile(new URL("../supabase/migrations/20261210001000_workspace_carousels.sql", import.meta.url), "utf8"));
  assert.deepEqual((await db.query("select image_url, image_urls from workspace_posts where id = $1", [post])).rows,
    [{ image_url: slides[0], image_urls: null }]);

  const insert = "insert into workspace_posts (id, workspace_id, caption, image_url, image_urls) values ($1, $2, $3, $4, $5)";
  const actor = (id: string) => db.transaction(async tx => {
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [id]);
    await tx.exec("set local role authenticated");
    await tx.query(insert, [carouselId, studio, draft.caption, draft.image_url, slides]);
  });
  await assert.rejects(actor(viewer), { code: "42501" });
  await actor(owner);
  await assert.rejects(db.query(insert, [approvalId, studio, draft.caption, slides[1], slides]), { code: "23514" });
  await assert.rejects(db.query(insert, [approvalId, studio, draft.caption, slides[0], [slides[0], slides[0]]]), { code: "23514" });
  await assert.rejects(db.query(insert, [approvalId, studio, draft.caption, slides[0], [slides[0], "http://cdn.example.invalid/b.png"]]), { code: "23514" });
  await assert.rejects(
    db.query("update workspace_posts set image_urls = '[0:1]={https://example.invalid/a,https://example.invalid/b}'::text[] where id = $1", [carouselId]),
    { code: "23514" },
  );

  const reserve = (id: string) => db.transaction(async tx => {
    await tx.exec("set local role service_role");
    const result = await tx.query<{ snapshot: unknown }>(
      "select reserve_workspace_publication($1, $2, $3, 'fixture-profile') as snapshot", [studio, owner, id],
    );
    return result.rows[0].snapshot;
  });
  assert.deepEqual(await reserve(post), {
    reserved: true, id: (await db.query<{ id: string }>("select id from workspace_post_publications where post_id = $1", [post])).rows[0].id,
    caption: "Existing draft", image_url: slides[0], image_urls: null,
  });
  const snapshot = await reserve(carouselId) as { reserved: boolean; image_url: string; image_urls: string[] };
  assert.equal(snapshot.reserved, true);
  assert.equal(snapshot.image_url, slides[0]);
  assert.deepEqual(snapshot.image_urls, slides);
  assert.deepEqual(await reserve(carouselId), { reserved: false, status: "sending" });
  const reorder = "update workspace_posts set image_urls = $2 where id = $1";
  await assert.rejects(db.query(reorder, [carouselId, reordered]), { code: "23514", message: "Publication has already started." });

  await db.query(insert, [approvalId, studio, draft.caption, slides[0], slides]);
  await db.query(`
    with track as (
      insert into workspace_autopilot_tracks (workspace_id, actor_id, name, cadence, timezone,
        posting_times, approval_mode, account_ids, profile_id, generation, is_active)
      values ($1, $2, 'Test track', 'daily', 'UTC', array['10:00'], 'manual',
        array['fixture-instagram'], 'fixture-profile', '{}', true) returning *
    )
    insert into workspace_autopilot_items (workspace_id, track_id, revision, scheduled_for, post_id, status)
      select workspace_id, id, revision, now(), $3, 'approved' from track
  `, [studio, owner, approvalId]);
  await assert.rejects(db.query(reorder, [approvalId, reordered]),
    { code: "23514", message: "Reject or pause this scheduled post before editing it." });
  console.log("PASS carousel migration, ordered reservation, and approved/sent draft protections");
} finally {
  await db.close();
}
