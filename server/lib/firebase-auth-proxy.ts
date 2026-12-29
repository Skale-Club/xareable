import https from "node:https";
import type { Express } from "express";
import { identityEnabled } from "./identity.js";

/**
 * Serves Google's sign-in helper pages (/__/auth/*, /__/firebase/*) from the site's own origin, so
 * FIREBASE_AUTH_DOMAIN can be the site itself (docs/google-identity.md). The Google window then
 * returns to this origin, which keeps sign-in working in browsers that partition third-party
 * storage or open popups as separate tabs (embedded and in-app browsers).
 *
 * Requires https://<site>/__/auth/handler among the OAuth client's authorized redirect URIs.
 * Mount before the body parsers: requests are streamed through untouched.
 */
const PREFIXES = ["/__/auth", "/__/firebase"];

export function firebaseAuthUpstream(env: NodeJS.ProcessEnv = process.env): string | null {
  const project = env.GOOGLE_AUTH_PROJECT_ID;
  if (env.AUTH_PROVIDER !== "google" || !project || !/^[a-z0-9-]{4,40}$/.test(project)) return null;
  return `${project}.firebaseapp.com`;
}

export function mountFirebaseAuthProxy(app: Express, env: NodeJS.ProcessEnv = process.env): boolean {
  const upstreamHost = firebaseAuthUpstream(env);
  if (!upstreamHost || !identityEnabled()) return false;
  for (const prefix of PREFIXES) {
    app.use(prefix, (req, res) => {
      if (req.method !== "GET" && req.method !== "HEAD") {
        res.status(405).end();
        return;
      }
      // The app's own cookies and credentials never leave for Google.
      const { cookie: _cookie, authorization: _authorization, ...headers } = req.headers;
      const upstream = https.request(
        { hostname: upstreamHost, method: req.method, path: prefix + req.url, headers: { ...headers, host: upstreamHost } },
        (reply) => {
          const out = { ...reply.headers };
          delete out["set-cookie"];
          // Our own pages frame /__/auth/iframe; nobody else may.
          if (prefix === "/__/auth") {
            out["x-frame-options"] = "SAMEORIGIN";
            delete out["content-security-policy"];
          }
          res.writeHead(reply.statusCode ?? 502, out);
          reply.pipe(res);
        },
      );
      upstream.setTimeout(15_000, () => upstream.destroy(new Error("timeout")));
      upstream.on("error", () => {
        if (!res.headersSent) res.status(502).end();
        else res.destroy();
      });
      upstream.end();
    });
  }
  return true;
}
