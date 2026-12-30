/**
 * BipolarBear PWA service worker.
 *
 * Strategy: network-first with a cache fallback. Successful GETs are cached as
 * we see them so the app keeps working when the device drops offline. We
 * bypass Google/Firebase/CDN traffic entirely — Firestore handles its own
 * offline persistence and we don't want to fight it.
 *
 * Bump CACHE_NAME whenever a precached asset changes; old caches are deleted
 * on activate. Registered from every app page (js/index.js, js/journal.js,
 * js/survival-kit.js, js/anonymous.js); the cache is shared per-origin.
 *
 * @file service-worker.js
 */

// Bump this string to invalidate every client's cache. Format: <slug>-vN.
// v4: per-page CSS/JS were extracted to css/* and js/* in Phase 4 of the
//     2026-Q2 refactor — every old client must drop its v3 cache.
// v5: fix journal.js boot crash (setDefaultDate ran before #entryDate existed,
//     leaving logoCurrentIndex in TDZ → broke delete-all + easter egg).
// v6: move <script src="js/journal.js"> to end of <body> in journal.html so
//     all DOM nodes the script touches at top-level exist when it runs.
// v7: anonymous.html + js/anonymous.js — add Sign Out button for standalone
//     (email-code) users in the Monika settings overlay.
// v8: css/anonymous.css + js/anonymous.js — make Monika settings sheet
//     scrollable, hide duplicate "Discover BipolarBear" link on anon domain.
// v9: js/anonymous.js — hide Stability Counter on Monika sheet for
//     standalone (anon-direct) users; BB-app users only.
// v10: beta.html / css / js — remove WhatsApp group link.
// v11: js/anonymous.js — fix duplicate chat messages (initBoard handler
//     wiring is now one-time; Post button has an in-flight guard).
// v12: js/anonymous.js — _bbRestoreProfile falls back to
//     anonProfiles/{hash(email)} when userSettings has no anonProfile, so
//     a BB account whose email was already used standalone reuses the
//     existing monika instead of prompting for a new one.
// v13: add js/shared/brand-config.js + css/theme.css scaffolding (Phase 1
//     of the multi-variant refactor). Additive only — nothing consumes
//     them yet, but they are linked from every HTML page so must be in
//     the offline cache.
// v14: Phase 2 of the multi-variant refactor — sweep brand-coloured hex
//     literals in css/{index,journal,survival-kit,anonymous,beta}.css
//     onto the var(--brand-*) tokens defined in theme.css. Visually
//     identical, but every CSS-precached file changed so v13 caches
//     would still serve the old palette.
// v15: extend the same sweep to inline style="..." attributes in the
//     five page HTML files. Paint-blocking <style>body{...}</style>
//     blocks and <meta theme-color> values intentionally still use hex
//     literals (one can't see :root tokens at parse time, the other
//     isn't CSS).
// v16: complete the Phase 2 sweep across js/{index,journal,survival-kit,
//     anonymous}.js and fab.js. Brand hex literals in template-literal
//     style="..." strings, .style.X assignments, Object.assign({style,
//     background, color}), and confetti/toast colour arrays now resolve
//     via var(--brand-*). All five files still parse via `node --check`.
// v17: Phase 3a of the multi-variant refactor — add BB.storage helper to
//     brand-config.js and sweep the 19 'bbAnon{Posts,Monikas,Reports}'
//     Firestore collection literals onto BB_BRAND.collections.*. Runtime
//     behaviour identical (the resolved values match the old literals).
// v18: Phase 3b — sweep ~390 localStorage call sites across js/shared/{
//     debug,onboarding}.js, js/{index,journal,survival-kit,anonymous,
//     beta}.js, fab.js onto BB.storage. brand-config.js moved to first
//     in the shared-helpers script load so debug.js + onboarding.js can
//     read through BB.storage. sessionStorage and a small set of
//     mixed/dual-use array literals intentionally still use raw
//     localStorage (documented in commit notes); they don't block the
//     multi-variant goal because they don't hardcode the prefix
//     anywhere a future variant would need to override.
// v19: move _nukeGuestData / _confirmDeleteGuestData from js/index.js to
//     fab.js so the "🗑 Delete all guest data" button in the shared auth
//     modal works on /journal and /survival-kit too (was a silent no-op
//     because window._confirmDeleteGuestData was only defined on /).
// v21: brand-config.js gains BB_BRAND.bundle + BB.isAnonymousApp() so the
//     standalone Bipolar Anonymous app can detect itself when running
//     natively (where location.hostname is 'localhost' and the existing
//     domain check missed). js/anonymous.js sweeps onto the helper. The
//     precached brand-config.js content changed, so old clients must
//     drop their v20 cache.
// v23: js/anonymous.js — hide the "0" comment count on posts with no
//     comments yet (only the 💬 emoji shows; count appears once > 0).
// v24: v1.0 — fix stale signed-out home stats and the signed-in journal
//     redirect loop on native; show app version in the profile FAB popup
//     (window._APP_VERSION = '1.0'). Touches js/index.js, fab.js,
//     js/shared/brand-config.js, journal.html, survival-kit.html — every
//     old client must drop v23.
// v25: anonymous.html / css / js — surface app version (window._APP_VERSION)
//     in the About overlay footer, and drop the 52px top-padding floor on
//     .board-header so mobile Safari (where env(safe-area-inset-top) is 0)
//     no longer renders an empty yellow spacer above the board header. The
//     Capacitor shell + PWA standalone still get the inset because the rule
//     is now calc(16px + env(safe-area-inset-top)).
// v26: js/anonymous.js — stack the ADMIN chip on its own line beneath the
//     monika in the board header pill so the streak + birthday badges no
//     longer overflow off the right edge of the bar for admin accounts.
// v27: v1.1 — pull BipolarBear stability streak and account creation date
//     into the Anonymous board when signing in with a linked BB email.
// v28: js/index.js — unlock the settings/auth FAB the moment the onboarding
//     tutorial reaches step 12, instead of waiting for the user to dismiss
//     the "Tutorial Complete!" popup.
// v29: v1.2 — settings/auth FAB unlocks after first journal entry (not tutorial completion).
// v30: v1.2 — wire mood-form heading and view-entry label through i18n (was hardcoded English).
// v31: v1.2 — translate focused-mode wizard step titles, date phrases, and tracking field labels.
// v32: v1.2 — translate submit buttons, save-confirm modal, edit button states, draft status.
// v33: v1.2 — translate calendar entry rows and delete-field-confirm modal.
// v34: v1.2 — translate mood-info modal labels, Bipolar UK toggle, and mood-linking buttons.
// v35: v1.2 — translate missing-entries banner (with pluralization), calendar empty state, focused-mode preview chips.
// v36: v1.2 — fix syntax error in index.js (smart quotes in _WHATS_NEW_HEADLINES broke home page: hint, logo tap, profile button, anon link, survival kit nav).
// v37: security — escape Firestore-sourced gradient/streak/icon fields in anonymous-board renderers; 6-digit code boxes.
// v38: v1.3 — version bump for the security release; refresh precached brand-config.js (_APP_VERSION='1.3') and js/index.js (new _WHATS_NEW_HEADLINES entry).
// v39: Wiki feature Phase 1 — extract KNOWN_MEDS from survival-kit.js into shared js/shared/medications.js so the anonymous-board Wiki tab (forthcoming) and survival-kit read the same source.
// v40: Wiki feature Phase 2 — add 📖 Wiki tab + hidden wiki-section to anonymous.html; setTab in anonymous.js routes wiki tab (hides post list, hides compose FAB). i18n 'anon.board.wiki' added across 10 locales.
// v41: Wiki feature Phase 3 — populate wiki section with sub-section pills (Medications / Support Groups / Community Wisdom), renderers in anonymous.js, wiki CSS, and precache wiki JSON data.
// v42: Wiki feature Phase 4 — add 🔍 search FAB that toggles an inline search bar in the wiki tab (per-section substring filter); convert wiki strings to i18n keys (English populated, other locales fall back).
// v43: Wiki — add 🧠 Conditions pill with peer-friendly definitions of Bipolar I, Bipolar II, Cyclothymia, and Other Specified Bipolar (NOS). Single disclaimer at top, NHS link per card. i18n keys pillConditions + conditionsDisclaimer added to English.
// v44: Wiki — stack pill chips across two rows on mobile (<520px), and slowly rotate the row that doesn't contain the active pill when its content overflows the screen.
// v45: Wiki — add Rapid Cycling card to the Conditions section (course specifier, not a separate diagnosis).
// v46: Wiki — broaden the Conditions section with Mixed Features, Seasonal Pattern, Major Depressive Disorder, Anxiety Disorders, ADHD, BPD/EUPD, and Schizophrenia & Schizoaffective. Each card has an NHS info link.
// v47: Wiki — add 8 new sections: Therapies, Lifestyle, Warning Signs, Side Effects, Hospital, Workplace, Pregnancy, and Books & Films. New shared _renderWikiSimpleCards helper. i18n keys for pill labels + per-section disclaimers added to English locale.
// v48: Wiki — add For Loved Ones section (partners, family, carers): early signs, what to say, helping during mania / depression, hospital admissions, carer wellbeing, carer rights, and when to call for help.
// v49: Wiki — rebalance pill rows 7/6 (was 6/7). Hospital moves from row 1 to row 0 alongside the rest of the clinical group.
// v50: Wiki — drop the auto-marquee (broken in Firefox; conflicted with manual scroll). Both pill rows are now independently scrollable; CSS mask-image fades the edge that has more content; first wiki open per session triggers a one-time peek nudge so the user sees the rows can be swiped.
// v51: Mobile UX — `touch-action: manipulation` on anonymous/beta/privacy pages kills the 300ms double-tap-zoom delay; tapping a wiki pill now smooth-scrolls the pill to the left edge of its row to reveal more pills.
// v52: v1.4 — version bump for the Wiki release. Refreshes precached brand-config.js (_APP_VERSION='1.4') and js/index.js (new _WHATS_NEW_HEADLINES['1.4'] entry).
// v53: Wiki — each card now shows the source website (e.g. "NHS.uk", "Mind", "Bipolar UK") and an "AI summary" / "Direct quote" badge above the link button; link button text now reads "Read on {site} ↗".
// v54: Wiki Books & Films — each media card now reserves a 72×108 cover slot (book jacket / film poster) at images/wiki-media/<slug>.jpg. Missing files hide themselves so unfilled entries render the same as before.
// v55: add js/shared/version-check.js — fetches /version.json and shows a top banner when a newer release is available (web → refresh, native → open store). New <script> tag added to index/journal/survival-kit/anonymous.html. Also: index.html shows a "v1.4 · iOS" chip below the auth FAB (populated by BB.versionLabel()); four home-page badges (journal streak, survival progress, anon messages, anon streak) get blurred-text skeleton placeholders that reserve their layout row until js/index.js swaps in real values — kills the empty-to-populated layout jump on the home screen for signed-in / guest-PIN users. fab.js now delegates its version label to BB.versionLabel() (single source of truth). Old v54 caches must drop so the new shared script, HTML, CSS, and JS all land together.
// v56: survival-kit.html / .css / .js — add 6 quick-add medication chips (Lithium, Quetiapine, Lamotrigine, Sodium Valproate, Olanzapine, Aripiprazole) in the My Medications modal. Tapping a chip fills the name input and focuses the dosage field.
// v57: remove the beta landing page / web access gate — `/` now serves index.html directly (worker.js), and the inline + js beta-gate redirects are gone. Dropped beta.html, css/beta.css, js/beta.js from the precache. Also: fixed the broken social-share image (og:image now points at the new haloed bear via images/og-card.png instead of a 404'd favicons path), added a real 1200×630 share card, fixed site.webmanifest, and added robots.txt + sitemap.xml.
// v58: extend "deleted by admin" tombstone visibility from 1 hour to 24 hours on the anonymous board.
// v59: in-app confirmation popup before enabling notifications/health sync on native (consent gate that survives account deletion, since OS permission grants can't be revoked programmatically); journal settings version label now reads the canonical window._APP_VERSION instead of a hardcoded 1.2, so it stays in sync with the home page.
// v60: permission-prompt fixes (journal.js). Notifications no longer prompt at startup/during the tutorial — initNotifications() now uses the non-prompting checkPermissions() and only re-schedules if already granted, so the OS notification sheet is raised solely by the reminder/weekly toggles. Health-sync toggle now actually requests OS Health access at the moment it's enabled (it previously only set a flag, so users saw "Not yet authorised" and were never asked); auto-sync on mood/focused-mode steps is gated behind checkHealthPermissions so a Firestore-rehydrated flag after reinstall can't pop a surprise sheet from ordinary navigation. When iOS suppresses the Health sheet (stuck grant after reinstall), the toggle offers a deep-link to Apple Health settings. iOS health status label no longer over-promises "Authorised" (read grants are opaque on iOS) — Android wording unchanged.
// v61: add the public marketing/landing page — worker.js now serves
//      marketing.html at `/` (the web app moved to /index.html). Precache
//      marketing.html + css/marketing.css + js/marketing.js so the new
//      homepage works offline. Installed PWAs still open the app directly
//      (manifest start_url is now /index.html).
// v62: add the Bipolar Anonymous marketing page — worker.js now serves
//      marketing-anonymous.html at `/` on bipolaranonymous.app (the board
//      stays at /anonymous). Precache it; it reuses css/marketing.css +
//      js/marketing.js, already cached.
// v63: js/marketing.js — hold each showcase carousel on its hero screenshot
//      until it scrolls into view, instead of auto-advancing from page load.
// v64: drop the (yellow) Bipolar Anonymous screenshot from the Bipolar Bear
//      carousel on both marketing pages — it clashed with the orange section.
// v65: v1.5 — version bump for the permission-prompt / HealthKit-reinstall
//      fix. _APP_VERSION='1.5' (brand-config.js), version.json web=1.5
//      (app stays 1.4 until the native build ships), new _WHATS_NEW_HEADLINES
//      ['1.5'] entry in js/index.js.
// v66: re-version onto the unified scheme — display = "1." + build number
//      (zero-padded). The journal.js permission fix ships as build 9, so
//      _APP_VERSION='1.09', version.json web=1.09 (app stays 1.4 until the
//      native 1.09 / build 9 build is live). Native: MARKETING_VERSION 1.09,
//      CURRENT_PROJECT_VERSION 9 (iOS app+widget); versionName 1.09,
//      versionCode 9 (Android).
// v68: root routing fix — wrangler.json now sets assets.run_worker_first so
//      worker.js actually runs for `/` and serves marketing.html (previously
//      Cloudflare served index.html directly and the worker was bypassed).
//      Bumped to drop any stale runtime-cached `/` → app-shell entry so
//      returning visitors land on the marketing page.
// v69: marketing showcase carousels are now dressed as a phone — the viewport
//      is a dark device body (bezel + dynamic-island pill) with the screenshot
//      clipped to the rounded screen inside it (css/marketing.css +
//      js/marketing.js).
// v70: home screen is now Journal-only by default. Survival Kit / Bipolar
//      Anonymous AND the stat badges are opt-in — enabled from Profile →
//      Customise (flags flipped from "hide" opt-out to "enabled" opt-in:
//      bbSurvivalBtnEnabled / bbAnonBtnEnabled / bbHomeStatsEnabled + Firestore
//      homeSurvivalEnabled / homeAnonEnabled / homeStatsEnabled). Account delete
//      / full reset returns to Journal-only with stats off. Also: Android
//      hardware/swipe back on journal.html + survival-kit.html now returns to
//      the home screen instead of exiting the app (js/journal.js,
//      js/survival-kit.js); and the guest Profile → Account page is stripped to
//      just the delete/reset option (index.html + js/index.js). Refresh precache.
// v71: consolidate the home-screen auth FAB. index.html shipped its own
//      #authFabWrapper (pre-dock auth button) on top of fab.js's #bbAuthFab at
//      the SAME bottom-centre coordinates — two stacked buttons toggled by
//      bbFabsUnlocked, with index.js and fab.js setting the wrapper's display
//      to opposite values (a latent desync). Removed the wrapper; #bbAuthFab is
//      now the single auth/profile button, always visible (fab.js owns it).
//      index.js restyles it per auth state + dims it offline; version chip is a
//      standalone #bbHomeVersion. Touches index.html, js/index.js, fab.js.
// v72: rename the landing route /marketing → /welcome. marketing.html →
//      welcome.html, marketing-anonymous.html → welcome-anonymous.html,
//      css/marketing.css → css/welcome.css, js/marketing.js → js/welcome.js.
//      worker.js now serves the host-aware landing at both `/` and `/welcome`
//      (wrangler run_worker_first gains "/welcome"). Precache paths updated.
// v73: js/anonymous.js — fix comment threads for standalone (email-code)
//      users. Firestore rules require auth on the comments subcollection
//      while bbAnonPosts itself is open, so posting worked but threads
//      silently failed. The board now signs in anonymously
//      (_ensureAuthSession) before subscribing/sending; send failures keep
//      the typed text and show a hint instead of vanishing; listener errors
//      no longer masquerade as "No comments yet".
// v74: welcome carousels — hide the prev/next arrows while the hero
//      screenshot (slide 1) is showing; they fade in once the carousel
//      auto-advances. Touches js/welcome.js, css/welcome.css.
// v75: mood-meter bear shadow moved off filter:drop-shadow onto a
//      .mood-stage::after ellipse — iOS Safari painted the drop-shadow as a
//      grey rectangle behind the transparent PNG. Touches css/welcome.css.
// v76: home buttons vertically centred between the logo and the FAB dock;
//      home stats (streak/stability/survival progress) now paint instantly
//      from cache for returning users via an inline early-paint script;
//      welcome hero gains a faded bear backdrop on mobile. Touches
//      index.html, css/index.css, welcome.html, css/welcome.css.
// v77: stats-off users no longer see the skeleton placeholders blur-flash on
//      load — the early-paint script applies bb-hide-stats synchronously when
//      the Show-stats preference is off. Touches index.html.
// v78: App Store review fixes — the ☕ donation FAB is suppressed in the iOS
//      native shell (Guideline 3.1.1: external donation links must use IAP;
//      web + Android unchanged), and the health-sync UI now names Apple
//      Health / Health Connect explicitly instead of "your phone's health
//      app" (Guideline 2.5.1). Touches fab.js, journal.html, js/journal.js.
// v79: App Store hardening round 2 — anonymous board gains a per-user mute
//      (🙈 on each post, persisted in bbAnon_muted, managed from the About
//      sheet) to satisfy Apple UGC guideline 1.2's block-user requirement;
//      all user-facing "BETA" labels renamed "Experimental" (2.3.10 risk).
//      Touches anonymous.html, js/anonymous.js, journal.html, js/journal.js.
// v80: version bump to 1.11 (build 11) for the App Store resubmission —
//      _APP_VERSION in brand-config.js + what's-new headline in js/index.js.
// v81: home polish — logo now vertically centred between the page top and
//      the Mood Journal button (css/index.css auto margin) so the default
//      single-button home looks balanced; tutorial finale gains a blocking
//      "Create an account to customise your experience" hint pointing at the
//      profile FAB before the complete popup (js/index.js, one-shot via
//      bbAccountHintShown). Touches css/index.css, js/index.js, js/journal.js.
// v82: post-sign-up onboarding — creating an account now auto-opens the
//      profile popup (after the tutorial-complete toast, if any) with the
//      Survival / Anonymous customise toggles pulsing under a NEW pill
//      (cleared once both are enabled or after 3 views). New optional
//      _fabOnSignUp hook in fab.js. Touches fab.js, js/index.js,
//      css/index.css.
// v83: App Store 2.5.1 — surface the Apple Health (HealthKit) sync card at the
//      top of the journal Settings panel (was buried under Advanced), and
//      confirm iOS read access by probing real data ("Connected to Apple
//      Health"). Touches journal.html, js/journal.js.
// v84: v1.12 — build-12 version bump (_APP_VERSION 1.12). Touches
//      js/shared/brand-config.js.
// v85: i18n pass + home live-data fixes — mood labels (Manic/Elevated/Stable/
//      Low/Depressed) and focused-mode step options (energy, sleep quality,
//      medication, anxiety/stress/irritability, yes/no) now go through BB.t
//      (EN + FR complete); auth/account modal "Create an account" cluster
//      wired to i18n. Home: entry tick now paints synchronously from cache
//      (validated against today/yesterday so a stale day no longer sticks)
//      and the online reconcile no longer trusts a stale done:true. Touches
//      js/shared/i18n.js, js/journal.js, journal.html, fab.js, js/index.js,
//      index.html.
// v86: i18n pass round 2 (EN + FR) — wired the remaining hardcoded strings:
//      classic (non-focused) journal form (sleep quality, medication, more-
//      data question rows + yes/no/normal answers, notes), edit-entry mood +
//      medication dropdowns, focused-mode placeholders/buttons (notes,
//      intention, "More details", budget/goals "Set"/"Change", Over budget/
//      On track), the empty-entries state, and the fab.js feedback modal,
//      quick-note modal, FAB picker, account change-password/email modal +
//      its success/error messages. Touches js/shared/i18n.js, js/journal.js,
//      journal.html, fab.js.
// v87: i18n pass round 3 (EN + FR) — focused-mode step titles (anxiety/
//      stress/irritability/exercise/outside/alcohol/budget), the full edit-
//      entry modal (Date/Energy/Sleep/Notes labels, all 8 advanced group
//      labels + "Not recorded"/option values, Save Changes), the Missing
//      Entries modal, and the common confirm dialogs (select mood, discard
//      changes, delete-all-entries). Touches js/shared/i18n.js, js/journal.js,
//      journal.html.
// v88: v1.13 — build-13 version bump (_APP_VERSION 1.13). App Store Guideline
//      5.1.1(iv) fix: removed the cancelable in-app confirm() that sat before
//      the HealthKit / Health Connect permission request when enabling the
//      health-sync toggle. Flipping the toggle on now goes straight to the OS
//      permission sheet (the real consent gate) — no exit button between the
//      user's action and the request. Touches js/journal.js, brand-config.js.
// v89: Full EN/FR i18n pass (moods, focused-mode steps + titles, journal
//      labels, FAB strings, edit-entry modal, confirm dialogs, Missing Entries
//      modal). Home live-data fix. Touches js/shared/i18n.js, js/journal.js,
//      js/index.js, journal.html, fab.js.
// v90: Home anonymous visit-streak badge is now lapse-aware. The cached
//      Anon_streak didn't self-expire, so a broken streak kept painting on the
//      home page until the board recomputed it (the "2-day streak that wasn't"
//      bug). New BB.anonLiveStreak() validates against AnonVisitDate; index.html
//      early-paint + _updateStreakBadge() use it, and the home auth listener now
//      restores AnonVisitDate from Firestore. Touches js/shared/brand-config.js,
//      js/index.js, index.html.
// v91: Anonymous privacy sheet rewritten to be accurate — posts are plaintext
//      on Firestore, so the old "End-to-End Encrypted / Messages are encrypted"
//      claims were false. Now states posts are public, identity is hashed, and
//      data is encrypted in transit + at rest. Updated across all 10 languages
//      in js/shared/i18n.js + anonymous.html defaults. Also added an App Store
//      reviewer bypass (test@bipolarbear.app) to js/anonymous.js.
// v92: Sign-in is now optional everywhere — all features (customise journal +
//      home) work as a guest, and signing in only backs up/syncs data. The
//      home profile FAB opens the Profile modal for guests (was the sign-in
//      form), the journal dock FAB opens Settings for guests (was the sign-in
//      form) and Settings gained a guest-only "Sign in to back up" button, and
//      the tutorial-finale account hint is reframed around optional backup.
//      Touches js/index.js, js/journal.js, journal.html, js/shared/i18n.js.
// v93: v1.14 (build 14) release — version bump only, rolls up the v90–v92
//      web changes (lapse-aware anon streak, accurate privacy sheet,
//      optional sign-in) into a fresh App Store build.
// v94: Settings/profile tidy-up — drop the duplicate "Health data:" status
//      line from the top Apple Health sync card (it already shows in the
//      settings footer), and move the guest "Sign up / in" button below the
//      language picker in the home Profile modal to mirror the Settings menu.
//      Also fixes the journal open/close button rendering its raw i18n key
//      (duplicate journal.btn block in the en + fr locales). Touches
//      journal.html, index.html, js/shared/i18n.js.
// v95: Move the Apple Health (HealthKit) sync card off the top level of
//      Settings into the Advanced "Mobile Settings" panel, below the Daily
//      Mood Reminder. Touches journal.html.
// v96: Tutorial finale auto-enables the Survival Kit home button (only if the
//      flag was never set) when it points the user at the profile button, so
//      the Survival Kit is pre-selected in the Customise panel and visible on
//      the home screen once they close it. Touches js/index.js.
// v97: In-app changelog updated for v1.14 — added a "What's New" headline
//      (js/index.js) and a v1.14 block in the full Changelog modal
//      (journal.html) covering this release's user-facing changes.
// v98: Tutorial finale now also auto-enables the Bipolar Anonymous home
//      button alongside the Survival Kit (each only if its flag was never
//      set), so both are pre-selected in the Customise panel. Touches
//      js/index.js.
// v99: First journal visit after the tutorial shows a one-shot blocking hint
//      (index-finale style: dimmer + elevated FAB + label) pointing at the dock
//      Settings FAB. New i18n key journal.hint.settingsFab in all 10 locales.
//      Touches js/journal.js, js/shared/i18n.js, journal.html (changelog).
// v100: Spelling fix — user-facing "Monika" → "Moniker" (the correct English
//       word for a chosen handle) across all 10 locales + hardcoded HTML/JS
//       copy. Internal identifiers untouched (Firestore bbAnonMonikas,
//       localStorage Anon_monika, element ids, i18n key names, openMonikaSettings).
// v101: EN/FR language coverage pass — wired the remaining hardcoded English
//       strings on the Bipolar Anonymous board (anonymous.js: relative times,
//       button states, empty/error states, medication subtitles, status rows,
//       aria-labels) through BB.t, and fully internationalised the public
//       marketing landing pages (welcome.html, welcome-anonymous.html,
//       js/welcome.js — new lp.* namespace, data-no-lang-picker opt-out) and
//       the Survival Kit (survival-kit.html, js/survival-kit.js — new sk.*
//       namespace covering the mood scale, strategies, mind games, reading/
//       media, and dynamic modal titles/buttons). English + French added in
//       js/shared/i18n.js. Touches js/shared/i18n.js, js/anonymous.js,
//       welcome.html, welcome-anonymous.html, js/welcome.js, survival-kit.html,
//       js/survival-kit.js.
// v103: Bipolar Anonymous App Store compliance — in-app account deletion
//       (guideline 5.1.1) plus a signup terms-acceptance gate, a zero-tolerance
//       Community Guidelines & Terms overlay, and an in-app contact (guideline
//       1.2) in anonymous.html / js/anonymous.js; a mobile top-bar overflow fix
//       (css/anonymous.css); and the contact email switched to
//       bipolar@unisim.co.uk (privacy.html + anonymous board).
// v104: Daily discussion topic on the Anonymous board — a rotating inline
//       prompt post (data/daily-topics.json, js/anonymous.js, css/anonymous.css)
//       that advances only after the board sees activity.
// v105: Guest data-loss fix — guest-entered data (medications, daily goals,
//       budget, coping strategies, mood definitions, memories, reminders,
//       commitments, gratitude) lived only in localStorage; creating an account
//       never uploaded it, so it vanished when localStorage was cleared
//       (reinstall, eviction, new device). New shared helper
//       js/shared/guest-data.js (BB.claimGuestData) backs guest data up to
//       userSettings on sign-in/sign-up when the account has none yet —
//       idempotent + non-destructive. Wired into the auth listeners on
//       index.html, journal.html, survival-kit.html (js/index.js, js/journal.js,
//       js/survival-kit.js) + precached in STATIC_ASSETS.
// v106: Duplicate "Today's topic" fix — the capped (60-doc, unordered) feed
//       listener could drop the live topic from its snapshot, so the rotation
//       saw no current topic and re-bootstrapped a second one under a new day's
//       doc id without deleting the first (two identical topic threads). The
//       rotation now reads topics via a direct isTopic== query (immune to the
//       cap), sweeps every topic but one, and a render-side dedupeTopics guard
//       only ever shows the newest. js/anonymous.js.
// v107: Anonymous board UGC hardening (Apple guideline 1.2) — adds a
//       client-side content filter (slur/explicit-language blocklist that
//       rejects posts + comments before they reach Firestore; crisis language
//       and UK slang deliberately not blocked) and an admin "ban user"
//       mechanism (new bbAnonBanned collection + 🚫 button) that hides the
//       user's content everywhere and blocks them from posting. Touches
//       js/anonymous.js, js/shared/brand-config.js, anonymous.html.
// v108: iPad full-screen fix — on a real device (esp. iPad, ≈1024px wide) the
//       ≥920px desktop device-frame mockup was rendering inside the native
//       app, so the live iPad app — and its App Store screenshots — looked
//       like a marketing mockup on a grey backdrop rather than the app in use
//       (App Store screenshot rejection). js/shared/platform.js now tags <html>
//       with .is-native, and css/{index,journal,survival-kit}.css suppress the
//       frame for native builds (full-bleed brand background, centred column).
//       fab.js docks the FAB to the viewport on native. Web desktop keeps the
//       framed mockup. Touches platform.js, fab.js, index/journal/survival-kit CSS.
// v109: Anonymous board — guarantee a single "Today's topic" card. The render-side
//       dedupe now lives inside renderPosts (the one choke point every render funnels
//       through) instead of only assembleGeneralPosts, so the optimistic-compose path
//       can no longer bypass it and surface duplicate topic cards. That path also now
//       routes through assembleGeneralPosts so it keeps the greeting/seed cards.
// v110: Anonymous board — daily topics are now archived, not deleted, when they
//       rotate: an outgoing topic that got a reply is demoted in place to an
//       ordinary BipolarBear post (same doc id, so its reply thread carries over)
//       instead of being swept away; empty topics are still removed. Rotation
//       also now requires a reply on the current topic — a topic with no
//       responses stays up until it gets one, then rotates on the next UTC day.
// v111: Nunito ships as the app-wide font (css/fonts.css + fonts/*.woff2,
//       matching the App Store artwork), and the journal form's synced
//       steps (sleep, energy) get the mockup treatment: big emoji, large
//       value readout, "Synced from Apple/Android Health" badge, and a
//       full-screen focused-mode layout with a slider-wheel option picker.
// v112: Anonymous board — the two example (seed) posts at the foot of the General
//       feed now rotate through a pool every 7 days (the same window real posts
//       age out on), and a footer note tells users "Posts and replies here
//       automatically disappear after 7 days". Retention/rotation/footer all read
//       one shared POST_RETENTION_DAYS constant.
// v113: Focused mode spinner polish — wheels are always swipeable (edge padding
//       computed per wheel so the first/last pill can centre, even when all
//       pills fit on screen), a dial arrow + outline ring frame the centred
//       pill with a light haptic tick per slot change, ghost previews show the
//       emoji at full visibility inside the dashed ring, hero/pill icons get a
//       gentle looping bob, and the medication step moves "Manage medications"
//       below the wheel to the bottom of the page.
// v114: Focused mode — sleep is asked before energy (step order + full-form
//       section order + review-list order), ← / → cycle the spinner on
//       desktop, and sparks fly off the hero emoji (the active centre item).
// v115: Fix — the home-page PIN lock init ran while the document was still
//       parsing (js/index.js sits above the #guestPinOverlay markup), so for
//       a locked guest it threw, the unlock overlay never appeared, and
//       journal.html's PIN gate bounced every Mood Journal tap straight back
//       to the home screen. PIN lock + dimmer wiring now defer to
//       DOMContentLoaded.
// v116: Focused mode — sleep-quality step joins the spinner-wheel design,
//       sleep long-press only fires on the centred pill, icon-specific hero
//       effects (zzz / rocket exhaust / rain / money / tear / halo), iOS
//       wheel swipe fixes (touch-action pan-x + snap released around
//       programmatic centring), blocking tutorial hints scroll their target
//       into view, and the exited view gains a delete-draft bin + a
//       "Show more" collapsible over the rest of the landing screen (with
//       the nav header forced visible).
// v117: Focused mode — the form background now follows the wheel: spinning to
//       a slot washes the card in a pale tint of that slot's colour (e.g. 6-7h
//       sleep → pale orange), falling back to the mood-based default per step.
//       Also fixes the 2-option medication wheel refusing to swipe on iOS
//       Safari — its scroll range was too small for scroll-snap:mandatory, so
//       short wheels now get momentum padding + proximity snapping.
// v118: Focused mode fixes for v117 regressions on iOS —
//       (1) the wheel background wash used CSS color-mix(), which older iOS
//       Safari silently drops, so the tint never showed; it is now computed in
//       JS as a plain rgb() value (resolves hex + var(--brand-*) alike).
//       (2) the medication wheel's proximity snapping let it rest between
//       slots, spilling a pill off the screen edge ("not contained"); short
//       wheels keep MANDATORY snapping now (a pill always settles centred) and
//       get generous ~300px momentum room so the swipe still works.
// v119: Focused mode — the v118 momentum padding pushed the short-wheel pill
//       off-centre (no longer under the dial arrow). Reverted to exact
//       centring, and instead of fighting iOS scroll-snap on a 2–3 pill wheel,
//       a horizontal swipe on a short wheel now steps to the adjacent pill
//       programmatically (same path as the ← / → keys) — reliable on iOS and
//       always lands centred.
// v120: Focused mode — motion-sensitivity compromise. Under
//       prefers-reduced-motion the big travelling particle effects (sparks,
//       pill bob, drifting zzz/flame/rain/money/tear auras) stay suppressed,
//       but the gentle in-place idle motion (hero float + stable-bear halo
//       glow) is now allowed through so the form still feels alive.
// v121: Focused mode — small "Reduced motion" badge in the card header that
//       appears only when the device has Reduce Motion enabled (revealed
//       purely by the prefers-reduced-motion media query), so it's clear why
//       the animations are held back.
// v122: Anonymous board — fix the "stuck on Loading posts…" boot hang when the
//       Firebase SDK is blocked or slow (ad blockers, offline first paint,
//       restricted networks). The 2.5s fallback boot referenced
//       _anonInitialBoot, which was scoped inside initFirebase(), so the
//       fallback threw a ReferenceError instead of booting the board. The flag
//       now lives at file scope in js/anonymous.js.
// v123: Focused mode — (1) short wheels (medication) now swipe reliably: native
//       scroll is disabled and a horizontal drag steps to the adjacent pill
//       programmatically (iOS scroll-snap could never flick a 2-pill wheel).
//       (2) a unique aura per mood + per energy/sleep/quality emoji when it's
//       the active choice (elevated ▴rise, 💀 ghost, 🪫 drain, ⚡ zap, 🔋 charge,
//       😫 sweat, 😕 sigh, 😊 bliss, 😐 meh — plus the existing zzz/flame/rain/
//       money/tear/halo). (3) the exited-view "Show more" toggle is hidden
//       during the tutorial, when there's nothing more to reveal.
// v124: Focused mode — medication (short) wheel actually spins everywhere.
//       The v123 stepper left scroll-snap:x mandatory armed, and on iOS the
//       snap re-targets the programmatic smooth scroll back to the pill it
//       started on — the wheel looked frozen; snapping is now off for good on
//       short wheels and movement is a rAF scrollLeft animation. Desktop was
//       worse off: overflow:hidden killed native scrolling but the drag
//       handler was touch-only, so a mouse couldn't spin the wheel at all —
//       mouse drag and trackpad/mouse-wheel scrolling now step between pills.
// v125: Release 1.17 (build 17) — version bump across web _APP_VERSION,
//       version.json web channel, iOS (app + widget) and Android, plus the
//       1.17 What's-New headline and changelog entries. Also: medication
//       wheel — third (and root-cause) iOS swipe fix. The stylesheet's
//       touch-action:pan-x let WebKit claim horizontal drags as native pans,
//       but the short wheel has no native scroll (overflow:hidden), so iOS
//       swallowed the gesture before the JS stepper's threshold tripped —
//       invisible in Chromium touch emulation, which is why v123/v124 passed
//       verification but failed on-device. Short wheels now force
//       touch-action:pan-y (wheel + pills), plus a touchend fallback catches
//       sub-26px flicks. The med list also moved from the top of the step to
//       directly above "Manage medications".
// v126: Release 1.18 (build 18) — version bump across web _APP_VERSION,
//       version.json web channel, iOS (app + widget) and Android, plus the
//       1.18 What's-New headline and changelog entries. Focused mode fixes:
//       (1) Medication (and sleep-quality) short-wheel swipe — FOURTH attempt,
//       and this time it stops fighting WebKit. The prior three suppressed
//       native scrolling (overflow:hidden) and drove a JS stepper via
//       touch-action + a rAF animation; all passed in Chromium and failed
//       on-device because WebKit arbitrates the gesture differently (and a
//       backgrounded WebView starves rAF). Short wheels now scroll NATIVELY,
//       identical to the long mood/energy wheels that already work on-device
//       (overflow-x:auto, touch-action:pan-x) — only CSS mandatory snap (which
//       snaps a short-track flick straight back) is swapped for a JS
//       snap-to-nearest on scroll-settle. (2) First journal step no longer
//       opens with a large empty gap between the top bar and the question —
//       on the fresh first step (summary bar hidden) the flexible header
//       spacer is collapsed so the header sits under the nav.
// v127: Release 1.19 (build 19) — medication/sleep-quality wheel swipe, FIFTH
//       attempt, and the simplest yet: stop treating short wheels as special at
//       all. v126 still ran a bespoke path (JS snap-to-nearest); it kept failing
//       on-device. The 5-pill mood/energy wheels have always worked because they
//       use plain native scroll + CSS scroll-snap and nothing else. So the whole
//       short-wheel branch is deleted — medication (2) and sleep-quality (3) now
//       run that identical path. The only reason a 2–3 pill row misbehaved is
//       it's too narrow for iOS to treat as a scroll surface (a flick snaps
//       straight back), so short wheels get a big invisible runway of edge
//       padding (~55% of the wheel width each side); with mandatory snap you
//       can never rest on the runway, so it acts like blank cards to swipe from,
//       blocked at the two ends. Version bump across web _APP_VERSION,
//       version.json web channel, iOS (app+widget) + Android, plus 1.19
//       What's-New + changelog.
// v128: Release 1.20 (build 20) — medication/sleep-quality wheel swipe, SIXTH
//       attempt, per the user's own plan: don't approximate a working wheel,
//       BUILD one. The 5-pill mood/energy wheels always worked on-device; the
//       2–3 pill wheels never did, through five attempts (JS steppers, JS
//       settle, native scroll, runway padding). So medication and sleep-quality
//       are now literally 5-pill wheels, wired to real answers with duplicates:
//       medication = [Not taken, Not taken, (blank), Taken, Taken] (blank centre
//       is a neutral, non-committable start); sleep-quality = [Bad, Bad, OK,
//       Good, Good]. Identical DOM + native-scroll + CSS-snap to the working
//       wheels, so behaviour must match. New .fm-wheel-blank CSS = an invisible
//       non-selectable spacer slot. Version bump across web _APP_VERSION,
//       version.json web channel, iOS (app+widget) + Android, plus 1.20
//       What's-New + changelog.
// v129: Release 1.21 (build 21) — medication step gains a third answer,
//       "🤷 Unsure", as the neutral centre slot of the 5-pill wheel (was an
//       invisible blank). It's a real saved value: displayed honestly as
//       Unsure everywhere it appears (focused review + summary chips, calendar
//       chips, stat detail, calendar row label, PDF/CSV export, the regular
//       form buttons + edit-entry <select>), and counts as NOT taken for the
//       medication adherence % and the med streak (per user's choice — all the
//       adherence checks already gate on === 'taken', so Unsure is excluded
//       automatically). New i18n key journal.med.unsure (English; other locales
//       fall back to it). Warning-sign mood scoring still fires only on a
//       definite 'not-taken', not 'unsure'. Version bump across web
//       _APP_VERSION, version.json web channel, iOS (app+widget) + Android,
//       plus 1.21 What's-New + changelog.
// v130: Anonymous board — comments inside a thread now carry the same
//       moderation controls the feed posts do (report / mute / SOS, admin
//       delete + ban, self-remove your own comment). Previously replies had no
//       controls at all. js/anonymous.js + css/anonymous.css touched.
// v131: Focused mode — medication + sleep-quality wheels hide their duplicate
//       outer answers. The 5-pill scroll surface stays (iOS needs it) but the
//       two outer copies render as invisible runway, so only the three distinct
//       answers show. js/journal.js + css/journal.css touched. (Web-only interim
//       deploy; folded into the v1.22 store release below.)
// v132: Release 1.22 (build 22) — ships the v131 focused-mode wheel change to
//       the App Store / Play Store. Version bump across web _APP_VERSION, iOS
//       (app+widget) + Android, plus 1.22 What's-New + changelog.
// v133: Focused mode — block the medication/sleep-quality wheels from settling
//       on the hidden runway slots (scroll-snap-align:none on .fm-wheel-runway),
//       so a flick can only come to rest on the three real answers. Folded into
//       the still-unreleased build 22 (asset-only fix; no version bump).
//       css/journal.css touched.
// v134: Release 1.23 (build 23) — version-only rebump of the main app to match
//       the Bipolar Anonymous app (which went to 1.23/23 for an Android
//       launcher-icon hotfix). No new main-app content vs the unreleased 1.22;
//       the focused-mode wheel change now ships as 1.23. Bump across web
//       _APP_VERSION, iOS (app+widget) + Android; What's-New + changelog relabel
//       1.22 -> 1.23 (the store builds never shipped as 1.22).
// v135: Focused mode — collapse the dead space above the "Additional tracking"
//       (more_data) step. It has no hero, so the flexible header spacer floated
//       the heading down over a ~165px gap; a new .fm-flat-top class collapses
//       the spacer (like the fresh-first step) so the heading rides up under the
//       summary chips. Folded into the still-unreleased build 23 (asset-only fix;
//       no version bump). js/journal.js + css/journal.css touched.
// v136: Bipolar Anonymous gains iPad support. css/anonymous.css: gate the
//       #iphone-frame device-mockup on <html>.is-native so native iPad renders
//       full-screen (centred 620px column) instead of a fake iPhone on grey —
//       the same mockup trap that got the main app's iPad screenshots rejected.
//       (Originally bumped to 1.24 in lockstep, then re-pinned to 1.23 — see v137.)
// v137: Ship the iPad support as part of 1.23 / build 23 (NOT 1.24) — the user
//       had already uploaded the other 1.23 builds and the anon app had no
//       upload since the rejected build 22, so the icon-fix + iPad ship together
//       as one clean 1.23/23 anon build. Reverted _APP_VERSION 1.24 -> 1.23, iOS
//       (app+widget) + Android build 24 -> 23 in both native repos, and the
//       What's-New + changelog relabel back to 1.23.
// v138: anonymous.html — add a "Post actions" box to the ℹ️ About screen
//       explaining every post action button (💛 Like, 💬 Comment, 🆘 SOS,
//       🚨 Report, 🙈 Mute, 🗑️ Remove), plus a "Moderators only" sub-section
//       for the admin buttons (📌 Pin, 🗑️ Delete, 🚫 Ban).
// v139: Three UI tweaks — (1) focused-mode medication wheel defaults to
//       'Taken' instead of 'Unsure'; (2) the Bipolar Anonymous board header
//       drops its 'Anonymous / BipolarBear' wordmark to just the logo icon
//       when the identity pill (moniker, streaks, birthday) needs the room;
//       (3) the home page shows a 'posted today' tick next to Bipolar
//       Anonymous when you've posted or commented on the board today.
//       index.html + js/index.js + js/anonymous.js + js/journal.js +
//       css/anonymous.css touched. (Web-only interim deploy; no version bump.)
// v140: Release 1.24 (build 24) — ships the interim web-only work since 1.23 as
//       a store build. Bundles: (1) admin authors are masked as 'Bipolar Bear
//       Admin' on the Anonymous board (js/anonymous.js — this was a prior
//       web-only deploy that never got its own SW note); (2) the v138 "Post
//       actions" About-screen guide box; (3) the v139 trio (med wheel defaults
//       to 'Taken', anon header wordmark drop, home 'posted today' tick).
//       Version bump across web _APP_VERSION 1.23 -> 1.24, version.json web
//       channel 1.21 -> 1.24, iOS (app+widget) + Android build 23 -> 24, plus
//       1.24 What's-New + in-app changelog + CHANGELOG.md (backfilled 1.17-1.23).
// v141: Marketing landing pages — repoint the iPhone screenshot carousels at the
//       renamed store-asset files after the reorg (iphone/02-sleep -> 04-sleep,
//       04-patterns -> 06-patterns, 05-survivalkit -> 07-survivalkit, 06-pin ->
//       08-pin, anonymous/iphone/01b-hero-light -> 01-hero); the old paths 404'd
//       so every carousel slide but the hero was blank in production. Also append
//       the 'MBE' honorific to the James Markey founder credit everywhere it
//       appears. Touches welcome.html, welcome-anonymous.html, index.html,
//       js/shared/i18n.js (all precached — bump so returning users get fresh HTML).
// v142: Landing-page carousels — add the second hero panel (02-hero) as slide 2
//       of both showcases on both pages. The 01/02-hero shots are a matched
//       diptych ("Every high. Every low." + "Track every mood in seconds";
//       "You're not alone" + "Real people who get it") but the carousels
//       jumped straight from hero to the feature screens, dropping 02-hero.
//       Touches welcome.html + welcome-anonymous.html (precached — bump).
// v143: Anon hero — the blindfolded Bipolar Anonymous bear logo now peeks out
//       behind the top of the "You'll post as…" monika card (top half only,
//       from the blindfold up; the card body hides the rest). New .monika-stage
//       wrapper + .monika-bear in welcome-anonymous.html / css/welcome.css.
// v144: App Store review fixes for Bipolar Bear 1.2 (build 23).
//       5.1.1(v) — account deletion was only reachable from the home profile
//       modal and the journal Danger Zone; the reviewer found neither. The
//       shared account modal (fab.js, shown on index/journal/survival-kit) now
//       carries a "🗑️ Delete account" button. index/journal delegate to their
//       existing confirmDeleteAll(); survival-kit has no delete flow of its own
//       so it hands off via index.html?deleteAccount=1 (js/index.js).
//       1.2 — signed-in BipolarBear users skipped anonymous.html's verify
//       screen, and with it the 18+/zero-tolerance checkbox, so they reached
//       the board having agreed to nothing. New screen-agree gates that path;
//       agreement persists as bbAnon_agreedTerms + anonProfile.termsAccepted.
//       Also removed the Bipolar Anonymous section from survival-kit.html
//       (board stays on the home screen); its Bipolar UK Groups link moved to
//       the crisis box, and the kit's section count drops 13 → 12.
//       Touches fab.js, js/index.js, index.html, survival-kit.html,
//       js/survival-kit.js, anonymous.html, js/anonymous.js, js/shared/i18n.js.
// v145: Translate v144's five new i18n keys into the other 9 locales. They
//       were added in English only, so t()'s English fallback rendered them
//       in English beside correctly-translated neighbours (e.g. a Dutch user
//       saw "← Startpagina" above an English "Before you join 👋"). Adds
//       anon.agree.{title,sub,continue} and account.{deleteAccount,deleteLocked}
//       to es/fr/de/it/pt/nl/pl/sv/zh. Touches js/shared/i18n.js (precached).
// v146: i18n audit — fab.js pass. The shared FAB dock (index/journal/
//       survival-kit) had six fully-English modals (Crisis, Security, Coffee,
//       Celebrity, Goals, Stats), English tooltips, the add-to-dock picker
//       labels, and hardcoded confirm/alert/toast/error strings. Wire them all
//       to a new fab.* i18n namespace across all 10 locales. Touches fab.js +
//       js/shared/i18n.js (both precached).
// v147: i18n audit — index page pass. The home Profile/Account/Danger modal,
//       offline banner, PIN E2EE panel, footer, account status messages, PIN
//       errors + disable/reset confirms, streak/anon/survival badges, tutorial
//       & welcome modals, reset-dock dialog, celebration toasts and logo hints
//       were all hardcoded English. Wire index.html + js/index.js to new home.*
//       and pin.* keys (reusing account.msg.*, pin.incorrect, common.*, fab.*)
//       across all 10 locales. Deferred: the delete-account confirm/alert flow
//       and the What's-New changelog headlines. Touches index.html, js/index.js,
//       js/shared/i18n.js (all precached).
// v148: i18n audit — journal Settings stack. The entire settings modal
//       (main panel, mobile/reminder panel, Focus Mode, Journal Options,
//       Stats, Danger Zone, Achievements) was hardcoded English. Wire
//       journal.html to a new journal.settings.* namespace (42 keys) across
//       all 10 locales, reusing common.back/save and account.deleteLocked.
//       Touches journal.html + js/shared/i18n.js (both precached).
// v149: i18n audit — journal medication/goals/budget/export/import modals
//       wired to a new journal.mods.* namespace. English source added and
//       HTML wired; the 9 non-English locales land in v150.
//       Touches journal.html + js/shared/i18n.js (both precached).
// v150: i18n audit — journal.mods translated into es/fr/de/it/pt/nl/pl/sv/zh.
//       Completes v149. Touches js/shared/i18n.js (precached).
// v151: i18n audit — journal Personal Details, Field Picker, Calendar-day
//       and Remove-field modals. Personal Details reuses the existing pd.*
//       namespace; the picker/remove-field add 5 keys to journal.mods across
//       all 10 locales. Touches journal.html + js/shared/i18n.js (precached).
// v152: i18n audit — journal calendar/stat/depressed-support/favourites/PIN/
//       anniversary modals wired to journal.mods.* (15 new keys) + reused
//       pin.title/pin.forgot. English source + HTML wired here; the 9
//       non-English locales land in v153. Touches journal.html + i18n.js.
// v153: i18n audit — translate v152's 15 journal.mods keys (calendar,
//       depressed-support, favourites, PIN setup, anniversary) into the 9
//       non-English locales. Completes v152. Touches js/shared/i18n.js.
// v154: i18n audit — journal header tooltips (Survival Kit, Change date,
//       Favourite), the offline banner, and the focused-mode card (Switch to
//       focused, Exit/Skip/Next, Reduced motion + tooltip, Go-to-save, Delete
//       draft) wired to 12 new journal.mods keys across all 10 locales. Also
//       routes journal.js's runtime fmSkipBtn label through journal.mods.fmSkip.
//       Touches journal.html, js/journal.js, js/shared/i18n.js (all precached).
// v155: i18n audit — journal health-sync modals (sleep + steps import,
//       "Mobile app only" web fallbacks) wired to 7 new journal.mods keys
//       across all 10 locales. Completes the journal.html static-text pass;
//       the JS-branded healthSyncLabel/Desc stay in journal.js. Touches
//       journal.html + js/shared/i18n.js (both precached).
// v156: Full Mood Spectrum — new advanced setting to track mood on a 0–10 scale
//       (spinnable wheel in focused mode, slider in the standard form) instead
//       of the five fixed moods. Touches journal.html, js/journal.js,
//       css/journal.css (all precached). [merged from origin/main, PR #84]
// v157: i18n audit — survival-kit. Wire the two <video> fallback strings to
//       the existing sk.memories.videoFallback key, and the med-accordion
//       "NHS info ↗" link to the existing anon.wiki.nhsInfo (same text, already
//       translated in all 10 locales). Touches survival-kit.html +
//       js/survival-kit.js (both precached).
// v158: i18n audit — anonymous board moderation overlays. Wire the Mute, Ban
//       and Comments (thread) sheets to a new anon.mute/ban/thread namespace,
//       and route anonymous.js's name-interpolated mute/ban bodies through it
//       (via _wt now forwarding {name}). Touches anonymous.html,
//       js/anonymous.js, js/shared/i18n.js (all precached).
// v159: i18n audit — translate the anon.mute/ban/thread overlay keys into the
//       9 non-English locales (with the {name} interpolation token preserved).
//       Touches js/shared/i18n.js.
// v160: i18n audit — anonymous About-screen help sections (Community
//       guidelines, Post actions, Moderators-only lists + labels) wired and
//       translated into all 10 locales, preserving <br>/<strong>/&nbsp; markup
//       and the 18+/zero-tolerance meaning. Touches anonymous.html +
//       js/shared/i18n.js.
// v161: i18n audit — anonymous board FAB tooltips (moniker settings, About,
//       Announcements, Write a post, Search wiki, General Chat, Privacy info)
//       wired to a new anon.tips namespace across all 10 locales, plus the
//       "Loading posts…" empty-state to the existing anon.board.loading. This
//       completes anonymous.html's static-text i18n pass (data-i18n up to 139).
//       Touches anonymous.html + js/shared/i18n.js.
// v162: i18n audit — translate v161's anon.toast namespace (24 anonymous-board
//       runtime showHint toasts: moderation warnings, pin/SOS/report, mute/ban
//       with {name}, moniker/account messages) into the 9 non-English locales.
//       Touches js/shared/i18n.js.
// v163: i18n audit — anonymous board email-verification screen messages (12
//       anon.verifyMsg strings: code sent/expired, incorrect/invalid, service
//       unavailable, rate-limit, demo-code) wired to a new anon.verifyMsg
//       namespace and translated into all 10 locales. Touches js/anonymous.js +
//       js/shared/i18n.js.
// v164: i18n audit — anonymous board feed & moderation runtime strings wired
//       to new anon.modbtn (15 tooltips), anon.feed (greetings, Today's-topic,
//       announcements, delete-overlay comment copy, footer, tombstone, reply
//       CTA) and anon.seed (8 sample posts) namespaces, plus anon.ui.loading /
//       loadingComments and anon.sos.bodyNamed — translated into all 10
//       locales. Touches js/anonymous.js + js/shared/i18n.js.
// v165: i18n audit — journal.js runtime dialogs (64 alerts/confirms/prompts/
//       toasts under a new journal.dlg namespace: save/storage errors, PDF/CSV/
//       backup export + import, the delete-account / full-reset confirmation
//       flow with {email}/{count} interpolation, med/goal dialogs, health-
//       permission recovery, notification + new-version prompts) translated
//       into all 10 locales. Touches js/journal.js + js/shared/i18n.js.
// v166: i18n audit — journal.js high-visibility innerHTML labels (16 keys under
//       journal.ui: export/import + account row, personal-details + manage-
//       medications buttons, favourites/meds/goals/missing-entries empty-states,
//       install-app banner, Current Streak stat) translated into all 10 locales.
//       Touches js/journal.js + js/shared/i18n.js.
// v167: i18n audit — 32 more journal.ui labels translated into all 10 locales:
//       mood-form field toggles (goal/outside/budget/customise/add-fields/
//       hide-from-PDF/notes/intention/link chips/undo), personalised-feedback +
//       Bipolar-Bear-thinks blocks with experimental disclaimers, achievement
//       toast, calendar-unlock hint, insights empty-states, and the mood-summary
//       Sleep/Energy/Medication row labels + quality/status enums.
//       Touches js/shared/i18n.js.
// v168: i18n audit — final journal.js chrome (14 journal.ui keys): attribute
//       tooltips (Private/Favourite/Edit entry/First/Last/Dismiss/how-calculated/
//       Edit/Pick emoji), input placeholders (e.g. 180, Field name), and the
//       mini-calendar today/yest./tmrw day labels — translated into all 10
//       locales. This completes journal.js's runtime-string i18n pass (62
//       journal.ui + 64 journal.dlg keys). Touches js/journal.js + i18n.js.
// v169: i18n audit — journal.js entries-list load-error message and the
//       focused-mode "Tap {mood} again to skip" link hint (with interpolation;
//       Cancel reuses common.cancel) wired + translated into all 10 locales.
//       Touches js/journal.js + js/shared/i18n.js.
// v170: i18n audit — anonymous board "Unmute" button in the muted-users list
//       (About overlay) wired to anon.mute.unmute and translated into all 10
//       locales. Touches js/anonymous.js + js/shared/i18n.js.
// v171: anonymous board admin-delete tombstone lifetime reverted 24h → 1h
//       (DELETED_TOMBSTONE_MS). Touches js/anonymous.js.
// v172: i18n — anonymous board 18+/Terms consent gate (screen-verify +
//       screen-agree) split into anon.agree.line1/termsLink/line2 and translated
//       into all 10 locales (age + zero-tolerance meaning preserved). Wiki
//       articles wired to translate via _wikiTxt (English arrays remain the
//       source + fallback) and every wiki section now shows a "based on
//       UK-issued guidance" note (anon.wiki.ukGuidance). Touches anonymous.html,
//       js/anonymous.js, css/anonymous.css, js/shared/i18n.js.
// v173: i18n — full clinical wiki corpus translated into all 9 non-English
//       locales: 96 articles (conditions, therapies, lifestyle, warning signs,
//       side effects, hospital, workplace, pregnancy, media, loved-ones, and the
//       8 medication entries) — titles + bodies — under anon.wiki.a.<slug>, plus
//       the translated "based on UK-issued guidance" notice. Clinical meaning,
//       drug names, and UK service references (NHS/NICE/CMHT/Section 3/Bipolar
//       UK/Samaritans) preserved. Touches js/shared/i18n.js.
// v174: i18n — landing pages (welcome.html + welcome-anonymous.html) had three
//       untagged initial-paint strings (mood-meter name/tag + sample post);
//       tagged them to reuse the existing translated lp.meter.stable.* /
//       lp.meter.posts.p1 keys so the first paint matches the active language
//       (welcome.js already swaps them at runtime). Store badges left as
//       official assets. Touches welcome.html + welcome-anonymous.html.
// v175: i18n — privacy.html brought into the i18n system (shared scripts +
//       data-i18n on all 12 sections + a "convenience translation, English is
//       authoritative" banner) and translated into all 10 locales (HTML tags,
//       URLs, emails, GDPR/Firebase/Apple-Health terms preserved). Clinician PDF
//       export report wired to a new journal.pdf namespace (section headers,
//       patient-detail + metric labels, 12-month chart titles, disclaimers;
//       reuses journal.value.*/label.* for shared words) and translated into all
//       10 locales. Touches privacy.html, js/journal.js, js/shared/i18n.js.
// v177: journal form-mode layout refinements — dropped the big floating emoji +
//       value readout from the energy/sleep steps (step count + sleep time
//       already sit in the section headers), leaving only the compact "✓ Synced
//       from …" badge when health data is present. Energy buttons now show emoji
//       + short symbol (- -, -, Normal, +, ++) so each fits one line, and the
//       three medication responses are a 3-across single-line row. Touches
//       js/journal.js, css/journal.css.
// v178: release 1.25 — Full Mood Spectrum (0–10 mood scale, advanced setting,
//       #84) reaches the store build alongside the journal form-mode layout
//       refinements already cached at v177. Version-bump invalidation only; no
//       new precached assets beyond v177.
// v179: PDF export fixes (js/journal.js). Left-column mood distribution now
//       divides period-filtered mood counts by that period's own entry total
//       (allEntries.length) instead of the all-time count, so a 30-day column
//       no longer reads "3% stable / 0% low". Additional Data rows now show an
//       explicit "N yes · N no · N untracked" breakdown per field instead of a
//       single ambiguous "Nd · N% <verb>" figure.
// v185: weekly summary notification no longer mirrors the week's average mood
//       back at the user — the emoji is now always positive (🎉 for a full 7/7,
//       🙂 otherwise) instead of the old 😄/🙂/😐/😔/😞 scale, so a low-mood week
//       can't arrive on the lock screen as a sad face. Touches js/journal.js.
// v186: release 1.28 (build 28). Version-only invalidation so returning web
//       clients pick up the new _APP_VERSION — the only content change since
//       v185 is the rebuilt social share cards (images/og-card*.png), which
//       are not precached runtime assets.
// v187: focus mode (plain/non-wheel) — the card now hugs its own content
//       instead of stretching to the full viewport, so there's no dead band
//       under Continue and the page no longer scrolls the top bar out of view.
//       Also fixes the one-shot "Tap Settings" hint being stranded: it can fire
//       before focused mode opens, and body.bb-fm-full then hid the very FAB its
//       arrow pointed at. Touches css/journal.css, js/journal.js, journal.html.
// v188: new-device sign-in fixes. Notification/Health settings sync across
//       devices but their OS grants don't, so a fresh phone showed the toggles
//       ON with nothing scheduled — now reconciled (and switched off locally)
//       against the real grants. Home mirrors all 8 survival-kit keys and
//       recounts, instead of freezing at "7 / 12" until survival-kit.html was
//       visited; survival-kit re-renders its section ticks after the cloud copy
//       lands. The Anonymous badge no longer counts the auto-generated daily
//       topic as a new message. Also: the save-confirm modal no longer shows a
//       second, dead copy of the Clear/Save row, and 7–9h of Health sleep now
//       suggests "stable". Touches js/journal.js, js/index.js,
//       js/survival-kit.js, js/shared/i18n.js.
// v189: "Full Mood Spectrum" is now "Full spectrum" and covers sleep + energy
//       too — an hour-by-hour ≤4h…≥12h sleep scale and a 0–10 energy scale
//       (5 = normal), shown as msc sliders in plain focus mode and as the full
//       set of stops in wheel mode. Wheel mode moved into the focus-mode
//       sub-options (it only affects focus mode) and now switches off with it.
//       Touches css/journal.css, journal.html, js/journal.js, js/shared/i18n.js.
// v190: Your Journey — the 60d / 90d (and 60+ custom) timeframes now show a
//       per-month completeness box under the calendar: green when every
//       in-window day of that month has an entry, amber when any are missing,
//       future days excluded. Tapping one opens that month in the calendar.
//       Touches js/journal.js.
// v191: Journey month boxes score up to yesterday, not today. Today is still
//       in progress, so counting it left the current month permanently amber
//       until the moment the day was logged. On the 1st the current month now
//       has no finished days and its box drops out rather than reading 0/0.
//       Touches js/journal.js.
// v192: release 1.29 (build 29). Version-only invalidation so returning web
//       clients pick up the new _APP_VERSION — the runtime assets themselves
//       are unchanged since v191.
// v193: full spectrum reaches the classic form (sleep + energy sliders there
//       too, driven off the existing hidden buttons via a MutationObserver);
//       the fitted focus card centres instead of leaving a slab of background
//       underneath, and focus mode reclaims the hidden dock's 168px of chrome
//       so the page no longer scrolls at all; the Anonymous badge pluralises
//       ("1 new message") across all ten locales; changelog entries for
//       v1.26-v1.28. Touches css/journal.css, journal.html, js/journal.js,
//       js/index.js, js/shared/i18n.js.
// v194: release 1.30 (build 30). Version-only invalidation on top of v193 so
//       returning web clients pick up the new _APP_VERSION.
// v195: the home Bipolar Anonymous tick now activates when the board is all
//       read, not only when the user posted that day — reading everything is
//       the common case ("✓ No new messages"), so the tick sat dashed for
//       anyone who kept up without posting. Cached in bbAnon_allRead so it
//       paints on load. Touches js/index.js, js/anonymous.js, js/journal.js.
// v196: new "Leave a Review" dock button (⭐) — a fifth default FAB that takes
//       the first free slot (slot 1 on a new install, slot 3 on iOS where the
//       coffee FAB is suppressed) and opens a modal linking to the App Store
//       and Google Play. Native builds show only their own store; the web
//       shows both. The dock's slot resolution now relocates a default whose
//       natural slot is taken instead of stacking two FABs on the same
//       coordinates, and the picker offers any default that could not be
//       placed. Touches fab.js, js/index.js, js/journal.js, js/shared/i18n.js.
// v197: release 1.31 (build 31). Packages v195 (Anonymous tick on all-read) and
//       v196 (Leave a Review dock button) for release, plus the matching
//       user-facing changelog entry. Touches journal.html.
// v198: Anonymous board: per-thread unread replies. A post whose commentCount
//       runs ahead of the comment count last seen in its thread pulses its 💬
//       button (and the daily-topic card its 💬 head icon) until the thread is
//       opened. Read state is a per-post count in bbAnon_threadSeen; threads
//       are baselined on first render so a first load doesn't light up
//       wholesale. Content you wrote yourself is never unread to you: posts
//       and replies are marked read as they are sent, and the tab badge skips
//       your own posts the way the home-screen count already did. Touches
//       js/anonymous.js, css/anonymous.css, js/shared/i18n.js, anonymous.html.
// v199: the Anonymous daily topic is no longer signed by the BipolarBear admin
//       account — it posts under a member-style name (Sarah, adam76, Emma_27,
//       ChloeR …) with an avatar gradient and a streak, derived from the
//       topic's UTC day so every device shows the same author. The name is
//       written onto the topic doc and carried over when the topic retires
//       into an ordinary post; topics archived under the old admin identity
//       are re-attributed at render time. Touches js/anonymous.js,
//       css/anonymous.css.
// v200: community user counts. New shared module js/shared/user-count.js reads
//       and maintains two Firestore counters — counters/userCount (Bipolar Bear
//       accounts, shown above the home footer) and counters/anonUserCount
//       (Bipolar Anonymous members, shown in the board header). Each account
//       counts itself exactly once by writing a one-time flag into its own
//       profile document in the same transaction, so pre-existing accounts are
//       picked up on their next visit and nobody is counted twice. Touches
//       index.html, journal.html, anonymous.html, js/index.js, js/anonymous.js,
//       js/journal.js, js/survival-kit.js, js/shared/{user-count,i18n}.js,
//       css/index.css, css/anonymous.css, scripts/build-anonymous.js.
// v201: release 1.32 (build 32). Packages v200 (community user counts) and the
//       version bump itself — _APP_VERSION, the version.json web channel (which
//       had drifted back at 1.25), the What's New headline and the in-app
//       changelog. Touches js/shared/brand-config.js, version.json, js/index.js,
//       journal.html, CHANGELOG.md.
// v202: user counts are no longer silent when they fail. js/shared/user-count.js
//       now logs what the counter read resolved to (value / missing doc) and
//       warns with the Firestore error code when a read, a count or a decrement
//       is rejected — so a rules denial is distinguishable from "nobody counted
//       yet" without guessing.
// v203: the community counters gain a live-now figure — "12 people have used
//       Bipolar Bear (2 live)" on the home screen, "842 members (3 live)" on
//       the board. Each open page heartbeats a presence document (random
//       per-tab id, lastSeen only, no identity) into bbPresence /
//       bbAnonPresence every 45s while visible; live = beat within 2 min, so a
//       closed tab ages out on its own. Both totals reworded to the past tense
//       ("have used") so the pair reads correctly. Touches
//       js/shared/{user-count,i18n}.js, js/index.js, js/anonymous.js.
// v204: the live-now figure now counts journal and survival-kit sessions too,
//       not just people sitting on the home screen. Those pages heartbeat in
//       beat-only mode (no callback -> no count query, no sweep), and the
//       per-tab session id means home -> journal -> kit in one tab stays one
//       live person. survival-kit.html picks up js/shared/user-count.js.
//       Touches js/shared/user-count.js, js/journal.js, js/survival-kit.js,
//       survival-kit.html.
// v205: home counter copy — "12 people use Bipolar Bear (2 live)" rather than
//       "have used". Present tense across all ten locales. js/shared/i18n.js,
//       js/index.js.
// v206: release 1.33 (build 33). Packages v202-v205 — the live-now figure on
//       both counters, presence heartbeats from the journal and survival kit,
//       the diagnostics behind a missing count, and the present-tense copy.
//       Touches js/shared/brand-config.js, version.json, js/index.js,
//       journal.html, CHANGELOG.md.
// v207: i18n — every locale now carries every en key. es/de/it/pt/nl/sv/zh/pl
//       were missing the 646 keys added since the survival kit, landing pages,
//       focused-mode journal, feedback/quick-note modals and wiki UI were wired
//       up (users on those languages saw English), fr was missing 42, and the
//       fr block declared anon.ui twice so its 17 real translations were being
//       discarded at runtime. Touches js/shared/i18n.js only.
// v208: release 1.34 (build 34). Auto-complete for missing entries — the
//       missing-entries modal can now fill every gap day in one pass from
//       health data (aggregated steps + sleep) or the user's recent typical
//       day, with a per-day preview first. Filled days carry autoFilled:true
//       and show an AUTO badge in the list, a note in the PDF and a column in
//       the CSV. Touches journal.html, js/journal.js, js/shared/i18n.js,
//       js/shared/brand-config.js, version.json, DOCS.md, CHANGELOG.md.
// v209: auto-complete preview dates are formatted 'en-US' rather than with the
//       device locale, so they read the same way as the missing-dates list the
//       preview opens on top of. Touches js/journal.js only.
// v210: anonymous board — users who arrived from BipolarBear now see the
//       BipolarBear icon and wordmark in the board's top-left corner with a
//       small "← Go back" line under it, instead of the Anonymous wordmark
//       that was silently tappable. Standalone (email-code) users and the
//       Bipolar Anonymous app are unchanged. Touches anonymous.html,
//       css/anonymous.css, js/anonymous.js, js/shared/i18n.js (new
//       anon.ui.goBack across all ten locales).
// v211: anonymous board — only the admin can publish an announcement. Anyone
//       else composing on the Announcements tab now writes a suggestion to
//       bbAnonAnnSuggestions, which renders as a faded card to its author
//       ("waiting for approval") and to the admin, who publishes or refuses
//       it. Touches anonymous.html, css/anonymous.css, js/anonymous.js,
//       js/shared/brand-config.js, js/shared/i18n.js (anon.sugg.* + four
//       toasts across all ten locales), DOCS.md.
// v212: anonymous board — notification settings. New js/shared/anon-push.js
//       (FCM registration + the bbAnonPush token document), a one-time opt-in
//       sheet after a member's first post, and a Notifications row in the
//       settings sheet with three switches: replies to your posts, new
//       announcements, weekly summary. Feature-detected end to end — with no
//       push plugin and no VAPID key it reports itself unavailable rather
//       than failing. Touches anonymous.html, css/anonymous.css,
//       js/anonymous.js, js/shared/anon-push.js (new),
//       js/shared/firebase-config.js, js/shared/i18n.js,
//       firebase-messaging-sw.js (new, not precached),
//       scripts/build-anonymous.js.
// v213: anonymous board — opening a comment thread lands on the newest
//       comment instead of the top. Later replies only follow the reader down
//       if they were already at the live end (scrolling up to re-read is never
//       yanked back), and always after they send one themselves. Touches
//       js/anonymous.js only.
// v214: search-result thumbnails. The landing pages (and privacy.html) gained
//       JSON-LD carrying the same card in 1:1, 4:3 and 16:9, so Google can fill
//       its square mobile thumbnail instead of letterboxing the 1.91:1
//       og:image between grey bars. New images/search/*.jpg, built by
//       store-assets/build-search-cards.mjs. Touches welcome.html,
//       welcome-anonymous.html, privacy.html (all precached — bump so
//       returning browsers get the markup).
// v215: the Bipolar Anonymous store badges on both landing pages are live
//       links instead of inert placeholders — Google Play, then the App Store
//       listing (id6768005853) once it went live. Every badge on both pages
//       now points at a real listing. js/shared/version-check.js can offer
//       iOS Anonymous users their listing too, instead of falling back to
//       generic "update via your app store" copy. Touches welcome.html,
//       welcome-anonymous.html, js/welcome.js, js/shared/version-check.js
//       (all precached).
// v216: focused mode hides the whole FAB dock again — the "Leave a Review"
//       star (added in v196) was missing from the bb-fm-full hide list, so it
//       stayed on screen mid-entry as a lone floating button after the rest of
//       the dock disappeared. Touches css/journal.css (precached).
// v217: anonymous-board notifications gain a fourth switch, "New posts" —
//       every member post in General Chat, off by default, sent by the new
//       onAnonPostCreated function (never to the author's own devices; one
//       collapse id so a burst replaces rather than stacks). Touches
//       js/anonymous.js, js/shared/anon-push.js, js/shared/i18n.js (all
//       precached).
// v218: the first-post notification sheet asks "Would you like to be notified
//       when someone posts?" and leads with the New posts switch, on. Members
//       subscribed before that switch existed (or who posted before
//       notifications did) get it once on their next post; a past "Not now"
//       is respected. Accepting no longer reports success when the bbAnonPush
//       write fails. Touches anonymous.html, js/anonymous.js,
//       js/shared/anon-push.js, js/shared/i18n.js (all precached).
// v219: web push for the anonymous board is switched on — BB_PUSH_VAPID_KEY
//       is filled in. firebase-messaging-sw.js now registers under its own
//       scope instead of '/', where it would have evicted this worker (and
//       been evicted back on the next journal visit, dropping pushes). It no
//       longer double-shows a push Firebase already displayed, and a click
//       opens the board. bbAnonPush writes sign in anonymously first (the
//       rules require request.auth). Touches js/shared/firebase-config.js,
//       js/shared/anon-push.js, js/anonymous.js (all precached).
// v220: the first-post notification sheet could stay hidden for good.
//       enable() marked the member "asked" before checking the device could
//       deliver push, so any switch tapped in an older build (or on the web
//       before v219) read as a past "Not now". It now marks only once the OS
//       prompt is actually reachable, and the flags are renamed so the stale
//       ones are ignored. Skipped sheets log why under bbDebug. Touches
//       js/shared/anon-push.js, js/anonymous.js (all precached).
// v221: the notification sheet is offered after a reply too, not only after a
//       new post, and now stacks above the thread sheet — both overlays were
//       z-index 100 and the thread comes later in the DOM, so the sheet would
//       have opened hidden behind it. Touches js/anonymous.js,
//       css/anonymous.css (both precached).
// v222: release 1.34 — in-app changelog: What's New headline for 1.34
//       (js/index.js) and a v1.34 block in the journal's changelog modal
//       (journal.html). Bipolar Anonymous native rebumped to 1.34 (build 34)
//       to match. Touches js/index.js, journal.html (both precached).
// v223: feedback form fixes (fab.js). It no longer thanks the user when
//       Firestore isn't available (the feedback silently went nowhere), and a
//       guest is signed in through the SDK's own auth when a page doesn't
//       mirror window.auth — survival-kit didn't, so guest feedback from there
//       was refused by the rules. Touches fab.js (precached).
// v224: release 1.35 (build 35) — iOS widget fix (native only: the App Group
//       ID in Swift didn't match the entitlements, so the widget never saw a
//       log). In-app changelog: What's New headline for 1.35 (js/index.js) and
//       a v1.35 block in the changelog modal (journal.html). Bipolar Anonymous
//       native rebumped to 1.35 (build 35) to match. Touches js/index.js,
//       journal.html, js/shared/brand-config.js (all precached).
// v226: auto-complete for yesterday. Focused mode's first (mood) step now
//       carries an "✨ Auto-fill from health" button when the entry is a new
//       one for yesterday on a native build with health sync on. It reads that
//       day's sleep and steps from the health app, derives mood and energy
//       from them with the same rules as the missing-days auto-complete
//       (_suggestMoodFromHealth / _energyFromSteps) and drops the user on the
//       summary step to review and save. The saved entry carries the same AUTO
//       mark unless the user changed one of those three values first. Touches
//       js/journal.js, js/shared/i18n.js (new journal.autofill.day* across all
//       ten locales) — both precached.
// v227: loading splash while a cached session restores. Firebase Auth resolves
//       asynchronously, so the home screen painted its signed-out chrome (the
//       locked Bipolar Anonymous button, "Sign in to join the community", the
//       Sign In FAB) and then corrected itself a beat later — a returning user
//       was told they were logged out every cold load. New shared module
//       js/shared/auth-splash.js raises a splash (app icon with a line running
//       round its outline) from <head>, before <body> parses, and only when
//       localStorage actually holds a Firebase session — a guest never waits
//       behind it. js/index.js drops it on the frame after auth resolves; the
//       module's own 6s timeout drops it regardless, so a Firebase failure
//       degrades to the old flash rather than a stuck page. Touches
//       index.html, css/theme.css, js/index.js, js/shared/auth-splash.js (new,
//       precached).
// v228: release 1.36 (build 36). Android edge-to-edge: Android 15+ draws the
//       WebView behind the gesture / nav bar, so the dock sat on it.
//       platform.js now tags <html> with is-android / is-ios, and fab.js +
//       css/index.css lift the dock, its buttons, the dock hint and the home
//       version label by the bottom inset on Android only: the larger of
//       env(safe-area-inset-bottom) and Capacitor's --safe-area-inset-bottom
//       (older WebViews report env() as 0; both 0 on Android ≤14; iOS unchanged). The home tutorial-progress line is
//       translated (home.tutorialProgressOne/Many, all ten languages). In-app
//       store review prompt merged (js/journal.js). In-app changelog: What's
//       New headline + a v1.36 block in the changelog modal. Touches
//       js/shared/platform.js, fab.js, css/index.css, js/index.js,
//       js/shared/i18n.js, js/journal.js, journal.html,
//       js/shared/brand-config.js (all precached).
// v229: both apps join the UNI·SIM suite-wide user count. The Firestore
//       counters are unchanged and stay each app's own figure; alongside them
//       the app now beats Supabase's app_presence_beat() (migrations 0175 /
//       0179) so its users are part of "N people use UNI·SIM apps", and the
//       count line is tappable — tap for the suite figure, tap back, the
//       choice remembered under the same localStorage key the rest of the
//       suite uses. New common.suiteCount / common.countTapHint in all ten
//       languages. Privacy policy §2 and §6 say what the beat sends (a random
//       install id, nothing else) and who receives it; §6's "the only
//       third-party service" is now plural. Touches js/shared/user-count.js,
//       js/index.js, js/anonymous.js, js/shared/i18n.js, privacy.html
//       (all precached).
// v230: the suite counter reads once on load whatever the scope, so the suite
//       figure can stand in when this app's own is missing (offline, or
//       Firestore refused) rather than only when a cache happens to hold one;
//       after that it still only reads while the line is showing it. The
//       board's line stays members-only — no stand-in the other way, so
//       somebody who has not joined still sees nothing there unless they have
//       chosen the suite figure themselves. Touches js/shared/user-count.js,
//       js/anonymous.js (both precached).
// v231: Bipolar Anonymous auto-translates what members write. A post, daily
//       topic, announcement or reply written in another language is shown in
//       the reader's, with a "Show original" toggle under it naming the
//       language it was written in — nothing is ever swapped silently.
//       Translation happens on read through a new `translateAnonTexts`
//       callable, which caches every result in Firestore so the board pays
//       for each (text, language) pair once; the client caches locally too, so
//       a re-render never flickers back to the original. A new Language &
//       translation sheet in settings carries the app-language picker (the
//       board had none) and the auto-translate switch. Needs the Cloud
//       Translation API enabled on the Firebase project — until it is, every
//       post simply reads as written. New js/shared/translate.js (precached),
//       touches anonymous.html, css/anonymous.css, js/anonymous.js,
//       js/shared/i18n.js, functions/index.js, scripts/build-anonymous.js.
// v232: the home community count now sits under the "Being built by James
//       Markey MBE" chip rather than above it, so the credit chip closes the
//       page and the count reads as a footnote to it. Spacing moved with it —
//       the chip's own bottom margin carries the gap. Touches index.html,
//       css/index.css (both precached).
// v233: Bipolar Anonymous 12 Steps — a new "🙏 12 Steps" wiki section
//       carrying the twelve steps from the main app's Survival Kit, grouped
//       1–3 / 4–10 / 11–12 with a "what this looks like in practice" note per
//       step, plus a built-in announcement that links straight to it. Built-in
//       announcements always render at the top of the Announcements tab (the
//       existing announcementPosts() demo pair still only shows while the
//       collection is empty). Touches js/anonymous.js, css/anonymous.css,
//       js/shared/i18n.js.
// v234: release 1.37 — _APP_VERSION 1.37, What's New headline and the
//       changelog modal's v1.37 block. Touches js/shared/brand-config.js,
//       js/index.js, journal.html.
// v235: the suite counter's beat now sends p_platform ('ios' / 'android' inside
//       the Capacitor shells, 'web' otherwise), so these apps' users land in
//       the suite's web / native split (migration 0187) instead of neither.
//       Touches js/shared/user-count.js.
// v236: on the web, the suite counter's first beat now waits for a tap, key,
//       touch, wheel or scroll (as @unisim/sdk 0.158 does), so a visit that
//       lands and leaves is not counted. Native shells beat on open as before.
//       Touches js/shared/user-count.js.
// v237: release 1.38 — _APP_VERSION 1.38 and the changelog modal's v1.38
//       block (no What's New popup: nothing new to point at). Carries the
//       suite counter's p_platform (v235) and interaction gate (v236) into the
//       store builds. Touches js/shared/brand-config.js, journal.html.
// v238: Bipolar Anonymous UX pass — the ⋯ post menu (and press-and-hold),
//       saved posts, pull to refresh, loading skeletons, author chips, dark
//       mode with an Appearance setting, a Need help now sheet, swipe a reply
//       to answer it, illustrated empty states, wiki section colours. Touches
//       anonymous.html, css/anonymous.css, js/anonymous.js, js/shared/i18n.js,
//       icons/anon-bear-256.png (new).
// v239: Bipolar Bear UX pass — mood bears + last-7-days strip on home and
//       AA-contrast home buttons; Survival Kit tile grid with a crisis banner
//       and labelled tabs; bigger check-in bears with pop, haptic and mood
//       tint, journal.html?mood= deep link (home + native widgets); life chart
//       (also in the PDF) and opt-in early-warning nudges in
//       js/journal-insights.js (new). Touches index.html, js/index.js,
//       css/index.css, survival-kit.html, js/survival-kit.js,
//       css/survival-kit.css, journal.html, js/journal.js, css/journal.css,
//       js/shared/i18n.js.
// v240: Bipolar Bear dark mode — warm dark theme for home, journal, Survival
//       Kit, the FAB dock and its modals, with an Appearance setting
//       (automatic / light / dark) in journal Settings and a pre-paint
//       one-liner in each page's <head>. Touches css/dark.css (new), fab.js,
//       index.html, journal.html, js/journal.js, survival-kit.html,
//       js/survival-kit.js, privacy.html.
// v241: Home last-7-days strip for signed-in users (journal leaves a
//       device-only mood-per-day cache, never with incognito or a PIN on),
//       burnt-orange fills for the remaining white-label orange buttons
//       (--brand-btn in css/theme.css), and ?mood= now survives the PIN
//       gate. Touches css/theme.css, css/dark.css, css/index.css,
//       css/journal.css, css/survival-kit.css, fab.js, index.html,
//       journal.html, survival-kit.html, js/index.js, js/journal.js.
// v242: AA contrast for the last white-on-light fills — check-in Next/Save and
//       the spectrum Continue use a darker shade of each mood colour, and the
//       journal's "View yesterday's entry" / streak / 0-missing pills get a dark
//       fill. Touches js/journal.js, css/journal.css.
// v243: Bipolar Anonymous — gentle reactions (🫂 🙋 💪), polls in compose, and
//       the daily mood check-in on the greeting card, via new callables
//       (reactAnonPost, createAnonPoll, voteAnonPoll, anonMoodCheckin);
//       privacy §2 gains s2li10. Touches anonymous.html, css/anonymous.css,
//       js/anonymous.js, js/shared/i18n.js, privacy.html (commit 55d5ec4).
// v244: 30 Sep 2026 batch. Bipolar Bear: opt-in Quick check-in widget on home
//       (replaces the Mood Journal button; stats under it), the focused
//       check-in fits one screen (framed below the notch, clear of the home
//       indicator; review list scrolls inside), summary chips on every step
//       with the wheel's value shown live, a native medication reminder
//       (js/shared/meds-reminder.js, new — hourly until ✅ Taken), range
//       buttons on Personalised Feedback, "Being built by" moved to Profile +
//       the changelog, v1.39 changelog block. Bipolar Anonymous: reactions
//       removed, lighter greeting card with the check-in on a white panel,
//       check-in uses Bipolar Bear's five moods (images/moods/sm/*, new) and
//       can be answered by a linked journal (anonMoodCheckin source:'journal'),
//       show/hide + journal switches and your streaks moved into Your Moniker.
//       privacy s2li10 updated. Touches index.html, journal.html,
//       anonymous.html, css/*.css, js/index.js, js/journal.js,
//       js/anonymous.js, js/shared/i18n.js, functions/index.js,
//       scripts/build-anonymous.js, privacy.html.
// v245: home buttons (Mood Journal / Survival Kit / Bipolar Anonymous) take
//       the quick check-in card's cream + dark-brown instead of burnt orange
//       (light) and its dark surface (dark). Touches css/index.css, css/dark.css.
// v246: Survival Kit + Bipolar Anonymous home buttons go soft (the locked
//       state's see-through cream, solid pale outline) so Mood Journal stays
//       the main button. Touches css/index.css, css/dark.css.
// v247: dark mode — the warm outline moves to Mood Journal / the quick
//       check-in card (lighter surface + orange ring); Survival Kit and
//       Anonymous get a neutral hairline, the locked dashes fade. css/dark.css.
// v248: the quick check-in's last-7-days dots show regardless of Show stats
//       (stats = the text lines only). Touches css/index.css, index.html.
// v249: journal buttons in the home look (cream / dark surface), "See
//       individual entries" under Personalised Feedback, a Calendar / Life
//       chart switch (tap twice = default), the board greeting above Mood
//       Journal on home (break after the first sentence, board too), and a
//       placeholder for the board check-in. css/journal.css, css/index.css,
//       css/anonymous.css, journal.html, index.html, js/journal.js,
//       js/journal-insights.js, js/index.js, js/anonymous.js, js/shared/i18n.js.
// v250: one 1M / 3M / 6M / 1Y / All range (tabs, tap twice = default,
//       bbJournalRange) drives the journal stats, calendar, life chart and
//       feedback; it replaces the 30/60/90 dropdown and the life chart's own
//       range buttons. Export PDF / Backup / Import / page numbers / feedback
//       tabs in the cream look. css/journal.css, css/dark.css, journal.html,
//       js/journal.js, js/journal-insights.js, js/index.js, js/shared/i18n.js.
// v251: Journal landing — "View yesterday's entry" and "Open Journal" share one
//       width, radius, font and size; the streak and "No missing entries" are
//       plain dark text like home's stats, and only actionable items (missing
//       entries, log the other day) are small cream pills. Touches css/journal.css.
// v252: those two buttons and the missing-entries pill take home's Bipolar
//       Anonymous look — see-through cream, pale outline, no shadow (solid
//       cream was "too much"). Touches css/journal.css.
// v253: "View yesterday's entry" isn't highlighted — no fill, outline or
//       shadow, just dark text like the stats. Touches css/journal.css.
// v254: release 1.39 (build 39) for Bipolar Bear and Bipolar Anonymous —
//       _APP_VERSION 1.39, version.json web 1.39 (app stays 1.38 until 1.39 is
//       live), store What's New in 11 languages for both apps.
// v255: dark mode for the guest "Protect your data" PIN setup screen and the
//       Set PIN dialog's dots; the missing-entries "none missing" line was
//       black on dark, and its dates were US English. Touches css/dark.css,
//       js/journal.js.
// v256: French speaks tu everywhere (was a vous/tu mix — 427 strings in
//       js/shared/i18n.js).
// v257: German (du), Dutch (je), Portuguese (pt-PT tu), Spanish privacy
//       policy (tú) and Chinese (你) address the user one way throughout, like
//       their store listings; every privacy policy names the Moniker screen by
//       its real title. Touches js/shared/i18n.js.
// v258: the board's daily check-in leads with "N others picked <your mood>
//       today too" instead of the whole-board bar with "You: <mood>" under it
//       (a member felt everyone else was doing better); the bar is behind
//       "See the whole board", and "✓ Checked in" fades out beside the heading.
//       Touches js/anonymous.js, css/anonymous.css, js/shared/i18n.js.
// v259: the contact address on the privacy policy (all languages) and the
//       Anonymous board's report/contact links is inbox@unisim.co.uk (was
//       bipolar@unisim.co.uk). Touches privacy.html, anonymous.html,
//       js/shared/i18n.js.
// v260: the native home-screen widgets draw the home page's "Last 7 days"
//       mood dots. The web side hands them the device-only bb_recentMoods map
//       (BB.platform.syncWidgetMoods — "{}" under incognito / a PIN / after
//       logout). Touches js/shared/platform.js, js/journal.js, js/index.js.
// v261: crisis lines follow the country the phone is in (new
//       js/shared/crisis.js — 16 countries, else findahelpline.com; the UK
//       markup is unchanged), a "Need help now?" button on both PIN lock
//       screens, and Samaritans in the Survival Kit crisis box. Offline fix:
//       the edge 307s /journal.html → /journal, so the precached copies were
//       redirected responses that Chrome refuses for a navigation — journal,
//       Survival Kit and the board all failed offline. They're now stored
//       clean, looked up under both spellings, and a page whose network
//       request stalls (lie-fi) is served from cache after 5 s. Registered
//       from index.html and anonymous.html too. Touches service-worker.js,
//       index.html, journal.html, survival-kit.html, anonymous.html, fab.js,
//       js/index.js, js/journal.js, js/survival-kit.js, js/anonymous.js,
//       js/shared/i18n.js, js/shared/crisis.js.
// v262: My safety plan (Stanley-Brown format) and the gentle "things have
//       been hard lately" card after several Depressed check-ins (new
//       js/shared/safety-plan.js). The plan lives on the device and, signed
//       in, end-to-end encrypted in userSettings.safetyPlanEnc; opt-in button
//       on both PIN lock screens; feeds the native "Call for support" widget.
//       Touches index.html, journal.html, survival-kit.html, js/index.js,
//       js/journal.js, js/shared/i18n.js, css/survival-kit.css, css/dark.css.
// v263: v1.40 — version bump (scripts/bump-version.sh 40): refreshes the precached
//   brand-config.js (_APP_VERSION='1.40'). iOS 1.40 (40) submitted 2026-10-04.
// v264: the home card's "Last 7 days" line shows the journal and Bipolar
//   Anonymous streaks (🔥 / 💬) like the widget, and syncWidgetMoods hands the
//   widget the Anonymous visit streak. Touches js/index.js, js/shared/platform.js,
//   css/index.css, css/dark.css.
// v265: the 💬 Anonymous streak (home card + widget) only shows while the
//   Bipolar Anonymous button is on the home page (new BB.anonButtonShown in
//   brand-config.js). Touches js/index.js, js/shared/platform.js, brand-config.js.
// v266: Your Journey's first tile is "Stability (period)": the share of logged
//   days whose mood was Stable, each day once ("Total Days" counted entries and
//   today). Touches js/journal.js, js/shared/i18n.js.
// v267: the Stability tile counts spectrum moods by band ("Stable (5)" is
//   Stable), as Most Common does. Touches js/journal.js.
// v268: Your Journey's last range is a custom one (📅 All / 📅 Jan 25): pick
//   the start date under the range buttons (the synced statsStartDate), tiles
//   read "(since Jan 2025)"; and the life chart shows an edge fade and a ‹ / ›
//   while there is more chart that way. Touches js/journal.js,
//   js/journal-insights.js, js/shared/i18n.js, css/journal.css, css/dark.css.
// v269: the mood wheel keeps the user's first swipe when Health data arrives
//   and redraws the step (it snapped back to the best guess); a save made
//   while a signed-in account is still being restored waits for it instead of
//   asking for a guest PIN and keeping the entry on the phone only; and the
//   home "logged" tick reads the plaintext timestamp, so encrypted entries
//   stop un-ticking it. Touches js/journal.js, js/index.js, js/shared/i18n.js.
// v270: Bipolar Anonymous board — posts, comments and moniker reservations
//   record the author's uid (only that session can delete or rename them),
//   and the board signs in before sending the email code and before restoring
//   a profile. Touches js/anonymous.js.
// v271: the app PIN is stored scrambled (PBKDF2, js/shared/pin-guard.js —
//   new, precached; a plain PIN from an older build is upgraded on load, and
//   the synced account PIN moves to userSettings.pinHash); 5 wrong PINs lock
//   the keypad for 30 s → 1 / 5 / 15 / 60 min, surviving a reload; the PIN
//   re-locks after more than a minute in the background; new installs show
//   the Crisis Support (🆘) FAB by default. Touches index/journal/survival-kit
//   .html, js/index.js, js/journal.js, js/survival-kit.js, js/shared/i18n.js,
//   fab.js.
// v272: first-run clarity. Home shows "🆘 Need help now?" until the dock (and
//   its 🆘 FAB) unlocks; the welcome popup says what the app is and that no
//   account is needed; the sign-in sheet says what an account adds; the guest
//   PIN screen is translated throughout (its confirm step was English) and
//   says to pick a PIN you'll remember; the Anonymous sign-up card says what
//   the community is, that it's moderated, what to do first, and links to
//   🛟 Help. Touches index.html, anonymous.html, fab.js, css/dark.css,
//   js/index.js, js/journal.js, js/anonymous.js, js/shared/i18n.js.
// v273: sign in with Universal ID (the UNI·SIM account): an emailed code or a
//   password, joined to the Bipolar Bear account by uidSignIn / uidLink; an
//   existing account proves its old password once. The journal asks for its
//   journal password when a sign-in carried none, instead of showing nothing
//   and saving unencrypted. New js/shared/universal-id.js; touches index /
//   journal / survival-kit .html, fab.js, js/index.js, js/journal.js,
//   js/shared/i18n.js, privacy.html. (Built on a branch; reached main as v275.)
// v274: Bipolar Anonymous — the bear checks in first each day with a random
//       mood, and is quietly left out of the totals at the third real
//       check-in (anonMoodCheckin returns `bear`). Touches js/anonymous.js,
//       functions/index.js.
// v275: v273 and v274 together (the universal-id branch merged onto v274).
// v276: Universal ID two-step verification — an account with an authenticator
//   app is asked for its code on the sign-in sheet (uidSignIn refuses a session
//   without it), and the account screens link to the UNI·SIM Hub to manage the
//   Universal ID. Touches fab.js, index.html, js/index.js,
//   js/shared/universal-id.js, js/shared/i18n.js.
// v277: the journal's "✨ Auto-fill from health" button moves from the top of
//   the mood step to the bottom, under the wheel (James). Touches js/journal.js.
// v278: home quick check-in card carries its own stats — 🧘 stable streak joins
//   🔥 / 💬 on the "Last 7 days" row, those figures follow Show stats, and the
//   button's separate streak line no longer moves under the card. Touches
//   js/index.js, css/index.css, index.html.
// v279: the Bipolar Anonymous button and its stats ("✓ No new messages",
//   "👋 monika · 💬 N days streak") form one card while a stat shows and Show
//   stats is on (.anon-card, :has()). Touches index.html, css/index.css,
//   css/dark.css.
// v280: the 💬 board streak leaves the quick check-in card (it is in the
//   Anonymous card already) and reads "💬 4" there instead of "💬 4 days
//   streak". Touches js/index.js, index.html.
// v281: the Anonymous card's stats on one row — "👋 monika · 💬 4 · ✉️ 0",
//   new posts as ✉️ N (full sentence kept as aria-label / title). Touches
//   index.html, js/index.js, css/index.css.
// v282: Standard and Private journals (DOCS §2.18) — Standard by default, no
//   journal password; Private (end to end) is the opt-in in Settings. Copy says
//   'encrypted on your device'. Touches journal.html, js/journal.js,
//   js/shared/i18n.js, fab.js, index.html, privacy.html, welcome*.html.
//   (Built on a branch as v278; renumbered at the merge.)
// v283: journal fixes from James's iPhone — saving the day's entry goes
//   straight to "View … entry" (focused mode no longer reopens at the mood step
//   first); the unlock prompt's "don't ask again" box is a fixed size (it was
//   stretched across the dialog); "Not now" stops the journal loading behind it,
//   and a timed-out settings read still asks for the journal password.
//   Touches js/journal.js.
// v284: health sleep import for an entry dated D queries from noon on D, not
//   noon the day before — logging yesterday at 1am no longer files the night
//   before as yesterday's sleep. Touches js/journal.js.
// v285: the Anonymous card's visit streak is 🔥, not 💬 — "👋 monika · 🔥 6 ·
//   ✉️ 0"; 💬 read as a comment count beside the card's own 💬 icon.
//   Touches index.html, js/index.js.
// v286: board medication chip — past two names it reads "💊 A, B +3" and a
//   tap opens the full list (wrapped); the post header no longer stretches past
//   the screen on a long list. Touches js/anonymous.js, css/anonymous.css.
// v287: Bipolar Anonymous admin "Post as a member" switch (Your Moniker sheet,
//   admin only, this device only). Admin posts and comments are written and
//   read with neutral author fields (name, initials, colours, streak, birthday)
//   so the admin label can't be matched to the admin's moniker.
//   Touches anonymous.html, js/anonymous.js, js/shared/i18n.js.
// v288: a new mood entry's wheel always opens on Stable — no more "✨ Best
//   guess" centred from steps + sleep. The one-tap yesterday fill-in and the
//   end-of-entry suggestion are unchanged. Touches js/journal.js.
// v289: home no longer jumps on return. The early-paint scripts in index.html
//   probed firebase:authUser:* (Firebase v8); v10 keeps the session in
//   IndexedDB, so a signed-in user could paint as signed out until auth
//   resolved. js/index.js now keeps bbSignedInHint; with it the Anonymous card
//   is unlocked, the sign-in note hidden and the stat rows painted (or held as
//   blurred placeholders) from the first frame. Touches index.html, js/index.js.
// v290: the Bipolar Anonymous "notify me" sheet starts with every switch off
//   for a member who has never chosen (was replies, announcements and new
//   posts on). Saved choices show exactly as stored. Touches js/anonymous.js,
//   js/shared/anon-push.js.
// v291: before the dock unlocks, the dock shows its 🆘 Crisis Support FAB
//   (slot 1) instead of home's "🆘 Need help now?" text pill under "Get
//   started"; same sheet, minus "Hide this button" while locked. The FAB gets
//   an aria-label (new data-i18n-aria-label in i18n.js). Touches fab.js,
//   index.html, js/index.js, js/shared/i18n.js.
// v292: "Forgot PIN?" on the native app PIN and the account PIN no longer
//   just switches it off: it needs the phone's Face ID / Touch ID / passcode
//   (native, @aparajita/capacitor-biometric-auth in the next store build) or
//   signing in again (Bipolar Bear password, or a fresh Universal ID code
//   checked by BB.uid.proveAccount). The guest PIN's wipe is unchanged. New
//   js/shared/pin-reauth.js (precached); touches index.html, journal.html,
//   js/index.js, js/journal.js, js/shared/universal-id.js, js/shared/i18n.js.
// v293: the journal's Calendar / Life chart switch sets its default with a
//   double tap (two taps on one button within 350 ms), like every UNI·SIM
//   app's useDefaultView, and draws the default orange (filled while showing,
//   outlined while not) instead of a ★; tapping the view already showing no
//   longer sets it. Same bbJournalView key, so saved defaults carry over.
//   Touches js/journal-insights.js, css/journal.css, js/shared/i18n.js.
// v294: the journal's 1M / 3M / 6M / 1Y / All range tabs set their default
//   with a double tap (same gesture + orange mark as the Calendar / Life chart
//   switch, v293) instead of tapping the range showing + ★; the life chart's
//   zoom never sets one. Same bbJournalRange key. Bipolar Anonymous wiki: every
//   machine-translated article says so at the top, with a "Show original
//   (English)" toggle; Community Wisdom highlights translate like posts.
//   Touches js/journal.js, css/journal.css, js/anonymous.js,
//   css/anonymous.css, js/shared/i18n.js.
// v295: Bipolar Anonymous: the Friendly neighbourhood Bipolar Bear. A post or
//   comment that reads like someone in crisis gets an automatic comment
//   (functions/crisis-bot.js) with a BOT badge, drawn here in the reader's
//   language with the crisis lines for the reader's country.
//   Touches js/anonymous.js, css/anonymous.css, js/shared/i18n.js.
// v296: the bear's crisis reply starts folded to one line ("🛟 Support lines,
//   if you need them ▾") and opens on a tap, so it doesn't take over a thread,
//   least of all when it was set off by mistake.
//   Touches js/anonymous.js, css/anonymous.css, js/shared/i18n.js.
// v297: first-run copy. Bipolar Anonymous's sign-up screens read "Bipolar
//   Anonymous" (was "BipolarBear / ANONYMOUS") and the board's wordmark is a
//   small "BIPOLAR" over "Anonymous"; the PIN screen's More info sheet has
//   guest wording (pin.guestE2ee1/2: the PIN is the only key, entries stay on
//   the device) instead of the account / journal-password text; the home
//   tutorial line is gentler ("A few more tips come with your next N
//   entries"); sk.anon.meta says "Encrypted in transit & at rest", not
//   end-to-end (board posts are plaintext). All 10 languages.
//   Touches anonymous.html, css/anonymous.css, js/anonymous.js, index.html,
//   js/index.js, js/shared/i18n.js.
// v298: Bipolar Anonymous: opening a thread also marks every older thread
//   (earlier post timestamp) as read, so its red dot doesn't linger.
//   Touches js/anonymous.js.
// v302: the Send Feedback form asks "Your name" when no name is known
//   (personalName, an earlier feedback name, or the account's displayName);
//   feedback docs carry `name`, which the notification email shows, and a
//   native app's platform says iOS or Android ("native (iOS)").
//   Touches fab.js, js/shared/i18n.js.
// v303: the dock's default layout is 🆘 · + · 🕹️ · 📣, and the new 🕹️ Bear
//   Arcade opens a random retro game drawn with the mood bears (Bear Snake,
//   Flappy Bear, Bear Bricks). Data Security, Buy Us a Coffee and Leave a
//   Review move to the picker. New js/shared/bear-arcade.js (precached).
//   Touches fab.js, js/index.js, js/journal.js, js/shared/i18n.js.
// v305: Bear Arcade gains two games about bipolar itself: Stay Stable (keep
//   the bear in the green while mood swings and life events push it about;
//   its path draws a mood chart) and Self-care Catch (catch 💊 😴 💧 🥗, dodge
//   ⏰ 📱 ☕ ⚡). Touches js/shared/bear-arcade.js, js/shared/i18n.js.
// v306: Bear Arcade gains Sleep Guard (tap away what would wake the bear;
//   8 hours finishes a night) and three memory games: Bear Says (Simon with
//   four mood bears), Mood Pairs (card flip; a bear is lost only when the
//   match had been seen) and Mood Week (fill a week of moods back in).
//   Touches js/shared/bear-arcade.js, js/shared/i18n.js.
// v310: the dock's cloud copy is replaced, not deep-merged, and carries a
//   timestamp; the home page only takes it when it's newer than this
//   device's last dock change, so hidden buttons no longer come back.
//   Touches fab.js, js/index.js, js/journal.js.
// v311: Bipolar Anonymous figures on the home card read 👋 monika · 🔥 streak
//   · 💬 all-time posts + replies · ✉️ unread, and the Your Moniker sheet
//   shows the same three. New BB.anonPostCount (brand-config.js) keeps the
//   count on the profile, seeded once from Firestore. Touches index.html,
//   css/index.css, js/index.js, js/anonymous.js, js/journal.js,
//   js/shared/brand-config.js, js/shared/i18n.js.
// v312: the Your Moniker sheet's Stability Counter row lays out on one line
//   again (shown with display:flex, not '', which dropped the inline flex).
//   Touches js/anonymous.js.
// v313: home version chip readable on the white dock (grey; white only while
//   the dock is locked), journal settings links Achievements · Import on one
//   row with Advanced under it, and new-user defaults: focus-mode wheel on,
//   journal steps all on except Notes (was Additional), home quick check-in
//   on (switch renamed "Hide quick check-in"), Anonymous home button off.
//   Existing users keep their old defaults (bbDefaults20261012 /
//   bbHomeDefaults20261012 one-off, plus userSettings onboardingStep).
//   Touches index.html, journal.html, fab.js, css/index.css, css/dark.css,
//   js/index.js, js/journal.js, js/shared/i18n.js.
// v314: the English fallbacks of the 🔐 security pop-up and the safety plan's
//   "saved" line no longer promise end-to-end / "only you can read it" (the
//   translations already said so; Standard journals keep a spare key).
//   Touches fab.js, js/shared/safety-plan.js.
// v315: app version 1.41 (Bipolar Bear 1.41 / Bipolar Anonymous 1.40 store builds). Touches js/shared/brand-config.js.
// v316: privacy round. Personal details + sensitive survival-kit lists encrypted
//   (new js/shared/secure-store.js); board owner stamps + secret-keyed profiles;
//   opt-in journal check-in; helped counter without an account; no suite beat;
//   Firebase SDK and jsPDF self-hosted under vendor/ (not precached: the
//   firebase bypass below covers /vendor/firebasejs/). Touches index.html,
//   journal.html, survival-kit.html, anonymous.html, privacy.html, js/index.js,
//   js/journal.js, js/survival-kit.js, js/anonymous.js, js/shared/{anon-push,
//   brand-config,firebase-config,guest-data,user-count,i18n,secure-store}.js.
// v317: the mood journal goes home on a swipe from the left edge (iPhone and
//   web; Android's back gesture already did). A round arrow follows the finger
//   and turns orange once letting go will go home. Not while a modal is open;
//   any draft is saved first. Touches js/journal.js.
// v318: Bipolar Anonymous — the admin's "Bipolar Bear Admin" posts and replies
//   go through the adminAnonPost Cloud Function, which writes them with no
//   owner stamp, so they can't be tied to the admin's moniker. Touches
//   js/anonymous.js.
// v320: dark mode — the medication names in the journal's My Medications list
//   were #333 on the dark card; they now take --dk-text. Touches css/dark.css.
// v321: the tutorial always runs in focus mode on the wheel (a home-page reset
//   used to leave the wheel off); the Focus Mode switches are reworded to start
//   unticked ("Classic form", "Plain list"); Settings: Customise form and
//   Appearance are closed collapsibles, Achievements / Import / Advanced sit
//   under the sign-in button; after the tutorial a one-time "Moving from another
//   app?" question points at Import; home Settings → More → "Customise your
//   journal" (journal.html?openSettings=1); the Apple Health "toggle above" line
//   only says "above" where the switch is. Touches journal.html, index.html,
//   css/journal.css, js/journal.js, js/index.js, js/shared/i18n.js.
// v322: safety plan — the lock option says it's the app's PIN screen, not the
//   phone's lock screen; new opt-in "Include my medications" lists My
//   Medications in the plan (and so on the PIN screen) for someone helping.
//   Touches js/shared/safety-plan.js, js/shared/i18n.js.
// v323: safety plan — "📱 Show on my phone's lock screen" (native only,
//   unticked): BB.safetyPlan.syncWidget also sends "safetyLock" (medications if
//   included + the support number) for the iOS lock-screen widget
//   (SafetyLockWidget.swift) and the Android lock-screen card
//   (SafetyLockNotifier.java); re-sent whenever the app is put away.
//   Touches js/shared/safety-plan.js, js/shared/i18n.js.
// v324: the locked dock (during the tutorial) hides the 🆘 Crisis Support FAB
//   too, like every other dock button (James). Touches fab.js, js/index.js.
// v325: Track Data popup — every row is [✏ slot] [name + what it means]
//   [switch], so switches line up; Delete moved into a custom field's edit row;
//   "Reverse" / "3 questions" / "configurable" spelt out. Import format buttons
//   readable in dark mode (--imp-* colours). Touches js/journal.js,
//   js/shared/i18n.js, journal.html, css/journal.css, css/dark.css.
// v326: the background PIN re-lock waits while the sign-in sheet is open
//   (fetching a two-step code took you to the lock and lost the sign-in), and
//   locks as soon as it closes if the PIN still applies. Touches
//   js/shared/pin-guard.js.
// v327: Settings → Focus Mode: the parent switch is "🎯 Focus mode" again, ticked
//   by default (it shows the nested switches; v321 had flipped it to "Classic
//   form", James); turning it off resets Plain list to unticked (the wheel).
//   Touches journal.html, js/journal.js, js/shared/i18n.js.
// v328: home Settings "📊 Show stats" (off) → "📊 Hide stats" (off): stats show
//   unless HomeStatsEnabled is '0'. Existing users (past step 1, flag unset)
//   get an explicit '0' once (bbDefaults20261013) so nothing changes for
//   them. Touches index.html, js/index.js, js/shared/i18n.js.
// v329: journal Settings "🛠️ Advanced ▸" text link → a full-width "Advanced →"
//   pill on its own row, styled like the "Focus Mode →" / "Journal →" buttons.
//   Touches journal.html, js/shared/i18n.js.
// v330: the journal key fix (support, 2026-10-16) — the account's key wins
//   over a stale device (Keychain) key, entries under an old device key are
//   re-encrypted, undecryptable entries are counted on screen instead of
//   dropped; 🙋 Support in the feedback popup (+ bipolar@unisim.co.uk), and a
//   one-off support hint after the tutorial. Touches js/journal.js, fab.js,
//   js/index.js, js/shared/i18n.js.
// v331: app version 1.43 (Bipolar Bear 1.43 store build, build 49). Touches js/shared/brand-config.js.
// v332: privacy policy §8 — a sign-in code's email address goes as soon as
//   the code is used (an unused code within 25 hours); 10 languages.
//   Touches js/shared/i18n.js, privacy.html.
// v333: signed out, the locked Bipolar Anonymous button and "Sign in to join
//   the community" open the sign-in dialog (the button used to ignore taps).
//   Touches js/index.js, css/index.css.
// v334: privacy policy §2 "At a glance" tables (what we keep, why, who can
//   read it; both apps; same as the store labels); 10 languages. Touches
//   privacy.html, js/shared/i18n.js (committed in 08e30f6 just after v333).
// v335: the first-run language picker takes the page's colours (Bipolar
//   Anonymous: yellow with dark text, not Bear orange), and its title follows
//   the language tapped. Touches js/shared/i18n.js.
// v336: signed out, home no longer shows the account's Bipolar Anonymous
//   stats (👋 moniker · 🔥 · 💬) when the device has a guest PIN. Touches
//   index.html, js/index.js.
// v337-i18n (placeholder name; the release merge sets the real number):
//   release-143 translation sweep. Dates in the app language, entry chips,
//   calendar, achievements, PDF sheet and report, insights, settings, home
//   streak badge, Full Reset dialogs, welcome popup on language change,
//   survival kit quotes and medicine reference; zh range tabs. Touches
//   js/shared/i18n.js, js/journal.js, journal.html, index.html, js/index.js,
//   fab.js, survival-kit.html, js/survival-kit.js, js/shared/medications.js.
// v337-bear (placeholder, renumbered at merge): pre-release review fixes.
//   Notes, intentions and step notes escaped; PDFs embed Noto Sans / Noto Sans
//   SC (vendor/fonts, loaded only when a PDF is made); UK crisis sheet adds
//   Shout, NHS 111 option 2 and 999; account delete in batches of 400; Survival
//   Kit edit state, phone links, dead media, counter, Wikipedia on demand;
//   guest PIN Not now; feedback untick + visible name; focus-mode counter;
//   tutorial med step; unlock wording; privacy policy; widget link on journal /
//   kit; PDF goals %. Touches fab.js, privacy.html, journal.html,
//   survival-kit.html, index.html, js/journal.js, js/index.js,
//   js/survival-kit.js, js/shared/{brand-config,crisis,safety-plan,i18n}.js.
// v337-anon (placeholder, renumbered at merge): Bipolar Anonymous pre-release
//   fixes — reports and SOS reach the team, bans by profile and 7-day /
//   permanent, translatable Terms + privacy policy links, offline state,
//   translated errors and strings, legible gold text, no example posts.
//   Touches anonymous.html, css/anonymous.css, js/anonymous.js,
//   js/shared/i18n.js, js/shared/translate.js.
// v337: the release-1.43 batch above (translations, Bear fixes, Anonymous
//   fixes) merged as one cache version.
// v338-ipad (placeholder, renumbered at merge): iPad / wide-screen layout —
//   wider home column, Your Journey in two columns, two-column entries on
//   native landscape, four-column survival kit grid, wider Anonymous feed
//   with centred sheets and a two-column wiki, centred FAB dock. Layout
//   only, phones unchanged. Touches css/index.css, css/journal.css,
//   css/survival-kit.css, css/anonymous.css, fab.js.
// v338-a11y (placeholder name; the release merge sets the real number):
//   accessibility pass for Apple's Accessibility Nutrition Label, both apps.
//   Text inks reach WCAG AA in light and dark (--brand-ink / --brand-on /
//   --text-muted-ink in css/theme.css), keyboard focus ring, Reduce Motion
//   stops all animation, form controls and Bipolar Anonymous text sized in
//   rem, and the new js/shared/a11y.js (iOS Dynamic Type, dialog roles and
//   focus, button roles and names, instant scrolling under Reduce Motion);
//   a11y.* labels in 10 languages; focus-mode wheel as a keyboard radio
//   group; calendar days named by date and mood. Touches css/*.css,
//   index.html, journal.html, survival-kit.html, anonymous.html,
//   privacy.html, fab.js, js/*.js, js/shared/{a11y,i18n,...}.js,
//   scripts/build-anonymous.js.
// v338: the iPad layout + accessibility pass above, merged as one cache version.
// v339: PDF export sheet gains "Leave out of the report" (mood calendar,
//   life chart, personalised insights, all additional data, or single
//   trackers by the user's names; unticked by default, remembered on the
//   device: bbPdfOmitCalendar / bbPdfOmitLifeChart / bbPdfOmitInsights /
//   bbPdfOmitAdditional / bbPdfOmitTrackers). The PDF gains the dotted mood
//   calendar (vector dots, a year per row, paged by row) and draws the life
//   chart without needing a 12-month chart on; the diagnosis moves beside the
//   medication list and the medication text grows to 8.5pt when there's room
//   (two columns for long lists). The journal shows the newest entry with
//   "See more entries", and Backup / Import are always visible. pdf143.* in
//   10 languages. Touches journal.html, css/journal.css, js/journal.js,
//   js/shared/i18n.js.
// v340: Track Data — every tracker's ✏️ row has Delete…: Stop tracking (keep
//   past data) or Delete tracker and all its data (red, a counted second
//   confirm, then the answers are removed from every entry: signed in,
//   decrypted / re-encrypted in Firestore batches of ≤400 with progress;
//   guest, entry:* rewritten under the PIN key; a failure part-way says how
//   far it got and Try again finishes it). "Stopped trackers" lists trackers
//   that are off but still have answers (also old built-ins and fields
//   removed by older builds) with Track again / Delete data. Deleted custom
//   trackers are remembered (deletedCustomTrackers, userSettings.deletedTrackers)
//   so settings sync can't bring them back. The home quick check-in's mood
//   names fit (smaller together, then two lines at soft hyphens) instead of
//   "Przygnęb…". trk143.* in 10 languages. Touches journal.html, index.html,
//   css/journal.css, css/index.css, js/journal.js, js/index.js,
//   js/shared/i18n.js.
// v341: saveEditedEntry (the edit dialog; no caller today) encrypts like
//   saveEntry: account key for signed-in entries, the PIN key for guests,
//   and never a plaintext write. Touches js/journal.js.
// v342: Track Data layout (James, 2026-10-17). Every tracker with a switch
//   stays in the one list at the top, on or off (switch one on to bring it
//   back); the "Stopped trackers" block is gone. A folded "Old trackers (N)"
//   <details> at the bottom lists trackers that are off or switchless but
//   still have answers, each with its count, Edit (Track again switch /
//   name) and Delete data (the v340 counted confirm and purge, unchanged).
//   trk143.old.* in 10 languages. Touches css/journal.css, js/journal.js,
//   js/shared/i18n.js.
// v343: medication history (groundwork for the 1.44 before/after comparison;
//   nothing new on screen). BB.medHistory in js/shared/secure-store.js keeps a
//   dated log (medHistory: baseline / add / stop / dose / rename, source user
//   or import) of every change to the medication list, written by Survival
//   Kit, the journal's Manage medications, the Bipolar UK import and the
//   board's med list; a baseline per medicine on first run. Encrypted in
//   userSettings.secureEnc only, merged across devices by union, in the
//   backup, cleared with currentMedList. Touches js/shared/secure-store.js,
//   js/survival-kit.js, js/journal.js, js/anonymous.js, js/index.js.
// v344: tracker clean-up (James, 2026-10-17). Once per session, in the
//   background: answers of custom trackers with no definition anywhere (this
//   device, or the account's settings read fresh from the server) are
//   removed from every entry (the v340 encrypted rewrite); ones whose name
//   survives (labelOverrides, or an Elaborate Responses note) are restored
//   as switched-off trackers instead; nameless ones answered in the last 14
//   days wait. Old trackers lists named trackers only; trk143.unnamed gone.
//   BB.i18n.tAll(key). Touches js/journal.js, js/shared/i18n.js.
// v345: a guest can go without a PIN; signed-in App lock (pin143, James
//   2026-10-17). First-save sheet: "Set a PIN (recommended)" / "Continue
//   without a PIN" (bbGuestNoPin='1', entries stored plain) / "Not now".
//   Journal Settings → 🔒 PIN (guests): Set a PIN encrypts every entry,
//   Remove PIN decrypts them, both failure-safe and idempotent. Settings →
//   🔒 App lock (PIN) (signed in): the native app PIN (set / change / turn
//   off) and turning off the account PIN older builds synced. Privacy policy,
//   welcome page and the 🔐 pop-up say entries are encrypted only with a PIN.
//   Touches journal.html, js/journal.js, css/journal.css, js/index.js,
//   index.html, fab.js, js/shared/i18n.js, privacy.html, welcome.html.
// v346: BB.secureStorage (js/shared/platform.js) calls the secure-storage
//   plugin's native internalGetItem/SetItem/RemoveItem. getItem/setItem/
//   removeItem only exist in the plugin's JS wrapper, so every Keychain/Keystore
//   call failed ("Failed to save PIN"; the journal key never cached).
//   Touches js/shared/platform.js, js/journal.js, js/index.js.
// v347: a signed-in journal whose key couldn't be resolved at all (no
//   Keychain copy, Standard wrap unreachable) counted nothing, so every entry
//   was dropped and it read "No entries yet" with the import offer (support
//   report 2026-10-19). _decodeFirestoreEntry now counts those in
//   _undecryptableCount too, so the journal shows the "couldn't be opened"
//   notice instead. Touches js/journal.js.
// v348: that notice gets a "Try again" (_retryJournalKey): re-fetches the
//   account's key — the Standard wrap via journalWrapKey (beats a stale device
//   key), or the journal password for a Private account — and reloads. Tried
//   once quietly 3s after a load with no key. Never mints a new key. New
//   strings journal.undecryptableRetry / undecryptableStill, 10 languages.
//   Touches js/journal.js, js/shared/i18n.js.
// v349: the banner's "📅 Last 24hrs ✓" opens the calendar's day viewer
//   (showCalDayDetail, like "View today's entry") instead of the edit form;
//   its ✏️ edits. Journal Notes step on by default for new users
//   (_DEFAULT_DISABLED_STEPS = []). Touches js/journal.js.
// v350: each entry in the journal list has → (journal.ui.openEntry, 10
//   languages) instead of ✏️; it opens the same day viewer, so long notes the
//   list cuts short can be read in full, and the viewer's ✏️ edits. Touches
//   js/journal.js, js/shared/i18n.js.
// v351: the first-launch welcome card waits while the PIN lock is up (on a
//   fresh install it could paint over it: same z-index, added later) and now
//   sits below it (9998). Touches js/index.js.
// v352: per-medicine tracking (1.44). Entries add medDoses {name: taken|
//   missed} beside the day's medication answer (old days read as one answer;
//   nothing rewritten); "Which did you miss?" chips on the medication step.
//   💊 My medicines sheet (js/journal-meds.js, css/journal-meds.css): taken
//   per medicine, missed-dose history, side effects, blood levels with a
//   chart, and the before / after comparison of a medicine change (≥21
//   logged days each side, equal windows ≤90 d, auto-filled days out, other
//   changes flagged). New encrypted settings medSideEffects / medBloodLevels
//   / medPastChanges (BB.medLog, secure-store.js). PDF: Medicines section and
//   Before / after page (each with a Leave out tick). Backup now includes
//   currentMedList and the logs (merged on restore); CSV Medicines column;
//   Bipolar UK import per medicine. Strings meds144.* in
//   js/shared/i18n-meds.js (BB.i18n.extend), 10 languages. Touches
//   journal.html, js/journal.js, js/journal-insights.js, js/index.js,
//   js/survival-kit.js, js/shared/i18n.js, js/shared/secure-store.js.
// v353: 1.44 native work. The daily reminder's five mood buttons: a tap is
//   queued by the app (no opening it) and filed, encrypted, on the next open
//   (js/shared/mood-queue.js, new; journal.js _fileReminderMoods; index.js
//   opens the journal when taps are waiting). "Unlock with Face ID / Touch
//   ID / your fingerprint" in Settings, off by default, PIN as the fallback
//   (js/shared/bio-unlock.js, new; index.js lock screen). Bipolar Anonymous:
//   Android back closes a sheet, then goes to the previous tab, then leaves
//   (js/anonymous.js; BB.a11y.closeTop in js/shared/a11y.js). Strings mq144.*,
//   bio144.*, 10 languages. Touches index.html, journal.html, js/index.js,
//   js/journal.js, js/anonymous.js, js/shared/a11y.js, js/shared/i18n.js.
// v354: Android never scheduled the daily reminder, weekly summary or
//   favourite-anniversary notifications: the plugin refuses iconColor
//   'var(--brand-primary)' ("Invalid color provided"). Now '#FF9500', and
//   smallIcon 'ic_stat_notify' (ic_notification doesn't exist). Found on the
//   emulator while testing the 1.44 reminder buttons. Touches js/journal.js.
// v355: Bipolar Anonymous Android back: with the first-run language picker
//   (or the PIN check) on top, back leaves the app instead of doing nothing
//   (BB.a11y.closeTop returns 'locked'). Checked on the emulator. Touches
//   js/anonymous.js, js/shared/a11y.js.
// v356: Continue with Apple / Continue with Google / Use a passkey or
//   security key on the Universal ID sign-in sheet (fab.js,
//   js/shared/universal-id.js). Web: Apple and Google through Supabase's
//   /authorize with PKCE (?uidReturn=1&code=…); passkeys through
//   app.unisim.co.uk/passkey-handoff (single-use code + our state in the
//   fragment). After any of them uidSignIn gets create:false and answers
//   'new' instead of making an account: "Start a new account" or "I already
//   have an account". New precached file js/shared/i18n-signin.js
//   (signin144.*, 10 languages). Privacy §6 names Apple and Google. Touches
//   fab.js, css/dark.css, index.html, journal.html, survival-kit.html,
//   privacy.html, functions/index.js. The apps need 1.44 (BBSignIn plugin).
// v357: a progress overlay while the PDF report is made (step, bar, the
//   entries being unlocked counted), with each step's time in the console.
//   js/shared/i18n-pdfprog.js (BB.i18n.extend), 10 languages. Touches
//   journal.js, journal.html, css/journal.css.
// v358: blood results on the mood charts (a 🩸 on the day of each result on
//   the life chart and the PDF's 12-month mood chart; from 6M a line for one
//   test on its own right-hand scale, with the person's own range shaded),
//   only with the new Settings tick "Show blood results on my charts"
//   (unticked; offered once after the first result). An optional "Next test
//   due" date, a "Had your lithium test?" card from that day and an optional
//   reminder on the day (phone app). A "New features" sheet for people who
//   update (js/shared/whats-new.js). New precached files
//   js/shared/whats-new.js, js/shared/i18n-blood.js, js/shared/i18n-whatsnew.js
//   (10 languages). Touches index.html, journal.html, js/index.js,
//   js/journal.js, js/journal-insights.js, js/journal-meds.js,
//   js/survival-kit.js, js/shared/secure-store.js, css/journal.css,
//   css/journal-meds.css, css/dark.css.
// v359: the New features sheet's switches show the brand colour when ON in
//   dark mode too (an ON switch stayed brown: html.theme-dark's track rule
//   had the same specificity as the :checked one and came later).
//   js/shared/whats-new.js only.
// v360: Settings → Stats now holds "Show blood results on my charts" (was on
//   the first Settings page) and Incognito Mode (was in Journal Options),
//   beside the stats start date. journal.html only.
// v361: native feel merged into main (James, 2026-10-20; branch native-feel,
//   TestFlight Bear 60-62 / Anon 46-48): js/shared/native-feel.js on every
//   page, phones only: tap a list row to open it, swipe it left for Delete;
//   pop-ups are bottom sheets that swipe down to close; swipe from the left
//   edge to go back; grouped settings rows; haptics.
// v362: the 💊 My medicines sheet holds the medicine list (add / change the
//   dose or name / remove; the old "My Medications" window is gone), and
//   💊 Medication can go on the dock (?openMeds=1 opens it from other pages).
//   journal.html, js/journal.js, js/journal-meds.js, css/journal-meds.css,
//   js/shared/i18n-meds.js, js/shared/i18n.js, js/shared/native-feel.js, fab.js.
// v363: Your Journey's last 12 months as boxes under the month calendar; a
//   tap sets the stats' window (that month + the range's months before).
//   js/journal.js, css/journal.css, js/shared/i18n.js.
// v364: native feel stage 3 (James, 2026-10-20: buttons open drawers, no tab
//   bar): survival-kit sections as drawers, Settings pages slide up as new
//   drawers (swipe down = back a page), sheets ride the keyboard, swipe
//   deletes wait behind "Deleted · Undo". js/shared/native-feel.js,
//   js/survival-kit.js, js/shared/i18n.js (common.deleted / common.undo).
// v365: Settings → Advanced is an index (Mobile, Journal, Focus mode, Stats,
//   Account); the Danger Zone page is gone, Account opens fab.js's 👤 sheet
//   (with a guest mode). journal.html, js/journal.js, css/journal.css, fab.js,
//   js/shared/native-feel.js, js/shared/i18n.js.
// v366: version 1.44 (_APP_VERSION in js/shared/brand-config.js), for the
//   1.44 builds: Bear 1.44 (63), Anonymous 1.42 (49).
// v367: energy shown against 5 = normal ("5 (Normal)", never "x/10"; the
//   PDF's 12-month energy chart grows from a line at 5), and "Missed
//   medication" for a day with one Not taken answer. js/journal.js,
//   js/shared/i18n.js, js/shared/i18n-meds.js.
// v368: My medicines fills its sheet instead of rebuilding it (the phone
//   drawer slid up twice on open and on every tap), Blood levels' date boxes
//   fit the form on iPhone, the month boxes sit above the calendar and Back
//   to today opens this month, and a closed Survival kit drawer keeps its
//   tab lit. js/journal-meds.js, css/journal-meds.css, js/journal.js,
//   css/journal.css, js/survival-kit.js.
// v369: 🧰 Survival Kit and 💬 Bipolar Anonymous in Add to dock (fab.js,
//   js/shared/i18n.js).
// v370: hold (or right-click) a dock button for "Hide … from the dock?",
//   with a one-time hint after the first Add to dock (fab.js,
//   js/shared/i18n.js); Settings' App lock buttons inline on the right
//   (journal.html).
// v371: Bipolar Anonymous easter egg: five taps on the board logo open the
//   🕹️ Bear Arcade (js/anonymous.js, anonymous.html; build-anonymous.js
//   bundles js/shared/bear-arcade.js).
// v372: dark mode — the medication and sleep-quality wheels' spacer pills
//   are transparent again instead of empty dark squares (css/dark.css).
// v373: auto-fill from health asks "Fill in the rest" (mood, medication,
//   trackers) before saving, one day or many (js/journal.js, journal.html,
//   i18n); the review step puts the bear beside the mood and date.
// v374: board admin delete / pin / publish refresh the sign-in token first and
//   say when the server refuses, instead of "Post deleted" with the post still
//   there (js/anonymous.js, i18n).
// v375: admin delete shows the post as deleted at once, and a refusal, an
//   error or 12 s without an answer puts it back with a message and a code.
// v376: My medicines no longer overshoots and drops back when it opens: the
//   ✕'s focus scrolled the overflow:hidden modal while the sheet was still
//   below the screen (js/journal-meds.js).
// v377: the phone never writes over a different journal key in the Keychain:
//   it moves to bb_user_key_stale first and every load tries it, so entries
//   an older build encrypted with it open again (js/journal.js).
// v378 (for 1.45): one reminder per medicine (js/shared/meds-reminder.js
//   rewritten, 🔔 Reminders in My medicines, new js/shared/i18n-medsrem.js;
//   the single reminder moves in; on the web while a tab is open, with a
//   notificationclick here), and Settings → Account → Change journal password
//   (js/journal.js, fab.js, new js/shared/i18n-journalpw.js). The 1.45 New
//   features entry (js/shared/whats-new.js, i18n-whatsnew.js).
// v379: the 🆘 Survival Kit and 💬 Bipolar Anonymous home buttons are on by
//   default again and show from the first saved entry (James, 2026-10-23,
//   reversing v70 / 2026-10-12); a one-time migration (bbHomeBtnsV 2 +
//   userSettings.homeBtnsVersion 2) turns both on for everyone, and a later
//   "off" in Profile → Customise is kept across devices. The NEW pill went;
//   the journal's 🧰 shows from step 3; a 1.45 New features note says where
//   they are. Touches js/index.js, js/journal.js, js/shared/brand-config.js,
//   whats-new.js, i18n.js, i18n-whatsnew.js, css/index.css.
// v380: Bipolar Anonymous — the first mention of each medicine in a member's
//   post or reply links to its wiki card (new js/shared/med-links.js, precached:
//   dictionary of generic / brand / local / misspelt names → the 8 medicine
//   pages, render-time DOM links, crisis + admin + announcement exclusions,
//   "Don't link medicine names" in the Medication sheet). translate.js fires
//   bb:ttchange when it swaps a post's text so the links are laid on again.
//   Touches anonymous.html, js/anonymous.js, css/anonymous.css,
//   scripts/build-anonymous.js.
// v381 (for 1.45): 🤏 Some on the medication question — "Which did you take?"
//   with each medicine's dose (js/journal-meds.js openSome; entries gain medSome
//   + medAmounts, encrypted with the entry), the life chart's 💊 Dose markers,
//   Different doses in My medicines, Compare and the PDF, a 1.45 New features
//   note. New js/shared/i18n-medsome.js (pushed first: v380 already listed it).
//   Touches journal.html, index.html, js/journal.js, js/journal-insights.js,
//   js/shared/whats-new.js, css/journal-meds.css.
// v382: version 1.45 (_APP_VERSION in js/shared/brand-config.js), for the
//   1.45 TestFlight builds: Bear 1.45 (65), Anonymous 1.43 (50).
// v383 (for 1.46): 🌬️ Breathing — five guided exercises with a circle, a
//   breath sound and a favourite (new js/shared/breathing.js +
//   i18n-breathe.js, precached), a Survival Kit section (#breathing), the
//   journal's opt-in "A minute of slow breathing?" line after a mood other
//   than Stable (5) with its Settings switch (userSettings.breathPromptsEnabled),
//   and the 1.46 New features entry (a link to the kit + the switch).
//   Touches survival-kit.html, journal.html, index.html, js/journal.js,
//   js/index.js, js/survival-kit.js, js/shared/whats-new.js,
//   js/shared/native-feel.js, css/survival-kit.css, css/journal.css, css/dark.css.
// v384: version 1.46 (_APP_VERSION in js/shared/brand-config.js), for the
//   1.46 TestFlight build: Bear 1.46 (66) (internal only; Anonymous unchanged).
// v385: Bipolar Anonymous auto-translate no longer leaves a post in the
//   language it was written in (James, 2026-10-26 — a Portuguese post in
//   General on his iPhone). js/shared/translate.js: an answer is applied to
//   every copy of that text on screen, so a re-render while the call is out
//   (the cached then the server snapshot, on every open and resume) no longer
//   strands the fresh card; a failed call is retried (3 s / 10 s / 30 s / 90 s,
//   and when the network or the app comes back) instead of only on the next
//   re-render; "unavailable" / the daily budget are asked about again after
//   10 minutes instead of never this session. Test: scripts/test-translate.mjs.
// v386: 🗓️ Your week — a few plain sentences about the last 7 days at the top
//   of Personalised feedback, worked out on the device (new js/journal-week.js
//   + js/shared/i18n-week.js, precached). Touches journal.html, js/journal.js,
//   css/journal.css, css/dark.css. Tapping the Sunday summary opens it.
// v387: 📣 Send feedback — "Keep me informed about my submission" now shows
//   the email box and needs an address (or an account email), like Support;
//   a guest's Idea or Comment could ask to be kept informed with nowhere to
//   reply. Tapping the switch's words now turns it on (it flipped straight
//   back off). Touches fab.js.
// v388: 🐻 My safety plan → "Show on my phone's lock screen" → new unticked
//   "Include my last few moods": the 3 latest days of bb_recentMoods on the
//   iOS widget / Android card, never with a PIN or Incognito on. Touches
//   js/shared/safety-plan.js, js/shared/i18n.js (10 languages), js/journal.js.
// v389: 🛟 My safety plan from any page: a row in the 🆘 Crisis Support sheet
//   (from the PIN screen only when the plan shows there) and an optional
//   🛟 dock button (fab.picker.safetyplan*, 10 languages). Touches fab.js,
//   js/shared/safety-plan.js (showsOnLock), js/shared/i18n.js, css/dark.css.
// v390: Bipolar Anonymous daily topic — one left unanswered for 24 hours now
//   gives way to the next topic on the next UTC day (it used to stay until
//   someone replied). The empty one is deleted, as before. Touches
//   js/anonymous.js (decideDailyTopic, maybePostDailyTopic).
// v391: Bipolar Anonymous announcements (only) may carry a picture: the admin
//   attaches one in the compose sheet, it is shrunk to a JPEG on the device
//   and kept in bbAnonPostImages by adminAnonPost; tap opens it full screen.
//   Touches anonymous.html, css/anonymous.css, js/anonymous.js,
//   js/shared/i18n.js (anon.ux.photo*, 10 languages).
// v392: A signed-in journal save no longer waits for the server to confirm
//   it. On a weak signal Save sat there looking frozen (support report, iOS
//   1.41) while the entry was already queued in Firestore's offline cache;
//   after 4 s it now carries on as saved with a "Saved on this device" note
//   (_awaitEntryWrite), and the save buttons dim and pulse while a save is
//   under way. Touches js/journal.js, css/journal.css,
//   js/shared/i18n.js (journal.toast.savedOnPhone, 10 languages).
// v393: version 1.47 (_APP_VERSION in js/shared/brand-config.js), for the
//   App Store build Bear 1.47 (68): the v392 save fix (Anonymous unchanged).
// v394: Board: press and hold a post, then Delete / Unpin / SOS / Report /
//   Mute did nothing on an iPhone (James's video, 2026-10-30). The long press
//   left its "swallow the next click" flag set (an iPhone sends no click
//   after one), and it swallowed the sheet's click on the post's hidden
//   button. Now only a real click within 600 ms of the lift is swallowed.
//   Touches js/anonymous.js (bindLongPress); scripts/test-anon-longpress-sheet.mjs.
// v395: Bipolar Anonymous: the comment box grows as you type; a comment
//   being written comes back when its thread is reopened (cleared once a
//   comment is sent anywhere); ❤️‍🩹 Support beside 💛 (posts' `supports`,
//   firestore.rules supportOk, Anon_supported on the device, in orange); the
//   built-in 12 Steps announcement is gone. Touches js/anonymous.js,
//   css/anonymous.css, js/shared/i18n.js (a11y.supports,
//   anon.toast.cantSupportOwn; annTwelveSteps removed), js/index.js and
//   js/journal.js (Anon_supported on the clear lists).
// v396: Awareness days (James, 2026-11-02): World Bipolar Day (30 March),
//   World Mental Health Day (10 Oct) and, in the UK, Time to Talk Day (first
//   Thursday of February). A countdown card from 5 days before on the home
//   page and at the top of the board's General feed; on the day Bipolar
//   Bear's home wears the day's colours. ✕ hides it until next year. New
//   precached files js/shared/awareness.js, js/shared/i18n-awareness.js;
//   touches index.html, anonymous.html, js/index.js, js/anonymous.js,
//   css/index.css, scripts/build-anonymous.js.
// v397: Holidays join the awareness days (James, 2026-11-02): Halloween
//   (31 Oct, lavender to pumpkin), Christmas Day (25 Dec, snowy blue) and New
//   Year's Day (1 Jan, champagne gold; its countdown starts 27 Dec), with
//   gentle words. Touches js/shared/awareness.js, js/shared/i18n-awareness.js.
// v398: Christmas is a longer festive period (James, 2026-11-02: "from 5
//   December"): its countdown and snowy colours both run from 5 December;
//   New Year's countdown starts on Boxing Day. The Christmas card also asks
//   "Feeling lonely this Christmas?" with "Talk to someone" (the crisis
//   sheet for the phone's country) and Bipolar Anonymous (on the board:
//   "Say hello here", a new post). Touches js/shared/awareness.js,
//   js/shared/i18n-awareness.js.
// v399: Release Bear 1.48 (69) + Bipolar Anonymous 1.44 (52)
//   (scripts/bump-version.sh 69: _APP_VERSION 1.48). Same files as v398.
// v400: Admin-only "🎨 Preview event themes" (James, 2026-11-02): a sheet
//   on the home's profile modal, shown only to inbox@jamesmarkey.co.uk, that
//   previews each awareness day / holiday (first countdown day, Tomorrow, On
//   the day) on this device for 24 h. Touches js/shared/awareness.js,
//   index.html, js/index.js.
// v401: The journal form opens without jumping, flashing or buzzing
//   (2026-11-02). The mood wheel was centred in a setTimeout(0), so one frame
//   painted Manic under the dial with an empty hero before it snapped to
//   Stable: it is now centred before the first paint. The wheel's first colour
//   wash skips the card's background fade (it flashed cream → tint on open and
//   on every Health re-render), and the automatic Health imports on open no
//   longer buzz the phone (only a tap on Sync does). Touches js/journal.js.
// v402: Awareness days (James, 2026-11-02): the card swipes away (✕ or swipe
//   hides the card only; the colours stay), the day's emoji sits on the logo
//   for the whole countdown, a burst of the day's emoji floats up from the
//   bottom bar on the day, and Halloween gets spider webs, pumpkins and bats.
//   Touches js/shared/awareness.js.
// v403: Popups scroll, several missing days, no "Hide this button" (James,
//   2026-11-03). Dock popups taller than the phone scroll inside themselves,
//   and "Add to dock" keeps its title and Cancel while the list scrolls
//   (fab.js). Opening the journal with the current day and at least one more
//   unlogged asks "N entries missing": ✨ Auto-fill all (the auto-complete,
//   current day included) or ✍️ Fill them in myself, which asks "Continue
//   with <next day>?" after each save (js/journal.js, journal.html, new
//   js/shared/i18n-missing.js). The "🙈 Hide this button" links are gone from
//   every dock sheet, the arcade, My medicines and the home's WhatsApp sheet:
//   holding a dock button hides it (fab.js, index.html, js/journal-meds.js).
// v404: Bipolar Anonymous (James, 2026-11-03): a post being written comes
//   back after its sheet is closed (in memory, until posted or the app
//   closes); a hint shown while a sheet is open (the "wait for a reply" after
//   a second comment) now shows on the sheet instead of behind it; 💛 and ❤️‍🩹
//   on replies (firestore.rules comments match: likes / supports ±1); the
//   greeting + check-in swipes away (or ✕) until the next day; tap another
//   bear on the scale to change today's check-in (anonMoodCheckin `from`,
//   functions deploy); the App Store / Play review card at a good moment
//   (Bipolar Anonymous app 1.45, @capacitor-community/in-app-review). Touches
//   js/anonymous.js, css/anonymous.css, js/shared/i18n.js.
// v405: Journal medication step (2026-11-04): tapping a medicine to mark it
//   missed now makes the day 🤏 Some until every medicine is missed (then Not
//   taken), instead of jumping straight to Not taken; the chips stay on screen
//   while the answer is Some, and focus mode waits for Next. js/journal.js.
// v406: Bipolar Anonymous (2026-11-04): refusing an announcement suggestion
//   clears it from the refusing device at once. The author's "Not published"
//   card is keyed by device, so a suggestion written on the admin's own phone
//   stayed on the board after it was refused there. js/anonymous.js.
// v407: Journal (2026-11-06): quick notes go into the next new entry's notes
//   (no longer a box above the mood picker, unreadable in dark mode) and leave
//   the list once it is saved; the medication step shows the per-medicine
//   chips from the start, a missed one moves the wheel to 🤏 Some, and
//   "Which ones?" is gone. js/journal.js, js/shared/i18n.js, fab.js.
// v408: Track Data (2026-11-06): ✏ on Goals, Budget and Emotions opens the
//   same edit-name row as the other fields, with the name locked (🔒) and
//   Delete… under it; the three show a 🔒 in the list. journal.ui.nameLocked
//   in 10 languages. js/journal.js, js/shared/i18n.js.
// v409: Track Data (2026-11-06): each tracker shows how many entries hold an
//   answer for it, beside its switch (1+ / 10+ / 100+ / 1k+ / 10k+; the exact
//   number on long-press and for screen readers). js/journal.js.
// v410: Track Data (2026-11-06): deleting Alcohol or Added Sugar with its data
//   leaves an empty "[Add a name]" slot (bbFieldBlank_<pref>, this device)
//   instead of the same row under its default name; switching the slot on
//   asks for a name first. journal.ui.addName in 10 languages.
// v411: Bipolar Anonymous (2026-11-06): each tab always loads its pinned post
//   (its own listener), and asks for the newest 60 posts, falling back to the
//   old unordered query until the (tab, timestamp desc) index in
//   firestore.indexes.json is deployed. js/anonymous.js.
// v412: Life chart (2026-11-06): the 💊 "different dose" marker only for a
//   medicine taken at another amount (doseChanged), not a skipped one (the
//   Meds row's Took some already shows it); the same for the PDF and
//   before/after "different dose" lists; the 💊 is about one day wide.
//   js/journal-meds.js, js/journal-insights.js.
// v413: Bipolar Anonymous (2026-11-08): @ tags in a thread, from the people
//   who have posted in it; a tag keeps {ref, name} and shows the current
//   name of the post / reply it points at, so a Monika change carries
//   through. A Monika change now renames the member's own replies too (needs
//   the commentRenameOk rule deployed). js/anonymous.js, anonymous.html,
//   css/anonymous.css, js/shared/i18n.js, firestore.rules.
// v414: Several days missing after a quick check-in (2026-11-11): a
//   ?mood= link (home bears / widget) no longer skips the question; the mood
//   lands first and the question comes once that entry is saved ("Saved. N
//   earlier days are missing"). js/journal.js, js/shared/i18n-missing.js.
// v415: Health sync never suggests "Too much" energy from steps (2026-11-11):
//   _energyFromSteps tops out at "More than usual" (7) for 10k+ steps; 20k+
//   used to give "Too much" (10). js/journal.js.
// v416: Bipolar Anonymous announcements are no longer swept after 7 days
//   (2026-11-16): cleanOldPosts skips tab 'announcements'; privacy.html §8
//   wording in every language. js/anonymous.js, js/shared/i18n.js.
// v418: Scale trackers (2026-11-18, Monika's feedback): a custom tracker's
//   type button in Track Data cycles Y/N → N/Y → scale; a scale tracker asks
//   −2 … +2 on a small slider (stored '-2'…'2'). js/journal.js, css/journal.css,
//   js/shared/i18n.js.
// v419: Scale trackers made for thumbs (2026-11-18, James): two lines, name
//   with ✕ Clear, then a full-width slider with a 32px thumb and the numbers
//   −2 … +2 underneath as 44px tap targets. js/journal.js, css/journal.css.
// v420: Scale trackers lose the Clear button (2026-11-18, James): tap the
// handle (or the "0") when it's already on 0 to clear the answer.
// Also: a field's answer type (Y/N, N/Y, scale) locks once it has an answer,
// and deleting a tracker with no answers skips the stop / delete-data sheet.
// v421: Quick note and trackers (2026-11-18, James): the quick-note box grows
//   as you write and opens on the note not yet in an entry, to add to it; a
//   reversed tracker's Yes has no ✅; a scale's name sits in the name column;
//   any emoji can be typed for a tracker. fab.js, js/journal.js,
//   css/journal.css, js/shared/i18n.js.
// v422: Track Data edits save as you go, no Save button; ✕ puts the name and
//   emoji back (2026-11-18, James). Scale trackers: tap the handle again to
//   clear at any value (and the chosen number again), from our own touch /
//   pointer tap detection, since iOS doesn't reliably click a range thumb.
//   js/journal.js.
// v423: Track Data's Done reads "Save and close" while an edit row has a
//   change; the scale is two rows (slider + numbers), the Less / Normal / More
//   line dropped and the numbers pulled up (2026-11-18, James). journal.html,
//   js/journal.js, css/journal.css, js/shared/i18n.js.
// v424: the scale's numbers start below the handle, so the dot never covers
//   them and grabbing it drags the slider (2026-11-19, James). css/journal.css.
// v425: Breathing: tap the circle to start / stop (the Start button went, a
//   hint under the circle says it); dark mode gets a deeper circle and light
//   words so "Ready when you are" reads (2026-11-19, James).
//   js/shared/breathing.js, js/shared/i18n-breathe.js.
// v426: focus mode's Additional tracking no longer moves on by itself once
//   every tracker is answered; it waits for Next, so Track Data stays in reach
//   (2026-11-19, James). js/journal.js.
// v427: Breathing has no Favourite button; double-tap an exercise's tab to
//   star it (again to unstar). The scale's chosen number keeps 28px under the
//   phone "button min-height 44px" rule, so it no longer runs into the next row
//   (2026-11-19, James). js/shared/breathing.js, css/journal.css.
// v428: Breathing asks the iPhone app ("breathAudio" handler) for a
//   playback + mix-with-others audio session while the player is open, so its
//   sound follows the volume buttons, not the silent switch (2026-11-19, James).
//   js/shared/breathing.js. Needs the native build with the handler.
// v429: the dock's + picker offers 🌬️ Breathing (opens the player on the
//   favourite) and 🏠 Home (the home page, or back to its top), 10 languages
//   (2026-11-19, James). fab.js, js/shared/i18n.js.
// v430: phone navigation at the bottom (owner rule 2026-11-19). The dock puts
//   🏠 Home in slot 2 unless that slot is customised (an `auto` extra, hidden
//   by holding it: bbHomeFabHidden); the Survival Kit's section tabs move to
//   a strip fixed above the dock below 768px; Bipolar Anonymous's bottom bar
//   gains 📖 Wiki and its header tabs go below 768px. fab.js, js/index.js,
//   js/journal.js, css/survival-kit.css, js/survival-kit.js, anonymous.html,
//   css/anonymous.css, js/anonymous.js, js/shared/i18n.js.
// v431: Bipolar Anonymous's 📢 tab opens on a built-in card: Bipolar Bear is
//   on iPhone and Android, with the localised feature graphic
//   (images/announcements/) and App Store / Google Play badges, 10 languages
//   (2026-11-19, James). Hidden inside the Bear phone app. js/anonymous.js,
//   css/anonymous.css, js/shared/i18n.js, scripts/build-anonymous.js.
// v432: the 📢 tab's built-in cards run Welcome first, then the Bear store
//   card; the Welcome now always shows, not only on an empty board
//   (2026-11-19, James). js/anonymous.js.
// v433: 😴 My usual sleep (Journal Options): a range, 6–10 h in halves, that
//   the sleep bands follow everywhere (colours, the five coarse choices, the
//   Bear's estimate, the Health-based mood guess, insights, the short-sleep
//   warning); not set = 7–9 h, the old bands. Synced encrypted (secure-store
//   SETTINGS). From a member's idea (2026-11-19, James). js/shared/sleep-target.js
//   (new, precached), js/journal.js, js/journal-insights.js, journal.html,
//   js/shared/secure-store.js, js/index.js, js/survival-kit.js.
// v434: 🌬️ the journal's breathing prompts are on by default; Settings' switch
//   is now "Stop breathing prompts" (ticked = off; breathPromptsEnabled '0' =
//   stopped, unset = on; Reset settings turns them back on). The 1.46 New
//   features line is a note, no switch. And Stats' 🩸 "Show blood results"
//   loses "on my charts" (the description already says so). 10 languages
//   (2026-11-20, James). js/shared/breathing.js, js/journal.js, js/index.js,
//   js/shared/whats-new.js, js/shared/i18n-breathe.js, js/shared/i18n-blood.js,
//   journal.html, survival-kit.html.
// v435: Bipolar Anonymous: the bottom bar is the board's only navigation
//   (📢 ✏️/🔍 💬 📖); the header's tab strip is gone on every screen size, and
//   ℹ️ About + 🔒 privacy moved into the moniker sheet. Announcements opens with
//   "Are you looking for the chat? Click here" → General. 10 languages
//   (2026-11-20, James). anonymous.html, js/anonymous.js, css/anonymous.css,
//   js/shared/i18n.js.
// v436: 😴 My usual sleep's Use it fills in an hour-wide range around the
//   last 30 nights' usual (7.5 h → 7–8 h) instead of one value (7.5 to 7.5);
//   the button says the range ("Use 7–8 h"), and a single-value setting gets
//   the offer again. 10 languages (2026-11-20, James).
//   js/shared/sleep-target.js (suggest), js/journal.js.
// v437: new users start with one additional tracker, 💪 My Confidence, a
//   scale, written as their own tracker (customTrackingFields), not a locked
//   built-in, so they can rename, retype, switch off or delete it. Seeded once
//   per device for a new user only (bbStarterTrackers). 10 languages
//   (2026-11-20, James). js/shared/starter-trackers.js (new; index.html,
//   journal.html), js/journal.js + js/index.js reset lists.
// v438: the Survival Kit has a 📈 Additional tracking section (tab, banner
//   under Breathing, #tracking): the journal's Track Data trackers on the same
//   storage — switch each on / off, rename + emoji, add one with its answer
//   type, the ➕ Additional step's switch when it's off. Delete… and answer-
//   type changes open the journal (journal.html?openTrackData=1 | <tid>),
//   since they need the opened entries. 10 languages (2026-11-20, James).
//   js/shared/tracking-manager.js + js/shared/i18n-tracking.js (new;
//   survival-kit.html), js/survival-kit.js (sign-in load), js/journal.js,
//   css/survival-kit.css, css/dark.css.
// v439: focus mode's "Saving draft…" / "✓ Draft saved" shows in place of
//   "Step 4 of 7" (under the dots) for a moment, instead of under the step,
//   where a tall step (three medicine chips, Next, Manage medications) ran
//   over it and it sat beside a chip (2026-11-20, James). journal.html,
//   js/journal.js showDraftStatus.
// v440: Bipolar Anonymous's check-in counts the last 24 hours instead of
//   resetting at UK midnight: the board adds up hourly totals for the last 24
//   hours, and your check-in lasts 24 hours (anonMoodCheckin, deployed
//   2026-11-21). js/anonymous.js, js/journal.js, js/shared/i18n.js (wording,
//   10 languages).
// v441: Bipolar Anonymous: "Announcements" / "Wiki" titles at the top of those
//   pages (not the chat), and inside the Bipolar Bear app, where the store
//   card is hidden, a "provided free of charge by UNI·SIM" card with the
//   UNI·SIM logo linking to the Everyday Apps on unisim.co.uk (2026-11-21,
//   James). anonymous.html, js/anonymous.js, css/anonymous.css,
//   js/shared/i18n.js, images/announcements/unisim-free.jpg (new).
// v442: that card's picture now shows the Universal PDF, QR, Jukebox and
//   Images icons under the UNI·SIM logo (2026-11-21, James); renamed
//   images/announcements/unisim-apps.jpg so no cache keeps the old one.
// v443: the journal's 🧰 Survival Kit button moves to just above the dock on a
//   phone (<768px), labelled, instead of the top-right corner (BRANDING.md
//   "On a phone, navigation sits at the bottom", 2026-11-21); it steps aside
//   when 🧰 is already on the dock. journal.html, css/journal.css, fab.js.
// v444: _APP_VERSION 1.49 for the Bear 1.49 (70) / Anonymous 1.46 (54) store
//   builds (2026-11-21). js/shared/brand-config.js.
// v445: auto-fill's "Fill in the rest" offers 🤏 Some on the medication row
//   (two or more medicines): tap the medicines that were skipped and each
//   filled day records them (medSome + medDoses; all skipped → Not taken, the
//   skipped one not on that day's list → Taken). Before, the only in-between
//   answer was Unsure for everything (2026-11-24, James). js/journal.js
//   _afMedNames / _afMedFields; strings reused (medSome.some, meds.whichMissed).
// v446: Bipolar Anonymous 1.47 for App Review (1.46 refused 2026-11-24):
//   🙈 Mute becomes 🚫 Block, which also files a report (bbAnonReports type
//   'block', emailed to the moderators by onAnonReportCreated) and drops the
//   person's replies from the open thread at once; in the iPhone app the Bear
//   store card shows only the App Store badge and iPhone-only text, and the
//   privacy links add ?app=ios, where privacy.html swaps its three Android /
//   Google Play lines. anonymous.html, js/anonymous.js, js/shared/i18n.js
//   (10 languages), privacy.html, functions/index.js.
// v447: 💊 Personalised feedback looks at each medicine on its own: for a
//   medicine with 5+ days not taken and 5+ taken in the period, a card sets
//   the days it wasn't taken beside the days it was (that day and the day
//   after: mood, sleep the night after, sleep quality, energy, anxiety,
//   stress, irritability), with counts, only clear differences (Fisher /
//   permutation p <= 0.1), and "a pattern, not proof; talk to your
//   prescriber". Worked out on the device from medDoses (2026-11-25, James).
//   The overall medication card now compares answered days only. New
//   js/journal-medlink.js + js/shared/i18n-medlink.js (precached),
//   journal.html, js/journal.js.
// v448: "leave a review" links, inside the phone apps only (James, 2026-11-25:
//   more store reviews): a line in Bipolar Bear's Send Feedback sheet that
//   opens the existing review card, and a block in Bipolar Anonymous's About
//   sheet with that store's write-a-review link. New js/shared/i18n-rate.js
//   (precached), fab.js, anonymous.html, js/anonymous.js.
// v449: Bipolar Anonymous post fixes (James, 2026-11-24): the bottom bar has
//   an outline; posts and replies stop at 2,000 characters with a live count
//   near the limit (rules keep 10,000 for older builds); line breaks show as
//   typed (blank runs collapse, ends trimmed, 30 lines at most). css/
//   anonymous.css, js/anonymous.js, firestore.rules, functions (poll text 2,000).
// v450: Bipolar Anonymous: the admin (as Bipolar Bear Admin) can add a song
//   to a post, as a Spotify / Apple Music / YouTube / SoundCloud link (James,
//   2026-11-26). Members tap Play for the service's own player (nothing loads
//   before that) or Open in …. adminAnonPost checks the link; rules refuse
//   `audio` on device-written posts. anonymous.html, css/anonymous.css,
//   js/anonymous.js, js/shared/i18n.js (10 languages), functions, rules.
// v451: Personalised feedback judged by distance from stable (DOCS §2.36):
//   the sleep → mood, medication, steps, exercise and outside cards say
//   "closer to stable", never "higher"; auto-filled days left out of every
//   card; new sleep quality → mood card. New js/shared/i18n-steady.js
//   (precached), journal.html, js/journal.js, js/journal-insights.js.
// v452: Bipolar Anonymous fills a 440pt iPhone Pro Max (the board was capped
//   at 430px, leaving a bar each side; also why the App Store iPhone shots
//   looked wrong). css/anonymous.css.
// v453: Bipolar Anonymous: a member who taps ✏️ on Announcements is taken to
//   the General chat and writes an ordinary post there; only the admin writes
//   announcements (James, 2026-12-05). Refresh precached js/anonymous.js.
// v454: Bipolar Anonymous: new admin announcements show at the top of
//   Announcements, newest first, above the welcome and Bear cards (James,
//   2026-12-05). Refresh precached js/anonymous.js.
// v455: Bipolar Anonymous: the admin can post an announcement with no
//   reactions or no comments (two unticked boxes in the composer), and a
//   built-in ✨ New features update card sits under the welcome (James,
//   2026-12-06). Refresh precached anonymous.html, js/anonymous.js,
//   js/shared/i18n.js, css/anonymous.css.
// v456: Scale trackers (−2 … +2) in the medicine before / after comparison
//   (their average) and as a line on the life chart, picked under Tracker
//   line (James, 2026-12-10). Refresh precached js/journal-meds.js,
//   js/journal-insights.js, js/shared/i18n.js, css/journal.css, css/dark.css.
// v457: A calmer 🕹️ Bear Arcade (a member called it addictive casual games;
//   James, 2026-12-11): Snake, Flappy and Bricks gone, no best scores, an
//   intro on what the games are for, a break card every 10 minutes of play
//   and a late-night card; off the default dock (kept where it was used).
//   Refresh precached js/shared/bear-arcade.js, fab.js, js/shared/i18n.js,
//   js/anonymous.js.
// v458: The Bear Arcade is now 🧠 Brain Exercises (James, 2026-12-11:
//   "change the name and icon from games to exercises and a brain"), and the
//   New features sheet's 1.50 note thanks the member whose anonymous feedback
//   started it. Refresh precached js/shared/bear-arcade.js, fab.js,
//   js/shared/i18n.js, js/shared/whats-new.js.
// v459: Release 1.50 (build 71; Android versionCode 71): _APP_VERSION 1.50 in
//   brand-config.js, so the 1.50 New features note (Brain Exercises) shows.
// v460: Brain Exercises: What's Missing? replaces Self-care Catch (James,
//   2026-12-12: catching falling things didn't exercise memory). Refresh
//   precached js/shared/bear-arcade.js, js/shared/i18n.js.
// v461: Brain Exercises are all memory now: Bear Spots replaces Stay Stable and
//   Same as Before? (n-back) replaces Sleep Guard (James, 2026-12-12). Refresh
//   precached js/shared/bear-arcade.js, js/shared/i18n.js.
// v462: Bipolar Anonymous: no Announcements tab (they sit at the top of General;
//   the admin ticks "📢 Post as an announcement"), a 🧰 Survival Kit sheet right
//   of 📖, and ✏️ as the big disc out of the pill's left end (James,
//   2026-12-12). New features card updated. Refresh precached anonymous.html,
//   css/anonymous.css, js/anonymous.js, js/shared/i18n.js.
// v463: Bipolar Anonymous keeps the whole post being written (poll, ticks), a
//   tap outside only nudges the sheet, a swipe down needs a longer pull, and
//   closing says "Draft kept". Bear dock: hold and drag to move a button, drop
//   it on "Remove from dock" just above the bar (Undo) (James, 2026-12-12).
//   Refresh precached fab.js, js/anonymous.js, css/anonymous.css,
//   js/shared/native-feel.js, js/shared/i18n.js.
// v464: Bear dock: the click after letting go of a held button is swallowed
//   however long it was held or dragged (a 2.5 s hold, or a slow drag, used to
//   open the button under the finger). Refresh precached fab.js.
// v465: Event themes (James, 2026-12-12): the board wears the day's colours
//   behind the posts, its logo emoji and the burst, like Bear's home; anyone can
//   turn a theme off for good ("Turn off this theme" on the card, or the Event
//   themes sheet in the board's menu and Bear's home settings, bbAwareThemeOff).
//   Refresh precached js/shared/awareness.js, js/shared/i18n-awareness.js,
//   js/anonymous.js, anonymous.html, index.html, js/index.js.
// v466: Release Bipolar Bear 1.50 (build 72) and Bipolar Anonymous 1.48 (56): the
//   store builds carry v460-v465 (memory exercises, board without Announcements,
//   drafts kept, dock drag, event themes with an off switch).
// v467: Bear's home says "You have 1 new message" on the Bipolar Anonymous card
//   for someone who hasn't joined; their first moniker opens a welcome message on
//   the board (James, 2026-12-12). Refresh precached js/index.js, css/index.css,
//   js/anonymous.js, css/anonymous.css, js/shared/i18n.js. In Bear 1.50 (72) and
//   Anonymous 1.48 (56).
// v468: Bear's home holds "You have 1 new message" back the first time the
//   Bipolar Anonymous card is seen; it arrives on a later open or after 3 hours
//   (James, 2026-12-12). Refresh precached js/index.js.
// v469: Brain Exercises count down 10 minutes in the top bar, then close for
//   12 hours with only Back to the app (James, 2026-12-12; was a suggested
//   break with Carry on). Refresh precached js/shared/bear-arcade.js,
//   js/shared/i18n.js.
// v470: Bipolar Anonymous hides every announcement at the top of General for
//   now, the admin's and the built-in cards (James, 2026-12-16;
//   SHOW_ANNOUNCEMENTS in js/anonymous.js). Refresh precached js/anonymous.js.
// v471: on a themed board (Christmas and the other days) Today's topic card
//   is solid pale yellow instead of see-through, so the snow and blue no longer
//   make it hard to read (James, 2026-12-16). Refresh precached
//   js/shared/awareness.js.
// v472: Release Bipolar Bear 1.51 (74) and Bipolar Anonymous 1.49 (58), web
//   v471 (announcements hidden, solid topic card on themed boards):
//   _APP_VERSION 1.51. Refresh precached js/shared/brand-config.js.
// v473: Bipolar Anonymous: a pinned post has an ✕ that hides it for that
//   person (this device) until someone comments on it again (James,
//   2026-12-17; bbAnon_pinHidden). Refresh precached js/anonymous.js and
//   css/anonymous.css.
// v474: Bipolar Anonymous: the admin's Post as an announcement is back; the
//   newest announcement shows first in General until each person has seen it
//   once, one card only (James, 2026-12-17; bbAnon_annSeen). Refresh
//   precached js/anonymous.js.
// v475: journal: with yesterday and just one more day missing, no "Auto-fill
//   all" for a single day; saving yesterday asks "Continue with <that day>?"
//   (James, 2026-12-19). Refresh precached js/journal.js.
// v476: welcome pages: "Get the app" opens a Download menu (App Store,
//      Google Play, web). Touches welcome.html, welcome-anonymous.html,
//      css/welcome.css, js/welcome.js, js/shared/i18n.js.
// v477: the Download menu opens on mouse hover. Touches js/welcome.js.
// v478: every UK crisis line on the "You matter" card and in the Survival Kit;
//      the board's daily topic comes from the server; privacy policy: posts
//      are checked automatically for signs of a crisis. Touches journal.html,
//      survival-kit.html, privacy.html, js/journal.js, js/survival-kit.js,
//      js/anonymous.js, js/shared/crisis.js, js/shared/i18n.js.
// v479: welcome pages: the picture carousels use their own copies in
//       images/landing/ (three had gone missing when the store pictures were
//       renamed). scripts/test-landing-images.mjs checks every picture exists.
// v480: the UK's crisis lines (Samaritans, Shout, NHS 111) everywhere, with the
//      NHS's own wording for 111; the Depressed descriptions name the lines for
//      the reader's country. Touches journal.html, survival-kit.html,
//      anonymous.html, fab.js, js/journal.js, js/survival-kit.js,
//      js/anonymous.js, js/shared/crisis.js, js/shared/safety-plan.js,
//      js/shared/i18n.js.
// v481: the "update available" banner, the sleep sync messages and the daily
//      budget line in all ten languages; the mood, energy and sleep sliders
//      read out what they are set to. Touches js/shared/version-check.js,
//      js/shared/i18n.js, js/journal.js, journal.html.
// v482: Bipolar Anonymous: a post or reply waiting for a check (hiddenForReview).
//      Touches js/anonymous.js, js/index.js, js/shared/i18n.js, css/anonymous.css.
// v483: New features: somebody who skipped releases sees everything they missed.
//      Touches js/shared/whats-new.js.
// v484: Bipolar Anonymous: closing a half-written post or comment asks before
//      discarding it. Touches anonymous.html, js/anonymous.js,
//      js/shared/native-feel.js, js/shared/i18n.js, css/anonymous.css.
// v485: a review row in Customise and in Settings ▸ Advanced, phone apps only.
//      Touches index.html, journal.html, js/index.js, js/journal.js.
// v486: An agreed plan per medicine (medAgreedPlans): not taking it for now, or a
//   lower dose, agreed with the prescriber, counts as taken. New
//   js/shared/i18n-medplan.js.
const CACHE_NAME = 'bipolarbear-v486';

