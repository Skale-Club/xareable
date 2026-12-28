import { existsSync } from 'node:fs';
import { chromium } from 'playwright-core';

const IDLE_CLOSE = 60_000;

/** Launches the installed Chromium, or Chrome/Edge on Windows. UI_EXPLORER_CHROMIUM selects another one. */
export function launchBrowser(options = {}) {
  const executablePath = [process.env.UI_EXPLORER_CHROMIUM, '/usr/bin/chromium', '/usr/bin/google-chrome'].find((file) => file && existsSync(file));
  if (executablePath) return chromium.launch({ ...options, executablePath, args: process.getuid?.() === 0 ? ['--no-sandbox'] : [] });
  return chromium.launch({ ...options, channel: 'chrome' }).catch(() => chromium.launch({ ...options, channel: 'msedge' }));
}

/** One browser page for all captures. It closes by itself when idle, to give the memory back. */
export function createRenderer() {
  let browser;
  let page;
  let timer;
  const close = async () => {
    clearTimeout(timer);
    const closing = browser;
    browser = page = undefined;
    await closing?.close();
  };
  return async (name, ...args) => {
    if (name === 'close') return close();
    clearTimeout(timer);
    timer = setTimeout(() => void close().catch(() => {}), IDLE_CLOSE);
    timer.unref();
    if (!page || page.isClosed()) {
      await close();
      browser = await launchBrowser();
      page = await browser.newPage({ reducedMotion: 'reduce' });
    }
    if (name === 'set') return page.setViewportSize({ width: Number(args[1]), height: Number(args[2]) });
    if (name === 'open') return page.goto(args[0], { waitUntil: 'commit', timeout: 25_000 });
    if (name === 'eval') return { result: await page.evaluate(args[0]) };
    if (name === 'screenshot') return page.screenshot({ path: args[0] });
    throw Error('Unknown renderer command: ' + name);
  };
}
