'use strict';

const { onCall, HttpsError }   = require('firebase-functions/v2/https');
const { onDocumentCreated }    = require('firebase-functions/v2/firestore');
const { defineSecret }         = require('firebase-functions/params');
const admin                    = require('firebase-admin');
const crypto                   = require('crypto');
const { Resend }               = require('resend');
const { GoogleAuth }           = require('google-auth-library');
const { BOT_NAME, looksLikeCrisis, crisisReplyText, alertDue } = require('./crisis-bot');
const { decideReportMail } = require('./report-mail');
const { hideAfterReports } = require('./report-hide');
const { rotateDailyTopic } = require('./daily-topic');

admin.initializeApp();
const db = admin.firestore();

// Privacy round 2026-10-12: owner stamps, secret-keyed board profiles,
// retention sweep, account-deletion clean-up. See functions/privacy.js.
const privacy = require('./privacy');
const P = privacy._lib;
Object.keys(privacy).forEach((k) => { if (k !== '_lib') exports[k] = privacy[k]; });
// Opting out of service emails (scripts/send-service-email.mjs).
exports.emailOptOut = require('./email-optout').emailOptOut;

const RESEND_API_KEY = defineSecret('RESEND_API_KEY');

const REGION          = 'europe-west1';
const FROM_ADDRESS    = 'Bipolar Bear <bipolar@mail.unisim.co.uk>';
// Where admin notifications go (feedback, beta signups, announcement
// suggestions). Not the admin *account* — that stays inbox@jamesmarkey.co.uk
// (Firestore rules, ADMIN_EMAIL in js/anonymous.js).
const FEEDBACK_TO     = 'bipolar@unisim.co.uk';
const CODE_TTL_MS     = 10 * 60 * 1000; // 10 minutes
const RATE_LIMIT      = 3;              // max codes per email per window
const MAX_ATTEMPTS    = 5;             // wrong-code attempts before lockout
const CODE_DIGITS     = 6;              // 6-digit codes → 1,000,000 keyspace
const CODE_KEYSPACE   = 10 ** CODE_DIGITS;

// 6-digit cryptographically-random verification code, zero-padded so
// every value from 000000 to 999999 is reachable.
function generateCode() {
  return String(crypto.randomInt(0, CODE_KEYSPACE)).padStart(CODE_DIGITS, '0');
}

// ── Colours matching the Bipolar Anonymous yellow theme ──────────────────────
const YELLOW      = '#f5c800';
const YELLOW_DARK = '#c79d00';
const YELLOW_BG   = '#fffde7';
const DARK        = '#1a1a1a';
const MUTED       = '#6b7280';

function emailHtml(code) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Your Bipolar Anonymous verification code</title>
</head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f4;padding:40px 0;">
    <tr>
      <td align="center">
        <table width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;margin:0 auto;">

          <!-- Header -->
          <tr>
            <td align="center" style="padding-bottom:24px;">
              <table cellpadding="0" cellspacing="0">
                <tr>
                  <td style="background:${YELLOW};border-radius:16px;padding:12px 20px;display:inline-block;">
                    <span style="font-size:22px;font-weight:800;color:${DARK};letter-spacing:-0.5px;">🐻 Bipolar Anonymous</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Card -->
          <tr>
            <td style="background:#ffffff;border-radius:20px;padding:36px 32px;box-shadow:0 4px 24px rgba(0,0,0,0.08);">

              <p style="margin:0 0 8px;font-size:22px;font-weight:700;color:${DARK};">Your verification code</p>
              <p style="margin:0 0 28px;font-size:14px;color:${MUTED};line-height:1.5;">
                Enter this code in the app to join the Bipolar Anonymous community board.
                It expires in <strong>10 minutes</strong>.
              </p>

              <!-- Code block -->
              <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:28px;">
                <tr>
                  <td align="center" style="background:${YELLOW_BG};border:2px solid ${YELLOW};border-radius:14px;padding:24px;">
                    <span style="font-size:44px;font-weight:800;letter-spacing:10px;color:${DARK};font-variant-numeric:tabular-nums;">${code}</span>
                  </td>
                </tr>
              </table>

              <p style="margin:0 0 6px;font-size:13px;color:${MUTED};line-height:1.6;">
                If you didn't request this code, you can safely ignore this email.
                Someone may have entered your address by mistake.
              </p>
              <p style="margin:0;font-size:13px;color:${MUTED};line-height:1.6;">
                Never share this code with anyone.
              </p>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td align="center" style="padding-top:24px;">
              <p style="margin:0;font-size:12px;color:${MUTED};">
                Sent by <a href="https://bipolarbear.app" style="color:${YELLOW_DARK};text-decoration:none;font-weight:600;">BipolarBear</a>
                &nbsp;·&nbsp; A safe space for people living with bipolar
              </p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

// ── sendAnonCode ─────────────────────────────────────────────────────────────
exports.sendAnonCode = onCall(
  { region: REGION, invoker: 'public', secrets: [RESEND_API_KEY] },
  async (request) => {
    const email = (request.data.email || '').trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new HttpsError('invalid-argument', 'A valid email address is required.');
    }

    const now      = Date.now();
    const windowMs = CODE_TTL_MS;

    // Rate-limit: count recent sessions for this email
    const recent = await db.collection('anonVerify')
      .where('email', '==', email)
      .where('createdAt', '>', admin.firestore.Timestamp.fromMillis(now - windowMs))
      .get();

    if (recent.size >= RATE_LIMIT) {
      throw new HttpsError('resource-exhausted', 'Too many code requests. Please wait 10 minutes and try again.');
    }

    // Clear out codes nobody will use again (privacy: a sign-in address is
    // kept for minutes, not days). The daily privacySweep is the backstop.
    db.collection('anonVerify')
      .where('createdAt', '<', admin.firestore.Timestamp.fromMillis(now - P.RETENTION.verifyMinutes * 60000))
      .limit(100).get()
      .then((old) => Promise.all(old.docs.map((d) => d.ref.delete())))
      .catch((e) => console.warn('[sendAnonCode] clearing old codes failed', e));

    const code      = generateCode();
    const sessionId = db.collection('anonVerify').doc().id;

    await db.collection('anonVerify').doc(sessionId).set({
      email,
      code,
      createdAt: admin.firestore.Timestamp.fromMillis(now),
      verified:  false,
      uid:       request.auth ? request.auth.uid : null,
      attempts:  0,
    });

    const resend = new Resend(RESEND_API_KEY.value());
    const { error: resendError } = await resend.emails.send({
      from:    FROM_ADDRESS,
      to:      email,
      subject: `${code} is your Bipolar Anonymous code`,
      html:    emailHtml(code),
      text:    `Your Bipolar Anonymous verification code is: ${code}\n\nThis code expires in 10 minutes. Never share it with anyone.`,
    });

    if (resendError) {
      console.error('[sendAnonCode] Resend error:', JSON.stringify(resendError));
      throw new HttpsError('internal', 'Failed to send verification email. Please try again.');
    }

    return { sessionId };
  }
);

// After a correct code, privacy.js recordVerifiedEmail() records what it proved
// so the Firestore rules can use it: bbAnonLinks/{uid} gets the profile id
// (HMAC of the address under ANON_PROFILE_SECRET), and an old-style profile
// (sha256 of the address) is moved to that id. The old 10-minute window in
// which anyone holding the email hash could read the profile is gone.
// ── verifyAnonCode ───────────────────────────────────────────────────────────
// The whole check runs inside a Firestore transaction so concurrent
// attempts can't race past the MAX_ATTEMPTS budget. The attempts counter
// is incremented BEFORE the code comparison and on EVERY attempt — even
// successful ones — so a parallel burst of guesses can't slip a verified
// write through without first exhausting attempts.
exports.verifyAnonCode = onCall(
  { region: REGION, invoker: 'public', secrets: [P.ANON_PROFILE_SECRET] },
  async (request) => {
    const { sessionId, code } = request.data || {};
    if (typeof sessionId !== 'string' || !sessionId ||
        (typeof code !== 'string' && typeof code !== 'number')) {
      throw new HttpsError('invalid-argument', 'sessionId and code are required.');
    }
    const submitted = String(code);
    if (submitted.length === 0 || submitted.length > 16) {
      throw new HttpsError('invalid-argument', 'Invalid code.');
    }

    const ref = db.collection('anonVerify').doc(sessionId);
    const now = Date.now();

    const outcome = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return { kind: 'not-found' };

      const data = snap.data();
      if (now - data.createdAt.toMillis() > CODE_TTL_MS) return { kind: 'expired' };
      if (data.verified) return { kind: 'already-verified' };

      const prevAttempts = data.attempts || 0;
      if (prevAttempts >= MAX_ATTEMPTS) return { kind: 'locked' };

      const attempts = prevAttempts + 1;
      const expected = String(data.code || '');
      const match =
        submitted.length === expected.length &&
        crypto.timingSafeEqual(Buffer.from(submitted), Buffer.from(expected));

      if (!match) {
        tx.update(ref, { attempts });
        return { kind: 'mismatch', remaining: Math.max(0, MAX_ATTEMPTS - attempts) };
      }

      tx.update(ref, {
        verified:   true,
        attempts,
        uid:        request.auth ? request.auth.uid : (data.uid || null),
        verifiedAt: admin.firestore.Timestamp.fromMillis(now),
      });
      return { kind: 'verified', email: data.email };
    });

    // `v2` is sent by builds that know profile ids; older ones still read the
    // sha256-keyed profile, so they get a short-lived copy only they can read.
    let profileId = null;
    if (outcome.kind === 'verified') {
      profileId = await P.recordVerifiedEmail(request, outcome.email, !!(request.data && request.data.v2));
      // The address has done its job: keep only the Bipolar Bear account it
      // belongs to (for getBBStats, seconds from now), never the address.
      let bbUid = null;
      try { bbUid = (await admin.auth().getUserByEmail(outcome.email)).uid; } catch (e) { /* no account */ }
      await ref.update({ email: admin.firestore.FieldValue.delete(), bbUid })
        .catch((e) => console.warn('[verifyAnonCode] stripping the address failed', e));
    }

    switch (outcome.kind) {
      case 'verified':
        return { success: true, profileId };
      case 'already-verified':
        return { success: true };
      case 'not-found':
        throw new HttpsError('not-found', 'Verification session not found. Please start again.');
      case 'expired':
        throw new HttpsError('deadline-exceeded', 'This code has expired. A new one is on its way.');
      case 'locked':
        throw new HttpsError('resource-exhausted', 'Too many incorrect attempts. Please request a new code.');
      case 'mismatch':
        if (outcome.remaining <= 0) {
          throw new HttpsError('resource-exhausted', 'Too many incorrect attempts. Please request a new code.');
        }
        throw new HttpsError('unauthenticated', `Incorrect code. ${outcome.remaining} attempt${outcome.remaining === 1 ? '' : 's'} remaining.`);
      default:
        throw new HttpsError('internal', 'Verification failed.');
    }
  }
);

// ── getBBStats ───────────────────────────────────────────────────────────────
// Called by the standalone anonymous path after email-code verification to
// pull stability streak and account creation date from the linked BipolarBear
// account (if one exists with the same email). Requires a verified sessionId.
exports.getBBStats = onCall(
  { region: REGION, invoker: 'public' },
  async (request) => {
    const { sessionId } = request.data || {};
    if (!sessionId) {
      throw new HttpsError('invalid-argument', 'sessionId is required.');
    }

    const snap = await db.collection('anonVerify').doc(sessionId).get();
    if (!snap.exists) {
      throw new HttpsError('not-found', 'Session not found.');
    }
    const session = snap.data();
    if (!session.verified) {
      throw new HttpsError('permission-denied', 'Session not verified.');
    }
    // Asked for seconds after verification; the record goes once it's read.
    const verifiedAt = session.verifiedAt ? session.verifiedAt.toMillis() : 0;
    if (Date.now() - verifiedAt > P.RETENTION.verifyMinutes * 60000) {
      await snap.ref.delete().catch(() => {});
      throw new HttpsError('deadline-exceeded', 'Session expired.');
    }

    // One read only: the record (now holding the account id, not the address,
    // since verifyAnonCode strips it) is deleted here.
    await snap.ref.delete().catch(() => {});
    try {
      // Records from before 2026-10-16 still carry the address instead.
      const userRecord = 'bbUid' in session
        ? (session.bbUid ? await admin.auth().getUser(session.bbUid) : null)
        : await admin.auth().getUserByEmail(session.email);
      if (!userRecord) return { bbLinked: false };
      const uid = userRecord.uid;
      const accountCreatedAt = userRecord.metadata.creationTime || null;

      const settingsDoc = await db.collection('userSettings').doc(uid).get();
      const settings = settingsDoc.exists ? settingsDoc.data() : {};

      return {
        bbLinked:        true,
        stableStreak:    settings.stableStreak     || 0,
        stableSince:     settings.stableStreakStart || null,
        accountCreatedAt,
      };
    } catch (e) {
      if (e.code === 'auth/user-not-found') {
        return { bbLinked: false };
      }
      throw e;
    }
  }
);

