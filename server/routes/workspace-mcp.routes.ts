import { timingSafeEqual } from "node:crypto";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Router, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { isWorkspaceRole, roleCan } from "../../shared/workspace-permissions.js";
import { extractToken } from "../middleware/auth.middleware.js";
import { createAdminSupabase, createServerSupabase } from "../supabase.js";
import { presignPut, putObject } from "../lib/r2.js";
import {
  buildWorkspaceMcp, createCredential, hashCredential, MCP_KEY_EXPIRY, MCP_OPAQUE_CREDENTIAL,
  MCP_PATH, MCP_SCOPE, MCP_TOKEN_TTL, type McpActor,
} from "../lib/workspace-mcp.js";

const protectedMetadataPath = "/.well-known/oauth-protected-resource";
const issuerMetadataPath = "/.well-known/oauth-authorization-server";
const oauthPath = `${MCP_PATH}/oauth`;
const browserPath = `${MCP_PATH}/connections`;
const authMethods = z.enum(["none", "client_secret_basic", "client_secret_post"]);
const loopbackHosts = ["localhost", "127.0.0.1", "[::1]"];
const claudeCallback = "https://claude.ai/api/mcp/auth_callback";
const codeVerifier = z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/);
const ref = z.string().uuid();
const opaque = z.string().regex(MCP_OPAQUE_CREDENTIAL);
const metadataClientId = z.enum([
  "https://claude.ai/oauth/mcp-oauth-client-metadata",
  "https://claude.ai/oauth/claude-code-client-metadata",
  "https://chatgpt.com/oauth/codex/client.json",
]);
const clientId = z.union([opaque, metadataClientId]);
const oauthAccess = z.string().regex(/^xar_at_[a-zA-Z0-9_-]{43}$/);
const oauthRefresh = z.string().regex(/^xar_rt_[a-zA-Z0-9_-]{43}$/);
const apiKey = z.string().regex(/^xar_key_[a-zA-Z0-9_-]{43}$/);
const scopeSchema = z.string().max(150).optional().transform(value => [...new Set(value?.trim().split(/\s+/).filter(Boolean) || [])]);

type OAuthClient = { id: string; name: string; redirect_uris: string[]; auth_method: z.infer<typeof authMethods>; secret_hash: string | null };

function canonicalOrigin() {
  const configured = process.env.XAREABLE_MCP_ORIGIN || "https://xareable.com";
  const url = new URL(configured);
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash ||
    (url.protocol !== "https:" && !(url.protocol === "http:" && loopbackHosts.includes(url.hostname)))) {
    throw new Error("XAREABLE_MCP_ORIGIN must be an HTTPS origin or a loopback HTTP origin.");
  }
  return url.origin;
}

function isCallback(value: string) {
  if (value === claudeCallback) return true;
  try {
    const uri = new URL(value);
    return uri.protocol === "http:" && loopbackHosts.includes(uri.hostname) && !uri.username && !uri.password &&
      !uri.search && !uri.hash && /^\/(?:oauth\/)?callback(?:\/[a-zA-Z0-9_-]+)?$/.test(uri.pathname) && value === uri.href;
  } catch {
    return false;
  }
}

function registeredCallback(client: OAuthClient, value: string) {
  if (!isCallback(value)) return false;
  if (client.redirect_uris.includes(value)) return true;
  if (!metadataClientId.safeParse(client.id).success || value === claudeCallback) return false;
  const loopback = new URL(value);
  loopback.port = "";
  return client.redirect_uris.includes(loopback.href);
}

const registerSchema = z.object({
  client_name: z.string().trim().min(1).max(100).optional(),
  redirect_uris: z.array(z.string().max(512).refine(isCallback)).min(1).max(8),
  token_endpoint_auth_method: authMethods.default("none"),
  grant_types: z.array(z.enum(["authorization_code", "refresh_token"])).max(2).optional(),
  response_types: z.array(z.literal("code")).length(1).optional(),
});
const authorizeSchema = z.object({
  client_id: clientId, redirect_uri: z.string().max(512), response_type: z.literal("code"),
  resource: z.string().max(400).optional(),
  code_challenge_method: z.literal("S256"), code_challenge: opaque,
  state: z.string().max(1024).optional(), scope: scopeSchema,
});
const clientFields = {
  client_id: clientId.optional(), client_secret: opaque.optional(), resource: z.string().max(400).optional(),
};
const tokenSchema = z.discriminatedUnion("grant_type", [
  z.object({ ...clientFields, grant_type: z.literal("authorization_code"), code: opaque, redirect_uri: z.string().max(512), code_verifier: codeVerifier }),
  z.object({ ...clientFields, grant_type: z.literal("refresh_token"), refresh_token: oauthRefresh, scope: scopeSchema }),
]);
const decisionSchema = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("approve"), workspace_id: ref, can_write: z.boolean(), can_publish: z.boolean().default(false) }),
  z.object({ decision: z.literal("deny") }),
]);
const keySchema = z.object({ label: z.string().trim().min(1).max(100), can_write: z.boolean(), can_publish: z.boolean().default(false) }).strict();

