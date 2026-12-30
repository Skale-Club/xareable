import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";

const databaseOrigin = "https://workspace-zernio-fixture.invalid";
const company = "24a2eaee-4f3d-4d2a-9db0-24f9472d7894";
const other = "aa314c4c-4234-49cc-a757-752f4d01ce7e";
const owner = "30780215-5bc0-42b5-947e-5743884eb031";
const viewer = "4d8c6590-f9f6-4245-82ff-69ce70ef0313";
const fixtureKey = ["fixture", "company", "key"].join("-");
const profile = { id: "simula-profile", name: "SimulaGol" };
const postId = "4fd41c10-55f4-4695-8cd9-34d493904607";
const reservationId = "0ac98e09-5901-4086-8146-e475422e282d";
process.env.SUPABASE_URL = databaseOrigin;
process.env.SUPABASE_ANON_KEY = "fixture-anon";
process.env.SUPABASE_SERVICE_ROLE_KEY = "fixture-service";
process.env.CREDENTIALS_ENCRYPTION_KEY = "9a".repeat(32);
process.env.APP_URL = "https://workspace-app.invalid";

const http = globalThis.fetch;
let stored: { api_key_ciphertext: string; profile_id: string; profile_name: string } | null = null;
let providerCalls = 0;
let tiktokLogin = "https://business-api.tiktok.com/portal/auth?app_id=fixture";
let sends = 0;
let publication: Record<string, unknown> | null = null;
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  const bearer = request.headers.get("authorization");

  if (url.origin === "https://zernio.com") {
    providerCalls++;
    if (bearer !== "Bearer " + fixtureKey) return Response.json({ message: "Rejected" }, { status: 401 });
    if (url.pathname === "/api/v1/profiles") {
      return Response.json({ profiles: [{ _id: profile.id, name: profile.name }] });
    }
    if (url.pathname === "/api/v1/posts") {
      sends++;
      assert.equal(request.headers.get("x-request-id"), reservationId);
      assert.equal(request.headers.get("Idempotency-Key"), reservationId);
      assert.deepEqual(await request.json(), {
        content: "Company caption",
        mediaItems: [{ type: "image", url: "https://assets.invalid/post.png" }],
        externalId: reservationId,
        platforms: [{ platform: "instagram", accountId: "company-instagram" }],
        publishNow: true,
      });
      return Response.json({ post: { _id: "provider-post-1", status: "pending" } });
    }
    if (url.pathname === "/api/v1/posts/provider-post-1") {
      return Response.json({ post: { _id: "provider-post-1", status: "published" } });
    }
    assert.equal(url.searchParams.get("profileId"), profile.id);
    if (url.pathname === "/api/v1/accounts") {
      return Response.json({ accounts: [
        { _id: "company-instagram", platform: "instagram", displayName: "SimulaGol account", username: "simula.gol", profileId: { _id: profile.id } },
        { _id: "company-facebook", platform: "facebook", displayName: "SimulaGol page", isActive: false, profileId: profile.id },
        { _id: "personal-instagram", platform: "instagram", displayName: "Another account", profileId: "personal-profile" },
        { _id: "unknown-profile", platform: "instagram", displayName: "No profile" },
      ] });
    }
    assert.equal(url.searchParams.get("redirect_url"), "https://workspace-app.invalid/settings?tab=social");
    if (url.pathname === "/api/v1/connect/tiktok") return Response.json({ authUrl: tiktokLogin });
    assert.equal(url.pathname, "/api/v1/connect/instagram");
    return Response.json({ authUrl: "https://www.instagram.com/oauth/authorize?state=fixture" });
  }

  assert.equal(url.origin, databaseOrigin);
  const user = bearer === "Bearer viewer-session" ? viewer : owner;
  if (url.pathname === "/auth/v1/user") return Response.json({ id: user, email: "fixture@example.invalid" });
  if (url.pathname === "/rest/v1/profiles") return Response.json({ id: user, is_admin: false });
  if (url.pathname === "/rest/v1/rpc/workspace_post_role") {
    const args = await request.json();
    const role = args.target_workspace_id !== company ? null : user === viewer ? "viewer" : "owner";
    return Response.json(role);
  }
  assert.equal(bearer, "Bearer fixture-service");
  if (url.pathname === "/rest/v1/workspace_zernio_settings") {
    assert.equal(url.searchParams.get("workspace_id"), "eq." + company);
    return Response.json(stored);
  }
  if (url.pathname === "/rest/v1/workspace_post_publications") {
    if (request.method === "PATCH") {
      assert.equal(url.searchParams.get("id"), "eq." + reservationId);
      publication = { ...publication, ...await request.json() };
      if (url.searchParams.has("select")) return Response.json([{ id: reservationId }]);
      return new Response(null, { status: 204 });
    }
    assert.equal(url.searchParams.get("workspace_id"), "eq." + company);
    assert.equal(url.searchParams.get("post_id"), "eq." + postId);
    return Response.json(publication);
  }
  if (url.pathname === "/rest/v1/rpc/reserve_workspace_publication") {
    assert.deepEqual(await request.json(), { p_workspace_id: company, p_actor_id: owner, p_post_id: postId, p_profile_id: profile.id });
    if (publication) return Response.json({ reserved: false, status: publication.status });
    publication = { id: reservationId, status: "sending", profile_id: profile.id, workspace_id: company,
      created_at: new Date().toISOString(), receipt_check_attempts: 0, receipt_alerted_at: null };
    return Response.json({ reserved: true, id: reservationId, caption: "Company caption", image_url: "https://assets.invalid/post.png" });
  }
  assert.equal(url.pathname, "/rest/v1/rpc/save_workspace_zernio_settings");
  const inputRow = await request.json();
  assert.equal(inputRow.p_workspace_id, company);
  assert.equal(inputRow.p_actor_id, owner);
  if (inputRow.p_api_key_ciphertext === null) {
    stored = null;
  } else {
    assert.match(inputRow.p_api_key_ciphertext, /^enc:v1:/);
    assert.equal(inputRow.p_api_key_ciphertext.includes(fixtureKey), false);
    stored = {
      api_key_ciphertext: inputRow.p_api_key_ciphertext,
      profile_id: inputRow.p_profile_id,
      profile_name: inputRow.p_profile_name,
    };
  }
  return Response.json(true);
};

