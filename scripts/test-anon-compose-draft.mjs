#!/usr/bin/env node
/**
 * Bipolar Anonymous: a post being written isn't lost (James, 2026-12-12: "too
 * easy to close the drawer when writing a post by mistake, I just lost a poll
 * I was mid writing"). Closing keeps the words AND the poll (options, and the
 * admin's ticks); a tap outside with something written only nudges the sheet
 * (negative control: an empty sheet still closes on a tap outside); closing
 * says the draft is kept; posting clears it (negative control).
 *
 *   PLAYWRIGHT_MODULE=file:///…/node_modules/playwright/index.mjs node scripts/test-anon-compose-draft.mjs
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
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => { if (!/firebase|Firestore/i.test(e.message)) errors.push(e.message); });
await page.route('**/*', route => {
  const u = route.request().url();
  if (u.includes('firebasejs/') && u.includes('firebase-app-compat')) return route.fulfill({ contentType: 'text/javascript', body: FIREBASE_STUB });
  if (u.includes('firebasejs/')) return route.fulfill({ contentType: 'text/javascript', body: '' });
  if (u.startsWith(BASE)) return /service-worker\.js|firebase-messaging-sw\.js/.test(u) ? route.abort() : route.continue();
  return route.abort();
});
await page.addInitScript(() => {
  if (sessionStorage.getItem('__seeded')) return;
  sessionStorage.setItem('__seeded', '1');
  localStorage.clear();
  localStorage.setItem('bbLanguage', 'en');
  localStorage.setItem('bbNativeFeel', '1'); // the phone's swipe-down-to-close, on this desktop browser
  localStorage.setItem('bbAnon_monika', 'TestBear');
});
await page.goto(BASE + '/anonymous.html');
await page.waitForFunction(() => window.BB && typeof BB.t === 'function' && typeof window.resetComposePhoto === 'function');
await page.waitForTimeout(1500);   // let the signed-out auth listener settle

// A fake Firestore: the picture doc answers with real JPEG bytes; writes resolve.
await page.evaluate(() => {
  window.__calls = [];
  window.__gets = [];
  window._callFn = async (name, data) => { window.__calls.push([name, data]); return { id: 'srv-1' }; };
  window._adminSession = async () => {};
  window._ensureAuthSession = async () => {};
  const c = document.createElement('canvas'); c.width = 30; c.height = 20;
  { const g = c.getContext('2d'); const gr = g.createLinearGradient(0, 0, 30, 20); gr.addColorStop(0, '#f6c445'); gr.addColorStop(1, '#4b8bd6'); g.fillStyle = gr; g.fillRect(0, 0, 30, 20); }
  const bytes = Uint8Array.from(atob(c.toDataURL('image/jpeg').split(',')[1]), ch => ch.charCodeAt(0));
  db = { collection: (name) => ({ doc: (id) => ({
    get: async () => { window.__gets.push(name + '/' + id); return { exists: true, data: () => ({ data: { toUint8Array: () => bytes } }) }; },
    update: async () => {}, set: async () => {},
  }) }) };
  BB.storage.set('Anon_isAdmin', 'true');
  BB.storage.set('Anon_hasPosted', 'true');
  setupCompose();   // initBoard() runs these after sign-in, which never happens here
  setupFAB();
  document.querySelectorAll('.screen').forEach(s => { s.style.display = 'none'; s.classList.remove('active'); });
  const b = document.getElementById('screen-board'); b.style.display = 'flex'; b.classList.add('active');
});
const visible = (sel) => page.evaluate(s => { const e = document.querySelector(s); return !!e && getComputedStyle(e).display !== 'none' && !e.closest('.hidden'); }, sel);
const openSheet = () => page.evaluate(() => { setTab('general'); document.getElementById('fab-compose').click(); });
const isOpen = () => page.evaluate(() => !document.getElementById('ov-compose').classList.contains('hidden'));
const tapOutside = () => page.mouse.click(195, 40);