// ── onFeedbackSubmitted ──────────────────────────────────────────────────────
// Fires whenever a document is created in feedback/{docId} and emails a
// summary to FEEDBACK_TO via Resend.
const ORANGE      = '#ff9500';
const ORANGE_DARK = '#c97900';
const ORANGE_BG   = '#fff8ee';

function feedbackEmailHtml(d) {
  const TYPE_EMOJI = { support: '🙋', bug: '🐛', comment: '💬', idea: '💡' };
  const typeLabel = d.type ? `${TYPE_EMOJI[d.type] || '📣'} ${d.type}` : '📣 unknown';
  const ts = d.ts ? new Date(d.ts).toUTCString() : 'unknown';
  const rows = [
    ['Name',     d.name    || '(not given)'],
    ['Type',     typeLabel],
    ['Message',  d.message || '(empty)'],
    ['Page',     d.page    || '—'],
    ['Platform', d.platform || '—'],
    ['Version',  d.version  || '—'],
    ['UID',      d.uid      || '(guest)'],
    ['User email', d.email  || '—'],
    ['Notify me?', d.notify ? 'Yes' : 'No'],
    ['Submitted', ts],
  ];

  const rowsHtml = rows.map(([label, value]) => `
    <tr>
      <td style="padding:8px 12px;font-size:13px;font-weight:600;color:${MUTED};white-space:nowrap;vertical-align:top;">${label}</td>
      <td style="padding:8px 12px;font-size:13px;color:${DARK};word-break:break-word;">${String(value).replace(/</g, '&lt;').replace(/>/g, '&gt;')}</td>
    </tr>`).join('');

  // The screenshot travels as an attachment (screenshotAttachment below):
  // Gmail and Outlook strip data: URIs from <img>, so inline it showed broken.
  const screenshotHtml = screenshotAttachment(d.screenshot)
    ? `<p style="margin:20px 0 0;font-size:13px;font-weight:600;color:${MUTED};">📎 Screenshot attached</p>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>New feedback — BipolarBear</title></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f4;padding:40px 0;">
    <tr><td align="center">
      <table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;margin:0 auto;">

        <tr><td align="center" style="padding-bottom:24px;">
          <table cellpadding="0" cellspacing="0"><tr>
            <td style="background:${ORANGE};border-radius:16px;padding:12px 20px;">
              <span style="font-size:20px;font-weight:800;color:#fff;letter-spacing:-0.5px;">🐻 BipolarBear — New Feedback</span>
            </td>
          </tr></table>
        </td></tr>

        <tr><td style="background:#fff;border-radius:20px;padding:32px;box-shadow:0 4px 24px rgba(0,0,0,0.08);">
          <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border:1px solid #f0f0f0;border-radius:10px;overflow:hidden;">
            ${rowsHtml}
          </table>
          ${screenshotHtml}
        </td></tr>

        <tr><td align="center" style="padding-top:20px;">
          <p style="margin:0;font-size:12px;color:${MUTED};">
            <a href="https://console.firebase.google.com" style="color:${ORANGE_DARK};text-decoration:none;font-weight:600;">Open Firestore console</a>
          </p>
        </td></tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

// A feedback screenshot arrives as a data: URL (fab.js compresses it to a
// ≤900px JPEG before it's stored). It's sent as an attachment — Gmail and
// Outlook strip data: URIs from <img>, so inline it only ever showed broken.
// Anything that isn't a base64 PNG/JPEG data URL is ignored, not trusted.
function screenshotAttachment(dataUrl) {
  const m = /^data:image\/(jpeg|jpg|png);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) return null;
  return { filename: `screenshot.${m[1] === 'png' ? 'png' : 'jpg'}`, content: Buffer.from(m[2], 'base64') };
}

exports.onFeedbackSubmitted = onDocumentCreated(
  { document: 'feedback/{docId}', region: REGION, secrets: [RESEND_API_KEY] },
  async (event) => {
    const d = event.data.data();
    const typeLabel = d.type || 'feedback';
    const from    = [d.name, d.email].filter(Boolean).join(' · ') || d.uid || 'guest';
    const subject = d.type === 'support'
      ? `[BipolarBear] Support request from ${from}`
      : `[BipolarBear] New ${typeLabel} from ${from}`;
    // Reply straight from the inbox to whoever wrote in.
    const replyTo = typeof d.email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email.trim()) ? d.email.trim() : null;

    const resend = new Resend(RESEND_API_KEY.value());
    const shot   = screenshotAttachment(d.screenshot);
    const { error } = await resend.emails.send({
      from:    FROM_ADDRESS,
      to:      FEEDBACK_TO,
      subject,
      html:    feedbackEmailHtml(d),
      ...(shot ? { attachments: [shot] } : {}),
      ...(replyTo ? { reply_to: replyTo } : {}),
      text:    `Name: ${d.name || '(not given)'}\nType: ${typeLabel}\nMessage: ${d.message || ''}\nPage: ${d.page || ''}\nPlatform: ${d.platform || ''}\nUID: ${d.uid || 'guest'}\nUser email: ${d.email || '—'}\nNotify: ${d.notify ? 'yes' : 'no'}\nTime: ${d.ts ? new Date(d.ts).toUTCString() : 'unknown'}`,
    });

    if (error) {
      console.error('[onFeedbackSubmitted] Resend error:', JSON.stringify(error));
    } else {
      console.log(`[onFeedbackSubmitted] emailed ${typeLabel}${shot ? ' + screenshot' : ''} (${event.params.docId})`);
    }
  }
);

// ── onBetaSignup ─────────────────────────────────────────────────────────────
// Fires whenever a document is created in betaSignups/{docId} and emails a
// notification to FEEDBACK_TO via Resend.
function betaSignupEmailHtml(d) {
  const ts = d.timestamp ? new Date(d.timestamp.toMillis()).toUTCString() : 'unknown';
  const rows = [
    ['Email',    d.email    || '—'],
    ['Platform', d.platform || '—'],
    ['Source',   d.source   || '—'],
    ['Time',     ts],
  ];

  const rowsHtml = rows.map(([label, value]) => `
    <tr>
      <td style="padding:8px 12px;font-size:13px;font-weight:600;color:${MUTED};white-space:nowrap;vertical-align:top;">${label}</td>
      <td style="padding:8px 12px;font-size:13px;color:${DARK};word-break:break-word;">${String(value).replace(/</g, '&lt;').replace(/>/g, '&gt;')}</td>
    </tr>`).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>New beta signup — BipolarBear</title></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f4;padding:40px 0;">
    <tr><td align="center">
      <table width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;margin:0 auto;">

        <tr><td align="center" style="padding-bottom:24px;">
          <table cellpadding="0" cellspacing="0"><tr>
            <td style="background:${ORANGE};border-radius:16px;padding:12px 20px;">
              <span style="font-size:20px;font-weight:800;color:#fff;letter-spacing:-0.5px;">🐻 BipolarBear — New Beta Signup</span>
            </td>
          </tr></table>
        </td></tr>

        <tr><td style="background:#fff;border-radius:20px;padding:32px;box-shadow:0 4px 24px rgba(0,0,0,0.08);">
          <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border:1px solid #f0f0f0;border-radius:10px;overflow:hidden;">
            ${rowsHtml}
          </table>
        </td></tr>

        <tr><td align="center" style="padding-top:20px;">
          <p style="margin:0;font-size:12px;color:${MUTED};">
            <a href="https://console.firebase.google.com" style="color:${ORANGE_DARK};text-decoration:none;font-weight:600;">Open Firestore console</a>
          </p>
        </td></tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

exports.onBetaSignup = onDocumentCreated(
  { document: 'betaSignups/{docId}', region: REGION, secrets: [RESEND_API_KEY] },
  async (event) => {
    const d = event.data.data();
    const resend = new Resend(RESEND_API_KEY.value());
    const { error } = await resend.emails.send({
      from:    FROM_ADDRESS,
      to:      FEEDBACK_TO,
      subject: `[BipolarBear] New beta signup — ${d.email || 'unknown'} (${d.platform || '?'})`,
      html:    betaSignupEmailHtml(d),
      text:    `New beta signup\nEmail: ${d.email || '—'}\nPlatform: ${d.platform || '—'}\nSource: ${d.source || '—'}\nTime: ${d.timestamp ? new Date(d.timestamp.toMillis()).toUTCString() : 'unknown'}`,
    });

    if (error) {
      console.error('[onBetaSignup] Resend error:', JSON.stringify(error));
    }
  }
);

// ═══════════════════════════════════════════════════════════════════════════
// Bipolar Anonymous — push notifications
//
// Four things reach a member, each gated on a preference they set in the
// board's settings sheet (see js/shared/anon-push.js):
//
//   replies       — someone answered a post of theirs
//   announcements — the admin published (or approved) an announcement
//   posts         — someone else posted in General Chat
//   weekly        — one digest of the week, Sunday evening
//
// Registrations live in bbAnonPush/{fcmToken}:
//   { token, prefs: {replies, announcements, posts, weekly}, monikaLower,
//     emailHash, platform, bundle, lang, updatedAt }
//
// Notifications deliberately carry NO post or comment text. The board is a
// mental-health space and a notification lands on a lock screen where anyone
// nearby can read it — "someone replied to your post" is all the prompt
// anyone needs to open the app, and it can't out a member to the person
// looking over their shoulder.
// ═══════════════════════════════════════════════════════════════════════════

const { onSchedule } = require('firebase-functions/v2/scheduler');

const PUSH_COLLECTION = 'bbAnonPush';
const POSTS           = 'bbAnonPosts';
const FCM_BATCH       = 500;   // sendEachForMulticast ceiling

// Notification copy, mirroring js/shared/i18n.js. Kept deliberately short and
// contentless — see the note above. `{n}` is substituted for the digest.
const PUSH_TEXT = {
  en: { replyT: 'New reply',        replyB: 'Someone replied to your post on Bipolar Anonymous.',
        annT:   'New announcement', annB:   'There is a new announcement on the board.',
        postT:  'New post', postB:  'Someone posted on Bipolar Anonymous.',
        weekT:  'Your week on the board', weekB: '{n} new posts this week. Come and see how everyone is doing.' },
  es: { replyT: 'Nueva respuesta',  replyB: 'Alguien ha respondido a tu publicación en Bipolar Anonymous.',
        annT:   'Nuevo anuncio',    annB:   'Hay un nuevo anuncio en el foro.',
        postT:  'Nueva publicación', postB:  'Alguien ha publicado en Bipolar Anonymous.',
        weekT:  'Tu semana en el foro', weekB: '{n} publicaciones nuevas esta semana. Ven a ver cómo está todo el mundo.' },
  fr: { replyT: 'Nouvelle réponse', replyB: 'Quelqu’un a répondu à ton post sur Bipolar Anonymous.',
        annT:   'Nouvelle annonce', annB:   'Il y a une nouvelle annonce sur le forum.',
        postT:  'Nouveau post', postB:  'Quelqu’un a publié sur Bipolar Anonymous.',
        weekT:  'Ta semaine sur le forum', weekB: '{n} nouveaux posts cette semaine. Viens voir comment vont les autres.' },
  de: { replyT: 'Neue Antwort',     replyB: 'Jemand hat auf deinen Beitrag bei Bipolar Anonymous geantwortet.',
        annT:   'Neue Ankündigung', annB:   'Es gibt eine neue Ankündigung im Forum.',
        postT:  'Neuer Beitrag', postB:  'Jemand hat etwas bei Bipolar Anonymous gepostet.',
        weekT:  'Deine Woche im Forum', weekB: '{n} neue Beiträge diese Woche. Schau, wie es allen geht.' },
  it: { replyT: 'Nuova risposta',   replyB: 'Qualcuno ha risposto al tuo post su Bipolar Anonymous.',
        annT:   'Nuovo annuncio',   annB:   'C’è un nuovo annuncio sulla bacheca.',
        postT:  'Nuovo post', postB:  'Qualcuno ha pubblicato su Bipolar Anonymous.',
        weekT:  'La tua settimana sulla bacheca', weekB: '{n} nuovi post questa settimana. Vieni a vedere come stanno tutti.' },
  pt: { replyT: 'Nova resposta',    replyB: 'Alguém respondeu à tua publicação no Bipolar Anonymous.',
        annT:   'Novo anúncio',     annB:   'Há um novo anúncio no fórum.',
        postT:  'Nova publicação', postB:  'Alguém publicou no Bipolar Anonymous.',
        weekT:  'A tua semana no fórum', weekB: '{n} novas publicações esta semana. Vem ver como estão todos.' },
  nl: { replyT: 'Nieuwe reactie',   replyB: 'Iemand heeft gereageerd op je bericht op Bipolar Anonymous.',
        annT:   'Nieuwe mededeling', annB:  'Er staat een nieuwe mededeling op het forum.',
        postT:  'Nieuw bericht', postB:  'Iemand heeft iets geplaatst op Bipolar Anonymous.',
        weekT:  'Jouw week op het forum', weekB: '{n} nieuwe berichten deze week. Kom kijken hoe het met iedereen gaat.' },
  pl: { replyT: 'Nowa odpowiedź',   replyB: 'Ktoś odpowiedział na Twój wpis na Bipolar Anonymous.',
        annT:   'Nowe ogłoszenie',  annB:   'Na forum pojawiło się nowe ogłoszenie.',
        postT:  'Nowy wpis', postB:  'Ktoś dodał wpis na Bipolar Anonymous.',
        weekT:  'Twój tydzień na forum', weekB: '{n} nowych wpisów w tym tygodniu. Zobacz, co u innych.' },
  sv: { replyT: 'Nytt svar',        replyB: 'Någon har svarat på ditt inlägg på Bipolar Anonymous.',
        annT:   'Nytt meddelande',  annB:   'Det finns ett nytt meddelande på forumet.',
        postT:  'Nytt inlägg', postB:  'Någon har skrivit ett inlägg på Bipolar Anonymous.',
        weekT:  'Din vecka på forumet', weekB: '{n} nya inlägg den här veckan. Kom och se hur alla mår.' },
  zh: { replyT: '有新回复',          replyB: '有人回复了你在 Bipolar Anonymous 的帖子。',
        annT:   '新公告',            annB:   '论坛有一条新公告。',
        postT:  '新帖子', postB:  '有人在 Bipolar Anonymous 发布了新帖子。',
        weekT:  '你这一周的社区',      weekB: '本周有 {n} 条新帖子。来看看大家过得怎么样。' },
};

function pushText(lang, key, vars) {
  const table = PUSH_TEXT[lang] || PUSH_TEXT.en;
  let out = table[key] || PUSH_TEXT.en[key] || '';
  if (vars) Object.keys(vars).forEach((k) => { out = out.split(`{${k}}`).join(String(vars[k])); });
  return out;
}

/**
 * Registrations that want `pref`, optionally narrowed to one monika.
 * Narrowed to a monika, the query is a single equality on monikaLower and the
 * preference is checked in code, so no composite index is needed. Board-wide
 * sends query the preference itself — Firestore's automatic single-field
 * index on `prefs.<pref>` covers it — so a send on every new post reads only
 * the devices that asked for it, not every registration.
 * @returns {Promise<Array<{token: string, lang: string, monikaLower: string}>>}
 */
async function subscribers(pref, monikaLower) {
  const query = monikaLower
    ? db.collection(PUSH_COLLECTION).where('monikaLower', '==', monikaLower)
    : db.collection(PUSH_COLLECTION).where(`prefs.${pref}`, '==', true);
  const snap = await query.get();
  return snap.docs
    .map((d) => ({ token: d.id, ...d.data() }))
    .filter((r) => r.token && r.prefs && r.prefs[pref]);
}

/**
 * Send one notification to a set of registrations, grouped by language, and
 * clear out tokens FCM tells us are dead. Returns how many were delivered.
 * @param {Array} recipients from subscribers()
 * `collapse`, when given, makes every send under that id replace the previous
 * one on the device (APNs collapse id, Android tag, web-push tag) and lets FCM
 * drop the older ones queued for a device that's offline.
 * @param {{titleKey: string, bodyKey: string, vars?: object, data?: object, collapse?: string}} msg
 * @returns {Promise<number>}
 */
async function sendToRecipients(recipients, msg) {
  if (!recipients.length) return 0;

  const apns    = { payload: { aps: { sound: 'default' } } };
  // ic_stat_notify is a white silhouette drawable in both Android apps
  // (res/drawable/ic_stat_notify.xml); the status bar paints it, tinted yellow.
  const android = { notification: { icon: 'ic_stat_notify', color: '#f5c800' } };
  // Web: the Firebase SDK in firebase-messaging-sw.js displays these itself,
  // so the icon has to travel with the message.
  const webpush = { notification: { icon: '/icons/favicons-anonymous/android-chrome-192x192.png' } };
  if (msg.collapse) {
    apns.headers             = { 'apns-collapse-id': msg.collapse };
    android.collapseKey      = msg.collapse;
    android.notification.tag = msg.collapse;
    webpush.notification.tag = msg.collapse;
  }

  const byLang = new Map();
  recipients.forEach((r) => {
    const lang = PUSH_TEXT[r.lang] ? r.lang : 'en';
    if (!byLang.has(lang)) byLang.set(lang, []);
    byLang.get(lang).push(r.token);
  });

  let sent = 0;
  const dead = [];

  for (const [lang, allTokens] of byLang) {
    const notification = {
      title: pushText(lang, msg.titleKey, msg.vars),
      body:  pushText(lang, msg.bodyKey,  msg.vars),
    };
    for (let i = 0; i < allTokens.length; i += FCM_BATCH) {
      const tokens = allTokens.slice(i, i + FCM_BATCH);
      let res;
      try {
        res = await admin.messaging().sendEachForMulticast({
          tokens,
          notification,
          data: Object.assign({ kind: msg.data && msg.data.kind ? msg.data.kind : 'anon' }, msg.data || {}),
          apns,
          android,
          webpush,
        });
      } catch (e) {
        console.error('[anonPush] send failed', e);
        continue;
      }
      sent += res.successCount;
      res.responses.forEach((r, idx) => {
        const code = r.error && r.error.code;
        // The app was deleted, or the token was replaced. Either way nothing
        // is listening — drop it so the collection doesn't rot.
        if (code === 'messaging/registration-token-not-registered'
            || code === 'messaging/invalid-registration-token'
            || code === 'messaging/invalid-argument') {
          dead.push(tokens[idx]);
        }
      });
    }
  }

  if (dead.length) {
    const batch = db.batch();
    dead.forEach((t) => batch.delete(db.collection(PUSH_COLLECTION).doc(t)));
    await batch.commit().catch((e) => console.warn('[anonPush] token cleanup failed', e));
  }
  return sent;
}

// ── Replies ──────────────────────────────────────────────────────────────────
// A comment on a post notifies that post's author, on every device they have
// registered — but never the person who wrote the comment (replying to
// yourself, or to your own thread, is not news).
exports.onAnonCommentCreated = onDocumentCreated(
  { document: 'bbAnonPosts/{postId}/comments/{commentId}', region: REGION },
  async (event) => {
    const comment = event.data && event.data.data();
    if (!comment) return;

    const postSnap = await db.collection(POSTS).doc(event.params.postId).get();
    if (!postSnap.exists) return;
    const post = postSnap.data();
    const author = (post.name || '').toLowerCase();
    if (!author) return;                                   // system card, no author
    if (author === (comment.name || '').toLowerCase()) return;  // replying to themselves
    // The bear answering someone else in this thread isn't news to the author.
    if (comment.isBot && author !== (comment.forName || '').toLowerCase()) return;

    const recipients = await subscribers('replies', author);
    if (!recipients.length) return;

    const sent = await sendToRecipients(recipients, {
      titleKey: 'replyT',
      bodyKey:  'replyB',
      data:     { kind: 'reply', postId: event.params.postId, url: '/anonymous.html' },
    });
    console.log(`[anonPush] reply → ${author}: ${sent}/${recipients.length}`);
  }
);

// ── Announcements ────────────────────────────────────────────────────────────
// Fires for anything landing on the announcements tab, which covers both the
// admin posting directly and the admin approving a member's suggestion (the
// approval writes an ordinary announcement post).
exports.onAnonAnnouncementCreated = onDocumentCreated(
  { document: 'bbAnonPosts/{postId}', region: REGION },
  async (event) => {
    const post = event.data && event.data.data();
    if (!post || post.tab !== 'announcements' || post.deleted) return;

    const recipients = await subscribers('announcements');
    if (!recipients.length) return;

    const sent = await sendToRecipients(recipients, {
      titleKey: 'annT',
      bodyKey:  'annB',
      data:     { kind: 'announcement', postId: event.params.postId, url: '/anonymous.html' },
    });
    console.log(`[anonPush] announcement: ${sent}/${recipients.length}`);
  }
);

// ── New posts ────────────────────────────────────────────────────────────────
// Every member post in General Chat, to everyone who switched it on — except
// the devices of whoever wrote it. The daily topic (created by whichever client
// opens the board first that day, under a generated identity) and system cards
// aren't something a member wrote, so they don't ring anyone's phone.
// Announcements have their own switch above.
//
// This is the noisiest switch on a busy day, so every post notification shares
// one collapse id: a burst replaces the one already in the tray instead of
// stacking, and a phone that was offline gets the latest rather than all.
exports.onAnonPostCreated = onDocumentCreated(
  { document: 'bbAnonPosts/{postId}', region: REGION },
  async (event) => {
    const post = event.data && event.data.data();
    if (!post || post.tab !== 'general' || post.deleted || post.isSystem || post.isTopic) return;

    const author = (post.name || '').toLowerCase();
    const recipients = (await subscribers('posts'))
      .filter((r) => !author || r.monikaLower !== author);
    if (!recipients.length) return;

    const sent = await sendToRecipients(recipients, {
      titleKey: 'postT',
      bodyKey:  'postB',
      collapse: 'anon-new-post',
      data:     { kind: 'post', postId: event.params.postId, url: '/anonymous.html' },
    });
    console.log(`[anonPush] new post: ${sent}/${recipients.length}`);
  }
);

// ── Friendly neighbourhood Bipolar Bear ──────────────────────────────────────
// A post or comment that reads like someone in crisis gets an automatic reply
// in its thread with the crisis lines, and the team is emailed so a person
// follows up. See functions/crisis-bot.js for the why and the matching.
//
// One reply per person per thread: the bear's comment has a fixed id derived
// from the thread and the person, so a member who writes three worried comments
// in a row is answered once. The team is emailed again when that person writes
// something worrying later on (ALERT_GAP_MS after the last email): `alertedAt`
// on the bear's comment is when they were last told.
async function crisisBotReply(postId, who, text, origin) {
  if (!looksLikeCrisis(text)) return;
  const nameLower = (who || '').toLowerCase();
  const id = 'crisisbot_' + crypto.createHash('sha256')
    .update(postId + '|' + nameLower).digest('hex').slice(0, 20);
  const postRef = db.collection(POSTS).doc(postId);
  const botRef = postRef.collection('comments').doc(id);
  const serverNow = () => admin.firestore.FieldValue.serverTimestamp();
  const step = await db.runTransaction(async (tx) => {
    const snap = await tx.get(botRef);
    if (!snap.exists) {
      tx.create(botRef, {
        name:      BOT_NAME,
        initials:  '🐻',
        grad1:     YELLOW,
        grad2:     YELLOW_DARK,
        streak:    0,
        isAdmin:   false,
        isBot:     true,
        botKind:   'crisis',
        forName:   who || '',
        text:      crisisReplyText(who),
        timestamp: serverNow(),
        alertedAt: serverNow(),
      });
      return 'reply';
    }
    const last = snap.get('alertedAt') || snap.get('timestamp');
    if (!alertDue(last && last.toMillis ? last.toMillis() : 0, Date.now())) return 'recent';
    tx.update(botRef, { alertedAt: serverNow() });
    return 'again';
  });
  if (step === 'recent') return;
  if (step === 'reply') {
    // Same bump a member's comment makes (js/anonymous.js setupThread).
    await postRef.update({
      lastActivity: serverNow(),
      commentCount: admin.firestore.FieldValue.increment(1),
    }).catch((e) => console.warn('[crisisBot] post bump failed', e));
  }
  console.log(`[crisisBot] ${step === 'reply' ? 'replied' : 'emailed again'} in ${postId} (${origin})`);

  const again = step === 'again';
  let failed = null;
  try {
    const resend = new Resend(RESEND_API_KEY.value());
    const { error } = await resend.emails.send({
      from:    FROM_ADDRESS,
      to:      FEEDBACK_TO,
      // No text and no name: email is not where a member's words should end up.
      // The moderator reads the thread on the board.
      subject: `[Bipolar Anonymous] 🆘 Possible crisis${again ? ', another message' : ''} (post ${postId})`,
      text:    (again
        ? `Someone the Friendly neighbourhood Bipolar Bear has already answered in this thread has written `
          + `another ${origin} that may be from someone in crisis. Please check in on them on the board.\n\n`
        : `The Friendly neighbourhood Bipolar Bear replied automatically to a ${origin} `
          + `that may be from someone in crisis. Please check in on them on the board.\n\n`)
             + `Post: ${postId}\n`
             + `Moderate: https://bipolaranonymous.app/anonymous.html?post=${encodeURIComponent(postId)}\n`,
    });
    failed = error || null;
  } catch (e) { failed = { message: e && e.message }; }
  if (failed) {
    console.error('[crisisBot] Resend error:', JSON.stringify(failed));
    // Nobody was told, so the next message tries again straight away.
    await botRef.update({ alertedAt: admin.firestore.Timestamp.fromMillis(0) }).catch(() => {});
  }
}

