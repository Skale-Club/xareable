import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createClient, type User } from "@supabase/supabase-js";
import express, { type ErrorRequestHandler } from "express";
import sharp from "sharp";
import { mcpBodyLimits } from "../server/middleware/mcp-body.middleware.js";
process.env.SUPABASE_URL = "http://supabase.test";
process.env.SUPABASE_ANON_KEY = "test-supabase-anon";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-supabase-service";
const { createCredential, hashCredential } = await import("../server/lib/workspace-mcp.js");
const { createWorkspaceMcpRouter } = await import("../server/routes/workspace-mcp.routes.js");

const db = new PGlite();
const company = randomUUID();
const other = randomUUID();
const owner = randomUUID();
const viewer = randomUUID();
const differentPost = randomUUID();

await db.exec(`
  create role service_role bypassrls;
  create role authenticated;
  create role anon;
  create schema auth;
  create table auth.users (id uuid primary key, deleted_at timestamptz, banned_until timestamptz);
  create function auth.uid() returns uuid language sql as $$ select null::uuid $$;
  create table public.workspaces (id uuid primary key, name text, slug text, kind text);
  create table public.workspace_members (workspace_id uuid references public.workspaces, user_id uuid references auth.users, role text, primary key (workspace_id, user_id));
  grant select, update on public.workspaces, public.workspace_members to service_role;
`);
for (const migration of ["20261209005000_workspace_posts.sql", "20261209006000_workspace_post_trash.sql",
  "20261209009000_workspace_publications.sql", "20261209011000_workspace_autopilot.sql",
  "20261210000000_workspace_mcp.sql", "20261210001000_workspace_carousels.sql",
  "20261210002000_workspace_mcp_carousels.sql"]) {
  await db.exec(await readFile(new URL(`../supabase/migrations/${migration}`, import.meta.url), "utf8"));
}
await db.query("insert into auth.users(id) values ($1),($2)", [owner, viewer]);
await db.query("insert into workspaces values ($1,'SimulaGol','simulagol','company'),($2,'Other','other','company')", [company, other]);
await db.query("insert into workspace_members values ($1,$2,'creator'),($1,$3,'viewer'),($4,$2,'owner')", [company, owner, viewer, other]);
await db.query("insert into workspace_posts (id,workspace_id,created_by,caption) values ($1,$2,$3,'Private other draft')", [differentPost, other, owner]);

// Translate the Supabase HTTP calls used by this router into actual PostgreSQL
// statements. The test runs the migration and every permission/token RPC as
// service_role, while Supabase Auth and object storage use local fixtures.
const allowedTables = new Set(["mcp_clients", "mcp_authorizations", "mcp_connections", "workspace_members"]);
const rpcFunctions = new Set(["mcp_decide_authorization", "mcp_exchange_token", "mcp_connection_actor", "mcp_list_posts_v2", "mcp_save_draft_v2"]);
const identifier = (value: string) => {
  assert.match(value, /^[a-z_]+$/);
  return value;
};
const sqlFetch: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  const method = init?.method ?? "GET";
  const payload: Record<string, unknown> = init?.body ? JSON.parse(String(init.body)) : {};
  const parameters: unknown[] = [];
  const param = (value: unknown) => `$${parameters.push(value)}`;
  const path = url.pathname.split("/").at(-1)!;
  const run = (sql: string) => db.transaction(async tx => {
    await tx.exec("set local role service_role");
    return tx.query<Record<string, unknown>>(sql, parameters);
  });
  try {
    if (url.pathname.includes("/rpc/")) {
      assert(rpcFunctions.has(path), path);
      const args = Object.entries(payload).map(([key, value]) => `${identifier(key)} => ${param(value)}`).join(",");
      const scalar = ["mcp_decide_authorization", "mcp_exchange_token", "mcp_save_draft_v2"].includes(path);
      const response = await run(scalar ? `select ${path}(${args}) as value` : `select * from ${path}(${args})`);
      return Response.json(scalar ? response.rows[0]?.value : response.rows);
    }
    assert(allowedTables.has(path), path);
    const where = [...url.searchParams.entries()].filter(([key]) => !["select", "order"].includes(key)).map(([key, filter]) => {
      const split = filter.indexOf(".");
      const operator = { eq: "=", gt: ">" }[filter.slice(0, split)];
      assert(operator, filter);
      const field = key === "workspace.kind" ? "w.kind" : `${path}.${identifier(key)}`;
      return `${field} ${operator} ${param(filter.slice(split + 1))}`;
    });
    const filter = where.length ? ` where ${where.join(" and ")}` : "";
    let query: string;
    if (method === "POST") {
      const columns = Object.keys(payload).map(identifier).join(",");
      const values = Object.values(payload).map(param).join(",");
      query = `insert into ${path} (${columns}) values (${values}) returning *`;
    } else if (method === "DELETE") {
      query = `delete from ${path}${filter} returning *`;
    } else if (path === "workspace_members") {
      query = `select role,jsonb_build_object('id',w.id,'name',w.name) as workspace from workspace_members join workspaces w on w.id = workspace_id${filter}`;
    } else if (url.searchParams.get("select")?.includes("client:mcp_clients")) {
      query = `select redirect_uri,jsonb_build_object('name',c.name) as client from mcp_authorizations join mcp_clients c on c.id = client_id${filter}`;
    } else {
      query = `select * from ${path}${filter}`;
    }
    const result = await run(query);
    const headers = new Headers(init?.headers);
    if (headers.get("accept")?.includes("application/vnd.pgrst.object+json")) return Response.json(result.rows[0] ?? null);
    if (method !== "GET" && !headers.get("prefer")?.includes("return=representation")) return new Response(null, { status: 204 });
    return Response.json(result.rows);
  } catch (failure) {
    const error = failure as Error & { code?: string };
    if (!error.code) throw error;
    return Response.json({ code: error.code, message: error.message }, { status: 400 });
  }
};

