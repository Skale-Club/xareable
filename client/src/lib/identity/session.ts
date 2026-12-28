import { createClient, type AuthChangeEvent, type Session, type SupabaseClient, type User } from "@supabase/supabase-js";

/**
 * The browser side of the app's own session (docs/google-identity.md). The session is an HttpOnly
 * cookie this code cannot read; the server exchanges it for a short data token kept in memory.
 * The rest of the app keeps calling `supabase().auth` as before.
 */
type Listener = (event: AuthChangeEvent, session: Session | null) => void;
interface Snapshot { user: User | null; accessToken: string | null; expiresAt?: number }

const REFRESH_BEFORE_MS = 90_000;
const listeners = new Set<Listener>();
let current: Session | null | undefined;
let reading: Promise<Session | null> | undefined;
let generation = 0;
let timer: number | undefined;
let channel: BroadcastChannel | undefined;

const isFresh = (session: Session) => session.expires_at! * 1000 - Date.now() > REFRESH_BEFORE_MS;

async function fetchSession(): Promise<Session | null> {
  const response = await fetch("/api/auth/session", { cache: "no-store", signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error("Could not read the session");
  const { user, accessToken, expiresAt } = (await response.json()) as Snapshot;
  if (!user || !accessToken || !expiresAt) return null;
  return {
    user, access_token: accessToken, refresh_token: "", token_type: "bearer",
    expires_at: Math.floor(expiresAt / 1000), expires_in: Math.floor((expiresAt - Date.now()) / 1000),
  };
}

function emit(event: AuthChangeEvent, session: Session | null) {
  listeners.forEach((listener) => listener(event, session));
}

function store(session: Session | null) {
  current = session;
  window.clearTimeout(timer);
  if (session) {
    const wait = session.expires_at! * 1000 - Date.now() - REFRESH_BEFORE_MS;
    timer = window.setTimeout(() => void refreshSession(), Math.max(wait, 5_000));
  }
}

function readSession(): Promise<Session | null> {
  if (current === null || (current && isFresh(current))) return Promise.resolve(current);
  const started = generation;
  reading ??= fetchSession().then((session) => {
    // An answer from before a sign-in or sign-out must not bring the old person back.
    if (started !== generation) return readSession();
    store(session);
    return session;
  }).finally(() => { if (started === generation) reading = undefined; });
  return reading;
}

/** Reads the session again and tells the app what changed. */
export async function refreshSession(requireConfirmation = false): Promise<Session | null> {
  const before = current;
  generation += 1;
  const started = generation;
  current = undefined;
  reading = undefined;
  try {
    const session = await readSession();
    if (started !== generation) return current ?? null;
    if (session?.user.id !== before?.user.id) emit(session ? "SIGNED_IN" : "SIGNED_OUT", session);
    else if (session && (session.user.email !== before?.user.email || session.user.phone !== before?.user.phone)) emit("USER_UPDATED", session);
    else if (session) emit("TOKEN_REFRESHED", session);
    return session;
  } catch {
    if (started !== generation) return current ?? null;
    // The server did not answer. That is no proof of a sign-out, so keep the person in and retry.
    current = before;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void refreshSession(), 15_000);
    if (requireConfirmation) throw { code: "auth/network-request-failed" };
    return before ?? null;
  }
}

/** Call after the server opened or replaced the session. */
export async function sessionChanged() {
  if (!await refreshSession(true)) throw { code: "auth/network-request-failed" };
  channel?.postMessage("changed");
}

async function signOut() {
  const response = await fetch("/api/auth/session", { method: "DELETE", signal: AbortSignal.timeout(15_000) });
  if (!response.ok) return { error: { message: "Sign out failed" } };
  generation += 1;
  reading = undefined;
  store(null);
  emit("SIGNED_OUT", null);
  channel?.postMessage("changed");
  return { error: null };
}

export function createIdentityClient(url: string, key: string): SupabaseClient {
  const client = createClient(url, key, { accessToken: async () => (await readSession())?.access_token ?? null });
  const retired = async () => ({ data: { user: null, session: null }, error: { message: "Sign in with your phone or Google." } });
  const auth = {
    getSession: async () => {
      try {
        return { data: { session: await readSession() }, error: null };
      } catch (error) {
        return { data: { session: null }, error };
      }
    },
    getUser: async () => ({ data: { user: (await readSession())?.user ?? null }, error: null }),
    onAuthStateChange: (listener: Listener) => {
      listeners.add(listener);
      return { data: { subscription: { unsubscribe: () => { listeners.delete(listener); } } } };
    },
    signOut,
    signInWithPassword: retired, signInWithOAuth: retired, signUp: retired, resetPasswordForEmail: retired, updateUser: retired,
  };
  // A computer that slept missed its timer.
  window.addEventListener("online", () => void refreshSession());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && current && !isFresh(current)) void refreshSession();
  });
  if (typeof BroadcastChannel !== "undefined") {
    // Other tabs only hear that something changed; each one asks the server.
    channel = new BroadcastChannel("xareable-auth");
    channel.onmessage = () => void refreshSession();
  }
  return new Proxy(client, {
    get(target, property) {
      if (property === "auth") return auth;
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
