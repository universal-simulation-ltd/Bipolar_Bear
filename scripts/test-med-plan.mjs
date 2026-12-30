#!/usr/bin/env node
/**
 * Checks for the agreed plan (v486, DOCS §2.38): a medicine left out, or taken
 * at a lower dose, by agreement with the prescriber counts as taken.
 *
 * The pure helpers, then a guest journal through the real journal.html
 * (Firebase stubbed out) at 390 px. Quetiapine isn't taken for the last 26 of
 * 30 days and lithium is missed once: 13% before the plan, 97% with it, 13%
 * again when it is deleted. Negative controls: a missed medicine with no plan
 * still counts, a day before the plan's start still counts, and the stored
 * entries never change. The scenarios run side by side.
 *
 *   PLAYWRIGHT_MODULE=file:///…/node_modules/playwright/index.mjs node scripts/test-med-plan.mjs
 *   SHOTS=<dir> also saves screenshots.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = name => { passed++; console.log('  ✓ ' + name); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ── the pure helpers ──
{
  const M = (await import(pathToFileURL(path.join(ROOT, 'js/journal-meds.js')))).default;
  const day = (d, o) => ({ date: `2026-06-${String(d).padStart(2, '0')}T12:00:00`, ...o });
  const skipQ = d => day(d, { medication: 'not-taken', medSome: true, medDoses: { Quetiapine: 'missed', Lithium: 'taken' } });
  const off = { id: 'a', name: 'quetiapine', mode: 'off', date: '2026-06-05' };
  M.setPlanSource([]);
  assert.deepEqual([M.effective(skipQ(6)).status, M.effective(skipQ(6)).answer], ['not-taken', 'some'], 'no plan: as before');
  M.setPlanSource([off]);
  const e = M.effective(skipQ(6));
  assert.deepEqual([e.status, e.answer, e.perMed.Quetiapine, e.agreed], ['taken', 'taken', 'agreed', ['Quetiapine']]);
  assert.equal(M.effective(skipQ(4)).status, 'not-taken', 'the day before the start');
  assert.equal(M.effective(skipQ(5)).status, 'taken', 'the start day');
  M.setPlanSource([{ ...off, to: '2026-06-10' }]);
  assert.equal(M.effective(skipQ(9)).status, 'taken'); assert.equal(M.effective(skipQ(10)).status, 'not-taken', 'the first day back');
  M.setPlanSource([off]);
  const both = M.effective(day(6, { medication: 'not-taken', medDoses: { Quetiapine: 'missed', Lithium: 'missed' } }));
  assert.deepEqual([both.status, both.answer], ['not-taken', 'not-taken'], 'another medicine missed still counts');
  assert.equal(M.effective(day(6, { medication: 'not-taken' })).status, 'not-taken', 'one answer for the day: left alone');
  assert.equal(M.effective(day(6, { medication: 'unsure' })).status, 'unsure');
  const lower = M.effective(day(6, { medication: 'not-taken', medSome: true, medDoses: { Quetiapine: 'missed', Lithium: 'taken' }, medAmounts: { Lithium: { amount: 400, unit: 'mg', usual: '800 mg' } } }));
  assert.deepEqual([lower.status, lower.answer], ['taken', 'some'], 'another medicine at another dose stays Some');
  const names = ['Quetiapine', 'Lithium'], o = M.plannedOff(names, '2026-06-06');
  assert.deepEqual(M.dosesForAnswer('taken', names, null, o), { Quetiapine: 'missed', Lithium: 'taken' });
  assert.deepEqual(M.dosesForAnswer('taken', names, { Quetiapine: 'taken' }, o), { Quetiapine: 'taken', Lithium: 'taken' }, 'took it anyway');
  assert.deepEqual(M.dosesForAnswer('not-taken', names, null, o), { Quetiapine: 'missed', Lithium: 'missed' });
  // Saved as Taken under a plan that is then deleted: the miss counts again.
  M.setPlanSource([]);
  assert.deepEqual([M.effective(day(6, { medication: 'taken', medDoses: M.dosesForAnswer('taken', names, null, o) })).status], ['not-taken']);
  M.setPlanSource([{ ...off, was: ['Seroquel'] }]);
  assert.equal(M.effective(day(6, { medication: 'not-taken', medDoses: { Seroquel: 'missed' } })).status, 'taken', 'an older name');
  M.setPlanSource([{ id: 'b', name: 'Quetiapine', mode: 'low', dose: '100 mg', date: '2026-06-05' }]);
  assert.equal(M.effective(skipQ(6)).status, 'not-taken', 'a lower dose that was skipped is missed');
  const a = M.adherence([day(4, { medication: 'taken', medDoses: { Quetiapine: 'taken' } }), day(6, { medication: 'taken', medDoses: { Quetiapine: 'taken' } })], '2026-06-01', '2026-06-30');
  assert.deepEqual([a.meds[0].taken, a.meds[0].low], [2, 1]);
  M.setPlanSource([]);
  ok('effective(): start, end, other medicines, single answers, renames, a deleted plan, the lower dose');
}

const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { chromium } = pw.default || pw;
const SHOTS = process.env.SHOTS || '';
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
const MEDS = [{ name: 'Lithium', dosage: '800 mg' }, { name: 'Lamotrigine', dosage: '200 mg' }, { name: 'Quetiapine', dosage: '200 mg' }];
const keyAgo = n => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

/** 30 logged days (today … 29 ago): quetiapine not taken for the last 26, lithium missed 18 days ago. */
async function open(o = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', permissions: ['notifications'], acceptDownloads: true });
  const page = await ctx.newPage();
  page.__errors = [];
  page.on('pageerror', e => { if (!/firebase|Firestore/i.test(e.message)) page.__errors.push(e.message); });
  page.on('dialog', d => d.accept());
  await page.route('**/*', route => {
    const u = route.request().url();
    if (u.includes('firebasejs/')) return route.fulfill({ contentType: 'text/javascript', body: u.includes('firebase-app-compat') ? FIREBASE_STUB : '' });
    if (u.startsWith(BASE)) return /service-worker\.js|firebase-messaging-sw\.js/.test(u) ? route.abort() : route.continue();
    return route.abort();
  });
  await page.addInitScript(cfg => {
    if (sessionStorage.getItem('__seeded')) return;
    sessionStorage.setItem('__seeded', '1');
    localStorage.clear();
    const S = { bbLanguage: cfg.lang || 'en', bbTheme: cfg.theme || 'light', bbOnboardingStep: '12', bbHasEntries: '1', bbWhatsNewSeen: '9.99', bbWelcomeShown: '1',
      bbJournalView: 'life', bbJournalRange: '30', journalDefaultToday: 'true', focusedModeEnabled: cfg.fm ? '1' : '0', bbGuestNoPin: '1', currentMedList: JSON.stringify(cfg.meds), ...(cfg.local || {}) };
    Object.keys(S).forEach(k => localStorage.setItem(k, S[k]));
    for (let i = cfg.skipToday ? 1 : 0; i < 30; i++) {
      const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - i);
      const q = i < 26 ? 'missed' : 'taken', li = i === 18 ? 'missed' : 'taken', some = q === 'missed' || li === 'missed';
      localStorage.setItem('entry:' + d.getTime(), JSON.stringify({ date: d.toISOString(), timestamp: d.getTime(), mood: ['low', 'stable', 'stable', 'elevated'][i % 4], sleep: 6 + i % 3, energy: 5,
        medication: some ? 'not-taken' : 'taken', medDoses: { Lithium: li, Lamotrigine: 'taken', Quetiapine: q }, ...(some ? { medSome: true, medAmounts: null } : {}) }));
    }
  }, { meds: MEDS, ...o });
  await page.goto(BASE + '/journal.html');
  await page.waitForFunction(() => window.BB && window.BBMeds && BBMeds.effective && typeof window._fmGoTo === 'function' && typeof window.toggleJournal === 'function', null, { timeout: 25000 });
  await sleep(1500);
  return { ctx, page };
}
const shot = async (page, name, sel) => {
  if (!SHOTS) return;
  await sleep(400);
  fs.mkdirSync(SHOTS, { recursive: true });
  await (sel ? page.locator(sel).first() : page).screenshot({ path: path.join(SHOTS, name + '.png') });
};
const stored = page => page.evaluate(() => JSON.stringify(Object.keys(localStorage).filter(k => k.startsWith('entry:')).sort().map(k => localStorage.getItem(k))));
const totals = page => page.evaluate(() => {
  const a = BBMeds.adherence(Object.keys(localStorage).filter(k => k.startsWith('entry:')).map(k => JSON.parse(localStorage.getItem(k))));
  return { pct: a.pct, q: a.meds.find(m => m.name === 'Quetiapine') };
});
/** The red marks (missed) on the life chart, and what the stats card says. */
const redMarks = page => page.evaluate(() => document.querySelectorAll('#lifeChart rect[fill="#ff6b6b"]').length);
const statsText = page => page.evaluate(() => document.getElementById('stats')?.textContent || document.body.textContent);
/** Set a medicine's plan through its ✏️ form. */
async function setPlan(page, i, mode, o = {}) {
  if (!(await page.locator('#medsHubModal.active').count())) await page.evaluate(() => BBMeds.open('doses'));
  await page.locator('#medsHubModal .meds-edit').nth(i).click();
  await page.locator(`.meds-plan input[value="${mode}"]`).click();
  if (o.dose != null) await page.fill('.meds-plan input[name="planDose"]', o.dose);
  if (o.date) await page.fill('.meds-plan input[name="planDate"]', o.date);
  if (o.name) await page.fill('.meds-cur-edit input[name="name"]', o.name);
  if (o.shot) await shot(page, o.shot);
  await page.locator('.meds-cur-edit button[type="submit"]').click();
}
const plans = page => page.evaluate(() => BB.medLog.list('agreedPlans'));

