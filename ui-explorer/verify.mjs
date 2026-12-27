/** Opens every preview, looks for horizontal scrolling at every size and walks through the workbench. The service must be running. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { localRoot } from './config.mjs';
import { launchBrowser } from './renderer.mjs';

const origin = `http://127.0.0.1:${process.env.UI_EXPLORER_PORT ?? 5194}`;
const only = process.argv[2];
const evidence = path.join(localRoot, 'evidence');
fs.mkdirSync(evidence, { recursive: true });
const catalog = await (await fetch(origin + '/__ui-explorer/catalog')).json();
assert.equal(catalog.name, 'Xareable');
const items = [...catalog.screens, ...catalog.components].filter((item) => item.fixture && (!only || item.id.includes(only)));
const problems = [];
// Scrollbars take their real space here, as on a computer.
const browser = await launchBrowser({ ignoreDefaultArgs: ['--hide-scrollbars'] });
const widths = [320, 360, 390, 480, 640, 700, 768, 820, 900, 1024, 1100, 1180, 1280, 1366, 1440, 1680, 1920];

/** Whatever would show a horizontal scrollbar: the page itself, or an area that should only scroll down. */
const tooWide = () => {
  const found = [];
  const page = document.documentElement;
  if (page.scrollWidth > page.clientWidth) found.push(`page +${page.scrollWidth - page.clientWidth}px`);
  for (const area of document.querySelectorAll('body *')) {
    if (area.scrollWidth <= area.clientWidth || !area.clientWidth || /overflow-x-auto|overflow-auto/.test(area.getAttribute('class') ?? '')) continue;
    if (['auto', 'scroll'].includes(getComputedStyle(area).overflowX) && area.tagName !== 'TEXTAREA') found.push(`${area.tagName.toLowerCase()}.${String(area.className).slice(0, 60)} +${area.scrollWidth - area.clientWidth}px`);
  }
  return found.join(', ');
};

try {
  const page = await (await browser.newContext({ reducedMotion: 'reduce' })).newPage();
  for (const item of items) {
    const query = item.kind === 'screen' ? 'scenario=' + item.scenario : 'name=' + item.name;
    for (const start of [390, 1440]) {
      await page.setViewportSize({ width: start, height: 800 });
      await page.goto(`${origin}/ui-explorer/preview.html?${query}`, { waitUntil: 'commit' });
      const state = await page.waitForFunction(() => window.__UI_EXPLORER_ERROR__
        ? { error: window.__UI_EXPLORER_ERROR__ }
        : window.__UI_EXPLORER_READY__ && { address: location.pathname + location.search }, null, { timeout: 25_000 })
        .then((handle) => handle.jsonValue(), (error) => ({ error: error.message.split('\n')[0] }));
      const wrong = state.error ?? (item.scene && item.scene.path !== state.address ? `went to ${state.address}` : '');
      if (wrong) problems.push(`${item.name} at ${start}px: ${wrong}`);
      // A window opened on a phone stays open while it grows, so both starting points matter.
      for (const width of widths.filter((value) => (start === 390 ? value < 768 : value >= 768))) {
        await page.setViewportSize({ width, height: 800 });
        await page.waitForTimeout(60);
        const wide = await page.evaluate(tooWide);
        if (wide) problems.push(`${item.name} at ${width}px: ${wide}`);
      }
    }
  }
  console.log(`Checked ${items.length} previews at ${widths.length} widths`);
  if (!only) {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(origin + '/ui-explorer/');
    await page.locator('.ux-thumbnail img.is-ready').first().waitFor({ timeout: 60_000 });
    assert.equal(await page.locator('.ux-card').count(), catalog.screens.length);
    await page.getByLabel('Search library').fill('billing');
    assert.equal(await page.locator('.ux-card').count(), catalog.screens.filter((item) => /billing/i.test(item.name + item.group + item.file)).length);
    await page.goto(origin + '/ui-explorer/#tokens');
    await page.locator('.ux-token').first().waitFor();
    assert.equal(await page.locator('.ux-token').count(), catalog.tokens.length);
    console.log('Checked gallery, search and color tokens');
  }
} finally {
  await browser.close();
  fs.writeFileSync(path.join(evidence, 'verify.json'), JSON.stringify({ checked: items.length, problems }, null, 2) + '\n');
}
if (problems.length) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
}
