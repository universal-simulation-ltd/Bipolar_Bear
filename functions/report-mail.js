/**
 * How many emails reports may set off. Sign-in codes go out through the same
 * email account, so its daily allowance has to be shared.
 *
 * Every report, SOS flag and block is always stored in bbAnonReports. This
 * only decides whether it also gets its own email. When it doesn't, the team
 * gets a summary email saying some are waiting (at most one every three
 * hours), so nothing goes unnoticed. SOS flags have their own allowance:
 * ordinary reports can't use it up.
 *
 * Plain Node, no dependencies: node scripts/test-report-mail.js
 *
 * @file functions/report-mail.js
 */
'use strict';

const HOUR = 60 * 60 * 1000;
const PER_PERSON_HOUR = 5;      // reports and blocks from one person
const PER_DAY = { sos: 25, report: 25 };
const SUMMARY_GAP_MS = 3 * HOUR;

/**
 * @param {object|undefined} state what the last call returned as `state`
 * @param {{kind: 'sos'|'report', person: string}} r `person` = the reporter's
 *   stamp, or 'older' for builds that don't send one
 * @returns {{action: 'email'|'summary'|'none', state: object}}
 */
function decideReportMail(state, r, nowMs) {
  const day = new Date(nowMs).toISOString().slice(0, 10);
  const hour = Math.floor(nowMs / HOUR);
  const s = state && state.day === day
    ? { ...state, people: { ...(state.people || {}) } }
    : { day, sos: 0, report: 0, waiting: 0, people: {}, hour, lastSummary: (state && state.lastSummary) || 0 };
  if (s.hour !== hour) { s.hour = hour; s.people = {}; }

  const kind = r.kind === 'sos' ? 'sos' : 'report';
  const key = kind + ':' + String(r.person || 'older').slice(0, 64);
  const mine = s.people[key] || 0;
  // Older builds share one allowance, so it is the size of the day's.
  const personLimit = r.person && r.person !== 'older' ? PER_PERSON_HOUR : PER_DAY[kind];

  if (mine < personLimit && s[kind] < PER_DAY[kind]) {
    s.people[key] = mine + 1;
    s[kind] += 1;
    return { action: 'email', state: s };
  }
  s.waiting = (s.waiting || 0) + 1;
  if (nowMs - (s.lastSummary || 0) >= SUMMARY_GAP_MS) {
    s.lastSummary = nowMs;
    return { action: 'summary', state: s };
  }
  return { action: 'none', state: s };
}

module.exports = { decideReportMail, PER_PERSON_HOUR, PER_DAY, SUMMARY_GAP_MS };
