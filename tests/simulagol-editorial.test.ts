import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import express from "express";

// The newsroom runs inside the SimulaGol company workspace: owners and managers edit, and posts go out
// through the workspace's Zernio connection (2026-12-10).
for (const category of ["champion", "news"] as const) test(category + ": publishes only after an authorized review and refuses a stale source", async (t) => {
  const owner = "00000000-0000-4000-8000-000000000001";
  const outsider = "00000000-0000-4000-8000-000000000002";
  const draftId = "00000000-0000-4000-8000-000000000003";
  const manager = "00000000-0000-4000-8000-000000000005";
  const workspace = "00000000-0000-4000-8000-000000000006";
  const articleId = "b".repeat(32);
  const now = "2026-12-08T20:00:00.000+00:00";
  const next = "2026-12-08T20:01:00.000+00:00";
  delete process.env.SIMULAGOL_EDITOR_ID;
  delete process.env.SIMULAGOL_INSTAGRAM_ACCOUNT_ID;
  Object.assign(process.env, {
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
  const article = {
    id: articleId, version: 1, competition: "league", headline: "A public news story",
    paragraphs: ["Published game facts."], publishedAt: now,
    ...(category === "champion" && { milestone: "championship", evidence: [{ kind: "official_trophy_award", sourceIds: ["award-1"] }] }),
  };
  const users: Record<string, string> = { owner, manager, outsider };
  const roles: Record<string, string> = { [owner]: "owner", [manager]: "manager" };
  let draft: Record<string, unknown> | null = null;
  let post: Record<string, unknown> | null = null;
  let publication: Record<string, unknown> | null = null;
  let publications = 0;
  let callsToProvider = 0;
  let withdrawn = false;
  let rejectDelivery = false;
  const reply = (request: Request, rows: unknown[]) =>
    Response.json(request.headers.get("accept")?.includes("object+json") ? rows[0] ?? null : rows);
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.host === "api.simulagol.com") {
      return withdrawn && url.searchParams.get("editorial") === "1" ? new Response(null, { status: 404 }) : Response.json(article);
    }
    if (url.host === "zernio.com") {
      if (url.pathname === "/api/v1/accounts") {
        assert.equal(url.searchParams.get("profileId"), "profile-1");
        return Response.json({ accounts: [
          { _id: "official-ig", platform: "instagram", username: "simulagol", displayName: "SimulaGol", profileId: "profile-1", isActive: true },
        ] });
      }
      callsToProvider++;
      assert.equal(url.pathname, "/api/v1/posts");
      assert.equal(request.headers.get("x-request-id"), publication?.id);
      const body = await request.json();
      assert.equal(body.publishNow, true);
      assert.deepEqual(body.platforms, [{ platform: "instagram", accountId: "official-ig" }]);
      if (rejectDelivery) return Response.json({ error: "Refused" }, { status: 422 });
      return Response.json({ post: { _id: "publication-1", status: "published" } });
    }
    if (url.pathname === "/auth/v1/user") {
      return Response.json({ id: users[request.headers.get("authorization")?.replace("Bearer ", "") ?? ""] ?? outsider });
    }
    const table = url.pathname.split("/").at(-1);
    const body = ["PATCH", "POST"].includes(request.method) ? await request.json() : null;
    switch (table) {
      case "profiles": return Response.json([{ id: owner }]);
      case "workspaces":
        assert.equal(url.searchParams.get("slug"), "eq.simulagol");
        return reply(request, [{ id: workspace, created_by: owner }]);
      case "workspace_members": {
        const user = url.searchParams.get("user_id")?.replace("eq.", "") ?? "";
        return reply(request, roles[user] ? [{ role: roles[user] }] : []);
      }
      case "workspace_zernio_settings": return reply(request, [{ api_key_ciphertext: "test-key", profile_id: "profile-1" }]);
      case "simulagol_editorial_settings": return reply(request, []);
      case "simulagol_editorial_drafts":
        if (request.method === "POST" && !draft) {
          draft = { ...body, id: draftId, updated_at: now, state: "review", custom_artwork_url: "https://media.test/news.jpg" };
        } else if (request.method === "PATCH") {
          draft = { ...draft, ...body, updated_at: next };
        }
        return reply(request, draft ? [draft] : []);
      case "claim_simulagol_editorial":
        if (draft?.state !== "review" || draft.updated_at !== body.p_updated) return Response.json([]);
        draft = { ...draft, state: "sending" };
        return Response.json([draft]);
      case "workspace_posts":
        if (request.method === "POST") {
          assert.equal(body.workspace_id, workspace);
          post = body;
        } else if (request.method === "DELETE") {
          post = null;
          publication = null;
        }
        return reply(request, post ? [post] : []);
      case "reserve_workspace_publication":
        assert.equal(body.p_workspace_id, workspace);
        if (!post) return Response.json(null);
        if (publication) return Response.json({ reserved: false, status: publication.status });
        publication = { id: "00000000-0000-4000-8000-00000000010" + ++publications, post_id: post.id, status: "sending" };
        return Response.json({ reserved: true, id: publication.id, caption: post.caption, image_url: post.image_url });
      case "workspace_post_publications":
        if (request.method === "PATCH" && publication) publication = { ...publication, ...body };
        return reply(request, publication ? [publication] : []);
      default: throw new Error("Unexpected test request: " + url.pathname);
    }
  });
  const call = (path: string, body: unknown, token = "owner") => nativeFetch(base + path, {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + token }, body: JSON.stringify(body),
  });
  const source = "https://simulagol.com/news/articles/" + articleId + "/";
  assert.equal((await call("/import", { url: source }, "outsider")).status, 403);
  const imported = await call("/import", { url: source });
  assert.equal(imported.status, 200);
  assert.equal((await imported.json()).category, category);
  assert.equal((await call("/import", { url: source }, "manager")).status, 200);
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
  const refused = await call(publish, { updated_at: next }, "manager");
  assert.equal(refused.status, 409, await refused.text());
  assert.equal(callsToProvider, 1);
  assert.equal(draft?.state, "review");
  assert.equal(publication, null, "a refused attempt is discarded so the draft can be sent again");
  rejectDelivery = false;
  const accepted = await call(publish, { updated_at: next });
  assert.equal(accepted.status, 204, await accepted.text());
  assert.equal(callsToProvider, 2);
  assert.equal(draft?.state, "submitted");
  assert.equal(post?.created_by, owner);
  assert.equal((await call(publish, { updated_at: next })).status, 409);
  assert.equal((await call("/drafts/" + draftId + "/retry", {})).status, 409);
  assert.equal(callsToProvider, 2);
  const queue = await nativeFetch(base, { headers: { authorization: "Bearer manager" } });
  assert.equal(queue.status, 200);
  const { account, drafts } = await queue.json();
  assert.equal(account, "SimulaGol");
  assert.equal(drafts[0].publication.status, "published");
});

test("the newsroom is unavailable without the SimulaGol workspace", async (t) => {
  Object.assign(process.env, {
    SIMULAGOL_WORKSPACE_SLUG: "missing-workspace",
    SUPABASE_URL: "https://supabase.test", SUPABASE_SERVICE_ROLE_KEY: "test-role", SUPABASE_ANON_KEY: "test-anon",
  });
  t.after(() => { delete process.env.SIMULAGOL_WORKSPACE_SLUG; });
  const { default: router } = await import("../server/routes/simulagol-editorial.routes.js");
  const listener = express().use(express.json(), router).listen(0, "127.0.0.1");
  await once(listener, "listening");
  t.after(() => listener.close());
  const address = listener.address();
  assert.ok(address && typeof address === "object");
  const nativeFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(new Request(input, init).url);
    assert.equal(url.pathname.split("/").at(-1), "workspaces");
    return Response.json(null);
  });
  const response = await nativeFetch("http://127.0.0.1:" + address.port + "/api/simulagol-editorial");
  assert.equal(response.status, 404);
});