const admin = () => createClient("http://supabase.test", "test-only", {
  global: { fetch: sqlFetch }, auth: { persistSession: false, autoRefreshToken: false },
});
const app = express();
const server = app.listen(0, "127.0.0.1");
await new Promise<void>(resolve => server.once("listening", resolve));
const address = server.address();
assert(address && typeof address === "object");
const origin = `http://127.0.0.1:${address.port}`;
const resource = `${origin}/api/mcp`;
const storageKeys: string[] = [];
app.use(mcpBodyLimits, createWorkspaceMcpRouter({
  origin, admin,
  verifyUser: async req => {
    const id = req.get("authorization")?.slice(7);
    return id === owner || id === viewer ? { id } as User : null;
  },
  store: async ({ key }) => {
    storageKeys.push(key);
    return "https://cdn.example.test/artwork.png";
  },
  prepare: async ({ contentType, contentLength, key, expiresIn }) => {
    assert(key.startsWith(`workspaces/${company}/posts/`));
    assert.equal(contentLength, 512);
    assert.equal(contentType, "image/png");
    assert.equal(expiresIn, 120);
    return { key, uploadUrl: "https://storage.example.test/signed", headers: { "Content-Type": contentType },
      publicUrl: "https://cdn.example.test/signed-artwork.png", expiresIn };
  },
}));
const bodyError: ErrorRequestHandler = (error, _req, res, next) => {
  if (error.status === 413) return res.status(413).end();
  next(error);
};
app.use(bodyError);

