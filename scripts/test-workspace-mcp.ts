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
process.env.CREDENTIALS_ENCRYPTION_KEY = "7c".repeat(32);
const { createCredential, hashCredential } = await import("../server/lib/workspace-mcp.js");
const { encryptSecret } = await import("../server/lib/secret-crypto.js");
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
  create table public.user_zernio_settings (zernio_profile_id text, global_zernio_profile_id text);
  grant select, update on public.workspaces, public.workspace_members to service_role;
`);
for (const migration of ["20261209005000_workspace_posts.sql", "20261209006000_workspace_post_trash.sql",
  "20261209007000_workspace_zernio_settings.sql", "20261209009000_workspace_publications.sql", "20261209011000_workspace_autopilot.sql",
  "20261210000000_workspace_mcp.sql", "20261210001000_workspace_carousels.sql",
  "20261210002000_workspace_mcp_carousels.sql", "20261225000000_workspace_post_formats.sql",
  "20261225001000_workspace_mcp_publishing.sql", "20261230000100_workspace_publication_receipts.sql",
  "20261230000300_workspace_post_revisions.sql"]) {
  await db.exec(await readFile(new URL(`../supabase/migrations/${migration}`, import.meta.url), "utf8"));
}
await db.query("insert into auth.users(id) values ($1),($2)", [owner, viewer]);
await db.query("insert into workspaces values ($1,'SimulaGol','simulagol','company'),($2,'Other','other','company')", [company, other]);
await db.query("insert into workspace_members values ($1,$2,'creator'),($1,$3,'viewer'),($4,$2,'owner')", [company, owner, viewer, other]);
await db.query("insert into workspace_posts (id,workspace_id,created_by,caption) values ($1,$2,$3,'Private other draft')", [differentPost, other, owner]);

// Translate the Supabase HTTP calls used by this router into actual PostgreSQL
// statements. The test runs the migration and every permission/token RPC as
// service_role, while Supabase Auth and object storage use local fixtures.
const allowedTables = new Set(["mcp_clients", "mcp_authorizations", "mcp_connections", "workspace_members",
  "workspace_zernio_settings", "workspace_post_publications", "workspace_posts"]);
const scalarFunctions = new Set(["mcp_decide_authorization", "mcp_exchange_token", "mcp_save_draft_v3", "reserve_workspace_mcp_publication"]);
const rpcFunctions = new Set([...scalarFunctions, "mcp_connection_actor", "mcp_list_posts_v2"]);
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
      const scalar = scalarFunctions.has(path);
      const response = await run(scalar ? `select ${path}(${args}) as value` : `select * from ${path}(${args})`);
      return Response.json(scalar ? response.rows[0]?.value : response.rows);
    }
    assert(allowedTables.has(path), path);
    const where = [...url.searchParams.entries()].filter(([key]) => !["select", "order"].includes(key)).map(([key, filter]) => {
      if (filter === "is.null") return `${path}.${identifier(key)} is null`;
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
    } else if (method === "PATCH") {
      query = `update ${path} set ${Object.entries(payload).map(([key, value]) => `${identifier(key)} = ${param(value)}`).join(",")}${filter} returning *`;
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

// Publishing goes through the real services, which build their own database
// client. Only the social provider is a fixture; every other address is refused.
type ProviderPost = { content?: string; mediaItems: unknown[]; platforms: unknown[]; externalId?: string; publishNow: boolean };
const http = globalThis.fetch;
const sent: ProviderPost[] = [];
let providerReply: "accept" | "refuse" | "lose" = "accept";
let providerStatus = "pending";
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  if (url.hostname === "127.0.0.1") return http(input, init);
  const body = request.method === "GET" ? undefined : await request.text();
  if (url.hostname === "supabase.test") return sqlFetch(url.href, { method: request.method, headers: request.headers, body });
  assert.equal(url.origin, "https://zernio.com");
  assert.equal(request.headers.get("authorization"), "Bearer company-provider-key");
  if (url.pathname === "/api/v1/accounts") {
    return Response.json({ accounts: [
      { _id: "company-instagram", platform: "instagram", displayName: "SimulaGol", profileId: "company-profile" },
      { _id: "company-facebook", platform: "facebook", displayName: "SimulaGol page", profileId: "company-profile" },
      { _id: "company-tiktok", platform: "tiktok", displayName: "SimulaGol videos", profileId: "company-profile" },
      { _id: "company-other", platform: "linkedin", displayName: "Not supported", profileId: "company-profile" },
      { _id: "other-instagram", platform: "instagram", displayName: "Other", profileId: "other-profile" },
    ] });
  }
  if (request.method === "POST") {
    assert.equal(url.pathname, "/api/v1/posts");
    if (providerReply === "refuse") return Response.json({ message: "Video too long" }, { status: 400 });
    sent.push(JSON.parse(body!));
    if (providerReply === "lose") throw new DOMException("Reply lost", "AbortError");
    return Response.json({ post: { _id: `provider-${sent.length}`, status: "pending" } });
  }
  const externalId = url.searchParams.get("externalId");
  if (externalId) return Response.json({ posts: [{ _id: "provider-recovered", externalId, status: providerStatus }] });
  return Response.json({ post: { _id: url.pathname.split("/").at(-1), status: providerStatus } });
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
    assert.equal(expiresIn, contentType === "video/mp4" ? 900 : 120);
    return { key, uploadUrl: "https://storage.example.test/signed", headers: { "Content-Type": contentType },
      publicUrl: contentType === "video/mp4" ? "https://cdn.example.test/signed-video.mp4" : "https://cdn.example.test/signed-artwork.png", expiresIn };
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
async function consent(client_id: string, redirect_uri: string, actor: string, canWrite: boolean, canPublish?: boolean) {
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
  const approval = await (await request(path, json({ decision: "approve", workspace_id: company, can_write: canWrite, can_publish: canPublish }, actor))).json();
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
  assert.deepEqual((await oauthClient.listTools()).tools.map(tool => tool.name).sort(), ["get_workspace", "list_posts", "save_draft", "upload_artwork", "upload_video"]);
  assert.equal((await oauthClient.callTool({ name: "publish_post", arguments: { post_id: randomUUID(), account_ids: ["company-instagram"] } })).isError, true);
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
  assert.equal(hermes.expires_at, null);
  const listed = await (await request(connections, { headers: { Authorization: `Bearer ${owner}` } })).json();
  assert.deepEqual(listed.connections.map((item: { label: string }) => item.label), ["Hermes"]);
  assert(!JSON.stringify(listed).includes(hermes.key));
  assert.equal(listed.connections[0].expires_at, null);

  // Keys made under the old 180-day rule: SimulaGol's live publishing ones stop expiring. An expired one stays dead; a draft-only one and another company's keep their date.
  const dated = async (workspace: string, label: string, expires: string, publish = true) => {
    const key = `xar_key_${createCredential()}`;
    await db.query(`insert into mcp_connections (label,resource,scope,user_id,workspace_id,can_write,can_publish,access_hash,access_expires_at,expires_at)
      select $1,resource,scope,$2::uuid,$3::uuid,false,$7::boolean,$4,$5::timestamptz,$5::timestamptz from mcp_connections where access_hash = $6`,
      [label, owner, workspace, hashCredential(key), expires, hashCredential(hermes.key), publish]);
    return key;
  };
  const soon = new Date(Date.now() + 86_400_000).toISOString();
  const [old, dead] = [await dated(company, "Old", soon), await dated(company, "Dead", "2026-01-01T00:00:00Z"), await dated(other, "Elsewhere", soon)];
  await dated(company, "Replaced", soon, false);
  await db.exec(await readFile(new URL("../supabase/migrations/20261225002000_simulagol_lasting_keys.sql", import.meta.url), "utf8"));
  const ends = await db.query("select label, expires_at = 'infinity' and access_expires_at = 'infinity' as forever from mcp_connections where label in ('Old','Dead','Elsewhere','Replaced') order by label");
  assert.deepEqual(ends.rows, [{ label: "Dead", forever: false }, { label: "Elsewhere", forever: false }, { label: "Old", forever: true }, { label: "Replaced", forever: false }]);
  const oldClient = await clientFor(old);
  assert.equal(structured(await oldClient.callTool({ name: "get_workspace" })).id, company);
  await oldClient.close();
  await request("/api/mcp", { headers: { Authorization: `Bearer ${dead}` } }, 401);
  await db.query("delete from mcp_connections where label in ('Old','Dead','Elsewhere','Replaced')");
  const hermesClient = await clientFor(hermes.key);
  assert.equal(structured(await hermesClient.callTool({ name: "get_workspace" })).can_write, true);
  assert.equal(structured(await hermesClient.callTool({ name: "get_workspace" })).can_publish, false);

  // A key that existed before the grant, or was created without it, cannot publish.
  await request(`${connections}/key`, json({ label: "Publisher", can_write: true, can_publish: true }, viewer), 403);
  const publishKey = await (await request(`${connections}/key`, json({ label: "Publisher", can_write: true, can_publish: true }, owner), 201)).json();
  const publisher = await clientFor(publishKey.key);
  const publishTools = ["check_publication", "get_workspace", "list_posts", "list_publish_targets", "publish_post", "save_draft", "upload_artwork", "upload_video"];
  assert.deepEqual((await publisher.listTools()).tools.map(tool => tool.name).sort(), publishTools);
  const call = (name: string, args: Record<string, unknown> = {}) => publisher.callTool({ name, arguments: args });
  assert.deepEqual(structured(await call("list_publish_targets")).accounts, []);
  await db.query("insert into workspace_zernio_settings values ($1,$2,'company-profile','SimulaGol')", [company, encryptSecret("company-provider-key")]);
  assert.deepEqual((structured(await call("list_publish_targets")).accounts as { id: string }[]).map(account => account.id), ["company-instagram", "company-facebook", "company-tiktok"]);

  const video = structured(await call("upload_video", { content_type: "video/mp4", content_length: 512 }));
  assert.equal(video.video_url, "https://cdn.example.test/signed-video.mp4");
  assert.equal((await call("upload_video", { content_type: "video/mp4", content_length: 301 * 1024 * 1024 })).isError, true);
  const cover = "https://cdn.example.test/cover.png";
  const both = ["company-instagram", "company-facebook"];
  const save = async (fields: Record<string, unknown>) => {
    const id = randomUUID();
    const input = { id, action: "create", caption: "Goal of the week", image_url: null, ...fields };
    const saved = structured(await call("save_draft", input));
    assert.deepEqual(structured(await call("save_draft", input)), saved);
    return id;
  };
  for (const invalid of [
    { format: "feed", video_url: video.video_url }, { video_url: video.video_url },
    { format: "story", image_url: cover, video_url: video.video_url },
    { format: "reel", image_url: slides[0], image_urls: slides, video_url: video.video_url },
  ]) {
    assert.equal((await call("save_draft", { id: randomUUID(), action: "create", caption: "Invalid", image_url: null, ...invalid })).isError, true);
  }

  // Every format reaches the provider once, in the shape each network expects.
  const instagram = { platform: "instagram", accountId: "company-instagram" };
  const facebook = { platform: "facebook", accountId: "company-facebook" };
  const story = { contentType: "story" };
  const videoItem = [{ type: "video", url: video.video_url }];
  const imageItem = [{ type: "image", url: cover }];
  for (const { fields, expected } of [
    { fields: { image_url: cover }, expected: { content: "Goal of the week", mediaItems: imageItem, platforms: [instagram, facebook] } },
    { fields: { format: "story", image_url: cover }, expected: { mediaItems: imageItem,
      platforms: [{ ...instagram, platformSpecificData: story }, { ...facebook, platformSpecificData: story }] } },
    { fields: { format: "story", video_url: video.video_url }, expected: { mediaItems: videoItem,
      platforms: [{ ...instagram, platformSpecificData: story }, { ...facebook, platformSpecificData: story }] } },
    { fields: { format: "reel", video_url: video.video_url }, expected: { content: "Goal of the week", mediaItems: videoItem,
      platforms: [instagram, { ...facebook, platformSpecificData: { contentType: "reel" } }] } },
    { fields: { format: "reel", image_url: cover, video_url: video.video_url }, expected: { content: "Goal of the week", mediaItems: videoItem,
      platforms: [{ ...instagram, platformSpecificData: { instagramThumbnail: cover } }, { ...facebook, platformSpecificData: { contentType: "reel" } }] } },
  ]) {
    const id = await save(fields);
    const before = sent.length;
    assert.equal((await call("publish_post", { post_id: id, account_ids: ["other-instagram"] })).isError, true);
    assert.equal(sent.length, before);
    assert.deepEqual(structured(await call("publish_post", { post_id: id, account_ids: both })), { post_id: id, status: "submitted" });
    assert.deepEqual(structured(await call("publish_post", { post_id: id, account_ids: both })), { post_id: id, status: "submitted" });
    assert.equal(sent.length, before + 1);
    const { externalId, ...payload } = sent.at(-1)!;
    assert.deepEqual(payload, { ...expected, publishNow: true });
    assert.match(externalId ?? "", /^[0-9a-f-]{36}$/);
    assert.equal((await call("save_draft", { id, action: "update", caption: "Changed", image_url: null })).isError, true);
    assert.equal((await call("save_draft", { id, action: "update", caption: "Goal of the week", ...fields, image_url: null, format: "story", video_url: "https://cdn.example.test/other.mp4" })).isError, true);
    providerStatus = "published";
    assert.equal(structured(await call("check_publication", { post_id: id })).status, "published");
    providerStatus = "pending";
  }

  // TikTok takes a reel with its cover and a photo post, always with its settings stated, and never a story.
  const settings = { privacyLevel: "PUBLIC_TO_EVERYONE", allowComment: true, contentPreviewConfirmed: true, expressConsentGiven: true };
  const forVideo = { ...settings, allowDuet: true, allowStitch: true };
  for (const { fields, expected } of [
    { fields: { image_url: cover }, expected: settings },
    { fields: { format: "reel", video_url: video.video_url }, expected: forVideo },
    { fields: { format: "reel", image_url: cover, video_url: video.video_url }, expected: { ...forVideo, videoCoverImageUrl: cover } },
  ]) {
    const id = await save(fields);
    assert.deepEqual(structured(await call("publish_post", { post_id: id, account_ids: ["company-tiktok"] })), { post_id: id, status: "submitted" });
    const { platforms, content } = sent.at(-1)!;
    assert.deepEqual({ platforms, content }, { content: "Goal of the week",
      platforms: [{ platform: "tiktok", accountId: "company-tiktok", platformSpecificData: expected }] });
  }
  const storyForTiktok = await save({ format: "story", video_url: video.video_url }), beforeStory = sent.length;
  assert.equal((await call("publish_post", { post_id: storyForTiktok, account_ids: ["company-instagram", "company-tiktok"] })).isError, true);
  assert.equal(sent.length, beforeStory);
  assert.deepEqual(structured(await call("publish_post", { post_id: storyForTiktok, account_ids: ["company-instagram"] })), { post_id: storyForTiktok, status: "submitted" });

  // An update can change the format, and keeps it when the field is omitted.
  const changing = await save({ image_url: cover });
  const update = (fields: Record<string, unknown>) => call("save_draft", { id: changing, action: "update", caption: "Edited", image_url: null, ...fields });
  assert.equal(structured(await update({ format: "reel", video_url: video.video_url })).format, "reel");
  assert.equal((await update({ format: "feed" })).isError, true);
  assert.deepEqual([structured(await update({ image_url: cover }))].map(row => [row.format, row.video_url, row.image_url]), [["reel", video.video_url, cover]]);

  // Nothing is sent without media, for another company, after a refusal, or twice after a lost reply.
  const attempts = sent.length;
  assert.equal((await call("publish_post", { post_id: await save({ format: "reel", image_url: cover }), account_ids: both })).isError, true);
  assert.equal((await call("publish_post", { post_id: differentPost, account_ids: both })).isError, true);
  assert.equal((await call("check_publication", { post_id: changing })).isError, true);
  assert.equal(sent.length, attempts);
  const refused = await save({ format: "reel", video_url: video.video_url });
  providerReply = "refuse";
  assert.equal(structured(await call("publish_post", { post_id: refused, account_ids: both })).status, "failed");
  providerReply = "lose";
  const lost = await save({ format: "reel", video_url: video.video_url });
  assert.equal(structured(await call("publish_post", { post_id: lost, account_ids: both })).status, "submitted");
  assert.equal(structured(await call("publish_post", { post_id: lost, account_ids: both })).status, "submitted");
  assert.equal(sent.length, attempts + 1);
  providerReply = "accept";

  // The database itself refuses a reservation once the grant is gone.
  const pendingPost = await save({ image_url: cover });
  const reserve = (hash: string) => db.query<{ reservation: unknown }>(
    "select reserve_workspace_mcp_publication($1,$2,$3,'company-profile',$4,$5) as reservation", [company, owner, pendingPost, hash, resource]);
  assert.equal((await reserve(hashCredential(hermes.key))).rows[0].reservation, null);
  await db.query("update workspace_members set role = 'viewer' where workspace_id = $1 and user_id = $2", [company, owner]);
  assert.deepEqual((await publisher.listTools()).tools.map(tool => tool.name).sort(), ["get_workspace", "list_posts"]);
  assert.equal((await reserve(hashCredential(publishKey.key))).rows[0].reservation, null);
  await db.query("update workspace_members set role = 'creator' where workspace_id = $1 and user_id = $2", [company, owner]);
  const withPublisher = await (await request(connections, { headers: { Authorization: `Bearer ${owner}` } })).json();
  const publisherRow = withPublisher.connections.find((item: { label: string }) => item.label === "Publisher");
  assert.equal(publisherRow.can_publish, true);
  await request(`${connections}/${publisherRow.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${owner}` } }, 204);
  assert.equal((await reserve(hashCredential(publishKey.key))).rows[0].reservation, null);
  await publisher.close();

  // The consent screen carries the same separate grant through the token exchange.
  const publishGrant = await consent(dcr.client_id, callback, owner, false, true);
  const publishToken = await (await tokenRequest(publishGrant)).json();
  const oauthPublisher = await clientFor(publishToken.access_token);
  assert.deepEqual((await oauthPublisher.listTools()).tools.map(tool => tool.name).sort(), ["check_publication", "get_workspace", "list_posts", "list_publish_targets", "publish_post"]);
  await oauthPublisher.close();
  await request(`${oauth}/revoke`, { method: "POST", body: new URLSearchParams({ client_id: publishGrant.client_id, token: publishToken.refresh_token }) });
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
  console.log("Workspace MCP: OAuth discovery, Claude DCR, Codex metadata, PKCE, refresh/replay, Hermes key, workspace isolation, artwork, draft retry, carousel edits, and separately granted feed, story and reel publishing passed.");
} finally {
  globalThis.fetch = http;
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  await db.close();
}
