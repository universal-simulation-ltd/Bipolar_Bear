// node scripts/test-report-mail.js — functions/report-mail.js and the bear's repeat email.
'use strict';
const assert = require('assert');
const { decideReportMail, PER_PERSON_HOUR, PER_DAY } = require('../functions/report-mail');
const { alertDue, ALERT_GAP_MS } = require('../functions/crisis-bot');
const T0 = Date.UTC(2026, 11, 23, 9, 0, 0), MIN = 60000, HOUR = 60 * MIN;
function run(n, r, t0, step, state) {
  const out = { email: 0, summary: 0, none: 0 };
  for (let i = 0; i < n; i++) { const d = decideReportMail(state, typeof r === 'function' ? r(i) : r, t0 + i * step); state = JSON.parse(JSON.stringify(d.state)); out[d.action]++; }
  return { out, state };
}
// Ordinary use: everything gets an email.
assert.deepStrictEqual(run(4, { kind: 'report', person: 'a' }, T0, MIN).out, { email: 4, summary: 0, none: 0 });
// One person, 200 in an hour: their allowance, one summary, the rest stored.
let r = run(200, { kind: 'report', person: 'a' }, T0, 1000);
assert.deepStrictEqual(r.out, { email: PER_PERSON_HOUR, summary: 1, none: 200 - PER_PERSON_HOUR - 1 });
// Someone else still gets through, and so does an SOS from the same person.
assert.strictEqual(decideReportMail(r.state, { kind: 'report', person: 'b' }, T0 + 10 * MIN).action, 'email');
assert.strictEqual(decideReportMail(r.state, { kind: 'sos', person: 'a' }, T0 + 10 * MIN).action, 'email');
// The next hour is a fresh allowance.
assert.strictEqual(decideReportMail(r.state, { kind: 'report', person: 'a' }, T0 + HOUR).action, 'email');
// A new person every time, all day: the day's ceiling plus at most 8 summaries.
r = run(1400, (i) => ({ kind: 'report', person: 'p' + i }), Date.UTC(2026, 11, 23), MIN);
assert.strictEqual(r.out.email, PER_DAY.report); assert.ok(r.out.summary <= 8 && r.out.summary >= 7);
// ...and an SOS still gets its own email after that.
assert.strictEqual(decideReportMail(r.state, { kind: 'sos', person: 'z' }, Date.UTC(2026, 11, 23, 23, 30)).action, 'email');
// Next day starts again.
assert.strictEqual(decideReportMail(r.state, { kind: 'report', person: 'p1' }, Date.UTC(2026, 11, 24, 0, 1)).action, 'email');
// Older builds send no stamp: not held to one person's allowance.
assert.strictEqual(run(PER_DAY.sos, { kind: 'sos', person: 'older' }, T0, 1000).out.email, PER_DAY.sos);
// The bear's emails.
assert.ok(alertDue(0, T0)); assert.ok(!alertDue(T0, T0 + ALERT_GAP_MS - 1)); assert.ok(alertDue(T0, T0 + ALERT_GAP_MS));
console.log('report-mail: all pass');
