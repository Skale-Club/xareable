import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { PGlite } = require(process.env.XAREABLE_PGLITE_MODULE || "@electric-sql/pglite");

const admin = "024e6d3c-7a43-4a46-b5d7-67dc053a4ba7";
const other = "aece0569-90bd-419d-b8d6-f440122a67f5";
const viewer = "c415ab93-d7c9-47d3-b77a-700f49db7ff9";
const unconfirmed = "fb4d5fd8-86d8-4795-9c92-fc7d99382992";
const adminEmail = "studio-admin@example.invalid";
const otherEmail = "other-owner@example.invalid";
const db = new PGlite();

async function asRole(role, user, callback) {
  assert.ok(["service_role", "authenticated", "anon"].includes(role));
  return db.transaction(async (tx) => {
    await tx.exec("set local role " + role);
    if (user) await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [user]);
    return callback(tx);
  });
}

function provision(tx, actor, owner, name, slug) {
  return tx.query(
    "select * from public.provision_company_workspace($1,$2,$3,$4,$5,$6)",
    [actor, name, slug, "pt", "America/Sao_Paulo", owner],
  );
}

function updateBrand(tx, workspaceId, actor, website) {
  return tx.query(
    "select public.update_company_workspace_settings($1,$2,$3,$4,$5,$6,$7,$8,$9) as settings",
    [workspaceId, actor, "SimulaGol", "pt", "America/Sao_Paulo", website,
      "Football management game", ["#42A14A"], "Brazilian football and matchday coverage"],
  );
}