async function totalsScenario() {
  const { ctx, page } = await open();
  const before = await stored(page);
  assert.equal((await totals(page)).pct, 13);
  await page.evaluate(() => toggleJournal());
  await page.waitForSelector('#lifeChart .lc-svg', { state: 'attached' });
  await setPlan(page, 2, 'off', { date: keyAgo(25), shot: '1-form' });
  await page.waitForFunction(() => /97%/.test(document.querySelector('#medsHubModal').textContent), null, { timeout: 8000 });
  assert.match(await page.textContent('#medsHubModal .meds-plan-tag'), /Not taking, agreed since/);
  const t = await totals(page);
  assert.equal(t.pct, 97);
  assert.deepEqual([t.q.taken, t.q.missed, t.q.agreed], [4, 0, 26]);
  const hub = await page.textContent('#medsHubModal');
  assert.match(hub, /Taken on 4 of 30 days · Not taken, as agreed: 26/);
  assert.match(hub, /Missed: Lithium/); assert.doesNotMatch(hub, /Missed: (Lithium, )?Quetiapine/);
  await shot(page, '2-doses');
  await page.locator('#medsHubModal .meds-bar').nth(2).scrollIntoViewIfNeeded();
  await shot(page, '3-doses-bars');
  ok('the plan, backdated in My medicines: 13% → 97%, quetiapine "as agreed", only lithium missed');

  await sleep(2500);
  assert.match(await statsText(page), /97\s*%/, 'the stats card follows');
  const entries = await page.textContent('#entries');
  assert.match(entries, /Quetiapine: not taken, as agreed/);
  assert.equal(await redMarks(page), 0);
  assert.equal(await page.evaluate(() => document.querySelectorAll('#lifeChart .lc-some').length), 1, 'only the lithium day is marked');
  assert.equal(await stored(page), before, 'no stored entry changed');
  ok('stats, entry list and life chart follow; the stored entries are untouched');

  await page.evaluate(() => BBMeds._tab('compare'));
  assert.match(await page.textContent('#medsCmpPick'), /Quetiapine: not taking for now, agreed/);
  ok('the plan is a change in Before / after');

  await page.evaluate(() => BBMeds._tab('doses'));
  await setPlan(page, 2, 'usual', { date: keyAgo(5) });
  await sleep(300);
  assert.equal((await plans(page))[0].to, keyAgo(5));
  assert.equal((await totals(page)).q.missed, 6, 'from the day back to usual, not taking it is a miss again');
  await page.locator('#medsHubModal .meds-edit').nth(2).click();
  assert.match(await page.textContent('.mp-past'), /Not taking for now/);
  await shot(page, '4-earlier');
  await page.locator('.mp-past .meds-del').click();
  await sleep(400);
  assert.equal((await totals(page)).pct, 13);
  assert.equal(await stored(page), before);
  ok('ending it counts misses again from that day; deleting it puts the old figures back');
  assert.deepEqual(page.__errors, []);
  await ctx.close();
}

