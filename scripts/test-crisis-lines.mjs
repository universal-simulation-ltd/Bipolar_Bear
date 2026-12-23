#!/usr/bin/env node
/**
 * Browser checks for the crisis lines (v480): in the UK every surface shows
 * Samaritans, Shout and NHS 111, with js/shared/crisis.js and without it, in
 * all ten languages. Negative controls: a phone in France or Kenya never gets a
 * UK number, and Portugal keeps its "option 4".
 *
 *   PLAYWRIGHT_MODULE=file:///…/node_modules/playwright/index.mjs node scripts/test-crisis-lines.mjs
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
const FIREBASE_STUB = fs.readFileSync(path.join(ROOT, 'scripts/test-pdf-progress.mjs'), 'utf8').split('const FIREBASE_STUB = `')[1].split('`;')[0];

const browser = await chromium.launch();
let passed = 0;
function ok(name) { passed++; console.log('  ✓ ' + name); }

async function open(file, { tz = 'Europe/London', lang = 'en', crisis = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: tz, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  page.on('dialog', d => d.accept());
  await page.route('**/*', route => {
    const u = route.request().url();
    if (!crisis && u.includes('js/shared/crisis.js')) return route.abort();
    if (u.includes('firebasejs/')) return route.fulfill({ contentType: 'text/javascript', body: u.includes('firebase-app-compat') ? FIREBASE_STUB : '' });
    if (u.startsWith(BASE)) return /service-worker\.js|firebase-messaging-sw\.js/.test(u) ? route.abort() : route.continue();
    return route.abort();
  });
  await page.addInitScript(lang => {
    localStorage.setItem('bbLanguage', lang);
    localStorage.setItem('bbOnboardingStep', '12'); localStorage.setItem('bbHasEntries', '1');
    localStorage.setItem('bbSafetyPlan', JSON.stringify({ helpPeople: [{ name: 'Sam', phone: '020 7946 0000' }] }));
    localStorage.setItem('bbGuestNoPin', '1'); localStorage.setItem('bbWhatsNewSeen', '9.99');
  }, lang);
  await page.goto(BASE + '/' + file);
  await page.waitForFunction(() => window.BB && typeof BB.t === 'function' && document.readyState === 'complete');
  assert.equal(await page.evaluate(() => !!BB.crisis), crisis);
  return { ctx, page };
}

/** What each surface on a page holds: { name: { text, hrefs } }, hidden links left out. */
const SURFACES = {
  'journal.html': () => {
    openChatModal(); _applyDepressedCrisisLines(); BB.safetyPlan.open({ edit: false }); showMoodInfo('depressed');
    return { sheet: '#chatModalLines', card: '#depressedCrisisLines', plan: '[aria-labelledby="bbspCrisis"]', moodText: '#moodInfoBody' };
  },
  'survival-kit.html': () => ({ box: '#help .crisis-box', moodText: '#bipolarDef-depressed' }),
  'index.html': () => {
    openChatModal(true);
    const n = new Date(), day = n.getFullYear() + '-' + String(n.getMonth() + 1).padStart(2, '0') + '-' + String(n.getDate()).padStart(2, '0');
    localStorage.setItem('bbLowMoodDue', day); BB.lowMoodSupport.render();
    return { lockSheet: '#chatModalLines', lowMood: '#lowMoodSupportSlot' };
  },
  'anonymous.html': () => {
    document.getElementById('board-help-btn').click();
    const d = document.createElement('div'); d.id = 'botTest';
    d.innerHTML = _crisisBotBody({ id: 'x', text: 'stored' }); document.body.appendChild(d);
    return { help: '#ov-help .sheet', bot: '#botTest' };
  },
};
const read = (page, file) => page.evaluate(`(() => {
  const sel = (${SURFACES[file]})(), out = {};
  for (const k of Object.keys(sel)) {
    const live = document.querySelector(sel[k]);
    if (!live) { out[k] = null; continue; }
    const el = live.cloneNode(true);
    el.querySelectorAll('a').forEach(a => { if (a.style.display === 'none') a.remove(); });
    const links = [...el.querySelectorAll('a')];
    out[k] = { text: el.textContent.replace(/\\s+/g, ' '), hrefs: links.map(a => a.getAttribute('href')), nhs: BB.t('anon.ux.nhs111Sub'), nhsName: BB.t('fix143.nhs111') };
  }
  return out;
})()`);
const UK = /116 ?123|85258|tel:111\b|NHS 111|\b999\b/;
const count = (a, x) => a.filter(h => h === x).length;

function checkUk(where, s) {
  assert.ok(s, where + ' is there');
  if (/moodText/.test(where)) {
    for (const x of ['116 123', '85258', 'NHS 111', '999']) assert.ok(s.text.includes(x), `${where}: ${x} in "${s.text}"`);
    return;
  }
  assert.equal(count(s.hrefs, 'tel:116123'), 1, where + ': Samaritans once');
  assert.equal(count(s.hrefs, 'sms:85258?&body=SHOUT'), 1, where + ': Shout once');
  assert.equal(count(s.hrefs, 'tel:111'), 1, where + ': NHS 111 once');
  assert.ok(s.text.includes('SHOUT') && s.text.includes('85258'), where + ': says what to text');
  assert.ok(s.text.includes(/box/.test(where) ? s.nhsName : s.nhs), `${where}: 111 wording in "${s.text}"`);
}

const LANGS = ['en', 'es', 'fr', 'de', 'it', 'pt', 'nl', 'pl', 'sv', 'zh'];
for (const file of Object.keys(SURFACES)) {
  console.log(file);
  for (const crisis of [true, false]) {
    let names;
    for (const lang of LANGS) {
      const { ctx, page } = await open(file, { lang, crisis });
      const got = await read(page, file);
      if (!crisis) delete got.bot; // without the script it is the server's stored text
      for (const [k, s] of Object.entries(got)) checkUk(`${file} ${k} ${lang}${crisis ? '' : ' (no crisis.js)'}`, s);
      if (lang === 'en') {
        const t = Object.values(got).map(s => s.text).join(' ');
        assert.doesNotMatch(t, /option 2/);
        if (process.env.DEBUG) console.log(got);
      }
      names = Object.keys(got).join(', ');
      await ctx.close();
    }
    ok(`UK, ${crisis ? 'with' : 'without'} crisis.js, 10 languages: all three on ${names}`);
  }
  for (const [tz, want] of [['Europe/Paris', '3114'], ['Africa/Nairobi', 'findahelpline.com']]) {
    const { ctx, page } = await open(file, { tz });
    for (const [k, s] of Object.entries(await read(page, file))) {
      const all = s.text + ' ' + s.hrefs.join(' ');
      assert.ok(all.includes(want), `${file} ${k} ${tz}: ${want} in "${all}"`);
      assert.doesNotMatch(all, UK, `${file} ${k} ${tz}`);
    }
    ok(`${tz}: ${want}, no UK number (negative control)`);
    await ctx.close();
  }
}
{
  const { ctx, page } = await open('survival-kit.html', { tz: 'Europe/Lisbon' });
  assert.equal(await page.evaluate(() => BB.crisis.get().lines[0].sub), 'Call 808 24 24 24, option 4 · 24/7');
  ok('Portugal keeps its option 4 (negative control)');
  await ctx.close();
}
await browser.close();
server.close();
console.log(`\n${passed} passed`);