const isSqlError = (code) => (error) => error?.code === code;

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    grant usage on schema auth to anon, authenticated, service_role;
    create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create table public.profiles (
      id uuid primary key references auth.users on delete cascade, email text, is_admin boolean
    );
    create table public.brands (
      id uuid default gen_random_uuid() primary key, user_id uuid not null references auth.users on delete cascade,
      company_name text
    );
    create table public.user_zernio_settings (
      user_id uuid primary key references auth.users on delete cascade,
      zernio_profile_id text,
      global_zernio_profile_id text
    );
  `);
  for (const [id, email, isAdmin, confirmed] of [
    [admin, adminEmail, true, true],
    [other, otherEmail, false, true],
    [viewer, "viewer@example.invalid", false, true],
    [unconfirmed, "unconfirmed@example.invalid", false, false],
  ]) {
    await db.query("insert into auth.users values ($1,$2,case when $3 then now() end)", [id, email, confirmed]);
    await db.query("insert into public.profiles values ($1,$2,$3)", [id, email, isAdmin]);
  }
  await db.query("insert into public.brands (user_id, company_name) values ($1,'Existing Studio'), ($2,'B')", [admin, other]);

  for (const filename of [
    "20261115000000_workspace_foundation.sql",
    "20261117000000_workspace_platform_admin.sql",
    "20261209003000_workspace_provisioning.sql",
    "20261209004000_workspace_brand_settings.sql",
    "20261209005000_workspace_posts.sql",
    "20261209006000_workspace_post_trash.sql",
    "20261209007000_workspace_zernio_settings.sql",
    "20261209008000_workspace_logos.sql",
    "20261209009000_workspace_publications.sql",
    "20261209010000_workspace_generation.sql",
    "20261209011000_workspace_autopilot.sql",
  ]) {
    const SQL = await readFile(new URL("../supabase/migrations/" + filename, import.meta.url), "utf8");
    await db.exec(SQL);
  }

  const legacy = await db.query("select b.company_name, w.kind, w.name, w.id from public.brands b join public.workspaces w on w.id = b.workspace_id where b.user_id=$1", [admin]);
  assert.equal(legacy.rows[0].kind, "personal");
  assert.equal(legacy.rows[0].name, "Existing Studio");

  await assert.rejects(asRole("authenticated", other, tx => provision(tx, admin, adminEmail, "Forged", "forged")), isSqlError("42501"));
  await assert.rejects(asRole("service_role", null, tx => provision(tx, other, adminEmail, "Forbidden", "forbidden")), isSqlError("42501"));
  await db.query("insert into public.platform_admins (user_id,role) values ($1,'platform_member')", [viewer]);
  await assert.rejects(asRole("service_role", null, tx => provision(tx, viewer, adminEmail, "Staff", "staff")), isSqlError("42501"));
  await assert.rejects(asRole("service_role", null, tx => provision(tx, admin, "missing@example.invalid", "Missing", "missing")), isSqlError("P0002"));
  await assert.rejects(asRole("service_role", null, tx => provision(tx, admin, "unconfirmed@example.invalid", "Unconfirmed", "unconfirmed")), isSqlError("P0002"));

  const first = await asRole("service_role", null, tx => provision(tx, admin, adminEmail.toUpperCase(), "SimulaGol", "simulagol"));
  const company = first.rows[0].workspace;
  assert.equal(first.rows[0].created, true);
  assert.equal(company.kind, "company");
  assert.equal(company.timezone, "America/Sao_Paulo");
  const retry = await asRole("service_role", null, tx => provision(tx, admin, adminEmail, "SimulaGol", "simulagol"));
  assert.deepEqual(retry.rows[0], { workspace: company, created: false });
  await assert.rejects(asRole("service_role", null, tx => provision(tx, admin, otherEmail, "Wrong Owner", "simulagol")), isSqlError("23505"));

  const unrelated = await asRole("service_role", null, tx => provision(tx, admin, otherEmail, "Other Company", "other-company"));
  const unrelatedId = unrelated.rows[0].workspace.id;
  const mine = await asRole("authenticated", admin, tx => tx.query("select name from public.workspaces order by kind desc"));
  assert.deepEqual(new Set(mine.rows.map(row => row.name)), new Set(["Existing Studio", "SimulaGol"]));
  await assert.rejects(asRole("service_role", null, tx => tx.query("select public.record_platform_workspace_entry($1,$2)", [admin, unrelatedId])), isSqlError("42501"));

  const changed = await asRole("service_role", null, tx => updateBrand(tx, company.id, admin, "https://simulagol.example.invalid"));
  assert.equal(changed.rows[0].settings.company_type, "Football management game");
  await assert.rejects(asRole("service_role", null, tx => updateBrand(tx, company.id, other, "https://other.example.invalid")), isSqlError("P0002"));
  await assert.rejects(asRole("service_role", null, tx => updateBrand(tx, legacy.rows[0].id, admin, "https://personal.example.invalid")), isSqlError("P0002"));
  await assert.rejects(asRole("authenticated", admin, tx => updateBrand(tx, company.id, admin, "https://direct.example.invalid")), isSqlError("42501"));

  const visible = await asRole("authenticated", admin, tx => tx.query("select website_url, brand_colors from public.workspace_brand_settings"));
  assert.deepEqual(visible.rows, [{ website_url: "https://simulagol.example.invalid", brand_colors: ["#42A14A"] }]);
  const hidden = await asRole("authenticated", other, tx => tx.query("select * from public.workspace_brand_settings where workspace_id = $1", [company.id]));
  assert.equal(hidden.rows.length, 0);
  await assert.rejects(asRole("authenticated", admin, tx => tx.query("update public.workspaces set is_skale_club = true where id=$1", [company.id])), isSqlError("42501"));
  await assert.rejects(asRole("service_role", null, tx => tx.query("delete from public.workspace_members where workspace_id=$1 and user_id=$2", [company.id, admin])), isSqlError("23514"));

  await db.query("delete from auth.users where id=$1", [unconfirmed]);
  assert.equal((await db.query("select id from auth.users where id=$1", [unconfirmed])).rows.length, 0);
  const audit = await db.query("select count(*)::int as count from public.platform_audit_events where workspace_id=$1 and action='workspace.create'", [company.id]);
  assert.equal(audit.rows[0].count, 1);
  const ownBrand = await db.query("select company_name from public.brands where user_id=$1", [admin]);
  assert.deepEqual(ownBrand.rows, [{ company_name: "Existing Studio" }]);

  await db.query("insert into public.workspace_members (workspace_id, user_id, role) values ($1,$2,'viewer')", [company.id, viewer]);
  const createPost = (tx, workspaceId, caption) => tx.query(
    "insert into public.workspace_posts (workspace_id, caption) values ($1,$2) returning id, created_by", [workspaceId, caption],
  );
  const { rows: [companyPost] } = await asRole("authenticated", admin, tx => createPost(tx, company.id, "SimulaGol only"));
  assert.equal(companyPost.created_by, admin);
  await asRole("authenticated", other, tx => createPost(tx, unrelatedId, "Other company only"));
  await assert.rejects(asRole("authenticated", admin, tx => createPost(tx, unrelatedId, "Platform admin has no membership")), isSqlError("42501"));
  await assert.rejects(asRole("authenticated", admin, tx => createPost(tx, legacy.rows[0].id, "Personal data stays on its own path")), isSqlError("42501"));
  await assert.rejects(asRole("authenticated", viewer, tx => createPost(tx, company.id, "Viewer cannot create")), isSqlError("42501"));
  await assert.rejects(asRole("anon", null, tx => tx.query("select * from public.workspace_posts")), isSqlError("42501"));
  const viewerGallery = await asRole("authenticated", viewer, tx => tx.query("select caption from public.workspace_posts"));
  assert.deepEqual(viewerGallery.rows, [{ caption: "SimulaGol only" }]);
  const viewerEdit = await asRole("authenticated", viewer, tx =>
    tx.query("update public.workspace_posts set caption = 'Forbidden' where id = $1 returning id", [companyPost.id]));
  assert.deepEqual(viewerEdit.rows, []);
  const adminGallery = await asRole("authenticated", admin, tx => tx.query("select caption from public.workspace_posts"));
  assert.deepEqual(adminGallery.rows, [{ caption: "SimulaGol only" }]);
  const unrelatedGallery = await asRole("authenticated", other, tx => tx.query("select caption from public.workspace_posts"));
  assert.deepEqual(unrelatedGallery.rows, [{ caption: "Other company only" }]);
  await assert.rejects(asRole("authenticated", admin, tx =>
    tx.query("update public.workspace_posts set workspace_id = $1 where id = $2", [unrelatedId, companyPost.id])),
  isSqlError("42501"));
  const ownerEdit = await asRole("authenticated", admin, tx =>
    tx.query("update public.workspace_posts set caption = 'SimulaGol updated' where id = $1 returning caption", [companyPost.id]));
  assert.deepEqual(ownerEdit.rows, [{ caption: "SimulaGol updated" }]);
  const setTrash = async (role, user, workspaceId, shouldTrash) => (await asRole(role, user, tx =>
    tx.query("select public.set_workspace_post_trashed($1,$2,$3) as changed", [workspaceId, companyPost.id, shouldTrash]),
  )).rows[0].changed;
  assert.equal(await setTrash("authenticated", viewer, company.id, true), false);
  assert.equal(await setTrash("authenticated", other, company.id, true), false);
  assert.equal(await setTrash("authenticated", other, unrelatedId, true), false);
  await assert.rejects(setTrash("anon", null, company.id, true), isSqlError("42501"));
  await assert.rejects(asRole("authenticated", admin, tx =>
    tx.query("update public.workspace_posts set trashed_at = now() where id = $1", [companyPost.id])), isSqlError("42501"));
  assert.equal(await setTrash("authenticated", admin, company.id, true), true);
  const active = await asRole("authenticated", admin, tx =>
    tx.query("select id from public.workspace_posts where trashed_at is null"));
  assert.deepEqual(active.rows, []);
  const getTrashTime = async () => (await asRole("authenticated", admin, tx =>
    tx.query("select trashed_at from public.workspace_posts where id = $1", [companyPost.id]),
  )).rows[0].trashed_at;
  const trashedAt = await getTrashTime();
  assert.ok(trashedAt);
  assert.equal(await setTrash("authenticated", admin, company.id, true), true);
  assert.deepEqual(await getTrashTime(), trashedAt);
  const editTrashed = await asRole("authenticated", admin, tx =>
    tx.query("update public.workspace_posts set caption = 'Changed while in trash' where id = $1 returning caption", [companyPost.id]));
  assert.deepEqual(editTrashed.rows, []);
  assert.equal(await setTrash("authenticated", admin, company.id, false), true);
  assert.equal(await getTrashTime(), null);
  const restored = await asRole("authenticated", admin, tx =>
    tx.query("select caption from public.workspace_posts where trashed_at is null"));
  assert.deepEqual(restored.rows, [{ caption: "SimulaGol updated" }]);

  const bindZernio = (tx, workspace, actor, key, profileId) => tx.query(
    "select public.save_workspace_zernio_settings($1,$2,$3,$4,$5) as saved",
    [workspace, actor, key, profileId, profileId],
  );
  await db.query("insert into public.user_zernio_settings (user_id, zernio_profile_id) values ($1, 'skale-personal-profile')", [admin]);
  await assert.rejects(asRole("authenticated", admin, tx =>
    bindZernio(tx, company.id, admin, "enc:v1:fixture", "simula-profile")), isSqlError("42501"));
  const viewerBind = await asRole("service_role", null, tx =>
    bindZernio(tx, company.id, viewer, "enc:v1:fixture", "simula-profile"));
  assert.equal(viewerBind.rows[0].saved, false);
  await assert.rejects(asRole("service_role", null, tx =>
    bindZernio(tx, company.id, admin, "enc:v1:fixture", "skale-personal-profile")), isSqlError("23505"));
  await assert.rejects(asRole("service_role", null, tx =>
    bindZernio(tx, company.id, admin, "fixture-not-encrypted", "simula-profile")), isSqlError("23514"));
  const stored = await asRole("service_role", null, tx =>
    bindZernio(tx, company.id, admin, "enc:v1:fixture", "simula-profile"));
  assert.equal(stored.rows[0].saved, true);
  await assert.rejects(db.query(
    "insert into public.user_zernio_settings (user_id, zernio_profile_id) values ($1, 'simula-profile')", [other],
  ), isSqlError("23505"));
  await assert.rejects(asRole("service_role", null, tx =>
    bindZernio(tx, unrelatedId, other, "enc:v1:other-fixture", "simula-profile")), isSqlError("23505"));
  await assert.rejects(asRole("authenticated", admin, tx =>
    tx.query("select api_key_ciphertext from public.workspace_zernio_settings")), isSqlError("42501"));

  const logoUrl = "https://assets.example.invalid/simulagol.png";
  const saveLogo = (tx, actor) => tx.query("select public.save_workspace_logo($1,$2,$3) as saved", [company.id, actor, logoUrl]);
  assert.equal((await asRole("service_role", null, tx => saveLogo(tx, other))).rows[0].saved, false);
  assert.equal((await asRole("service_role", null, tx => saveLogo(tx, admin))).rows[0].saved, true);
  const logo = await asRole("authenticated", viewer, tx => tx.query(
    "select logo_url, website_url from public.workspace_brand_settings where workspace_id=$1", [company.id],
  ));
  assert.equal(logo.rows[0].logo_url, logoUrl);
  assert.equal(logo.rows[0].website_url, "https://simulagol.example.invalid");

  const reserve = async (role, actor, workspaceId = company.id, profileId = "simula-profile") =>
    (await asRole(role, null, tx => tx.query(
      "select public.reserve_workspace_publication($1,$2,$3,$4) as reservation",
      [workspaceId, actor, companyPost.id, profileId],
    ))).rows[0].reservation;
  assert.equal(await reserve("service_role", admin), null);
  await asRole("authenticated", admin, tx =>
    tx.query("update public.workspace_posts set image_url = $1 where id = $2", [logoUrl, companyPost.id]));
  assert.equal(await reserve("service_role", viewer), null);
  assert.equal(await reserve("service_role", other, unrelatedId), null);
  assert.equal(await reserve("service_role", admin, company.id, "skale-personal-profile"), null);
  await assert.rejects(reserve("authenticated", admin), isSqlError("42501"));
  const publication = await reserve("service_role", admin);
  assert.equal(publication.reserved, true);
  assert.equal(publication.image_url, logoUrl);
  assert.deepEqual(await reserve("service_role", admin), { reserved: false, status: "sending" });
  assert.deepEqual((await asRole("authenticated", other, tx => tx.query(
    "select status from public.workspace_post_publications where post_id = $1", [companyPost.id],
  ))).rows, []);
  assert.deepEqual((await asRole("authenticated", viewer, tx => tx.query(
    "select status from public.workspace_post_publications where post_id = $1", [companyPost.id],
  ))).rows, [{ status: "sending" }]);
  await assert.rejects(asRole("authenticated", admin, tx =>
    tx.query("update public.workspace_posts set caption = 'Changed after reservation' where id = $1", [companyPost.id])),
  isSqlError("23514"));
  await assert.rejects(asRole("authenticated", admin, tx =>
    tx.query("select provider_post_id from public.workspace_post_publications")), isSqlError("42501"));

  const generationId = "45c2778d-5774-457a-8c94-642ecd6b9238";
  const reserveGeneration = async (actor, source, hash = "fixture", id = generationId, workspaceId = company.id) =>
    (await asRole("service_role", null, tx => tx.query(
      "select public.reserve_workspace_generation($1,$2,$3,$4,$5) as reservation",
      [workspaceId, actor, id, source, hash],
    ))).rows[0].reservation;
  assert.equal((await reserveGeneration(admin, "platform")).status, "disabled");
  assert.equal((await reserveGeneration(viewer, "platform")).status, "denied");
  assert.equal((await reserveGeneration(admin, "platform", "fixture", generationId, unrelatedId)).status, "denied");
  await db.query("insert into public.workspace_generation_settings (workspace_id, platform_monthly_limit) values ($1,1)", [company.id]);
  assert.equal((await reserveGeneration(admin, "own_key")).status, "disabled");
  assert.equal((await reserveGeneration(admin, "platform")).status, "reserved");
  assert.equal((await reserveGeneration(admin, "platform", "different")).status, "conflict");
  assert.equal((await reserveGeneration(admin, "platform")).status, "running");
  const { rows: [generated] } = await asRole("service_role", null, tx => tx.query(
    "select public.finish_workspace_generation($1,$2,$3,$4) as post",
    [company.id, generationId, "Company AI caption", logoUrl],
  ));
  assert.equal(generated.post.caption, "Company AI caption");
  assert.equal((await reserveGeneration(admin, "platform")).post_id, generated.post.id);
  const nextGenerationId = "369664f7-ed1e-43fe-9480-7903d93e4e77";
  assert.equal((await reserveGeneration(admin, "platform", "next", nextGenerationId)).status, "limit");
  await db.query("update public.workspace_generation_settings set own_key_enabled=true where workspace_id=$1", [company.id]);
  const saveKey = (actor, key) => asRole("service_role", null, tx => tx.query(
    "select public.save_workspace_generation_key($1,$2,$3) as saved", [company.id, actor, key],
  ));
  assert.equal((await saveKey(viewer, "enc:v1:fixture")).rows[0].saved, false);
  assert.equal((await saveKey(admin, "enc:v1:fixture")).rows[0].saved, true);
  assert.equal((await reserveGeneration(admin, "own_key", "next", nextGenerationId)).ciphertext, "enc:v1:fixture");
  await assert.rejects(asRole("authenticated", admin, tx =>
    tx.query("select own_api_key_ciphertext from public.workspace_generation_settings")), isSqlError("42501"));
  assert.deepEqual((await asRole("authenticated", other, tx =>
    tx.query("select id from public.workspace_posts where id=$1", [generated.post.id]))).rows, []);

  const service = (sql, values) => asRole("service_role", null, tx => tx.query(sql, values));
  const slot = new Date(Date.now() - 60_000).toISOString();
  const nextSlot = new Date(Date.now() + 86400_000).toISOString();
  const { rows: [track] } = await service(
    `insert into public.workspace_autopilot_tracks
      (workspace_id,actor_id,name,cadence,timezone,posting_times,approval_mode,account_ids,profile_id,generation,is_active,next_slot_at)
      values ($1,$2,'Club news','daily','America/Sao_Paulo',array['09:00'],'manual',
        array['ig-fixture'],'simula-profile','{}',true,$3) returning id,revision`,
    [company.id, admin, slot],
  );
  const materialize = () => service(
    "select public.materialize_workspace_autopilot($1,$2,$3,$4,$5,false) as created",
    [company.id, track.id, track.revision, slot, nextSlot],
  );
  assert.equal((await materialize()).rows[0].created, true);
  assert.equal((await materialize()).rows[0].created, false);
  const { rows: [scheduled] } = await service("select id from public.workspace_autopilot_items where track_id=$1", [track.id]);
  const claim = async (phase) => (await service(
    "select public.claim_workspace_autopilot_item($1,$2) as claim", [scheduled.id, phase],
  )).rows[0].claim;
  assert.equal(await claim("publication"), null);
  assert.equal((await claim("generation")).track.workspace_id, company.id);
  assert.equal(await claim("generation"), null);
  const finishAuto = async postId => (await service(
    "select public.finish_workspace_autopilot_generation($1,$2,null) as finished", [scheduled.id, postId],
  )).rows[0].finished;
  const { rows: [otherPost] } = await asRole("authenticated", other, tx =>
    tx.query("select id from public.workspace_posts where workspace_id=$1", [unrelatedId]));
  assert.equal(await finishAuto(otherPost.id), false);
  assert.equal(await finishAuto(generated.post.id), true);
  const review = async (workspaceId, actor, approve) => (await service(
    "select public.review_workspace_autopilot_item($1,$2,$3,$4) as changed", [workspaceId, scheduled.id, actor, approve],
  )).rows[0].changed;
  assert.equal(await review(company.id, viewer, true), false);
  assert.equal(await review(unrelatedId, other, true), false);
  assert.equal(await claim("publication"), null);
  assert.equal(await review(company.id, admin, true), true);
  await assert.rejects(asRole("authenticated", admin, tx => tx.query(
    "update public.workspace_posts set caption='Changed after approval' where id=$1", [generated.post.id],
  )), isSqlError("23514"));
  assert.equal((await claim("publication")).item.post_id, generated.post.id);
  assert.equal(await claim("publication"), null);
  assert.equal(await review(company.id, admin, false), false);
  const reserveScheduled = async () => (await service(
    "select public.reserve_workspace_autopilot_publication($1,$2,$3,$4,$5) as reservation",
    [company.id, admin, generated.post.id, "simula-profile", scheduled.id],
  )).rows[0].reservation;
  await db.query("update public.workspace_autopilot_tracks set is_active=false where id=$1", [track.id]);
  assert.equal(await reserveScheduled(), null);
  await db.query("update public.workspace_autopilot_tracks set is_active=true where id=$1", [track.id]);
  assert.equal((await reserveScheduled()).reserved, true);
  assert.deepEqual(await reserveScheduled(), { reserved: false, status: "sending" });
  await assert.rejects(asRole("authenticated", admin, tx =>
    tx.query("update public.workspace_autopilot_items set status='published' where id=$1", [scheduled.id])), isSqlError("42501"));

  const { rows: [automaticTrack] } = await service(
    `insert into public.workspace_autopilot_tracks
      (workspace_id,actor_id,name,cadence,timezone,posting_times,approval_mode,account_ids,profile_id,generation,is_active,next_slot_at)
      values ($1,$2,'Club updates','daily','America/Sao_Paulo',array['09:00'],'auto',
        array['ig-fixture'],'simula-profile','{}',true,$3) returning id,revision`,
    [company.id, admin, slot],
  );
  assert.equal((await service(
    "select public.materialize_workspace_autopilot($1,$2,$3,$4,$5,false) as created",
    [company.id, automaticTrack.id, automaticTrack.revision, slot, nextSlot],
  )).rows[0].created, true);
  const { rows: [autoItem] } = await service(
    "select id from public.workspace_autopilot_items where track_id=$1", [automaticTrack.id],
  );
  await service("select public.claim_workspace_autopilot_item($1,'generation')", [autoItem.id]);
  assert.equal((await service("select public.finish_workspace_autopilot_generation($1,$2,null) as finished",
    [autoItem.id, generated.post.id])).rows[0].finished, true);
  assert.equal((await service("select status from public.workspace_autopilot_items where id=$1", [autoItem.id])).rows[0].status, "approved");

  console.log("PASS workspace provisioning, scoped posts, provider settings, publication reservations, generation quotas, and Autopilot claims and approval");
} finally {
  await db.close();
}
