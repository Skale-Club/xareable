import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import express from "express";
import { mountPrivateRest, privateRestEnabled, privateRestFetch } from "../server/lib/private-rest.js";

const origin = "http://xareable-postgrest:3000";
const env = {
  XAREABLE_PRIVATE_REST: "true",
  AUTH_PROVIDER: "google",
  DATABASE_URL: "postgresql://localhost/test",
  SUPABASE_URL: origin,
  SUPABASE_ANON_KEY: "anon",
  SUPABASE_SERVICE_ROLE_KEY: "admin",
};

test("private REST is opt-in and requires the fixed origin and Google Identity", () => {
  assert.equal(privateRestEnabled({}), false);
  assert.equal(privateRestEnabled(env), true);
  assert.throws(() => privateRestEnabled({ ...env, AUTH_PROVIDER: "supabase" }));
  assert.throws(() => privateRestEnabled({ ...env, SUPABASE_URL: origin + "/rest/v1" }));
  assert.throws(() => privateRestEnabled({ ...env, SUPABASE_URL: "http://other:3000" }));
  assert.throws(() => privateRestEnabled({ ...env, SUPABASE_ANON_KEY: env.SUPABASE_SERVICE_ROLE_KEY }));
});

test("server fetch rewrites the REST prefix and blocks other destinations", async (t) => {
  const upstream = t.mock.method(globalThis, "fetch", async () => Response.json({ ok: true }));
  const req = new Request(origin + "/rest/v1/rpc/test?key=test", {
    method: "POST", headers: { authorization: "Bearer admin", cookie: "session=private" }, body: "{}",
  });
  await privateRestFetch(req);
  const [[forwarded, options]] = upstream.mock.calls.map(({ arguments: args }) =>
    args as unknown as [Request, RequestInit]);
  assert.equal(forwarded.url, origin + "/rpc/test?key=test");
  assert.equal(forwarded.method, "POST");
  assert.equal(await forwarded.text(), "{}");
  const headers = new Headers(options.headers);
  assert.equal(headers.get("authorization"), "Bearer admin");
  assert.equal(headers.has("cookie"), false);
  assert.equal(options.redirect, "error");

  for (const url of [origin + "/auth/v1/user", origin + "/rest/v1", "http://other:3000/rest/v1/posts"]) {
    await assert.rejects(() => privateRestFetch(url), /Invalid private REST request/);
  }
  assert.equal(upstream.mock.callCount(), 1);
});

test("browser REST checks live tokens and proxies only allowlisted requests and responses", async (t) => {
  let session = true;
  let verified = 0;
  const upstream = t.mock.fn<typeof fetch>(async (target) => {
    if (String(target).includes("redirect")) {
      return new Response(null, { status: 302, headers: { location: "http://other:3000" } });
    }
    if (String(target).includes("html")) return new Response("<script>alert(1)</script>", {
      headers: { "content-type": "text/html" },
    });
    if (String(target).includes("conflict")) {
      return Response.json({ code: "23505", message: "private database error" }, { status: 409 });
    }
    return Response.json([{ id: 1 }], {
      headers: { "content-range": "0-0/1", "set-cookie": "secret=1", "x-private": "secret" },
    });
  });
  const app = express();
  mountPrivateRest(app, env, {
    fetch: upstream,
    async verifyToken(token) {
      verified++;
      return token === "session" && session;
    },
  });
  app.use(express.json());
  const server = app.listen(0, "127.0.0.1");
  t.after(() => { server.closeAllConnections(); server.close(); });
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  const request = (path: string, init?: RequestInit) => fetch(`http://127.0.0.1:${address.port}${path}`, init);

  const response = await request("/rest/v1/posts?select=id%2Ccaption", {
    method: "PATCH",
    headers: {
      authorization: "Bearer session", cookie: "session=private", prefer: "return=representation",
      "x-forwarded-host": "other", "content-type": "application/json", "content-profile": "public",
    },
    body: '{"caption":"test"}',
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), [{ id: 1 }]);
  assert.equal(response.headers.get("content-range"), "0-0/1");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("set-cookie"), null);
  assert.equal(response.headers.get("x-private"), null);
  const [target, options] = upstream.mock.calls[0].arguments;
  assert.equal(target, origin + "/posts?select=id%2Ccaption");
  const headers = new Headers(options?.headers);
  assert.equal(headers.has("cookie"), false);
  assert.equal(headers.has("x-forwarded-host"), false);
  assert.equal(headers.get("prefer"), "return=representation");
  assert.equal(String(options?.body), '{"caption":"test"}');
  assert.equal(options?.redirect, "error");

  session = false;
  for (const token of [undefined, "session", "admin", "unknown"]) {
    const rejected = await request("/rest/v1/posts", {
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
    assert.equal(rejected.status, 401);
  }
  assert.equal(verified, 3);
  const anon = { authorization: "Bearer anon" };
  assert.equal((await request("/rest/v1/posts", { headers: anon, method: "OPTIONS" })).status, 405);
  assert.equal((await request("/rest/v1", { headers: anon })).status, 404);
  assert.equal((await request("/rest/v1/%2fposts", { headers: anon })).status, 404);
  assert.equal((await request("/rest/v1/posts/extra", { headers: anon })).status, 404);
  assert.equal((await request("/rest/v1/posts", { headers: { ...anon, "accept-profile": "private" } })).status, 406);
  assert.equal((await request("/rest/v1/posts", { headers: { ...anon, "sec-fetch-site": "cross-site" } })).status, 403);
  assert.equal(upstream.mock.callCount(), 1);

  for (const path of ["/rest/v1/redirect", "/rest/v1/html"]) {
    assert.equal((await request(path, { headers: anon })).status, 502);
  }
  assert.deepEqual(await (await request("/rest/v1/conflict", { headers: anon })).json(), {
    code: "23505", message: "The data request failed.",
  });
  assert.equal((await request("/rest/v1/rpc/test", { headers: anon })).status, 200);
  assert.equal(verified, 3);
});
