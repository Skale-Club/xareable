import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { PGlite } from "@electric-sql/pglite";
import express from "express";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";

Object.assign(process.env, {
  SUPABASE_URL: "http://supabase.test", SUPABASE_ANON_KEY: "test-anon", SUPABASE_SERVICE_ROLE_KEY: "test-service",
  AUTH_PROVIDER: "google", GOOGLE_AUTH_PROJECT_ID: "test-project", FIREBASE_API_KEY: "test-key", FIREBASE_AUTH_DOMAIN: "test.firebaseapp.com",
  XAREABLE_DATA_JWT_SECRET: "s".repeat(40),
});
const identityLib = await import("../server/lib/identity.js");
const { createIdentityRouter } = await import("../server/routes/identity.routes.js");
const { createServerSupabase } = await import("../server/supabase.js");

const db = new PGlite();
await db.exec(`
  create role service_role bypassrls; create role authenticated; create role anon;
  create schema auth; grant usage on schema auth to public;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text unique, email_confirmed_at timestamptz,
    phone text unique, phone_confirmed_at timestamptz, raw_user_meta_data jsonb, created_at timestamptz default now(),
    updated_at timestamptz default now(), deleted_at timestamptz, banned_until timestamptz);
  create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
  create function auth.role() returns text language sql as $$ select current_setting('test.role', true) $$;
  create table public.profiles (id uuid primary key references auth.users on delete cascade, is_admin boolean not null default false,
    is_affiliate boolean not null default false, is_business boolean not null default false, referred_by_affiliate_id uuid);
  alter table public.profiles enable row level security;
  create policy own_insert on public.profiles for insert with check (auth.uid() = id);
  create policy own_select on public.profiles for select using (auth.uid() = id);
  create policy own_update on public.profiles for update using (auth.uid() = id);
  grant all on public.profiles to authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
`);
for (const file of ["20261227000000_lock_profile_insert.sql", "20261227001000_google_identity.sql", "20261230000600_atomic_link.sql"]) {
  await db.exec(await readFile(new URL(`../supabase/migrations/${file}`, import.meta.url), "utf8"));
}

const id = (value: string) => {
  assert.match(value, /^[a-z_]+$/);
  return value;
};
const realFetch = globalThis.fetch;
// Runs the data and account calls of the server against the database above, as service_role.
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.host !== "supabase.test") return realFetch(input, init);
  const method = init?.method ?? "GET";
  const body: Record<string, unknown> = init?.body ? JSON.parse(String(init.body)) : {};
  const headers = new Headers(init?.headers);
  assert.equal(headers.get("authorization"), "Bearer test-service", "the server uses its own key for sign-in data");
  const args: unknown[] = [];
  const param = (value: unknown) => `$${args.push(value)}`;
  const run = (sql: string) => db.query<Record<string, any>>(sql, args);
  try {
    const name = url.pathname.split("/").at(-1)!;
    if (url.pathname.startsWith("/auth/v1/admin/users")) {
      if (method === "POST") {
        await run(`insert into auth.users (email, email_confirmed_at, phone, phone_confirmed_at, raw_user_meta_data) values (${param(body.email ?? null)},
          case when ${param(!!body.email_confirm)} then now() end, ltrim(${param(body.phone ?? null)}, '+'), case when ${param(!!body.phone_confirm)} then now() end, ${param(body.user_metadata ?? {})})`);
        return Response.json({ id: "created" });
      }
      if (method === "PUT") {
        const set = body.phone ? `phone = ltrim(${param(body.phone)}, '+'), phone_confirmed_at = now()` : `email = ${param(body.email)}, email_confirmed_at = now()`;
        await run(`update auth.users set ${set} where id = ${param(name)}`);
      }
      args.length = 0;
      return Response.json((await run(`select id, email, phone from auth.users where id = ${param(name)}`)).rows[0]);
    }
    return await db.transaction(async (tx) => {
      await tx.exec("set local role service_role");
      if (url.pathname.includes("/rpc/")) {
        const call = Object.entries(body).map(([key, value]) => `${id(key)} => ${param(value)}`).join(",");
        return Response.json((await tx.query<{ value: unknown }>(`select public.${id(name)}(${call}) as value`, args)).rows[0].value);
      }
      const operators: Record<string, string> = { eq: "=", neq: "<>", lt: "<" };
      const filters = [...url.searchParams].filter(([key]) => !["select", "order", "columns"].includes(key)).map(([key, value]) => {
        const split = value.indexOf(".");
        return `${id(key)} ${operators[value.slice(0, split)]} ${param(value.slice(split + 1))}`;
      });
      const where = () => (filters.length ? ` where ${filters.join(" and ")}` : "");
      let sql = `select * from ${id(name)}${where()}`;
      if (method === "POST") sql = `insert into ${id(name)} (${Object.keys(body).map(id)}) values (${Object.values(body).map(param)}) returning *`;
      if (method === "PATCH") sql = `update ${id(name)} set ${Object.entries(body).map(([key, value]) => `${id(key)} = ${param(value)}`)}${where()} returning *`;
      if (method === "DELETE") sql = `delete from ${id(name)}${where()} returning *`;
      const { rows } = await tx.query(sql, args);
      return new Response(method === "HEAD" ? null : JSON.stringify(rows), {
        headers: { "content-type": "application/json", "content-range": `0-${rows.length}/${rows.length}` },
      });
    });
  } catch (error) {
    return Response.json({ message: (error as Error).message, code: "P0001" }, { status: 400 });
  }
};

