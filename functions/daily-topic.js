/**
 * Bipolar Anonymous's daily topic: a conversation starter that sits in the
 * General feed as "Today's topic".
 *
 * Until 2026-12-23 whichever app opened the board first on a new day wrote it.
 * It is written here now, once a day, from the list in daily-topics.json (a
 * copy of data/daily-topics.json; scripts/test-daily-topic.js checks the two
 * match). Yesterday's topic becomes an ordinary post if anyone replied to it,
 * so its thread stays in the feed, and is removed if nobody did.
 *
 * The author's name, colours and streak are worked out from the day, the same
 * way as topicAuthor() in js/anonymous.js: keep the two in step.
 *
 * @file functions/daily-topic.js
 */
'use strict';

const TOPICS = require('./daily-topics.json').topics;

const NAMES = [
  'Sarah', 'Adam', 'Emma', 'Josh', 'Chloe', 'Daniel', 'Megan', 'Ryan',
  'Hannah', 'Liam', 'Olivia', 'Nathan', 'Jess', 'Callum', 'Amelia', 'Owen',
  'Leah', 'Marcus', 'Grace', 'Toby', 'Nadia', 'Elliot', 'Priya', 'Sam',
  'Rachel', 'Jamie', 'Sofia', 'Ben', 'Katie', 'Theo', 'Maya', 'Connor',
];
const LETTERS = 'BCDGHJKLMNPRSTW'.split('');
const COLOURS = [
  ['#ffb340', '#e07800'], ['#64b5f6', '#1565c0'], ['#ce93d8', '#7b1fa2'],
  ['#81c784', '#2e7d32'], ['#f48fb1', '#c2185b'], ['#4dd0e1', '#00838f'],
];

// FNV-1a, 32-bit.
function seedHash(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** The member-style author for a day string ("2026-12-23"). */
function topicAuthor(seed) {
  const h  = seedHash(seed);
  const at = (shift) => (h >>> shift) >>> 0;
  const first  = NAMES[at(0) % NAMES.length];
  const digits = 10 + (at(7) % 89);
  const letter = LETTERS[at(13) % LETTERS.length];
  let name;
  switch (at(17) % 6) {
    case 0:  name = first; break;
    case 1:  name = first + digits; break;
    case 2:  name = first + '_' + digits; break;
    case 3:  name = first.toLowerCase() + digits; break;
    case 4:  name = first + letter; break;
    default: name = first.toLowerCase() + '_' + letter.toLowerCase(); break;
  }
  const [grad1, grad2] = COLOURS[at(23) % COLOURS.length];
  return { name, isAdmin: false, initials: name.slice(0, 2).toUpperCase(), grad1, grad2, streak: 4 + (at(3) % 115) };
}

function millis(t) { return t && typeof t.toMillis === 'function' ? t.toMillis() : 0; }

/**
 * What to do, given the topics live now ([{id, dayStr, topicIndex,
 * commentCount, timestamp}]): the next topic's {dayStr, index}, or null when
 * today's is already up; and which old ones to archive or remove.
 */
function planTopics(live, poolLen, nowMs) {
  const dayStr = new Date(nowMs).toISOString().slice(0, 10);
  const sorted = live.slice().sort((a, b) => millis(b.timestamp) - millis(a.timestamp));
  const newest = sorted[0] || null;
  const post = poolLen && !(newest && newest.dayStr === dayStr)
    ? { dayStr, index: newest ? ((Number(newest.topicIndex) || 0) + 1) % poolLen : 0 }
    : null;
  const old = post ? sorted : sorted.slice(1);
  return {
    post,
    archive: old.filter((t) => (Number(t.commentCount) || 0) > 0),
    remove:  old.filter((t) => !((Number(t.commentCount) || 0) > 0)),
  };
}

/** Post today's topic if it isn't up yet, then retire the old ones. */
async function rotateDailyTopic(db, FieldValue, nowMs = Date.now()) {
  const posts = db.collection('bbAnonPosts');
  const snap = await posts.where('isTopic', '==', true).get();
  const plan = planTopics(snap.docs.map((d) => ({ id: d.id, ...d.data() })), TOPICS.length, nowMs);
  if (plan.post) {
    try {
      await posts.doc('topic-' + plan.post.dayStr).create({
        isTopic: true, topicIndex: plan.post.index, dayStr: plan.post.dayStr,
        text: TOPICS[plan.post.index], tab: 'general',
        likes: 0, isSystem: false, pinned: false,
        ...topicAuthor(plan.post.dayStr),
        timestamp: FieldValue.serverTimestamp(),
      });
    } catch (e) {
      if (!(e && (e.code === 6 || /already exists/i.test(e.message || '')))) throw e;
    }
  }
  for (const t of plan.archive) {
    // Its own author stays on it; a topic from before those fields gets one.
    const a = t.name && !t.isAdmin && t.name !== 'BipolarBear' ? {} : topicAuthor(t.dayStr || t.id);
    await posts.doc(t.id).update({ isTopic: false, wasTopic: true, isAdmin: false, ...a });
  }
  // A reply may have landed since the list was read: remove only if untouched.
  for (const t of plan.remove) {
    const ref = posts.doc(t.id);
    await db.runTransaction(async (tx) => {
      const cur = await tx.get(ref);
      if (!cur.exists) return;
      if ((Number(cur.get('commentCount')) || 0) > 0) tx.update(ref, { isTopic: false, wasTopic: true, isAdmin: false });
      else tx.delete(ref);
    });
  }
  return { posted: plan.post && plan.post.dayStr, archived: plan.archive.length, removed: plan.remove.length };
}

module.exports = { TOPICS, topicAuthor, planTopics, rotateDailyTopic };
