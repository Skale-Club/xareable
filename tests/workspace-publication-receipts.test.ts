import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("workspace receipt checks are bounded, read-only at Zernio, and safe to repeat", async t => {
  const origin = "https://workspace-receipts-fixture.invalid";
  process.env.SUPABASE_URL = origin;
  process.env.SUPABASE_ANON_KEY = "fixture-anon";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "fixture-service";
  const { reconcileWorkspacePublicationReceipts, refreshWorkspacePublication } = await import("../server/services/workspace-publication.service.js");
  const { createAdminSupabase } = await import("../server/supabase.js");
  const now = new Date();
  const date = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
  const workspaceId = randomUUID();
  const warnings = t.mock.method(console, "warn", () => {});
  const providerRequests: string[] = [];
  const externalIdQueries: string[] = [];
  const rows = new Map<string, ReturnType<typeof fixtureReceipt>>();
  let providerRecovered = false;

  function fixtureReceipt(providerPostId: string | null, status = "submitted", due = date(-10)) {
    return {
      id: randomUUID(), workspace_id: workspaceId, post_id: randomUUID(), status,
      profile_id: "fixture-profile", provider_post_id: providerPostId,
      created_at: date(-90).toISOString(), next_receipt_check_at: due.toISOString(),
      receipt_check_attempts: 0, receipt_alerted_at: null,
    };
  }
  const published = fixtureReceipt("published");
  const rejected = fixtureReceipt("rejected");
  const missing = fixtureReceipt("missing");
  const temporary = fixtureReceipt("temporary");
  const sending = fixtureReceipt(null, "sending");
  const fresh = fixtureReceipt(null, "sending", date(2));
  for (const row of [published, rejected, missing, temporary, sending, fresh]) rows.set(row.id, row);

  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.origin === "https://zernio.com") {
      providerRequests.push(request.method);
      assert.equal(request.method, "GET");
      if (url.pathname === "/api/v1/posts") {
        assert.equal(url.searchParams.get("profileId"), "fixture-profile");
        assert.equal(url.searchParams.get("externalId"), sending.id);
        externalIdQueries.push(sending.id);
        return Response.json({ posts: [{ _id: "recovered", status: "published", externalId: sending.id }] });
      }
      const id = url.pathname.split("/").at(-1);
      if (id === "missing") return Response.json({ error: "Missing receipt" }, { status: 404 });
      if (id === "temporary" && !providerRecovered) return Response.json({ error: "Unavailable" }, { status: 503 });
      return Response.json({ post: { _id: id, status: id === "rejected" ? "failed" : "published" } });
    }

    assert.equal(url.origin, origin);
    if (url.pathname === "/rest/v1/workspace_zernio_settings") {
      assert.equal(url.searchParams.get("workspace_id"), "eq." + workspaceId);
      return Response.json([{ api_key_ciphertext: "fixture-key", profile_id: "fixture-profile" }]);
    }
    assert.equal(url.pathname, "/rest/v1/workspace_post_publications");
    if (request.method === "PATCH") {
      const body = await request.json();
      const row = rows.get(url.searchParams.get("id")?.slice(3) ?? "");
      if (!row || url.searchParams.get("status") !== `eq.${row.status}` ||
          url.searchParams.get("next_receipt_check_at") !== `eq.${row.next_receipt_check_at}`) return Response.json([]);
      Object.assign(row, body);
      return Response.json([{ id: row.id }]);
    }
    const postId = url.searchParams.get("post_id")?.slice(3);
    if (postId) return Response.json([...rows.values()].filter(row => row.post_id === postId));
    const cutoff = url.searchParams.get("next_receipt_check_at")?.slice(4) ?? "";
    assert.equal(url.searchParams.get("status"), "in.(sending,submitted,unknown)");
    assert.equal(url.searchParams.get("order"), "next_receipt_check_at.asc,id.asc");
    assert.equal(url.searchParams.get("limit"), "10");
    return Response.json([...rows.values()]
      .filter(row => ["sending", "submitted", "unknown"].includes(row.status) && row.next_receipt_check_at <= cutoff)
      .sort((a, b) => a.next_receipt_check_at.localeCompare(b.next_receipt_check_at) || a.id.localeCompare(b.id))
      .slice(0, 10));
  });

  const db = createAdminSupabase();
  const results = await Promise.all([reconcileWorkspacePublicationReceipts(db, now), reconcileWorkspacePublicationReceipts(db, now)]);
  const total = (field: "checked" | "published" | "rejected" | "unavailable" | "failed" | "unknown") =>
    results.reduce((count, result) => count + result[field], 0);
  assert.equal(total("checked"), 5);
  assert.equal(total("published"), 2);
  assert.equal(total("rejected"), 1);
  assert.equal(total("unavailable"), 1);
  assert.equal(total("failed"), 2);
  assert.equal(total("unknown"), 1);
  assert.equal(Math.max(...results.map(result => result.oldestUnresolvedAgeMs)), 90 * 60_000);
  assert.deepEqual([published.status, rejected.status, missing.status, temporary.status, sending.status, fresh.status],
    ["published", "failed", "unknown", "submitted", "published", "sending"]);
  assert.equal(missing.provider_post_id, "missing");
  assert.equal(sending.provider_post_id, "recovered");
  assert.deepEqual(externalIdQueries, [sending.id]);
  assert.equal(missing.next_receipt_check_at, date(1).toISOString());
  assert.equal(temporary.next_receipt_check_at, date(1).toISOString());
  assert.equal(warnings.mock.callCount(), 2);

  assert.equal(await refreshWorkspacePublication(workspaceId, missing.post_id), "unknown");
  assert.equal(await refreshWorkspacePublication(workspaceId, rejected.post_id), "failed");
  assert.equal((await reconcileWorkspacePublicationReceipts(db, now)).checked, 0);
  assert.deepEqual(providerRequests, Array(5).fill("GET"));

  providerRecovered = true;
  const retry = await reconcileWorkspacePublicationReceipts(db, date(1));
  assert.deepEqual([retry.checked, retry.published, retry.failed, retry.unknown], [2, 1, 0, 1]);
  assert.equal(temporary.status, "published");
  assert.equal(temporary.receipt_check_attempts, 0);
  assert.equal(missing.next_receipt_check_at, date(3).toISOString());
  assert.equal(warnings.mock.callCount(), 2);
  assert.deepEqual(providerRequests, Array(7).fill("GET"));

  for (let index = 0; index < 11; index++) {
    const row = fixtureReceipt(`fixture-${index}`);
    rows.set(row.id, row);
  }
  const bounded = await reconcileWorkspacePublicationReceipts(db, now);
  assert.deepEqual([bounded.checked, bounded.published], [10, 10]);
  assert.deepEqual(providerRequests, Array(17).fill("GET"));
});

