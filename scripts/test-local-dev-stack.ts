import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import express from "express";
import { browserAssetUrl, browserSupabaseUrl, localDevStackOrigin, mountLocalDevStack } from "../server/lib/local-dev-stack.js";

const local: NodeJS.ProcessEnv = { NODE_ENV: "development", SUPABASE_URL: "http://dev-auth:8003", APP_URL: "https://preview.example.test" };
const hosted = "https://abcdefghijklmnopqrst.supabase.co";

assert.equal(localDevStackOrigin(local)?.origin, "http://dev-auth:8003");
const refused: NodeJS.ProcessEnv[] = [
  { ...local, NODE_ENV: "production" },
  { ...local, NODE_ENV: undefined },
  { ...local, SUPABASE_URL: hosted },
  { ...local, SUPABASE_URL: "http://dev-auth:8001" },
  { ...local, SUPABASE_URL: "http://dev-auth.evil.example:8003" },
  { ...local, SUPABASE_URL: "http://a:b@dev-auth:8003" },
  { ...local, SUPABASE_URL: "http://dev-auth:8003/path" },
  { ...local, SUPABASE_URL: undefined },
];
for (const env of refused) {
  assert.equal(localDevStackOrigin(env), null, JSON.stringify(env));
  assert.equal(mountLocalDevStack(express(), env), false);
  assert.equal(browserSupabaseUrl(hosted, env), hosted);
  assert.equal(browserAssetUrl(`${hosted}/storage/v1/a.png`, env), `${hosted}/storage/v1/a.png`);
}
assert.equal(browserSupabaseUrl("http://dev-auth:8003", local), "/");
assert.equal(browserAssetUrl("http://dev-auth:8003/storage/v1/a.png", local), "https://preview.example.test/storage/v1/a.png");
assert.equal(browserAssetUrl("http://dev-auth:80039/a.png", local), "http://dev-auth:80039/a.png");

// The forwarder keeps path, query, method, body and status, and drops the page's cookies.
const upstream = http.createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    res.writeHead(201, { "content-type": "application/json" });
    res.end(JSON.stringify({ url: req.url, method: req.method, body, cookie: req.headers.cookie ?? "", apikey: req.headers.apikey }));
  });
});
await new Promise<void>((resolve, reject) => { upstream.once("error", reject).listen(8003, "127.0.0.1", resolve); });
const app = express();
assert.equal(mountLocalDevStack(app, { ...local, SUPABASE_URL: "http://127.0.0.1:8003" }), true);
app.use(express.json());
const server = app.listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const reply = await fetch(`${base}/rest/v1/posts?select=*&id=eq.1`, {
  method: "POST", body: '{"a":1}', headers: { "content-type": "application/json", cookie: "secret=1", apikey: "anon" },
});
assert.equal(reply.status, 201);
assert.deepEqual(await reply.json(), { url: "/rest/v1/posts?select=*&id=eq.1", method: "POST", body: '{"a":1}', cookie: "", apikey: "anon" });
upstream.close();
upstream.closeAllConnections();
assert.equal((await fetch(`${base}/auth/v1/health`)).status, 502);
server.close();
server.closeAllConnections();

// Scheduled jobs trash posts, bill and publish: only production may start them.
const entry = readFileSync(new URL("../server/index.ts", import.meta.url), "utf8");
assert.match(entry, /if \(process\.env\.NODE_ENV !== "production"\) \{[^}]*return;\s*\}\s*startCronJobs\(\)/);

console.log("PASS test-local-dev-stack");
