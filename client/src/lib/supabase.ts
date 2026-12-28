import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { createIdentityClient } from "./identity/session";
import type { FirebaseConfig } from "./identity/google";

let client: SupabaseClient | null = null;
let initPromise: Promise<SupabaseClient> | null = null;
let firebase: FirebaseConfig | null = null;

export function initializeSupabase(): Promise<SupabaseClient> {
  if (client) return Promise.resolve(client);
  if (initPromise) return initPromise;

  initPromise = fetch("/api/config")
    .then((res) => {
      if (!res.ok) throw new Error("Failed to fetch config");
      return res.json();
    })
    .then((config) => {
      if (!config.supabaseUrl || !config.supabaseAnonKey) {
        throw new Error("Missing Supabase configuration");
      }
      // "/" is the local development stack, served on this page's own origin.
      const url = config.supabaseUrl === "/" ? window.location.origin : config.supabaseUrl;
      firebase = config.firebase ?? null;
      client = firebase ? createIdentityClient(url, config.supabaseAnonKey) : createClient(url, config.supabaseAnonKey);
      return client;
    })
    .catch((err) => {
      initPromise = null;
      throw err;
    });

  return initPromise;
}

/** Set when people sign in with a phone or Google; null while the Supabase login is in use. */
export function identityConfig(): FirebaseConfig | null {
  return firebase;
}

export function supabase(): SupabaseClient {
  if (!client) throw new Error("Supabase not initialized");
  return client;
}
