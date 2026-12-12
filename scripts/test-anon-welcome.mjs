#!/usr/bin/env node
/**
 * The welcome message (James, 2026-12-12): Bipolar Bear's home says "You have 1
 * new message" on the Bipolar Anonymous card for someone who hasn't joined;
 * choosing a first moniker on the board owes them a welcome, which opens once
 * on the board ("Welcome to the board, <moniker>!"). Say hello opens a new post
 * on General. Negative controls: it never opens twice; with nothing owed it
 * doesn't open.
 *
 *   PLAYWRIGHT_MODULE=file:///…/node_modules/playwright/index.mjs node scripts/test-anon-welcome.mjs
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
        localStorage.setItem('bbOnboardingStep', '12'); localStorage.setItem('bbHasEntries', '1');
    localStorage.setItem('bbGuestNoPin', '1'); localStorage.setItem('bbWhatsNewSeen', '9.99');
    Object.keys(x).forEach(k => localStorage.setItem(k, x[k]));
  }, extra);
  await page.goto(BASE + url);
  await page.waitForFunction(() => window.BB && typeof BB.t === 'function');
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


console.log('Choosing a first moniker');
{
  const { ctx, page } = await open('/anonymous.html');
  await page.waitForTimeout(1200);
  await page.evaluate(() => {
    db = { collection: () => ({ doc: () => ({ get: async () => ({ exists: false, data: () => ({}) }), set: async () => {}, update: async () => {} }) }) };
    window._ensureAuthSession = async () => {};
    document.querySelectorAll('.screen').forEach(s => { s.style.display = ''; });
    showScreen('monika');
    setupMonika();
  });
  assert.equal(await page.evaluate(() => typeof openWelcomeMessage), 'function');
  await page.fill('#monika-input', 'Sunny');
  await page.click('#monika-btn');
  await page.waitForFunction(() => document.getElementById('screen-meds').classList.contains('active'), null, { timeout: 5000 });
  assert.equal(await page.evaluate(() => localStorage.getItem('bbAnon_welcomeOwed')), '1');
  ok('choosing a moniker owes the welcome message');

  await page.evaluate(() => { setupCompose(); setupFAB(); showScreen('board'); openWelcomeMessage(); });
  assert.equal(await page.isVisible('#ov-welcome-msg'), true);
  assert.equal(await page.textContent('#welcome-msg-title'), 'Welcome to the board, Sunny!');
  assert.match(await page.textContent('#ov-welcome-msg'), /1 new message/);
  assert.match(await page.textContent('#ov-welcome-msg'), /From the Bipolar Bear team/);
  assert.equal(await page.evaluate(() => localStorage.getItem('bbAnon_welcomeOwed')), null);
  ok('on the board: "1 new message", "Welcome to the board, Sunny!", from the Bipolar Bear team');
  await page.screenshot({ path: process.env.SHOT_DIR ? process.env.SHOT_DIR + '/welcome.png' : '/dev/null' }).catch(() => {});
  await page.click('#welcome-msg-look');
  assert.equal(await page.$('#ov-welcome-msg'), null);
  await page.evaluate(() => openWelcomeMessage());
  assert.equal(await page.$('#ov-welcome-msg'), null);
  ok('Look around closes it, and it never opens a second time (negative control)');

  await page.evaluate(() => { BB.storage.set('Anon_welcomeOwed', '1'); openWelcomeMessage(); });
  await page.click('#welcome-msg-hello');
  assert.equal(await page.$('#ov-welcome-msg'), null);
  assert.equal(await page.evaluate(() => !document.getElementById('ov-compose').classList.contains('hidden')), true);
  ok('Say hello opens a new post');
  assert.deepEqual(page.__errors, []);
  await ctx.close();
}

console.log('A member who already has a moniker');
{
  const { ctx, page } = await open('/anonymous.html', { bbAnon_monika: 'Old' });
  await page.waitForTimeout(1200);
  await page.evaluate(() => openWelcomeMessage());
  assert.equal(await page.$('#ov-welcome-msg'), null);
  ok('nothing owed, nothing opens (negative control)');
  await ctx.close();
}

console.log('Bipolar Bear\'s home');
{
  const { ctx, page } = await open('/index.html');
  await page.waitForFunction(() => typeof window._showAnonNewMsg === 'function', null, { timeout: 8000 });
  // First sight: not yet — the card just invites them, so it isn't a tutorial.
  await page.evaluate(() => { localStorage.removeItem('bbAnonNewMsgFirstSeen'); sessionStorage.removeItem('bbAnonNewMsgFirstSession'); window._showAnonNewMsg(); });
  await page.waitForTimeout(600);
  assert.equal(await page.textContent('#anonMessagesBadge'), '💬 Tap to join the community');
  await page.evaluate(() => window._showAnonNewMsg());
  assert.equal(await page.textContent('#anonMessagesBadge'), '💬 Tap to join the community');
  ok('the first time the card is seen, and again in that same open: no message yet (negative control)');
  // A later open of the app (a new session).
  await page.evaluate(() => { sessionStorage.removeItem('bbAnonNewMsgFirstSession'); window._showAnonNewMsg(); });
  assert.equal(await page.textContent('#anonMessagesBadge'), '✉️ You have 1 new message');
  ok('the next time the app is opened: "You have 1 new message"');
  // Or three hours on, in the same open.
  await page.evaluate(() => { sessionStorage.setItem('bbAnonNewMsgFirstSession', '1'); localStorage.setItem('bbAnonNewMsgFirstSeen', String(Date.now() - 2.9 * 3600e3)); window._showAnonNewMsg(); });
  assert.equal(await page.textContent('#anonMessagesBadge'), '💬 Tap to join the community');
  await page.evaluate(() => { localStorage.setItem('bbAnonNewMsgFirstSeen', String(Date.now() - 3.1 * 3600e3)); window._showAnonNewMsg(); });
  assert.equal(await page.textContent('#anonMessagesBadge'), '✉️ You have 1 new message');
  ok('or after 3 hours in the same open (not at 2.9)');
  assert.equal(await page.evaluate(() => document.getElementById('anonMessagesBadge').classList.contains('anon-newmsg')), true);
  ok('the Bipolar Anonymous card says "✉️ You have 1 new message"');
  await page.evaluate(() => { localStorage.setItem('bbLanguage', 'de'); BB.i18n.setLanguage('de'); window._showAnonNewMsg(); });
  assert.equal(await page.textContent('#anonMessagesBadge'), '✉️ Du hast 1 neue Nachricht');
  ok('in German too');
  await ctx.close();
}

console.log(`\n${passed} passed`);
await browser.close();
server.close();
