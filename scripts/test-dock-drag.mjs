#!/usr/bin/env node
/**
 * Hold and drag on the Bipolar Bear dock (James, 2026-12-12: "tap and hold to
 * reorganise and tap and drag to a small 'remove from dock' space to remove
 * it, just above the dock"). Holding picks a button up and shows Remove from
 * dock above the bar; dropping on another slot swaps the two; dropping on an
 * empty + slot moves it; dropping on Remove takes it off with Undo. Negative
 * controls: a drag that starts before the hold moves nothing; dropping back
 * on its own slot changes nothing; Undo puts everything back.
 *
 *   PLAYWRIGHT_MODULE=file:///…/node_modules/playwright/index.mjs node scripts/test-dock-drag.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { chromium } = pw.default || pw;

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.webp': 'image/webp' };
const server = http.createServer((req, res) => {
  const p = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

// Signed-out Firebase: auth resolves to null, Firestore reads never resolve.
const FIREBASE_STUB = fs.readFileSync(path.join(ROOT, 'scripts/test-pdf-progress.mjs'), 'utf8').split('const FIREBASE_STUB = `')[1].split('`;')[0];

const browser = await chromium.launch();
let passed = 0;
function ok(name) { passed++; console.log('  ✓ ' + name); }

/** A fresh context seeded once. o: {meds, extra:{k:v}, days} */
async function open(url, o = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', ...(o.touch ? { hasTouch: true, isMobile: true } : {}) });
  const page = await ctx.newPage();
  page.on('pageerror', e => { if (!/firebase|Firestore/i.test(e.message)) console.log('    pageerror:', e.message); });
  page.__dialog = 'accept';
  page.on('dialog', d => (page.__dialog === 'dismiss' ? d.dismiss() : d.accept()));
  await page.route('**/*', route => {
    const u = route.request().url();
    if (u.includes('firebasejs/') && u.includes('firebase-app-compat')) return route.fulfill({ contentType: 'text/javascript', body: FIREBASE_STUB });
    if (u.includes('firebasejs/')) return route.fulfill({ contentType: 'text/javascript', body: '' });
    if (u.startsWith(BASE)) return /service-worker\.js|firebase-messaging-sw\.js/.test(u) ? route.abort() : route.continue();
    return route.abort();
  });
  await page.addInitScript(cfg => {
    if (sessionStorage.getItem('__seeded')) return;
    sessionStorage.setItem('__seeded', '1');
    localStorage.clear();
    localStorage.setItem('bbLanguage', 'en');
    localStorage.setItem('bbTheme', 'light');
    localStorage.setItem('bbOnboardingStep', '12'); localStorage.setItem('bbHasEntries', '1');
    localStorage.setItem('bbGuestNoPin', '1');
    localStorage.setItem('bbWhatsNewSeen', '9.99');
    localStorage.setItem('focusedModeEnabled', '0');
    const now = new Date(); now.setHours(12, 0, 0, 0);
    const k = t => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
    for (let i = cfg.days; i >= 1; i--) {
      const t = now.getTime() - i * 86400000;
      localStorage.setItem('entry:' + t, JSON.stringify({ date: k(t), timestamp: t, mood: 'stable', sleep: 7, energy: 4, medication: 'taken' }));
    }
    if (cfg.meds) localStorage.setItem('currentMedList', JSON.stringify(cfg.meds));
    Object.keys(cfg.extra || {}).forEach(x => localStorage.setItem(x, cfg.extra[x]));
  }, { days: 20, ...o });
  await page.goto(BASE + url);
  await page.waitForFunction(() => window.BB && typeof BB.t === 'function');
  return { ctx, page };
}
const L = (page, k) => page.evaluate(x => localStorage.getItem(x), k);
const DOCK = { extra: { bbFabsUnlocked: '1', bbFabFirstRunDone: '1', bbWaFabHidden: '1' } };
const freeSlot = async page => (await (await page.waitForFunction(() => [1, 2, 3, 4].find(s => { const p = document.getElementById('fabPh' + s); return p && getComputedStyle(p).display !== 'none'; }), null, { timeout: 15000 })).jsonValue());
async function hold(page, sel, ms = 700) {
  const b = await page.locator(sel).boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down(); await page.waitForTimeout(ms); await page.mouse.up();
  await page.waitForTimeout(150);
}
const askOpen = page => page.evaluate(() => !!document.querySelector('#bbDockHoldModal.open'));


