/**
 * A post or reply that several people report is hidden until the admin looks.
 *
 * Called by onAnonReportCreated for ordinary reports only: never for an SOS
 * flag (someone is worried about the author) or a block (a personal choice).
 *
 *  - Three different people (HIDE_AFTER). Only a session that has proved an
 *    email address counts, and one person counts once however many times,
 *    sessions or addresses they report from (when those share an address).
 *  - The team is emailed FIRST and the post is hidden only once that email has
 *    gone. If it can't be sent nothing is hidden, and the next report tries
 *    again. So nothing leaves the board, least of all someone asking for help,
 *    without a person being told.
 *  - Nothing here touches the crisis bear (crisisBotReply): it answers and
 *    emails on what is written, hidden or not.
 *
 * Who has reported is kept in bbAnonReportTally (server only) as hashes made
 * for that one post, until it is hidden or for 7 days (privacySweep).
 *
 * Off switch: HIDE_AFTER = 0, then deploy onAnonReportCreated.
 *
 * Tests: scripts/test-report-hide.js (Firestore emulator).
 *
 * @file functions/report-hide.js
 */
'use strict';
const crypto = require('crypto');
const { looksLikeCrisis } = require('./crisis-bot');

const HIDE_AFTER = 3;
const TALLY = 'bbAnonReportTally';
const TALLY_DAYS = 7;
const POSTS = 'bbAnonPosts';
const LINKS = 'bbAnonLinks';
/** While one report's email is on its way, another doesn't send a second. */
const SENDING_MS = 2 * 60 * 1000;

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

/** May this post or reply be hidden by reports? `d` = its data, or undefined. */
function canHide(d) {
  return !!d && !d.deleted && !d.hiddenForReview
    && !d.reviewedAt                                 // the admin has put it back
    && !d.isAdmin && !d.isBot && !d.isTopic && !d.wasTopic && !d.isSystem
    && !d.pinned && d.tab !== 'announcements';
}

/**
 * Every board profile the reporting session has proved, or null.
 *
 * `by` is the session's stamp (the rules check it: sha256(uid + '/bbAnonReports'))
 * and `profile` the board profile the app says it has. The profile counts only
 * if a link written by our own functions ties it to the session with that
 * stamp, so a made-up one is worth nothing.
 */
async function provedProfiles(db, by, profile) {
  if (!/^[0-9a-f]{64}$/.test(String(by || '')) || !/^p2_[0-9a-f]{64}$/.test(String(profile || ''))) return null;
  const snap = await db.collection(LINKS).where('profileIds', 'array-contains', String(profile)).get();
  const mine = snap.docs.find((d) => sha(d.id + '/bbAnonReports') === by);
  return mine ? mine.get('profileIds').map(String) : null;
}

/** Add a person ([hash, …], one per address) unless one of theirs is there already. */
function addPerson(people, keys) {
  const seen = new Set(people.reduce((all, p) => all.concat(p.k), []));
  return keys.some((k) => seen.has(k)) ? people : people.concat([{ k: keys }]);
}

/**
 * Count one report and hide what it is about when it is due.
 *
 * @param {object} deps { db, FieldValue, sendMail({crisis}) → true once it has gone }
 * @param {object} r    { postId, commentId, by, profile }
 * @returns {Promise<boolean>} true when it was hidden (the team has been emailed)
 */
async function hideAfterReports({ db, FieldValue, sendMail, hideAfter = HIDE_AFTER }, r) {
  if (!hideAfter || !r.postId) return false;
  const ids = await provedProfiles(db, r.by, r.profile);
  if (!ids) return false;
  const what = r.commentId ? `${r.postId}_${r.commentId}` : r.postId;
  const keys = ids.map((id) => sha(what + '|' + id));

  const postRef = db.collection(POSTS).doc(r.postId);
  const ref = r.commentId ? postRef.collection('comments').doc(r.commentId) : postRef;
  const tallyRef = db.collection(TALLY).doc(what);

  const due = await db.runTransaction(async (tx) => {
    const target = await tx.get(ref);
    const tally = await tx.get(tallyRef);
    if (!canHide(target.data())) return false;
    const people = addPerson((tally.exists && tally.get('people')) || [], keys);
    const now = Date.now();
    const go = people.length >= hideAfter && now - ((tally.exists && tally.get('sendingMs')) || 0) >= SENDING_MS;
    tx.set(tallyRef, { people, at: FieldValue.serverTimestamp(), ...(go ? { sendingMs: now } : {}) }, { merge: true });
    return go;
  });
  if (!due) return false;

  let sent = false;
  try {
    // Does anything in what is about to be hidden read like a call for help?
    const texts = [(await ref.get()).get('text')];
    if (!r.commentId) (await postRef.collection('comments').get()).forEach((c) => { if (!c.get('isBot')) texts.push(c.get('text')); });
    sent = await sendMail({ crisis: texts.some(looksLikeCrisis) }) === true;
  } catch (e) { console.error('[hideAfterReports] email', e && e.message); }
  if (!sent) {
    await tallyRef.update({ sendingMs: 0 }).catch(() => {});
    return false;
  }

  await db.runTransaction(async (tx) => {
    const target = await tx.get(ref);
    const post = r.commentId ? await tx.get(postRef) : target;
    if (canHide(target.data())) {
      // `reported` keeps it, and the thread it is in, out of the 7-day clear-out
      // (older apps run that too, and know this field).
      tx.update(ref, { hiddenForReview: true, hiddenAt: FieldValue.serverTimestamp(), reported: true });
      if (r.commentId && post.exists) tx.update(postRef, { reported: true });
    }
    tx.delete(tallyRef);
  });
  return true;
}

module.exports = { HIDE_AFTER, TALLY, TALLY_DAYS, canHide, addPerson, provedProfiles, hideAfterReports };
