import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";

test("the eleventh edit survives; only the oldest retained assets enter cleanup", async () => {
  // In-memory PostgreSQL fixture. No database URL, credentials, server or persistent data.
  const db = new PGlite();
  try {
    const sql = await readFile(new URL("../supabase/migrations/20261228042000_keep_newest_post_versions.sql", import.meta.url), "utf8");
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table posts (id uuid primary key, user_id uuid, image_url text, thumbnail_url text,
        base_image_url text, typography_meta jsonb);
      create table post_versions (
        id uuid primary key default gen_random_uuid(), post_id uuid, version_number int,
        base_image_url text, typography_meta jsonb,
        image_url text, thumbnail_url text, unique(post_id, version_number)
      );
      create table version_cleanup_log (version_id uuid, image_url text, thumbnail_url text);
      ${sql}
      create trigger limit_post_versions_trigger after insert on post_versions
        for each row execute function public.limit_post_versions();
      insert into post_versions(post_id,version_number,image_url) values (gen_random_uuid(),1,'other');
      insert into posts values (gen_random_uuid(),gen_random_uuid(),'original','thumb3',null,null);
    `);
    for (const version of [1, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]) {
      await db.query("insert into post_versions(post_id,version_number,image_url,thumbnail_url) select id,$1,$2,$3 from posts",
        [version, `image${version}`, `thumb${version}`]);
    }
    const retained = await db.query<{ version_number: number }>("select version_number from post_versions where post_id in (select id from posts) order by version_number");
    assert.deepEqual(retained.rows.map(row => row.version_number), [5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    assert.deepEqual((await db.query("select image_url,thumbnail_url from version_cleanup_log order by image_url")).rows, [
      { image_url: "image1", thumbnail_url: "thumb1" }, { image_url: "image3", thumbnail_url: "thumb3" },
    ]);
    assert.equal((await db.query("select * from post_versions where image_url='other'")).rows.length, 1);
    await db.exec(`update post_versions set base_image_url='base5', typography_meta='{"font":"test"}' where version_number=5`);
    const promote = async (n: number, original = "original", owner = true) => (await db.query<{ok: boolean}>(`
      select promote_post_version(id,case when $1 then user_id else gen_random_uuid() end,$2,
        (select id from post_versions where version_number=$3)) as ok from posts`, [owner, original, n])).rows[0].ok;
    assert.equal(await promote(6), false);
    assert.equal(await promote(5, "original", false), false);
    assert.equal(await promote(5), true);
    assert.equal(await promote(6), false);
    assert.deepEqual((await db.query("select image_url,thumbnail_url,base_image_url,typography_meta from posts")).rows,
      [{ image_url: "image5", thumbnail_url: "thumb5", base_image_url: "base5", typography_meta: {font:"test"} }]);
    assert.equal((await db.query("select * from post_versions where version_number=5")).rows.length, 0);
    assert.equal((await db.query("select * from version_cleanup_log")).rows.length, 2);
  } finally {
    await db.close();
  }
});