async function checkinScenario() {
  const { ctx, page } = await open({ skipToday: true });
  await setPlan(page, 2, 'off', { date: keyAgo(25) });
  await page.evaluate(() => BBMeds.close());
  await sleep(2500);
  await page.evaluate(() => document.querySelector('.mood-btn[data-mood="stable"]').click());
  await sleep(300);
  await page.locator('#medicationSection .medication-btn[data-medication="taken"]').click();
  const chip = n => page.locator('#medDosesRow .med-dose-chip').nth(n);
  const answer = () => page.evaluate(() => document.querySelector('#medicationSection .medication-btn.selected')?.dataset.medication);
  assert.match(await chip(2).textContent(), /Not taking, agreed/);
  await page.locator('#medDosesRow').scrollIntoViewIfNeeded();
  await shot(page, '5-checkin');
  await chip(0).click(); assert.equal(await answer(), 'some', 'lithium missed');
  await chip(0).click(); assert.equal(await answer(), 'taken');
  await chip(2).click(); assert.equal(await answer(), 'taken', 'taking it anyway is still Taken');
  assert.match(await chip(2).textContent(), /✅/);
  await chip(2).click(); assert.equal(await answer(), 'taken');
  ok('the check-in: "Not taking, agreed" and the day is Taken; lithium missed → Some; tapping quetiapine says it was taken');
  const n = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('entry:')).length);
  await page.evaluate(() => (window.saveEntry || saveEntry)());
  await page.waitForFunction(c => Object.keys(localStorage).filter(k => k.startsWith('entry:')).length > c, n, { timeout: 10000 });
  const e = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('entry:')).map(k => JSON.parse(localStorage.getItem(k))).sort((a, b) => new Date(b.date) - new Date(a.date))[0]);
  assert.equal(e.medication, 'taken', 'older builds read Taken');
  assert.deepEqual(e.medDoses, { Lithium: 'taken', Lamotrigine: 'taken', Quetiapine: 'missed' });
  assert.ok(!e.medSome);
  ok('saved: medication "taken", quetiapine recorded as not taken');
  assert.deepEqual(page.__errors, []);
  await ctx.close();
}

