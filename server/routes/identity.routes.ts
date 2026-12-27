import { Router, type CookieOptions, type Request, type Response } from "express";
import { z } from "zod";
import {
  identityEnabled, SESSION_COOKIE, SESSION_SECONDS, sessionUser, signDataToken, verifyIdentityToken,
} from "../lib/identity.js";
import {
  endOtherSessions, endSession, IdentityError, linkIdentity, renewSession, sessionFromCookie, signInAccount, signInMethods, startSession,
} from "../services/identity.service.js";

const RECENT_SIGN_IN_MS = 5 * 60_000;
const RENEW_BELOW_MS = 7 * 24 * 60 * 60_000;
const identitySchema = z.object({ idToken: z.string().min(1).max(16_384), purpose: z.enum(["login", "link"]).default("login") }).strict();

function cookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [key, value] = part.trim().split("=");
    if (key === name) return value;
  }
}

function cookieOptions(seconds: number): CookieOptions {
  return { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: seconds * 1000 };
}

/** The cookie travels on its own, so every change must come from a page of this site. */
function sameOrigin(req: Request): boolean {
  try {
    const origin = new URL(req.get("origin") ?? "");
    return origin.host === req.get("host") || origin.origin === new URL(process.env.APP_URL ?? "").origin;
  } catch {
    return false;
  }
}

export function createIdentityRouter({ verifyToken = verifyIdentityToken } = {}) {
  const router = Router();

  router.use("/api/auth", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!identityEnabled()) return res.status(404).json({ code: "not_enabled" });
    if (req.method !== "GET" && !sameOrigin(req)) return res.status(403).json({ code: "origin_denied" });
    next();
  });

  const handle = (action: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    try {
      await action(req, res);
    } catch (error) {
      if (error instanceof IdentityError) return res.status(409).json({ code: error.code });
      console.error("[identity]", error instanceof Error ? error.message : "unknown error");
      res.status(503).json({ code: "auth_unavailable" });
    }
  };

  router.get("/api/auth/session", handle(async (req, res) => {
    const token = cookie(req, SESSION_COOKIE);
    const session = await sessionFromCookie(token);
    if (!session) return res.json({ user: null, accessToken: null });
    if (Date.parse(session.expires_at) - Date.now() < RENEW_BELOW_MS) {
      res.cookie(SESSION_COOKIE, token!, cookieOptions(await renewSession(session)));
    }
    res.json({ user: sessionUser(session), ...await signDataToken(session.id, session.user_id, Date.parse(session.expires_at)) });
  }));

  router.delete("/api/auth/session", handle(async (req, res) => {
    await endSession(cookie(req, SESSION_COOKIE));
    res.clearCookie(SESSION_COOKIE, { path: "/" });
    res.json({ success: true });
  }));

  router.get("/api/auth/methods", handle(async (req, res) => {
    const session = await sessionFromCookie(cookie(req, SESSION_COOKIE));
    if (!session) return res.status(401).json({ code: "not_authenticated" });
    res.json(await signInMethods(session));
  }));

  router.post("/api/auth/identity", handle(async (req, res) => {
    const body = identitySchema.safeParse(req.body);
    if (!body.success) return res.status(400).json({ code: "invalid_request" });
    let identity;
    try {
      identity = await verifyToken(body.data.idToken);
    } catch (error) {
      console.warn("[identity] token refused:", error instanceof Error ? error.message : "unknown error");
      return res.status(401).json({ code: "invalid_identity" });
    }
    const current = await sessionFromCookie(cookie(req, SESSION_COOKIE));

    let userId: string;
    if (body.data.purpose === "link") {
      if (!current) return res.status(401).json({ code: "not_authenticated" });
      // Replacing the phone moves the account, so an old open session is not enough. Adding the
      // first phone, or a Google account, takes nothing away from the owner.
      if (identity.phone && current.user.phone && Date.now() - Date.parse(current.auth_time) > RECENT_SIGN_IN_MS) {
        return res.status(401).json({ code: "reauthentication_required" });
      }
      userId = current.user_id;
      await linkIdentity(identity, userId);
    } else {
      userId = await signInAccount(identity);
    }

    const token = await startSession(userId, identity.authTime * 1000);
    // A new phone also ends the sessions opened with the old one.
    if (body.data.purpose === "link" && identity.phone) await endOtherSessions(userId, token);
    else await endSession(cookie(req, SESSION_COOKIE));
    res.cookie(SESSION_COOKIE, token, cookieOptions(SESSION_SECONDS));
    res.json({ status: "active" });
  }));

  return router;
}