/**
 * Files that should be available offline. Each entry is precached on `install`.
 * Keep entries to ones we always want offline; per-request caching below
 * picks up everything else as the user navigates.
 */
const STATIC_ASSETS = [
  './welcome.html',
  './welcome-anonymous.html',
  './index.html',
  './journal.html',
  './survival-kit.html',
  './anonymous.html',
  './privacy.html',

  // FAB dock + page-specific JS (extracted from inline scripts in Phase 4).
  './fab.js',
  './js/welcome.js',
  './js/index.js',
  './js/journal.js',
  './js/journal-insights.js',
  './js/journal-week.js',
  './js/journal-meds.js',
  './js/journal-medlink.js',
  './js/survival-kit.js',
  './js/anonymous.js',

  // Shared modules — small, loaded by every page.
  './js/shared/platform.js',
  './js/shared/debug.js',
  './js/shared/brand-config.js',
  './js/shared/firebase-config.js',
  './js/shared/onboarding.js',
  './js/shared/medications.js',
  './js/shared/med-links.js',
  './js/shared/version-check.js',
  './js/shared/i18n.js',
  './js/shared/i18n-meds.js',
  './js/shared/i18n-signin.js',
  './js/shared/i18n-pdfprog.js',
  './js/shared/i18n-blood.js',
  './js/shared/i18n-whatsnew.js',
  './js/shared/crisis.js',
  './js/shared/safety-plan.js',
  './js/shared/translate.js',
  './js/shared/guest-data.js',
  './js/shared/secure-store.js',
  './js/shared/native-feel.js',
  './js/shared/user-count.js',
  './js/shared/universal-id.js',
  './js/shared/auth-splash.js',
  './js/shared/anon-push.js',
  './js/shared/meds-reminder.js',
  './js/shared/i18n-medsrem.js',
  './js/shared/i18n-medsome.js',
  './js/shared/i18n-medplan.js',
  './js/shared/i18n-journalpw.js',
  './js/shared/i18n-missing.js',
  './js/shared/pin-guard.js',
  './js/shared/pin-reauth.js',
  './js/shared/mood-queue.js',
  './js/shared/bio-unlock.js',
  './js/shared/whats-new.js',
  './js/shared/awareness.js',
  './js/shared/i18n-awareness.js',
  './js/shared/i18n-rate.js',
  './js/shared/breathing.js',
  './js/shared/i18n-breathe.js',
  './js/shared/tracking-manager.js',
  './js/shared/i18n-tracking.js',
  './js/shared/sleep-target.js',
  './js/shared/starter-trackers.js',
  './js/shared/i18n-week.js',
  './js/shared/i18n-medlink.js',
  './js/shared/i18n-steady.js',
  './js/shared/bear-arcade.js',
  './js/shared/a11y.js',

  // NOTE: firebase-messaging-sw.js is deliberately NOT precached either — it
  // is a service worker in its own right, registered by js/shared/anon-push.js,
  // and must be fetched by the browser's own worker update check rather than
  // served from this cache.

  // NOTE: /version.json is deliberately NOT precached. It must always be
  // fetched fresh so a new release reaches stale clients on next page load
  // — see worker.js for the no-store header.

  // Shared theme tokens (loaded before page-specific CSS).
  './css/theme.css',

  // App-wide display font (Nunito variable, self-hosted).
  './css/fonts.css',
  './fonts/nunito-latin.woff2',
  './fonts/nunito-latin-ext.woff2',

  // Page-specific stylesheets (extracted from inline <style> in Phase 4).
  './css/welcome.css',
  './css/index.css',
  './css/journal.css',
  './css/journal-meds.css',
  './css/survival-kit.css',
  './css/dark.css',
  './css/anonymous.css',

  // Manifests. Icons are deliberately not precached — they're served from
  // /icons/favicons/ (referenced in <link rel="icon">) and the browser's
  // own image cache handles them adequately.
  './manifest.json',
  './manifest-anonymous.json',

  // Wiki tab data (fetched by js/anonymous.js renderers).
  './data/wiki-support-groups.json',
  './data/wiki-posts.json',
  // Daily discussion-topic pool (fetched by maybePostDailyTopic).
];