// Google's side: real signatures from a key only this test holds.
const google = await generateKeyPair("RS256");
const stranger = await generateKeyPair("RS256");
const keys = createLocalJWKSet({ keys: [{ ...await exportJWK(google.publicKey), kid: "k", alg: "RS256" }] });
const now = () => Math.floor(Date.now() / 1000);
async function idToken(claims: Record<string, unknown>, { key = google.privateKey, audience = "test-project", authTime = now() } = {}) {
  return new SignJWT({ auth_time: authTime, ...claims }).setProtectedHeader({ alg: "RS256", kid: "k" })
    .setIssuer("https://securetoken.google.com/test-project").setAudience(audience).setIssuedAt().setExpirationTime("1h").sign(key);
}
const phoneToken = (uid: string, phone: string, options = {}) =>
  idToken({ sub: uid, phone_number: phone, firebase: { sign_in_provider: "phone" } }, options);
const googleToken = (uid: string, email: string, extra = {}) =>
  idToken({ sub: uid, email, email_verified: true, name: "Test Person", firebase: { sign_in_provider: "google.com" }, ...extra });

const app = express();
app.use(express.json());
app.use(createIdentityRouter({
  verifyToken: (token) => identityLib.verifyIdentityToken(token, keys),
}));
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

function browser() {
  const jar = new Map<string, string>();
  const call = async (method: string, path: string, body?: unknown, origin = base) => {
    const response = await realFetch(base + path, {
      method, body: body ? JSON.stringify(body) : undefined,
      headers: { origin, "content-type": "application/json", cookie: [...jar].map(([key, value]) => `${key}=${value}`).join("; ") },
    });
    for (const header of response.headers.getSetCookie()) {
      const [pair] = header.split(";");
      const [key, value] = pair.split("=");
      if (value) {
        assert.match(header, /HttpOnly/);
        assert.match(header, /SameSite=Lax/);
        jar.set(key, value);
      } else jar.delete(key);
    }
    return { status: response.status, body: await response.json().catch(() => null) as any };
  };
  return {
    call, jar,
    login: async (token: string) => call("POST", "/api/auth/identity", { idToken: token }),
    link: async (token: string) => call("POST", "/api/auth/identity", { idToken: token, purpose: "link" }),
    session: async () => (await call("GET", "/api/auth/session")).body,
  };
}
const oldAccount = async (email: string, confirmed = true) => (await db.query<{ id: string }>(
  "insert into auth.users (email, email_confirmed_at) values ($1, case when $2 then now() end) returning id", [email, confirmed])).rows[0].id;
const accounts = async () => (await db.query<{ n: number }>("select count(*)::int as n from auth.users")).rows[0].n;

