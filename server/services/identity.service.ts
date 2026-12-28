import type { User } from "@supabase/supabase-js";
import {
  hashToken, opaqueToken, readDataToken, sessionUser, SESSION_MAX_SECONDS, SESSION_SECONDS,
  type IdentitySession, type VerifiedIdentity,
} from "../lib/identity.js";
import { createAdminSupabase } from "../supabase.js";

const REFUSALS = ["identity_conflict", "account_recovery_required", "account_disabled"] as const;
export type IdentityRefusal = (typeof REFUSALS)[number];

export class IdentityError extends Error {
  constructor(public code: IdentityRefusal) {
    super(code);
  }
}

async function resolve(identity: VerifiedIdentity, currentUserId?: string): Promise<string | null> {
  const { data, error } = await createAdminSupabase().rpc("identity_resolve", {
    p_issuer: identity.issuer, p_subject: identity.subject, p_provider: identity.provider,
    p_phone: identity.phone ?? null, p_email: identity.email ?? null, p_current: currentUserId ?? null,
  });
  if (error) {
    const refusal = REFUSALS.find((code) => error.message.includes(code));
    if (refusal) throw new IdentityError(refusal);
    throw new Error("Identity store unavailable");
  }
  return data as string | null;
}

/** The account this proof opens, created on the first sign-in. */
export async function signInAccount(identity: VerifiedIdentity): Promise<string> {
  const existing = await resolve(identity);
  if (existing) return existing;
  // The phone and email are unique in the account table, so two first sign-ins at once make one
  // account: the slower one is refused here and finds it below.
  await createAdminSupabase().auth.admin.createUser({
    ...(identity.phone ? { phone: identity.phone, phone_confirm: true } : { email: identity.email, email_confirm: true }),
    user_metadata: identity.name ? { full_name: identity.name } : {},
  });
  const created = await resolve(identity);
  if (!created) throw new Error("Account could not be created");
  return created;
}

/** Adds a phone (replacing the current one) or a Google account to an account whose owner is proven. */
export async function linkIdentity(identity: VerifiedIdentity, userId: string): Promise<void> {
  const admin = createAdminSupabase();
  await resolve(identity, userId);
  if (identity.phone) {
    const { error } = await admin.auth.admin.updateUserById(userId, { phone: identity.phone, phone_confirm: true });
    if (error) throw new Error("The phone could not be saved");
    return;
  }
  const { data, error } = await admin.auth.admin.getUserById(userId);
  if (error || !data.user) throw new Error("Account unavailable");
  // A phone-only account has no email. Google proved this one, and company invites need it.
  if (!data.user.email && identity.email) {
    const { error: updateError } = await admin.auth.admin.updateUserById(userId, { email: identity.email, email_confirm: true });
    if (updateError) throw new Error("The email could not be saved");
  }
}

export async function startSession(userId: string, authTime = Date.now()): Promise<string> {
  const token = opaqueToken();
  const admin = createAdminSupabase();
  await admin.from("identity_sessions").delete().lt("expires_at", new Date().toISOString());
  const { error } = await admin.from("identity_sessions").insert({
    token_hash: hashToken(token), user_id: userId, auth_time: new Date(authTime).toISOString(),
    expires_at: new Date(Date.now() + SESSION_SECONDS * 1000).toISOString(),
  });
  if (error) throw new Error("Could not create the session");
  return token;
}

async function readSession(args: { p_token_hash: string } | { p_session: string }): Promise<IdentitySession | null> {
  const { data, error } = await createAdminSupabase().rpc("identity_session", args);
  if (error) throw new Error("Session store unavailable");
  return data as IdentitySession | null;
}

export async function sessionFromCookie(token: string | undefined): Promise<IdentitySession | null> {
  return token && /^[\w-]{43}$/.test(token) ? readSession({ p_token_hash: hashToken(token) }) : null;
}

/** Who a request's bearer token belongs to, checked against the live session so signing out works at once. */
export async function userFromDataToken(token: string): Promise<User | null> {
  const claims = await readDataToken(token);
  const session = claims && await readSession({ p_session: claims.sessionId });
  return session && session.user_id === claims!.userId ? sessionUser(session) : null;
}

/** Pushes the expiry forward, up to 90 days after the sign-in. Returns the seconds left. */
export async function renewSession(session: IdentitySession): Promise<number> {
  const expires = Math.min(Date.now() + SESSION_SECONDS * 1000, Date.parse(session.created_at) + SESSION_MAX_SECONDS * 1000);
  const { error } = await createAdminSupabase().from("identity_sessions")
    .update({ expires_at: new Date(expires).toISOString() }).eq("id", session.id);
  if (error) throw new Error("Could not renew the session");
  return Math.max(0, Math.floor((expires - Date.now()) / 1000));
}

export async function endSession(token: string | undefined): Promise<void> {
  if (!token) return;
  const { error } = await createAdminSupabase().from("identity_sessions").delete().eq("token_hash", hashToken(token));
  if (error) throw new Error("Could not end the session");
}

export async function endOtherSessions(userId: string, keepToken: string): Promise<void> {
  const { error } = await createAdminSupabase().from("identity_sessions").delete()
    .eq("user_id", userId).neq("token_hash", hashToken(keepToken));
  if (error) throw new Error("Could not end the other sessions");
}

export async function signInMethods(session: IdentitySession) {
  const { data, error } = await createAdminSupabase().from("identity_bindings")
    .select("email").eq("user_id", session.user_id).eq("provider", "google.com").order("created_at");
  if (error) throw new Error("Identity store unavailable");
  return { phone: session.user.phone ? `+${session.user.phone}` : null, google: data.map((row) => row.email as string | null) };
}
