const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { Client } = require("pg");

const names = [
  "20261115000000_workspace_foundation.sql",
  "20261117000000_workspace_platform_admin.sql",
  "20261209003000_workspace_provisioning.sql",
  "20261209004000_workspace_brand_settings.sql",
];
const versions = names.map(name => name.slice(0, 14));

function requireEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(name + " is required.");
  return value;
}

async function run() {
  const [mode, extra] = process.argv.slice(2);
  if (extra || (mode !== "--check" && mode !== "--apply")) {
    throw new Error("Use --check for a read-only check or --apply for the approved migration and company creation.");
  }

  const connectionString = requireEnv("DATABASE_URL");
  const project = requireEnv("XAREABLE_EXPECTED_SUPABASE_PROJECT");
  const database = new URL(connectionString);
  const runtimeProject = new URL(requireEnv("SUPABASE_URL"));
  const directHost = "db." + project + ".supabase.co";
  const poolProject = decodeURIComponent(database.username).split(".").at(-1);
  if (!/^[a-z0-9]{20}$/.test(project) || runtimeProject.hostname !== project + ".supabase.co" ||
      (database.hostname !== directHost && !(database.hostname.endsWith(".pooler.supabase.com") && poolProject === project))) {
    throw new Error("The runtime and database do not target the expected Supabase project.");
  }

  const apply = mode === "--apply";
  const ownerEmail = requireEnv("WORKSPACE_OWNER_EMAIL").toLowerCase();
  const actorEmail = apply ? requireEnv("WORKSPACE_ACTOR_EMAIL").toLowerCase() : ownerEmail;
  const workspaceId = apply ? {
    name: requireEnv("WORKSPACE_NAME"),
    slug: requireEnv("WORKSPACE_SLUG"),
    language: requireEnv("WORKSPACE_LANGUAGE"),
    timezone: requireEnv("WORKSPACE_TIMEZONE"),
  } : null;
  if (workspaceId && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(workspaceId.slug)) {
    throw new Error("WORKSPACE_SLUG must contain only lowercase letters, digits, and single hyphens.");
  }

  const db = new Client({ connectionString });
  await db.connect();
  try {
    await db.query(apply ? "begin" : "begin read only");
    await db.query("set local lock_timeout = '5s'; set local statement_timeout = '60s';");
    if (apply) await db.query("select pg_advisory_xact_lock(hashtext('xareable-workspace-foundation'))");

    const ledger = await db.query(
      "select version from supabase_migrations.schema_migrations where version = any($1) order by version",
      [versions],
    );
    const { rows: existing } = await db.query(
      "select to_regclass('public.workspaces') is not null as workspaces, " +
      "to_regclass('public.workspace_brand_settings') is not null as settings",
    );

    if (!apply) {
      const { rows: identities } = await db.query(
        "select count(*)::int as matches, count(*) filter (where email_confirmed_at is not null)::int as confirmed " +
        "from auth.users where lower(btrim(email)) = $1",
        [ownerEmail],
      );
      console.log(JSON.stringify({ recordedVersions: ledger.rows.map(item => item.version),
        tables: existing[0], owner: identities[0] }));
      await db.query("rollback");
      return;
    }

    if ((ledger.rowCount === 0 && (existing[0].workspaces || existing[0].settings)) ||
        (ledger.rowCount === versions.length && (!existing[0].workspaces || !existing[0].settings)) ||
        (ledger.rowCount > 0 && ledger.rowCount < versions.length)) {
      throw new Error("Workspace schema and migration ledger do not match a supported initial or complete state.");
    }

    const { rows: actors } = await db.query(
      "select id, email_confirmed_at is not null as confirmed from auth.users where lower(btrim(email)) = $1",
      [actorEmail],
    );
    if (actors.length !== 1 || !actors[0].confirmed) throw new Error("The platform actor must resolve to one confirmed login.");

    if (ledger.rowCount === 0) {
      for (const name of names) {
        await db.query(readFileSync(resolve(__dirname, "../supabase/migrations", name), "utf8"));
        await db.query("insert into supabase_migrations.schema_migrations (version, name) values ($1,$2)",
          [name.slice(0, 14), name.slice(15, -4)]);
      }
    }
    const actor = actors[0].id;
    const { rows: result } = await db.query("select * from public.provision_company_workspace($1,$2,$3,$4,$5,$6)",
      [actor, workspaceId.name, workspaceId.slug, workspaceId.language, workspaceId.timezone, ownerEmail]);
    const company = result[0]?.workspace;
    if (!company || company.kind !== "company" || company.slug !== workspaceId.slug) {
      throw new Error("The requested company was not returned.");
    }

    const { rows: memberships } = await db.query(
      "select w.name, w.slug, w.kind, m.role from public.workspace_members m " +
      "join public.workspaces w on w.id = m.workspace_id " +
      "where m.user_id = public.find_confirmed_workspace_user($1) order by w.kind desc, w.name",
      [ownerEmail],
    );
    if (!memberships.some(m => m.slug === company.slug && m.role === "owner")) {
      throw new Error("The confirmed account does not own the requested company.");
    }
    if (!memberships.some(m => m.kind === "personal")) {
      throw new Error("The confirmed account is missing its existing personal workspace.");
    }

    await db.query("commit");
    console.log(JSON.stringify({ company: { name: company.name, slug: company.slug },
      created: result[0].created, memberships }));
  } catch (error) {
    await db.query("rollback").catch(() => {});
    throw error;
  } finally {
    await db.end();
  }
}

run().catch(error => {
  console.error("Workspace operation failed:", error.message);
  process.exitCode = 1;
});
