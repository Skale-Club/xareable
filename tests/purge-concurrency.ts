import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";

const connectionString = process.env.DATABASE_URL;
assert.equal(connectionString, "postgres://postgres@db/xar_fixture", "Use the disposable rehearsal database");
const fixture = new pg.Client({ connectionString });
const restore = new pg.Client({ connectionString });
const purge = new pg.Client({ connectionString });
const user = randomUUID();
const restoreFirst = randomUUID();
const purgeFirst = randomUUID();
const expiresAt = new Date(Date.now() + 30 * 86_400_000).toISOString();
const makeUrl = (id: string) => "https://cdn.example.invalid/" + user + "/generated/" + id + ".webp";

async function waitForBlock(blocked: number, blocker: number): Promise<void> {
    for (let attempt = 0; attempt < 40; attempt++) {
        const { rows } = await fixture.query("select $2 = any(pg_blocking_pids($1)) as blocked", [blocked, blocker]);
        if (rows[0].blocked) return;
        await delay(50);
    }
    throw new Error("Restore did not wait for the purge transaction");
}

try {
    await Promise.all([fixture.connect(), restore.connect(), purge.connect()]);
    const { rows: [{ pid: restorePid }] } = await restore.query("select pg_backend_pid() as pid");
    const { rows: [{ pid: purgePid }] } = await purge.query("select pg_backend_pid() as pid");
    await fixture.query("insert into auth.users(id,email,email_confirmed_at) values ($1,$2,now())", [user, user + "@example.invalid"]);
    await fixture.query(
        "insert into posts(id,user_id,image_url,trashed_at) values ($1,$2,$3,now() - interval '40 days')",
        [restoreFirst, user, makeUrl(restoreFirst)],
    );

    await restore.query("begin");
    const firstRestore = await restore.query("select restore_trashed_post($1,$2,$3) as restored", [restoreFirst, user, expiresAt]);
    assert.equal(firstRestore.rows[0].restored, true);
    const skippedPurge = await purge.query("select purge_trashed_posts(now() - interval '30 days',50) as purged");
    assert.equal(skippedPurge.rows[0].purged, 0);
    await restore.query("commit");
    assert.equal((await fixture.query("select * from posts where id=$1 and trashed_at is null", [restoreFirst])).rowCount, 1);
    assert.equal((await fixture.query("select * from post_storage_cleanup where asset_url=$1", [makeUrl(restoreFirst)])).rowCount, 0);

    await fixture.query(
        "insert into posts(id,user_id,image_url,trashed_at) values ($1,$2,$3,now() - interval '40 days')",
        [purgeFirst, user, makeUrl(purgeFirst)],
    );
    await purge.query("begin");
    const firstPurge = await purge.query("select purge_trashed_posts(now() - interval '30 days',50) as purged");
    assert.equal(firstPurge.rows[0].purged, 1);
    const blockedRestore = restore.query("select restore_trashed_post($1,$2,$3) as restored", [purgeFirst, user, expiresAt]);
    try {
        await waitForBlock(restorePid, purgePid);
    } finally {
        await purge.query("commit");
    }
    assert.equal((await blockedRestore).rows[0].restored, false);
    assert.equal((await fixture.query("select * from post_storage_cleanup where asset_url=$1", [makeUrl(purgeFirst)])).rowCount, 1);
    console.log("Concurrent restore / purge verified in both orders");
} finally {
    await Promise.allSettled([restore.end(), purge.end()]);
    try {
        await fixture.query("delete from auth.users where id=$1", [user]);
        await fixture.query("delete from post_storage_cleanup where user_id=$1", [user]);
    } finally {
        await fixture.end();
    }
}
