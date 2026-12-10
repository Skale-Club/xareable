import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import express from "express";

for (const category of ["champion", "news"] as const) test(category + ": publishes only after an authorized review and refuses a stale source", async (t) => {
  const editor = "00000000-0000-4000-8000-000000000001";
  const other = "00000000-0000-4000-8000-000000000002";
  const draftId = "00000000-0000-4000-8000-000000000003";
  const account = "00000000-0000-4000-8000-000000000004";
  const articleId = "b".repeat(32);
  const now = "2026-12-08T20:00:00.000+00:00";
  const next = "2026-12-08T20:01:00.000+00:00";
  Object.assign(process.env, {
    SIMULAGOL_EDITOR_ID: editor, SIMULAGOL_INSTAGRAM_ACCOUNT_ID: account,
    SUPABASE_URL: "https://supabase.test", SUPABASE_SERVICE_ROLE_KEY: "test-role", SUPABASE_ANON_KEY: "test-anon",
  });
  const { default: router } = await import("../server/routes/simulagol-editorial.routes.js");
  const app = express().use(express.json(), router);
  const listener = app.listen(0, "127.0.0.1");
  await once(listener, "listening");
  t.after(() => listener.close());
  const address = listener.address();
  assert.ok(address && typeof address === "object");
  const base = "http://127.0.0.1:" + address.port + "/api/simulagol-editorial";
  const nativeFetch = globalThis.fetch;
  const officialAccount = { id: account, connection_mode: "byok", zernio_account_id: "official-ig", platform: "instagram" };
  const article = {
    id: articleId, version: 1, competition: "league", headline: "A public news story",
    paragraphs: ["Published game facts."], publishedAt: now,
    ...(category === "champion" && { milestone: "championship", evidence: [{ kind: "official_trophy_award", sourceIds: ["award-1"] }] }),
  };
  let draft: Record<string, unknown> | null = null;
  let post: Record<string, unknown> | null = null;
  let callsToProvider = 0;
  let withdrawn = false;
  let rejectDelivery = false;
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.host === "api.simulagol.com") {
      return withdrawn && url.searchParams.get("editorial") === "1" ? new Response(null, { status: 404 }) : Response.json(article);
    }
    if (url.host === "zernio.com") {
      callsToProvider++;
      assert.equal(url.pathname, "/api/v1/posts");
      assert.equal(request.headers.get("x-request-id"), draftId);
      const body = await request.json();
      assert.equal(body.publishNow, true);
      assert.equal(body.platforms[0].accountId, "official-ig");
      if (rejectDelivery) return Response.json({ error: "Refused" }, { status: 422 });
      return Response.json({ post: { _id: "publication-1", status: "published" } });
    }
    if (url.pathname === "/auth/v1/user") {
      return Response.json({ id: request.headers.get("authorization") === "Bearer editorial" ? editor : other });
    }
    const table = url.pathname.split("/").at(-1);
    const body = ["PATCH", "POST"].includes(request.method) ? await request.json() : null;
    switch (table) {
      case "profiles": return Response.json([{ id: editor }]);
      case "simulagol_editorial_drafts":
        if (request.method === "POST" && !draft) {
          draft = { ...body, id: draftId, updated_at: now, state: "review", custom_artwork_url: "https://media.test/news.jpg" };
        } else if (request.method === "PATCH") {
          draft = { ...draft, ...body, updated_at: next };
        }
        return Response.json(request.headers.get("accept")?.includes("object+json") ? draft : draft ? [draft] : []);
      case "claim_simulagol_editorial":
        if (draft?.state !== "review" || draft.updated_at !== body.p_updated) return Response.json([]);
        draft = { ...draft, state: "sending" };
        return Response.json([draft]);
      case "social_accounts": return Response.json([officialAccount]);
      case "user_zernio_settings": return Response.json([{ api_key: "test-key" }]);
      case "posts":
        if (request.method === "POST") post = body;
        return Response.json(post ? [post] : []);
      case "post_publications": return Response.json([]);
      default: throw new Error("Unexpected test request: " + url.pathname);
    }
  });
  const call = (path: string, body: unknown, token = "editorial") => nativeFetch(base + path, {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + token }, body: JSON.stringify(body),
  });
  const source = "https://simulagol.com/news/articles/" + articleId + "/";
  assert.equal((await call("/import", { url: source }, "other")).status, 403);
  const imported = await call("/import", { url: source });
  assert.equal(imported.status, 200);
  assert.equal((await imported.json()).category, category);
  assert.equal((await call("/import", { url: source })).status, 200);
  assert.equal(callsToProvider, 0);
  article.version++;
  const publish = "/drafts/" + draftId + "/publish";
  assert.equal((await call(publish, { updated_at: now })).status, 409);
  assert.equal(callsToProvider, 0);
  withdrawn = true;
  assert.equal((await call(publish, { updated_at: next })).status, 409);
  assert.equal(callsToProvider, 0);
  withdrawn = false;
  rejectDelivery = true;
  assert.equal((await call(publish, { updated_at: next })).status, 409);
  assert.equal(callsToProvider, 1);
  rejectDelivery = false;
  const accepted = await call(publish, { updated_at: next });
  assert.equal(accepted.status, 204, await accepted.text());
  assert.equal(callsToProvider, 2);
  assert.equal((await call(publish, { updated_at: next })).status, 409);
  assert.equal(callsToProvider, 2);
});