exports.crisisBotOnPost = onDocumentCreated(
  { document: 'bbAnonPosts/{postId}', region: REGION, secrets: [RESEND_API_KEY] },
  async (event) => {
    const post = event.data && event.data.data();
    if (!post || post.deleted || post.isSystem || post.isTopic || post.isAdmin) return;
    if (post.tab === 'announcements') return;
    await crisisBotReply(event.params.postId, post.name, post.text, 'post');
  }
);

exports.crisisBotOnComment = onDocumentCreated(
  { document: 'bbAnonPosts/{postId}/comments/{commentId}', region: REGION, secrets: [RESEND_API_KEY] },
  async (event) => {
    const c = event.data && event.data.data();
    if (!c || c.isBot || c.isAdmin) return;
    await crisisBotReply(event.params.postId, c.name, c.text, 'comment');
  }
);

// ── Weekly digest ────────────────────────────────────────────────────────────
// Sunday evening, UK time. Counts only — no titles, no snippets. A week with
// nothing in it sends nothing: an empty digest is just a notification tax.
exports.weeklyAnonDigest = onSchedule(
  { schedule: '0 18 * * 0', timeZone: 'Europe/London', region: REGION },
  async () => {
    const since = admin.firestore.Timestamp.fromMillis(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const snap  = await db.collection(POSTS).where('timestamp', '>=', since).get();
    const posts = snap.docs
      .map((d) => d.data())
      .filter((p) => !p.deleted && p.tab === 'general');

    if (!posts.length) {
      console.log('[anonPush] weekly digest: quiet week, nothing sent');
      return;
    }

    const recipients = await subscribers('weekly');
    if (!recipients.length) return;

    const sent = await sendToRecipients(recipients, {
      titleKey: 'weekT',
      bodyKey:  'weekB',
      vars:     { n: posts.length },
      data:     { kind: 'weekly', url: '/anonymous.html' },
    });
    console.log(`[anonPush] weekly digest: ${sent}/${recipients.length} (${posts.length} posts)`);
  }
);

// ── Announcement suggestions → email the admin ───────────────────────────────
// A suggestion is only useful once someone looks at it, and the admin isn't
// necessarily on the board that day. Same Resend path as feedback and beta
// signups; the queue itself lives in the app.
function suggestionEmailHtml(d) {
  const escape = (v) => String(v == null ? '' : v).replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Announcement suggestion — Bipolar Anonymous</title></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f4;padding:40px 0;">
    <tr><td align="center">
      <table width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;margin:0 auto;">

        <tr><td align="center" style="padding-bottom:24px;">
          <table cellpadding="0" cellspacing="0"><tr>
            <td style="background:${YELLOW};border-radius:16px;padding:12px 20px;">
              <span style="font-size:20px;font-weight:800;color:${DARK};letter-spacing:-0.5px;">📢 Announcement suggestion</span>
            </td>
          </tr></table>
        </td></tr>

        <tr><td style="background:#fff;border-radius:20px;padding:32px;box-shadow:0 4px 24px rgba(0,0,0,0.08);">
          <p style="margin:0 0 12px;font-size:13px;color:${MUTED};">From <strong style="color:${DARK};">[${escape(d.name)}]</strong></p>
          <div style="background:${YELLOW_BG};border-radius:12px;padding:16px;font-size:15px;line-height:1.6;color:${DARK};white-space:pre-wrap;">${escape(d.text)}</div>
          <p style="margin:20px 0 0;font-size:13px;color:${MUTED};">Open the Announcements tab on the board to publish or refuse it.</p>
        </td></tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

exports.onAnonSuggestionCreated = onDocumentCreated(
  { document: 'bbAnonAnnSuggestions/{docId}', region: REGION, secrets: [RESEND_API_KEY] },
  async (event) => {
    const d = event.data && event.data.data();
    if (!d || d.status !== 'pending') return;

    const resend = new Resend(RESEND_API_KEY.value());
    const { error } = await resend.emails.send({
      from:    FROM_ADDRESS,
      to:      FEEDBACK_TO,
      subject: `[Bipolar Anonymous] Announcement suggested by [${d.name || 'unknown'}]`,
      html:    suggestionEmailHtml(d),
      text:    `Announcement suggested by [${d.name || 'unknown'}]\n\n${d.text || ''}\n\nPublish or refuse it from the Announcements tab.`,
    });

    if (error) {
      console.error('[onAnonSuggestionCreated] Resend error:', JSON.stringify(error));
    }
  }
);

// ── Reports and SOS flags → email the team ───────────────────────────────────
// The 🚨 Report and 🆘 SOS buttons write to bbAnonReports, which no client can
// read. Until 2026-10-16 nothing else read it either, so a report or an SOS
// reached nobody. This emails the team the way the crisis bear does: what kind
// of flag, the reason a member picked, and the post (and comment) id with a
// link that opens the thread. Never the post text or anyone's moniker: email
// is not where a member's words should end up (privacy.html §6, Resend).
//
// 🚫 Block (type 'block', from 1.47 / web v445): a member blocked whoever
// wrote a post or reply. Their device hides that person at once; this tells
// the moderators which post or comment it came from so they can review what
// the blocked person wrote (App Store guideline 1.2, App Review 2026-11-24).
// The blocked moniker stays in the bbAnonReports doc (targetName), not the
// email, for the same reason as above.
const REPORT_REASONS = ['Unkind or rude', 'Misinformation', 'Spam', 'Other'];
const BOARD_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

/** Tell the team something is about to be hidden. True once the email has gone. */
async function sendHiddenEmail({ what, postId, comment, link, crisis }) {
  const resend = new Resend(RESEND_API_KEY.value());
  const mail = {
    from:    FROM_ADDRESS,
    to:      FEEDBACK_TO,
    subject: `[Bipolar Anonymous] ${crisis ? '🆘 Possible crisis in a hidden' : '⏸️ Hidden until you check it:'} ${what} (post ${postId})`,
    text:    (crisis ? `Please look now: something in it may be from someone in crisis.\n\n` : '')
           + `Three members reported this ${what}, so it is hidden from the board until you check it. `
           + `Its author sees "Waiting for a check" and nothing about reports.\n\n`
           + `Open it signed in as the admin, then choose Put back, or delete it.\n\n`
           + `Post: ${postId}\n`
           + (comment ? `Comment: ${comment}\n` : '')
           + `Moderate: ${link}\n`,
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { error } = await resend.emails.send(mail);
      if (!error) return true;
      console.error('[onAnonReportCreated] Resend error (hidden):', JSON.stringify(error));
    } catch (e) { console.error('[onAnonReportCreated] Resend error (hidden):', e && e.message); }
  }
  return false;
}

exports.onAnonReportCreated = onDocumentCreated(
  { document: 'bbAnonReports/{reportId}', region: REGION, secrets: [RESEND_API_KEY] },
  async (event) => {
    const r = event.data && event.data.data();
    if (!r) return;
    const isSos   = r.type === 'sos';
    const isBlock = r.type === 'block';
    const postId  = BOARD_ID_RE.test(String(r.postId || '')) ? String(r.postId) : '';
    const comment = BOARD_ID_RE.test(String(r.commentId || '')) ? String(r.commentId) : '';
    // Only the fixed reasons the sheet offers; anything else reads as Other.
    const reason  = isSos ? '' : isBlock ? 'Blocked by a member'
      : (REPORT_REASONS.includes(r.reason) ? r.reason : 'Other');
    const what    = comment ? 'comment' : (postId ? 'post' : 'member');
    const link    = postId
      ? `https://bipolaranonymous.app/anonymous.html?post=${encodeURIComponent(postId)}`
      : '';

    // Reported by several people: hidden until the admin looks (report-hide.js).
    // That email is outside the allowance below: nothing is hidden without it.
    const hidden = !isSos && !isBlock && await hideAfterReports({
      db,
      FieldValue: admin.firestore.FieldValue,
      sendMail: ({ crisis }) => sendHiddenEmail({ what, postId, comment, link, crisis }),
    }, { postId, commentId: comment, by: r.by, profile: r.profile })
      .catch((e) => { console.error('[onAnonReportCreated] hiding failed', e); return false; });

    // Its own email, a summary that some are waiting, or neither (stored only).
    // `by` and `profile` have done their job once this is decided, so they
    // aren't kept.
    const person = /^[0-9a-f]{64}$/.test(String(r.by || '')) ? String(r.by) : 'older';
    const limitRef = db.collection('bbAnonMailLimits').doc('reports');
    const { action, waiting } = await db.runTransaction(async (tx) => {
      const snap = await tx.get(limitRef);
      const d = decideReportMail(snap.exists ? snap.data() : undefined,
        { kind: isSos ? 'sos' : 'report', person }, Date.now());
      tx.set(limitRef, d.state);
      return { action: d.action, waiting: d.state.waiting };
    });
    if ('by' in r || 'profile' in r) {
      const drop = admin.firestore.FieldValue.delete();
      await event.data.ref.update({ by: drop, profile: drop }).catch(() => {});
    }
    if (hidden) {
      console.log(`[onAnonReportCreated] hidden until checked (${event.params.reportId})`);
      return;
    }
    if (action === 'none') {
      console.log(`[onAnonReportCreated] stored, no email (${event.params.reportId})`);
      return;
    }
    if (action === 'summary') {
      const resend = new Resend(RESEND_API_KEY.value());
      const { error } = await resend.emails.send({
        from:    FROM_ADDRESS,
        to:      FEEDBACK_TO,
        subject: `[Bipolar Anonymous] More reports than usual${isSos ? ', including an SOS flag' : ''}`,
        text:    `More reports, blocks or SOS flags are arriving than get an email each. ${waiting} today `
               + `had no email of their own so far. All of them are stored.\n\n`
               + `Please check the board: https://bipolaranonymous.app/anonymous.html\n`
               + `Every report: https://console.firebase.google.com/project/bipolarbear-app/firestore/data/bbAnonReports\n\n`
               + `The next summary comes in three hours at the earliest.\n`,
      });
      if (error) console.error('[onAnonReportCreated] Resend error (summary):', JSON.stringify(error));
      return;
    }

    const subject = isSos
      ? `[Bipolar Anonymous] 🆘 SOS flag${postId ? ` (post ${postId})` : ''}`
      : isBlock
        ? `[Bipolar Anonymous] 🚫 Member blocked from a ${what === 'comment' ? 'comment' : 'post'}${postId ? ` (post ${postId})` : ''}`
        : `[Bipolar Anonymous] 🚨 ${what === 'comment' ? 'Comment' : 'Post'} reported: ${reason}${postId ? ` (post ${postId})` : ''}`;
    const lines = [
      isSos
        ? `A member is worried about someone on the board and sent an SOS flag. Please check in on them.`
        : isBlock
          ? `A member blocked the author of a ${what} on the board, so that person's posts and comments are hidden for them. Please review what the blocked person wrote within 24 hours and remove it or ban them if it breaks the rules. Their moniker is in the report doc (targetName).`
          : `A member reported a ${what} on the board. Please review it within 24 hours.`,
      '',
      `Type: ${isSos ? 'SOS' : isBlock ? 'Block' : 'Report'}`,
    ];
    if (reason)  lines.push(`Reason: ${reason}`);
    lines.push(`Post: ${postId || 'not given (sent from an older app build)'}`);
    if (comment) lines.push(`Comment: ${comment}`);
    if (link)    lines.push(`Moderate: ${link}`);
    lines.push(`Report id: ${event.params.reportId}`);

    const resend = new Resend(RESEND_API_KEY.value());
    const { error } = await resend.emails.send({
      from:    FROM_ADDRESS,
      to:      FEEDBACK_TO,
      subject,
      text:    lines.join('\n') + '\n',
    });
    if (error) {
      console.error('[onAnonReportCreated] Resend error:', JSON.stringify(error));
      return;
    }
    console.log(`[onAnonReportCreated] emailed ${isSos ? 'sos' : isBlock ? 'block' : 'report'} (${event.params.reportId})`);
  }
);

// ── backfillUserCounts ───────────────────────────────────────────────────────
// One-shot (but safely repeatable) reconciliation of the two community
// counters with the accounts that already exist.
//
// `js/shared/user-count.js` counts incrementally: an account increments
// `counters/{userCount,anonUserCount}` the first time it opens the app, in the
// same transaction that writes its one-time "counted" flag. That is correct
// going forward but it starts from zero — everyone who joined before the
// feature shipped is missing from the total until they happen to come back,
// which for a dormant account may be never.
//
// The client cannot fix this itself: `userSettings/{uid}` and
// `anonProfiles/{hash}` are readable only by their owner, so nobody in a
// browser can enumerate them. This runs with the Admin SDK instead, counts
// every existing account once, writes each account's flag so the client never
// counts it a second time, and then sets both counters to the true totals.
//
// Call it signed in as the admin account, dry-run first:
//
//   const fn = firebase.app().functions('europe-west1')
//                .httpsCallable('backfillUserCounts');
//   (await fn({ apply: false })).data   // report only, writes nothing
//   (await fn({ apply: true  })).data   // write the flags and set the counters
//
// Idempotent: re-running recomputes the same totals and only flags accounts
// that are still unflagged. An account created *during* a run can have its own
// +1 overwritten by the final absolute set — vanishingly unlikely, and fixed
// by running it again.

/** The admin *account* — matches ADMIN_EMAIL in js/anonymous.js. */
const ADMIN_ACCOUNT_EMAIL = 'inbox@jamesmarkey.co.uk';
/** Documents per scan page, and writes per batch (Firestore's ceiling is 500). */
const BACKFILL_PAGE  = 400;
const BACKFILL_BATCH = 400;

/**
 * SHA-256 of an email, normalised exactly as `_anonEmailHash()` in
 * js/anonymous.js does it — the key `anonProfiles` is stored under.
 */
function anonEmailHash(email) {
  return crypto.createHash('sha256')
    .update(String(email).toLowerCase().trim())
    .digest('hex');
}

/** uid → email for every Firebase Auth account that has one. */
async function authEmailsByUid() {
  const map = new Map();
  let pageToken;
  do {
    const res = await admin.auth().listUsers(1000, pageToken);
    res.users.forEach((u) => { if (u.email) map.set(u.uid, u.email); });
    pageToken = res.pageToken;
  } while (pageToken);
  return map;
}

/** Walk a whole collection in id order, page by page, without holding it all. */
async function scanCollection(name, onDoc) {
  let cursor = null;
  for (;;) {
    let q = db.collection(name)
      .orderBy(admin.firestore.FieldPath.documentId())
      .limit(BACKFILL_PAGE);
    if (cursor) q = q.startAfter(cursor);
    const snap = await q.get();
    if (snap.empty) return;
    snap.forEach(onDoc);
    if (snap.size < BACKFILL_PAGE) return;
    cursor = snap.docs[snap.docs.length - 1];
  }
}

/** Merge `patch` into every ref, in batches. */
async function commitPatch(refs, patch) {
  for (let i = 0; i < refs.length; i += BACKFILL_BATCH) {
    const batch = db.batch();
    refs.slice(i, i + BACKFILL_BATCH).forEach((ref) => batch.set(ref, patch, { merge: true }));
    await batch.commit();
  }
}

/** Current value of a counter document, or null if it doesn't exist yet. */
async function counterValue(id) {
  const snap = await db.collection('counters').doc(id).get();
  const n = snap.exists ? snap.data().count : null;
  return typeof n === 'number' ? n : null;
}

exports.backfillUserCounts = onCall(
  { region: REGION, invoker: 'public', timeoutSeconds: 540, memory: '512MiB', secrets: [P.ANON_PROFILE_SECRET] },
  async (request) => {
    const caller = request.auth && request.auth.token && request.auth.token.email;
    if (!caller || String(caller).toLowerCase() !== ADMIN_ACCOUNT_EMAIL) {
      throw new HttpsError('permission-denied', 'Admin only.');
    }
    const apply = !!(request.data && request.data.apply === true);

    const emails = await authEmailsByUid();
    const secret = P.ANON_PROFILE_SECRET.value();
    // Old-style (sha256) profile ids of known addresses → their current id.
    const legacyToId = new Map();
    emails.forEach((e) => legacyToId.set(anonEmailHash(e), P.profileIdFor(e, secret)));

    // ── Bipolar Bear accounts ────────────────────────────────────────────────
    // One `userSettings/{uid}` document per account — the same thing the
    // client flags. A document whose Auth account is gone is leftover from a
    // deleted account: not a user, so not counted and not flagged.
    let bearTotal    = 0;
    let bearOrphans  = 0;
    const bearToFlag = [];

    // ── Bipolar Anonymous members ────────────────────────────────────────────
    // Keyed on sha256(email) like the client, from both entry paths: a
    // BipolarBear account carrying an anon profile, and a standalone
    // `anonProfiles/{hash}` document. The Set collapses anyone using both.
    const anonHashes  = new Set();
    const anonFlagged = new Set();

    await scanCollection('userSettings', (doc) => {
      const email = emails.get(doc.id);
      if (!email) { bearOrphans++; return; }
      bearTotal++;
      if (doc.get('userCounted') !== true) bearToFlag.push(doc.ref);
      const ap = doc.get('anonProfile');
      if (ap && ap.monika) anonHashes.add(P.profileIdFor(email, secret));
    });

    await scanCollection('anonProfiles', (doc) => {
      if (!doc.get('monika')) return;   // signed up but never picked a monika
      const id = legacyToId.get(doc.id) || doc.id;
      anonHashes.add(id);
      if (doc.get('counted') === true) anonFlagged.add(id);
    });

    const anonToFlag = Array.from(anonHashes)
      .filter((h) => !anonFlagged.has(h))
      .map((h) => db.collection('anonProfiles').doc(h));

    const report = {
      apply,
      bear: {
        total:          bearTotal,
        alreadyCounted: bearTotal - bearToFlag.length,
        toCount:        bearToFlag.length,
        orphaned:       bearOrphans,
        was:            await counterValue('userCount'),
      },
      anon: {
        total:          anonHashes.size,
        alreadyCounted: anonHashes.size - anonToFlag.length,
        toCount:        anonToFlag.length,
        was:            await counterValue('anonUserCount'),
      },
    };

    if (!apply) {
      console.log('[backfillUserCounts] dry run:', JSON.stringify(report));
      return Object.assign({ dryRun: true }, report);
    }

    // Flags first, totals last: an account that is already flagged when the
    // absolute set lands can never be counted twice afterwards. A flag written
    // for a member whose `anonProfiles` document doesn't exist yet creates it
    // holding nothing but `counted` — harmless, since every reader of that
    // document keys off `monika`.
    await commitPatch(bearToFlag, { userCounted: true });
    await commitPatch(anonToFlag, { counted: true });
    await db.collection('counters').doc('userCount')
      .set({ count: bearTotal }, { merge: true });
    await db.collection('counters').doc('anonUserCount')
      .set({ count: anonHashes.size }, { merge: true });

    console.log('[backfillUserCounts] applied:', JSON.stringify(report));
    return Object.assign({ dryRun: false }, report);
  }
);

// ── translateAnonTexts ───────────────────────────────────────────────────────
// On-demand translation for member-written text on the anonymous board (posts,
// daily topics, announcements and comments). The board is one community reading
// in ten languages, so a Portuguese post is unreadable to most of it — this
// translates it into whatever language the reader has the app set to, and the
// client keeps the original one tap away.
//
// Everything is translated on read, never on write: a post is stored once, in
// the language it was written in, and only the languages someone actually reads
// it in are ever paid for.
//
// Requires the **Cloud Translation API** to be enabled on the Firebase project
// (console → APIs & Services → Enable APIs → "Cloud Translation API") with
// billing active. Until it is, this returns `unavailable: true` and the client
// quietly leaves every post in the language it was written in — the board works
// exactly as it did before. See DOCS.md §2.15.

// The ten languages the app's UI is translated into (js/shared/i18n.js). A
// target outside that set is refused: no reader can have asked for it.
const TRANSLATE_TARGETS   = ['en', 'es', 'fr', 'de', 'it', 'pt', 'nl', 'pl', 'sv', 'zh'];
const TRANSLATE_MAX_ITEMS = 40;      // texts per call (about one screen of posts)
const TRANSLATE_MAX_CHARS = 2000;    // characters per text
const TRANSLATE_MAX_TOTAL = 16000;   // characters per call
// Per-caller daily budget. The shared cache means the board pays for each
// (text, language) pair once for everybody, so a genuine reader never comes
// near this; it is here so a scripted client can't run up a bill on a paid API.
const TRANSLATE_DAILY_CHARS = 120000;
const TRANSLATE_CACHE_COL   = 'bbAnonTranslations';
const TRANSLATE_USAGE_COL   = 'bbAnonTranslateUsage';
const TRANSLATE_API_URL     = 'https://translation.googleapis.com/language/translate/v2';

// Content-addressed cache id: same text + same target language → same document,
// so a translation is bought once and then read by everyone who needs it.
function translateCacheId(text, target) {
  return crypto.createHash('sha256').update(target + '\n' + text).digest('hex').slice(0, 40);
}

// The v2 API HTML-escapes a handful of characters even with format:'text'
// (most visibly apostrophes, which are everywhere in ordinary writing).
function decodeEntities(s) {
  return String(s)
    .replace(/&#(\d+);/g,         (_, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g,   '<')
    .replace(/&gt;/g,   '>')
    .replace(/&amp;/g,  '&');   // last, so &amp;lt; survives as &lt;
}

let _translateAuth = null;
function translateAuth() {
  if (!_translateAuth) {
    _translateAuth = new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/cloud-platform' });
  }
  return _translateAuth;
}

/**
 * Translate a batch of strings, auto-detecting each one's source language.
 * @returns {Promise<Array<{translatedText: string, detectedSourceLanguage: string}>>}
 */
async function callTranslateApi(texts, target) {
  const client = await translateAuth().getClient();
  const token  = await client.getAccessToken();
  const res = await fetch(TRANSLATE_API_URL, {
    method:  'POST',
    headers: {
      'Authorization': `Bearer ${token && token.token ? token.token : token}`,
      'Content-Type':  'application/json',
    },
    body: JSON.stringify({ q: texts, target, format: 'text' }),
  });
  if (!res.ok) {
    throw new Error(`Cloud Translation API ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
  const body = await res.json();
  return (body.data && body.data.translations) || [];
}

/**
 * Today's translated-character count for this caller, plus a writer for it.
 * Keyed by UTC day, so the budget resets at midnight with no scheduled sweep.
 */
async function translateBudget(uid) {
  const day  = new Date().toISOString().slice(0, 10);
  const ref  = db.collection(TRANSLATE_USAGE_COL).doc(uid);
  const snap = await ref.get();
  const d    = snap.exists ? snap.data() : {};
  const used = d.day === day && typeof d.chars === 'number' ? d.chars : 0;
  return {
    used,
    spend: (chars) => ref.set(
      { day, chars: used + chars, updatedAt: admin.firestore.FieldValue.serverTimestamp() },
      { merge: true },
    ).catch(() => {}),
  };
}

exports.translateAnonTexts = onCall(
  { region: REGION, invoker: 'public' },
  async (request) => {
    // Anonymous auth counts — every board reader has a session by the time they
    // can read a post (see _ensureAuthSession in js/anonymous.js). What this
    // rules out is a caller with no Firebase session at all.
    if (!request.auth || !request.auth.uid) {
      throw new HttpsError('unauthenticated', 'Sign-in required.');
    }
    const data   = request.data || {};
    const target = String(data.target || '').trim().toLowerCase();
    const texts  = Array.isArray(data.texts) ? data.texts : null;

    if (!TRANSLATE_TARGETS.includes(target)) {
      throw new HttpsError('invalid-argument', 'Unsupported target language.');
    }
    if (!texts || !texts.length) {
      throw new HttpsError('invalid-argument', 'texts must be a non-empty array.');
    }
    if (texts.length > TRANSLATE_MAX_ITEMS) {
      throw new HttpsError('invalid-argument', `At most ${TRANSLATE_MAX_ITEMS} texts per call.`);
    }

    // Normalise: anything that isn't a usable string becomes a null result in
    // the same position, so the client can zip the response onto its inputs.
    const clean = texts.map((t) => {
      const s = typeof t === 'string' ? t.trim() : '';
      return s && s.length <= TRANSLATE_MAX_CHARS ? s : null;
    });
    const totalChars = clean.reduce((n, s) => n + (s ? s.length : 0), 0);
    if (totalChars > TRANSLATE_MAX_TOTAL) {
      throw new HttpsError('invalid-argument', `At most ${TRANSLATE_MAX_TOTAL} characters per call.`);
    }

    const results = clean.map(() => null);

    // ── 1. Cache ────────────────────────────────────────────────────────────
    // One document per (text, target). Identical texts in the same batch share
    // a lookup, and the whole board shares the document.
    const unique = new Map();               // text → [result indexes]
    clean.forEach((s, i) => {
      if (!s) return;
      if (!unique.has(s)) unique.set(s, []);
      unique.get(s).push(i);
    });
    const uniqueTexts = Array.from(unique.keys());
    if (!uniqueTexts.length) return { results };

    const cacheRefs = uniqueTexts.map(
      (s) => db.collection(TRANSLATE_CACHE_COL).doc(translateCacheId(s, target)),
    );
    const cached = await db.getAll(...cacheRefs);

    const misses = [];                      // indexes into uniqueTexts
    cached.forEach((snap, i) => {
      const d = snap.exists ? (snap.data() || {}) : {};
      if (typeof d.out !== 'string') { misses.push(i); return; }
      const hit = { text: d.out, src: d.src || '', same: !!d.same };
      for (const idx of unique.get(uniqueTexts[i])) results[idx] = hit;
    });
    if (!misses.length) return { results, cached: true };

    // ── 2. Budget ───────────────────────────────────────────────────────────
    // Only cache misses are charged, so a reader scrolling a board everyone
    // else has already read spends nothing.
    const missChars = misses.reduce((n, i) => n + uniqueTexts[i].length, 0);
    const budget    = await translateBudget(request.auth.uid);
    if (budget.used + missChars > TRANSLATE_DAILY_CHARS) {
      console.warn(`[translateAnonTexts] daily budget reached for ${request.auth.uid}`);
      return { results, budgetReached: true };
    }

    // ── 3. Translate ────────────────────────────────────────────────────────
    let translations;
    try {
      translations = await callTranslateApi(misses.map((i) => uniqueTexts[i]), target);
    } catch (e) {
      // Most likely the API isn't enabled, or billing is off. Say so rather
      // than failing the call — the board reads fine untranslated.
      console.error('[translateAnonTexts] translation failed', e);
      return { results, unavailable: true };
    }
    await budget.spend(missChars);

    const writes = db.batch();
    misses.forEach((uIdx, n) => {
      const source = uniqueTexts[uIdx];
      const tr     = translations[n] || {};
      const out    = decodeEntities(tr.translatedText || source);
      const src    = String(tr.detectedSourceLanguage || '').toLowerCase();
      // Already in the reader's language (detected as the target, or came back
      // unchanged) → the client shows it as written, with no translation line.
      const same   = src === target || out === source;
      const entry  = { text: out, src, same };
      for (const idx of unique.get(source)) results[idx] = entry;
      writes.set(cacheRefs[uIdx], {
        out, src, same, target,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    });
    await writes.commit().catch((e) => console.warn('[translateAnonTexts] cache write failed', e));

    return { results };
  }
);

// ═══════════════════════════════════════════════════════════════════════════
// Board interactions: reactions, polls, the mood check-in
// ═══════════════════════════════════════════════════════════════════════════
// Written through callables (Admin SDK) rather than client writes, so none of
// them needs a Firestore rules change — clients already read post docs, which
// is where reaction counts and poll tallies live.
//
// Privacy follows likes: only totals are stored. Which posts you reacted to,
// and how you voted, stay in localStorage on your device. The mood check-in
// keeps one "this account checked in at <time>" marker so it counts once in 24
// hours — the marker holds no mood, and sweepAnonMoodSeen deletes it a day or
// two later. The totals are hourly (for the rolling 24-hour board), so in a
// quiet hour the marker's time and that hour's total could be matched by
// someone with database access; clients can read neither collection.

const REACTION_KINDS  = ['hug', 'same', 'strong'];
// The board check-in uses Bipolar Bear's own five moods (30 Sep 2026), so a
// journal entry can check in for its owner with no translation. The first
// release asked Low / Flat / Okay / Racing; a cached client may still send those,
// and today's totals may still hold them, so they fold into the nearest mood.
const MOOD_KINDS      = ['manic', 'elevated', 'stable', 'low', 'depressed'];
const MOOD_LEGACY     = { low: 'low', flat: 'stable', okay: 'stable', high: 'elevated' };
const MOOD_COL        = 'bbAnonMood';       // {day}: totals per mood
const MOOD_SEEN_COL   = 'bbAnonMoodSeen';   // {day}_{uid}: checked-in marker
// The bear checks in first each day with a random mood (stored as `bear` on the
// day's totals, never in the mood counts), so whoever checks in early on a quiet
// day isn't on their own. It's counted until the third real check-in, then
// quietly left out — the total stays at 3 rather than dropping (James, 2026-10-05).
const MOOD_BEAR_UNTIL = 3;
const BANNED_COL      = 'bbAnonBanned';     // doc id = lowercased monika
const POLL_MAX_OPTS   = 4;
const POLL_OPT_CHARS  = 60;
const POLL_TEXT_CHARS = 2000;   // the apps' TEXT_MAX (js/anonymous.js), 2026-11-24

function requireAuth(request) {
  if (!request.auth || !request.auth.uid) {
    throw new HttpsError('unauthenticated', 'Sign-in required.');
  }
}

// The board's day, in UK time — the community is UK-based, and a day that
// rolled over at 01:00 BST would split one evening across two totals.
function boardDay(date) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(date || new Date());
}

// ── Reactions ────────────────────────────────────────────────────────────────
// { postId, kind: 'hug'|'same'|'strong', delta: 1|-1 } → { count }
// The client dedupes (like it does for 💛); the server only keeps the total
// sane — never below zero, never on a deleted or missing post.
exports.reactAnonPost = onCall(
  { region: REGION, invoker: 'public' },
  async (request) => {
    requireAuth(request);
    const data   = request.data || {};
    const postId = String(data.postId || '');
    const kind   = String(data.kind || '');
    const delta  = data.delta === -1 ? -1 : 1;
    if (!postId || postId.includes('/') || !REACTION_KINDS.includes(kind)) {
      throw new HttpsError('invalid-argument', 'Bad reaction.');
    }
    const ref = db.collection(POSTS).doc(postId);
    const count = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists || snap.data().deleted) throw new HttpsError('not-found', 'Post not found.');
      const cur  = Number((snap.data().reactions || {})[kind]) || 0;
      const next = Math.max(0, cur + delta);
      tx.update(ref, { [`reactions.${kind}`]: next });
      return next;
    });
    return { count };
  }
);

// ── Polls ────────────────────────────────────────────────────────────────────
// createAnonPoll: the compose sheet's poll. Written here so the options are
// validated and the tallies start at zero; the rest of the post has the same
// shape (and the same trust) as a post the client writes itself.
exports.createAnonPoll = onCall(
  { region: REGION, invoker: 'public' },
  async (request) => {
    requireAuth(request);
    const d = request.data || {};
    const str = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
    const text    = str(d.text, POLL_TEXT_CHARS);
    const name    = str(d.name, 20);
    const options = (Array.isArray(d.options) ? d.options : [])
      .map((o) => str(o, POLL_OPT_CHARS)).filter(Boolean);
    if (!text || !name) throw new HttpsError('invalid-argument', 'A question and a name are needed.');
    if (options.length < 2 || options.length > POLL_MAX_OPTS) {
      throw new HttpsError('invalid-argument', `A poll needs 2–${POLL_MAX_OPTS} options.`);
    }
    if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) {
      throw new HttpsError('invalid-argument', 'Options must differ.');
    }
    // The admin posts under the shared "Bipolar Bear Admin" label (see
    // authorLabel in js/anonymous.js); trusted from the session (the rules'
    // isAdmin() test), not the client. `asMember` (the admin's "Post as a
    // member" switch) can only turn it off.
    const asAdmin = d.asMember !== true && await P.isBoardAdmin(request.auth);
    if (!asAdmin) {
      const banned = await db.collection(BANNED_COL).doc(name.toLowerCase()).get();
      if (banned.exists) throw new HttpsError('permission-denied', 'Posting is disabled for this member.');
    }

    const num = (v, dflt) => (Number.isFinite(Number(v)) ? Number(v) : dflt);
    const colour = (v) => (/^#[0-9a-f]{3,8}$/i.test(String(v || '')) ? String(v) : '');
    const ref = db.collection(POSTS).doc();
    const author = asAdmin ? P.adminLabel('post') : {
      name,
      streak:    num(d.streak, 1),
      initials:  str(d.initials, 2),
      grad1:     colour(d.grad1),
      grad2:     colour(d.grad2),
      med:       str(d.med, 60),
      stable:    num(d.stable, 0),
      joinedAt:  d.joinedAt ? str(d.joinedAt, 40) : null,
      // Owner stamp for self-delete / rename (firestore.rules) — not the uid,
      // which would tie the poll to the account (functions/privacy.js).
      owner:     P.ownerHash(request.auth.uid, `${POSTS}/${ref.id}`),
    };
    const batch = db.batch();
    batch.set(ref, {
      ...author,
      text,
      tab:       'general',
      isAdmin:   asAdmin,
      likes:     0,
      isSystem:  false,
      poll:      { options, votes: options.map(() => 0) },
      timestamp: admin.firestore.FieldValue.serverTimestamp(),
    });
    // An admin-label poll carries no owner: who wrote it is kept server-side.
    if (asAdmin) batch.set(P.adminAuthoredRef(ref.path), P.adminAuthoredDoc(ref.path, request.auth.uid));
    await batch.commit();
    return { id: ref.id };
  }
);

// ── Admin-label posts and replies ────────────────────────────────────────────
// adminAnonPost({ kind: 'post', text, tab, image?, imageAlt? }) → { id }
// adminAnonPost({ kind: 'comment', postId, text }) → { id }
// adminAnonPost({ kind: 'dropImage', postId }) → { ok }
// What the board admin posts as "Bipolar Bear Admin" (James, 2026-10-12). It
// used to be written from the device, so it carried the admin's owner stamp,
// made from the same uid as the stamps on their moniker's posts ("Post as a
// member"). Written here, it carries no owner and no uid; who wrote it is kept
// in the server-only bbAnonAdminAuthored (functions/privacy.js). The admin
// still deletes or moves it with their admin rights, like any post. A reply
// also bumps its post, as the client does for a member's reply.
const ADMIN_TEXT_CHARS = 10000;
// Announcements (only) may carry one picture (James, 2026-10-29). The device
// shrinks it to a JPEG (which also drops its location and camera data) and
// sends it here as base64 `image: { data, w, h }`. It is kept beside the post
// in bbAnonPostImages/{postId} as bytes, under Firestore's 1 MiB document
// cap, and the post gets `image: { w, h }` (and `imageAlt`) so the card can
// keep the picture's shape before it loads. No Cloud Storage bucket needed.
const POST_IMAGES     = 'bbAnonPostImages';
const ANN_IMAGE_BYTES = 900 * 1024;
const ANN_IMAGE_EDGE  = 4096;
function annImage(d) {
  if (d.image == null) return null;
  const img = d.image || {};
  const buf = Buffer.from(String(img.data || ''), 'base64');
  const w = Number(img.w), h = Number(img.h);
  const jpeg = buf.length > 3 && buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF;
  if (!jpeg || buf.length > ANN_IMAGE_BYTES
      || !Number.isInteger(w) || !Number.isInteger(h)
      || w < 1 || h < 1 || w > ANN_IMAGE_EDGE || h > ANN_IMAGE_EDGE) {
    throw new HttpsError('invalid-argument', 'That picture can\'t be used.');
  }
  const alt = String(d.imageAlt == null ? '' : d.imageAlt).trim().slice(0, 300);
  return { buf, meta: { w, h }, alt };
}
// A song on an admin post (James, 2026-11-26): a link to Spotify, Apple
// Music, YouTube or SoundCloud, never a hosted file (music copyright). The
// same parser as songLink in js/anonymous.js; keep the two in step. Only
// `audio: { url }` (the tidied link) is stored; the device builds the player.
function songLink(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch (_) { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.toLowerCase().replace(/^www\.|^m\./, '');
  const seg = u.pathname.split('/').filter(Boolean);
  const ID = /^[A-Za-z0-9_-]{6,64}$/;
  if (host === 'open.spotify.com') {
    const s2 = seg[0] && /^intl-/.test(seg[0]) ? seg.slice(1) : seg;
    if (['track', 'album', 'playlist', 'episode', 'show'].includes(s2[0]) && ID.test(s2[1] || '')) {
      return { service: 'Spotify', url: `https://open.spotify.com/${s2[0]}/${s2[1]}`,
               embed: `https://open.spotify.com/embed/${s2[0]}/${s2[1]}`, h: s2[0] === 'track' || s2[0] === 'episode' ? 152 : 352 };
    }
    return null;
  }
  if (host === 'music.apple.com') {
    if (/^[a-z]{2}$/.test(seg[0] || '') && ['album', 'playlist', 'song'].includes(seg[1]) && seg.length >= 3
        && seg.slice(2).every(x => /^[A-Za-z0-9._~%-]{1,120}$/.test(x))) {
      const i = u.searchParams.get('i');
      const q = i && /^\d{1,20}$/.test(i) ? '?i=' + i : '';
      const path = '/' + seg.join('/') + q;
      return { service: 'Apple Music', url: 'https://music.apple.com' + path,
               embed: 'https://embed.music.apple.com' + path, h: q || seg[1] === 'song' ? 175 : 450 };
    }
    return null;
  }
  let yt = '';
  if (host === 'youtu.be') yt = seg[0] || '';
  else if (host === 'youtube.com' || host === 'music.youtube.com') {
    if (seg[0] === 'watch') yt = u.searchParams.get('v') || '';
    else if (seg[0] === 'shorts' || seg[0] === 'embed' || seg[0] === 'live') yt = seg[1] || '';
  }
  if (yt) {
    if (!/^[A-Za-z0-9_-]{11}$/.test(yt)) return null;
    return { service: 'YouTube', url: 'https://www.youtube.com/watch?v=' + yt,
             embed: 'https://www.youtube-nocookie.com/embed/' + yt + '?playsinline=1&rel=0', h: 0 };
  }
  if (host === 'soundcloud.com' || host === 'on.soundcloud.com') {
    if (seg.length >= 1 && seg.length <= 3 && seg.every(x => /^[A-Za-z0-9_-]{1,100}$/.test(x))) {
      const url = `https://${host}/${seg.join('/')}`;
      return { service: 'SoundCloud', url,
               embed: 'https://w.soundcloud.com/player/?visual=false&show_comments=false&url=' + encodeURIComponent(url), h: 166 };
    }
  }
  return null;
}

exports.adminAnonPost = onCall(
  { region: REGION, invoker: 'public' },
  async (request) => {
    requireAuth(request);
    if (!(await P.isBoardAdmin(request.auth))) {
      throw new HttpsError('permission-denied', 'Only the board admin can post as Bipolar Bear Admin.');
    }
    const d = request.data || {};
    // A deleted announcement's picture goes with it (the board only marks the
    // post deleted, so the device asks for this afterwards).
    if (d.kind === 'dropImage') {
      const postId = String(d.postId || '');
      if (!postId || postId.includes('/')) throw new HttpsError('invalid-argument', 'Which post?');
      const snap = await db.collection(POSTS).doc(postId).get();
      if (snap.exists && !snap.data().deleted) throw new HttpsError('failed-precondition', 'The post is still up.');
      await db.collection(POST_IMAGES).doc(postId).delete();
      return { ok: true };
    }
    const text = String(d.text == null ? '' : d.text).trim();
    if (!text) throw new HttpsError('invalid-argument', 'Nothing to post.');
    if (text.length > ADMIN_TEXT_CHARS) throw new HttpsError('invalid-argument', 'Too long.');
    const uid = request.auth.uid;
    const now = admin.firestore.FieldValue.serverTimestamp();

    if (d.kind === 'comment') {
      const postId = String(d.postId || '');
      if (!postId || postId.includes('/')) throw new HttpsError('invalid-argument', 'Which post?');
      const postRef = db.collection(POSTS).doc(postId);
      const ref = postRef.collection('comments').doc();
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(postRef);
        if (!snap.exists || snap.data().deleted) throw new HttpsError('not-found', 'Post not found.');
        tx.set(ref, { ...P.adminLabel('comment'), text, isAdmin: true, timestamp: now });
        tx.update(postRef, { lastActivity: now, commentCount: admin.firestore.FieldValue.increment(1) });
        tx.set(P.adminAuthoredRef(ref.path), P.adminAuthoredDoc(ref.path, uid));
      });
      return { id: ref.id };
    }

    if (d.kind !== 'post') throw new HttpsError('invalid-argument', 'Post or comment?');
    const tab = String(d.tab || 'general');
    if (tab !== 'general' && tab !== 'announcements') throw new HttpsError('invalid-argument', 'No such tab.');
    const image = annImage(d);
    if (image && tab !== 'announcements') throw new HttpsError('invalid-argument', 'Only announcements carry a picture.');
    let audio = null;
    if (d.audio != null && d.audio !== '') {
      const song = songLink(d.audio);
      if (!song) throw new HttpsError('invalid-argument', 'That song link can\'t be used.');
      audio = { url: song.url };
    }
    const ref = db.collection(POSTS).doc();
    const batch = db.batch();
    batch.set(ref, {
      ...P.adminLabel('post'), text, tab, isAdmin: true, likes: 0, isSystem: false, timestamp: now,
      ...(image ? { image: image.meta, ...(image.alt ? { imageAlt: image.alt } : {}) } : {}),
      ...(audio ? { audio } : {}),
      // An announcement without 💛 ❤️‍🩹 or replies (2026-12-06); the rules hold it.
      ...(tab === 'announcements' && d.noReactions === true ? { reactionsOff: true } : {}),
      ...(tab === 'announcements' && d.noComments === true ? { commentsOff: true } : {}),
    });
    if (image) batch.set(db.collection(POST_IMAGES).doc(ref.id), { data: image.buf, createdAt: now });
    batch.set(P.adminAuthoredRef(ref.path), P.adminAuthoredDoc(ref.path, uid));
    await batch.commit();
    return { id: ref.id };
  }
);

