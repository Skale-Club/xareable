import express, { type Express, type Request, type Response } from "express";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const ORIGIN = "http://xareable-postgrest:3000";
const PREFIX = "/rest/v1";
const RESOURCE = /^\/(?:rpc\/)?[a-z_][a-z_0-9]*$/;
const METHODS = ["GET", "HEAD", "POST", "PATCH", "DELETE"];
const REQUEST_HEADERS = ["accept", "prefer", "range", "range-unit"];
const JSON_TYPES = new Set(["application/json", "application/vnd.pgrst.object+json"]);
const readBody = express.raw({ type: "application/json", limit: "1mb", inflate: false });

export function privateRestEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.XAREABLE_PRIVATE_REST !== "true") return false;
  if (env.AUTH_PROVIDER !== "google" || ![ORIGIN, ORIGIN + "/"].includes(env.SUPABASE_URL ?? "")) {
    throw new Error("Private REST requires Google Identity and the private PostgREST origin");
  }
  if (!env.SUPABASE_ANON_KEY || !env.SUPABASE_SERVICE_ROLE_KEY ||
      env.SUPABASE_ANON_KEY === env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("Private REST requires separate anonymous and administrator keys");
  }
  if (!env.DATABASE_URL) throw new Error("Private accounts require DATABASE_URL");
  return true;
}

function restTarget(pathAndQuery: string): string | null {
  const queryStart = pathAndQuery.indexOf("?");
  const path = queryStart < 0 ? pathAndQuery : pathAndQuery.slice(0, queryStart);
  if (!path.startsWith(PREFIX) || !RESOURCE.test(path.slice(PREFIX.length))) return null;
  return ORIGIN + pathAndQuery.slice(PREFIX.length);
}

/** The trusted server SDK still builds Supabase-style URLs. Send only REST operations to PostgREST. */
export const privateRestFetch: typeof fetch = async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  const target = url.origin === ORIGIN && !url.hash ? restTarget(url.pathname + url.search) : null;
  if (!target) throw new TypeError("Invalid private REST request");
  const headers = new Headers(request.headers);
  headers.delete("cookie");
  return fetch(new Request(target, request), { headers, redirect: "error" });
};

function isJson(contentType: string | null | undefined): boolean {
  return JSON_TYPES.has(contentType?.split(";", 1)[0].trim().toLowerCase() ?? "");
}

function requestHeaders(req: Request, token: string): Headers {
  const headers = new Headers({ authorization: `Bearer ${token}` });
  for (const name of REQUEST_HEADERS) {
    const value = req.get(name);
    if (value) headers.set(name, value);
  }
  if (Buffer.isBuffer(req.body)) headers.set("content-type", "application/json");
  return headers;
}

async function sendError(reply: globalThis.Response, res: Response) {
  // Brand creation uses unique violations to recover from concurrent onboarding requests.
  const replyBody = reply.status === 409 && isJson(reply.headers.get("content-type")) ? await reply.json() : null;
  if (!reply.bodyUsed) await reply.body?.cancel();
  res.status(reply.status).json({
    ...(replyBody?.code === "23505" && { code: "23505" }),
    message: "The data request failed.",
  });
}

type RestDependencies = {
  fetch: typeof fetch;
  verifyToken: (token: string) => Promise<unknown>;
};

const defaults: RestDependencies = {
  fetch: (input, init) => fetch(input, init),
  async verifyToken(token) {
    const { userFromDataToken } = await import("../services/identity.service.js");
    return userFromDataToken(token);
  },
};

/** Mount before the global body parsers. The browser's application cookies stop here. */
export function mountPrivateRest(
  app: Express, env: NodeJS.ProcessEnv = process.env, dependencies: RestDependencies = defaults,
): boolean {
  if (!privateRestEnabled(env)) return false;
  const anonKey = env.SUPABASE_ANON_KEY!;
  const adminKey = env.SUPABASE_SERVICE_ROLE_KEY!;

  app.use(PREFIX, async (req, res) => {
    res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    const target = restTarget(PREFIX + req.url);
    if (!target) return res.status(404).end();
    if (!METHODS.includes(req.method)) return res.set("Allow", METHODS.join(", ")).status(405).end();
    const fetchSite = req.get("sec-fetch-site");
    if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") return res.status(403).end();
    const token = /^Bearer ([\w.~-]+)$/i.exec(req.get("authorization") ?? "")?.[1];
    if (!token || token === adminKey) return res.status(401).end();

    const accept = req.get("accept");
    if (accept && accept !== "*/*" && !JSON_TYPES.has(accept)) return res.status(406).end();
    if (["accept-profile", "content-profile"].some((name) => req.get(name) && req.get(name) !== "public")) {
      return res.status(406).end();
    }
    const hasBody = Boolean(req.get("transfer-encoding") || Number(req.get("content-length")));
    if (hasBody && (req.method === "GET" || req.method === "HEAD")) return res.status(400).end();
    if (hasBody && req.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
      return res.status(415).end();
    }

    const abort = new AbortController();
    res.once("close", () => abort.abort());
    try {
      if (token !== anonKey && !await dependencies.verifyToken(token)) return res.status(401).end();
      if (hasBody) {
        await new Promise<void>((resolve, reject) => readBody(req, res, (error) => error ? reject(error) : resolve()));
      }
      const reply = await dependencies.fetch(target, {
        method: req.method,
        headers: requestHeaders(req, token),
        body: Buffer.isBuffer(req.body) ? req.body : undefined,
        redirect: "error",
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(30_000)]),
      });
      if (reply.status >= 400) return await sendError(reply, res);
      const contentType = reply.headers.get("content-type");
      if (!reply.ok || (reply.body && !isJson(contentType))) {
        await reply.body?.cancel();
        return res.status(502).end();
      }
      if (contentType && isJson(contentType)) res.set("Content-Type", contentType);
      const range = reply.headers.get("content-range");
      if (range) res.set("Content-Range", range);
      res.status(reply.status);
      if (reply.body) {
        await pipeline(Readable.fromWeb(reply.body as Parameters<typeof Readable.fromWeb>[0]), res);
      } else {
        res.end();
      }
    } catch (error) {
      if (res.destroyed) return;
      if (res.headersSent) return res.destroy();
      const status = (error as { status?: number })?.status;
      if (status === 400 || status === 413 || status === 415) return res.status(status).end();
      return res.status(502).json({ message: "The data service is unavailable." });
    }
  });
  return true;
}
