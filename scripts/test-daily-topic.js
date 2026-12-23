// node scripts/test-daily-topic.js — functions/daily-topic.js, and that it agrees with the app.
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const { TOPICS, topicAuthor, planTopics } = require('../functions/daily-topic');
assert.deepStrictEqual(TOPICS, JSON.parse(fs.readFileSync(path.join(root, 'data/daily-topics.json'), 'utf8')).topics,
  'functions/daily-topics.json must be a copy of data/daily-topics.json');
// The app's own topicAuthor(), cut out of js/anonymous.js.
const src = fs.readFileSync(path.join(root, 'js/anonymous.js'), 'utf8');
const cut = (a, b) => { const i = src.indexOf(a); assert.ok(i >= 0, a); return src.slice(i, src.indexOf(b, i) + b.length); };
const app = new Function(cut('const COLOR_PRESETS = [', '];') + cut('function initials(name)', '}')
  + cut('const TOPIC_NAME_POOL', '];') + cut('const TOPIC_INITIAL_POOL', ';')
  + cut('function _topicSeedHash', '\n}') + cut('function topicAuthor(seed)', '\n}') + 'return topicAuthor;')();
for (let i = 0; i < 800; i++) {
  const day = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
  assert.deepStrictEqual(topicAuthor(day), app(day), day);
}
const ts = (ms) => ({ toMillis: () => ms }), now = Date.UTC(2026, 11, 24, 3, 30), H = 3600000;
const t = (id, n, over) => ({ id, dayStr: id.slice(6), topicIndex: 5, commentCount: n, timestamp: ts(now - 24 * H), ...over });
let p = planTopics([], 75, now); assert.deepStrictEqual(p.post, { dayStr: '2026-12-24', index: 0 });
p = planTopics([t('topic-2026-12-23', 3)], 75, now);
assert.deepStrictEqual([p.post.index, p.archive.length, p.remove.length], [6, 1, 0]);
p = planTopics([t('topic-2026-12-23', 0, { topicIndex: 74 })], 75, now);
assert.deepStrictEqual([p.post.index, p.archive.length, p.remove.length], [0, 0, 1]);
p = planTopics([t('topic-2026-12-24', 0, { timestamp: ts(now) }), t('topic-2026-12-23', 1)], 75, now);
assert.deepStrictEqual([p.post, p.archive.map((x) => x.id), p.remove.length], [null, ['topic-2026-12-23'], 0]);
console.log('daily-topic: all pass');