// Real swipes, by touch, from the sheet's top edge.
const cdp = await ctx.newCDPSession(page);
await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
async function swipe(dy, ms) {
  const r = await page.evaluate(() => { const b = document.querySelector('#ov-compose .sheet').getBoundingClientRect(); return { x: b.left + 12, y: b.top + 6 }; });
  const tp = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p.x, y: p.y }] : [] });
  await tp('touchStart', r);
  const steps = 10;
  for (let i = 1; i <= steps; i++) { await tp('touchMove', { x: r.x, y: r.y + dy * i / steps }); await page.waitForTimeout(ms / steps); }
  await tp('touchEnd');
  await page.waitForTimeout(600);
}
console.log('An empty sheet');
await page.evaluate(() => BB.storage.remove('Anon_isAdmin'));
await openSheet();
assert.equal(await isOpen(), true);
await tapOutside();
assert.equal(await isOpen(), false);
ok('an empty sheet still closes on a tap outside (negative control)');
await openSheet();
await swipe(150, 400);
assert.equal(await isOpen(), false);
ok('an empty sheet closes on an ordinary 150 px pull (negative control)');

console.log('A poll half written');
await openSheet();
await page.fill('#compose-ta', 'Which helps you sleep?');
await page.click('#compose-poll-toggle');
const inputs = page.locator('#compose-poll .poll-opt-input');
await inputs.nth(0).fill('Reading');
await inputs.nth(1).fill('Music');
await page.click('#compose-poll-more');
await inputs.nth(2).fill('A walk');
await tapOutside();
assert.equal(await isOpen(), true);
assert.equal(await page.evaluate(() => document.querySelector('#ov-compose .sheet').classList.contains('sheet-nudge')), true);
ok('a tap outside only nudges the sheet while something is written');
assert.equal(await page.evaluate(() => document.getElementById('ov-compose').dataset.nfFirm), '1');
ok('the sheet is marked for the longer pull (data-nf-firm)');
await swipe(150, 400);
assert.equal(await isOpen(), true);
ok('a slow 150 px pull springs back: still open (it would close an empty sheet)');
await swipe(150, 60);
assert.equal(await isOpen(), true);
ok('a quick 150 px flick doesn\'t close it either');
await swipe(280, 400);
assert.equal(await isOpen(), false);
await page.waitForFunction(() => /Draft kept/.test(document.body.innerText), null, { timeout: 3000 });
ok('a long pull (over 220 px) closes it and says "Draft kept: tap ✏️ to carry on"');
await openSheet();
assert.equal(await page.inputValue('#compose-ta'), 'Which helps you sleep?');
assert.equal(await visible('#compose-poll'), true);
assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#compose-poll .poll-opt-input')].map(i => i.value)), ['Reading', 'Music', 'A walk']);
assert.match(await page.textContent('#compose-poll-toggle'), /Remove/i);
ok('✏️ brings back the words and the poll, all three options');

console.log('The admin\'s announcement');
await page.click('#compose-cancel');
await page.evaluate(() => { BB.storage.set('Anon_isAdmin', 'true'); });
await openSheet();
// Announcements hidden for now (James, 2026-12-16: SHOW_ANNOUNCEMENTS): no tickbox to keep.
if (!(await page.evaluate(() => SHOW_ANNOUNCEMENTS))) {
  assert.equal(await page.isVisible('#compose-ann-row'), false);
  await page.fill('#compose-ta', 'Board news');
  await page.click('#compose-cancel');
  await openSheet();
  assert.equal(await page.inputValue('#compose-ta'), 'Board news');
  ok('announcements hidden: the admin has no announcement tick, and the words come back');
} else {
await page.click('#compose-ann-row');
await page.fill('#compose-ta', 'Board news');
await page.check('#compose-no-comments');
await page.click('#compose-cancel');
await openSheet();
assert.equal(await page.isChecked('#compose-as-ann'), true);
assert.equal(await page.isChecked('#compose-no-comments'), true);
assert.equal(await page.inputValue('#compose-ta'), 'Board news');
ok('the announcement tick and No comments come back too');
}

console.log('Posting');
await page.evaluate(() => { document.getElementById('compose-post').disabled = false; });
await page.click('#compose-post');
await page.waitForFunction(() => window.__calls.length > 0, null, { timeout: 5000 });
await openSheet();
assert.equal(await page.inputValue('#compose-ta'), '');
assert.equal(await page.isChecked('#compose-as-ann'), false);
ok('once posted, ✏️ opens empty (negative control)');

assert.deepEqual(errors, []);
console.log(`\n${passed} passed`);
await browser.close();
server.close();
