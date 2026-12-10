// No-network settings regression. Run with npx tsx scripts/test-generation-provider-settings.ts.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

const origin = "https://generation-test.supabase.co";
const serviceRole = "generation-test-service";
const withoutEncryption = process.argv.includes("--without-encryption");
process.env.NODE_ENV = "test";
process.env.SUPABASE_URL = origin;
process.env.SUPABASE_ANON_KEY = "generation-test-anon";
process.env.SUPABASE_SERVICE_ROLE_KEY = serviceRole;
if (withoutEncryption) {
  delete process.env.CREDENTIALS_ENCRYPTION_KEY;
} else {
  process.env.CREDENTIALS_ENCRYPTION_KEY = randomBytes(32).toString("hex");
}

const alice = "9c1fbfb0-d9d0-4bc2-b5cf-dc7cc0698f09";
const bob = "ba2c25bc-f709-4791-9d1a-5252e8673211";
const restrictedUser = "06a1ce0e-4218-455c-9cf4-93eb3974214e";
process.env.GENERATION_OPENAI_BYOK_USER_IDS = ` ${alice.toUpperCase()}, ${bob} `;
if (withoutEncryption) {
  process.env.GENERATION_PLATFORM_USER_IDS = bob;
} else {
  delete process.env.GENERATION_PLATFORM_USER_IDS;
}
const aliceKey = "sk-fixture-" + randomBytes(12).toString("hex");
const bobKey = "sk-fixture-" + randomBytes(12).toString("hex");
const replacement = "sk-fixture-" + randomBytes(12).toString("hex");

type Row = {
  user_id: string;
  provider: "default" | "openai";
  openai_key_ciphertext: string;
};

const rows = new Map<string, Row>();
let readError: "PGRST205" | "42501" | undefined;
let deleteDuringUpdate = false;
let fetchCount = 0;
let apiFailure = false;
const imageActions: string[] = [];
const chargedEvents: number[] = [];
let textCalls = 0;
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  fetchCount++;
  const request = new Request(input, init);
  const url = new URL(request.url);
  if (url.origin === "https://api.openai.com") {
    assert.equal(request.headers.get("authorization"), "Bearer " + replacement);
    const body = await request.json();
    assert.equal(body.store, false);
    if (url.pathname === "/v1/chat/completions") {
      textCalls++;
      assert.equal(body.messages[0].content, "Write a short sports caption.");
      if (apiFailure) return Response.json({ error: { message: "Sensitive provider response" } }, { status: 401 });
      return Response.json({
        model: "gpt-5.4-mini",
        choices: [{ message: { content: "Fixture caption." }, finish_reason: "stop" }],
      });
    }
    assert.equal(url.pathname, "/v1/responses");
    assert.equal(body.tools[0].type, "image_generation");
    assert.equal(body.tool_choice.type, "image_generation");
    assert.match(body.input[0].content[0].text, /stadium/);
    imageActions.push(body.tools[0].action);
    return Response.json({ output: [{ type: "image_generation_call", result: Buffer.from("fixture image").toString("base64") }] });
  }

  assert.equal(url.origin, origin, "unexpected network origin");
  if (url.pathname === "/auth/v1/user") {
    const session = request.headers.get("authorization");
    const userId = session === "Bearer fixture-alice-session" ? alice :
      session === "Bearer fixture-bob-session" ? bob :
        session === "Bearer fixture-restricted-session" ? restrictedUser : null;
    return userId
      ? Response.json({ id: userId, aud: "authenticated" })
      : Response.json({ message: "Invalid session" }, { status: 401 });
  }
  assert.equal(request.headers.get("authorization"), "Bearer " + serviceRole);
  if (url.pathname === "/rest/v1/profiles") {
    return Response.json([{ id: url.searchParams.get("id")?.slice(3), is_admin: false }]);
  }
  if (url.pathname === "/rest/v1/usage_events") {
    const event = await request.json();
    assert.equal(request.method, "POST");
    assert.equal(event.user_id, alice);
    assert.equal(event.cost_usd_micros, 0);
    assert.equal(event.metadata.billing_source, "openai_api");
    chargedEvents.push(event.charged_amount_micros);
    return Response.json({ id: "fixture-usage", cost_usd_micros: 0, charged_amount_micros: 0 });
  }
  assert.equal(url.pathname, "/rest/v1/user_generation_settings");

  if (request.method === "POST") {
    const row = await request.json() as Row;
    assert.equal(url.searchParams.get("on_conflict"), "user_id");
    assert.match(row.openai_key_ciphertext, /^enc:v1:/);
    rows.set(row.user_id, row);
    return new Response(null, { status: 201 });
  }

  const owner = url.searchParams.get("user_id");
  assert.ok(owner?.startsWith("eq."));
  const userId = owner!.slice(3);
  const row = rows.get(userId);
  if (request.method === "GET") {
    if (readError) {
      return Response.json({ code: readError, message: "Fixture database error" }, { status: 400 });
    }
    return Response.json(row ? [{ provider: row.provider, openai_key_ciphertext: row.openai_key_ciphertext }] : []);
  }
  if (request.method === "PATCH") {
    if (deleteDuringUpdate) {
      rows.delete(userId);
      deleteDuringUpdate = false;
      return Response.json([]);
    }
    const patch = await request.json() as Pick<Row, "provider">;
    if (row) row.provider = patch.provider;
    return Response.json(row ? [{ provider: row.provider }] : []);
  }
  assert.equal(request.method, "DELETE");
  rows.delete(userId);
  return new Response(null, { status: 204 });
};

