#!/usr/bin/env node
/**
 * Event themes (James, 2026-12-12): "add equivalent themes to bipolar
 * anonymous" and "do we have a way to turn off a theme for someone? they might
 * be triggered by Christmas". On 20 December (Christmas in its colours):
 *   the board wears the snowy colours behind the posts, its logo has 🎄 and the
 *   card is at the top of General; "Turn off this theme" takes the card, the
 *   colours and the emoji away, with Undo; the Event themes sheet (board menu,
 *   and Bipolar Bear's home settings) has a switch per day, unticked by
 *   default, and "Hide all". Negative controls: Undo puts it all back; another
 *   day's switch leaves Christmas showing; the admin preview still shows a day
 *   that is off.
 *
 *   PLAYWRIGHT_MODULE=file:///…/node_modules/playwright/index.mjs node scripts/test-aware-off.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { chromium } = pw.default || pw;

let passed = 0;
function ok(name) { passed++; console.log('  ✓ ' + name); }

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.webp': 'image/webp' };
const server = http.createServer((req, res) => {
  const p = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;
const FIREBASE_STUB = fs.readFileSync(path.join(ROOT, 'scripts/test-pdf-progress.mjs'), 'utf8').split('const FIREBASE_STUB = `')[1].split('`;')[0];


const browser = await chromium.launch();
async function open(url, extra = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  page.__errors = [];
  page.on('pageerror', e => { if (!/firebase|Firestore/i.test(e.message)) page.__errors.push(e.message); });
  await page.route('**/*', route => {
    const u = route.request().url();
    if (u.includes('firebasejs/') && u.includes('firebase-app-compat')) return route.fulfill({ contentType: 'text/javascript', body: FIREBASE_STUB });
    if (u.includes('firebasejs/')) return route.fulfill({ contentType: 'text/javascript', body: '' });
    if (u.startsWith(BASE)) return /service-worker\.js|firebase-messaging-sw\.js/.test(u) ? route.abort() : route.continue();
    return route.abort();
  });
  await page.addInitScript(x => {
    if (sessionStorage.getItem('__seeded')) return;
    sessionStorage.setItem('__seeded', '1');
    localStorage.clear();
    localStorage.setItem('bbLanguage', 'en');
    localStorage.setItem('bbTheme', 'light'); localStorage.setItem('bbAnonTheme', 'light');
    localStorage.setItem('bbAwareToday', '2026-12-20');
    localStorage.setItem('bbAnon_monika', 'TestBear');
    localStorage.setItem('bbOnboardingStep', '12'); localStorage.setItem('bbHasEntries', '1');
    localStorage.setItem('bbGuestNoPin', '1'); localStorage.setItem('bbWhatsNewSeen', '9.99');
    Object.keys(x).forEach(k => localStorage.setItem(k, x[k]));
  }, extra);
  await page.goto(BASE + url);
  await page.waitForFunction(() => window.BB && BB.awareness && typeof BB.awareness.openSettings === 'function');
  return { ctx, page };
}
async function toBoard(page) {
  await page.waitForTimeout(1200);
  await page.evaluate(() => {
    setupFAB();
    document.querySelectorAll('.screen').forEach(s => { s.style.display = ''; });
    showScreen('board');
    const feed = document.getElementById('post-list');
    if (feed && !document.querySelector('.bbaw-card')) feed.insertAdjacentHTML('afterbegin', BB.awareness.boardHtml());
  });
  await page.waitForTimeout(300);
}
const cls = (page, c) => page.evaluate(x => document.documentElement.classList.contains(x), c);
const boardBg = page => page.evaluate(() => getComputedStyle(document.getElementById('screen-board')).backgroundImage);