function oauthError(res: Response, status: number, error: string) {
  return res.status(status).json({ error });
}

async function browserUser(req: Request) {
  const token = extractToken(req);
  if (!token) return null;
  const { data, error } = await createServerSupabase(token).auth.getUser(token);
  return error || !data.user ? null : data.user;
}

function getClientCredentials(req: Request, body: { client_id?: string; client_secret?: string }) {
  const header = req.get("authorization");
  if (!header) return { id: body.client_id, secret: body.client_secret, method: body.client_secret ? "client_secret_post" : "none" };
  if (body.client_id || body.client_secret || !/^Basic [A-Za-z0-9+/=]+$/i.test(header)) return null;
  const [id, secret, extra] = Buffer.from(header.slice(6), "base64").toString("utf8").split(":");
  if (extra !== undefined || !opaque.safeParse(id).success || !opaque.safeParse(secret).success) return null;
  return { id, secret, method: "client_secret_basic" };
}

function matchingClient(client: OAuthClient | null, credentials: ReturnType<typeof getClientCredentials>) {
  if (!client || !credentials || client.auth_method !== credentials.method) return false;
  if (client.auth_method === "none") return true;
  return !!client.secret_hash && !!credentials.secret && timingSafeEqual(Buffer.from(client.secret_hash), Buffer.from(hashCredential(credentials.secret)));
}

function redirectResult(redirectUri: string, values: Record<string, string | null>) {
  const url = new URL(redirectUri);
  for (const [name, value] of Object.entries(values)) if (value !== null) url.searchParams.set(name, value);
  return url.href;
}

