#!/usr/bin/env node
/**
 * Bipolar Anonymous: closing a half-written post or comment asks first (James,
 * 2026-12-26: "Are you sure you want to discard this"). A swipe down, Cancel or
 * the ✕, a tap outside and Escape (Android's back takes the same road) all ask;
 * Keep writing leaves everything as it was; Discard empties it. Negative
 * controls: with nothing written the sheets just close, and posting asks nothing.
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
  setupThread();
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
async function swipe(dy, ms, ov = 'ov-compose') {
  // On a busy computer the sheet can still be sliding up: measure it once it has stopped.
  await page.evaluate(o => Promise.all(document.querySelector('#' + o + ' .sheet').getAnimations().map(a => a.finished.catch(() => {}))), ov);
  const r = await page.evaluate(o => { const b = document.querySelector('#' + o + ' .sheet').getBoundingClientRect(); return { x: b.left + 12, y: b.top + 6 }; }, ov);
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
const poll = () => page.evaluate(() => [...document.querySelectorAll('#compose-poll .poll-opt-input')].map(i => i.value));
const asking = () => page.evaluate(() => !document.getElementById('ov-discard').classList.contains('hidden'));
const intact = async () => {
  assert.equal(await isOpen(), true);
  assert.equal(await page.inputValue('#compose-ta'), 'Which helps you sleep?');
  assert.deepEqual(await poll(), ['Reading', 'Music', 'A walk']);
  assert.equal(await page.evaluate(() => document.querySelector('#ov-compose .sheet').style.transform), '');
};
await swipe(60, 400);
assert.equal(await asking(), false);
ok('a short 60 px pull springs back and asks nothing (negative control)');
for (const [how, go] of [
  ['a swipe down', () => swipe(150, 400)],
  ['Cancel', () => page.click('#compose-cancel')],
  ['a tap outside', tapOutside],
  ['Escape', () => page.keyboard.press('Escape')],
]) {
  await go();
  await page.waitForTimeout(150);
  assert.equal(await asking(), true, how);
  assert.equal(await page.textContent('#discard-title'), 'Discard this post?');
  if (how === 'a swipe down' && process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page.click('#discard-keep');
  assert.equal(await asking(), false);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'compose-ta');
  await page.waitForTimeout(350);
  await intact();
  ok(how + ' asks; Keep writing leaves the words and the poll as they were');
}
await swipe(150, 400);
await swipe(150, 400, 'ov-discard');
assert.equal(await asking(), false);
await intact();
ok('swiping the question itself away means Keep writing');
await swipe(150, 400);
await page.click('#discard-confirm');
assert.equal(await isOpen(), false);
assert.equal(await asking(), false);
await openSheet();
assert.equal(await page.inputValue('#compose-ta'), '');
assert.equal(await visible('#compose-poll'), false);
ok('Discard closes it, and ✏️ opens empty');

console.log('Posting');
await page.fill('#compose-ta', 'Board news');
await page.evaluate(() => { BB.storage.set('Anon_isAdmin', 'true'); closeOv('ov-compose'); });
await openSheet();
await page.click('#compose-ann-row');
await page.click('#compose-post');
await page.waitForFunction(() => window.__calls.length > 0, null, { timeout: 5000 });
assert.equal(await asking(), false);
await openSheet();
assert.equal(await page.inputValue('#compose-ta'), '');
ok('posting asks nothing, and ✏️ opens empty after it (negative control)');
// The first post also offers notifications: shut that too.
await page.evaluate(() => document.querySelectorAll('.overlay:not(.hidden)').forEach(o => o.classList.add('hidden')));

console.log('A comment half written');
const threadOpen = () => page.evaluate(() => !document.getElementById('ov-thread').classList.contains('hidden'));
const openIt = async (text) => { await page.evaluate(t => {
  commentTargetId = 'p1';
  const ta = document.getElementById('thread-ta');
  ta.value = t; if (t) _keepCommentDraft();
  openOv('ov-thread');
}, text); await page.waitForTimeout(500); };   // let it finish sliding up
await openIt('');
await swipe(150, 400, 'ov-thread');
assert.equal(await threadOpen(), false);
await openIt('@TestBear ');
await page.click('#thread-close');
assert.equal(await threadOpen(), false);
ok('an empty comment, or only the @name a reply starts with, just closes (negative control)');
for (const [how, go] of [
  ['a swipe down', () => swipe(150, 400, 'ov-thread')],
  ['the ✕', () => page.click('#thread-close')],
]) {
  await openIt('It gets easier');
  await go();
  await page.waitForTimeout(150);
  assert.equal(await asking(), true, how);
  assert.equal(await page.textContent('#discard-title'), 'Discard this comment?');
  await page.click('#discard-keep');
  await page.waitForTimeout(350);
  assert.equal(await threadOpen(), true);
  assert.equal(await page.inputValue('#thread-ta'), 'It gets easier');
  await go();
  await page.waitForTimeout(150);
  await page.click('#discard-confirm');
  assert.equal(await threadOpen(), false);
  assert.equal(await page.evaluate(() => _commentDrafts.has('p1')), false);
  ok(how + ' asks; Keep writing keeps the comment, Discard deletes it and closes the thread');
}

assert.deepEqual(errors, []);
console.log(`\n${passed} passed`);
await browser.close();
server.close();
