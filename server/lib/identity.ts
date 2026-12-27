import { createHash, randomBytes } from "node:crypto";
import type { User } from "@supabase/supabase-js";
import { createRemoteJWKSet, jwtVerify, SignJWT, type JWTPayload, type JWTVerifyGetKey } from "jose";

/**
 * Sign-in through Google Identity Platform (docs/google-identity.md). The browser proves a phone
 * number or a Google account to Google, this server verifies the proof once, and from then on the
 * app's own session (an HttpOnly cookie) is what counts.
 */
export const SESSION_COOKIE = "xareable_session";
export const SESSION_SECONDS = 30 * 24 * 60 * 60;
export const SESSION_MAX_SECONDS = 90 * 24 * 60 * 60;
export const DATA_TOKEN_SECONDS = 15 * 60;
const DATA_ISSUER = "xareable";

const googleKeys = createRemoteJWKSet(
  new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"),
);

export interface VerifiedIdentity {
  issuer: string;
  subject: string;
  provider: "phone" | "google.com";
  phone?: string;
  email?: string;
  name?: string;
  authTime: number;
}

export interface IdentitySession {
  id: string;
  user_id: string;
  auth_time: string;
  created_at: string;
  expires_at: string;
  user: Pick<User, "id" | "email" | "email_confirmed_at" | "phone" | "phone_confirmed_at" | "user_metadata" | "created_at" | "updated_at">;
}

export function identityEnabled(): boolean {
  return process.env.AUTH_PROVIDER === "google";
}

/** Public values the browser SDK needs. Throws when sign-in is on but not configured. */
export function firebaseConfig() {
  const { GOOGLE_AUTH_PROJECT_ID: projectId, FIREBASE_API_KEY: apiKey, FIREBASE_AUTH_DOMAIN: authDomain } = process.env;
  if (!projectId || !apiKey || !authDomain) throw new Error("Google identity configuration is incomplete");
  return { projectId, apiKey, authDomain };
}

function dataSecret(): Uint8Array {
  const secret = new TextEncoder().encode(process.env.XAREABLE_DATA_JWT_SECRET ?? "");
  if (secret.byteLength < 32) throw new Error("XAREABLE_DATA_JWT_SECRET is missing or too short");
  return secret;
}

/** Refuse to start half configured: with sign-in on, nobody could enter. */
export function assertIdentityConfig(): void {
  if (!identityEnabled()) return;
  firebaseConfig();
  dataSecret();
}

export const hashToken = (value: string) => createHash("sha256").update(value).digest("hex");
export const opaqueToken = () => randomBytes(32).toString("base64url");

/** Accepts only claims whose signature was already verified. */
export function identityFromClaims(claims: JWTPayload, issuer: string, now = Date.now()): VerifiedIdentity {
  const firebase = claims.firebase as { sign_in_provider?: string; tenant?: unknown } | undefined;
  const provider = firebase?.sign_in_provider;
  const authTime = claims.auth_time;
  if (typeof claims.sub !== "string" || !claims.sub || claims.sub.length > 128 || firebase?.tenant ||
    (provider !== "phone" && provider !== "google.com")) {
    throw new Error("Unsupported identity");
  }
  // The proof must be fresh, so a token that leaks later opens nothing.
  if (typeof authTime !== "number" || Math.abs(now / 1000 - authTime) > 300) throw new Error("The identity proof is not recent");
  const phone = provider === "phone" && typeof claims.phone_number === "string" && /^\+[1-9]\d{7,14}$/.test(claims.phone_number)
    ? claims.phone_number : undefined;
  if (provider === "phone" && !phone) throw new Error("A verified phone is required");
  const email = provider === "google.com" && claims.email_verified === true && typeof claims.email === "string" && claims.email.length <= 254
    ? claims.email.trim().toLowerCase() : undefined;
  if (provider === "google.com" && !email) throw new Error("A verified email is required");
  const name = typeof claims.name === "string" ? claims.name.trim().slice(0, 120) : "";
  return { issuer, subject: claims.sub, provider, phone, email, name: name || undefined, authTime };
}

export async function verifyIdentityToken(token: string, keys: JWTVerifyGetKey = googleKeys): Promise<VerifiedIdentity> {
  const { projectId } = firebaseConfig();
  const issuer = `https://securetoken.google.com/${projectId}`;
  const { payload } = await jwtVerify(token, keys, {
    algorithms: ["RS256"], audience: projectId, issuer,
    requiredClaims: ["sub", "iat", "exp", "auth_time"], maxTokenAge: "5m",
    // Google stamps the token by its own clock, which may be slightly ahead of this server's.
    clockTolerance: "1m",
  });
  return identityFromClaims(payload, issuer);
}

export function sessionUser(session: IdentitySession): User {
  const { user } = session;
  return {
    ...user,
    email: user.email || undefined,
    email_confirmed_at: user.email_confirmed_at || undefined,
    phone: user.phone || undefined,
    phone_confirmed_at: user.phone_confirmed_at || undefined,
    app_metadata: {}, aud: "authenticated", role: "authenticated", identities: [], is_anonymous: false,
  };
}

/** The short token the data API accepts as this user. It carries the ids row-level security reads and nothing else. */
export async function signDataToken(sessionId: string, userId: string, sessionExpiresAt = Infinity) {
  const expiresAt = Math.min(Math.floor(Date.now() / 1000) + DATA_TOKEN_SECONDS, Math.floor(sessionExpiresAt / 1000));
  const accessToken = await new SignJWT({ role: "authenticated", session_id: sessionId })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(DATA_ISSUER).setAudience("authenticated").setSubject(userId)
    .setIssuedAt().setExpirationTime(expiresAt).sign(dataSecret());
  return { accessToken, expiresAt: expiresAt * 1000 };
}

/** Null for anything this app did not sign, including tokens from the previous sign-in. */
export async function readDataToken(token: string, graceSeconds = 0) {
  try {
    const { payload } = await jwtVerify(token, dataSecret(), {
      algorithms: ["HS256"], issuer: DATA_ISSUER, audience: "authenticated", clockTolerance: graceSeconds,
      requiredClaims: ["sub", "exp", "session_id"],
    });
    return { userId: payload.sub!, sessionId: String(payload.session_id), expiresAt: payload.exp! * 1000 };
  } catch {
    return null;
  }
}

/**
 * A generation can outlive the token its request arrived with. The request was authenticated at the
 * start, so its own database calls continue with a fresh token for the same person.
 */
export async function renewDataToken(token: string): Promise<string> {
  const claims = await readDataToken(token, 60 * 60);
  if (!claims || claims.expiresAt - Date.now() > 60_000) return token;
  return (await signDataToken(claims.sessionId, claims.userId)).accessToken;
}