async function focusScenario() {
  const { ctx, page } = await open({ skipToday: true, fm: true, local: { medAgreedPlans: JSON.stringify([{ id: 'p1', name: 'Quetiapine', mode: 'off', date: keyAgo(25), updatedAt: 1 }]) } });
  await page.waitForSelector('#focusedModeCard #fmContent', { state: 'visible', timeout: 20000 });
  await sleep(500);
  if (await page.locator('#focusedModeCard .fm-wheel-btn.center').count()) await page.click('#focusedModeCard .fm-wheel-btn.center');
  else await page.click('#fmContent .mood-btn.mood-stable');
  for (let i = 0; i < 12 && !(await page.locator('#fmContent .med-dose-chip.agreed').count()); i++) { await sleep(400); await page.evaluate(() => { if (!document.querySelector('#fmContent .med-dose-chip')) _fmSkip(); }); }
  assert.match(await page.textContent('#fmContent .med-dose-chip.agreed'), /Quetiapine[\s\S]*Not taking, agreed/);
  await shot(page, '6-focus');
  await page.locator(`#fmContent [onclick*="_fmMedAnswer('taken')"]:not(.fm-wheel-runway)`).click();
  await sleep(600);
  assert.equal(await page.locator('#fmContent .med-dose-chip').count(), 0, 'Taken is one tap');
  for (let i = 0; i < 14 && !(await page.locator('#focusedModeCard .fm-done-save').isVisible()); i++) { await page.evaluate(() => _fmSkip()); await sleep(400); }
  await page.click('#focusedModeCard .fm-done-save');
  await sleep(1500);
  const e = await page.evaluate(k => Object.keys(localStorage).filter(x => x.startsWith('entry:')).map(x => JSON.parse(localStorage.getItem(x))).find(x => BBMeds.entryDay(x) === k), keyAgo(0));
  assert.deepEqual([e.medication, e.medDoses.Quetiapine, e.medDoses.Lithium], ['taken', 'missed', 'taken']);
  ok('focus mode: the chip says so, Taken stays one tap, and it saves the same way');
  assert.deepEqual(page.__errors, []);
  await ctx.close();
}

