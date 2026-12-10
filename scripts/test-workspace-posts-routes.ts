import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";
import { isKnownClientRoute } from "../server/frontend-routes.js";

for (const path of ["/dashboard", "/trash", "/autopilot", "/settings", "/workspace-settings", "/admin/workspaces"]) {
  assert.equal(isKnownClientRoute(path), true, `Direct navigation must serve the app for ${path}`);
}

const origin = "https://workspace-fixture.invalid";
const studio = "693b2bae-5552-44e0-8ae9-3ff839f00a37";
const post = "7df20a44-7846-4aff-8029-1e9a5c45c792";
const owner = "b59d58e6-11c4-431b-bade-46a4db5bf7b1";
const viewer = "89e81e7f-29c7-4f36-9d4f-31ee0c2dc904";
process.env.SUPABASE_URL = origin;
process.env.SUPABASE_ANON_KEY = "fixture-anon";
process.env.SUPABASE_SERVICE_ROLE_KEY = "fixture-service";

const http = globalThis.fetch;
let isTrashed = false;
const transitions: boolean[] = [];
const seenFilters: Array<string | null> = [];

globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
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

  assert.equal(url.pathname, "/rest/v1/workspace_posts");
  assert.equal(url.searchParams.get("workspace_id"), "eq." + studio);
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
  console.log("PASS workspace routes and company posts API");
} finally {
  globalThis.fetch = http;
  await new Promise<void>((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
}