// voteAnonPoll: { postId, option, from? } → { votes }. `from` is the option the
// device voted for before (changing your vote moves it); the device remembers
// its own vote, as with likes.
exports.voteAnonPoll = onCall(
  { region: REGION, invoker: 'public' },
  async (request) => {
    requireAuth(request);
    const data   = request.data || {};
    const postId = String(data.postId || '');
    const option = Number(data.option);
    const from   = data.from == null ? null : Number(data.from);
    if (!postId || postId.includes('/') || !Number.isInteger(option)) {
      throw new HttpsError('invalid-argument', 'Bad vote.');
    }
    const ref = db.collection(POSTS).doc(postId);
    const votes = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const poll = snap.exists && !snap.data().deleted ? snap.data().poll : null;
      if (!poll || !Array.isArray(poll.options)) throw new HttpsError('not-found', 'Poll not found.');
      const n = poll.options.length;
      if (option < 0 || option >= n) throw new HttpsError('invalid-argument', 'No such option.');
      const v = poll.options.map((_, i) => Math.max(0, Number((poll.votes || [])[i]) || 0));
      if (from !== null && Number.isInteger(from) && from >= 0 && from < n) {
        if (from === option) return v;
        v[from] = Math.max(0, v[from] - 1);
      }
      v[option] += 1;
      tx.update(ref, { 'poll.votes': v });
      return v;
    });
    return { votes };
  }
);

