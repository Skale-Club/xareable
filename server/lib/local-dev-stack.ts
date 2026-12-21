import http from "node:http";
import type { Express } from "express";

/**
 * The local development stack (docs/local-dev-database.md): a plain PostgreSQL plus the
 * open-source login, data and file servers that hosted Supabase runs, on the home lab.
 *
 * Its address (http://dev-auth:8003) is private, so the browser reaches it through the page's
 * own origin and this server forwards the three API prefixes. Nothing here is active outside
 * NODE_ENV=development on that address.
 */
const LOCAL_HOSTS = new Set(["dev-auth", "127.0.0.1", "localhost", "[::1]"]);
const PORT = "8003";
const PREFIXES = ["/auth/v1", "/rest/v1", "/storage/v1"];

export function localDevStackOrigin(env: NodeJS.ProcessEnv = process.env): URL | null {
  if (env.NODE_ENV !== "development" || !env.SUPABASE_URL) return null;
  try {
    const url = new URL(env.SUPABASE_URL);
    const local = url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname) && url.port === PORT &&
      url.pathname === "/" && !url.username && !url.password && !url.search;
    return local ? url : null;
  } catch {
    return null;
  }
}

/** What the browser should use as the Supabase address. "/" means the page's own origin. */
export function browserSupabaseUrl(supabaseUrl: string, env: NodeJS.ProcessEnv = process.env): string {
  return localDevStackOrigin(env) ? "/" : supabaseUrl;
}

/** Stored file addresses must open in the browser, which cannot reach the private origin. */
export function browserAssetUrl(url: string, env: NodeJS.ProcessEnv = process.env): string {
  const origin = localDevStackOrigin(env);
  if (!origin || !env.APP_URL || !url.startsWith(`${origin.origin}/`)) return url;
  return new URL(env.APP_URL).origin + url.slice(origin.origin.length);
}

/** Mount before the body parsers: requests are streamed through untouched. */
export function mountLocalDevStack(app: Express, env: NodeJS.ProcessEnv = process.env): boolean {
  const origin = localDevStackOrigin(env);
  if (!origin) return false;
  for (const prefix of PREFIXES) {
    app.use(prefix, (req, res) => {
      const upstream = http.request(
        {
          hostname: origin.hostname,
          port: origin.port,
          method: req.method,
          path: prefix + req.url,
          headers: { ...req.headers, host: origin.host, cookie: "" },
        },
        (reply) => {
          res.writeHead(reply.statusCode ?? 502, reply.headers);
          reply.pipe(res);
        },
      );
      upstream.on("error", () => {
        if (!res.headersSent) res.status(502).json({ message: "The development database services are unavailable." });
        else res.destroy();
      });
      req.pipe(upstream);
    });
  }
  return true;
}