export function createWorkspaceMcpRouter({
  origin = canonicalOrigin(), admin = createAdminSupabase, verifyUser = browserUser, store = putObject, prepare = presignPut,
} = {}) {
  const router = Router();
  const resource = `${origin}${MCP_PATH}`;
  const issuer = origin;
  const limited = rateLimit({ windowMs: 15 * 60_000, limit: 180, standardHeaders: "draft-7", legacyHeaders: false,
    validate: { xForwardedForHeader: false }, handler: (_req, res) => oauthError(res, 429, "temporarily_unavailable"),
  });
  function credentialsChallenge(res: Response, invalid = false) {
    const error = invalid ? ', error="invalid_token"' : "";
    return res.set("WWW-Authenticate", `Bearer resource_metadata="${issuer}${protectedMetadataPath}${MCP_PATH}", scope="${MCP_SCOPE}"${error}`)
      .status(401).json({ error: invalid ? "invalid_token" : "unauthorized" });
  }

  router.get([protectedMetadataPath, `${protectedMetadataPath}${MCP_PATH}`], (_req, res) => {
    res.set("Access-Control-Allow-Origin", "*").json({ resource, authorization_servers: [issuer], scopes_supported: [MCP_SCOPE], bearer_methods_supported: ["header"], resource_name: "Xareable" });
  });
  router.get(issuerMetadataPath, (_req, res) => {
    res.set("Access-Control-Allow-Origin", "*").json({ issuer, authorization_endpoint: `${issuer}${oauthPath}/authorize`,
      token_endpoint: `${issuer}${oauthPath}/token`, registration_endpoint: `${issuer}${oauthPath}/register`,
      revocation_endpoint: `${issuer}${oauthPath}/revoke`, scopes_supported: [MCP_SCOPE, "offline_access"],
      response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"],
      token_endpoint_auth_methods_supported: authMethods.options, revocation_endpoint_auth_methods_supported: authMethods.options,
      code_challenge_methods_supported: ["S256"], authorization_response_iss_parameter_supported: true,
      client_id_metadata_document_supported: true,
    });
  });

  router.use(MCP_PATH, (req, res, next) => {
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
    const suppliedOrigin = req.get("origin");
    if (suppliedOrigin && suppliedOrigin !== origin) return res.status(403).json({ error: "origin_forbidden" });
    next();
  });
  router.get("/mcp/authorize", (_req, res, next) => {
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow" });
    next();
  });

  router.post(`${oauthPath}/register`, limited, async (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) return oauthError(res, 400, "invalid_client_metadata");
    const { client_name, redirect_uris, token_endpoint_auth_method } = parsed.data;
    const id = createCredential();
    const secret = token_endpoint_auth_method === "none" ? null : createCredential();
    const name = client_name ?? "MCP client";
    const { error } = await admin().from("mcp_clients").insert({ id, name, redirect_uris,
      auth_method: token_endpoint_auth_method, secret_hash: secret && hashCredential(secret),
    });
    if (error) return oauthError(res, 503, "temporarily_unavailable");
    return res.status(201).json({ client_id: id, client_name: name, redirect_uris, token_endpoint_auth_method,
      grant_types: ["authorization_code", "refresh_token"], response_types: ["code"],
      ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
    });
  });

  router.get(`${oauthPath}/authorize`, limited, async (req, res) => {
    const parsed = authorizeSchema.safeParse(req.query);
    if (!parsed.success) return oauthError(res, 400, "invalid_request");
    const input = parsed.data;
    const db = admin();
    const { data: client, error } = await db.from("mcp_clients").select("id,redirect_uris").eq("id", input.client_id).maybeSingle<OAuthClient>();
    if (error) return oauthError(res, 503, "temporarily_unavailable");
    if (!client || !registeredCallback(client, input.redirect_uri)) return oauthError(res, 400, "invalid_request");
    if (input.resource !== undefined && input.resource !== resource) return oauthError(res, 400, "invalid_target");
    if (input.scope.some(scope => scope !== MCP_SCOPE && scope !== "offline_access")) return oauthError(res, 400, "invalid_scope");
    const scope = input.scope.includes("offline_access") ? `${MCP_SCOPE} offline_access` : MCP_SCOPE;
    const { data: pending, error: insertError } = await db.from("mcp_authorizations").insert({
      client_id: input.client_id, redirect_uri: input.redirect_uri, resource, scope,
      challenge: input.code_challenge, state: input.state ?? null,
    }).select("id").single();
    if (insertError || !pending) return oauthError(res, 503, "temporarily_unavailable");
    return res.redirect(302, `${issuer}/mcp/authorize?request=${pending.id}`);
  });

  router.get(`${oauthPath}/consent/:id`, async (req, res) => {
    const id = ref.safeParse(req.params.id);
    if (!id.success) return oauthError(res, 400, "invalid_request");
    const user = await verifyUser(req);
    if (!user) return oauthError(res, 401, "unauthorized");
    const db = admin();
    const [request, memberships] = await Promise.all([
      db.from("mcp_authorizations").select("redirect_uri, client:mcp_clients(name)").eq("id", id.data)
        .eq("resource", resource).gt("expires_at", new Date().toISOString()).maybeSingle<{ redirect_uri: string; client: { name: string } }>(),
      db.from("workspace_members").select("role, workspace:workspaces!inner(id,name)").eq("user_id", user.id).eq("workspace.kind", "company")
        .returns<{ role: string; workspace: { id: string; name: string } }[]>(),
    ]);
    if (request.error || memberships.error) return oauthError(res, 503, "temporarily_unavailable");
    if (!request.data) return oauthError(res, 404, "invalid_request");
    const workspaces = memberships.data.map(({ role, workspace }) => ({ ...workspace,
      can_write: isWorkspaceRole(role) && roleCan(role, "create_content"),
      can_publish: isWorkspaceRole(role) && roleCan(role, "publish"),
    }));
    return res.json({ client_name: request.data.client.name, redirect_origin: new URL(request.data.redirect_uri).origin, workspaces });
  });

  router.post(`${oauthPath}/consent/:id`, async (req, res) => {
    const id = ref.safeParse(req.params.id);
    const parsed = decisionSchema.safeParse(req.body);
    if (!id.success || !parsed.success || !req.is("application/json")) return oauthError(res, 400, "invalid_request");
    const user = await verifyUser(req);
    if (!user) return oauthError(res, 401, "unauthorized");
    const db = admin();
    const { data: pending, error } = await db.from("mcp_authorizations").select("redirect_uri,state")
      .eq("id", id.data).eq("resource", resource).gt("expires_at", new Date().toISOString()).maybeSingle();
    if (error) return oauthError(res, 503, "temporarily_unavailable");
    if (!pending) return oauthError(res, 404, "invalid_request");
    const code = createCredential();
    const decision = parsed.data;
    const { data: consumed, error: consumeError } = await db.rpc("mcp_decide_authorization", {
      p_request: id.data, p_user: user.id, p_workspace: decision.decision === "approve" ? decision.workspace_id : null,
      p_write: decision.decision === "approve" && decision.can_write, p_code_hash: hashCredential(code),
      p_publish: decision.decision === "approve" && decision.can_publish,
    });
    if (consumeError) return oauthError(res, 503, "temporarily_unavailable");
    if (!consumed) return oauthError(res, 403, "access_denied");
    const response = decision.decision === "approve" ? { code, error: null } : { error: "access_denied", code: null };
    return res.json({ redirect_url: redirectResult(pending.redirect_uri, { ...response, state: pending.state, iss: issuer }) });
  });

  router.post(`${oauthPath}/token`, limited, async (req, res) => {
    const parsed = tokenSchema.safeParse(req.body);
    if (!parsed.success || !req.is("application/x-www-form-urlencoded")) return oauthError(res, 400, "invalid_request");
    const input = parsed.data;
    if (input.resource !== undefined && input.resource !== resource) return oauthError(res, 400, "invalid_target");
    const credentials = getClientCredentials(req, input);
    if (!credentials?.id) return oauthError(res, 401, "invalid_client");
    const db = admin();
    const { data: client, error } = await db.from("mcp_clients").select("*").eq("id", credentials.id).maybeSingle<OAuthClient>();
    if (error) return oauthError(res, 503, "temporarily_unavailable");
    if (!matchingClient(client, credentials)) {
      if (req.get("authorization")) res.set("WWW-Authenticate", 'Basic realm="Xareable MCP"');
      return oauthError(res, 401, "invalid_client");
    }
    if (input.grant_type === "refresh_token" && input.scope.length > 0) {
      const { data: current, error: queryError } = await db.from("mcp_connections").select("scope")
        .eq("client_id", credentials.id).eq("refresh_hash", hashCredential(input.refresh_token)).eq("resource", resource).maybeSingle();
      if (queryError) return oauthError(res, 503, "temporarily_unavailable");
      if (current && input.scope.some(scope => !current.scope.split(" ").includes(scope))) return oauthError(res, 400, "invalid_scope");
    }
    const access = `xar_at_${createCredential()}`;
    const refresh = `xar_rt_${createCredential()}`;
    const isCode = input.grant_type === "authorization_code";
    const { data: scope, error: exchangeError } = await db.rpc("mcp_exchange_token", {
      p_client: credentials.id, p_resource: resource, p_credential_hash: hashCredential(isCode ? input.code : input.refresh_token),
      p_redirect: isCode ? input.redirect_uri : null, p_challenge: isCode ? hashCredential(input.code_verifier) : null,
      p_access_hash: hashCredential(access), p_refresh_hash: hashCredential(refresh),
    });
    if (exchangeError) return oauthError(res, 503, "temporarily_unavailable");
    if (!scope) return oauthError(res, 400, "invalid_grant");
    return res.set("Pragma", "no-cache").json({ access_token: access, refresh_token: refresh, token_type: "Bearer", expires_in: MCP_TOKEN_TTL, scope });
  });

  router.post(`${oauthPath}/revoke`, limited, async (req, res) => {
    const parsed = z.object({ ...clientFields, token: z.string().min(1).max(512) }).safeParse(req.body);
    if (!parsed.success || !req.is("application/x-www-form-urlencoded")) return oauthError(res, 400, "invalid_request");
    const credentials = getClientCredentials(req, parsed.data);
    if (!credentials?.id) return oauthError(res, 401, "invalid_client");
    const db = admin();
    const { data: client, error } = await db.from("mcp_clients").select("*").eq("id", credentials.id).maybeSingle<OAuthClient>();
    if (error) return oauthError(res, 503, "temporarily_unavailable");
    if (!matchingClient(client, credentials)) return oauthError(res, 401, "invalid_client");
    const { token } = parsed.data;
    if (oauthAccess.safeParse(token).success || oauthRefresh.safeParse(token).success) {
      const field = token.startsWith("xar_at_") ? "access_hash" : "refresh_hash";
      const { error: revokeError } = await db.from("mcp_connections").delete().eq("client_id", credentials.id)
        .eq("resource", resource).eq(field, hashCredential(token));
      if (revokeError) return oauthError(res, 503, "temporarily_unavailable");
    }
    return res.status(200).end();
  });

  router.get(`${browserPath}/:workspaceId`, async (req, res) => {
    const workspace = ref.safeParse(req.params.workspaceId);
    const user = await verifyUser(req);
    if (!user) return oauthError(res, 401, "unauthorized");
    if (!workspace.success) return oauthError(res, 400, "invalid_request");
    const { data, error } = await admin().from("mcp_connections").select("id,label,client_id,can_write,can_publish,created_at,expires_at")
      .eq("user_id", user.id).eq("workspace_id", workspace.data).eq("resource", resource).gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false });
    if (error) return oauthError(res, 503, "temporarily_unavailable");
    return res.json({ resource, connections: data.map(row => ({ ...row, type: row.client_id ? "oauth" : "key", client_id: undefined,
      expires_at: Number.isNaN(Date.parse(row.expires_at)) ? null : row.expires_at })) });
  });

  router.post(`${browserPath}/:workspaceId/key`, limited, async (req, res) => {
    const workspace = ref.safeParse(req.params.workspaceId);
    const parsed = keySchema.safeParse(req.body);
    const user = await verifyUser(req);
    if (!user) return oauthError(res, 401, "unauthorized");
    if (!workspace.success || !parsed.success || !req.is("application/json")) return oauthError(res, 400, "invalid_request");
    const db = admin();
    const { data: membership, error } = await db.from("workspace_members").select("role, workspace:workspaces!inner(kind)")
      .eq("user_id", user.id).eq("workspace_id", workspace.data).eq("workspace.kind", "company").maybeSingle();
    if (error) return oauthError(res, 503, "temporarily_unavailable");
    const role = membership?.role;
    if (!isWorkspaceRole(role) || (parsed.data.can_write && !roleCan(role, "create_content")) ||
      (parsed.data.can_publish && !roleCan(role, "publish"))) return oauthError(res, 403, "access_denied");
    const key = `xar_key_${createCredential()}`;
    const { error: insertError } = await db.from("mcp_connections").insert({ label: parsed.data.label,
      resource, scope: MCP_SCOPE, user_id: user.id, workspace_id: workspace.data, can_write: parsed.data.can_write, can_publish: parsed.data.can_publish,
      access_hash: hashCredential(key), access_expires_at: MCP_KEY_EXPIRY, expires_at: MCP_KEY_EXPIRY,
    });
    if (insertError) return oauthError(res, insertError.code === "23503" ? 403 : 503, insertError.code === "23503" ? "access_denied" : "temporarily_unavailable");
    return res.status(201).json({ key, expires_at: null });
  });

  router.delete(`${browserPath}/:workspaceId/:id`, async (req, res) => {
    const workspace = ref.safeParse(req.params.workspaceId);
    const id = ref.safeParse(req.params.id);
    const user = await verifyUser(req);
    if (!user) return oauthError(res, 401, "unauthorized");
    if (!workspace.success || !id.success) return oauthError(res, 400, "invalid_request");
    const { error } = await admin().from("mcp_connections").delete().eq("id", id.data).eq("user_id", user.id)
      .eq("workspace_id", workspace.data).eq("resource", resource);
    if (error) return oauthError(res, 503, "temporarily_unavailable");
    return res.status(204).end();
  });

  router.all(MCP_PATH, async (req, res) => {
    const bearer = extractToken(req);
    if (!bearer || (!oauthAccess.safeParse(bearer).success && !apiKey.safeParse(bearer).success)) return credentialsChallenge(res, Boolean(bearer));
    const db = admin();
    const hash = hashCredential(bearer);
    const { data: actor, error } = await db.rpc("mcp_connection_actor", { p_hash: hash, p_resource: resource }).maybeSingle<McpActor>();
    if (error) return oauthError(res, 503, "temporarily_unavailable");
    if (!actor) return credentialsChallenge(res, true);
    if (req.method !== "POST") return res.set("Allow", "POST").status(405).end();
    const server = buildWorkspaceMcp(db, actor, hash, resource, store, prepare);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => { void server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });

  return router;
}