// ── Mood check-in (rolling 24 hours) ─────────────────────────────────────────
// { mood?, source? } → { day, at, counts, checkedIn, via, bear }. With no mood it
// just reads the totals (the board shows them once you've checked in).
// Since 2026-11-21 the board counts the LAST 24 HOURS rather than the UK day
// (James: "use the last 24 hours instead of resetting each day"), so it never
// empties at midnight. Totals are kept in hourly buckets (MOOD_COL, id
// moodHour()); the board adds up the current hour and the 23 before it. A check-
// in lasts 24 hours: one per account per 24 hours, and a second inside that is
// ignored rather than moved. The marker (MOOD_SEEN_COL, id r_<uid>) holds when
// you checked in, never the mood. source: 'journal' is Bipolar Bear checking in
// for a linked account after a journal entry is saved — the marker then says so,
// so the board can explain the tick.
// { mood, from } changes your check-in (James, 2026-11-03: tap another bear on
// the scale). As with poll votes, the device says what it picked before,
// because the marker doesn't know; `from` comes off that hour's total and
// `mood` goes on in the same hour, so the change doesn't extend its life.
// Capped at MOOD_MAX_CHANGES per check-in so it can't be used to drain a total.
// Answers moved: true when it did.
const MOOD_MAX_CHANGES  = 5;
const MOOD_WINDOW_HOURS = 24;
const HOUR_MS           = 60 * 60 * 1000;
// Hourly bucket id, in UTC so a clock change never folds two hours into one.
function moodHour(ms) { return 'h' + new Date(ms).toISOString().slice(0, 13); }
// The day the board switched to rolling totals. Check-ins made earlier that UK
// day sit in the old per-day doc (id = the day) with an old `<day>_<uid>`
// marker; they still count, and still block a second check-in, until that day
// ends, as they would have before. After it this reads nothing.
const MOOD_LEGACY_LAST_DAY = '2026-11-21';
exports.anonMoodCheckin = onCall(
  { region: REGION, invoker: 'public' },
  async (request) => {
    requireAuth(request);
    const raw  = request.data && request.data.mood != null ? String(request.data.mood) : null;
    let mood = raw === null ? null : (MOOD_KINDS.includes(raw) ? raw : (MOOD_LEGACY[raw] || ''));
    if (mood === '') throw new HttpsError('invalid-argument', 'Unknown mood.');
    const via      = request.data && request.data.source === 'journal' ? 'journal' : 'board';
    const rawFrom  = request.data && request.data.from != null ? String(request.data.from) : null;
    const from     = rawFrom !== null && MOOD_KINDS.includes(rawFrom) ? rawFrom : null;
    // A journal entry only answers for you if you turned that on (opt-in since
    // 2026-10-12). Enforced here so older app builds, which assumed it was on
    // unless switched off, follow the same rule: they get a read, not a check-in.
    if (via === 'journal' && mood !== null) {
      const us = await db.collection('userSettings').doc(request.auth.uid).get();
      if (!(us.exists && us.get('anonProfile.journalCheckin') === true)) mood = null;
    }
    const now      = Date.now();
    const day      = boardDay(new Date(now));
    const hourIds  = [];
    for (let i = MOOD_WINDOW_HOURS - 1; i >= 0; i--) hourIds.push(moodHour(now - i * HOUR_MS));
    const nowHour  = hourIds[hourIds.length - 1];
    const col      = db.collection(MOOD_COL);
    const seenRef  = db.collection(MOOD_SEEN_COL).doc(`r_${request.auth.uid}`);
    const legacyDay = day <= MOOD_LEGACY_LAST_DAY ? day : null;
    const out = await db.runTransaction(async (tx) => {
      const refs = hourIds.map((id) => col.doc(id));
      if (legacyDay) refs.push(col.doc(legacyDay), db.collection(MOOD_SEEN_COL).doc(`${legacyDay}_${request.auth.uid}`));
      const snaps = await tx.getAll(seenRef, ...refs);
      const seenSnap = snaps[0];
      const hourSnaps = snaps.slice(1, 1 + hourIds.length);
      const legacySnap = legacyDay ? snaps[1 + hourIds.length] : null;
      const legacySeen = legacyDay ? snaps[2 + hourIds.length] : null;
      // What each doc holds, folding the first release's moods into today's.
      const read = (snap) => {
        const doc = snap && snap.exists ? snap.data() : {};
        const c = {};
        MOOD_KINDS.forEach((k) => { c[k] = Number(doc[k] || 0); });
        Object.keys(MOOD_LEGACY).forEach((old) => {
          if (!MOOD_KINDS.includes(old)) c[MOOD_LEGACY[old]] += Number(doc[old] || 0);
        });
        return c;
      };
      const counts = {};
      MOOD_KINDS.forEach((k) => { counts[k] = 0; });
      const byId = {};
      hourSnaps.forEach((snap, i) => {
        const c = read(snap);
        byId[hourIds[i]] = snap.exists ? snap.data() : {};
        MOOD_KINDS.forEach((k) => { counts[k] += c[k]; });
      });
      if (legacySnap && legacySnap.exists) {
        const c = read(legacySnap);
        byId[legacyDay] = legacySnap.data();
        MOOD_KINDS.forEach((k) => { counts[k] += c[k]; });
      }
      // Your check-in, if it's still inside the window (or from earlier today
      // under the old per-day scheme).
      const seen = seenSnap.exists ? seenSnap.data() : null;
      const seenAt = seen ? Number(seen.at || 0) : 0;
      let mine = null;   // { ref id the check-in is counted in, data }
      if (seen && seenAt > now - MOOD_WINDOW_HOURS * HOUR_MS && hourIds.includes(seen.hour)) {
        mine = { id: seen.hour, data: seen, ref: seenRef, at: seenAt };
      } else if (legacySeen && legacySeen.exists) {
        mine = { id: legacyDay, data: legacySeen.data(), ref: legacySeen.ref, at: null };
      }
      let checkedIn = !!mine;
      let seenVia   = mine ? (mine.data.via || 'board') : null;
      let at        = mine ? mine.at : null;
      const writes  = {};   // doc id → fields
      const add = (id, fields) => { writes[id] = Object.assign(writes[id] || {}, fields); };
      let moved     = false;
      if (mood !== null && !checkedIn) {
        counts[mood] += 1;
        add(nowHour, { [mood]: admin.firestore.FieldValue.increment(1), hour: nowHour, at: admin.firestore.Timestamp.fromMillis(now - (now % HOUR_MS)) });
        tx.set(seenRef, { at: now, hour: nowHour, via, day });
        checkedIn = true;
        seenVia = via;
        at = now;
      } else if (mood !== null && checkedIn && via === 'board' && from && from !== mood
                 && Number(mine.data.changes || 0) < MOOD_MAX_CHANGES) {
        // Only what was really counted under `from` in that hour can come off it.
        const held = byId[mine.id] || {};
        if (Number(held[from] || 0) > 0) {
          counts[from] = Math.max(0, counts[from] - 1);
          add(mine.id, { [from]: admin.firestore.FieldValue.increment(-1) });
        }
        counts[mood] += 1;
        add(mine.id, { [mood]: admin.firestore.FieldValue.increment(1) });
        tx.set(mine.ref, { changes: admin.firestore.FieldValue.increment(1) }, { merge: true });
        moved = true;
      }
      // The bear: the newest one inside the window, else a fresh one in this
      // hour while there are fewer than MOOD_BEAR_UNTIL real check-ins.
      const real = MOOD_KINDS.reduce((n, k) => n + counts[k], 0);
      let bear = null;
      for (let i = hourIds.length - 1; i >= 0 && !bear; i--) {
        const b = (byId[hourIds[i]] || {}).bear;
        if (MOOD_KINDS.includes(b)) bear = b;
      }
      if (!bear && legacyDay && MOOD_KINDS.includes((byId[legacyDay] || {}).bear)) bear = byId[legacyDay].bear;
      if (real < MOOD_BEAR_UNTIL) {
        if (!bear) {
          bear = MOOD_KINDS[Math.floor(Math.random() * MOOD_KINDS.length)];
          add(nowHour, { bear, hour: nowHour, at: admin.firestore.Timestamp.fromMillis(now - (now % HOUR_MS)) });
        }
        counts[bear] += 1;
      } else {
        bear = null;
      }
      Object.keys(writes).forEach((id) => tx.set(col.doc(id), writes[id], { merge: true }));
      // `bear` lets the client drop it from its optimistic count at the same
      // moment the server does, so the third check-in doesn't flicker.
      return { counts, checkedIn, via: seenVia, bear, moved, at };
    });
    return { day, ...out };
  }
);