console.log('The board on 20 December');
{
  const { ctx, page } = await open('/anonymous.html');
  await toBoard(page);
  assert.equal(await cls(page, 'bb-aware-xmas'), true);
  assert.match(await boardBg(page), /gradient/);
  assert.equal(await page.evaluate(() => document.querySelector('.board-logo').getAttribute('data-aware-emoji')), '🎄');
  ok('the board wears Christmas: the snowy colours behind the posts and 🎄 on its logo');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.board-header')).backgroundImage), 'none');
  ok('its header keeps the yellow');
  await page.screenshot({ path: process.env.SHOT_DIR ? process.env.SHOT_DIR + '/aware-board.png' : '/dev/null' }).catch(() => {});

  // Turn off this theme, from the card.
  assert.equal(await page.isVisible('.bbaw-card [data-aware-off]'), true);
  await page.click('.bbaw-card [data-aware-off]');
  assert.equal(await page.$('.bbaw-card'), null);
  assert.equal(await cls(page, 'bb-aware-xmas'), false);
  assert.equal(await page.evaluate(() => document.querySelector('.board-logo').hasAttribute('data-aware-emoji')), false);
  assert.match(await page.textContent('#bbaw-toast'), /Christmas theme turned off/);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('bbAwareThemeOff'))), ['xmas']);
  ok('"Turn off this theme" takes the card, colours and emoji away and says so');
  await page.click('#bbaw-toast button');
  assert.equal(await cls(page, 'bb-aware-xmas'), true);
  assert.equal(await page.isVisible('#post-list .bbaw-card'), true);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('bbAwareThemeOff'))), []);
  ok('Undo brings it all back (negative control)');

  // The menu's Event themes sheet.
  await page.evaluate(() => document.getElementById('ms-events-btn').click());
  assert.equal(await page.isVisible('#bbaw-set'), true);
  const ticks = await page.evaluate(() => [...document.querySelectorAll('#bbaw-set [data-off-id]')].map(c => [c.getAttribute('data-off-id'), c.checked]));
  assert.equal(ticks.length, 7);
  assert.ok(ticks.every(t => t[1] === false));
  ok('the menu\'s Event themes sheet: Hide all plus one switch per day, all unticked');
  await page.check('#bbaw-set [data-off-id="hal"]');
  assert.equal(await cls(page, 'bb-aware-xmas'), true);
  ok('hiding Halloween leaves Christmas showing (negative control)');
  await page.check('#bbaw-set [data-off-id="xmas"]');
  assert.equal(await cls(page, 'bb-aware-xmas'), false);
  assert.equal(await page.textContent('#ms-events-status'), '2 hidden');
  ok('hiding Christmas there takes it away at once; the menu row says "2 hidden"');
  await page.check('#bbaw-set [data-off-id="all"]');
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('#bbaw-set [data-off-id]:not([data-off-id="all"])')].every(c => c.checked && c.disabled)), true);
  assert.equal(await page.textContent('#ms-events-status'), 'All hidden');
  ok('Hide all ticks and locks every day');
  await page.click('#bbaw-set [data-set-close]');
  assert.equal(await page.$('#bbaw-set'), null);

  // The admin's preview still shows a day that is off.
  await page.evaluate(() => { localStorage.setItem('bbAwarePreview', JSON.stringify({ id: 'xmas', left: 0, until: Date.now() + 3600e3 })); BB.awareness.mountBoard({ quiet: true }); });
  assert.equal(await cls(page, 'bb-aware-xmas'), true);
  ok('the admin\'s preview still shows it');
  assert.deepEqual(page.__errors, []);
  await ctx.close();
}

console.log('Bipolar Bear\'s home');
{
  const { ctx, page } = await open('/index.html', { bbAwareThemeOff: '["xmas"]' });
  await page.waitForTimeout(1500);
  assert.equal(await cls(page, 'bb-aware-xmas'), false);
  assert.equal(await page.evaluate(() => document.getElementById('awarenessSlot').innerHTML.trim()), '');
  assert.equal(await page.evaluate(() => document.querySelector('.logo-bounce-wrapper')?.hasAttribute('data-aware-emoji') && document.documentElement.classList.contains('bb-aware-near')), false);
  ok('turned off (on the board, same device): no card, colours or emoji on the home either');
  await page.evaluate(() => window.showProfileModal());
  assert.equal(await page.textContent('#idxEventThemesStatus'), '1 hidden');
  await page.click('#idxEventThemesBtn');
  await page.uncheck('#bbaw-set [data-off-id="xmas"]');
  assert.equal(await cls(page, 'bb-aware-xmas'), true);
  assert.match(await page.evaluate(() => document.getElementById('awarenessSlot').innerHTML), /bbaw-card/);
  ok('the home\'s settings sheet has Event themes; unticking Christmas brings it back');
  await page.click('#bbaw-set [data-set-close]');
  assert.equal(await page.textContent('#idxEventThemesStatus'), 'All showing');
  ok('…and its row then says "All showing"');
  assert.deepEqual(page.__errors, []);
  await ctx.close();
}

console.log(`\n${passed} passed`);
await browser.close();
server.close();
