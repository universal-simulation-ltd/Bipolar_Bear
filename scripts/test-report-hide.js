/**
 * Hiding a post or reply after three people report it (functions/report-hide.js),
 * run for real against the Firestore emulator: the shipped triggers
 * onAnonReportCreated, crisisBotOnPost and crisisBotOnComment, and the daily
 * clear-out, with only the email sender replaced. Nothing leaves the machine.
 *
 *   cd scripts/firestore-rules
 *   NODE_PATH=../../functions/node_modules firebase emulators:exec --only firestore \
 *     --config firebase.json --project demo-bb-hide "node ../test-report-hide.js"
 */
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const Module = require('module');
const path = require('path');
if (!process.env.FIRESTORE_EMULATOR_HOST) { console.error('Run this inside the Firestore emulator (see the top of the file).'); process.exit(1); }
process.env.GCLOUD_PROJECT = 'demo-bb-hide';
process.env.RESEND_API_KEY = 'test'; process.env.ANON_PROFILE_SECRET = 'test';

// The email sender: records, and can be told to fail.
const mails = []; let mailDown = false; let onSend = null;
const load = Module._load;
Module._load = function (id, ...rest) {
  if (id !== 'resend') return load.call(this, id, ...rest);
  return { Resend: class { constructor() { this.emails = { send: async (m) => {
    if (onSend) await onSend(m);
    if (mailDown) return { error: { message: 'down' } };
    mails.push(m); return { error: null };
  } }; } } };
};
const F = path.join(__dirname, '..', 'functions');
const fns = require(path.join(F, 'index.js'));
const admin = require(require.resolve('firebase-admin', { paths: [F, ...(process.env.NODE_PATH || '').split(':')] }));
const { canHide, addPerson, hideAfterReports } = require(path.join(F, 'report-hide.js'));
const { runPrivacySweep } = require(path.join(F, 'privacy.js'))._lib;
const db = admin.firestore();
const TS = admin.firestore.Timestamp;
const DAY = 86400000;

let passed = 0;
const ok = (name) => { passed++; console.log('  ✓ ' + name); };
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const pid = (email) => 'p2_' + sha(email);
const link = (uid, ...emails) => db.doc('bbAnonLinks/' + uid).set({ profileIds: emails.map(pid) });
let n = 0;
/** What the app writes, then the trigger. `s` = { uid, email } or {} for an older build. */
async function report(s, over) {
  const ref = db.collection('bbAnonReports').doc('r' + (++n));
  await ref.set({ type: 'report', reason: 'Spam', timestamp: TS.now(),
    ...(s.uid ? { by: sha(s.uid + '/bbAnonReports') } : {}), ...(s.email ? { profile: pid(s.email) } : {}), ...over });
  await fns.onAnonReportCreated.run({ data: await ref.get(), params: { reportId: ref.id } });
  return (await ref.get()).data();
}
const post = (id, over = {}) => db.doc('bbAnonPosts/' + id).set({ tab: 'general', name: 'Kim', text: 'hello', timestamp: TS.now(), commentCount: 0, ...over });
const reply = (id, cid, over = {}) => db.doc(`bbAnonPosts/${id}/comments/${cid}`).set({ name: 'Lee', text: 'hi', timestamp: TS.now(), ...over });
const get = async (p) => (await db.doc(p).get()).data();
const hidden = async (p) => !!(await get(p)).hiddenForReview;
const A = { uid: 'ua', email: 'a@test' }, B = { uid: 'ub', email: 'b@test' }, C = { uid: 'uc', email: 'c@test' };