/**
 * Hostnames whose responses we deliberately bypass. Firebase and Google CDNs
 * have their own caching and offline behaviour — caching them here would
 * stale-pin SDK builds.
 */
const BYPASS_HOSTS = ['googleapis.com', 'firebase', 'gstatic.com'];

self.addEventListener('install', (event) => {
  // Take over as soon as installation finishes — we don't need the old SW
  // to keep serving while the new one warms up.
  self.skipWaiting();
  // One by one rather than cache.addAll: a single missing file shouldn't
  // leave the whole precache empty, and each response is stored de-redirected
  // (see _clean) because the edge 307s /journal.html → /journal.
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(STATIC_ASSETS.map((u) =>
        fetch(u, { cache: 'reload' })
          .then((res) => (res.ok ? _clean(res).then((r) => cache.put(u, r)) : null))
          .catch(() => null)
      ))
    )
  );
});

/**
 * A response that came through a redirect can't be handed back for a page
 * navigation — Chrome rejects it ("a redirected response was used for a
 * request whose redirect mode is not 'follow'") and shows its offline error
 * instead of the cached page. Copy it into a fresh, un-redirected Response.
 */
function _clean(res) {
  if (!res || !res.redirected) return Promise.resolve(res);
  return res.blob().then((body) => new Response(body, {
    status: res.status, statusText: res.statusText, headers: res.headers,
  }));
}