async function lowerScenario() {
  const { ctx, page } = await open({ local: { bbMedsReminder: '1', bbMedsReminders: JSON.stringify({ quetiapine: ['21:00'], lithium: ['09:00'] }) } });
  const slots = () => page.evaluate(() => BB.medsReminder.settings().slots.map(s => s.time + ' ' + s.meds.join()));
  assert.equal((await slots()).length, 2);
  await setPlan(page, 2, 'off', { date: keyAgo(3) });
  await sleep(300);
  assert.deepEqual(await slots(), ['09:00 Lithium']);
  assert.match(await page.textContent('#medsRemCard'), /21:00[\s\S]*Paused while you're not taking it/);
  ok('its reminder pauses and keeps its time');

  // Refusals: a lower dose with none typed, and a day still to come.
  await setPlan(page, 2, 'low', { dose: '', date: keyAgo(0) });
  assert.match(await page.textContent('.meds-cur-edit .mf-err'), /agreed dose/);
  await page.fill('.meds-plan input[name="planDose"]', '100 mg');
  await page.evaluate(() => { document.querySelector('.meds-plan input[name="planDate"]').value = '2999-01-01'; });
  await page.evaluate(() => BBMeds._medSave(document.querySelector('.meds-cur-edit'), 2));
  assert.match(await page.textContent('.meds-cur-edit .mf-err'), /today or earlier/);
  await page.fill('.meds-plan input[name="planDate"]', keyAgo(1));
  await page.locator('.meds-cur-edit button[type="submit"]').click();
  await sleep(300);
  const p = (await plans(page)).sort((a, b) => a.date < b.date ? -1 : 1);
  assert.deepEqual(p.map(x => [x.mode, x.date, x.to || null, x.dose || null]), [['off', keyAgo(3), keyAgo(1), null], ['low', keyAgo(1), null, '100 mg']]);
  assert.deepEqual(await slots(), ['09:00 Lithium', '21:00 Quetiapine'], 'the reminder is back');
  assert.match(await page.textContent('#medsHubModal .meds-plan-tag'), /100 mg, agreed since/);
  ok('from not taking to a lower dose: one plan ends where the next starts; a missing dose and a future day are refused');

  // A new name keeps the plan and the days recorded under the old one.
  await setPlan(page, 2, 'off', { date: keyAgo(25), name: 'Seroquel' });
  await sleep(300);
  assert.deepEqual((await plans(page)).map(x => [x.name, x.was, x.mode]), [['Seroquel', ['Quetiapine'], 'off']]);
  assert.equal((await totals(page)).pct, 97);
  ok('renaming the medicine keeps its plan and its past days');
  await page.locator('#medsHubModal .meds-rm').nth(2).click();
  await sleep(300);
  assert.equal((await plans(page))[0].to, keyAgo(-1));
  assert.equal((await totals(page)).pct, 97);
  ok('taking it off the list ends the plan after today; the past stays right');
  assert.deepEqual(page.__errors, []);
  await ctx.close();
}

async function languagesScenario() {
  const { ctx, page } = await open({ lang: 'de', theme: 'dark' });
  await setPlan(page, 2, 'low', { dose: '100 mg', date: keyAgo(25), shot: '7-form-de-dark' });
  await page.locator('#medsHubModal .meds-edit').nth(2).click();
  const wide = await page.evaluate(() => { const b = document.querySelector('#medsHubModal .meds-body'); return b.scrollWidth - b.clientWidth; });
  assert.ok(wide <= 0, 'the form runs ' + wide + ' px off the side');
  const miss = await page.evaluate(() => {
    const keys = ['usual', 'off', 'low', 'legend', 'lowDose', 'since', 'again', 'earlier', 'tagOff', 'tagLow', 'chipOff', 'chipLow', 'noteOff', 'rowOff', 'rowLow', 'evOff', 'evLow', 'evEnd', 'needDose', 'badDate', 'remPaused', 'wnTitle', 'wnBody'];
    const en = keys.map(k => 'medPlan.' + k).filter(k => BB.t(k) === k);
    return en;
  });
  assert.deepEqual(miss, []);
  assert.match(await page.textContent('.meds-plan'), /Vereinbarte Dosis/);
  ok('German, dark: the form fits at 390 px and every string is there');
  assert.deepEqual(page.__errors, []);
  await ctx.close();
}

let failed = 0;
try {
  const all = [totalsScenario, checkinScenario, focusScenario, lowerScenario, languagesScenario];
  const rs = await Promise.allSettled(all.map(f => f()));
  rs.forEach((r, i) => { if (r.status === 'rejected') { failed++; console.log('  ✗ ' + all[i].name + ': ' + (r.reason.stack || r.reason).split('\n').slice(0, 14).join('\n')); } });
} finally { await browser.close(); server.close(); }
console.log(`\n${passed} checks passed, ${failed} scenarios failed`);
process.exit(failed ? 1 : 0);