test("receipt migration lets the service repair scheduled items from stored outcomes", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create table public.workspace_post_publications (id int, workspace_id int, post_id int, status text);
      create table public.workspace_autopilot_items (id int, workspace_id int, post_id int, status text, updated_at timestamptz, error_message text);
      grant select, update on public.workspace_post_publications, public.workspace_autopilot_items to service_role;
      insert into public.workspace_post_publications values (1, 1, 1, 'published'), (2, 1, 2, 'failed'), (3, 1, 3, 'sending');
      insert into public.workspace_autopilot_items values
        (1, 1, 1, 'unknown', now() - interval '10 minutes', 'Unknown'),
        (2, 1, 2, 'submitted', now() - interval '10 minutes', null),
        (3, 1, 3, 'publishing', now(), null),
        (4, 1, 4, 'publishing', now() - interval '10 minutes', null),
        (5, 2, 1, 'submitted', now() - interval '10 minutes', null),
        (6, 1, 1, 'failed', now() - interval '10 minutes', 'terminal');
    `);
    await db.exec(await readFile(new URL("../supabase/migrations/20261230000100_workspace_publication_receipts.sql", import.meta.url), "utf8"));
    const privileges = await db.query("select has_function_privilege('authenticated', 'public.sync_workspace_autopilot_receipts(timestamptz)', 'execute') as allowed");
    assert.deepEqual(privileges.rows, [{ allowed: false }]);
    await db.exec(`set role service_role; select public.sync_workspace_autopilot_receipts(now() - interval '5 minutes'); reset role;`);
    const synced = await db.query("select id, status, error_message from public.workspace_autopilot_items order by id");
    assert.deepEqual(synced.rows, [
      { id: 1, status: "published", error_message: null },
      { id: 2, status: "failed", error_message: null },
      { id: 3, status: "publishing", error_message: null },
      { id: 4, status: "unknown", error_message: null },
      { id: 5, status: "unknown", error_message: null },
      { id: 6, status: "failed", error_message: "terminal" },
    ]);
  } finally {
    await db.close();
  }
});