// Two small daily jobs. First, Today's topic (functions/daily-topic.js); it
// shares this schedule because Cloud Scheduler's free allowance is three jobs.
//
// The check-in markers are only needed for the 24 hours they last (each keeps
// the UK day it was made, so this clears it a day or two later).
exports.sweepAnonMoodSeen = onSchedule(
  { schedule: '30 3 * * *', timeZone: 'Europe/London', region: REGION },
  async () => {
    try {
      console.log('[dailyTopic]', JSON.stringify(await rotateDailyTopic(db, admin.firestore.FieldValue)));
    } catch (e) { console.error('[dailyTopic] failed', e); }
    // Who reported in the last hour is only needed for that hour.
    await db.collection('bbAnonMailLimits').doc('reports').update({ people: {} }).catch(() => {});
    const cutoff = boardDay(new Date(Date.now() - 2 * 24 * 60 * 60 * 1000));
    let removed = 0;
    for (;;) {
      const snap = await db.collection(MOOD_SEEN_COL).where('day', '<=', cutoff).limit(400).get();
      if (snap.empty) break;
      const batch = db.batch();
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      removed += snap.size;
      if (snap.size < 400) break;
    }
    console.log(`[sweepAnonMoodSeen] removed ${removed} markers up to ${cutoff}`);
  }
);