/**
 * Cached copy of a same-origin request. Pages are looked up under both
 * spellings (/journal.html and /journal, which the edge redirects between)
 * and without their query string (journal.html?mood=low).
 */
function _fromCache(req) {
  const isNav = req.mode === 'navigate';
  const opts = isNav ? { ignoreSearch: true } : undefined;
  return caches.match(req, opts).then((hit) => {
    if (hit || !isNav) return hit;
    const u = new URL(req.url);
    if (u.pathname.endsWith('.html')) u.pathname = u.pathname.slice(0, -5);
    else if (!u.pathname.endsWith('/')) u.pathname += '.html';
    else return undefined;
    return caches.match(u.href, opts);
  }).then(_clean);
}

// How long a request may stall before a cached copy is served instead. A
// phone on one bar can sit on a request for a minute before it fails, which
// is the worst moment for the Survival Kit's crisis box not to open.
const NETWORK_TIMEOUT_MS = 5000;

self.addEventListener('activate', (event) => {
  // Drop every cache that isn't ours, then claim open clients so the new SW
  // controls them without a reload.
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;

  // Service workers only see GETs in practice, but be defensive.
  if (req.method !== 'GET') return;

  // Don't intercept Firebase / Google traffic — let it go straight to network.
  const url = req.url;
  if (BYPASS_HOSTS.some((h) => url.includes(h))) return;

  const network = fetch(req).then((response) => {
    // Cache successful responses for next time.
    if (response.ok) {
      const clone = response.clone();
      caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
    }
    return response;
  });

  // Network failed: serve from cache. For top-level navigations, fall back
  // to index.html so the app shell renders rather than a bare offline error.
  const offline = () => _fromCache(req).then((cached) => {
    if (cached) return cached;
    if (req.mode === 'navigate') return caches.match('./index.html').then(_clean);
    return new Response('', { status: 503, statusText: 'Offline' });
  });

  event.respondWith(new Promise((resolve) => {
    let done = false;
    const finish = (r) => { if (!done) { done = true; resolve(r); } };
    // Stalled network: after NETWORK_TIMEOUT_MS serve the cached copy if
    // there is one (the fetch carries on and refreshes the cache); with no
    // cached copy keep waiting for the network.
    const timer = setTimeout(() => {
      _fromCache(req).then((cached) => { if (cached) finish(cached); }).catch(() => {});
    }, NETWORK_TIMEOUT_MS);
    network
      .then((r) => { clearTimeout(timer); finish(r); })
      .catch(() => { clearTimeout(timer); offline().then(finish, () => finish(Response.error())); });
  }));
});

self.addEventListener('message', (event) => {
  // Lets a page force-activate a waiting service worker:
  //   navigator.serviceWorker.controller.postMessage({ type: 'SKIP_WAITING' });
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

// A medicine reminder on the web (js/shared/meds-reminder.js, 1.45) shown
// through this worker (Android Chrome can't make one from the page): a tap
// brings Bipolar Bear forward and asks "Have you taken …?" there.
self.addEventListener('notificationclick', (event) => {
  const d = event.notification && event.notification.data;
  if (!d || !d.bbMeds) return;
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const c = list.find((w) => /\/(index|journal)\.html|\/$/.test(new URL(w.url).pathname)) || list[0];
    if (c) {
      c.postMessage({ bbMedsAsk: 1, slot: d.slot || null });
      return c.focus();
    }
    return self.clients.openWindow('journal.html');
  }));
});