async function request(path: string, options: RequestInit = {}, status = 200) {
  const response = await fetch(`${origin}${path}`, { ...options, redirect: "manual" });
  assert.equal(response.status, status, `${path}: ${response.status}${response.status === status ? "" : ` ${await response.text()}`}`);
  return response;
}
const json = (body: unknown, token?: string): RequestInit => ({ method: "POST", body: JSON.stringify(body),
  headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
});
const oauth = "/api/mcp/oauth";
const tokenRequest = (fields: Record<string, string>, status = 200) => request(`${oauth}/token`, { method: "POST", body: new URLSearchParams(fields) }, status);
async function consent(client_id: string, redirect_uri: string, actor: string, canWrite: boolean) {
  const code_verifier = createCredential();
  const parameters = new URLSearchParams({ client_id, redirect_uri, resource, response_type: "code", state: "original-state",
    scope: "workspace:drafts offline_access", code_challenge: hashCredential(code_verifier), code_challenge_method: "S256",
  });
  const redirect = (await request(`${oauth}/authorize?${parameters}`, {}, 302)).headers.get("location")!;
  const id = new URL(redirect).searchParams.get("request");
  assert(id);
  const path = `${oauth}/consent/${id}`;
  const preview = await (await request(path, { headers: { Authorization: `Bearer ${actor}` } })).json();
  assert(preview.workspaces.some((item: { id: string }) => item.id === company));
  await request(path, json({ decision: "approve", workspace_id: randomUUID(), can_write: true }, actor), 403);
  const approval = await (await request(path, json({ decision: "approve", workspace_id: company, can_write: canWrite }, actor))).json();
  const callback = new URL(approval.redirect_url);
  assert.equal(callback.searchParams.get("state"), "original-state");
  assert.equal(callback.searchParams.get("iss"), origin);
  const code = callback.searchParams.get("code");
  assert(code);
  return { grant_type: "authorization_code", client_id, redirect_uri, resource, code_verifier, code };
}
async function clientFor(token: string) {
  const client = new Client({ name: "workspace-mcp-test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(resource), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  return client;
}

function structured(result: Record<string, unknown>) {
  assert(result.structuredContent && typeof result.structuredContent === "object");
  return result.structuredContent as Record<string, unknown>;
}

try {
  const authentication = await request("/api/mcp", {}, 401);
  assert.match(authentication.headers.get("www-authenticate")!, /oauth-protected-resource\/api\/mcp/);
  assert.equal((await (await request("/.well-known/oauth-protected-resource/api/mcp")).json()).resource, resource);
  assert.equal((await (await request("/.well-known/oauth-authorization-server")).json()).registration_endpoint, `${origin}${oauth}/register`);
  await request("/api/mcp", { headers: { Origin: "https://other.example" } }, 403);
  await request(`${oauth}/register`, json({ redirect_uris: ["https://claude.ai.evil.invalid/api/mcp/auth_callback"] }), 400);
  const oversized = await fetch(`${origin}${oauth}/register`, json({ client_name: "x".repeat(17_000) }));
  assert.equal(oversized.status, 413);

  const callback = "https://claude.ai/api/mcp/auth_callback";
  const dcr = await (await request(`${oauth}/register`, json({ client_name: "Claude", redirect_uris: [callback] }), 201)).json();
  const grant = await consent(dcr.client_id, callback, owner, true);
  await tokenRequest({ ...grant, code_verifier: createCredential() }, 400);
  await tokenRequest({ ...grant, resource: `${origin}/other` }, 400);
  const token = await (await tokenRequest(grant)).json();
  await tokenRequest(grant, 400);

  const oauthClient = await clientFor(token.access_token);
  assert.deepEqual((await oauthClient.listTools()).tools.map(tool => tool.name).sort(), ["get_workspace", "list_posts", "save_draft", "upload_artwork"]);
  assert.equal(structured(await oauthClient.callTool({ name: "get_workspace" })).id, company);
  const invalid = await oauthClient.callTool({ name: "upload_artwork", arguments: { content_type: "image/png", data: "aGVsbG8=" } });
  assert.equal(invalid.isError, true);
  const signedUpload = structured(await oauthClient.callTool({ name: "upload_artwork", arguments: { content_type: "image/png", content_length: 512 } }));
  assert.equal(signedUpload.upload_url, "https://storage.example.test/signed");
  const bytes = await sharp({ create: { width: 2, height: 2, channels: 3, background: "#fd91bd" } }).png().toBuffer();
  const image = await oauthClient.callTool({ name: "upload_artwork", arguments: { content_type: "image/png", data: bytes.toString("base64") } });
  assert.equal(storageKeys.length, 1);
  assert(storageKeys[0].startsWith(`workspaces/${company}/posts/`));
  const draft = { id: randomUUID(), action: "create", caption: "Company draft", image_url: structured(image).image_url };
  assert.equal(structured(await oauthClient.callTool({ name: "save_draft", arguments: draft })).id, draft.id);
  assert.equal(structured(await oauthClient.callTool({ name: "save_draft", arguments: draft })).id, draft.id);
  assert.equal((await oauthClient.callTool({ name: "save_draft", arguments: { ...draft, id: differentPost, action: "update" } })).isError, true);
  const slides = Array.from({ length: 6 }, (_, index) => `https://cdn.example.test/slide-${index + 1}.png`);
  const carousel = { id: randomUUID(), action: "create", caption: "Company carousel", image_url: slides[0], image_urls: slides };
  const saveDraft = (args: Record<string, unknown>) => oauthClient.callTool({ name: "save_draft", arguments: args });
  assert.equal((await saveDraft({ ...carousel, image_url: slides[1] })).isError, true);
  assert.deepEqual(structured(await saveDraft(carousel)).image_urls, slides);
  assert.deepEqual(structured(await saveDraft(carousel)).image_urls, slides);
  assert.equal((await saveDraft({ ...carousel, image_urls: [slides[0], ...slides.slice(1).reverse()] })).isError, true);
  const edit = { id: carousel.id, action: "update", caption: "Revised carousel", image_url: slides[0] };
  assert.deepEqual(structured(await saveDraft(edit)).image_urls, slides);
  assert.equal((await saveDraft({ ...edit, image_url: slides[1] })).isError, true);
  const posts = structured(await oauthClient.callTool({ name: "list_posts" })).posts as {
    id: string; image_urls: string[] | null;
  }[];
  assert.deepEqual(new Set(posts.map(post => post.id)), new Set([draft.id, carousel.id]));
  assert.deepEqual(posts.find(post => post.id === carousel.id)?.image_urls, slides);
  assert.equal(posts.find(post => post.id === draft.id)?.image_urls, null);
  assert.equal(structured(await saveDraft({ ...edit, image_urls: null })).image_urls, null);
  await oauthClient.close();

  const refresh = { grant_type: "refresh_token", client_id: grant.client_id, refresh_token: token.refresh_token };
  const rotated = await (await tokenRequest(refresh)).json();
  await request("/api/mcp", { headers: { Authorization: `Bearer ${token.access_token}` } }, 401);
  await tokenRequest(refresh, 400);
  await request("/api/mcp", { headers: { Authorization: `Bearer ${rotated.access_token}` } }, 401);

  const codexGrant = await consent("https://chatgpt.com/oauth/codex/client.json", "http://127.0.0.1:36495/callback", viewer, false);
  const codex = await (await tokenRequest(codexGrant)).json();
  const readOnly = await clientFor(codex.access_token);
  assert.deepEqual((await readOnly.listTools()).tools.map(tool => tool.name).sort(), ["get_workspace", "list_posts"]);
  await readOnly.close();
  await request(`${oauth}/revoke`, { method: "POST", body: new URLSearchParams({ client_id: codexGrant.client_id, token: codex.refresh_token }) });
  await request("/api/mcp", { headers: { Authorization: `Bearer ${codex.access_token}` } }, 401);

  const confidential = await (await request(`${oauth}/register`, json({ client_name: "Confidential client", redirect_uris: [callback],
    token_endpoint_auth_method: "client_secret_basic" }), 201)).json();
  const privateGrant = await consent(confidential.client_id, callback, owner, false);
  await tokenRequest(privateGrant, 401);
  const { client_id, ...privateFields } = privateGrant;
  const basic = Buffer.from(`${client_id}:${confidential.client_secret}`).toString("base64");
  const privateToken = await (await request(`${oauth}/token`, { method: "POST", body: new URLSearchParams(privateFields),
    headers: { Authorization: `Basic ${basic}` } })).json();
  assert.match(privateToken.access_token, /^xar_at_/);
  await db.query("update mcp_connections set access_expires_at = now() where access_hash = $1", [hashCredential(privateToken.access_token)]);
  await request("/api/mcp", { headers: { Authorization: `Bearer ${privateToken.access_token}` } }, 401);
  await request(`${oauth}/revoke`, { method: "POST", body: new URLSearchParams({ token: privateToken.refresh_token }), headers: { Authorization: `Basic ${basic}` } });

  const connections = `/api/mcp/connections/${company}`;
  await request(`${connections}/key`, json({ label: "Hermes", can_write: true }, viewer), 403);
  const hermes = await (await request(`${connections}/key`, json({ label: "Hermes", can_write: true }, owner), 201)).json();
  assert(Date.parse(hermes.expires_at) - Date.now() > 179 * 86_400_000);
  const listed = await (await request(connections, { headers: { Authorization: `Bearer ${owner}` } })).json();
  assert.deepEqual(listed.connections.map((item: { label: string }) => item.label), ["Hermes"]);
  assert(!JSON.stringify(listed).includes(hermes.key));
  const hermesClient = await clientFor(hermes.key);
  assert.equal(structured(await hermesClient.callTool({ name: "get_workspace" })).can_write, true);
  await db.query("update workspace_members set role = 'viewer' where workspace_id = $1 and user_id = $2", [company, owner]);
  assert.deepEqual((await hermesClient.listTools()).tools.map(tool => tool.name).sort(), ["get_workspace", "list_posts"]);
  await request(`${connections}/${listed.connections[0].id}`, { method: "DELETE", headers: { Authorization: `Bearer ${viewer}` } }, 204);
  assert.equal(structured(await hermesClient.callTool({ name: "get_workspace" })).id, company);
  const spare = await (await request(`${connections}/key`, json({ label: "Spare", can_write: false }, owner), 201)).json();
  const inventory = await (await request(connections, { headers: { Authorization: `Bearer ${owner}` } })).json();
  const spareId = inventory.connections.find((item: { label: string }) => item.label === "Spare").id;
  await request(`${connections}/${spareId}`, { method: "DELETE", headers: { Authorization: `Bearer ${owner}` } }, 204);
  await request("/api/mcp", { headers: { Authorization: `Bearer ${spare.key}` } }, 401);
  await db.query("delete from workspace_members where workspace_id = $1 and user_id = $2", [company, owner]);
  await request("/api/mcp", { headers: { Authorization: `Bearer ${hermes.key}` } }, 401);
  await hermesClient.close();
  await assert.rejects(db.transaction(async tx => {
    await tx.exec("set local role authenticated");
    await tx.query("select * from public.mcp_connections");
  }), /permission denied/);
  await assert.rejects(db.transaction(async tx => {
    await tx.exec("set local role authenticated");
    await tx.query("select * from public.mcp_list_posts_v2('hash', 'resource', null, null)");
  }), /permission denied/);
  console.log("Workspace MCP: OAuth discovery, Claude DCR, Codex metadata, PKCE, refresh/replay, Hermes key, workspace isolation, artwork, draft retry and carousel edits passed.");
} finally {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  await db.close();
}
