import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { privateAccounts } from "./lib/private-accounts.js";
import { privateRestEnabled, privateRestFetch } from "./lib/private-rest.js";
import { identityEnabled, renewDataToken } from "./lib/identity.js";

export function createServerSupabase(userToken?: string): SupabaseClient {
  if (identityEnabled()) return createIdentityClient(userToken);
  const options: any = {};
  if (userToken) {
    options.global = {
      headers: {
        Authorization: `Bearer ${userToken}`,
      },
    };
  }
  return createClient(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_ANON_KEY!,
    options,
  );
}

/** Same data client, but `auth.getUser` asks the app's own sessions instead of Supabase Auth. */
function createIdentityClient(userToken?: string): SupabaseClient {
  const client = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, {
    global: privateRestEnabled() ? { fetch: privateRestFetch } : undefined,
    accessToken: async () => (userToken ? renewDataToken(userToken) : null),
  });
  const auth = {
    getUser: async (token = userToken) => {
      const { userFromDataToken } = await import("./services/identity.service.js");
      const user = token ? await userFromDataToken(token) : null;
      return user
        ? { data: { user }, error: null }
        : { data: { user: null }, error: { name: "AuthError", message: "Invalid authentication", status: 401 } };
    },
  };
  return new Proxy(client, {
    get(target, property) {
      if (property === "auth") return auth;
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export function createAdminSupabase(): SupabaseClient {
  const local = privateRestEnabled();
  const client = createClient(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    {
      auth: { autoRefreshToken: false, persistSession: false },
      global: local ? { fetch: privateRestFetch } : undefined,
    },
  );
  if (!local) return client;
  // The SDK still builds data queries. Account administration goes only to the private database.
  return new Proxy(client, {
    get(target, property) {
      if (property === "auth") return { admin: privateAccounts };
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