try {
  const {
    deleteGenerationSettings,
    GenerationSettingsError,
    getSelectedOpenAIKey,
    isOpenAIGenerationFor,
    readGenerationSettings,
    updateGenerationSettings,
    withGenerationProvider,
  } = await import("../server/services/generation-settings.service.js");

  const hasStatus = (status: number) => (error: unknown) =>
    error instanceof GenerationSettingsError && error.status === status;
  const defaultSettings = { provider: "default", has_openai_key: false, providers: withoutEncryption ? [] : ["default", "openai"] };
  assert.deepEqual(await readGenerationSettings(alice), defaultSettings);

  if (withoutEncryption) {
    assert.deepEqual((await readGenerationSettings(bob)).providers, ["default"]);
    await assert.rejects(withGenerationProvider(alice, async () => assert.fail("disabled platform engine ran")), hasStatus(403));
    await assert.rejects(updateGenerationSettings(alice, { provider: "default" }), hasStatus(403));
    await assert.rejects(updateGenerationSettings(alice, { provider: "openai", openai_api_key: aliceKey }), hasStatus(503));
    assert.equal(rows.size, 0, "never writes an unencrypted key");
    console.log("PASS absent encryption configuration blocks OpenAI opt-in");
  } else {
    const enabledSettings = { provider: "openai", has_openai_key: true, providers: ["default", "openai"] };
    const { default: express } = await import("express");
    const { default: settingsRoutes } = await import("../server/routes/generation-settings.routes.js");
    const app = express();
    app.use(express.json());
    app.use(settingsRoutes);
    const server = app.listen(0, "127.0.0.1");
    try {
      if (!server.listening) {
        await new Promise<void>((resolve, reject) => {
          server.once("listening", resolve);
          server.once("error", reject);
        });
      }
      const address = server.address();
      assert.ok(address && typeof address === "object");
      const endpoint = "http://127.0.0.1:" + address.port + "/api/settings/generation-provider";
      const aliceHeaders = { Authorization: "Bearer fixture-alice-session", "Content-Type": "application/json" };
      const bobHeaders = { Authorization: "Bearer fixture-bob-session" };
      const restrictedHeaders = { Authorization: "Bearer fixture-restricted-session", "Content-Type": "application/json" };
      assert.equal((await originalFetch(endpoint)).status, 401);
      assert.deepEqual((await (await originalFetch(endpoint, { headers: restrictedHeaders })).json()).providers, ["default"]);
      assert.equal((await originalFetch(endpoint, {
        method: "PUT", headers: restrictedHeaders, body: JSON.stringify({ provider: "openai", openai_api_key: aliceKey }),
      })).status, 403);
      assert.equal(rows.has(restrictedUser), false);
      assert.equal((await originalFetch(endpoint, {
        method: "PUT", headers: aliceHeaders, body: JSON.stringify({ provider: "openai", openai_api_key: "invalid" }),
      })).status, 400);
      const saved = await originalFetch(endpoint, {
        method: "PUT", headers: aliceHeaders, body: JSON.stringify({ provider: "openai", openai_api_key: aliceKey }),
      });
      assert.equal(saved.status, 200);
      assert.equal(saved.headers.get("cache-control"), "no-store");
      assert.deepEqual(await saved.json(), enabledSettings);
      assert.deepEqual(await (await originalFetch(endpoint, { headers: bobHeaders })).json(), defaultSettings);
      assert.deepEqual(await (await originalFetch(endpoint, { method: "DELETE", headers: aliceHeaders })).json(), defaultSettings);
      console.log("PASS authenticated settings HTTP lifecycle and account ownership");
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
        server.closeAllConnections();
      });
    }
    await assert.rejects(updateGenerationSettings(alice, { provider: "openai" }), hasStatus(400));
    assert.deepEqual(await updateGenerationSettings(alice, { provider: "openai", openai_api_key: aliceKey }), enabledSettings);
    assert.deepEqual(await readGenerationSettings(alice), enabledSettings, "response contains status only");
    const originalCiphertext = rows.get(alice)?.openai_key_ciphertext;
    assert.ok(originalCiphertext && !originalCiphertext.includes(aliceKey));
    rows.set(restrictedUser, { user_id: restrictedUser, provider: "openai", openai_key_ciphertext: originalCiphertext });
    assert.deepEqual((await readGenerationSettings(restrictedUser)).providers, ["default"]);
    await assert.rejects(withGenerationProvider(restrictedUser, async () => assert.fail("disabled OpenAI engine ran")), hasStatus(403));
    await deleteGenerationSettings(restrictedUser);

    assert.deepEqual(await updateGenerationSettings(alice, { provider: "default" }), {
      ...defaultSettings, has_openai_key: true,
    });
    assert.deepEqual(await withGenerationProvider(alice, async () => getSelectedOpenAIKey()), undefined);
    assert.equal(rows.get(alice)?.openai_key_ciphertext, originalCiphertext, "reverting preserves saved key");
    assert.deepEqual(await updateGenerationSettings(alice, { provider: "openai" }), enabledSettings);
    assert.deepEqual(await updateGenerationSettings(alice, { provider: "openai", openai_api_key: replacement }), enabledSettings);
    assert.notEqual(rows.get(alice)?.openai_key_ciphertext, originalCiphertext);
    await updateGenerationSettings(bob, { provider: "openai", openai_api_key: bobKey });

    let entered = 0;
    let release!: () => void;
    const bothRunning = new Promise<void>(resolve => { release = resolve; });
    const recordFor = (userId: string, key: string, otherUserId: string) =>
      withGenerationProvider(userId, async () => {
        assert.equal(getSelectedOpenAIKey(), key);
        if (++entered === 2) release();
        await bothRunning;
        assert.equal(getSelectedOpenAIKey(), key, "concurrent account kept its own key");
        assert.equal(isOpenAIGenerationFor(userId), true);
        assert.equal(isOpenAIGenerationFor(otherUserId), false);
        const previousFetchCount = fetchCount;
        await withGenerationProvider(userId, async () => {
          assert.equal(getSelectedOpenAIKey(), undefined, "video path ignores the account preference");
          assert.equal(isOpenAIGenerationFor(userId), false);
        }, false);
        assert.equal(fetchCount, previousFetchCount, "video path skips the settings lookup");
        assert.equal(getSelectedOpenAIKey(), key, "video path preserves the enclosing scope");
      });

    await Promise.all([recordFor(alice, replacement, bob), recordFor(bob, bobKey, alice)]);
    assert.equal(getSelectedOpenAIKey(), undefined, "request context does not escape");

    const { chatCompletion } = await import("../server/services/ai-gateway.service.js");
    const { getActiveImageProvider } = await import("../server/services/image-provider.js");
    const { getOpenAIApiKey } = await import("../server/middleware/auth.middleware.js");
    const { recordUsageEvent } = await import("../server/quota.js");
    await withGenerationProvider(alice, async () => {
      const textRequest = {
        apiKey: "fixture-unused-gateway-key",
        model: "fixture-existing-model",
        messages: [{ role: "user" as const, content: "Write a short sports caption." }],
      };
      assert.equal((await chatCompletion(textRequest)).text, "Fixture caption.");
      const resolved = await getOpenAIApiKey(null);
      assert.equal(resolved.key, replacement);
      const provider = await getActiveImageProvider();
      assert.equal(provider.name, "openai");
      const image = await provider.generate({ apiKey: resolved.key!, aspectRatio: "4:5", prompt: "Draw a stadium." });
      assert.equal(image.buffer.toString(), "fixture image");
      await provider.edit({
        apiKey: resolved.key!, prompt: "Reframe the stadium.",
        currentImage: { data: image.buffer.toString("base64"), mimeType: "image/png" },
      });
      await recordUsageEvent(alice, null, "generate", { text_input_tokens: 10 }, undefined, 250);
      apiFailure = true;
      await assert.rejects(chatCompletion(textRequest), (error: unknown) =>
        error instanceof Error && /rejected this API key/.test(error.message) &&
        !/Sensitive provider response/.test(error.message));
    });
    assert.equal(textCalls, 2, "OpenAI authentication failure must not retry or fall back");
    assert.deepEqual(imageActions, ["generate", "edit"]);
    assert.deepEqual(chargedEvents, [0], "OpenAI BYOK avoids a second Xareable charge");
    console.log("PASS selected provider text, image, edit, no paid fallback, and zero platform charge");
    const bobRow = rows.get(bob)!;
    bobRow.openai_key_ciphertext = "enc:v1:corrupted";
    await assert.rejects(withGenerationProvider(bob, async () => assert.fail("corrupt secret ran")), hasStatus(503));

    deleteDuringUpdate = true;
    await assert.rejects(updateGenerationSettings(alice, { provider: "openai" }), hasStatus(409));
    await updateGenerationSettings(alice, { provider: "openai", openai_api_key: replacement });
    assert.deepEqual(await deleteGenerationSettings(alice), defaultSettings);
    assert.deepEqual(await readGenerationSettings(alice), defaultSettings);
    assert.equal(rows.has(alice), false);
    assert.equal(rows.has(bob), true, "deletion isolated to the requesting account");

    readError = "PGRST205";
    assert.deepEqual(await readGenerationSettings(alice), { ...defaultSettings, providers: ["default"] });
    assert.equal(await withGenerationProvider(alice, async () => getSelectedOpenAIKey()), undefined);
    await assert.rejects(updateGenerationSettings(alice, { provider: "openai", openai_api_key: aliceKey }), hasStatus(503));
    readError = "42501";
    await assert.rejects(readGenerationSettings(alice), hasStatus(503));
    console.log("PASS account settings, encrypted key lifecycle, concurrent scoping, and unavailable storage");
  }
} finally {
  globalThis.fetch = originalFetch;
}

if (!withoutEncryption) {
  const result = spawnSync(process.execPath, [
    ...process.execArgv,
    fileURLToPath(import.meta.url),
    "--without-encryption",
  ], { stdio: "inherit" });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, "unencrypted configuration regression");
}
