#!/usr/bin/env node
/**
 * Bipolar Anonymous dock and Survival Kit (James, 2026-12-12: "get rid of the
 * announcement tab and instead add a survival kit button … to right of wiki
 * button and the action button (✏️) could be larger to match the bottom pill").
 *
 *   - the dock is ✏️ 💬 📖 🧰, no 📢, and ✏️ is the big disc standing out of
 *     the pill's left end;
 *   - announcements sit at the top of General, above the chat (negative
 *     control: a chat post doesn't go above them), and a new one dots 💬;
 *   - 🧰 opens the Survival Kit sheet; Get help now opens the crisis lines;
 *     on the website the full kit is the Bear page itself;
 *   - the admin's "📢 Post as an announcement" sends to Announcements with the
 *     picture button; a member doesn't get the switch (negative control).
 *
 *   PLAYWRIGHT_MODULE=file:///…/node_modules/playwright/index.mjs node scripts/test-anon-dock-kit.mjs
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

console.log('The dock');
assert.equal(await page.$('#fab-ann'), null);
assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.fab-bar > button')].filter(b => getComputedStyle(b).display !== 'none').map(b => b.id)),
  ['fab-compose', 'fab-gen', 'fab-wiki', 'fab-kit']);
ok('✏️ 💬 📖 🧰, no 📢');
const g = await page.evaluate(() => {
  const r = id => document.getElementById(id).getBoundingClientRect();
  const bar = document.querySelector('.fab-bar').getBoundingClientRect();
  return { c: r('fab-compose'), w: r('fab-gen'), bar: { left: bar.left, top: bar.top } };
});
assert.ok(g.c.width >= g.w.width * 1.4, 'disc much bigger than the other buttons');
assert.ok(g.c.left < g.bar.left && g.c.top < g.bar.top, 'disc stands out of the pill');
ok('✏️ is the big disc standing out of the pill\'s left end');

console.log('Announcements on General');
await page.evaluate(() => {
  BB.storage.remove('Anon_isAdmin');
  const t = Date.now();
  postsByTab.announcements = [{ id: 'a1', tab: 'announcements', text: 'Hello from the admin', isAdmin: true, timestamp: { toMillis: () => t - 60000 } }];
  postsByTab.general = [{ id: 'g1', tab: 'general', name: 'Otter', text: 'A chat post', timestamp: { toMillis: () => t } }];
  setTab('general');
});
// Announcements hidden for now (James, 2026-12-16: SHOW_ANNOUNCEMENTS in js/anonymous.js).
const SHOWN = await page.evaluate(() => SHOW_ANNOUNCEMENTS);
const feed = await page.evaluate(() => document.getElementById('post-list').innerText);
if (!SHOWN) {
  assert.ok(feed.includes('A chat post'));
  assert.ok(!feed.includes('Hello from the admin'), 'no admin announcement on General');
  assert.doesNotMatch(feed, /Welcome/i);
  ok('announcements hidden: neither the admin\'s nor the built-in cards show on General, the chat does');
  await page.evaluate(() => {
    setTab('wiki');
    postsByTab.announcements = [{ id: 'a2', tab: 'announcements', name: 'x', text: 'New one', timestamp: { toMillis: () => Date.now() + 5000 } }, ...postsByTab.announcements];
    renderTabBadges();
  });
  assert.equal(await page.evaluate(() => document.getElementById('fab-gen').classList.contains('has-badge')), false);
  await page.evaluate(() => {
    postsByTab.general = [{ id: 'g2', tab: 'general', name: 'Badger', text: 'Newer chat', timestamp: { toMillis: () => Date.now() + 5000 } }, ...postsByTab.general];
    renderTabBadges();
  });
  assert.equal(await page.evaluate(() => document.getElementById('fab-gen').classList.contains('has-badge')), true);
  await page.evaluate(() => setTab('general'));
  ok('a hidden announcement doesn\'t dot 💬 (control: a new chat post does)');
} else {
assert.ok(feed.includes('Hello from the admin') && feed.includes('A chat post'));
assert.ok(feed.indexOf('Hello from the admin') < feed.indexOf('A chat post'), 'the newer chat post stays below the announcement');
assert.match(feed, /Welcome/i);
ok('the admin\'s announcement and the built-in cards sit at the top of General, the chat below (negative control: a newer chat post stays under)');
await page.evaluate(() => {
  setTab('wiki');
  postsByTab.announcements = [{ id: 'a2', tab: 'announcements', name: 'x', text: 'New one', timestamp: { toMillis: () => Date.now() + 5000 } }, ...postsByTab.announcements];
  renderTabBadges();
});
assert.equal(await page.evaluate(() => document.getElementById('fab-gen').classList.contains('has-badge')), true);
await page.evaluate(() => setTab('general'));
assert.equal(await page.evaluate(() => document.getElementById('fab-gen').classList.contains('has-badge')), false);
ok('a new announcement dots 💬, and seeing General clears it');
}

console.log('🧰 Survival Kit');
await page.click('#fab-kit');
assert.equal(await visible('#ov-kit .sheet'), true);
assert.match(await page.textContent('#ov-kit'), /Survival Kit/);
assert.equal(await page.getAttribute('#kit-full', 'href'), 'survival-kit.html');
ok('🧰 opens the Survival Kit sheet; on the website the full kit is Bear\'s own page');
await page.click('#kit-help');
assert.equal(await visible('#ov-help .sheet'), true);
assert.equal(await page.evaluate(() => document.getElementById('ov-kit').classList.contains('hidden')), true);
ok('Get help now swaps it for the crisis lines');
await page.evaluate(() => closeOv('ov-help'));

console.log('Posting an announcement from General');
const openCompose = () => page.evaluate(() => {
  currentTab = 'general'; setComposeMode(); resetComposeAnn(); resetComposePoll(); resetComposePhoto();
  document.getElementById('compose-ta').value = ''; openOv('ov-compose');
});
await openCompose();
assert.equal(await visible('#compose-ann-row'), false);
assert.equal(await page.evaluate(() => _composeTab()), 'general');
ok('a member has no "Post as an announcement" (negative control)');
await page.evaluate(() => { closeOv('ov-compose'); BB.storage.set('Anon_isAdmin', 'true'); });
await openCompose();
if (!SHOWN) {
  assert.equal(await visible('#compose-ann-row'), false);
  assert.equal(await page.evaluate(() => _composeTab()), 'general');
  ok('announcements hidden: the admin has no "Post as an announcement" either');
  assert.deepEqual(errors, []);
  console.log(`\n${passed} passed`);
  await browser.close();
  server.close();
  process.exit(0);
}
assert.equal(await visible('#compose-ann-row'), true);
assert.equal(await page.isChecked('#compose-as-ann'), false);
assert.equal(await visible('#compose-photo-toggle'), false);
await page.click('#compose-ann-row');
assert.equal(await page.evaluate(() => _composeTab()), 'announcements');
assert.equal(await visible('#compose-photo-toggle'), true);
assert.equal(await visible('#compose-poll-toggle'), false);
ok('the admin\'s switch starts unticked; ticked, the post goes to Announcements with the picture button');
await page.fill('#compose-ta', 'Board news');
await page.evaluate(() => { document.getElementById('compose-post').disabled = false; });
await page.click('#compose-post');
await page.waitForFunction(() => window.__calls.length > 0, null, { timeout: 5000 });
const call = await page.evaluate(() => window.__calls[0]);
assert.equal(call[0], 'adminAnonPost');
assert.equal(call[1].tab, 'announcements');
ok('it is sent as an announcement');

assert.deepEqual(errors, []);
console.log(`\n${passed} passed`);
await browser.close();
server.close();