// ── Universal ID ─────────────────────────────────────────────────────────────
// The UNI·SIM sign-in in front of the Bipolar Bear account (2026-10-05). The
// client (js/shared/universal-id.js) signs in to Universal ID — Supabase Auth on
// the shared UNI·SIM project — and sends that session's access token here.
// `uidSignIn` checks it with Supabase and answers with a Firebase custom token
// for the Bipolar Bear account it belongs to. Everything underneath (Firestore,
// its rules, the journal's end-to-end encryption) is unchanged.
//
// The Supabase user id ↔ Firebase uid join lives ONLY here, in `uidLinks`
// (Cloud Functions only — the rules deny every client). Supabase is never told
// that the person uses Bipolar Bear.
//
// ⚠️ An existing Bipolar Bear account with the same email is NEVER handed over
// on the email alone: its personal details are stored unencrypted, and an
// address may have been registered by someone who never owned it. The person
// signs in with its old password once, and `uidLink` joins the two.
//
// Two-step verification (an authenticator set up on the UNI·SIM Hub) is
// enforced HERE: a session that has not passed it (aal1) is refused for any
// account with a verified factor, whatever the client did or skipped.
//
// Minting custom tokens needs the runtime service account to hold
// roles/iam.serviceAccountTokenCreator on itself (DOCS.md §2.17).