(async () => {
  await link('ua', 'a@test'); await link('ub', 'b@test'); await link('uc', 'c@test');

  await post('p1');
  await report(A, { postId: 'p1' }); await report(B, { postId: 'p1' });
  assert.equal(await hidden('bbAnonPosts/p1'), false);
  mails.length = 0;
  let hiddenWhenSent = null;
  onSend = async () => { hiddenWhenSent = await hidden('bbAnonPosts/p1'); };
  const left = await report(C, { postId: 'p1' });
  onSend = null;
  assert.equal(await hidden('bbAnonPosts/p1'), true);
  assert.equal((await get('bbAnonPosts/p1')).reported, true);
  assert.equal(mails.length, 1);
  assert.match(mails[0].subject, /Hidden until you check it: post \(post p1\)/);
  assert.doesNotMatch(mails[0].subject + mails[0].text, /Kim|hello|@test/);
  assert.equal(hiddenWhenSent, false, 'the email goes before the post is hidden');
  assert.ok(!('by' in left) && !('profile' in left), 'who reported is not kept on the report');
  assert.equal(await get('bbAnonReportTally/p1'), undefined);
  ok('two people: nothing; the third hides it, after one email with no names or words in it');

  await post('p2');
  for (let i = 0; i < 5; i++) await report(A, { postId: 'p2' });
  await report(B, { postId: 'p2' });
  assert.equal(await hidden('bbAnonPosts/p2'), false);
  const tally = await get('bbAnonReportTally/p2');
  assert.equal(tally.people.length, 2);
  assert.doesNotMatch(JSON.stringify(tally), /p2_|ua|ub/);
  ok('the same person reporting five times counts once; the tally holds only hashes');

  // One person, three sessions: the same address, then two addresses proved in one session.
  await link('ua2', 'a@test'); await link('ua3', 'a@test', 'a-other@test'); await link('ua4', 'a-other@test');
  await post('p3');
  await report({ uid: 'ua3', email: 'a@test' }, { postId: 'p3' });
  await report({ uid: 'ua3', email: 'a-other@test' }, { postId: 'p3' });
  await report({ uid: 'ua2', email: 'a@test' }, { postId: 'p3' });
  await report({ uid: 'ua4', email: 'a-other@test' }, { postId: 'p3' });
  assert.equal((await get('bbAnonReportTally/p3')).people.length, 1);
  ok('one person on several sessions or addresses still counts once');

  await post('p4');
  mails.length = 0;
  await report({ uid: 'x1' }, { postId: 'p4' }); await report({ uid: 'x2' }, { postId: 'p4' }); await report({ uid: 'x3' }, { postId: 'p4' });
  await report({}, { postId: 'p4' });                                   // an older build
  for (const u of ['x4', 'x5', 'x6']) await report({ uid: u, email: 'a@test' }, { postId: 'p4' });   // someone else's profile
  await report({ email: 'a@test' }, { postId: 'p4' });                  // a profile and no session
  await report({ uid: 'x7', email: 'never-linked@test' }, { postId: 'p4' });
  assert.equal(await hidden('bbAnonPosts/p4'), false);
  assert.equal(await get('bbAnonReportTally/p4'), undefined);
  assert.equal(mails.length, 9);
  ok('sessions with no linked profile, a borrowed profile id and older builds never count, and still email as before');

  for (const type of ['sos', 'block']) for (const s of [A, B, C]) await report(s, { postId: 'p4', type });
  assert.equal(await hidden('bbAnonPosts/p4'), false);
  ok('SOS flags and blocks never hide anything');

  for (const [id, over] of Object.entries({ adm: { isAdmin: true }, bot: { isBot: true }, topic: { isTopic: true }, old: { wasTopic: true },
    pin: { pinned: true }, ann: { tab: 'announcements' }, back: { reviewedAt: TS.now() } })) {
    await post(id, over);
    for (const s of [A, B, C]) await report(s, { postId: id });
    assert.equal(await hidden('bbAnonPosts/' + id), false, id);
  }
  await post('p5'); await reply('p5', 'crisisbot_1', { isBot: true, botKind: 'crisis' }); await reply('p5', 'adm', { isAdmin: true });
  for (const c of ['crisisbot_1', 'adm']) for (const s of [A, B, C]) await report(s, { postId: 'p5', commentId: c });
  assert.equal(await hidden('bbAnonPosts/p5/comments/crisisbot_1'), false);
  assert.equal(await hidden('bbAnonPosts/p5/comments/adm'), false);
  assert.equal(await hidden('bbAnonPosts/p5'), false);
  ok('admin, bear, topic, pinned and announcement posts, and one the admin has put back, are never hidden');

  await reply('p5', 'c1');
  for (const s of [A, B]) await report(s, { postId: 'p5' });
  for (const s of [A, B, C]) await report(s, { postId: 'p5', commentId: 'c1' });
  assert.equal(await hidden('bbAnonPosts/p5/comments/c1'), true);
  assert.equal(await hidden('bbAnonPosts/p5'), false);
  assert.equal((await get('bbAnonPosts/p5')).reported, true);
  ok('a reply is counted apart from its post, and hides on its own');

  // Asking for help.
  await post('p6', { text: 'fine' }); await reply('p6', 'c1', { text: "I don't want to be here any more" });
  mails.length = 0; mailDown = true;
  for (const s of [A, B, C]) await report(s, { postId: 'p6', commentId: 'c1' });
  assert.equal(await hidden('bbAnonPosts/p6/comments/c1'), false);
  mailDown = false;
  await report(C, { postId: 'p6', commentId: 'c1' });
  assert.equal(await hidden('bbAnonPosts/p6/comments/c1'), true);
  assert.equal(mails.length, 1);
  assert.match(mails[0].subject, /🆘 Possible crisis in a hidden comment/);
  ok('no email, no hiding; the next report tries again; a call for help is marked 🆘');

  // The day's report emails are used up: the hiding email still goes.
  await db.doc('bbAnonMailLimits/reports').set({ day: new Date().toISOString().slice(0, 10), sos: 25, report: 25, waiting: 0, people: {}, hour: 0, lastSummary: Date.now() });
  await post('p7'); await reply('p7', 'c1', { text: 'I want to die' });
  mails.length = 0;
  for (const s of [A, B, C]) await report(s, { postId: 'p7' });
  assert.equal(await hidden('bbAnonPosts/p7'), true);
  assert.equal(mails.length, 1);
  assert.match(mails[0].subject, /🆘/);
  ok('the daily email limit never holds it back, and a call for help in the replies marks the post too');

  // The crisis bear on a hidden post, against a visible one.
  const bear = async (id) => {
    mails.length = 0;
    const data = { name: 'Sam', text: 'I want to end my life', timestamp: TS.now() };
    await reply(id, 'help', data);
    await fns.crisisBotOnComment.run({ data: { data: () => data }, params: { postId: id, commentId: 'help' } });
    const own = { name: 'Kim', text: 'I am going to kill myself', tab: 'general' };
    await fns.crisisBotOnPost.run({ data: { data: () => own }, params: { postId: id } });
    const bots = (await db.collection(`bbAnonPosts/${id}/comments`).where('botKind', '==', 'crisis').get()).docs.map((d) => d.get('text')).sort();
    return { bots, mails: mails.map((m) => m.subject.replace(id, 'X')), count: (await get('bbAnonPosts/' + id)).commentCount };
  };
  await post('open');
  const seen = await bear('open');
  assert.equal(seen.bots.length, 2); assert.equal(seen.mails.length, 2); assert.equal(seen.count, 2);
  assert.deepEqual(await bear('p7'), seen);
  ok('the crisis bear replies, emails and counts exactly the same on a hidden post');

  // Two third reports at once: one email.
  await post('p8'); await report(A, { postId: 'p8' }); await report(B, { postId: 'p8' });
  await link('ud', 'd@test');
  await db.doc('bbAnonMailLimits/reports').delete();
  mails.length = 0;
  await Promise.all([report(C, { postId: 'p8' }), report({ uid: 'ud', email: 'd@test' }, { postId: 'p8' })]);
  assert.equal(await hidden('bbAnonPosts/p8'), true);
  assert.equal(mails.filter((m) => /Hidden/.test(m.subject)).length, 1);
  ok('two reports landing together send one hiding email');

  // Clear-out.
  const old = (d) => TS.fromMillis(Date.now() - d * DAY);
  await post('s1', { timestamp: old(10), hiddenForReview: true });
  await post('s2', { timestamp: old(10) });
  await post('s3', { timestamp: old(91), hiddenForReview: true });
  await db.doc('bbAnonReportTally/old').set({ people: [], at: old(8) });
  await db.doc('bbAnonReportTally/new').set({ people: [], at: old(1) });
  await runPrivacySweep({ apply: true });
  assert.ok(await get('bbAnonPosts/s1')); assert.equal(await get('bbAnonPosts/s2'), undefined); assert.equal(await get('bbAnonPosts/s3'), undefined);
  assert.equal(await get('bbAnonReportTally/old'), undefined); assert.ok(await get('bbAnonReportTally/new'));
  ok('a hidden post outlives the 7-day clear-out (90 days at most, as any reported one); tallies go after 7 days');

  assert.equal(await hideAfterReports({ db, FieldValue: admin.firestore.FieldValue, sendMail: async () => true, hideAfter: 0 },
    { postId: 'p4', by: sha('ua/bbAnonReports'), profile: pid('a@test') }), false);
  assert.equal(await get('bbAnonReportTally/p4'), undefined);
  assert.equal(canHide(undefined), false); assert.equal(canHide({ deleted: true }), false); assert.equal(canHide({}), true);
  assert.equal(addPerson([{ k: ['a', 'b'] }], ['b', 'c']).length, 1);
  ok('switched off (0): nothing is counted or hidden');

  console.log(`\n${passed} passed`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
