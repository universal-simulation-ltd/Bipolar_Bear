#!/usr/bin/env node
/**
 * 🧠 Brain Exercises, the calmer Bear Arcade (v457 + v458, 2026-12-11; js/shared/bear-arcade.js
 * header). A member wrote that an app for bipolar people shouldn't hold
 * "a range of addictive casual games"; James agreed.
 *
 *   - every arcade.* string the file uses exists in all 10 languages, and
 *     the dropped games and best scores are gone;
 *   - the dock: a new install has no 🕹️ (an empty + in slot 3) and can add
 *     it from the +; a device with journal entries keeps it in slot 3, also
 *     after sign-out clears the slots; a device that hid it or gave slot 3
 *     to something else isn't changed (negative controls);
 *   - opening shows the intro until Don't show this again is ticked;
 *   - a 10-minute countdown in the top bar; when it runs out a break card
 *     with only Back to the app, and the exercises stay closed for 12 hours
 *     (2026-12-12); after 23:00 opening suggests winding down;
 *   - game over leads with Back to the app and shows no best score;
 *   - What's Missing?, Bear Spots and Same as Before? (replacing Self-care
 *     Catch, Stay Stable and Sleep Guard, 2026-12-12) score right answers.
 *
 *   PLAYWRIGHT_MODULE=file:///…/node_modules/playwright/index.mjs node scripts/test-arcade-calm.mjs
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
const arcadeOpen = page => page.evaluate(() => { const a = document.querySelector('.bba'); return !!a && getComputedStyle(a).display !== 'none'; });
const cardText = page => page.evaluate(() => { const c = document.getElementById('bbaCard'); return c && c.style.display !== 'none' ? c.innerText : ''; });
const firstBtn = page => page.evaluate(() => { const b = document.querySelector('#bbaCard button'); return b ? b.dataset.act : null; });
const slots = page => page.evaluate(() => [1, 2, 3, 4].map(s => localStorage.getItem('bbFabSlot_' + s)));
const gameDocked = page => page.evaluate(() => { const g = document.getElementById('gameFab'); return !!g && getComputedStyle(g).display !== 'none'; });
async function openArcade(page) {
  await page.evaluate(() => (window.openArcade ? window.openArcade() : document.getElementById('gameFab').click()));
  await page.waitForFunction(() => { const a = document.querySelector('.bba'); return a && getComputedStyle(a).display !== 'none'; }, null, { timeout: 8000 });
  await page.waitForTimeout(200);
}

console.log('Strings');
{
  const wn = fs.readFileSync(path.join(ROOT, 'js/shared/whats-new.js'), 'utf8');
  assert.match(wn, /'1\.50': \[[\s\S]*?titleKey: 'arcade\.wnTitle', bodyKey: 'arcade\.wnBody'/);
  const arc = fs.readFileSync(path.join(ROOT, 'js/shared/bear-arcade.js'), 'utf8');
  const used = [...new Set([...arc.matchAll(/_t\('(\w+)'/g)].map(m => m[1]))];
  const i18n = fs.readFileSync(path.join(ROOT, 'js/shared/i18n.js'), 'utf8');
  const blocks = [...i18n.matchAll(/\n      arcade: (\{.*?\}),\n/g)].map(m => JSON.parse(m[1]));
  assert.equal(blocks.length, 10);
  for (const b of blocks) for (const k of used) assert.ok(typeof b[k] === 'string' && b[k], `arcade.${k} missing in "${b.title}"`);
  for (const b of blocks) for (const k of ['wnTitle', 'wnBody']) assert.ok(b[k], `arcade.${k} missing in "${b.title}"`);
  assert.ok(/thank you to the member/.test(blocks[0].wnBody));
  ok(`all ${used.length} arcade strings, and the New features note thanking the member, exist in all 10 languages`);
  for (const gone of ['_snake', '_flappy', '_bricks', "'best'", 'newBest']) assert.ok(!arc.includes(gone), gone);
  for (const b of blocks) for (const k of ['snake', 'flappy', 'bricks', 'best', 'newBest']) assert.ok(!(k in b), k);
  ok('Snake, Flappy, Bricks and best scores are gone from the code and every language');
}

console.log('The dock');
{
  // No entries: bbHasEntries is overwritten with '' before the page runs.
  const { ctx, page } = await open('/index.html', { days: 0, extra: { bbFabsUnlocked: '1', bbHasEntries: '' } });
  await page.waitForTimeout(1200);
  assert.equal((await slots(page))[2], null);
  assert.equal(await gameDocked(page), false);
  assert.equal(await page.evaluate(() => document.getElementById('fabPh3').style.display), 'flex');
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('bbArcade')).dock), 'new');
  ok('a new install has no 🕹️ on the dock, an empty + in slot 3');
  await page.click('#fabPh3');
  const opt = page.locator('#bbFabPickerModal button', { hasText: 'Brain Exercises' });
  await opt.waitFor();
  assert.match(await opt.innerText(), /Short exercises for memory and attention/);
  await opt.click();
  assert.equal((await slots(page))[2], 'game');
  assert.equal(await gameDocked(page), true);
  await openArcade(page);
  assert.match(await cardText(page), /Exercises for your mind/);
  assert.equal(await page.evaluate(() => document.getElementById('gameFab').textContent.trim()), '🧠');
  ok('a new user can add 🧠 Brain Exercises from the + (with the new description) and open it');
  await ctx.close();
}
{
  const { ctx, page } = await open('/index.html', { days: 5, extra: { bbFabsUnlocked: '1' } });
  await page.waitForTimeout(1200);
  assert.equal((await slots(page))[2], null);
  assert.equal(await gameDocked(page), true);
  assert.equal(await page.evaluate(() => document.getElementById('gameFab').style.left), await page.evaluate(() => document.getElementById('fabPh3').style.left));
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('bbArcade')).dock), 'kept');
  ok('a device with journal entries keeps 🕹️ in slot 3, writing nothing to the dock layout');
  await page.evaluate(() => { ['bbFabSlot_1', 'bbFabSlot_2', 'bbFabSlot_3', 'bbFabSlot_4', 'bbHasEntries', 'bbFabStateAt'].forEach(k => localStorage.removeItem(k)); Object.keys(localStorage).filter(k => k.startsWith('entry:')).forEach(k => localStorage.removeItem(k)); });
  await page.reload(); await page.waitForTimeout(1200);
  assert.equal(await gameDocked(page), true);
  ok('it is still there after sign-out clears the slots and the entries');
  await ctx.close();
}
{
  const { ctx, page } = await open('/index.html', { days: 5, extra: { bbFabsUnlocked: '1', bbGameFabHidden: '1' } });
  await page.waitForTimeout(1200);
  assert.equal(await gameDocked(page), false);
  ok('a device that hid 🕹️ doesn\'t get it back (negative control)');
  await ctx.close();
}
{
  const { ctx, page } = await open('/index.html', { days: 5, extra: { bbFabsUnlocked: '1', bbFabSlot_3: 'stats' } });
  await page.waitForTimeout(1200);
  assert.equal((await slots(page))[2], 'stats');
  assert.equal(await page.evaluate(() => document.getElementById('statsExtraFab').style.left), await page.evaluate(() => document.getElementById('fabPh3').style.left));
  ok('slot 3 given to something else stays theirs (negative control)');
  await ctx.close();
}

console.log('The cards');
{
  const { ctx, page } = await open('/index.html', { days: 5, extra: { bbFabsUnlocked: '1' } });
  await page.addInitScript(() => { Date.prototype.getHours = function () { return 14; }; });
  await page.reload(); await page.waitForTimeout(1000);
  await openArcade(page);
  assert.match(await cardText(page), /Memory and concentration can be affected by bipolar and by some medicines/);
  assert.match(await cardText(page), /You get 10 minutes of exercises, then they close for 12 hours/);
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.bba-bottom')).visibility), 'hidden');
  await page.mouse.click(195, 300);
  assert.match(await cardText(page), /Exercises for your mind/);
  ok('opening shows the intro, and tapping the board behind it doesn\'t start a game');
  await page.check('#bbaIntroOff');
  await page.click('#bbaCard [data-act="ready"]');
  assert.match(await cardText(page), /▶ Start/);
  await page.evaluate(() => BB.arcade.close());
  await openArcade(page);
  assert.match(await cardText(page), /▶ Start/);
  assert.doesNotMatch(await cardText(page), /Exercises for your mind/);
  ok('Don\'t show this again goes straight to the game next time');

  // 10 minutes: start just short of it. The countdown shows what's left.
  await page.evaluate(() => { BB.arcade.close(); const d = JSON.parse(localStorage.getItem('bbArcade')); d.play = { secs: 598.5, at: Date.now(), until: 0 }; localStorage.setItem('bbArcade', JSON.stringify(d)); });
  await openArcade(page);
  assert.match(await page.evaluate(() => document.getElementById('bbaTime').textContent), /⏱ 0:0[12]/);
  await page.click('#bbaCard [data-act="play"]');
  await page.waitForFunction(() => /Time for a break/.test(document.getElementById('bbaCard').innerText), null, { timeout: 6000 });
  assert.match(await cardText(page), /That's your 10 minutes/);
  assert.match(await cardText(page), /Open again: /);
  assert.equal(await page.evaluate(() => document.querySelectorAll('#bbaCard button').length), 1);
  assert.equal(await firstBtn(page), 'close');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.bba-bottom')).visibility), 'hidden');
  assert.equal(await page.evaluate(() => document.getElementById('bbaTime').textContent), '⏱ 0:00');
  const until = await page.evaluate(() => JSON.parse(localStorage.getItem('bbArcade')).play.until);
  assert.ok(Math.abs(until - Date.now() - 12 * 3600 * 1000) < 60000);
  ok('the countdown runs out on a break card with only Back to the app, and 12 hours are set');
  await page.mouse.click(195, 700);
  await page.keyboard.press('Enter');
  assert.match(await cardText(page), /Time for a break/);
  await page.setViewportSize({ width: 844, height: 390 }); await page.waitForTimeout(300);
  assert.match(await cardText(page), /Time for a break/);
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(300);
  ok('tapping the board, a key or turning the phone can\'t get past it');
  await page.click('#bbaClose');
  await openArcade(page);
  assert.match(await cardText(page), /Time for a break/);
  assert.equal(await page.evaluate(() => document.querySelectorAll('#bbaCard button').length), 1);
  ok('opening again inside the 12 hours shows the break card again');
  await page.evaluate(() => { BB.arcade.close(); const d = JSON.parse(localStorage.getItem('bbArcade')); d.play.until = Date.now() - 1000; localStorage.setItem('bbArcade', JSON.stringify(d)); });
  await openArcade(page);
  assert.match(await cardText(page), /▶ Start/);
  assert.equal(await page.evaluate(() => document.getElementById('bbaTime').textContent), '⏱ 10:00');
  ok('after the 12 hours a fresh 10 minutes starts (negative control)');
  await page.evaluate(() => { BB.arcade.close(); const d = JSON.parse(localStorage.getItem('bbArcade')); d.play = { secs: 300, at: Date.now() - 2 * 3600 * 1000, until: 0 }; localStorage.setItem('bbArcade', JSON.stringify(d)); });
  await openArcade(page);
  assert.equal(await page.evaluate(() => document.getElementById('bbaTime').textContent), '⏱ 5:00');
  ok('a pause of two hours doesn\'t top the minutes back up');
  await page.evaluate(() => { BB.arcade.close(); const d = JSON.parse(localStorage.getItem('bbArcade')); d.play = { secs: 300, at: Date.now() - 13 * 3600 * 1000, until: 0 }; localStorage.setItem('bbArcade', JSON.stringify(d)); });
  await openArcade(page);
  assert.equal(await page.evaluate(() => document.getElementById('bbaTime').textContent), '⏱ 10:00');
  ok('12 hours without play starts a fresh 10 minutes');

  // Game over: Bear Says with Math.random pinned so the sequence is pad 2; tap pad 0.
  await page.evaluate(() => { BB.arcade.close(); const d = JSON.parse(localStorage.getItem('bbArcade')); d.last = 'spots'; localStorage.setItem('bbArcade', JSON.stringify(d)); window.__rnd = Math.random; Math.random = () => 0.5; });
  await openArcade(page);
  assert.match(await page.evaluate(() => document.getElementById('bbaTitle').textContent), /🧠 Bear Says/);
  await page.click('#bbaCard [data-act="play"]');
  await page.evaluate(() => { Math.random = window.__rnd; });
  await page.waitForTimeout(2600);
  const box = await page.locator('#bbaStage').boundingBox();
  const W = box.width, H = box.height, s = Math.min(W / 360, H / 600), size = Math.min(W * 0.9, H * 0.7) * 0.46, gap = 14 * s;
  await page.mouse.click(box.x + W / 2 - gap / 2 - size / 2, box.y + H * 0.46 - gap / 2 - size / 2);
  await page.waitForFunction(() => /Finished/.test(document.getElementById('bbaCard').innerText), null, { timeout: 5000 });
  assert.equal(await firstBtn(page), 'close');
  assert.doesNotMatch(await cardText(page), /Best|New best/);
  assert.doesNotMatch(await page.evaluate(() => document.querySelector('.bba-top').innerText), /Best/);
  ok('game over leads with Back to the app, with no best score');
  await page.click('#bbaCard [data-act="close"]');
  assert.equal(await arcadeOpen(page), false);
  ok('Back to the app closes the arcade');

  // What's Missing? (replaced Self-care Catch, 2026-12-12). Math.random pinned
  // to 0 makes the first round 😴 💧 🥗 with 😴 gone, offered 4th of 🚶 📔 🎧 😴.
  await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('bbArcade')); d.last = 'spots'; localStorage.setItem('bbArcade', JSON.stringify(d)); Math.random = () => 0; });
  await openArcade(page);
  assert.match(await page.evaluate(() => document.getElementById('bbaTitle').textContent), /🧠 What's Missing\?/);
  await page.click('#bbaCard [data-act="play"]');
  await page.waitForTimeout(300);
  await page.evaluate(() => { Math.random = window.__rnd; });
  await page.keyboard.press('4');
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => document.getElementById('bbaScore').textContent), '0');
  await page.waitForTimeout(3600);
  await page.keyboard.press('4');
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => document.getElementById('bbaScore').textContent), '1');
  ok("What's Missing?: the gone item scores, and a pick while it's still showing doesn't (negative control)");
  await page.evaluate(() => BB.arcade.close());

  // Bear Spots (replaced Stay Stable). Math.random 0 puts the first 3 bears in cells 1, 2 and 3 of the 3×3.
  const score = () => page.evaluate(() => document.getElementById('bbaScore').textContent);
  await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('bbArcade')); d.last = 'missing'; localStorage.setItem('bbArcade', JSON.stringify(d)); Math.random = () => 0; });
  await openArcade(page);
  assert.match(await page.evaluate(() => document.getElementById('bbaTitle').textContent), /🧠 Bear Spots/);
  await page.click('#bbaCard [data-act="play"]');
  await page.waitForTimeout(300);
  await page.evaluate(() => { Math.random = window.__rnd; });
  {
    const b = await page.locator('#bbaStage').boundingBox();
    const s = Math.min(b.width / 360, b.height / 600), cell = Math.min((b.width - 32 * s) / 3, (b.height * 0.62) / 3);
    const ox = (b.width - cell * 3) / 2, oy = b.height * 0.2 + (b.height * 0.62 - cell * 3) / 2;
    const at = i => page.mouse.click(b.x + ox + (i % 3 + 0.5) * cell, b.y + oy + (Math.floor(i / 3) + 0.5) * cell);
    await at(1);
    assert.equal(await score(), '0');
    await page.waitForTimeout(2200);
    await at(1); await at(2); await at(3);
    await page.waitForTimeout(200);
    assert.equal(await score(), '3');
  }
  ok('Bear Spots: tapping where the bears were scores, and a tap while they still show does not (negative control)');
  await page.evaluate(() => BB.arcade.close());

  // Same as Before? (replaced Sleep Guard). Math.random 0.25 picks it, shows 📖, then 📖 again.
  await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('bbArcade')); d.last = 'spots'; localStorage.setItem('bbArcade', JSON.stringify(d)); Math.random = () => 0.25; });
  await openArcade(page);
  assert.match(await page.evaluate(() => document.getElementById('bbaTitle').textContent), /🧠 Same as Before\?/);
  await page.click('#bbaCard [data-act="play"]');
  await page.keyboard.press('1');
  await page.waitForTimeout(200);
  assert.equal(await score(), '0');
  await page.waitForTimeout(1900);
  await page.evaluate(() => { Math.random = window.__rnd; });
  await page.keyboard.press('1');
  await page.waitForTimeout(200);
  assert.equal(await score(), '1');
  ok('Same as Before?: Same on a repeat scores, and an answer before there is anything to compare does not (negative control)');
  await page.evaluate(() => BB.arcade.close());
  await ctx.close();
}
{
  const { ctx, page } = await open('/index.html', { days: 5, extra: { bbFabsUnlocked: '1' } });
  await page.addInitScript(() => { Date.prototype.getHours = function () { return 23; }; });
  await page.reload(); await page.waitForTimeout(1000);
  await openArcade(page);
  assert.match(await cardText(page), /It's late/);
  assert.equal(await firstBtn(page), 'close');
  await page.click('#bbaCard [data-act="ready"]');
  assert.match(await cardText(page), /▶ Start/);
  ok('at 23:00 opening suggests winding down; Play anyway goes to the game');
  await ctx.close();
}
{
  const { ctx, page } = await open('/index.html', { days: 5, extra: { bbFabsUnlocked: '1', bbLanguage: 'de' } });
  await page.addInitScript(() => { Date.prototype.getHours = function () { return 14; }; });
  await page.reload(); await page.waitForTimeout(1000);
  await openArcade(page);
  assert.match(await cardText(page), /Gedächtnis und Konzentration/);
  ok('the intro is in the app\'s language (German)');
  await ctx.close();
}

await browser.close();
server.close();
console.log(`\n${passed} passed`);