const SUPABASE_URL      = 'https://rygfxgalojojppxmhddo.supabase.co';
// The PUBLISHABLE anon key, the same one every suite web bundle ships.
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJ5Z2Z4Z2Fsb2pvanBweG1oZGRvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg3NTY4MjUsImV4cCI6MjA5NDMzMjgyNX0.hLy_vt9vY_rdPKF3nL32yAuMCD604E3CH5VM7D7CaNE';
const UID_LINKS         = 'uidLinks';
/** How recent the Bipolar Bear password sign-in behind `uidLink` must be. */
const LINK_PASSWORD_MAX_AGE_S = 15 * 60;

/**
 * The Universal ID user behind an access token, asked of Supabase itself (so a
 * revoked or signed-out session is refused). Only a real account with a
 * confirmed email passes.
 * @returns {Promise<{id: string, email: string}>}
 */
async function universalIdUser(token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 8192) {
    throw new HttpsError('invalid-argument', 'A Universal ID session is required.');
  }
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
    });
  } catch (e) {
    throw new HttpsError('unavailable', 'Universal ID could not be reached. Try again.');
  }
  if (res.status === 401 || res.status === 403) {
    throw new HttpsError('unauthenticated', 'Your Universal ID sign-in has ended. Sign in again.');
  }
  if (!res.ok) throw new HttpsError('unavailable', 'Universal ID could not be reached. Try again.');
  const u = await res.json();
  const email = String(u.email || '').trim().toLowerCase();
  if (!u.id || u.is_anonymous || !email || !(u.email_confirmed_at || u.confirmed_at)) {
    throw new HttpsError('failed-precondition', 'This Universal ID has no confirmed email address.');
  }
  // Two-step verification: an account with a verified authenticator must have
  // passed it (aal2). A code or a password alone is aal1. Supabase has just
  // checked this token's signature, so its claims can be read as they stand.
  const twoStep = (u.factors || []).some((f) => f && f.status === 'verified');
  if (twoStep && tokenClaims(token).aal !== 'aal2') {
    throw new HttpsError('failed-precondition', 'Two-step verification is needed.', { reason: 'two-step' });
  }
  return { id: String(u.id), email };
}

/** The payload of a JWT whose signature has already been checked elsewhere. */
function tokenClaims(token) {
  try { return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) || {}; }
  catch (e) { return {}; }
}

/** A Firebase user, or null when there is no such user. */
async function firebaseUserOrNull(lookup) {
  try { return await lookup(); }
  catch (e) { if (e.code === 'auth/user-not-found') return null; throw e; }
}

function hasPasswordSignIn(user) {
  return (user.providerData || []).some((p) => p.providerId === 'password');
}

function writeUidLink(supabaseId, firebaseUid, email, via) {
  return db.collection(UID_LINKS).doc(supabaseId).set({
    firebaseUid, email, via, linkedAt: admin.firestore.FieldValue.serverTimestamp(),
  });
}

/**
 * Keep the Firebase account's email in step with the Universal ID it is joined
 * to (Universal ID lets people change theirs), and marked verified — Supabase
 * proved it. The Firestore rules and the Bipolar Anonymous board read both.
 */
async function syncFirebaseEmail(fbUser, email) {
  try {
    if ((fbUser.email || '').toLowerCase() !== email) {
      await admin.auth().updateUser(fbUser.uid, { email, emailVerified: true });
    } else if (!fbUser.emailVerified) {
      await admin.auth().updateUser(fbUser.uid, { emailVerified: true });
    }
  } catch (e) {
    // Another Bipolar Bear account already has the new address: leave it be.
    if (e.code !== 'auth/email-already-exists') console.warn('[uidSignIn] email sync failed', e.code || e);
  }
}

// `create: false` (sent after Apple, Google or a passkey, 2026-10-19): when no
// Bipolar Bear account belongs to this Universal ID or its email, answer
// `{ status: 'new' }` and make nothing. The person is asked first, because a
// provider can hand over an address they never used here (Apple's private
// relay, another Gmail), and a silent new account would look like a lost
// journal. Callers that send nothing keep the old behaviour.
exports.uidSignIn = onCall(
  { region: REGION, invoker: 'public' },
  async (request) => {
    const person  = await universalIdUser(request.data && request.data.token);
    const allowCreate = !(request.data && request.data.create === false);
    const linkRef = db.collection(UID_LINKS).doc(person.id);

    // Twice at most: a parallel call can create the account between our look
    // and our create, and the second pass then finds it.
    for (let pass = 0; pass < 2; pass++) {
      const link = await linkRef.get();
      if (link.exists) {
        const fb = await firebaseUserOrNull(() => admin.auth().getUser(link.data().firebaseUid));
        if (fb) {
          await syncFirebaseEmail(fb, person.email);
          return { status: 'ok', customToken: await admin.auth().createCustomToken(fb.uid), created: false };
        }
        // The Bipolar Bear account was deleted since: start again below.
        await linkRef.delete();
      }

      const existing = await firebaseUserOrNull(() => admin.auth().getUserByEmail(person.email));
      if (existing) {
        if (hasPasswordSignIn(existing)) return { status: 'link', email: person.email };
        // No password to prove, so this function made it — but only adopt it
        // if no OTHER Universal ID is joined to it (someone who has since
        // changed their Universal ID email must not lose it to the address's
        // next owner).
        const others = await db.collection(UID_LINKS).where('firebaseUid', '==', existing.uid).limit(1).get();
        if (!others.empty) {
          throw new HttpsError('already-exists',
            'This email belongs to another Bipolar Bear account. Email bipolar@unisim.co.uk and we will sort it out.');
        }
        await writeUidLink(person.id, existing.uid, person.email, 'adopted');
        continue;
      }

      if (!allowCreate) {
        return { status: 'new', email: person.email, relay: /@privaterelay\.appleid\.com$/i.test(person.email) };
      }

      try {
        const created = await admin.auth().createUser({ email: person.email, emailVerified: true });
        await writeUidLink(person.id, created.uid, person.email, 'created');
        return { status: 'ok', customToken: await admin.auth().createCustomToken(created.uid), created: true };
      } catch (e) {
        if (e.code !== 'auth/email-already-exists') throw e;
      }
    }
    throw new HttpsError('aborted', 'Sign-in clashed with another attempt. Try again.');
  }
);

// Join the Bipolar Bear account signed in right now — by its password, moments
// ago — to the caller's Universal ID. Any other Universal ID joined to the same
// account is dropped: the password has just proved who owns it.
exports.uidLink = onCall(
  { region: REGION, invoker: 'public' },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', 'Sign in with your Bipolar Bear password first.');
    }
    const person = await universalIdUser(request.data && request.data.token);
    const claims = request.auth.token || {};
    const viaPassword = claims.firebase && claims.firebase.sign_in_provider === 'password';
    const ageS = Math.floor(Date.now() / 1000) - Number(claims.auth_time || 0);
    if (!viaPassword || ageS > LINK_PASSWORD_MAX_AGE_S) {
      throw new HttpsError('permission-denied', 'Sign in with your Bipolar Bear password first.');
    }
    const fb = await admin.auth().getUser(request.auth.uid);
    if ((fb.email || '').toLowerCase() !== person.email) {
      throw new HttpsError('permission-denied', 'This Bipolar Bear account has a different email address.');
    }
    const others = await db.collection(UID_LINKS).where('firebaseUid', '==', fb.uid).get();
    const batch = db.batch();
    others.docs.forEach((d) => { if (d.id !== person.id) batch.delete(d.ref); });
    await batch.commit();
    await writeUidLink(person.id, fb.uid, person.email, 'password');
    if (!fb.emailVerified) await admin.auth().updateUser(fb.uid, { emailVerified: true });
    return { status: 'ok' };
  }
);

// ── Journal: the Standard key (2026-10-06) ──────────────────────────────────
// A journal is encrypted on the device with a random data key. In PRIVATE mode
// (opt-in) that key is wrapped only with the person's journal password: end to
// end, nobody else can open it. In STANDARD mode (the default, James chose it)
// it is ALSO wrapped with this per-account key, so it opens on a new device
// with nothing extra to type, and a forgotten password loses nothing. The
// journal is still encrypted before it leaves the device and unreadable to
// anyone who gets at Firestore alone; what it does not stop is someone holding
// this secret AND the database. See DOCS.md §2.18.
//
// ⚠️ NEVER rotate or delete JOURNAL_KEY_SECRET: every Standard journal's key is
// wrapped with keys derived from it, and those journals become unreadable.
// A rotation would need every Standard account re-wrapped first.
const JOURNAL_KEY_SECRET = defineSecret('JOURNAL_KEY_SECRET');

exports.journalWrapKey = onCall(
  { region: REGION, invoker: 'public', secrets: [JOURNAL_KEY_SECRET] },
  async (request) => {
    if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
    const provider = request.auth.token && request.auth.token.firebase && request.auth.token.firebase.sign_in_provider;
    if (provider === 'anonymous') throw new HttpsError('permission-denied', 'Not for guest sessions.');
    const key = crypto.createHmac('sha256', JOURNAL_KEY_SECRET.value())
      .update(`bb-journal-wrap:v1:${request.auth.uid}`)
      .digest('base64');
    return { key, v: 1 };
  }
);