const centre = async (page, sel) => { const b = await page.locator(sel).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
async function drag(page, fromSel, to, { holdMs = 700 } = {}) {
  const a = await centre(page, fromSel);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.waitForTimeout(holdMs);
  const steps = 12;
  for (let i = 1; i <= steps; i++) await page.mouse.move(a.x + (to.x - a.x) * i / steps, a.y + (to.y - a.y) * i / steps);
  await page.waitForTimeout(80);
  await page.mouse.up();
  await page.waitForTimeout(200);
}
// Within 3 px: a button the pointer still rests on has its hover scale.
const near = (a, b) => assert.ok(a != null && b != null && Math.abs(a - b) <= 3, a + ' vs ' + b);
const leftOf = (page, sel) => page.evaluate(s => { const el = document.querySelector(s); return el && getComputedStyle(el).display !== 'none' ? Math.round(el.getBoundingClientRect().left) : null; }, sel);

// 🆘 slot 1, 🏠 slot 2, 📣 slot 4, and + in slot 3 (🧠 hidden: it docks itself on a device with entries).
const PLAIN = { extra: { bbFabsUnlocked: '1', bbFabFirstRunDone: '1', bbDockHoldHintDone: '1', bbGameFabHidden: '1' } };

console.log('Hold and drag');
{
  const { ctx, page } = await open('/index.html', PLAIN);
  await page.waitForFunction(() => typeof window._dockMove === 'function');
  await page.waitForTimeout(300);
  const chatL = await leftOf(page, '#chatFab'), homeL = await leftOf(page, '#homeExtraFab');
  assert.ok(chatL != null && homeL != null && chatL < homeL, 'starting dock: 🆘 then 🏠');

  // Picking up shows Remove from dock just above the bar.
  const a = await centre(page, '#homeExtraFab');
  await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.waitForTimeout(700);
  assert.equal(await page.evaluate(() => document.getElementById('bbDockRemove')?.classList.contains('show')), true);
  const zone = await page.locator('#bbDockRemove').boundingBox();
  const bar = await page.evaluate(() => document.querySelector('.fab-footer').getBoundingClientRect().top);
  assert.ok(zone.y + zone.height <= bar && bar - (zone.y + zone.height) < 40, 'Remove from dock sits just above the bar');
  assert.match(await page.textContent('#bbDockRemove'), /Remove from dock/);
  await page.mouse.up(); await page.waitForTimeout(200);
  // Held and let go in place: the old question, nothing moved.
  assert.equal(await page.evaluate(() => !!document.querySelector('#bbDockHoldModal.open')), true);
  await page.click('#bbDockHoldCancel');
  near(await leftOf(page, '#homeExtraFab'), homeL);
  ok('holding a button picks it up and shows "Remove from dock" just above the bar; let go in place, it asks as before');

  // Drag 🏠 onto 🆘: they swap.
  await drag(page, '#homeExtraFab', await centre(page, '#chatFab'));
  near(await leftOf(page, '#homeExtraFab'), chatL);
  near(await leftOf(page, '#chatFab'), homeL);
  assert.equal(await page.evaluate(() => [localStorage.getItem('bbFabSlot_1'), localStorage.getItem('bbFabSlot_2')].join()), 'home,chat');
  assert.equal(await page.url().endsWith('/index.html'), true);
  ok('dragging 🏠 onto 🆘 swaps them, and the release opens neither');

  // Drag 🆘 to the empty + slot.
  const phL = await leftOf(page, '#fabPh3');
  await drag(page, '#chatFab', await centre(page, '#fabPh3'));
  near(await leftOf(page, '#chatFab'), phL);
  assert.equal(await page.evaluate(() => localStorage.getItem('bbFabSlot_3')), 'chat');
  ok('dragging 🆘 onto an empty + slot moves it there');

  // Dropped back on its own slot: nothing changes (negative control).
  const before = await page.evaluate(() => [1, 2, 3, 4].map(s => localStorage.getItem('bbFabSlot_' + s)).join());
  const c = await centre(page, '#chatFab');
  await drag(page, '#chatFab', { x: c.x + 3, y: c.y - 30 });
  assert.equal(await page.evaluate(() => [1, 2, 3, 4].map(s => localStorage.getItem('bbFabSlot_' + s)).join()), before);
  ok('dropped back on its own slot, nothing changes (negative control)');

  // A drag that starts before the hold is not a pick-up (negative control).
  const h = await centre(page, '#homeExtraFab'), t = await centre(page, '#feedbackFab, .feedback-fab');
  await page.mouse.move(h.x, h.y); await page.mouse.down();
  await page.mouse.move(t.x, t.y, { steps: 8 }); await page.waitForTimeout(700); await page.mouse.up(); await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => [1, 2, 3, 4].map(s => localStorage.getItem('bbFabSlot_' + s)).join()), before);
  ok('moving before the hold picks nothing up (negative control)');

  // Drop on Remove from dock: it goes, with Undo.
  const z = await page.evaluate(() => { const z = document.getElementById('bbDockRemove'); z.classList.add('show'); const r = z.getBoundingClientRect(); z.classList.remove('show'); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await drag(page, '.feedback-fab', z);
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.feedback-fab')).display), 'none');
  assert.equal(await page.evaluate(() => localStorage.getItem('bbFeedbackFabHidden')), '1');
  assert.match(await page.textContent('#bbDockToast'), /Send Feedback removed from the dock/);
  ok('dropping 📣 on Remove from dock takes it off and says so');
  await page.click('#bbDockToast button');
  assert.equal(await page.evaluate(() => localStorage.getItem('bbFeedbackFabHidden')), null);
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.querySelector('.feedback-fab')).display), 'none');
  assert.equal(await page.evaluate(() => [1, 2, 3, 4].map(s => localStorage.getItem('bbFabSlot_' + s)).join()), before);
  ok('Undo puts it back where it was');
  await ctx.close();
}

