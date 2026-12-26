#!/usr/bin/env node
/**
 * The New features sheet (js/shared/whats-new.js) shows everything missed by
 * somebody who skipped releases, newest first (2026-12-26).
 *
 *   PLAYWRIGHT_MODULE=file:///…/node_modules/playwright/index.mjs node scripts/test-whats-new-missed.mjs
 */
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
const FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../js/shared/whats-new.js');
const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const server = http.createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'text/html' }); r.end('<!doctype html><body>'); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const browser = await (pw.default || pw).chromium.launch();
const page = await browser.newPage();
await page.goto(`http://127.0.0.1:${server.address().port}`);
await page.evaluate(() => { window.BB = { t: (k, v) => k + (v && v.v ? ' ' + v.v : '') }; });
await page.addScriptTag({ path: FILE });
const got = (seen) => page.evaluate((seen) => {
  document.querySelector('.bbwn-back')?.remove();
  if (seen) localStorage.setItem('k', seen); else localStorage.removeItem('k');
  const setting = { get: () => false, set: () => true };
  const wn = BB.whatsNew.create({ seenKey: 'k', releases: {
    '1.44': [{ id: 'a', titleKey: 'A', bodyKey: 'x', setting }, { id: 'n', titleKey: 'N', bodyKey: 'x', setting: null }],
    '1.50': [{ id: 'b', titleKey: 'B', bodyKey: 'x', setting: null }, { id: 'no', titleKey: 'No', bodyKey: 'x', setting, applies: () => false }],
  } });
  if (!wn.shouldShow({})) return 'no sheet';
  const el = wn.show();
  return el.querySelector('.bbwn-v').textContent.replace('whatsnew.newIn ', '') + '|' + [...el.querySelectorAll('.bbwn-t')].map(x => x.textContent).join(',') + '|' + localStorage.getItem('k');
}, seen);
assert.equal(await got('1.43'), '1.44, 1.50|B,A,N|1.50');
assert.equal(await got('1.44'), '1.50|B|1.50');
assert.equal(await got(null), '1.44, 1.50|B,A|1.50');
assert.equal(await got('1.50'), 'no sheet');
console.log('  ✓ missed releases show together, newest first; seen ones never again');
await browser.close(); server.close();
