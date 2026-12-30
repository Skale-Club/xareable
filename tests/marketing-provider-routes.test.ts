import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import express from "express";

test("admin GA4 and Facebook Dataset routes preserve settings, authorization and connection checks", async t => {
  const dbOrigin = "https://marketing-provider-fixture.invalid";
  const gaPath = "/api/admin/ga4";
  const fbPath = "/api/admin/facebook-dataset";
  const adminId = "65081c39-5d7b-4c6d-a419-0c2655f41d05";
  const viewerId = "1d9dd9c4-a16d-4ba0-8576-f38515274b06";
  const legacyEnabledAt = "2026-12-01T12:00:00.000Z";
  const legacyToken = "old-fixture-token";
  const storedSecret = crypto.randomUUID();
  const realFetch = globalThis.fetch;
  type Settings = Record<string, unknown> & { id: string; integration_type: string };
  const settings = new Map<string, Settings>();
  settings.set("legacy-fb", {
    id: "legacy-fb", integration_type: "facebook", enabled: true, enabled_at: legacyEnabledAt,
    location_id: "legacy-dataset", api_key: legacyToken, custom_field_mappings: { test_event_code: " LEGACY " },
  });

  process.env.SUPABASE_URL = dbOrigin;
  process.env.SUPABASE_ANON_KEY = "fixture-anon";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "fixture-service";
  let settingsRequests = 0;
  const providerRequests: { url: URL; body: any }[] = [];
  let ga4Response: unknown = { validationMessages: [{ severity: "WARNING", description: "Nonblocking warning" }] };
  let facebookResponse: unknown = { events_received: 1 };

  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.origin === "https://www.google-analytics.com" || url.origin === "https://graph.facebook.com") {
      providerRequests.push({ url, body: await request.json() });
      assert.equal(request.method, "POST");
      assert.equal(request.headers.get("content-type"), "application/json");
      return Response.json(url.hostname === "www.google-analytics.com" ? ga4Response : facebookResponse);
    }
    assert.equal(url.origin, dbOrigin);
    const authorization = request.headers.get("authorization");
    if (url.pathname === "/auth/v1/user") {
      const id = authorization === "Bearer fixture-admin" ? adminId : viewerId;
      return Response.json({ id, email: "fixture@example.invalid" });
    }
    if (url.pathname === "/rest/v1/profiles") {
      return Response.json({ is_admin: url.searchParams.get("id") === `eq.${adminId}` });
    }

    assert.equal(authorization, "Bearer fixture-service");
    assert.equal(url.pathname, "/rest/v1/integration_settings");
    settingsRequests++;
    if (request.method === "POST") {
      const data = await request.json();
      const entry = { ...data, id: data.integration_type };
      settings.set(entry.id, entry);
      return Response.json(entry);
    }
    if (request.method === "PATCH") {
      const id = url.searchParams.get("id")?.slice(3) ?? "";
      const existing = settings.get(id);
      assert.ok(existing);
      Object.assign(existing, await request.json());
      return url.searchParams.has("select") ? Response.json(existing) : new Response(null, { status: 204 });
    }
    const type = url.searchParams.get("integration_type");
    if (type === "eq.ga4") return Response.json(settings.has("ga4") ? [settings.get("ga4")] : []);
    assert.equal(type, "in.(facebook_dataset,facebook)");
    assert.equal(url.searchParams.get("order"), "updated_at.desc.nullslast");
    assert.equal(url.searchParams.get("limit"), "1");
    return Response.json([settings.get("legacy-fb")]);
  });

  const { default: integrations } = await import("../server/routes/integrations.routes.js");
  const app = express();
  app.use(express.json(), integrations);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  function request(method: string, path: string, body?: unknown, token: string | null = "fixture-admin") {
    return realFetch(base + path, {
      method,
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  for (const path of [gaPath, fbPath]) {
    for (const [method, suffix] of [["GET", ""], ["PUT", ""], ["POST", "/test"]]) {
      assert.equal((await request(method, path + suffix, undefined, null)).status, 401);
      assert.equal((await request(method, path + suffix, undefined, "fixture-viewer")).status, 403);
    }
  }
  assert.equal(settingsRequests, 0);
  assert.equal(providerRequests.length, 0);
  assert.equal((await request("GET", "/api/admin/integrations/status", undefined, null)).status, 401);

  assert.equal((await (await request("GET", gaPath)).json()).connection_status, "not_configured");
  assert.equal((await request("PUT", gaPath, { enabled: "yes" })).status, 400);
  const missingGa4 = await request("POST", gaPath + "/test");
  assert.equal(missingGa4.status, 400);
  assert.deepEqual(await missingGa4.json(), { success: false, message: "Measurement ID and API Secret are required" });
  const savedGa4 = await request("PUT", gaPath, { enabled: true, measurement_id: "G-FIXTURE", api_secret: storedSecret });
  assert.equal(savedGa4.status, 200);
  assert.deepEqual(await savedGa4.json(), {
    configured: true, enabled: true, measurement_id: "G-FIXTURE", api_secret_masked: storedSecret.slice(0, 4) + "••••••••" + storedSecret.slice(-4),
    last_tested_at: null, connection_status: "connected",
  });
  ga4Response = { validationMessages: [{ severity: "error", description: "Invalid fixture property" }] };
  const rejectedGa4 = await request("POST", gaPath + "/test");
  assert.equal(rejectedGa4.status, 400);
  assert.deepEqual(await rejectedGa4.json(), { success: false, message: "Invalid fixture property" });
  assert.equal(settings.get("ga4")?.last_sync_at, undefined);
  ga4Response = { validationMessages: [{ severity: "WARNING" }] };
  assert.equal((await request("POST", gaPath + "/test", { measurement_id: "G-OVERRIDE", api_secret: "fixture & debug" })).status, 200);
  assert.ok(settings.get("ga4")?.last_sync_at);
  assert.equal(providerRequests[0].url.pathname, "/debug/mp/collect");
  assert.equal(providerRequests[0].url.searchParams.get("api_secret"), storedSecret);
  assert.equal(providerRequests[0].body.events[0].name, "admin_integration_test");
  assert.equal(providerRequests[1].url.searchParams.get("measurement_id"), "G-OVERRIDE");
  assert.equal(providerRequests[1].url.searchParams.get("api_secret"), "fixture & debug");

  const legacy = await (await request("GET", fbPath)).json();
  assert.deepEqual(legacy, {
    configured: true, enabled: true, dataset_id: "legacy-dataset", access_token_masked: "old-••••••••oken",
    test_event_code: "LEGACY", last_tested_at: null, connection_status: "connected",
  });
  facebookResponse = { error: { message: "Fixture token rejected" } };
  const rejectedFacebook = await request("POST", fbPath + "/test");
  assert.equal(rejectedFacebook.status, 400);
  assert.deepEqual(await rejectedFacebook.json(), { success: false, message: "Fixture token rejected" });
  assert.equal(settings.get("legacy-fb")?.last_sync_at, undefined);
  assert.equal(providerRequests[2].url.pathname, "/v20.0/legacy-dataset/events");
  assert.equal(providerRequests[2].body.access_token, legacyToken);
  assert.equal(providerRequests[2].body.test_event_code, "LEGACY");
  assert.equal(providerRequests[2].body.data[0].event_name, "admin_integration_test");

  facebookResponse = { events_received: 1 };
  assert.equal((await request("POST", fbPath + "/test", { test_event_code: null })).status, 200);
  assert.equal(providerRequests[3].body.test_event_code, undefined);
  assert.ok(settings.get("legacy-fb")?.last_sync_at);
  const savedFacebook = await request("PUT", fbPath, { enabled: true, dataset_id: "updated-dataset", test_event_code: null });
  assert.equal(savedFacebook.status, 200);
  assert.equal((await savedFacebook.json()).test_event_code, null);
  assert.equal(settings.get("legacy-fb")?.integration_type, "facebook_dataset");
  assert.equal(settings.get("legacy-fb")?.location_id, "updated-dataset");
  assert.equal(settings.get("legacy-fb")?.enabled_at, legacyEnabledAt);
  assert.equal(settings.get("legacy-fb")?.api_key, legacyToken);
  assert.equal(settings.size, 2);
  assert.equal(providerRequests.length, 4);
});
