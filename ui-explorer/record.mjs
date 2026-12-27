/**
 * Records what the development stack answers to each screen, so the previews run without a server.
 * Only the fictional development data: start `npm run dev` with the development stack, then
 *   node --env-file=.env ui-explorer/record.mjs [http://localhost:3310]
 */
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import sharp from 'sharp';
import { scenarios } from './catalog.mjs';
import { workbenchRoot } from './config.mjs';
import { launchBrowser } from './renderer.mjs';

const origin = process.argv[2] ?? 'http://localhost:3310';
const database = new URL(process.env.DATABASE_URL);
if (!['localhost', '127.0.0.1'].includes(new URL(origin).hostname) || !['dev-postgres', 'localhost', '127.0.0.1'].includes(database.hostname)) {
  throw Error('Recording only reads the local development stack.');
}
const accounts = { guest: null, newcomer: 'newcomer', creator: 'creator', company: 'creator', affiliate: 'affiliate', admin: 'admin' };
const folder = path.join(workbenchRoot, 'ui-explorer/recorded');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const browser = await launchBrowser();
const viewers = {};
const tokens = [];

try {
  const { rows: [company] } = await db.query("select id from workspaces where slug = 'harbor-fitness'");
  for (const [viewer, account] of Object.entries(accounts)) {
    const answers = (viewers[viewer] = {});
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    if (account) {
      const token = randomBytes(32).toString('base64url');
      const hash = createHash('sha256').update(token).digest('hex');
      const { rows: [user] } = await db.query('select id from auth.users where email = $1', [account + '@xareable.test']);
      await db.query("insert into identity_sessions(token_hash, user_id, auth_time, expires_at) values ($1, $2, now(), now() + interval '1 hour')", [hash, user.id]);
      tokens.push(hash);
      await context.addCookies([{ name: 'xareable_session', value: token, url: origin, httpOnly: true, sameSite: 'Lax' }]);
      if (viewer === 'company') {
        await context.addInitScript(([key, id]) => localStorage.setItem(key, id), ['xareable_active_workspace_id:' + user.id, company.id]);
        viewers[viewer].storage = { ['xareable_active_workspace_id:' + user.id]: company.id };
      }
    }
    const page = await context.newPage();
    const reading = [];
    page.on('response', (response) => {
      const url = new URL(response.url());
      url.searchParams.delete('t');
      if (url.origin !== origin || !/^\/(?:api|rest)\//.test(url.pathname) || !['GET', 'HEAD'].includes(response.request().method())) return;
      reading.push((async () => {
        const body = response.request().method() === 'HEAD' ? null : await response.json().catch(() => undefined);
        if (body === undefined) return;
        const range = response.headers()['content-range'];
        answers[url.pathname + url.search] = { ...(response.status() === 200 ? {} : { status: response.status() }), ...(range && { range }), body };
      })());
    });
    for (const { scene, id } of scenarios.filter((item) => item.scene.viewer === viewer && item.scene.state === 'populated')) {
      await page.goto(origin + scene.path);
      await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
      for (const step of scene.steps ?? []) {
        await page.locator(step).first().evaluate((button) => button.click());
        await page.waitForTimeout(1500);
      }
      console.log(`${viewer}: ${id}`);
    }
    await Promise.all(reading);
    await context.close();
  }
} finally {
  await browser.close();
  await db.query('delete from identity_sessions where token_hash = any($1)', [tokens]);
  await db.end();
}

for (const answers of Object.values(viewers)) {
  const session = answers['/api/auth/session']?.body;
  if (session?.accessToken) Object.assign(session, { accessToken: 'fixture-token', expiresAt: undefined });
  const config = answers['/api/config']?.body;
  if (config) Object.assign(config, { supabaseUrl: '/', supabaseAnonKey: 'fixture-key', firebase: { apiKey: 'fixture', authDomain: 'fixture.invalid', projectId: 'fixture' } });
}

// Pictures come along as small copies.
fs.rmSync(folder, { recursive: true, force: true });
fs.mkdirSync(folder, { recursive: true });
let text = JSON.stringify({ recordedAt: new Date().toISOString(), viewers }, null, 1);
const pictures = new Set(text.match(/(?:https?:\/\/[^"\s\\/]+)?\/[^"\s\\]*\.(?:png|jpe?g|webp|svg|mp4)(?:\?[^"\s\\]*)?/gi)?.filter((url) => /^https?:|^\/storage\//.test(url)));
for (const url of [...pictures].sort((a, b) => b.length - a.length)) {
  const name = createHash('sha256').update(url).digest('hex').slice(0, 12) + '.webp';
  const source = url.includes('/storage/v1/') ? origin + url.slice(url.indexOf('/storage/v1/')) : url;
  try {
    const response = await fetch(source);
    if (!response.ok) throw Error('HTTP ' + response.status);
    await sharp(Buffer.from(await response.arrayBuffer())).resize({ width: 720, height: 900, fit: 'inside', withoutEnlargement: true }).webp({ quality: 72 }).toFile(path.join(folder, name));
    text = text.replaceAll('"' + url + '"', '"/ui-explorer/recorded/' + name + '"');
  } catch (error) {
    console.warn('Picture left out:', url, error.message);
  }
}
fs.writeFileSync(path.join(folder, 'answers.json'), text + '\n');
console.log(`Recorded ${Object.keys(viewers).length} viewers and ${fs.readdirSync(folder).length - 1} pictures.`);
