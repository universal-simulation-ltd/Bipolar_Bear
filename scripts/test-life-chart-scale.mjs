// The life chart's scale tracker line (2026-12-10): a scale tracker's
// answers (-2 … +2) drawn over the mood area on the mood bars' own axis,
// only once the person picks it (bbLifeChartScale, none by default); yes / no
// trackers and deleted ones are never offered; days without an answer break
// the line.
//
// Run: node scripts/test-life-chart-scale.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const require = createRequire(import.meta.url);
const I = require('../js/journal-insights.js')._pure;

let pass = 0;
const ok = (label) => { pass++; console.log('PASS', label); };
const end = new Date(2026, 11, 10, 12);
const at = (daysAgo, extra) => { const d = new Date(end); d.setDate(d.getDate() - daysAgo); return { date: d.toISOString(), timestamp: d.getTime(), mood: 'stable', ...extra }; };

store.set('customTrackingFields', JSON.stringify([
  { id: 'libido', label: 'Sex drive', scale: true },
  { id: 'sugar', label: 'Sugar' },
  { id: 'gone', label: 'Old', scale: true },
]));
store.set('deletedCustomTrackers', JSON.stringify(['gone']));
const entries = [
  at(5, { customFields: { libido: '-2', sugar: 'yes', gone: '1' } }),
  at(4, { customFields: { libido: '-1', gone: '2' } }),
  at(2, { customFields: { libido: '1' } }),
  at(1, { customFields: { libido: '2', sugar: 'no' } }),
  at(0, { customFields: { libido: 'yes' } }), // an old yes / no answer: not on the line
];
const days = I.buildDays(entries, { end });

{
  const s = I.scaleLayer(days);
  assert.deepEqual(s.list, [{ id: 'libido', label: 'Sex drive' }], 'only live scale trackers are offered');
  assert.equal(s.line, null, 'no line until one is picked');
  ok('offered: live scale trackers only; nothing drawn by default');
}
{
  store.set('bbLifeChartScale', 'libido');
  const s = I.scaleLayer(days);
  assert.deepEqual(s.line.points.map((q) => q.value), [-2, -1, 1, 2]);
  const g = I.buildSvg(days, 10, false, null, null, s.line);
  const lines = g.svg.match(/class="lc-sline"/g) || [];
  assert.equal(lines.length, 2, 'the missing day splits the line in two');
  assert.equal((g.svg.match(/class="lc-sdot"/g) || []).length, 4);
  ok('picked: one point per answered day, broken where a day has no answer');
}
{
  store.set('bbLifeChartScale', 'gone');
  assert.equal(I.scaleLayer(days).line, null, 'a deleted tracker picked earlier draws nothing');
  ok('a deleted tracker is not drawn');
}
console.log(`\n${pass} scenarios passed`);
