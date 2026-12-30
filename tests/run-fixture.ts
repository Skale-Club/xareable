import { SignJWT } from "jose";
import assert from "node:assert/strict";
assert.equal(process.env.DATABASE_URL, "postgres://postgres@db/xar_fixture");
const sign = (role: string) => new SignJWT({ role }).setProtectedHeader({ alg: "HS256" })
  .setExpirationTime("10m").sign(new TextEncoder().encode(process.env.XAREABLE_DATA_JWT_SECRET));
process.env.SUPABASE_ANON_KEY = await sign("anon");
process.env.SUPABASE_SERVICE_ROLE_KEY = await sign("service_role");
for (let i = 0; i < 30; i++) {
  if (await fetch(process.env.SUPABASE_URL! + "/").then(r => r.ok).catch(() => false)) break;
  await new Promise(resolve => setTimeout(resolve, 500));
}
await import("./purge-concurrency.js");
await import("./settlement-fixture.js");
await import("./private-rehearsal.js");
