#!/usr/bin/env node
/**
 * The "update available" banner (js/shared/version-check.js) speaks the app's
 * ten languages, and the journal's sliders tell a screen reader what they are
 * and what they are set to, in the same language.
 *
 *   PLAYWRIGHT_MODULE=file:///…/node_modules/playwright/index.mjs node scripts/test-update-banner.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { chromium } = pw.default || pw;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.webp': 'image/webp' };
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
let passed = 0;
function ok(name) { passed++; console.log('  ✓ ' + name); }

async function open(file, { lang = 'en', remote = '99.0', width = 375 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 812 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await page.route('**/*', route => {
    const u = route.request().url();
    if (u.includes('/version.json')) return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ web: remote, app: remote }) });
    if (u.includes('firebasejs/')) return route.fulfill({ contentType: 'text/javascript', body: u.includes('firebase-app-compat') ? FIREBASE_STUB : '' });
    if (u.startsWith(BASE)) return /service-worker\.js|firebase-messaging-sw\.js/.test(u) ? route.abort() : route.continue();
    return route.abort();
  });
  await page.addInitScript(l => {
    localStorage.setItem('bbLanguage', l);
    localStorage.setItem('bbOnboardingStep', '12'); localStorage.setItem('bbHasEntries', '1');
    localStorage.setItem('bbGuestNoPin', '1'); localStorage.setItem('bbWhatsNewSeen', '99.9');
  }, lang);
  await page.goto(BASE + '/' + file);
  await page.waitForFunction(() => window.BB && typeof BB.t === 'function' && document.readyState === 'complete');
  return { ctx, page };
}

console.log('The update banner');
const seen = new Set();
for (const lang of ['en', 'es', 'fr', 'de', 'it', 'pt', 'nl', 'pl', 'sv', 'zh']) {
  const { ctx, page } = await open('index.html', { lang });
  await page.waitForSelector('#bbUpdateBanner', { timeout: 30000 });
  const b = await page.evaluate(() => {
    const e = document.getElementById('bbUpdateBanner');
    return { text: e.firstChild.textContent, x: e.querySelector('button').getAttribute('aria-label'), over: e.scrollWidth > e.clientWidth };
  });
  assert.ok(b.text && b.x && !b.text.includes('—'), JSON.stringify(b));
  assert.equal(b.over, false);
  seen.add(b.text);
  if (process.env.SHOT_DIR && (lang === 'de' || lang === 'en')) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `banner-${lang}.png`), clip: { x: 0, y: 0, width: 375, height: 200 } });
  await ctx.close();
}
assert.equal(seen.size, 10);
ok('ten languages, ten different sentences, none wider than a phone');
{
  const { ctx, page } = await open('index.html', { remote: '1.0' });
  await page.waitForTimeout(5000);
  assert.equal(await page.$('#bbUpdateBanner'), null);
  ok('no banner when there is nothing newer (negative control)');
  await ctx.close();
}

console.log('The journal\'s sliders');
for (const [lang, stable] of [['en', 'Stable'], ['de', 'Stabil']]) {
  const { ctx, page } = await open('journal.html', { lang });
  await page.waitForFunction(() => typeof window._onSpectrumChange === 'function');
  const v = await page.evaluate(() => {
    const a = (id) => { const e = document.getElementById(id); return [e.getAttribute('aria-label'), e.getAttribute('aria-valuetext')]; };
    window._onSpectrumChange(5); window._onEnergySpectrumChange(8); window._onSleepSpectrumChange(6); window._onEditSpectrumInput(5);
    return { mood: a('mscSlider'), energy: a('enscSlider'), sleep: a('slscSlider'), edit: a('editEntryMoodNum'),
      want: ['t143.j.ariaMood', 't143.j.ariaEnergy', 't143.j.ariaSleep'].map(k => BB.t(k)) };
  });
  assert.equal(v.mood[0], v.want[0]); assert.equal(v.energy[0], v.want[1]); assert.equal(v.sleep[0], v.want[2]); assert.equal(v.edit[0], v.want[0]);
  assert.equal(v.mood[1], `5, ${stable}`); assert.equal(v.edit[1], `5, ${stable}`);
  assert.match(v.energy[1], /^8, \S/); assert.match(v.sleep[1], /6.*, \S/);
  ok(`${lang}: named, and the value is read as "${v.mood[1]}", "${v.energy[1]}", "${v.sleep[1]}"`);
  await ctx.close();
}

{
  const { ctx, page } = await open('journal.html', { lang: 'de' });
  await page.evaluate(() => { localStorage.setItem('moodSpectrumEnabled', '1'); localStorage.setItem('wheelModeEnabled', '0'); });
  await page.reload();
  await page.waitForFunction(() => typeof window._fmGoTo === 'function' && typeof window._fmOnSleepSlide === 'function' && document.readyState === 'complete');
  await page.evaluate(() => { const d = new Date(Date.now() - 864e5); document.getElementById('entryDate').value = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); });   // yesterday: its night is over
  await page.waitForFunction(() => typeof _fmSteps !== 'undefined' && _fmSteps.length > 3);
  await page.evaluate(() => { _fmGoTo(0); });
  const got = {};
  for (let i = 0; i < 14; i++) {
    await page.evaluate(n => { try { _fmGoTo(n); } catch (_) {} }, i);
    await page.waitForTimeout(400);
    Object.assign(got, await page.evaluate(() => {
      const o = {};
      const at = (id, fn, v) => { const e = document.getElementById(id); if (!e) return; const start = e.getAttribute('aria-valuetext'); fn(v); o[id] = [e.getAttribute('aria-label'), start, e.getAttribute('aria-valuetext')]; };
      at('fmMscSlider', _fmOnSpectrumSlide, 9); at('fmEnscSlider', _fmOnEnergySlide, 8); at('fmSlscSlider', _fmOnSleepSlide, 6);
      return o;
    }));
  }
  assert.deepEqual(Object.keys(got).sort(), ['fmEnscSlider', 'fmMscSlider', 'fmSlscSlider']);
  const want = await page.evaluate(() => ['Mood', 'Energy', 'Sleep'].map(k => BB.t('t143.j.aria' + k)));
  assert.equal(got.fmMscSlider[0], want[0]); assert.equal(got.fmEnscSlider[0], want[1]); assert.equal(got.fmSlscSlider[0], want[2]);
  assert.match(got.fmMscSlider[2], /^9, \S/); assert.match(got.fmEnscSlider[2], /^8, \S/); assert.match(got.fmSlscSlider[2], /6.*, \S/);
  for (const k of Object.keys(got)) assert.notEqual(got[k][1], got[k][2], k + ' follows the thumb');
  ok('the step-by-step sliders too, from the first look and as they move');
  const extra = await page.evaluate(() => [BB.t('journal.sync.failed'), BB.t('journal.sync.noSleep'), BB.t('journal.sync.dailyBudget', { amount: '<b>20</b>' })]);
  assert.deepEqual(extra, ['Synchronisierung fehlgeschlagen. Versuch es noch einmal.', 'Keine Schlafdaten gefunden. Versuch es noch einmal.', 'Tagesbudget: <b>20</b>']);
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'js/journal.js'), 'utf8'), /Sync failed —|No sleep data found —|Daily budget:/);
  ok('the sleep sync messages and the daily budget line are translated');
  await ctx.close();
}

await browser.close();
server.close();
console.log(`\n${passed} passed`);
