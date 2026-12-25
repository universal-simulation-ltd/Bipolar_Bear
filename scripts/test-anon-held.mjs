/**
 * Bipolar Anonymous: a post or reply waiting for a check (hiddenForReview,
 * set by functions/report-hide.js), as its author, other members and the admin
 * see it. A local copy of the board with a stand-in database; nothing is sent.
 *
 *   PLAYWRIGHT_MODULE=file:///…/node_modules/playwright/index.mjs node scripts/test-anon-held.mjs
 *   (SHOTS=<dir> saves pictures.)
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { chromium } = pw.default || pw;
const SHOTS = process.env.SHOTS;
let passed = 0;
const ok = name => { passed++; console.log('  ✓ ' + name); };

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
  const p = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;
const STUB = fs.readFileSync(path.join(ROOT, 'scripts/test-pdf-progress.mjs'), 'utf8').split('const FIREBASE_STUB = `')[1].split('`;')[0];
const browser = await chromium.launch();

// Kim wrote `held` (hidden, no replies) and `help` (hidden, with replies: the
// bear's help card, Kim's own words and Lee's hidden reply). Ann wrote `open`.
async function open({ me = 'Ann', admin = false, lang = 'en', width = 375, dark = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 812 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  page.errs = [];
  page.on('pageerror', e => { if (!/firebase|Firestore/i.test(e.message)) page.errs.push(e.message); });
  await page.route('**/*', route => {
    const u = route.request().url();
    if (u.includes('firebasejs/')) return route.fulfill({ contentType: 'text/javascript', body: u.includes('firebase-app-compat') ? STUB : '' });
    if (u.startsWith(BASE)) return /service-worker\.js|firebase-messaging-sw\.js/.test(u) ? route.abort() : route.continue();
    return route.abort();
  });
  await page.addInitScript(({ me, lang, dark }) => {
    localStorage.setItem('bbLanguage', lang);
    localStorage.setItem('bbAnon_monika', me);
    localStorage.setItem('bbAnonTheme', dark ? 'dark' : 'light');
  }, { me, lang, dark });
  await page.goto(BASE + '/anonymous.html');
  await page.waitForFunction(() => window.BB && typeof BB.t === 'function' && typeof window.setupOverlayActions === 'function');
  await page.waitForTimeout(1200);
  await page.evaluate(({ me, admin }) => {
    window.__adds = []; window.__updates = [];
    window._ensureAuthSession = async () => {};
    window._adminSession = async () => {};
    const t = m => new Date(Date.now() - m * 60000);
    const comments = [
      { id: 'k1', name: 'Kim', text: 'I need someone to talk to', timestamp: t(8) },
      { id: 'crisisbot_1', name: 'Friendly neighbourhood Bipolar Bear', isBot: true, botKind: 'crisis', forName: 'Kim', text: 'help lines', timestamp: t(7) },
      { id: 'l1', name: 'Lee', text: 'unkind words', hiddenForReview: true, timestamp: t(6) },
      { id: 'a1', name: 'Ann', text: 'thinking of you', timestamp: t(5) },
    ];
    const coll = name => ({
      add: async d => { window.__adds.push([name, d]); return { id: 'r' }; },
      doc: id => ({ update: async d => { window.__updates.push([name + '/' + id, Object.keys(d)]); }, set: async () => {}, get: async () => ({ exists: false }), collection: c => coll(name + '/' + id + '/' + c) }),
      where: () => coll(name), limit: () => coll(name), orderBy: () => coll(name),
      onSnapshot: cb => { if (/\/help\/comments$/.test(name)) cb({ docs: comments.map(({ id, ...d }) => ({ id, data: () => d })) }); return () => {}; },
    });
    db = { collection: coll };
    if (!firebase.firestore.FieldValue) firebase.firestore.FieldValue = {};
    if (!_boardSetupDone) { setupThread(); setupOverlayActions(); bindLongPress(document.getElementById('post-list'), '.post-card'); _boardSetupDone = true; }
    document.querySelectorAll('.screen').forEach(s => { s.style.display = 'none'; s.classList.remove('active'); });
    const b = document.getElementById('screen-board'); b.style.display = 'flex'; b.classList.add('active');
    document.getElementById('app-shell').style.opacity = '1';
    currentTab = 'general'; BB.storage.set('Anon_monika', me); BB.storage.set('Anon_isAdmin', String(admin));
    lastSeenMs.general = 1;
    const post = (id, name, text, m, over) => ({ id, tab: 'general', name, text, timestamp: { toMillis: () => +t(m), toDate: () => t(m) }, likes: 0, commentCount: 0, streak: 3, ...over });
    localPosts = postsByTab.general = [
      post('open', 'Ann', 'a good day', 5),
      post('held', 'Kim', 'secret one', 10, { hiddenForReview: true, reported: true }),
      post('help', 'Kim', 'secret two', 20, { hiddenForReview: true, reported: true, commentCount: 4 }),
    ];
    renderPosts(assembleGeneralPosts(localPosts));
  }, { me, admin });
  return { ctx, page };
}
const feed = page => page.evaluate(() => document.getElementById('post-list').innerText);
const thread = async page => { await page.click('#post-list [data-comment="help"]'); await page.waitForTimeout(400); return page.evaluate(() => ({
  top: document.getElementById('thread-original-post').innerText, all: document.getElementById('ov-thread').innerHTML,
  cards: [...document.querySelectorAll('#thread-comments-list .comment-card')].map(c => c.dataset.cid), help: !!document.querySelector('#thread-comments-list .bot-crisis a[href^="tel:"]') })); };