try {
  // One path: the first sign-in creates the account.
  const ana = browser();
  const anaToken = await phoneToken("fb-ana", "+15550100001");
  assert.equal((await ana.session()).user, null);
  assert.deepEqual((await ana.login(anaToken)).body, { status: "active" });
  const anaSession = await ana.session();
  assert.equal(anaSession.user.phone, "15550100001");
  const anaId = anaSession.user.id as string;

  // The next sign-in opens the same account.
  const anaPhone = browser();
  assert.equal((await anaPhone.login(await phoneToken("fb-ana", "+15550100001"))).body.status, "active");
  assert.equal((await anaPhone.session()).user.id, anaId);

  // The server recognizes the data token everywhere through auth.getUser, and only while the session lives.
  const getUser = (token: string) => createServerSupabase(token).auth.getUser(token);
  assert.equal((await getUser(anaSession.accessToken)).data.user?.id, anaId);
  assert.equal((await getUser(`${anaSession.accessToken}x`)).data.user, null);
  const forged = await new SignJWT({ role: "authenticated", session_id: randomUUID() }).setProtectedHeader({ alg: "HS256" })
    .setIssuer("http://supabase.test/auth/v1").setAudience("authenticated").setSubject(anaId).setExpirationTime("1h")
    .sign(new TextEncoder().encode("s".repeat(40)));
  assert.equal((await getUser(forged)).data.user, null, "a token from the previous sign-in is refused");
  assert.equal(await identityLib.readDataToken(forged), null);

  // Refused proofs: wrong signature, wrong project, too old, unverified email, password sign-in, another site.
  const refused = [
    await phoneToken("x", "+15550100009", { key: stranger.privateKey }), await phoneToken("x", "+15550100009", { audience: "other" }),
    await phoneToken("x", "+15550100009", { authTime: now() - 600 }), await googleToken("x", "x@example.com", { email_verified: false }),
    await idToken({ sub: "x", email: "x@example.com", email_verified: true, firebase: { sign_in_provider: "password" } }), "not-a-token",
  ];
  for (const token of refused) assert.equal((await browser().login(token)).status, 401);
  assert.equal((await ana.call("POST", "/api/auth/identity", { idToken: anaToken }, "https://evil.test")).status, 403);
  assert.equal(await accounts(), 1);

  // An existing account opens through the Google account with its confirmed email, keeping its id.
  const bruno = await oldAccount("bruno@example.com");
  const brunoTab = browser();
  assert.equal((await brunoTab.login(await googleToken("g-bruno", "Bruno@example.com"))).body.status, "active");
  assert.equal((await brunoTab.session()).user.id, bruno);
  // An address nobody confirmed is not proof of who created that account.
  await oldAccount("unconfirmed@example.com", false);
  assert.equal((await browser().login(await googleToken("g-un", "unconfirmed@example.com"))).body.code, "account_recovery_required");

  // An old account adds a phone, and from then on the phone opens it too.
  const carla = await oldAccount("carla@example.com");
  const carlaTab = browser();
  await carlaTab.login(await googleToken("g-carla", "carla@example.com"));
  assert.equal((await carlaTab.link(await phoneToken("fb-carla", "+5511988887777"))).body.status, "active");
  const carlaPhone = browser();
  await carlaPhone.login(await phoneToken("fb-carla", "+5511988887777"));
  assert.equal((await carlaPhone.session()).user.id, carla);
  // There is no password sign-in.
  assert.equal((await browser().call("POST", "/api/auth/legacy", { email: "carla@example.com", password: "x" })).status, 404);

  // Linking: someone else's phone or Google is refused; a phone-only account gains a confirmed email.
  assert.equal((await ana.link(await phoneToken("fb-carla", "+5511988887777"))).body.code, "identity_conflict");
  assert.equal((await ana.link(await googleToken("g-bruno", "bruno@example.com"))).body.code, "identity_conflict");
  assert.equal((await ana.link(await googleToken("g-ana", "ana@example.com"))).body.status, "active");
  assert.ok((await ana.session()).user.email_confirmed_at);
  assert.deepEqual((await ana.call("GET", "/api/auth/methods")).body, { phone: "+15550100001", google: ["ana@example.com"] });
  assert.equal((await browser().call("GET", "/api/auth/methods")).status, 401);

  // A contact conflict during the second write must roll back the new binding.
  await db.exec("reset role; insert into auth.users(phone) values ('15550100999')");
  assert.equal((await ana.link(await phoneToken("fb-conflict", "+15550100999"))).body.code, "identity_conflict");
  await db.exec("reset role");
  assert.equal((await db.query("select * from identity_bindings where subject='fb-conflict'")).rows.length, 0);
  assert.equal((await ana.session()).user.phone, "15550100001");

  // A changed phone: other sessions end, the old number opens nothing, and its next owner can use it.
  assert.equal((await ana.link(await phoneToken("fb-ana-2", "+15550100002"))).body.status, "active");
  assert.equal((await ana.session()).user.id, anaId);
  assert.equal((await anaPhone.session()).user, null);
  const reused = browser();
  assert.equal((await reused.login(await phoneToken("fb-ana", "+15550100001"))).body.status, "active");
  assert.notEqual((await reused.session()).user.id, anaId);
  // The same holds when the number was changed outside the app, where the old link stays behind.
  await db.query("update auth.users set phone = '15550100005' where phone = '15550100001'");
  const stale = browser();
  await stale.login(await phoneToken("fb-ana", "+15550100001"));
  assert.notEqual((await stale.session()).user.id, (await reused.session()).user.id);
  // Replacing the phone needs a recent sign-in.
  await db.query("update public.identity_sessions set auth_time = now() - interval '10 minutes'");
  assert.equal((await ana.link(await phoneToken("fb-ana-3", "+15550100003"))).body.code, "reauthentication_required");

  // Two first sign-ins at once make one account.
  const before = await accounts();
  const twin = await phoneToken("fb-twin", "+15550100004");
  const twins = await Promise.all([browser().login(twin), browser().login(twin)]);
  assert.deepEqual(twins.map((result) => result.body.status), ["active", "active"]);
  assert.equal(await accounts(), before + 1);

  // Signing out ends the session at once, even for a data token already handed out.
  const last = (await ana.session()).accessToken;
  assert.equal((await ana.call("DELETE", "/api/auth/session")).status, 200);
  assert.equal((await ana.session()).user, null);
  assert.equal((await getUser(last)).data.user, null);
  // A banned account cannot enter, nor use a session it already had.
  await db.query("update auth.users set banned_until = now() + interval '1 day' where id = $1", [carla]);
  assert.equal((await carlaTab.session()).user, null);
  assert.equal((await browser().login(await phoneToken("fb-carla", "+5511988887777"))).body.code, "account_disabled");

  // An active session is renewed, but never past 90 days from the sign-in.
  await db.query("update public.identity_sessions set expires_at = now() + interval '1 day' where user_id = $1", [bruno]);
  await brunoTab.session();
  const life = async () => (await db.query<{ days: number }>("select extract(epoch from expires_at - now())::float / 86400 as days from public.identity_sessions where user_id = $1", [bruno])).rows[0].days;
  assert.ok(await life() > 29);
  await db.query("update public.identity_sessions set created_at = now() - interval '88 days', expires_at = now() + interval '1 day' where user_id = $1", [bruno]);
  await brunoTab.session();
  assert.ok(await life() < 2.1);

  // A long generation keeps writing as the same person after its token expired; a stranger's token is not renewed.
  const expired = await new SignJWT({ role: "authenticated", session_id: "s" }).setProtectedHeader({ alg: "HS256" }).setIssuer("xareable")
    .setAudience("authenticated").setSubject(anaId).setExpirationTime(now() - 60).sign(new TextEncoder().encode("s".repeat(40)));
  assert.equal(await identityLib.readDataToken(expired), null);
  assert.equal((await identityLib.readDataToken(await identityLib.renewDataToken(expired)))?.userId, anaId);
  assert.equal(await identityLib.renewDataToken("stranger"), "stranger");

  // The browser roles reach none of it.
  for (const role of ["anon", "authenticated"]) {
    for (const sql of ["select * from identity_sessions", "select * from identity_bindings", "select identity_session('x')",
      `select identity_resolve('i','s','phone','+15550100002',null,'${anaId}')`]) {
      await assert.rejects(db.transaction(async (tx) => {
        await tx.exec(`set local role ${role}`);
        await tx.query(sql);
      }), /permission denied/, `${role}: ${sql}`);
    }
  }

  // A person cannot give themselves a role, neither on a new profile nor on an existing one.
  const asUser = (sql: string) => db.transaction(async (tx) => {
    await tx.query("select set_config('test.uid', $1, true), set_config('test.role', 'authenticated', true)", [anaId]);
    await tx.exec("set local role authenticated");
    return (await tx.query(sql)).rows[0];
  });
  const plain = { is_admin: false, is_affiliate: false, is_business: false };
  const roles = "returning is_admin, is_affiliate, is_business";
  assert.deepEqual(await asUser(`insert into profiles (id, is_admin) values ('${anaId}', true) ${roles}`), plain);
  assert.deepEqual(await asUser(`update profiles set is_admin = true, is_business = true ${roles}`), plain);

  // With the switch off, nothing answers.
  process.env.AUTH_PROVIDER = "supabase";
  assert.equal((await browser().call("GET", "/api/auth/session")).status, 404);
  console.log("google identity: all checks passed");
} finally {
  server.close();
  await db.close();
}