console.log('A slow drag');
{
  const { ctx, page } = await open('/index.html', PLAIN);
  await page.waitForFunction(() => typeof window._dockMove === 'function');
  await page.waitForTimeout(300);
  const chatL = await leftOf(page, '#chatFab'), homeL = await leftOf(page, '#homeExtraFab');
  // 🆘 picked up, wandered for 2.5 s, dropped on 🏠: they swap, and the
  // release (over 🆘, which opens a sheet on a tap) opens nothing.
  await page.evaluate(() => { window.__opened = 0; const o = window.openChatModal; window.openChatModal = function () { window.__opened++; return o.apply(this, arguments); }; });
  const a = await centre(page, '#chatFab'), b = await centre(page, '#homeExtraFab');
  await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.waitForTimeout(700);
  await page.mouse.move(a.x, a.y - 80, { steps: 6 }); await page.waitForTimeout(2500);
  await page.mouse.move(b.x, b.y, { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(300);
  // (the pointer still rests on it, so its hover scale can shift the box by a pixel or two)
  assert.ok(Math.abs(await leftOf(page, '#chatFab') - homeL) <= 3);
  assert.equal(await page.evaluate(() => localStorage.getItem('bbFabSlot_2')), 'chat');
  assert.equal(await page.evaluate(() => window.__opened), 0);
  assert.ok(page.url().endsWith('/index.html'));
  ok('a drag released 3 s after the pick-up still opens nothing');
  // A 2.5 s hold in place: only the question, the button doesn't open.
  const c = await centre(page, '#chatFab');
  await page.mouse.move(c.x, c.y); await page.mouse.down(); await page.waitForTimeout(2500); await page.mouse.up(); await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => !!document.querySelector('#bbDockHoldModal.open')), true);
  assert.equal(await page.evaluate(() => window.__opened), 0);
  assert.ok(page.url().endsWith('/index.html'));
  ok('a 2.5 s hold in place asks the question and opens nothing');
  await ctx.close();
}

console.log('On a phone (touch)');
{
  const { ctx, page } = await open('/index.html', { ...PLAIN, touch: true });
  await page.waitForFunction(() => typeof window._dockMove === 'function');
  await page.waitForTimeout(300);
  const chatL = await leftOf(page, '#chatFab'), homeL = await leftOf(page, '#homeExtraFab');
  const a = await centre(page, '#homeExtraFab'), b = await centre(page, '#chatFab');
  const cdp = await ctx.newCDPSession(page);
  const tp = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p.x, y: p.y }] : [] });
  await tp('touchStart', a); await page.waitForTimeout(700);
  for (let i = 1; i <= 10; i++) await tp('touchMove', { x: a.x + (b.x - a.x) * i / 10, y: a.y + (b.y - a.y) * i / 10 });
  await tp('touchEnd'); await page.waitForTimeout(250);
  near(await leftOf(page, '#homeExtraFab'), chatL);
  near(await leftOf(page, '#chatFab'), homeL);
  assert.equal(page.url().endsWith('/index.html'), true);
  ok('a finger held on 🏠 and dragged onto 🆘 swaps them');
  await ctx.close();
}

console.log(`\n${passed} passed`);
await browser.close();
server.close();