const shot = (page, n) => SHOTS && page.screenshot({ path: path.join(SHOTS, n + '.png') });

console.log('Another member');
for (const width of [375, 1280]) {
  const { ctx, page } = await open({ width });
  const f = await feed(page);
  assert.ok(f.includes('a good day'));
  assert.doesNotMatch(f, /secret|Kim/);
  assert.equal(f.split('Waiting for a check').length - 1, 1, 'only the post with replies keeps its place');
  assert.doesNotMatch(await page.innerHTML('#post-list'), /secret|Kim/);
  assert.equal(await page.evaluate(() => _postIsUnseen(_findPost('held'), 'general')), false);
  await shot(page, `held-member-${width}`);
  const t = await thread(page);
  assert.match(t.top, /Waiting for a check/);
  assert.doesNotMatch(t.all, /secret|unkind/);
  assert.deepEqual(t.cards, ['k1', 'crisisbot_1', 'a1']);
  assert.equal(t.help, true);
  await shot(page, `held-member-thread-${width}`);
  assert.equal(await page.evaluate(() => _threadPeople().some(p => p.ref === 'post')), false);
  assert.deepEqual(page.errs, []);
  ok(`${width}: the words and name are gone; replies and the bear's help card can still be opened; the hidden reply isn't drawn`);
  await ctx.close();
}

console.log('The author');
{
  const { ctx, page } = await open({ me: 'Kim' });
  const f = await feed(page);
  assert.ok(f.includes('secret one') && f.includes('secret two'));
  assert.equal(f.split('Waiting for a check').length - 1, 2);
  assert.equal(await page.$('[data-putback]'), null);
  assert.doesNotMatch(f, /report|three|3 people/i);
  await shot(page, 'held-author');
  const t = await thread(page);
  assert.match(t.top, /Waiting for a check[\s\S]*secret two/);
  assert.deepEqual(t.cards, ['k1', 'crisisbot_1', 'a1']);
  assert.equal(t.help, true);
  assert.deepEqual(page.errs, []);
  ok('sees their own posts with "Waiting for a check", nothing about reports, and the help card');
  await ctx.close();
}
{
  const { ctx, page } = await open({ me: 'Lee' });
  assert.deepEqual((await thread(page)).cards, ['k1', 'crisisbot_1', 'l1', 'a1']);
  assert.match(await page.innerText('.comment-card[data-cid="l1"]'), /Waiting for a check[\s\S]*unkind words/);
  ok('sees their own hidden reply too');
  await ctx.close();
}

console.log('The admin');
for (const dark of [false, true]) {
  const { ctx, page } = await open({ me: 'Boss', admin: true, dark });
  const f = await feed(page);
  assert.ok(f.includes('secret one') && f.includes('secret two'), f);
  await shot(page, 'held-admin' + (dark ? '-dark' : ''));
  await page.evaluate(() => { firebase.firestore.FieldValue = { delete: () => 'del', serverTimestamp: () => 'now' }; });
  await page.click('.post-card[data-pid="held"] [data-putback]');
  await page.waitForTimeout(100);
  const t = await thread(page);
  assert.deepEqual(t.cards, ['k1', 'crisisbot_1', 'l1', 'a1']);
  await shot(page, 'held-admin-thread' + (dark ? '-dark' : ''));
  await page.click('.comment-card[data-cid="l1"] [data-putback]');
  await page.click('#thread-original-post [data-putback]');
  await page.waitForTimeout(100);
  const keys = ['hiddenForReview', 'hiddenAt', 'reviewedAt'];
  assert.deepEqual(await page.evaluate(() => window.__updates.filter(u => u[1].includes('reviewedAt'))),
    [['bbAnonPosts/held', keys], ['bbAnonPosts/help/comments/l1', keys], ['bbAnonPosts/help', keys]]);
  assert.deepEqual(page.errs, []);
  if (!dark) ok('sees everything, and Put back works on a post, a reply and the top of a thread');
  await ctx.close();
}

console.log('A report');
{
  const { ctx, page } = await open();
  const sent = await page.evaluate(async () => {
    const id = 'p2_' + 'a'.repeat(64);
    BB.storage.set('Anon_email', 'me@test'); _rememberProfileId('me@test', id);
    window._ownerStamp = async () => 'f'.repeat(64);
    const out = {};
    for (const type of ['report', 'sos', 'block']) out[type] = await _stampReport({ type });
    BB.storage.remove('Anon_profileId');
    out.none = await _stampReport({ type: 'report' });
    return { out, id };
  });
  assert.equal(sent.out.report.profile, sent.id);
  assert.ok(!('profile' in sent.out.sos) && !('profile' in sent.out.block) && !('profile' in sent.out.none));
  assert.ok(sent.out.none.by);
  ok('says which profile it is from, for an ordinary report only; without one it is still sent');
  await ctx.close();
}

console.log('Ten languages');
{
  const seen = new Set();
  for (const lang of ['en', 'es', 'fr', 'de', 'it', 'pt', 'nl', 'pl', 'sv', 'zh']) {
    const { ctx, page } = await open({ me: 'Boss', admin: true, lang });
    const w = await page.evaluate(() => { const b = document.querySelector('.held-badge'); return { t: b.innerText, over: b.scrollWidth > b.clientWidth, done: BB.t('anon.modbtn.putBackDone') }; });
    assert.ok(!/anon\./.test(w.t + w.done) && !w.t.includes('—')); assert.equal(w.over, false);
    seen.add(w.t);
    await ctx.close();
  }
  assert.equal(seen.size, 10);
  ok('all translated, and fit a phone');
}
await browser.close();
server.close();
console.log(`\n${passed} passed`);
