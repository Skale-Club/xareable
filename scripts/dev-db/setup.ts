/**
 * Builds the local development database (docs/local-dev-database.md): tables, migration
 * ledger, sign-in accounts, files and fictional sample data. Safe to repeat.
 *
 *   npm run db:dev:setup              create or update
 *   npm run db:dev:setup -- --reset   empty it first
 */
import "dotenv/config";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { createAdminSupabase } from "../../server/supabase.js";
import { LEGACY_BUCKET } from "../../server/lib/r2.js";
import { localDevStackOrigin } from "../../server/lib/local-dev-stack.js";
import { seedSampleData, SAMPLE_USERS } from "./seed.js";

const DATABASE = "xareable_dev";
const MIGRATIONS = "supabase/migrations";
// baseline.sql already contains these. The last three reached production before their files
// reached this branch, so they are registered by version alone.
const BASELINE_LAST_FILE = "20261210002000";
const BASELINE_EXTRA: Array<[string, string]> = [
  ["20261118000000", "studio_documents"],
  ["20261216000000", "lock_billing_tables_from_browser"],
  ["20261217000000", "lock_billing_functions_from_browser"],
];

function isLocalDatabase(value: string | undefined): boolean {
  try {
    const url = new URL(value ?? "");
    return ["dev-postgres", "127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
      url.username === DATABASE && url.pathname === `/${DATABASE}` && url.search === "";
  } catch {
    return false;
  }
}

const { DATABASE_URL, APP_URL, XAREABLE_DEV_SEED_PASSWORD: password } = process.env;
if (!localDevStackOrigin() || !isLocalDatabase(DATABASE_URL)) {
  console.error("db:dev:setup refused: SUPABASE_URL and DATABASE_URL must be the local development stack.");
  process.exit(1);
}
if (!password || !APP_URL) {
  console.error("db:dev:setup needs XAREABLE_DEV_SEED_PASSWORD and APP_URL.");
  process.exit(1);
}

const sb = createAdminSupabase();
const db = new pg.Client({ connectionString: DATABASE_URL });

async function listUsers() {
  const { data, error } = await sb.auth.admin.listUsers({ perPage: 1000 });
  if (error) throw error;
  return data.users;
}

const migrationName = (file: string) => file.replace(/^\d+_/, "").replace(/\.sql$/, "");

async function createTables() {
  const versions = readdirSync(MIGRATIONS)
    .filter((file) => file.endsWith(".sql"))
    .map((file): [string, string] => [file.split("_")[0], migrationName(file)])
    .filter(([version]) => version <= BASELINE_LAST_FILE)
    .concat(BASELINE_EXTRA);
  await db.query("BEGIN");
  await db.query(readFileSync(path.join("scripts", "dev-db", "baseline.sql"), "utf8"));
  await db.query("RESET ALL");
  // Triggers on the login table live outside the public schema, so the baseline lacks them.
  await db.query(`
    CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();
    CREATE TRIGGER on_auth_user_created_billing_profile AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user_billing_profile();
    CREATE TRIGGER on_auth_user_created_credits AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user_credits();
    CREATE TRIGGER on_auth_user_email_updated AFTER UPDATE OF email ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_auth_user_email_updated();
    CREATE SCHEMA IF NOT EXISTS supabase_migrations;
    CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (version text PRIMARY KEY, statements text[], name text);`);
  for (const [version, name] of versions) {
    await db.query("INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES ($1, $2) ON CONFLICT DO NOTHING", [version, name]);
  }
  await db.query("COMMIT");
  console.log(`tables created, ${versions.length} migrations registered`);
}

async function applyPendingMigrations() {
  const { rows } = await db.query("SELECT version FROM supabase_migrations.schema_migrations");
  const applied = new Set(rows.map((row) => row.version));
  const pending = readdirSync(MIGRATIONS).filter((file) => file.endsWith(".sql") && !applied.has(file.split("_")[0])).sort();
  for (const file of pending) {
    const sql = readFileSync(path.join(MIGRATIONS, file), "utf8");
    // Some files carry their own BEGIN/COMMIT; those manage the transaction themselves.
    const ownTransaction = /^\s*begin\s*;/im.test(sql);
    if (!ownTransaction) await db.query("BEGIN");
    try {
      await db.query(sql);
      await db.query("INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES ($1, $2)", [file.split("_")[0], migrationName(file)]);
      if (!ownTransaction) await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK");
      throw new Error(`${file}: ${error instanceof Error ? error.message : error}`);
    }
    console.log(`applied ${file}`);
  }
}

async function createAccounts(): Promise<Record<string, string>> {
  const existing = new Map((await listUsers()).map((user) => [user.email, user.id]));
  const users: Record<string, string> = {};
  for (const [key, { email, name }] of Object.entries(SAMPLE_USERS)) {
    const id = existing.get(email);
    const { data, error } = id
      ? await sb.auth.admin.updateUserById(id, { password })
      : await sb.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: name } });
    if (error) throw error;
    users[key] = data.user.id;
  }
  return users;
}

/** The same key always gives the same id, so repeating the setup adds nothing. */
function sampleId(key: string): string {
  const hex = createHash("sha256").update(`xareable-dev:${key}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

async function upload(key: string, body: Buffer, contentType = "image/png"): Promise<string> {
  const { error } = await sb.storage.from(LEGACY_BUCKET).upload(key, body, { contentType, upsert: true });
  if (error) throw error;
  return `${new URL(APP_URL!).origin}/storage/v1/object/public/${LEGACY_BUCKET}/${key}`;
}

async function main() {
  await db.connect();
  if (process.argv.includes("--reset")) {
    await db.query("DROP SCHEMA IF EXISTS supabase_migrations CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    for (const user of await listUsers()) {
      const { error } = await sb.auth.admin.deleteUser(user.id);
      if (error) throw error;
    }
    console.log("database emptied");
  }
  const { rows: [{ present }] } = await db.query("SELECT to_regclass('public.profiles') IS NOT NULL AS present");
  if (!present) await createTables();
  await applyPendingMigrations();
  await db.query("NOTIFY pgrst, 'reload schema'");

  const { data: buckets, error: bucketError } = await sb.storage.listBuckets();
  if (bucketError) throw bucketError;
  if (!buckets.some((bucket) => bucket.id === LEGACY_BUCKET)) {
    const { error } = await sb.storage.createBucket(LEGACY_BUCKET, { public: true });
    if (error) throw error;
  }

  await seedSampleData({ db, users: await createAccounts(), id: sampleId, upload });

  const { rows: [counts] } = await db.query(`SELECT
    (SELECT count(*)::int FROM profiles) AS accounts, (SELECT count(*)::int FROM posts) AS posts,
    (SELECT count(*)::int FROM workspaces WHERE kind = 'company') AS companies,
    (SELECT count(*)::int FROM workspace_posts) AS company_posts,
    (SELECT count(*)::int FROM supabase_migrations.schema_migrations) AS migrations`);
  console.log("ready", counts);
}

main()
  .catch((error) => {
    console.error("db:dev:setup failed:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => db.end());