const { default: workspaceZernio } = await import("../server/routes/workspace-zernio.routes.js");
const { default: workspacePublications } = await import("../server/routes/workspace-publications.routes.js");
const app = express();
app.use(express.json(), workspaceZernio, workspacePublications);
const server = app.listen(0, "127.0.0.1");

try {
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/api/workspaces`;
  const endpoint = `${base}/${company}/zernio`;
  const request = (method: string, url: string, data?: unknown, token = "owner-session") => http(url, {
    method, headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
  });

  assert.equal((await http(endpoint)).status, 401);
  assert.equal((await request("GET", `${base}/${other}/zernio`)).status, 403);
  assert.equal((await request("POST", endpoint + "/profiles", { api_key: fixtureKey }, "viewer-session")).status, 403);
  assert.equal(providerCalls, 0);
  assert.equal((await request("POST", endpoint + "/profiles", { api_key: "invalid-fixture-key" })).status, 422);
  assert.deepEqual((await (await request("POST", endpoint + "/profiles", { api_key: fixtureKey })).json()).profiles, [profile]);
  assert.equal((await request("PUT", endpoint, { api_key: fixtureKey, profile_id: "other-profile" })).status, 422);
  const save = await request("PUT", endpoint, { api_key: fixtureKey, profile_id: profile.id });
  assert.equal(save.status, 200);
  assert.deepEqual(await save.json(), { profile, can_save: true });
  const status = await request("GET", endpoint);
  assert.equal(status.headers.get("cache-control"), "no-store");
  assert.deepEqual(await status.json(), { profile, can_save: true });
  const connected = await request("GET", endpoint + "/accounts");
  assert.deepEqual((await connected.json()).accounts, [
    { id: "company-instagram", platform: "instagram", name: "SimulaGol account", username: "simula.gol", active: true },
    { id: "company-facebook", platform: "facebook", name: "SimulaGol page", active: false },
  ]);
  assert.equal((await request("POST", endpoint + "/connect", { platform: "instagram" })).status, 200);
  assert.deepEqual(await (await request("POST", endpoint + "/connect", { platform: "tiktok" })).json(), { auth_url: tiktokLogin });
  tiktokLogin = "https://tiktok.com.example.invalid/portal/auth";
  assert.equal((await request("POST", endpoint + "/connect", { platform: "tiktok" })).status, 502);
  assert.equal((await request("POST", endpoint + "/connect", { platform: "unsupported" })).status, 400);
  const postsEndpoint = `${base}/${company}/posts`;
  const publish = postsEndpoint + "/" + postId + "/publish";
  assert.deepEqual(await (await request("GET", postsEndpoint + "/publish-targets")).json(), [
    { id: "company-instagram", platform: "instagram", name: "SimulaGol account" },
  ]);
  assert.equal((await request("POST", publish, { account_ids: ["company-instagram"] }, "viewer-session")).status, 403);
  assert.equal((await request("POST", `${base}/${other}/posts/${postId}/publish`, { account_ids: ["company-instagram"] })).status, 404);
  assert.equal((await request("POST", publish, { account_ids: ["personal-instagram"] })).status, 400);
  assert.equal(sends, 0);
  assert.deepEqual(await (await request("POST", publish, { account_ids: ["company-instagram"] })).json(), { status: "submitted" });
  assert.deepEqual(await (await request("POST", publish, { account_ids: ["company-instagram"] })).json(), { status: "submitted" });
  assert.deepEqual(await (await request("POST", postsEndpoint + "/" + postId + "/refresh-publication")).json(), { status: "published" });
  assert.equal(sends, 1);
  assert.equal((await request("DELETE", endpoint)).status, 200);
  assert.equal((await request("GET", endpoint + "/accounts")).status, 404);
  console.log("PASS company Zernio API: encrypted key, scoped accounts, guarded OAuth, and idempotent publication");
} finally {
  globalThis.fetch = http;
  await new Promise<void>((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
}
