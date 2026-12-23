/**
 * @file fab.js — Shared floating action bar (FAB dock) for BipolarBear.
 *
 * Loaded by index.html, journal.html and survival-kit.html. NOT loaded by
 * anonymous.html (that page uses its own yellow-themed FAB layout).
 *
 * Self-contained IIFE that on load:
 *   1. Marks the first run (default dock: 🆘 · + · 🕹️ · 📣, once unlocked).
 *   2. Injects all FAB markup, CSS and modals into the document.
 *   3. Wires global handlers exposed on `window.*` for inline `onclick=` use.
 *
 * Cross-block dependencies (set by the page's inline script *before* fab.js
 * runs in practice — but we defensively check at call-time):
 *   - window.db          → firebase.firestore() instance
 *   - window.currentUser → signed-in Firebase user, or undefined when guest
 *   - window.firebase    → Firebase compat SDK global
 *   - window._fabOnSignOut, window._fabOpenAuth, window._fabBeforeSignIn,
 *     window._fabOnSignUp, window._fabOpenPersonalInfo,
 *     window._onFabFeedbackClose
 *     → optional page-specific hooks.
 *
 * Symbols this module *defines* on window for inline `onclick=` use and
 * for cross-page reuse (so any page that loads fab.js can call them):
 *   - window._nukeGuestData / window._confirmDeleteGuestData
 *     → guest-data wipe; powers the "🗑 Delete all guest data" button in
 *       the shared auth modal, plus the guest-PIN "forgot" path in
 *       js/index.js.
 *
 * localStorage keys this module reads/writes:
 *   bbFabSlot_1..4            — id of FAB assigned to each slot
 *   bbWaFabHidden             — chat (Crisis Support) hidden
 *   bbQuickNoteFabHidden      — security (Data Security) hidden
 *   bbCoffeeFabHidden         — coffee FAB hidden
 *   bbFeedbackFabHidden       — feedback FAB hidden
 *   bbReviewFabHidden         — review (app-store rating) FAB hidden
 *   bbGameFabHidden           — game (🕹️ Bear Arcade) FAB hidden
 *   bbHomeFabHidden           — 🏠 Home taken off the dock (it sits in slot 2 by default)
 *   bbFooterHidden            — entire footer hidden
 *   bbFabsUnlocked            — '1' once the onboarding tutorial has unlocked the dock
 *   bbFabFirstRunDone         — '1' after first-run defaults applied (one-shot)
 *   bbFabStateAt              — ms timestamp of this device's last dock change
 *   bbQuickNotes              — JSON array of saved quick notes
 */
(function () {
  'use strict';

  // ── Guest-data wipe ───────────────────────────────────────────────────────

  /**
   * Wipe every localStorage + sessionStorage key for this origin and reload
   * the page.
   *
   * Lives in fab.js (not js/index.js) so the "🗑 Delete all guest data"
   * button in the shared auth modal works identically on every page that
   * loads fab.js (index, journal, survival-kit). Pre-fix the button was a
   * no-op on /journal and /survival-kit because window._confirmDeleteGuestData
   * was only defined on /index.
   *
   * @returns {void}
   */
  function _nukeGuestData() {
    localStorage.clear();
    sessionStorage.clear();
    location.replace(location.pathname);
  }

  /**
   * Two-step confirmation wrapper around `_nukeGuestData`. Bails out as
   * soon as either confirm() returns false.
   *
   * @returns {void}
   */
  function _confirmDeleteGuestData() {
    if (!confirm(_bbT('fab.guestDelete1', 'This will permanently delete all your guest data — journal entries, settings, and preferences. There is no way to recover them.\n\nAre you absolutely sure?'))) return;
    if (!confirm(_bbT('fab.guestDelete2', 'Last chance — everything will be deleted and you will start fresh. Continue?'))) return;
    _nukeGuestData();
  }

  window._nukeGuestData = _nukeGuestData;
  window._confirmDeleteGuestData = _confirmDeleteGuestData;

  // ── Cross-device persistence ──────────────────────────────────────────────

  /**
   * Mirror the current FAB customisation (slot assignments + hidden flags)
   * to Firestore so the layout follows the user across devices. Restored on
   * sign-in by index.html's auth listener, which takes the cloud copy only
   * when its `at` is newer than this device's bbFabStateAt.
   *
   * Every dock change calls this, so it also stamps bbFabStateAt — for guests
   * too, so a layout made before signing in isn't overwritten by an older
   * cloud one. The Firestore write is a no-op when not signed in.
   *
   * `mergeFields` replaces the whole `fabState` map. A plain `merge: true`
   * deep-merges it, so a slot that was emptied or a button that was re-added
   * kept its old value in the cloud, and the home page put it back on every
   * load (James, 2026-10-12: hid every dock button, went to the journal,
   * pressed Home and the buttons were back).
   *
   * @returns {void}
   */
  function _syncFabsToFirestore() {
    const at = Date.now();
    BB.storage.set('FabStateAt', String(at));
    if (!window.db || !window.currentUser) return;
    const fabState = { at: at };
    for (let s = 1; s <= 4; s++) {
      const v = BB.storage.get('FabSlot_' + s);
      if (v) fabState['slot' + s] = v;
    }
    ['bbWaFabHidden','bbQuickNoteFabHidden','bbCoffeeFabHidden','bbFeedbackFabHidden','bbReviewFabHidden','bbGameFabHidden','bbHomeFabHidden','bbFooterHidden'].forEach(k => {
      if (localStorage.getItem(k) === '1') fabState[k] = '1';
    });
    window.db.collection('userSettings').doc(window.currentUser.uid)
      .set({ fabState: fabState }, { mergeFields: ['fabState'] }).catch(() => {});
  }
  window._syncFabsToFirestore = _syncFabsToFirestore;

  // ── First-run defaults ────────────────────────────────────────────────────

  /**
   * One-shot first-run marker. The default dock is Crisis Support (🆘) in
   * slot 1, 🏠 Home in slot 2 (an empty `+` until 2026-11-19), an empty `+`
   * in slot 3 (the Bear Arcade 🕹️ until 2026-12-11) and Send Feedback (📣)
   * in slot 4 (James, 2026-10-12). Data Security, Buy Us a Coffee, Leave a
   * Review and the Bear Arcade are picker-only (`auto: false` below).
   *
   * Installs from before 2026-10-05 ran an older version of this block that
   * hid Crisis Support on a brand-new install (bbWaFabHidden = '1'). That
   * flag is indistinguishable from a user's own choice, so it is left alone.
   *
   * Idempotent via the bbFabFirstRunDone flag (set on first run, never reset
   * except by full account/data deletion).
   */
  (function _applyFirstRunFabDefaults() {
    if (BB.storage.get('FabFirstRunDone') === '1') return;
    BB.storage.set('FabFirstRunDone', '1');
  })();

  /**
   * The Bear Arcade left the default dock on 2026-12-11 (a member wrote that
   * an app for bipolar people shouldn't hold addictive casual games; see
   * bear-arcade.js). Turning off its `auto` would take it from everyone who
   * had it without picking it, so once per device this marks whether the
   * device had used the app (played the arcade, so `bbArcade` exists, or
   * written a journal entry): `bbArcade.dock` = 'kept' or 'new'. On a 'kept'
   * device `_isAuto` treats the arcade as `auto`, exactly as before, so it
   * stays where it was, comes back after sign-out (which clears the slots but
   * not `bbArcade`) and after Reset dock. Nothing is written to the slots, so
   * the cloud dock layout is untouched. Onboarding progress is NOT the test:
   * welcome can get far before the dock first runs on a brand-new install.
   */
  (function _markArcadeDock() {
    let d = null;
    try { d = JSON.parse(localStorage.getItem('bbArcade')); } catch (_) { d = null; }
    if (d && d.dock) return;
    let used = !!d || BB.storage.get('HasEntries') === '1';
    try {
      for (let i = 0; !used && i < localStorage.length; i++) {
        if (String(localStorage.key(i)).indexOf('entry:') === 0) used = true;
      }
    } catch (_) { /* private mode */ }
    d = d || {};
    d.dock = used ? 'kept' : 'new';
    try { localStorage.setItem('bbArcade', JSON.stringify(d)); } catch (_) { /* private mode */ }
  })();

  /** A default docks itself: `auto`, or the arcade on a device that had used the app (above). */
  function _isAuto(def) {
    if (def.auto) return true;
    if (def.id !== 'game') return false;
    try { return (JSON.parse(localStorage.getItem('bbArcade')) || {}).dock === 'kept'; } catch (_) { return false; }
  }

  // ── Config ────────────────────────────────────────────────────────────────

  /**
   * Apple Guideline 3.1.1: donations towards the app's development must use
   * In-App Purchase on iOS — external donation links (buymeacoffee) are not
   * allowed. The coffee FAB is therefore suppressed entirely in the iOS
   * native shell: never shown in the dock, never offered in the picker.
   * Web and Android keep it.
   */
  const _COFFEE_BLOCKED = !!(window.BB && BB.platform && BB.platform.isIOS());

  /**
   * Store listings for the review FAB. The `?action=write-review` query param
   * makes the App Store open straight on the review composer; Play has no
   * equivalent parameter, so the listing page is the best we can do there.
   */
  const _STORE_URLS = {
    ios:     'https://apps.apple.com/gb/app/bipolar-bear/id6766637453?action=write-review',
    android: 'https://play.google.com/store/apps/details?id=com.bipolarbear.app',
  };

  /**
   * Default FABs. `hiddenKey` is the localStorage flag that removes the FAB
   * from the dock when set to '1'. `auto: true` FABs take their `slotNum`
   * (or the lowest free slot) without being picked; the rest only appear once
   * the user puts them in a slot from the picker (an explicit bbFabSlot_N
   * assignment), so an install that had them docked before 2026-10-12 without
   * ever picking them loses them to the new default dock. Slot 2 holds 🏠
   * Home (an `auto` extra, below) unless the user put something else there or
   * took Home off; then it shows the `+` placeholder. Reordering this array does not move
   * existing users' FABs — slot persistence is keyed on `id` via bbFabSlot_*.
   */
  const _FAB_DEFAULTS = [
    { id: 'chat',     icon: '🆘', label: 'Crisis Support',  desc: 'Crisis lines where you are', hiddenKey: 'bbWaFabHidden',        slotNum: 1, auto: true },
    // Picker-only since 2026-12-11 (bear-arcade.js header), except on devices that had used the app (`_isAuto`).
    { id: 'game',     icon: '🧠', label: 'Brain Exercises', desc: 'Short exercises for memory and attention', hiddenKey: 'bbGameFabHidden', slotNum: 3, auto: false },
    { id: 'feedback', icon: '📣', label: 'Send Feedback',   desc: 'Help us make it better',      hiddenKey: 'bbFeedbackFabHidden',   slotNum: 4, auto: true },
    { id: 'e2ee',     icon: '🔐', label: 'Data Security',   desc: 'How your data is kept safe',  hiddenKey: 'bbQuickNoteFabHidden',  auto: false },
    { id: 'coffee',   icon: '☕', label: 'Buy Us a Coffee', desc: 'Support Bipolar Bear',         hiddenKey: 'bbCoffeeFabHidden',     auto: false },
    { id: 'review',   icon: '⭐', label: 'Leave a Review',  desc: 'Rate Bipolar Bear on the app store', hiddenKey: 'bbReviewFabHidden', auto: false },
  ];
  /**
   * Extra FABs available via the picker, added by the user. Each maps to a
   * hidden `<button id="<id>ExtraFab">` injected by `_injectHTML()` and
   * revealed by `_applyFabDock()` when assigned.
   *
   * An extra with `auto: true` also docks itself in its `slotNum` when that
   * slot is free: nothing assigned there (bbFabSlot_N unset) and no default
   * placed there. Holding it and choosing Hide sets its `hiddenKey`, and
   * Reset dock clears that. Only 🏠 Home does this (James, 2026-11-19: on a
   * phone, navigation sits at the bottom), so a dock nobody customised gets
   * Home and a customised slot 2 is left alone. Breathing stays picker-only:
   * the four slots are full once Home is in.
   */
  const _FAB_EXTRAS = [
    { id: 'quicknote', icon: '📝', label: 'Quick Note', desc: 'Goes in your next journal entry' },
    { id: 'stats',     icon: '📊', label: 'Statistics',  desc: 'Open your mood journal stats' },
    { id: 'celeb',     icon: '⭐', label: 'Celebrity',   desc: 'Famous people with bipolar disorder' },
    { id: 'goals',     icon: '🎯', label: 'Goals',       desc: 'View your survival kit goals' },
    // James, 2026-10-20: the 💊 My medicines sheet (js/journal-meds.js).
    { id: 'meds',      icon: '💊', label: 'Medication',  desc: 'Your medicines and doses, changes, side effects and blood tests' },
    // James, 2026-10-20: shortcuts to the other two places. A tap goes
    // straight there, so there is no sheet with "Hide this button"; the
    // home page's Reset dock takes them off.
    { id: 'survival',  icon: '🧰', label: 'Survival Kit',      desc: 'Open your survival kit' },
    // James, 2026-10-28: My safety plan in one tap (js/shared/safety-plan.js).
    { id: 'safetyplan', icon: '🛟', label: 'My safety plan', desc: 'Warning signs, people to call, reasons to keep going' },
    { id: 'anon',      icon: '💬', label: 'Bipolar Anonymous', desc: 'Open the community board' },
    // James, 2026-11-19: the breathing player in one tap, and Home within
    // thumb reach (the home link is at the top of the screen).
    { id: 'breathing', icon: '🌬️', label: 'Breathing', desc: 'A slow breathing exercise' },
    { id: 'home',      icon: '🏠', label: 'Home',      desc: 'Back to the home page', auto: true, slotNum: 2, hiddenKey: 'bbHomeFabHidden' },
  ];

  /** Public figures shown by the Celebrity FAB. `wiki` is the URL slug. */
  const _CELEBS = [
    { name: 'Mariah Carey',        field: 'Singer',                        wiki: 'Mariah_Carey' },
    { name: 'Kanye West',          field: 'Musician & Artist',              wiki: 'Kanye_West' },
    { name: 'Demi Lovato',         field: 'Singer & Actress',               wiki: 'Demi_Lovato' },
    { name: 'Stephen Fry',         field: 'Actor & Author',                 wiki: 'Stephen_Fry' },
    { name: 'Carrie Fisher',       field: 'Actress & Author',               wiki: 'Carrie_Fisher' },
    { name: 'Catherine Zeta-Jones',field: 'Actress',                        wiki: 'Catherine_Zeta-Jones' },
    { name: 'Pete Davidson',       field: 'Comedian & Actor',               wiki: 'Pete_Davidson' },
    { name: 'Brian Wilson',        field: 'Musician — The Beach Boys',      wiki: 'Brian_Wilson_(musician)' },
    { name: 'Ted Turner',          field: 'Media Mogul, Founder of CNN',    wiki: 'Ted_Turner' },
    { name: 'Mike Tyson',          field: 'Professional Boxer',             wiki: 'Mike_Tyson' },
    { name: 'Mel Gibson',          field: 'Actor & Director',               wiki: 'Mel_Gibson' },
    { name: 'Robbie Williams',     field: 'Singer',                         wiki: 'Robbie_Williams' },
    { name: 'Ben Stiller',         field: 'Actor & Director',               wiki: 'Ben_Stiller' },
    { name: 'Bebe Rexha',          field: 'Singer',                         wiki: 'Bebe_Rexha' },
    { name: 'Halsey',              field: 'Singer',                         wiki: 'Halsey_(singer)' },
    { name: 'Patty Duke',          field: 'Actress & Bipolar Advocate',     wiki: 'Patty_Duke' },
    { name: 'Vincent van Gogh',    field: 'Artist',                         wiki: 'Vincent_van_Gogh' },
    { name: 'Ernest Hemingway',    field: 'Author',                         wiki: 'Ernest_Hemingway' },
    { name: 'Buzz Aldrin',         field: 'Astronaut',                      wiki: 'Buzz_Aldrin' },
    { name: 'Lil Wayne',           field: 'Rapper',                         wiki: 'Lil_Wayne' },
    { name: 'Taylor Tomlinson',    field: 'Comedian',                       wiki: 'Taylor_Tomlinson' },
    { name: 'Virginia Woolf',      field: 'Author',                         wiki: 'Virginia_Woolf' },
    { name: 'Syd Barrett',         field: 'Musician — Pink Floyd',          wiki: 'Syd_Barrett' },
    { name: 'Axl Rose',            field: "Musician — Guns N' Roses",       wiki: 'Axl_Rose' },
  ];
  /** A celebrity's `field` in the reader's language (English when there's no string for it). */
  function _celebFieldText(c) {
    const key = 't143.home.fab.celebField.' + String(c.wiki || '').replace(/[^A-Za-z]/g, '');
    const s = _bbT(key, c.field);
    return (s && s !== key) ? s : c.field;
  }
  /** Map from extra FAB id → DOM id of the injected button. */
  const _extraMap = { stats: 'statsExtraFab', celeb: 'celebExtraFab', goals: 'goalsExtraFab', quicknote: 'quicknoteExtraFab', meds: 'medsExtraFab', survival: 'survivalExtraFab', safetyplan: 'safetyplanExtraFab', anon: 'anonExtraFab', breathing: 'breathingExtraFab', home: 'homeExtraFab' };

  // ── Appearance (automatic / light / dark) ─────────────────────────────────
  // Stored in localStorage.bbTheme ('auto' | 'light' | 'dark', default auto =
  // follow the phone). Per device, never synced, and deliberately left off the
  // logout / reset clear-lists so signing out doesn't flip someone back into a
  // bright screen at 2 a.m. The inline one-liner in each page's <head> applies
  // it before first paint; this keeps it right afterwards — the setting
  // changing (journal Settings → Appearance) or the phone switching at sunset.
  // Styles live in css/dark.css. Anything that draws its own colours listens
  // for the `bb:themechange` event on document and redraws.
  const _THEME_KEY = 'bbTheme';
  const _darkQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function _themePref() {
    try { const v = localStorage.getItem(_THEME_KEY); return (v === 'light' || v === 'dark') ? v : 'auto'; }
    catch (e) { return 'auto'; }
  }
  function _applyTheme() {
    const pref = _themePref();
    const dark = pref === 'dark' || (pref === 'auto' && !!(_darkQuery && _darkQuery.matches));
    const root = document.documentElement;
    const changed = root.classList.contains('theme-dark') !== dark;
    root.classList.toggle('theme-dark', dark);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#1c1612' : '#ff9500');
    if (changed) {
      try { document.dispatchEvent(new CustomEvent('bb:themechange', { detail: { dark: dark } })); } catch (e) {}
    }
    return dark;
  }
  function _setThemePref(pref) {
    if (pref !== 'light' && pref !== 'dark') pref = 'auto';
    try { localStorage.setItem(_THEME_KEY, pref); } catch (e) {}
    return _applyTheme();
  }
  if (_darkQuery) {
    const _onSchemeChange = () => { if (_themePref() === 'auto') _applyTheme(); };
    if (_darkQuery.addEventListener) _darkQuery.addEventListener('change', _onSchemeChange);
    else if (_darkQuery.addListener) _darkQuery.addListener(_onSchemeChange);
  }
  window.BB = window.BB || {};
  window.BB.theme = {
    pref: _themePref,
    set: _setThemePref,
    apply: _applyTheme,
    isDark: () => document.documentElement.classList.contains('theme-dark'),
  };
  _applyTheme();

  // ── CSS ───────────────────────────────────────────────────────────────────
  // All FAB styling is injected into <head> as a single <style> so pages
  // don't need to copy this CSS. Selectors are namespaced (`fab-*`, `bb-*`)
  // to avoid collisions with the host page's stylesheet.
  // Widest the dock bar gets on an iPad / wide screen (≥768px). Used by the
  // .fab-footer rule below and by _applyFabDock()'s slot positions.
  const _DOCK_MAX_W = 560;
  const _styleEl = document.createElement('style');
  _styleEl.textContent = `
    .fab-footer {
      position: fixed; bottom: 0; left: 0; right: 0;
      height: 80px; background: white;
      border-radius: 28px 28px 0 0; z-index: 45;
      box-shadow: 0 -4px 20px rgba(0,0,0,0.10); pointer-events: none;
    }
    .whatsapp-fab, .placeholder-fab, .coffee-fab, .feedback-fab, .review-fab, .bb-extra-fab {
      position: fixed; bottom: 24px;
      width: 44px; height: 44px; border-radius: 50%;
      background: rgba(255,149,0,0.13); border: none; color: var(--brand-ink); font-size: 1.2em;
      cursor: pointer; display: flex; align-items: center; justify-content: center;
      box-shadow: 0 2px 8px rgba(0,0,0,0.10); z-index: 50;
      -webkit-tap-highlight-color: transparent;
      transition: background 0.18s, transform 0.15s;
    }
    @media (hover: hover) and (pointer: fine) {
      .whatsapp-fab:hover, .placeholder-fab:hover, .coffee-fab:hover,
      .feedback-fab:hover, .review-fab:hover, .bb-extra-fab:hover { background: rgba(255,149,0,0.22); transform: scale(1.08); }
    }
    .fab-dot-placeholder {
      position: fixed; bottom: 24px;
      width: 44px; height: 44px; border-radius: 50%;
      background: transparent; border: 2px dashed rgba(255,149,0,0.45);
      color: rgba(255,149,0,0.6); font-size: 1.3em;
      cursor: pointer; display: none; align-items: center; justify-content: center;
      z-index: 50; -webkit-tap-highlight-color: transparent;
      transition: border-color 0.18s, color 0.18s;
    }
    @media (hover: hover) and (pointer: fine) {
      .fab-dot-placeholder:hover { border-color: rgba(255,149,0,0.75); color: rgba(255,149,0,0.85); }
    }
    .bb-auth-fab {
      position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%);
      width: 44px; height: 44px; border-radius: 50%;
      background: white; border: 2px solid var(--brand-primary); color: var(--brand-ink); font-size: 1.15em;
      cursor: pointer; display: none; align-items: center; justify-content: center;
      box-shadow: 0 2px 10px rgba(255,149,0,0.25); z-index: 50;
      -webkit-tap-highlight-color: transparent; transition: transform 0.15s;
    }
    @media (hover: hover) and (pointer: fine) {
      .bb-auth-fab:hover { transform: translateX(-50%) scale(1.08); }
    }
    /* Android 15+ draws the WebView edge-to-edge, behind the gesture / nav bar
       (Play's "edge-to-edge" warning). Lift the whole dock by the bottom inset so
       its buttons clear the bar. Older WebViews (e.g. Chrome 124) report env() as
       0, so also read the --safe-area-inset-bottom Capacitor's SystemBars plugin
       injects; both are 0 on Android 14 and below, where the system still
       reserves that space. iOS keeps the layout it shipped with. */
    html.is-android .fab-footer { height: calc(80px + max(env(safe-area-inset-bottom, 0px), var(--safe-area-inset-bottom, 0px))); }
    html.is-android .whatsapp-fab, html.is-android .placeholder-fab, html.is-android .coffee-fab,
    html.is-android .feedback-fab, html.is-android .review-fab, html.is-android .bb-extra-fab,
    html.is-android .fab-dot-placeholder, html.is-android .bb-auth-fab {
      bottom: calc(24px + max(env(safe-area-inset-bottom, 0px), var(--safe-area-inset-bottom, 0px)));
    }
    @media (min-width: 520px) {
      .fab-footer { border-bottom-left-radius: 42px; border-bottom-right-radius: 42px; }
    }
    .bb-fab-modal {
      display: none; position: fixed; inset: 0;
      background: rgba(0,0,0,0.5); z-index: 9998;
      align-items: center; justify-content: center; padding: 20px;
    }
    .bb-fab-modal.open { display: flex; }
    /* Popups taller than the phone scroll inside themselves (James, 2026-11-03):
       the "Add to dock" list ran off the bottom of the screen with nothing to
       scroll once enough buttons were on offer. Each card is capped at the
       visible height (dvh, so the browser's bars are allowed for) and scrolls;
       overscroll-behavior stops the page behind from scrolling instead. */
    .bb-fab-modal > div, #bbQuickNoteModal > div, #bbCelebModal > div, #bbGoalsModal > div, #bbStatsModal > div {
      max-height: calc(100vh - 40px); max-height: calc(100dvh - 40px);
      overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; box-sizing: border-box;
    }
    /* The picker is a bottom sheet: the title and Cancel stay put, the list scrolls. */
    #bbFabPickerSheet {
      display: flex; flex-direction: column; box-sizing: border-box;
      max-height: calc(100vh - 24px); max-height: calc(100dvh - 24px - env(safe-area-inset-top, 0px));
    }
    #bbFabPickerOptions > * { flex-shrink: 0; }
    #bbFabPickerOptions {
      flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain;
      -webkit-overflow-scrolling: touch; padding: 2px; margin: -2px;
    }
    /* Hold to hide (James, 2026-10-20): no iOS callout or text selection on a held dock button. */
    #chatFab, #quickNoteFab, #coffeeFab, .feedback-fab, #reviewFab, #gameFab, .bb-extra-fab {
      -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; touch-action: none;
    }
    /* Hold and drag (2026-12-12): the picked-up button, the slot it would go to, Remove from dock and Undo. */
    .bb-dock-lifted { z-index: 10060 !important; transition: none !important; box-shadow: 0 8px 24px rgba(0,0,0,0.28) !important; }
    .bb-dock-target { outline: 2.5px dashed var(--brand-ink, #c25e00); outline-offset: 3px; }
    #bbDockRemove {
      position: fixed; left: 50%; bottom: calc(96px + max(env(safe-area-inset-bottom, 0px), var(--safe-area-inset-bottom, 0px)));
      transform: translateX(-50%) translateY(12px); opacity: 0; pointer-events: none; z-index: 10055;
      background: #fff; color: #b42318; border: 2px dashed rgba(180,35,24,0.55); border-radius: 999px;
      padding: 10px 18px; font-weight: 700; font-size: 0.9em; white-space: nowrap;
      box-shadow: 0 6px 20px rgba(0,0,0,0.18); transition: opacity .15s, transform .15s, background .15s;
    }
    #bbDockRemove.show { opacity: 1; transform: translateX(-50%) translateY(0); }
    #bbDockRemove.over { background: #b42318; color: #fff; border-style: solid; transform: translateX(-50%) scale(1.06); }
    #bbDockToast {
      position: fixed; left: 16px; right: 16px; bottom: calc(96px + max(env(safe-area-inset-bottom, 0px), var(--safe-area-inset-bottom, 0px)));
      max-width: 420px; margin: 0 auto; z-index: 10050; display: flex; align-items: center; gap: 12px;
      background: #212529; color: #fff; border-radius: 12px; padding: 10px 12px 10px 14px; font-size: 0.88em;
      box-shadow: 0 6px 24px rgba(0,0,0,.3);
    }
    #bbDockToast span { flex: 1; }
    #bbDockToast button { background: none; border: none; color: #ffb35c; font: inherit; font-weight: 700; cursor: pointer; padding: 4px 6px; }
    @media (prefers-reduced-motion: reduce) { #bbDockRemove { transition: none; } }
    /* The feedback switch's real checkbox is invisible; ring its track instead. */
    #bbFbNotify:focus-visible + #bbFbNotifyTrack { outline: 3px solid var(--focus-ring, #1f5fbf); outline-offset: 2px; }
    .bb-feedback-modal {
      display: none; position: fixed; inset: 0;
      background: rgba(0,0,0,0.5); z-index: 1000;
      justify-content: center; align-items: center;
      overflow: hidden; padding: 20px; box-sizing: border-box;
    }
    .bb-feedback-modal.open { display: flex; }
    .bb-feedback-content {
      background: white; padding: 28px; border-radius: 20px;
      max-width: 420px; width: 100%; max-height: 85dvh;
      overflow-y: auto; box-shadow: 0 10px 40px rgba(0,0,0,0.3);
      box-sizing: border-box;
    }
    .bb-fb-type-btn {
      flex: 1; padding: 10px 8px; border: 2px solid #e9ecef;
      border-radius: 10px; background: #f8f9fa; color: #495057;
      font-weight: 600; font-size: 0.9em; cursor: pointer;
      transition: all 0.2s ease; -webkit-tap-highlight-color: transparent;
    }
    .bb-fb-type-btn.selected { border-color: var(--brand-primary); background: rgba(255,149,0,0.08); color: var(--brand-ink); }
    /* ── Auth modal ── */
    .bb-auth-overlay {
      display: none; position: fixed; inset: 0;
      background: rgba(0,0,0,0.5); z-index: 9990;
      align-items: center; justify-content: center; padding: 20px;
    }
    .bb-auth-overlay.active { display: flex; }
    .bb-auth-box {
      background: white; border-radius: 20px; padding: 24px 24px 20px;
      max-width: 320px; width: 100%; box-sizing: border-box;
      box-shadow: 0 8px 32px rgba(0,0,0,0.22);
    }
    .bb-auth-input {
      width: 100%; padding: 12px 14px; border: 2px solid #e9ecef;
      border-radius: 10px; font-size: 0.95em; box-sizing: border-box;
      margin-bottom: 10px; outline: none; font-family: inherit; display: block;
    }
    .bb-auth-input:focus { border-color: var(--brand-primary); }
    /* Apple / Google / passkey (2026-10-19). Apple's button is at least as
       prominent as Google's (App Review 4.8, and Apple's own guidelines). */
    /* Three more buttons make the sheet taller than a small phone: let it scroll. */
    .bb-auth-box { max-height: calc(100vh - 40px); max-height: calc(100dvh - 40px); overflow-y: auto; -webkit-overflow-scrolling: touch; }
    .bb-auth-or { display: flex; align-items: center; gap: 10px; margin: 2px 0 10px; color: var(--text-muted-ink); font-size: 0.78em; }
    .bb-auth-or::before, .bb-auth-or::after { content: ''; flex: 1; height: 1px; background: #e9ecef; }
    .bb-auth-provider {
      width: 100%; display: flex; align-items: center; justify-content: center; gap: 8px;
      padding: 11px 12px; border-radius: 10px; border: 2px solid #e9ecef; background: #fff; color: #212529;
      font-weight: 600; font-size: 0.92em; cursor: pointer; margin-bottom: 8px; font-family: inherit;
      -webkit-tap-highlight-color: transparent; box-sizing: border-box;
    }
    .bb-auth-provider svg { width: 18px; height: 18px; flex: none; }
    .bb-auth-provider:disabled { opacity: 0.6; cursor: default; }
    .bb-auth-provider.bb-auth-apple { background: #000; border-color: #000; color: #fff; }
    /* ── Account modal ── */
    .bb-account-overlay {
      display: none; position: fixed; inset: 0;
      background: rgba(0,0,0,0.5); z-index: 9990;
      align-items: center; justify-content: center; padding: 20px;
    }
    .bb-account-overlay.active { display: flex; }
    .bb-account-box {
      background: white; border-radius: 20px; padding: 24px 24px 20px;
      max-width: 300px; width: 100%; box-sizing: border-box;
      box-shadow: 0 8px 32px rgba(0,0,0,0.22);
    }
    /* ── iPad / wide screens (≥768px) — layout only ──
       The dock bar stops at _DOCK_MAX_W and sits centred instead of
       stretching edge to edge; _applyFabDock() spaces the slots across the
       same width. Bottom corners go square because the bar no longer
       reaches the screen's rounded corners. Phones are untouched. */
    @media (min-width: 768px) {
      .fab-footer {
        left: 50%; right: auto;
        width: min(${_DOCK_MAX_W}px, 100%);
        transform: translateX(-50%);
        border-bottom-left-radius: 0; border-bottom-right-radius: 0;
      }
    }
  `;
  document.head.appendChild(_styleEl);

  // ── HTML injection ────────────────────────────────────────────────────────

  /**
   * Build and inject every FAB button + every modal into the page. Targets
   * `#app-shell` when present (so FABs sit inside the iPhone-style frame on
   * journal/index/survival-kit) and falls back to `<body>`.
   *
   * Triggered once on DOM ready (or immediately if the document is already
   * parsed). After injection, defers `_applyFabDock()` past two animation
   * frames so the layout has settled and `#app-shell.offsetWidth` is valid
   * for slot positioning.
   *
   * @returns {void}
   */
  function _injectHTML() {
    const _wrap = document.createElement('div');
    _wrap.innerHTML = `
      <div class="fab-footer" aria-hidden="true"></div>

      <!-- Core default FABs -->
      <button class="whatsapp-fab" id="chatFab" onclick="openChatModal()" title="Crisis support" aria-label="Crisis support" data-i18n-title="fab.crisis.tooltip" data-i18n-aria-label="fab.crisis.tooltip">🆘</button>
      <div id="chatModal" class="bb-fab-modal" onclick="if(event.target===this)closeChatModal()">
        <div style="background:white;border-radius:20px;padding:24px 24px 20px;text-align:center;max-width:300px;width:100%;box-shadow:0 8px 32px rgba(0,0,0,0.22);">
          <div style="font-size:2em;margin-bottom:8px;">🆘</div>
          <div style="font-weight:700;font-size:1.05em;color:#212529;margin-bottom:6px;" data-i18n="fab.crisis.title">Crisis Support</div>
          <p style="font-size:0.84em;color:var(--text-muted-ink);margin-bottom:14px;" data-i18n="fab.crisis.body">If you're struggling and need to talk to someone:</p>
          <div id="chatModalLines">
          <a href="tel:116123" style="display:flex;align-items:center;gap:12px;padding:13px 14px;background:#f8f9fa;border-radius:12px;text-decoration:none;color:#212529;margin-bottom:10px;text-align:left;">
            <span style="font-size:1.6em;line-height:1;">📞</span>
            <div>
              <div style="font-weight:700;font-size:0.95em;">Samaritans</div>
              <div style="color:var(--text-muted-ink);font-size:0.82em;margin-top:1px;" data-i18n="fab.crisis.samaritansInfo">116 123 · Free · 24/7</div>
            </div>
          </a>
          <a href="sms:85258?&body=SHOUT" style="display:flex;align-items:center;gap:12px;padding:13px 14px;background:#f8f9fa;border-radius:12px;text-decoration:none;color:#212529;margin-bottom:10px;text-align:left;">
            <span style="font-size:1.6em;line-height:1;">💬</span>
            <div>
              <div style="font-weight:700;font-size:0.95em;">Shout</div>
              <div style="color:var(--text-muted-ink);font-size:0.82em;margin-top:1px;" data-i18n="anon.ux.shoutSub">Text SHOUT to 85258 · free, 24/7</div>
            </div>
          </a>
          <a href="tel:111" style="display:flex;align-items:center;gap:12px;padding:13px 14px;background:#f8f9fa;border-radius:12px;text-decoration:none;color:#212529;margin-bottom:10px;text-align:left;">
            <span style="font-size:1.6em;line-height:1;">📞</span>
            <div>
              <div style="font-weight:700;font-size:0.95em;" data-i18n="fix143.nhs111">NHS 111 · mental health</div>
              <div style="color:var(--text-muted-ink);font-size:0.82em;margin-top:1px;" data-i18n="anon.ux.nhs111Sub">Call 111 and select the mental health option</div>
            </div>
          </a>
          <a href="tel:999" style="display:flex;align-items:center;gap:12px;padding:13px 14px;background:#f8f9fa;border-radius:12px;text-decoration:none;color:#212529;margin-bottom:14px;text-align:left;">
            <span style="font-size:1.6em;line-height:1;">🚑</span>
            <div>
              <div style="font-weight:700;font-size:0.95em;" data-i18n="anon.ux.emergency">Emergency</div>
              <div style="color:var(--text-muted-ink);font-size:0.82em;margin-top:1px;" data-i18n="anon.ux.emergencySub">Call 999</div>
            </div>
          </a>
          </div>
          <!-- 🛟 My safety plan (James, 2026-10-28): labelled and shown by openChatModal -->
          <button type="button" id="chatModalPlan" class="bb-crisis-plan" onclick="window._openPlanFromCrisis()" style="display:none;width:100%;align-items:center;gap:12px;padding:13px 14px;background:#eef3ff;border:1.5px solid #5c7cfa;border-radius:12px;color:#212529;margin:0 0 14px;text-align:left;font:inherit;cursor:pointer;">
            <span style="font-size:1.6em;line-height:1;" aria-hidden="true">🛟</span>
            <div>
              <div id="chatModalPlanName" style="font-weight:700;font-size:0.95em;">My safety plan</div>
              <div id="chatModalPlanSub" style="color:var(--text-muted-ink);font-size:0.82em;margin-top:1px;"></div>
            </div>
          </button>
          <div style="display:flex;flex-direction:column;gap:8px;">
            <button onclick="closeChatModal()" style="padding:12px;background:var(--brand-btn);color:white;border:none;border-radius:12px;font-weight:700;font-size:0.95em;cursor:pointer;" data-i18n="common.close">Close</button>
          </div>
        </div>
      </div>

      <button class="placeholder-fab" id="quickNoteFab" onclick="openSecurityModal()" title="Your data security" data-i18n-title="fab.security.tooltip">🔐</button>
      <div id="securityModal" class="bb-fab-modal" onclick="if(event.target===this)closeSecurityModal()">
        <div style="background:white;border-radius:20px;padding:24px 24px 20px;text-align:center;max-width:300px;width:100%;box-shadow:0 8px 32px rgba(0,0,0,0.22);">
          <div style="font-size:2em;margin-bottom:8px;">🔐</div>
          <div style="font-weight:700;font-size:1.05em;color:#212529;margin-bottom:12px;" data-i18n="fab.security.title">How your data stays safe</div>
          <div style="text-align:left;font-size:0.84em;color:#495057;line-height:1.65;margin-bottom:16px;">
            <p style="margin-bottom:8px;" data-i18n-html="fab.security.pinBody"><strong>🔑 Your PIN</strong> locks the app locally on your device. Without it, nobody can open Bipolar Bear — even if they have your phone.</p>
            <p id="securityNoPinNote" style="display:none;margin-bottom:8px;" data-i18n-html="pin143.securityNoPin"><strong>📱 No PIN</strong>: without an account or a PIN, your entries are stored on this phone without encryption. Set a PIN in the journal's Settings to encrypt them.</p>
            <p style="margin-bottom:8px;" data-i18n-html="fab.security.passwordBody"><strong>🔒 Encrypted on your device</strong>: your journal entries are scrambled before they ever leave it.</p>
            <p style="margin-bottom:8px;" data-i18n-html="fab.security.firebaseBody"><strong>☁️ Firebase (our database)</strong> stores only the encrypted version. By default we keep a spare key, so your journal opens on your new devices. Turn on <strong>Private journal</strong> in Settings and only your journal password opens it: not even we can.</p>
            <p style="margin-bottom:0;" data-i18n-html="fab.security.e2eeBody"><strong>🛡️ Encrypted at every step</strong>: on your device, in transit, and in storage.</p>
          </div>
          <div style="display:flex;flex-direction:column;gap:10px;">
            <button onclick="closeSecurityModal()" style="padding:12px;background:var(--brand-btn);color:white;border:none;border-radius:12px;font-weight:700;font-size:0.95em;cursor:pointer;" data-i18n="common.gotIt">Got it</button>
          </div>
        </div>
      </div>

      <button class="coffee-fab" id="coffeeFab" onclick="openCoffeeModal()" title="Support Bipolar Bear" data-i18n-title="fab.coffee.tooltip">☕</button>
      <div id="coffeeModal2" class="bb-fab-modal" onclick="if(event.target===this)closeCoffeeModal()">
        <div style="background:white;border-radius:20px;padding:24px 24px 20px;text-align:center;max-width:300px;width:100%;box-shadow:0 8px 32px rgba(0,0,0,0.22);">
          <div style="font-size:2em;margin-bottom:8px;">☕</div>
          <div style="font-weight:700;font-size:1.05em;color:#212529;margin-bottom:8px;" data-i18n="fab.coffee.title">Keep Bipolar Bear Going</div>
          <p style="font-size:0.88em;color:var(--text-muted-ink);line-height:1.55;margin-bottom:6px;" data-i18n-html="fab.coffee.body">Running BipolarBear costs around <strong>£25/month</strong> for servers, hosting and services.</p>
          <p id="bbCoffeeFundedText" style="font-size:0.82em;color:var(--brand-ink);font-weight:600;margin-bottom:16px;display:none;"></p>
          <div style="display:flex;flex-direction:column;gap:10px;">
            <a href="https://buymeacoffee.com/jamesmarkey" target="_blank" rel="noopener noreferrer" onclick="closeCoffeeModal()"
              style="display:block;padding:13px;background:var(--brand-btn);color:white;border-radius:12px;text-decoration:none;font-weight:700;font-size:0.95em;text-align:center;">
              <span data-i18n="fab.coffee.send">☕ Send me a coffee</span>
            </a>
          </div>
        </div>
      </div>

      <button class="feedback-fab" onclick="openFabFeedback()" title="Send feedback" data-i18n-title="fab.feedbackTip">📣</button>
      <div class="bb-feedback-modal" id="bbFabFeedbackModal" onclick="if(event.target===this)closeFabFeedback()">
        <div class="bb-feedback-content">
          <h3 style="margin-bottom:4px;color:#333;" data-i18n="feedback.title">Share Feedback</h3>
          <p id="bbFbMeta" style="font-size:0.78em;color:var(--text-muted-ink);margin-bottom:4px;"></p>
          <p style="font-size:0.85em;color:var(--text-muted-ink);margin-bottom:6px;" data-i18n="feedback.subtitle">Help us make Bipolar Bear better.</p>
          <!-- Phone apps only (shown by openFabFeedback): the review card, for
               anyone who came here to say something nice (2026-11-25). -->
          <p id="bbFbReviewLine" style="display:none;margin:0 0 8px;"><button type="button" onclick="closeFabFeedback();openReviewModal()" style="background:none;border:none;padding:4px 0;color:var(--brand-ink);font-weight:600;font-size:0.85em;cursor:pointer;font-family:inherit;-webkit-tap-highlight-color:transparent;" data-i18n="rate.bearLink">⭐ Enjoying Bipolar Bear? Leave a review</button></p>
          <p style="font-size:0.85em;color:var(--text-muted-ink);margin-bottom:16px;"><span data-i18n="feedback.orEmail">Or email us at</span> <a href="mailto:bipolar@unisim.co.uk" style="color:var(--brand-ink);font-weight:600;text-decoration:none;">bipolar@unisim.co.uk</a></p>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:16px;">
            <button class="bb-fb-type-btn" id="bbFbTypeSupport" onclick="selectFabFeedbackType('support')">🙋 <span data-i18n="feedback.typeSupport">Support</span></button>
            <button class="bb-fb-type-btn" id="bbFbTypeBug" onclick="selectFabFeedbackType('bug')">🐛 <span data-i18n="feedback.typeBug">Bug</span></button>
            <button class="bb-fb-type-btn" id="bbFbTypeComment" onclick="selectFabFeedbackType('comment')">💬 <span data-i18n="feedback.typeComment">Comment</span></button>
            <button class="bb-fb-type-btn" id="bbFbTypeIdea" onclick="selectFabFeedbackType('idea')">💡 <span data-i18n="feedback.typeIdea">Idea</span></button>
          </div>
          <textarea id="bbFbMessage" placeholder="Tell us what's on your mind…" data-i18n-placeholder="feedback.messagePlaceholder" rows="4"
            style="width:100%;padding:10px;border:2px solid #e9ecef;border-radius:10px;font-size:0.95em;box-sizing:border-box;resize:none;font-family:inherit;margin-bottom:12px;"></textarea>
          <div id="bbFbNameRow" style="margin-bottom:12px;display:none;">
            <label for="bbFbName" style="display:block;font-size:0.8em;color:var(--text-muted-ink);margin:0 0 4px 2px;text-align:left;" data-i18n="fix143.fbNameLabel">Your name, sent with your feedback (optional)</label>
            <input type="text" id="bbFbName" placeholder="Your name" data-i18n-placeholder="feedback.namePlaceholder" autocomplete="given-name" maxlength="80"
              style="width:100%;padding:10px;border:2px solid #e9ecef;border-radius:10px;font-size:0.95em;box-sizing:border-box;font-family:inherit;">
          </div>
          <div id="bbFbEmailRow" style="margin-bottom:12px;display:none;">
            <input type="email" id="bbFbEmail" placeholder="Your email (optional)" data-i18n-placeholder="feedback.emailPlaceholder"
              style="width:100%;padding:10px;border:2px solid #e9ecef;border-radius:10px;font-size:0.95em;box-sizing:border-box;font-family:inherit;">
          </div>
          <div style="margin-bottom:12px;">
            <label id="bbFbScreenshotLabel" style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:0.88em;color:var(--text-muted-ink);padding:8px 12px;border:2px dashed #e9ecef;border-radius:10px;">
              <span style="font-size:1.2em;">📎</span>
              <span data-i18n="feedback.screenshotLabel">Attach a screenshot (optional)</span>
              <input type="file" id="bbFbScreenshot" accept="image/*" style="display:none;" onchange="_onFbScreenshotChange(this)">
            </label>
            <div id="bbFbScreenshotPreview" style="display:none;margin-top:8px;position:relative;display:none;">
              <img id="bbFbScreenshotThumb" style="max-width:100%;max-height:120px;border-radius:8px;border:1px solid #e9ecef;object-fit:contain;" alt="">
              <button onclick="_clearFbScreenshot()" aria-label="${_bbT('a11y.removeScreenshot', 'Remove screenshot')}" style="position:absolute;top:4px;right:4px;background:rgba(0,0,0,0.55);color:white;border:none;border-radius:50%;width:22px;height:22px;font-size:0.8em;cursor:pointer;line-height:1;padding:0;">✕</button>
            </div>
          </div>
          <label style="display:flex;align-items:center;justify-content:space-between;cursor:pointer;font-size:0.88em;color:#495057;margin-bottom:18px;user-select:none;">
            <span data-i18n="feedback.notifyLabel">Keep me informed about my submission</span>
            <!-- No onclick here: the label already flips the input, and the input's click
                 bubbles through this span, so a handler here flipped it straight back when
                 the words were tapped (before v387). -->
            <span data-a11y-skip style="position:relative;display:inline-block;width:44px;height:24px;flex-shrink:0;">
              <input type="checkbox" id="bbFbNotify" role="switch" onchange="document.getElementById('bbFbNotifyTrack').style.background=this.checked?'var(--brand-primary)':'#ccc';document.getElementById('bbFbNotifyThumb').style.transform=this.checked?'translateX(20px)':'translateX(0)';window._fbSyncEmailRow();" style="opacity:0;width:0;height:0;position:absolute;pointer-events:none;">
              <span id="bbFbNotifyTrack" style="position:absolute;inset:0;border-radius:24px;background:#ccc;transition:background 0.2s;"></span>
              <span id="bbFbNotifyThumb" style="position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:white;box-shadow:0 1px 3px rgba(0,0,0,0.3);transition:transform 0.2s;transform:translateX(0);"></span>
            </span>
          </label>
          <div id="bbFbError" style="color:#dc3545;font-size:0.85em;margin-bottom:10px;display:none;"></div>
          <div style="display:flex;gap:10px;justify-content:center;">
            <button onclick="submitFabFeedback()" style="padding:11px 24px;background:var(--brand-btn);color:white;border:none;border-radius:10px;font-weight:600;cursor:pointer;font-size:0.95em;" data-i18n="common.send">Send</button>
            <button onclick="closeFabFeedback()" style="padding:11px 24px;background:white;color:#495057;border:2px solid #e9ecef;border-radius:10px;font-weight:600;cursor:pointer;font-size:0.95em;" data-i18n="common.cancel">Cancel</button>
          </div>
        </div>
      </div>

      <button class="review-fab" id="reviewFab" onclick="openReviewModal()" title="Leave a review" data-i18n-title="fab.review.tooltip">⭐</button>
      <div id="bbReviewModal" class="bb-fab-modal" onclick="if(event.target===this)closeReviewModal()">
        <div style="background:white;border-radius:20px;padding:24px 24px 20px;text-align:center;max-width:300px;width:100%;box-shadow:0 8px 32px rgba(0,0,0,0.22);">
          <div style="font-size:2em;margin-bottom:8px;">⭐⭐⭐</div>
          <div style="font-weight:700;font-size:1.05em;color:#212529;margin-bottom:8px;" data-i18n="fab.review.title">Enjoying Bipolar Bear?</div>
          <p style="font-size:0.88em;color:var(--text-muted-ink);line-height:1.55;margin-bottom:16px;" data-i18n="fab.review.body">A review helps other people going through the same thing find the app. It only takes a moment.</p>
          <div style="display:flex;flex-direction:column;gap:10px;">
            <a id="bbReviewIosLink" href="#" target="_blank" rel="noopener noreferrer" onclick="closeReviewModal()"
              style="display:none;padding:13px;background:#000;color:white;border-radius:12px;text-decoration:none;font-weight:700;font-size:0.95em;text-align:center;">
              <span data-i18n="fab.review.appStore">🍎 Review on the App Store</span>
            </a>
            <a id="bbReviewAndroidLink" href="#" target="_blank" rel="noopener noreferrer" onclick="closeReviewModal()"
              style="display:none;padding:13px;background:#01875f;color:white;border-radius:12px;text-decoration:none;font-weight:700;font-size:0.95em;text-align:center;">
              <span data-i18n="fab.review.googlePlay">▶️ Review on Google Play</span>
            </a>
            <button onclick="closeReviewModal()" style="padding:10px;background:#f8f9fa;color:var(--text-muted-ink);border:none;border-radius:12px;font-size:0.9em;cursor:pointer;" data-i18n="fab.review.later">Maybe later</button>
          </div>
        </div>
      </div>

      <!-- Bear Arcade: opens a random retro game (js/shared/bear-arcade.js, loaded on first tap) -->
      <button class="bb-extra-fab game-fab" id="gameFab" onclick="openArcade()" title="Brain Exercises" aria-label="Brain Exercises" data-i18n-title="arcade.title" data-i18n-aria-label="arcade.title" style="display:none;">🧠</button>

      <!-- Center auth FAB (always at 50%, not part of slot system) -->
      <button id="bbAuthFab" class="bb-auth-fab" onclick="(window._fabOpenAuth||function(){})()" title="${_bbT('fab.profileTip', 'Profile / Sign in')}">👤</button>

      <!-- Placeholder dots -->
      <button class="fab-dot-placeholder" id="fabPh1" onclick="window._openFabPicker(1)" title="Add to dock" data-i18n-title="fabPicker.addToDock">+</button>
      <button class="fab-dot-placeholder" id="fabPh2" onclick="window._openFabPicker(2)" title="Add to dock" data-i18n-title="fabPicker.addToDock">+</button>
      <button class="fab-dot-placeholder" id="fabPh3" onclick="window._openFabPicker(3)" title="Add to dock" data-i18n-title="fabPicker.addToDock">+</button>
      <button class="fab-dot-placeholder" id="fabPh4" onclick="window._openFabPicker(4)" title="Add to dock" data-i18n-title="fabPicker.addToDock">+</button>

      <!-- Extra assignable FABs (hidden until assigned) -->
      <button class="bb-extra-fab" id="statsExtraFab" onclick="openStatsModal()" title="Statistics" data-i18n-title="fab.picker.statsLabel" style="display:none;">📊</button>
      <button class="bb-extra-fab" id="celebExtraFab" onclick="openCelebModal()" title="Famous people with bipolar" data-i18n-title="fab.celeb.tooltip" style="display:none;">⭐</button>
      <button class="bb-extra-fab" id="goalsExtraFab" onclick="openGoalsModal()" title="My goals" data-i18n-title="fab.goals.title" style="display:none;">🎯</button>
      <button class="bb-extra-fab" id="quicknoteExtraFab" onclick="openQuickNoteModal()" title="Quick note" data-i18n-title="quickNote.title" style="display:none;">📝</button>
      <button class="bb-extra-fab" id="medsExtraFab" onclick="openMedsFromDock()" title="Medication" data-i18n-title="fab.picker.medsLabel" style="display:none;">💊</button>
      <button class="bb-extra-fab" id="survivalExtraFab" onclick="openSurvivalFromDock()" title="Survival Kit" data-i18n-title="fab.picker.survivalLabel" style="display:none;">🧰</button>
      <button class="bb-extra-fab" id="safetyplanExtraFab" onclick="openSafetyPlanFromDock()" title="My safety plan" data-i18n-title="fab.picker.safetyplanLabel" style="display:none;">🛟</button>
      <button class="bb-extra-fab" id="anonExtraFab" onclick="openAnonFromDock()" title="Bipolar Anonymous" data-i18n-title="fab.picker.anonLabel" style="display:none;">💬</button>
      <button class="bb-extra-fab" id="breathingExtraFab" onclick="openBreathingFromDock()" title="Breathing" data-i18n-title="fab.picker.breathingLabel" style="display:none;">🌬️</button>
      <button class="bb-extra-fab" id="homeExtraFab" onclick="openHomeFromDock()" title="Home" data-i18n-title="fab.picker.homeLabel" style="display:none;">🏠</button>

      <!-- FAB picker sheet -->
      <div id="bbFabPickerModal" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:9999;align-items:flex-end;justify-content:center;" onclick="if(event.target===this)closeFabPicker();">
        <div id="bbFabPickerSheet" style="background:white;border-radius:20px 20px 0 0;padding:24px 24px calc(24px + env(safe-area-inset-bottom, 0px));max-width:420px;width:100%;box-shadow:0 -4px 32px rgba(0,0,0,0.18);">
          <div style="font-weight:700;font-size:1.05em;color:#212529;margin-bottom:16px;text-align:center;flex:none;" data-i18n="fabPicker.addToDock">Add to dock</div>
          <div id="bbFabPickerOptions" style="display:flex;flex-direction:column;gap:10px;"></div>
          <button onclick="closeFabPicker()" style="display:block;flex:none;width:100%;margin-top:14px;padding:12px;background:#f8f9fa;color:var(--text-muted-ink);border:none;border-radius:12px;font-weight:600;font-size:0.95em;cursor:pointer;" data-i18n="common.cancel">Cancel</button>
        </div>
      </div>

      <!-- Quick Note modal -->
      <div id="bbQuickNoteModal" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:9998;align-items:center;justify-content:center;padding:20px;" onclick="if(event.target===this)closeQuickNoteModal();">
        <div style="background:white;border-radius:20px;padding:24px;max-width:300px;width:100%;box-shadow:0 8px 32px rgba(0,0,0,0.22);">
          <div style="font-size:2em;text-align:center;margin-bottom:6px;">📝</div>
          <div style="font-weight:700;font-size:1.05em;color:#212529;margin-bottom:4px;text-align:center;" data-i18n="quickNote.title">Quick Note</div>
          <p style="font-size:0.82em;color:var(--text-muted-ink);margin-bottom:12px;text-align:center;" data-i18n="quickNote.subtitle">Shows on your next journal entry</p>
          <textarea id="bbQuickNoteInput" placeholder="Something to remember..." data-i18n-placeholder="quickNote.placeholder" oninput="_qnGrow(this)" style="width:100%;min-height:90px;max-height:50vh;overflow-y:auto;border:1.5px solid #e9ecef;border-radius:10px;padding:10px 12px;font-size:0.9em;color:#495057;resize:none;box-sizing:border-box;font-family:inherit;line-height:1.5;outline:none;"></textarea>
          <div style="display:flex;gap:10px;margin-top:12px;">
            <button onclick="closeQuickNoteModal()" style="flex:1;padding:11px;background:white;color:var(--text-muted-ink);border:1.5px solid #e9ecef;border-radius:12px;font-weight:600;font-size:0.9em;cursor:pointer;" data-i18n="common.cancel">Cancel</button>
            <button onclick="saveQuickNote()" style="flex:1;padding:11px;background:var(--brand-btn);color:white;border:none;border-radius:12px;font-weight:700;font-size:0.9em;cursor:pointer;"><span data-i18n="common.save">Save</span> ✓</button>
          </div>
        </div>
      </div>

      <!-- Celebrity modal -->
      <div id="bbCelebModal" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:9998;align-items:center;justify-content:center;padding:20px;" onclick="if(event.target===this)closeCelebModal();">
        <div style="background:white;border-radius:20px;padding:24px;max-width:300px;width:100%;box-shadow:0 8px 32px rgba(0,0,0,0.22);text-align:center;">
          <div style="font-size:0.78em;color:var(--text-muted-ink);margin-bottom:12px;font-style:italic;" data-i18n="fab.celeb.subtitle">Famous people with bipolar disorder</div>
          <div id="bbCelebPhotoWrap" style="width:80px;height:80px;border-radius:50%;margin:0 auto 12px;overflow:hidden;background:#fff3e0;display:flex;align-items:center;justify-content:center;font-size:2.2em;">⭐</div>
          <div id="bbCelebName" style="font-weight:700;font-size:1.1em;color:#212529;margin-bottom:4px;"></div>
          <div id="bbCelebField" style="color:var(--text-muted-ink);font-size:0.85em;margin-bottom:16px;"></div>
          <div style="display:flex;gap:8px;margin-bottom:12px;">
            <button onclick="nextCeleb()" style="flex:1;padding:10px;background:#f8f9fa;color:#495057;border:1.5px solid #e9ecef;border-radius:12px;font-weight:600;font-size:0.9em;cursor:pointer;" data-i18n="fab.celeb.next">Next ›</button>
            <a id="bbCelebWiki" href="#" target="_blank" rel="noopener noreferrer" style="flex:1;padding:10px;background:var(--brand-btn);color:white;border-radius:12px;font-weight:700;font-size:0.9em;text-decoration:none;display:flex;align-items:center;justify-content:center;" data-i18n="fab.celeb.wiki">Wikipedia ↗</a>
          </div>
          <div style="display:flex;gap:8px;">
            <button onclick="closeCelebModal()" style="flex:1;padding:10px;background:#f8f9fa;color:var(--text-muted-ink);border:none;border-radius:12px;font-size:0.85em;cursor:pointer;" data-i18n="common.close">Close</button>
          </div>
        </div>
      </div>

      <!-- Goals modal -->
      <div id="bbGoalsModal" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:9998;align-items:center;justify-content:center;padding:20px;" onclick="if(event.target===this)closeGoalsModal();">
        <div style="background:white;border-radius:20px;padding:24px;max-width:320px;width:100%;box-shadow:0 8px 32px rgba(0,0,0,0.22);max-height:80dvh;overflow-y:auto;">
          <div style="font-size:1.8em;text-align:center;margin-bottom:8px;">🎯</div>
          <div style="font-weight:700;font-size:1.05em;color:#212529;margin-bottom:16px;text-align:center;" data-i18n="fab.goals.title">My Goals</div>
          <div id="bbGoalsList" style="display:flex;flex-direction:column;gap:8px;margin-bottom:16px;"></div>
          <a href="survival-kit.html#goals" style="display:block;text-align:center;color:var(--brand-ink);font-size:0.88em;text-decoration:none;margin-bottom:14px;padding:10px;border:1.5px solid #ffe0b2;border-radius:10px;" data-i18n="fab.goals.manage">Manage goals in Survival Kit ↗</a>
          <button onclick="closeGoalsModal()" style="display:block;width:100%;padding:12px;background:var(--brand-btn);color:white;border:none;border-radius:12px;font-weight:700;cursor:pointer;margin-bottom:8px;" data-i18n="common.close">Close</button>
        </div>
      </div>

      <!-- Stats modal -->
      <div id="bbStatsModal" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:9998;align-items:center;justify-content:center;padding:20px;" onclick="if(event.target===this)this.style.display='none';">
        <div style="background:white;border-radius:20px;padding:24px;max-width:300px;width:100%;box-shadow:0 8px 32px rgba(0,0,0,0.22);text-align:center;">
          <div style="font-size:2em;margin-bottom:8px;">📊</div>
          <div style="font-weight:700;font-size:1.05em;color:#212529;margin-bottom:8px;" data-i18n="fab.stats.title">Mood Statistics</div>
          <p style="font-size:0.85em;color:var(--text-muted-ink);margin-bottom:18px;" data-i18n="fab.stats.body">View your mood patterns, streaks, and trends in the journal.</p>
          <button onclick="document.getElementById('bbStatsModal').style.display='none';window.location.href='journal.html?openStats=1'" style="display:block;width:100%;padding:12px;background:var(--brand-btn);color:white;border:none;border-radius:12px;font-weight:700;cursor:pointer;margin-bottom:8px;" data-i18n="fab.stats.open">Open Statistics ↗</button>
          <button onclick="document.getElementById('bbStatsModal').style.display='none'" style="display:block;width:100%;padding:10px;background:#f8f9fa;color:var(--text-muted-ink);border:none;border-radius:12px;font-size:0.9em;cursor:pointer;margin-bottom:8px;" data-i18n="common.cancel">Cancel</button>
        </div>
      </div>

      <!-- Shared auth modal (sign in / sign up) -->
      <div class="bb-auth-overlay" id="bbAuthModal" onclick="if(event.target===this)window.closeAuthModal()">
        <div class="bb-auth-box">
          <h3 id="bbAuthTitle" style="margin:0 0 14px;font-size:1.1em;color:#212529;text-align:center;" data-i18n="auth.welcome">Welcome to Bipolar Bear 🐻</h3>
          <!-- What an account adds, at the moment someone is deciding whether to make one. -->
          <p id="bbAuthWhy" style="margin:-6px 0 14px;font-size:0.82em;line-height:1.45;color:var(--text-muted-ink);text-align:center;" data-i18n="auth.why">Optional and free. An account backs up your journal, encrypted, so you can use it on your other devices. Anything you&#39;ve logged so far comes with you.</p>
          <div id="bbAuthError" style="display:none;color:#dc3545;font-size:0.85em;padding:8px 12px;background:rgba(220,53,69,0.08);border-radius:8px;margin-bottom:10px;"></div>
          <!-- Universal ID sign-in (js/shared/universal-id.js). Steps: email → code,
               or password; "link" proves an existing Bipolar Bear account once. -->
          <p id="bbAuthStepText" style="display:none;margin:0 0 12px;font-size:0.85em;line-height:1.45;color:#495057;text-align:center;"></p>
          <input type="email" id="bbAuthEmail" class="bb-auth-input" placeholder="Email" data-i18n-placeholder="auth.emailPlaceholder" autocomplete="email">
          <input type="text" id="bbAuthCode" class="bb-auth-input" placeholder="123456" inputmode="numeric" autocomplete="one-time-code" maxlength="12" style="display:none;letter-spacing:0.3em;text-align:center;font-size:1.2em;">
          <input type="password" id="bbAuthPassword" class="bb-auth-input" placeholder="Password" data-i18n-placeholder="auth.passwordPlaceholder" autocomplete="current-password" style="display:none;">
          <button id="bbAuthSubmit" style="width:100%;padding:13px;background:var(--brand-btn);color:white;border:none;border-radius:10px;font-weight:700;font-size:0.95em;cursor:pointer;margin-bottom:8px;" data-i18n="uid.sendCode">Email me a sign-in code</button>
          <div id="bbAuthLinks" style="display:flex;flex-wrap:wrap;justify-content:center;gap:2px 10px;margin:-2px 0 8px;">
            <button type="button" id="bbAuthAltA" style="background:none;border:none;color:var(--brand-ink);font-size:0.85em;font-weight:600;cursor:pointer;padding:6px;-webkit-tap-highlight-color:transparent;font-family:inherit;"></button>
            <button type="button" id="bbAuthAltB" style="background:none;border:none;color:var(--brand-ink);font-size:0.85em;font-weight:600;cursor:pointer;padding:6px;-webkit-tap-highlight-color:transparent;font-family:inherit;"></button>
          </div>
          <!-- Apple / Google / passkey (js/shared/universal-id.js). Shown on the
               email step, and only what this page can really do (BB.uid.signInOptions). -->
          <div id="bbAuthProviders" style="display:none;">
            <div class="bb-auth-or" id="bbAuthOr">or</div>
            <button type="button" id="bbAuthApple" class="bb-auth-provider bb-auth-apple" style="display:none;"><svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M16.37 1.43c0 1.14-.42 2.2-1.25 3.17-1 1.16-2.21 1.83-3.52 1.72a3.54 3.54 0 0 1-.03-.43c0-1.09.48-2.26 1.32-3.21.42-.48.96-.88 1.6-1.2.65-.31 1.26-.48 1.84-.51.02.15.04.3.04.46zm4.48 15.76c-.33.77-.73 1.48-1.18 2.13-.62.89-1.13 1.5-1.52 1.84-.61.56-1.26.85-1.96.86-.5 0-1.11-.14-1.82-.43-.71-.29-1.36-.43-1.96-.43-.63 0-1.3.14-2.02.43-.72.29-1.3.44-1.74.46-.67.03-1.34-.27-2.01-.89-.43-.37-.96-1.01-1.6-1.92-.69-.97-1.25-2.09-1.69-3.37C2.88 14.49 2.64 13.13 2.64 11.82c0-1.5.32-2.8.97-3.88a5.7 5.7 0 0 1 2.03-2.05 5.47 5.47 0 0 1 2.75-.78c.54 0 1.25.17 2.12.49.87.33 1.43.49 1.68.49.18 0 .81-.19 1.88-.58 1.01-.36 1.86-.51 2.56-.45 1.89.15 3.31.9 4.25 2.24-1.69 1.03-2.53 2.46-2.51 4.3.02 1.43.53 2.62 1.55 3.57.46.44.98.78 1.55 1.02-.12.36-.26.71-.4 1.05z"/></svg><span id="bbAuthAppleLabel">Continue with Apple</span></button>
            <button type="button" id="bbAuthGoogle" class="bb-auth-provider bb-auth-google" style="display:none;"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M23.52 12.27c0-.82-.07-1.6-.2-2.36H12v4.47h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.58-5.17 3.58-8.73z"/><path fill="#34A853" d="M12 24c3.24 0 5.96-1.07 7.94-2.91l-3.88-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.29v3.1A12 12 0 0 0 12 24z"/><path fill="#FBBC05" d="M5.29 14.29a7.2 7.2 0 0 1 0-4.58v-3.1H1.29a12 12 0 0 0 0 10.78l4-3.1z"/><path fill="#EA4335" d="M12 4.77c1.76 0 3.34.61 4.59 1.8l3.44-3.44A11.97 11.97 0 0 0 12 0 12 12 0 0 0 1.29 6.61l4 3.1C6.23 6.88 8.88 4.77 12 4.77z"/></svg><span id="bbAuthGoogleLabel">Continue with Google</span></button>
            <button type="button" id="bbAuthPasskey" class="bb-auth-provider bb-auth-passkey" style="display:none;"><span aria-hidden="true">🔑</span><span id="bbAuthPasskeyLabel">Use a passkey or security key</span></button>
          </div>
          <p id="bbAuthUidNote" style="margin:0 0 12px;font-size:0.75em;line-height:1.4;color:var(--text-muted-ink);text-align:center;" data-i18n="uid.note">Bipolar Bear signs you in with Universal ID, the UNI·SIM account. New here? The same code makes your account.</p>
          <button onclick="window.closeAuthModal()" style="width:100%;padding:11px;background:#f8f9fa;color:var(--text-muted-ink);border:2px solid #e9ecef;border-radius:10px;font-size:0.9em;font-weight:600;cursor:pointer;margin-bottom:10px;-webkit-tap-highlight-color:transparent;" data-i18n="auth.continueGuest">Continue as Guest</button>
          <button onclick="(window._confirmDeleteGuestData||function(){})()" style="display:block;width:100%;margin-top:10px;background:none;border:none;color:var(--text-muted-ink);font-size:0.78em;cursor:pointer;padding:4px 8px;-webkit-tap-highlight-color:transparent;text-align:center;" data-i18n="auth.deleteGuestData">🗑 Delete all guest data</button>
          <div id="bbAuthVersion" style="margin-top:8px;text-align:center;font-size:0.7em;color:var(--text-muted-ink);letter-spacing:0.02em;"></div>
        </div>
      </div>

      <!-- Shared account modal (profile management) -->
      <div class="bb-account-overlay" id="bbAccountModal" onclick="if(event.target===this)window.closeAccountModal()">
        <div class="bb-account-box">
          <div style="font-size:1.6em;margin-bottom:4px;text-align:center;">👤</div>
          <div id="bbAccountEmail" style="font-size:0.85em;color:var(--text-muted-ink);margin-bottom:16px;word-break:break-all;text-align:center;"></div>
          <div id="bbAccountMsg" style="font-size:0.85em;margin-bottom:12px;display:none;padding:8px 12px;border-radius:8px;"></div>
          <button id="bbAccountSignOut" onclick="window._bbAccountLogout()" style="width:100%;padding:12px;background:white;color:#dc3545;border:2px solid #dc3545;border-radius:10px;font-size:0.95em;font-weight:600;cursor:pointer;margin-bottom:10px;-webkit-tap-highlight-color:transparent;" data-i18n="account.signOut">Sign out</button>
          <!-- A guest (opened from the journal's Settings → Advanced → Account): sign in instead of out. -->
          <button id="bbAccountGuestSignIn" onclick="window.closeAccountModal();window.showAuthModal&&window.showAuthModal()" style="display:none;width:100%;padding:12px;background:var(--brand-btn);color:var(--brand-btn-text,#fff);border:none;border-radius:10px;font-size:0.95em;font-weight:700;cursor:pointer;margin-bottom:10px;-webkit-tap-highlight-color:transparent;" data-i18n="journal.settings.guestSignIn">☁️ Sign in to back up your data</button>
          <div id="bbAccountPassSection" style="margin-bottom:10px;">
            <div id="bbAccountPassFields" style="display:none;margin-bottom:8px;">
              <input type="password" id="bbAccountCurrentPass" placeholder="Current password" data-i18n-placeholder="account.currentPassword" style="width:100%;padding:10px 12px;border:2px solid #e9ecef;border-radius:8px;font-size:0.9em;box-sizing:border-box;margin-bottom:6px;outline:none;font-family:inherit;">
              <input type="password" id="bbAccountNewPass" placeholder="New password" data-i18n-placeholder="account.newPassword" style="width:100%;padding:10px 12px;border:2px solid #e9ecef;border-radius:8px;font-size:0.9em;box-sizing:border-box;margin-bottom:8px;outline:none;font-family:inherit;">
              <div style="display:flex;gap:8px;">
                <button onclick="window._bbSubmitPasswordChange()" style="flex:1;padding:10px;background:var(--brand-btn);color:white;border:none;border-radius:8px;font-size:0.9em;font-weight:600;cursor:pointer;-webkit-tap-highlight-color:transparent;" data-i18n="common.save">Save</button>
                <button onclick="document.getElementById('bbAccountPassFields').style.display='none';document.getElementById('bbAccountPassToggleBtn').style.display='';" style="padding:10px 14px;background:#f8f9fa;color:var(--text-muted-ink);border:2px solid #e9ecef;border-radius:8px;font-size:0.9em;cursor:pointer;-webkit-tap-highlight-color:transparent;" data-i18n="common.cancel">Cancel</button>
              </div>
            </div>
            <button id="bbAccountPassToggleBtn" onclick="document.getElementById('bbAccountPassFields').style.display='';document.getElementById('bbAccountPassToggleBtn').style.display='none';document.getElementById('bbAccountCurrentPass').focus();" style="width:100%;padding:12px;background:#f8f9fa;color:#495057;border:2px solid #e9ecef;border-radius:10px;font-size:0.95em;font-weight:600;cursor:pointer;-webkit-tap-highlight-color:transparent;" data-i18n="account.changePassword">Change password</button>
          </div>
          <!-- Change journal password (journal page only, js/journal.js
               _changeJournalPassword): shown when the account has one. -->
          <button id="bbAccountJournalPwBtn" onclick="window._bbChangeJournalPassword&&window._bbChangeJournalPassword()" style="display:none;width:100%;padding:12px;background:#f8f9fa;color:#495057;border:2px solid #e9ecef;border-radius:10px;font-size:0.95em;font-weight:600;cursor:pointer;margin-bottom:10px;-webkit-tap-highlight-color:transparent;" data-i18n="jpw145.btn">🔑 Change journal password</button>
          <div id="bbAccountEmailSection" style="margin-bottom:10px;">
            <div id="bbAccountEmailFields" style="display:none;margin-bottom:8px;">
              <input type="email" id="bbAccountNewEmail" placeholder="New email address" data-i18n-placeholder="account.newEmail" style="width:100%;padding:10px 12px;border:2px solid #e9ecef;border-radius:8px;font-size:0.9em;box-sizing:border-box;margin-bottom:6px;outline:none;font-family:inherit;">
              <input type="password" id="bbAccountEmailPass" placeholder="Current password" data-i18n-placeholder="account.currentPassword" style="width:100%;padding:10px 12px;border:2px solid #e9ecef;border-radius:8px;font-size:0.9em;box-sizing:border-box;margin-bottom:8px;outline:none;font-family:inherit;">
              <div style="display:flex;gap:8px;">
                <button onclick="window._bbSubmitEmailChange()" style="flex:1;padding:10px;background:var(--brand-btn);color:white;border:none;border-radius:8px;font-size:0.9em;font-weight:600;cursor:pointer;-webkit-tap-highlight-color:transparent;" data-i18n="common.save">Save</button>
                <button onclick="document.getElementById('bbAccountEmailFields').style.display='none';document.getElementById('bbAccountEmailToggleBtn').style.display='';" style="padding:10px 14px;background:#f8f9fa;color:var(--text-muted-ink);border:2px solid #e9ecef;border-radius:8px;font-size:0.9em;cursor:pointer;-webkit-tap-highlight-color:transparent;" data-i18n="common.cancel">Cancel</button>
              </div>
            </div>
            <button id="bbAccountEmailToggleBtn" onclick="document.getElementById('bbAccountEmailFields').style.display='';document.getElementById('bbAccountEmailToggleBtn').style.display='none';document.getElementById('bbAccountNewEmail').focus();" style="width:100%;padding:12px;background:#f8f9fa;color:#495057;border:2px solid #e9ecef;border-radius:10px;font-size:0.95em;font-weight:600;cursor:pointer;-webkit-tap-highlight-color:transparent;" data-i18n="account.changeEmail">Change email</button>
          </div>
          <div style="margin-bottom:10px;">
            <div style="font-size:0.78em;font-weight:600;color:var(--text-muted-ink);margin-bottom:6px;" data-i18n="account.language">Language</div>
            <select id="bbLangSelect" onchange="window.BB&&window.BB.i18n&&window.BB.i18n.setLanguage(this.value)" style="width:100%;padding:10px 12px;border:2px solid #e9ecef;border-radius:8px;font-size:0.9em;font-family:inherit;color:#495057;background:white;cursor:pointer;-webkit-appearance:none;appearance:none;">
              <option value="en">🇬🇧 English</option>
              <option value="es">🇪🇸 Español</option>
              <option value="fr">🇫🇷 Français</option>
              <option value="de">🇩🇪 Deutsch</option>
              <option value="it">🇮🇹 Italiano</option>
              <option value="pt">🇵🇹 Português</option>
              <option value="nl">🇳🇱 Nederlands</option>
              <option value="pl">🇵🇱 Polski</option>
              <option value="sv">🇸🇪 Svenska</option>
              <option value="zh">🇨🇳 中文</option>
            </select>
          </div>
          <button onclick="(window._fabOpenPersonalInfo||function(){})()" style="width:100%;padding:12px;background:white;color:#495057;border:2px solid #e9ecef;border-radius:10px;font-size:0.95em;font-weight:600;cursor:pointer;margin-bottom:10px;-webkit-tap-highlight-color:transparent;" data-i18n="fab.personalInfo">👤 Personal information</button>
          <!-- App Store guideline 5.1.1(v): account deletion must be reachable
               from wherever account management lives. This modal is the only
               account UI on survival-kit, and the one reviewers find first on
               index/journal, so the entry point belongs here. -->
          <!-- Universal ID accounts: the password, email and two-step live on the UNI·SIM Hub. -->
          <a id="bbAccountUidLink" href="https://app.unisim.co.uk/profile" target="_blank" rel="noopener" style="display:none;width:100%;box-sizing:border-box;padding:12px;margin-bottom:10px;background:#f8f9fa;color:#495057;border:2px solid #e9ecef;border-radius:10px;font-size:0.95em;font-weight:600;text-align:center;text-decoration:none;-webkit-tap-highlight-color:transparent;" data-i18n="uid.manage">Manage your Universal ID ↗</a>
          <div id="bbAccountDeleteSection" style="margin-bottom:10px;padding-top:10px;border-top:1px solid #e9ecef;">
            <button id="bbAccountDeleteBtn" onclick="window._bbAccountDelete()" style="width:100%;padding:12px;background:rgba(201,42,42,0.08);color:#c92a2a;border:2px solid #c92a2a;border-radius:10px;font-size:0.95em;font-weight:600;cursor:pointer;-webkit-tap-highlight-color:transparent;" data-i18n="account.deleteAccount">🗑️ Delete account</button>
            <!-- A guest: what the journal's Danger Zone page (gone in v365) did. -->
            <div id="bbAccountResetDesc" style="display:none;color:var(--text-muted-ink);font-size:0.78em;margin-top:6px;line-height:1.4;text-align:center;" data-i18n="journal.settings.fullResetDesc">Permanently delete all journal entries and reset all settings to their defaults. This cannot be undone.</div>
          </div>
          <div id="bbAccountDeleteLocked" style="display:none;margin-bottom:10px;padding-top:10px;border-top:1px solid #e9ecef;">
            <div style="color:var(--text-muted-ink);font-size:0.82em;padding:10px;border:1.5px solid #dee2e6;border-radius:10px;text-align:center;" data-i18n="account.deleteLocked">🔒 Account cannot be deleted</div>
          </div>
          <button onclick="window.closeAccountModal()" style="width:100%;padding:10px;background:#f8f9fa;color:var(--text-muted-ink);border:2px solid #e9ecef;border-radius:10px;font-size:0.9em;cursor:pointer;-webkit-tap-highlight-color:transparent;" data-i18n="common.cancel">Cancel</button>
          <div id="bbAccountVersion" style="margin-top:10px;text-align:center;font-size:0.7em;color:var(--text-muted-ink);letter-spacing:0.02em;"></div>
        </div>
      </div>
    `;
    const _target = document.getElementById('app-shell') || document.body;
    while (_wrap.firstChild) _target.appendChild(_wrap.firstChild);
    // Defer until after layout so #app-shell.offsetWidth is valid
    requestAnimationFrame(() => requestAnimationFrame(() => _applyFabDock()));
    // Apply translations to freshly-injected HTML
    if (window.BB && window.BB.i18n) window.BB.i18n.applyAll();
    // Wire auth modal listeners now that elements are in the DOM
    _bbWireAuthListeners();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', _injectHTML);
  } else {
    _injectHTML();
  }

  // ── FAB dock: visibility + slot positioning ───────────────────────────────

  /**
   * Recompute every FAB's visibility and horizontal position based on the
   * current localStorage state. Called on first injection, on every window
   * resize, and after any state change (picker action, hide-permanently).
   *
   * Behaviour summary:
   *   - Pre-tutorial (`bbFabsUnlocked !== '1'`): only the centre auth FAB
   *     shows, then it returns early.
   *   - Default FABs render in their assigned slot (or `slotNum` fallback).
   *   - Hidden defaults free their slot for an extra FAB or placeholder.
   *   - Truly empty slots show the dotted `+` placeholder which opens the picker.
   *
   * Slot horizontal positions are derived from `#app-shell.offsetWidth` on
   * desktop (≥920px, where the shell creates a containing block via
   * `transform: translateZ(0)`) and from `window.innerWidth` on mobile.
   *
   * @returns {void}
   */
  /**
   * Ids of the default FABs that got a slot on the last `_applyFabDock()`
   * run. The picker uses it to offer any visible-but-unplaced default (there
   * are five defaults for four slots), so a FAB squeezed out of the dock is
   * still reachable.
   * @type {Set<string>}
   */
  let _placedDefaults = new Set();
  /** Ids of the `auto` extras (🏠 Home) docked by default on the last run. */
  let _placedAutoExtras = new Set();
  /** What each slot showed on the last run: {kind, id, el} or {kind: 'empty', el} (the + dot). */
  let _slotItems = {};

  function _applyFabDock() {
    _slotItems = {};
    const _fabsUnlocked = BB.storage.get('FabsUnlocked') === '1';
    const _footer = document.querySelector('.fab-footer');

    // Center auth FAB: always visible. It's the single auth/profile button on
    // every page — shown during onboarding (when the rest of the dock is still
    // locked) and after. (index.html used to ship its own pre-dock
    // #authFabWrapper for the locked phase; that's been removed in favour of
    // this one to avoid two buttons stacked at the same coordinates.)
    const _authFab = document.getElementById('bbAuthFab');
    if (_authFab) _authFab.style.display = 'flex';

    // Slot positions relative to the fixed-positioning containing block.
    // At ≥920px on the web, #app-shell has transform:translateZ(0) so
    // position:fixed is relative to it → use offsetWidth.
    // At <920px, position:fixed is viewport-relative regardless of app-shell width → use innerWidth.
    // On native (Capacitor) the device-frame is suppressed and #app-shell has
    // transform:none (see the html.is-native CSS override), so the dock is
    // viewport-relative there too even on a wide iPad → use innerWidth.
    const _native = document.documentElement.classList.contains('is-native');
    const _appShell = document.getElementById('app-shell');
    const _shellW = (window.innerWidth >= 920 && !_native)
      ? ((_appShell && _appShell.offsetWidth) || window.innerWidth)
      : window.innerWidth;
    // iPad / wide screens (≥768px): the bar is capped at _DOCK_MAX_W and
    // centred, so the slots spread across that width rather than the whole
    // screen. On phones _dockW === _shellW and _dockL === 0 (unchanged).
    const _dockW = window.innerWidth >= 768 ? Math.min(_shellW, _DOCK_MAX_W) : _shellW;
    const _dockL = (_shellW - _dockW) / 2;
    const _slotPos = {
      1: Math.round(_dockL + _dockW * 0.10 - 22) + 'px',
      2: Math.round(_dockL + _dockW * 0.30 - 22) + 'px',
      3: Math.round(_dockL + _dockW * 0.70 - 22) + 'px',
      4: Math.round(_dockL + _dockW * 0.90 - 22) + 'px',
    };

    // Locked dock (during the tutorial): only the centre auth FAB shows. The
    // 🆘 Crisis Support FAB is hidden with the rest (James, 2026-10-13; from
    // 2026-10-09 it was the one exception, in slot 1). Its sheet still drops
    // "Hide this button" while locked (openChatModal), and the PIN screens keep
    // their own "Need help now?" button.
    // Lets the home version chip (#bbHomeVersion) switch to white text while
    // it sits on the page instead of the white dock bar.
    document.documentElement.classList.toggle('bb-dock-locked', !_fabsUnlocked);
    if (!_fabsUnlocked) {
      if (_footer) _footer.style.display = 'none';
      [document.getElementById('quickNoteFab'),
       document.getElementById('coffeeFab'), document.querySelector('.feedback-fab'),
       document.getElementById('reviewFab'), document.getElementById('gameFab')].forEach(el => { if (el) el.style.display = 'none'; });
      Object.values(_extraMap).forEach(id => { const el = document.getElementById(id); if (el) el.style.display = 'none'; });
      for (let s = 1; s <= 4; s++) { const ph = document.getElementById('fabPh' + s); if (ph) ph.style.display = 'none'; }
      const _chat = document.getElementById('chatFab');
      if (_chat) _chat.style.display = 'none';
      _placedDefaults = new Set();
      _placedAutoExtras = new Set();
      document.documentElement.classList.remove('bb-dock-survival');
      return;
    }

    if (_footer) _footer.style.display = '';

    const _defVis = {
      chat:     BB.storage.get('WaFabHidden')        !== '1',
      e2ee:     BB.storage.get('QuickNoteFabHidden') !== '1',
      coffee:   !_COFFEE_BLOCKED && BB.storage.get('CoffeeFabHidden') !== '1',
      feedback: BB.storage.get('FeedbackFabHidden')  !== '1',
      review:   BB.storage.get('ReviewFabHidden')    !== '1',
      game:     BB.storage.get('GameFabHidden')      !== '1',
    };
    const _defEl = {
      chat:     document.getElementById('chatFab'),
      e2ee:     document.getElementById('quickNoteFab'),
      coffee:   document.getElementById('coffeeFab'),
      feedback: document.querySelector('.feedback-fab'),
      review:   document.getElementById('reviewFab'),
      game:     document.getElementById('gameFab'),
    };

    // Resolve which slot each visible default FAB lives in, in three passes:
    //   1. an explicit picker assignment (bbFabSlot_N === id) always wins;
    //   2. otherwise, for `auto` FABs only, the natural `slotNum` if still free;
    //   3. otherwise the lowest free slot.
    // Slots the user gave to an extra FAB are skipped by passes 2 and 3, so a
    // default never evicts a button the user chose to dock. A FAB left without
    // a slot stays out of the dock and is offered in the picker (see
    // `_placedDefaults`), as are the non-`auto` defaults until they're picked.
    const _defaultSlotMap = {};
    const _slotOccupied = {};
    const _visibleDefaults = _FAB_DEFAULTS.filter(_def => _defVis[_def.id]);
    const _unassigned = [];
    _visibleDefaults.forEach(_def => {
      let _found = null;
      for (let s = 1; s <= 4; s++) {
        if (BB.storage.get('FabSlot_' + s) === _def.id) { _found = s; break; }
      }
      if (_found !== null) {
        _defaultSlotMap[_def.id] = _found;
        _slotOccupied[_found] = true;
      } else if (_isAuto(_def)) {
        _unassigned.push(_def);
      }
    });
    const _extraClaimed = {};
    for (let s = 1; s <= 4; s++) {
      const _a = BB.storage.get('FabSlot_' + s);
      if (_a && _extraMap[_a]) _extraClaimed[s] = true;
    }
    _unassigned.forEach(_def => {
      if (!_slotOccupied[_def.slotNum] && !_extraClaimed[_def.slotNum]) {
        _defaultSlotMap[_def.id] = _def.slotNum;
        _slotOccupied[_def.slotNum] = true;
      }
    });
    _unassigned.forEach(_def => {
      if (_defaultSlotMap[_def.id]) return;
      for (let s = 1; s <= 4; s++) {
        if (!_slotOccupied[s] && !_extraClaimed[s]) {
          _defaultSlotMap[_def.id] = s; _slotOccupied[s] = true; return;
        }
      }
    });

    _placedDefaults = new Set(Object.keys(_defaultSlotMap));

    _FAB_DEFAULTS.forEach(_def => {
      const _el = _defEl[_def.id];
      if (!_el) return;
      const _slot = _defaultSlotMap[_def.id];
      _el.style.display = _slot ? (_def.id === 'feedback' ? '' : 'flex') : 'none';
      if (_slot) { _el.style.left = _slotPos[_slot]; _slotItems[_slot] = { kind: 'default', id: _def.id, el: _el }; }
    });

    // Hide all extras first, then show the assigned ones
    Object.values(_extraMap).forEach(id => { const el = document.getElementById(id); if (el) el.style.display = 'none'; });
    for (let s = 1; s <= 4; s++) {
      if (!_slotOccupied[s]) {
        const _assigned = BB.storage.get('FabSlot_' + s);
        if (_assigned && _extraMap[_assigned]) {
          const _ef = document.getElementById(_extraMap[_assigned]);
          if (_ef) { _ef.style.display = 'flex'; _ef.style.left = _slotPos[s]; _slotItems[s] = { kind: 'extra', id: _assigned, el: _ef }; }
        }
      }
    }

    // `auto` extras (🏠 Home) take their slotNum when nothing is assigned
    // there and no default landed in it — and they aren't hidden or docked
    // elsewhere by the user (then the loop above already showed them).
    _placedAutoExtras = new Set();
    _FAB_EXTRAS.forEach(_ex => {
      if (!_ex.auto || localStorage.getItem(_ex.hiddenKey) === '1') return;
      for (let s = 1; s <= 4; s++) if (BB.storage.get('FabSlot_' + s) === _ex.id) return;
      const s = _ex.slotNum;
      if (_slotOccupied[s] || BB.storage.get('FabSlot_' + s)) return;
      const _ef = document.getElementById(_extraMap[_ex.id]);
      if (!_ef) return;
      _ef.style.display = 'flex';
      _ef.style.left = _slotPos[s];
      _slotOccupied[s] = true;
      _slotItems[s] = { kind: 'extra', id: _ex.id, el: _ef };
      _placedAutoExtras.add(_ex.id);
    });

    // 🧰 on the dock: the journal's own phone Survival Kit button (which sits
    // just above the dock) steps aside rather than show the same thing twice.
    const _skDock = document.getElementById('survivalExtraFab');
    document.documentElement.classList.toggle('bb-dock-survival', !!_skDock && _skDock.style.display === 'flex');

    // Placeholder dots for truly empty slots
    for (let s = 1; s <= 4; s++) {
      const _ph = document.getElementById('fabPh' + s);
      if (!_ph) continue;
      const _assigned = BB.storage.get('FabSlot_' + s);
      const _hasExtra = _assigned && _extraMap[_assigned] && !_slotOccupied[s];
      _ph.style.display = (!_slotOccupied[s] && !_hasExtra) ? 'flex' : 'none';
      _ph.style.left = _slotPos[s];
      if (_ph.style.display === 'flex') _slotItems[s] = { kind: 'empty', el: _ph };
    }
  }
  window._applyFabDock = _applyFabDock;
  window.addEventListener('resize', _applyFabDock);

  // ── FAB picker ────────────────────────────────────────────────────────────

  /** Slot the picker is currently choosing for (1–4). Captured per-open. */
  let _fabPickerSlot = null;

  /**
   * Open the picker sheet for `slot`. Lists every default FAB the user has
   * hidden (so they can re-add it) plus every extra FAB not currently
   * assigned to another slot. Selecting an option clears that FAB's hidden
   * flag, removes it from any other slot it occupies, assigns it to `slot`,
   * re-renders the dock and syncs to Firestore.
   *
   * @param {number} slot Target slot (1–4).
   */
  window._openFabPicker = function (slot) {
    _fabPickerSlot = slot;
    const _opts = document.getElementById('bbFabPickerOptions');
    if (!_opts) return;
    _opts.innerHTML = '';
    _FAB_DEFAULTS.forEach(_def => {
      if (_def.id === 'coffee' && _COFFEE_BLOCKED) return;
      // Offer a default when the user hid it, and also when it is visible but
      // could not be placed (more defaults than slots — see _placedDefaults).
      if (localStorage.getItem(_def.hiddenKey) === '1' || !_placedDefaults.has(_def.id)) {
        const _btn = document.createElement('button');
        _btn.style.cssText = 'display:flex;align-items:center;gap:14px;width:100%;padding:13px 14px;background:#f8f9fa;border:1.5px solid #e9ecef;border-radius:14px;cursor:pointer;text-align:left;-webkit-tap-highlight-color:transparent;';
        _btn.innerHTML = `<span style="font-size:1.6em;line-height:1;">${_def.icon}</span><div><div style="font-weight:700;font-size:0.95em;color:#212529;">${_bbT('fab.picker.' + _def.id + 'Label', _def.label)}</div><div style="font-size:0.8em;color:var(--text-muted-ink);margin-top:2px;">${_bbT('fab.picker.' + _def.id + 'Desc', _def.desc)}</div></div>`;
        _btn.addEventListener('click', () => {
          localStorage.removeItem(_def.hiddenKey);
          for (let s = 1; s <= 4; s++) {
            if (BB.storage.get('FabSlot_' + s) === _def.id) BB.storage.remove('FabSlot_' + s);
          }
          BB.storage.set('FabSlot_' + _fabPickerSlot, _def.id);
          closeFabPicker();
          _applyFabDock();
          _syncFabsToFirestore();
          _dockHoldHint();
        });
        _opts.appendChild(_btn);
      }
    });
    const _assignedExtras = new Set(_placedAutoExtras);
    for (let s = 1; s <= 4; s++) {
      const v = BB.storage.get('FabSlot_' + s);
      if (v && _extraMap[v]) _assignedExtras.add(v);
    }
    _FAB_EXTRAS.forEach(_extra => {
      if (!_assignedExtras.has(_extra.id)) {
        const _btn = document.createElement('button');
        _btn.style.cssText = 'display:flex;align-items:center;gap:14px;width:100%;padding:13px 14px;background:#f8f9fa;border:1.5px solid #e9ecef;border-radius:14px;cursor:pointer;text-align:left;-webkit-tap-highlight-color:transparent;';
        _btn.innerHTML = `<span style="font-size:1.6em;line-height:1;">${_extra.icon}</span><div><div style="font-weight:700;font-size:0.95em;color:#212529;">${_bbT('fab.picker.' + _extra.id + 'Label', _extra.label)}</div><div style="font-size:0.8em;color:var(--text-muted-ink);margin-top:2px;">${_bbT('fab.picker.' + _extra.id + 'Desc', _extra.desc)}</div></div>`;
        _btn.addEventListener('click', () => {
          if (_extra.hiddenKey) localStorage.removeItem(_extra.hiddenKey);
          for (let s = 1; s <= 4; s++) {
            if (BB.storage.get('FabSlot_' + s) === _extra.id) BB.storage.remove('FabSlot_' + s);
          }
          BB.storage.set('FabSlot_' + _fabPickerSlot, _extra.id);
          closeFabPicker();
          _applyFabDock();
          _syncFabsToFirestore();
          _dockHoldHint();
        });
        _opts.appendChild(_btn);
      }
    });
    if (!_opts.firstChild) {
      _opts.innerHTML = '<div style="text-align:center;color:var(--text-muted-ink);font-size:0.9em;padding:16px 0;">' + _bbT('fab.pickerEmpty', 'No buttons available to add.') + '</div>';
    }
    const _m = document.getElementById('bbFabPickerModal');
    if (_m) _m.style.display = 'flex';
  };
  /** Dismiss the picker without making a change. */
  window.closeFabPicker = function () {
    const _m = document.getElementById('bbFabPickerModal');
    if (_m) _m.style.display = 'none';
  };

  /**
   * Remove an extra FAB from whichever slot it occupies. Called from the
   * "Hide … from the dock?" question you get by holding a dock button.
   * @param {string} extraId One of the `_FAB_EXTRAS[].id` values.
   */
  window._hideExtraFab = function (extraId) {
    // An `auto` extra would dock itself again: remember it was taken off.
    const _ex = _FAB_EXTRAS.find(e => e.id === extraId);
    if (_ex && _ex.auto) localStorage.setItem(_ex.hiddenKey, '1');
    for (let s = 1; s <= 4; s++) {
      if (BB.storage.get('FabSlot_' + s) === extraId) BB.storage.remove('FabSlot_' + s);
    }
    _applyFabDock();
    _syncFabsToFirestore();
  };

  // ── Hold a dock button to hide it ─────────────────────────────────────────
  // James, 2026-10-20: tap and hold (or right-click) any dock shortcut for
  // "Hide … from the dock?". The shortcuts that go straight to a page (🧰,
  // 💬) have no sheet with "Hide this button", and this works the same for
  // every button. The first time something is added to the dock, a hint says
  // so (bbDockHoldHintDone).

  /** Dock button element id → default FAB id; extras come from _extraMap. */
  const _DEF_BTN = { chatFab: 'chat', quickNoteFab: 'e2ee', coffeeFab: 'coffee', reviewFab: 'review', gameFab: 'game' };
  /** The `_showHidePermanently` type for each default FAB id. */
  const _DEF_HIDE = { chat: 'chat', e2ee: 'quicknote', coffee: 'coffee', feedback: 'feedback', review: 'review', game: 'game' };
  const _DOCK_SEL = '#chatFab, #quickNoteFab, #coffeeFab, .feedback-fab, #reviewFab, #gameFab, .bb-extra-fab';
  const _HOLD_MS = 500;

  /** The dock shortcut `el` is, as {kind: 'default'|'extra', id}, or null. */
  function _dockItemOf(el) {
    const btn = el && el.closest ? el.closest(_DOCK_SEL) : null;
    if (!btn || btn.style.display === 'none') return null;
    if (_DEF_BTN[btn.id]) return { kind: 'default', id: _DEF_BTN[btn.id], btn };
    if (btn.classList.contains('feedback-fab')) return { kind: 'default', id: 'feedback', btn };
    for (const k in _extraMap) if (_extraMap[k] === btn.id) return { kind: 'extra', id: k, btn };
    return null;
  }
  function _dockItemDef(item) {
    return (item.kind === 'default' ? _FAB_DEFAULTS : _FAB_EXTRAS).find(d => d.id === item.id) || { icon: '', label: item.id };
  }

  let _holdItem = null;
  function _dockHoldClose() {
    const m = document.getElementById('bbDockHoldModal');
    if (m) m.classList.remove('open');
    _holdItem = null;
  }
  window._dockHoldClose = _dockHoldClose;

  /** "Hide 🧰 Survival Kit from the dock?" for `item`. */
  function _dockHoldOpen(item) {
    // While the dock is locked (the tutorial) nothing on it can be hidden.
    if (BB.storage.get('FabsUnlocked') !== '1') return;
    _holdItem = item;
    let m = document.getElementById('bbDockHoldModal');
    if (!m) {
      m = document.createElement('div');
      m.id = 'bbDockHoldModal';
      m.className = 'bb-fab-modal';
      m.setAttribute('role', 'dialog');
      m.setAttribute('aria-modal', 'true');
      m.setAttribute('aria-labelledby', 'bbDockHoldTitle');
      m.addEventListener('click', e => { if (e.target === m) _dockHoldClose(); });
      document.body.appendChild(m);
    }
    const def = _dockItemDef(item);
    const name = _bbT('fab.picker.' + item.id + 'Label', def.label);
    m.innerHTML = '<div style="background:white;border-radius:20px;padding:22px 22px 18px;text-align:center;max-width:320px;width:100%;box-shadow:0 8px 32px rgba(0,0,0,0.22);">' +
      '<div aria-hidden="true" style="font-size:2em;margin-bottom:6px;">' + def.icon + '</div>' +
      '<div id="bbDockHoldTitle" style="font-weight:700;font-size:1.05em;color:#212529;margin-bottom:8px;"></div>' +
      '<p style="font-size:0.86em;color:var(--text-muted-ink);line-height:1.5;margin:0 0 16px;"></p>' +
      '<div style="display:flex;flex-direction:column;gap:8px;">' +
      '<button type="button" id="bbDockHoldHide" style="padding:13px;background:var(--brand-btn);color:white;border:none;border-radius:12px;font:inherit;font-weight:700;font-size:0.95em;cursor:pointer;-webkit-tap-highlight-color:transparent;"></button>' +
      '<button type="button" id="bbDockHoldCancel" style="padding:10px;background:none;border:none;color:var(--text-muted-ink);font:inherit;font-size:0.9em;cursor:pointer;-webkit-tap-highlight-color:transparent;"></button>' +
      '</div></div>';
    m.querySelector('#bbDockHoldTitle').textContent = _bbT('fab.dockHold.title', 'Hide ' + name + ' from the dock?', { name });
    m.querySelector('p').textContent = _bbT('fab.dockHold.body', 'You can add it back any time with the + on the dock.');
    const hide = m.querySelector('#bbDockHoldHide');
    hide.textContent = _bbT('fab.dockHold.hide', 'Hide');
    hide.onclick = () => {
      const it = _holdItem;
      _dockHoldClose();
      if (!it) return;
      if (it.kind === 'extra') window._hideExtraFab(it.id);
      else window._showHidePermanently(_DEF_HIDE[it.id]);
    };
    const cancel = m.querySelector('#bbDockHoldCancel');
    cancel.textContent = _bbT('common.cancel', 'Cancel');
    cancel.onclick = _dockHoldClose;
    m.classList.add('open');
    try { hide.focus({ preventScroll: true }); } catch (_) {}
  }
  window._dockHoldOpen = function (id) {
    const el = document.getElementById(_extraMap[id] || Object.keys(_DEF_BTN).find(k => _DEF_BTN[k] === id) || '') ||
      (id === 'feedback' ? document.querySelector('.feedback-fab') : null);
    const item = _dockItemOf(el);
    if (item) _dockHoldOpen(item);
  };

  // ── Hold and drag (James, 2026-12-12: "follow the global rules, tap and
  // hold to reorganise and tap and drag to a small 'remove from dock' space
  // to remove it (put it just above the dock so easy to reach)"). Holding a
  // dock button picks it up and shows "Remove from dock" just above the bar;
  // dropping it on another slot swaps the two (an empty + slot takes it),
  // dropping it on Remove takes it off with an Undo. Held and let go without
  // moving, it asks "Hide … from the dock?" as before (also right-click).
  const _DOCK_KEYS = ['bbWaFabHidden', 'bbQuickNoteFabHidden', 'bbCoffeeFabHidden', 'bbFeedbackFabHidden', 'bbReviewFabHidden', 'bbGameFabHidden', 'bbHomeFabHidden'];
  function _dockSnapshot() {
    const snap = {};
    for (let s = 1; s <= 4; s++) snap['bbFabSlot_' + s] = localStorage.getItem('bbFabSlot_' + s);
    _DOCK_KEYS.forEach(k => { snap[k] = localStorage.getItem(k); });
    return snap;
  }
  function _dockRestore(snap) {
    Object.keys(snap).forEach(k => { if (snap[k] == null) localStorage.removeItem(k); else localStorage.setItem(k, snap[k]); });
    _applyFabDock();
    _syncFabsToFirestore();
  }
  function _slotOfItem(item) {
    for (let s = 1; s <= 4; s++) { const it = _slotItems[s]; if (it && it.kind === item.kind && it.id === item.id) return s; }
    return null;
  }
  /** Move `item` to slot `to`; whatever was there takes the slot it left. */
  function _dockMove(item, to) {
    const from = _slotOfItem(item);
    if (!from || from === to) return false;
    const other = _slotItems[to] && _slotItems[to].kind !== 'empty' ? _slotItems[to] : null;
    for (let s = 1; s <= 4; s++) {
      const v = BB.storage.get('FabSlot_' + s);
      if (v === item.id || (other && v === other.id)) BB.storage.remove('FabSlot_' + s);
    }
    BB.storage.set('FabSlot_' + to, item.id);
    if (other) BB.storage.set('FabSlot_' + from, other.id);
    _applyFabDock();
    _syncFabsToFirestore();
    return true;
  }
  window._dockMove = function (id, to) {
    for (let s = 1; s <= 4; s++) { const it = _slotItems[s]; if (it && it.id === id) return _dockMove(it, to); }
    return false;
  };
  function _dockRemove(item) {
    const snap = _dockSnapshot();
    if (item.kind === 'extra') window._hideExtraFab(item.id);
    else window._showHidePermanently(_DEF_HIDE[item.id]);
    const def = _dockItemDef(item);
    const name = _bbT('fab.picker.' + item.id + 'Label', def.label);
    _dockToast(_bbT('fab.dockHold.removed', name + ' removed from the dock', { name }), () => _dockRestore(snap));
  }
  window._dockRemove = function (id) {
    for (let s = 1; s <= 4; s++) { const it = _slotItems[s]; if (it && it.id === id) return _dockRemove(it); }
  };
  function _dockToast(text, undo) {
    let el = document.getElementById('bbDockToast');
    if (el) el.remove();
    el = document.createElement('div');
    el.id = 'bbDockToast';
    el.setAttribute('role', 'status');
    const span = document.createElement('span');
    span.textContent = text;
    el.appendChild(span);
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = _bbT('common.undo', 'Undo');
    b.onclick = () => { el.remove(); undo(); };
    el.appendChild(b);
    document.body.appendChild(el);
    setTimeout(() => { if (el.isConnected) el.remove(); }, 6000);
  }
  function _dockZone() {
    let z = document.getElementById('bbDockRemove');
    if (!z) {
      z = document.createElement('div');
      z.id = 'bbDockRemove';
      z.setAttribute('aria-hidden', 'true');
      document.body.appendChild(z);
    }
    z.textContent = '🗑️ ' + _bbT('fab.dockHold.remove', 'Remove from dock');
    return z;
  }
  function _slotCentres() {
    const c = {};
    for (let s = 1; s <= 4; s++) {
      const it = _slotItems[s];
      if (!it || !it.el) continue;
      const r = it.el.getBoundingClientRect();
      if (r.width) c[s] = r.left + r.width / 2;
    }
    return c;
  }

  (function () {
    let timer = null, start = null, fired = 0, drag = null;
    const cancel = () => { if (timer) { clearTimeout(timer); timer = null; } if (!drag) start = null; };
    function endDrag(drop) {
      const d = drag; drag = null; start = null;
      if (!d) return;
      // The click that follows this release is not a tap, however long the hold.
      fired = Date.now();
      d.btn.classList.remove('bb-dock-lifted');
      d.btn.style.transform = '';
      if (d.target && d.target.el) d.target.el.classList.remove('bb-dock-target');
      const z = document.getElementById('bbDockRemove');
      const overZone = z && z.classList.contains('over');
      if (z) z.classList.remove('show', 'over');
      if (!drop) return;
      if (!d.moved) { _dockHoldOpen(d.item); return; }
      if (overZone) { try { if (BB.nf && BB.nf.haptic) BB.nf.haptic('medium'); } catch (_) {} _dockRemove(d.item); return; }
      if (d.slot && d.slot !== d.from) { try { if (BB.nf && BB.nf.haptic) BB.nf.haptic('light'); } catch (_) {} _dockMove(d.item, d.slot); }
    }
    document.addEventListener('pointerdown', e => {
      fired = 0; // a new press: only the release of a hold is swallowed
      if (e.button || drag) return;
      const item = _dockItemOf(e.target);
      if (!item) return;
      cancel();
      start = { x: e.clientX, y: e.clientY };
      timer = setTimeout(() => {
        timer = null;
        if (BB.storage.get('FabsUnlocked') !== '1') return;
        fired = Date.now();
        try { if (BB.nf && BB.nf.haptic) BB.nf.haptic('medium'); } catch (_) {}
        const from = _slotOfItem(item);
        drag = { item, btn: item.btn, from, slot: from, moved: false, target: null, centres: _slotCentres() };
        item.btn.classList.add('bb-dock-lifted');
        item.btn.style.transform = 'scale(1.18)';
        _dockZone().classList.add('show');
      }, _HOLD_MS);
    }, true);
    document.addEventListener('pointermove', e => {
      if (drag) {
        e.preventDefault();
        const dx = e.clientX - start.x, dy = e.clientY - start.y;
        if (Math.hypot(dx, dy) > 10) drag.moved = true;
        drag.btn.style.transform = 'translate(' + dx + 'px,' + dy + 'px) scale(1.18)';
        const z = document.getElementById('bbDockRemove');
        const r = z ? z.getBoundingClientRect() : null;
        const over = !!r && e.clientX > r.left - 16 && e.clientX < r.right + 16 && e.clientY > r.top - 16 && e.clientY < r.bottom + 16;
        if (z) z.classList.toggle('over', over);
        let best = null, bd = Infinity;
        if (!over) for (const k in drag.centres) { const dd = Math.abs(drag.centres[k] - e.clientX); if (dd < bd) { bd = dd; best = +k; } }
        drag.slot = over ? null : best;
        const t = best && best !== drag.from ? _slotItems[best] : null;
        if (drag.target !== t) {
          if (drag.target && drag.target.el) drag.target.el.classList.remove('bb-dock-target');
          if (t && t.el) t.el.classList.add('bb-dock-target');
          drag.target = t;
        }
        return;
      }
      if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) cancel();
    }, { capture: true, passive: false });
    document.addEventListener('pointerup', () => { if (drag) endDrag(true); else cancel(); }, true);
    document.addEventListener('pointercancel', () => { if (drag) endDrag(false); else cancel(); }, true);
    window.addEventListener('scroll', () => { if (!drag) cancel(); }, true);
    // The release after a hold is not a tap: it would open the button, or
    // land on the question's Cancel (now under the finger) and shut it.
    document.addEventListener('click', e => {
      if (fired && Date.now() - fired < 1500) {
        e.preventDefault(); e.stopImmediatePropagation(); fired = 0;
      }
    }, true);
    // Right-click / the long-press menu: the question, never the browser's menu.
    document.addEventListener('contextmenu', e => {
      const item = _dockItemOf(e.target);
      if (!item) return;
      e.preventDefault();
      if (fired && Date.now() - fired < 1500) return;
      cancel();
      _dockHoldOpen(item);
    }, true);
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        if (drag) endDrag(false);
        else if (document.getElementById('bbDockHoldModal')?.classList.contains('open')) _dockHoldClose();
      }
    });
  })();

  /** Once, after the first "Add to dock": how to take a button off again. */
  function _dockHoldHint() {
    if (BB.storage.get('DockHoldHintDone') === '1') return;
    BB.storage.set('DockHoldHintDone', '1');
    const coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    const el = document.createElement('div');
    el.id = 'bbDockHoldHint';
    el.setAttribute('role', 'status');
    el.textContent = coarse
      ? _bbT('fab.dockHold.hintTap', 'Tip: hold a button on the dock and drag it to move it, or onto Remove from dock to take it off.')
      : _bbT('fab.dockHold.hintClick', 'Tip: hold a button on the dock and drag it to move it, or onto Remove from dock to take it off. Right-click to hide it.');
    el.style.cssText = 'position:fixed;left:16px;right:16px;bottom:calc(104px + env(safe-area-inset-bottom,0px));z-index:10050;max-width:420px;margin:0 auto;' +
      'background:#212529;color:#fff;border-radius:12px;padding:12px 14px;font-size:0.88em;line-height:1.4;text-align:center;box-shadow:0 6px 24px rgba(0,0,0,.3);cursor:pointer;';
    const gone = () => { el.remove(); };
    el.addEventListener('click', gone);
    document.body.appendChild(el);
    setTimeout(gone, 7000);
  }

  // ── Core FAB modal open/close ─────────────────────────────────────────────
  // Thin show/hide handlers wired to inline `onclick=` attributes.

  /** @returns {void} */
  /**
   * Opens the 🆘 sheet. Its markup is the UK's (Samaritans, Shout, NHS 111,
   * 999) in case crisis.js didn't load; otherwise the rows are swapped for the
   * country's crisis lines plus its emergency number (js/shared/crisis.js), or
   * findahelpline.com where the country isn't listed. `fromLock` is the PIN lock screen's "Need help now?"
   * link: the sheet then sits above the lock overlay and drops the
   * "Hide this button" option, which means nothing there. It is dropped while
   * the dock is still locked too: the 🆘 FAB is then the only crisis link on
   * the page, so it mustn't be hideable.
   */
  window.openChatModal = function (fromLock) {
    const modal = document.getElementById('chatModal');
    if (!modal) return;
    const C = window.BB && BB.crisis;
    const box = document.getElementById('chatModalLines');
    if (C && box) {
      const g = C.get();
      // Every country, the UK too: the static markup above is only the
      // fallback for when crisis.js didn't load.
      {
        const cls = {
          rowStyle: 'display:flex;align-items:center;gap:12px;padding:13px 14px;background:#f8f9fa;border-radius:12px;text-decoration:none;color:#212529;margin-bottom:10px;text-align:left;',
          icoStyle: 'font-size:1.6em;line-height:1;',
          textTag: 'div',
          nameStyle: 'font-weight:700;font-size:0.95em;',
          subStyle: 'color:var(--text-muted-ink);font-size:0.82em;margin-top:1px;',
        };
        box.textContent = '';
        g.lines.forEach(l => box.appendChild(C.row(l, cls)));
        if (g.emergency) {
          box.appendChild(C.row({ name: BB.t('crisis.emergency'), href: 'tel:' + g.emergency, icon: '🚑',
            sub: BB.t('crisis.callN', { n: g.emergency }) }, cls));
        } else {
          // Not a listed country: no number to show, so say what to do.
          const em = document.createElement('div');
          em.style.cssText = cls.rowStyle;
          const ico = document.createElement('span');
          ico.style.cssText = cls.icoStyle; ico.setAttribute('aria-hidden', 'true'); ico.textContent = '🚑';
          const txt = document.createElement('div');
          const nm = document.createElement('div');
          nm.style.cssText = cls.nameStyle; nm.textContent = BB.t('crisis.emergency');
          const sb = document.createElement('div');
          sb.style.cssText = cls.subStyle; sb.textContent = BB.t('fix143.localEmergency');
          txt.appendChild(nm); txt.appendChild(sb); em.appendChild(ico); em.appendChild(txt);
          box.appendChild(em);
        }
        if (g.cc && !g.uk) {
          const more = document.createElement('a');
          more.href = g.findUrl; more.target = '_blank'; more.rel = 'noopener';
          more.style.cssText = 'display:block;font-size:0.8em;color:var(--text-muted-ink);margin:2px 0 14px;';
          more.textContent = BB.t('crisis.elsewhere');
          box.appendChild(more);
        } else if (box.lastChild) {
          box.lastChild.style.marginBottom = '14px';
        }
      }
    }
    // 🛟 My safety plan, under the lines. From the PIN screen only when the
    // user chose to show the plan there (the PIN screen's own 🛟 rule), so the
    // sheet never opens a plan the PIN is meant to keep shut.
    const planBtn = document.getElementById('chatModalPlan');
    const SP = window.BB && BB.safetyPlan;
    _chatFromLock = !!fromLock;
    if (planBtn) {
      const show = !!SP && (!fromLock || SP.showsOnLock());
      planBtn.style.display = show ? 'flex' : 'none';
      if (show) {
        document.getElementById('chatModalPlanName').textContent = BB.t('safety.plan.title');
        document.getElementById('chatModalPlanSub').textContent = BB.t(SP.hasContent() ? 'safety.plan.bannerSub' : 'safety.plan.bannerSubEmpty');
      }
    }
    modal.style.zIndex = fromLock ? '10003' : '';
    modal.classList.add('open');
  };
  /** @returns {void} */
  window.closeChatModal = function () { document.getElementById('chatModal').classList.remove('open'); };
  let _chatFromLock = false;
  /** The 🆘 sheet's 🛟 row: the plan (read-only from the PIN screen), the sheet closed behind it. */
  window._openPlanFromCrisis = function () {
    const SP = window.BB && BB.safetyPlan;
    window.closeChatModal();
    if (!SP) return;
    if (_chatFromLock) SP.openViewer({ fromLock: true });
    else SP.open({ edit: !SP.hasContent() });
  };
  /**
   * The dock's 🛟: My safety plan, opened over the page (write it first if
   * it's empty). Every dock page loads js/shared/safety-plan.js; the
   * Survival Kit deep link is only a fallback.
   */
  window.openSafetyPlanFromDock = function () {
    const SP = window.BB && BB.safetyPlan;
    if (SP) { SP.open({ edit: !SP.hasContent() }); return; }
    window.location.href = 'survival-kit.html#safety-plan';
  };
  /** @returns {void} */
  window.openSecurityModal = function () {
    // A guest who chose "Continue without a PIN" (pin143): their entries are
    // stored on this phone unencrypted, so say so here.
    var note = document.getElementById('securityNoPinNote');
    if (note) {
      var noPin = false;
      try {
        var signed = !!window.currentUser || localStorage.getItem('bbSignedInHint') === '1';
        for (var i = 0; !signed && i < localStorage.length; i++) {
          var k = localStorage.key(i);
          if (k && k.indexOf('firebase:authUser:') === 0 && localStorage.getItem(k)) signed = true;
        }
        noPin = !signed && localStorage.getItem('bbGuestNoPin') === '1' && !localStorage.getItem('bbGuestPinSalt');
      } catch (_) {}
      note.style.display = noPin ? '' : 'none';
      // Without a PIN these three aren't true of this guest's entries.
      ['fab.security.pinBody', 'fab.security.passwordBody', 'fab.security.e2eeBody'].forEach(function (k) {
        var el = document.querySelector('#securityModal [data-i18n-html="' + k + '"]');
        if (el) el.style.display = noPin ? 'none' : '';
      });
    }
    document.getElementById('securityModal').classList.add('open');
  };
  /** @returns {void} */
  window.closeSecurityModal = function () { document.getElementById('securityModal').classList.remove('open'); };

  /**
   * Open the "Leave a review" modal. In the native shells only the store the
   * app was actually installed from is offered (linking an iOS user at Google
   * Play is dead weight, and App Store guideline 3.1.1 dislikes pointing at
   * other storefronts); on the web both listings are shown so the visitor can
   * pick whichever platform they're on.
   *
   * @returns {void}
   */
  window.openReviewModal = function () {
    const _ios     = !!(window.BB && BB.platform && BB.platform.isIOS());
    const _android = !!(window.BB && BB.platform && BB.platform.isAndroid());
    const _native  = !!(window.BB && BB.platform && BB.platform.isNative());
    const _showIos     = !_native || _ios;
    const _showAndroid = !_native || _android;
    const _iosLink = document.getElementById('bbReviewIosLink');
    if (_iosLink) {
      _iosLink.href = _STORE_URLS.ios;
      _iosLink.style.display = _showIos ? 'block' : 'none';
    }
    const _androidLink = document.getElementById('bbReviewAndroidLink');
    if (_androidLink) {
      _androidLink.href = _STORE_URLS.android;
      _androidLink.style.display = _showAndroid ? 'block' : 'none';
    }
    document.getElementById('bbReviewModal').classList.add('open');
  };
  /** @returns {void} */
  window.closeReviewModal = function () { document.getElementById('bbReviewModal').classList.remove('open'); };

  /**
   * Open the "Buy us a coffee" modal and best-effort fetch the current
   * funding percentage from `counters/appCosts` in Firestore. Fails silently
   * on network/permission errors — the modal still opens.
   * @returns {Promise<void>}
   */
  window.openCoffeeModal = async function () {
    document.getElementById('coffeeModal2').classList.add('open');
    const _db = window.db || (window.firebase && window.firebase.firestore ? window.firebase.firestore() : null);
    if (_db) {
      try {
        const _snap = await _db.collection('counters').doc('appCosts').get();
        if (_snap.exists) {
          const d = _snap.data();
          const pct = d.totalFunded && d.monthlyTarget ? Math.round((d.totalFunded / d.monthlyTarget) * 100) : null;
          const _el = document.getElementById('bbCoffeeFundedText');
          if (_el && pct !== null) { _el.textContent = (window.BB && window.BB.t) ? window.BB.t('fab.coffee.funded', { pct: pct }) : (pct + '% of this month funded — thank you!'); _el.style.display = ''; }
        }
      } catch (e) {}
    }
  };
  /** @returns {void} */
  window.closeCoffeeModal = function () { document.getElementById('coffeeModal2').classList.remove('open'); };

  // ── Feedback FAB ──────────────────────────────────────────────────────────

  /** Currently-selected feedback type ('support' | 'bug' | 'comment' | 'idea') or null. */
  let _fbType = null;
  /** Base64-encoded compressed screenshot, or null. */
  let _fbScreenshotData = null;

  /**
   * Compress an image File to a base64 JPEG (max 900px on longest side,
   * quality 0.65) using an off-screen canvas.
   * @param {File} file
   * @returns {Promise<string>} data-URL string
   */
  function _compressFbImage(file) {
    return new Promise(function (resolve, reject) {
      const reader = new FileReader();
      reader.onload = function (e) {
        const img = new Image();
        img.onload = function () {
          const MAX = 900;
          let w = img.width, h = img.height;
          if (w > MAX || h > MAX) {
            if (w > h) { h = Math.round(h * MAX / w); w = MAX; }
            else       { w = Math.round(w * MAX / h); h = MAX; }
          }
          const canvas = document.createElement('canvas');
          canvas.width = w; canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL('image/jpeg', 0.65));
        };
        img.onerror = reject;
        img.src = e.target.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  window._onFbScreenshotChange = async function (input) {
    const file = input.files && input.files[0];
    if (!file) return;
    const preview = document.getElementById('bbFbScreenshotPreview');
    const thumb   = document.getElementById('bbFbScreenshotThumb');
    const errEl   = document.getElementById('bbFbError');
    try {
      const dataUrl = await _compressFbImage(file);
      // Firestore document limit ~1MB; base64 JPEG should be well under that.
      // Guard anyway: ~750 KB of base64 ≈ 1MB binary.
      if (dataUrl.length > 768000) {
        if (errEl) { errEl.textContent = _bbT('fab.fb.imgTooLarge', 'Screenshot is too large — please crop or resize it first.'); errEl.style.display = ''; }
        input.value = '';
        return;
      }
      _fbScreenshotData = dataUrl;
      if (thumb) thumb.src = dataUrl;
      if (preview) preview.style.display = '';
    } catch (_) {
      if (errEl) { errEl.textContent = _bbT('fab.fb.imgUnreadable', 'Could not read image — please try a different file.'); errEl.style.display = ''; }
      input.value = '';
    }
  };

  window._clearFbScreenshot = function () {
    _fbScreenshotData = null;
    const input   = document.getElementById('bbFbScreenshot');
    const preview = document.getElementById('bbFbScreenshotPreview');
    const thumb   = document.getElementById('bbFbScreenshotThumb');
    if (input)   input.value = '';
    if (thumb)   thumb.src = '';
    if (preview) preview.style.display = 'none';
  };

  /**
   * The name we already have for this user, or ''. Checked in order: the
   * name in their Personal Details (cached as `personalName`), the one they
   * typed into this form before (`bbFeedbackName`), then the account's own
   * display name. The Bipolar Anonymous nickname is left out on purpose —
   * it's meant to stay unlinked from the account.
   * @returns {string}
   */
  function _fbKnownName() {
    const _user = window.currentUser || (window.firebase && window.firebase.auth ? window.firebase.auth().currentUser : null);
    return (localStorage.getItem('personalName') || BB.storage.get('FeedbackName') ||
      (_user && _user.displayName) || '').trim();
  }

  /**
   * Open the feedback modal, resetting type selection and message field,
   * filling in the page/version metadata line, and showing the name field
   * pre-filled with any name we already have.
   */
  window.openFabFeedback = function () {
    _fbType = null;
    const _modal = document.getElementById('bbFabFeedbackModal');
    const _meta = document.getElementById('bbFbMeta');
    const _msg = document.getElementById('bbFbMessage');
    const _err = document.getElementById('bbFbError');
    document.querySelectorAll('.bb-fb-type-btn').forEach(b => b.classList.remove('selected'));
    // The "leave a review" line: phone apps only — a store review means nothing on the web.
    const _revLine = document.getElementById('bbFbReviewLine');
    if (_revLine) _revLine.style.display = (window.BB && BB.platform && BB.platform.isNative()) ? '' : 'none';
    if (_msg) _msg.value = '';
    if (_err) { _err.style.display = 'none'; _err.textContent = ''; }
    if (_meta) {
      const _page = document.title || window.location.pathname;
      const _ver = window._APP_VERSION ? ' · v' + window._APP_VERSION : '';
      _meta.textContent = _page + _ver;
    }
    // The name field is always shown, filled with the name we already have, so
    // the name that goes with the feedback is one the user can see and change
    // (it used to be sent from a hidden field).
    const _nameRow = document.getElementById('bbFbNameRow');
    if (_nameRow) _nameRow.style.display = '';
    const _nameIn = document.getElementById('bbFbName');
    if (_nameIn) _nameIn.value = _fbKnownName();
    window._clearFbScreenshot();
    window._fbSyncEmailRow();
    if (_modal) _modal.classList.add('open');
  };
  /**
   * Close the feedback modal and fire the optional `_onFabFeedbackClose`
   * page hook (used by index/journal to advance onboarding state).
   */
  window.closeFabFeedback = function () {
    const _modal = document.getElementById('bbFabFeedbackModal');
    if (_modal) _modal.classList.remove('open');
    if (typeof window._onFabFeedbackClose === 'function') window._onFabFeedbackClose();
  };

  /**
   * Feedback we have to answer: Support, or "Keep me informed" switched on.
   * Either needs somewhere to reply to (an account's own email will do).
   * @returns {boolean}
   */
  function _fbNeedsReply() {
    const _notifyEl = document.getElementById('bbFbNotify');
    return _fbType === 'support' || !!(_notifyEl && _notifyEl.checked);
  }
  /**
   * Show the email input for bug reports (so we can follow up) and for
   * feedback we have to answer, which also changes its placeholder. Run on
   * open, on each type chip and on the "Keep me informed" switch: before
   * v387 the switch never showed it, so an Idea or Comment from a guest
   * could ask to be kept informed with no address to write to.
   */
  window._fbSyncEmailRow = function () {
    const _reply = _fbNeedsReply();
    const _emailRow = document.getElementById('bbFbEmailRow');
    if (_emailRow) _emailRow.style.display = (_reply || _fbType === 'bug') ? '' : 'none';
    const _emailEl = document.getElementById('bbFbEmail');
    if (_emailEl) _emailEl.placeholder = _reply
      ? _bbT('feedback.emailForReply', 'Your email, so we can reply')
      : _bbT('feedback.emailPlaceholder', 'Your email (optional)');
  };
  /**
   * Toggle which feedback-type chip is selected, then show or hide the
   * email input to match (_fbSyncEmailRow).
   * @param {'support'|'bug'|'comment'|'idea'} type
   */
  window.selectFabFeedbackType = function (type) {
    _fbType = type;
    document.querySelectorAll('.bb-fb-type-btn').forEach(b => b.classList.remove('selected'));
    const _map = { support: 'bbFbTypeSupport', bug: 'bbFbTypeBug', comment: 'bbFbTypeComment', idea: 'bbFbTypeIdea' };
    const _el = document.getElementById(_map[type]);
    if (_el) _el.classList.add('selected');
    window._fbSyncEmailRow();
  };
  /**
   * Validate and submit feedback to Firestore (`feedback` collection). Signs
   * the user in anonymously if they're a guest so the write is allowed by
   * the security rules. Shows a thank-you alert on success.
   * @returns {Promise<void>}
   */
  window.submitFabFeedback = async function () {
    const _errEl = document.getElementById('bbFbError');
    const _msgEl = document.getElementById('bbFbMessage');
    const _msg = _msgEl ? _msgEl.value.trim() : '';
    if (!_fbType) { if (_errEl) { _errEl.textContent = _bbT('fab.fb.pickType', 'Please pick a type.'); _errEl.style.display = ''; } return; }
    if (!_msg)    { if (_errEl) { _errEl.textContent = _bbT('fab.fb.writeFirst', 'Please write something first.'); _errEl.style.display = ''; } return; }
    const _notifyEl = document.getElementById('bbFbNotify');
    const _emailEl  = document.getElementById('bbFbEmail');
    if (_fbNeedsReply() && !(_emailEl && _emailEl.value.trim()) && !(window.currentUser && window.currentUser.email)) {
      if (_errEl) { _errEl.textContent = _bbT('fab.fb.needEmail', 'Add your email so we can reply.'); _errEl.style.display = ''; }
      return;
    }
    const _nameRow  = document.getElementById('bbFbNameRow');
    const _nameEl   = document.getElementById('bbFbName');
    const _typed    = (_nameRow && _nameRow.style.display !== 'none' && _nameEl) ? _nameEl.value.trim().slice(0, 80) : '';
    const payload = {
      type: _fbType, message: _msg, page: window.location.pathname,
      name: _typed || null, // only what's in the visible name field
      version: window._APP_VERSION || null,
      platform: _getFbPlatform(),
      notify: _notifyEl ? _notifyEl.checked : false,
      email: (_emailEl && _emailEl.value.trim()) ? _emailEl.value.trim() : (window.currentUser ? window.currentUser.email || null : null),
      uid: window.currentUser ? window.currentUser.uid : null,
      ts: Date.now(),
      screenshot: _fbScreenshotData || null,
    };
    try {
      const _fb   = window.firebase;
      const _db   = window.db || (_fb && _fb.firestore ? _fb.firestore() : null);
      // Not every page mirrors its auth handle onto window (survival-kit keeps
      // `let auth`), so fall back to the SDK's own — and go by the SDK's real
      // session, not window.currentUser, which pages null out for anonymous users.
      const _auth = window.auth || (_fb && _fb.auth ? _fb.auth() : null);
      // No Firestore means nothing gets sent: say so, rather than thanking the
      // user for feedback that went nowhere.
      if (!_db) throw new Error('feedback: Firestore unavailable');
      // The rules only accept feedback from a signed-in session, so a guest
      // gets an anonymous one first.
      if (_auth && !_auth.currentUser) { try { await _auth.signInAnonymously(); } catch (e) {} }
      await _db.collection('feedback').add(payload);
      // Remember a typed name so the next feedback doesn't ask again.
      if (_typed) BB.storage.set('FeedbackName', _typed);
      window.closeFabFeedback();
      alert(_fbType === 'support'
        ? _bbT('fab.fb.thanksSupport', "Thanks, we've got your message and will reply by email. 🐻")
        : _bbT('fab.fb.thanks', 'Thanks for your feedback! 🐻'));
    } catch (e) {
      if (_errEl) { _errEl.textContent = _bbT('fab.fb.sendFail', 'Could not send — please try again.'); _errEl.style.display = ''; }
    }
  };

  /**
   * Tag feedback submissions with their runtime so we can triage by platform.
   * Builds before v302 sent a bare 'native'.
   * @returns {'native (iOS)'|'native (Android)'|'native'|'pwa'|'web'}
   */
  function _getFbPlatform() {
    if (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) {
      const _os = window.Capacitor.getPlatform ? window.Capacitor.getPlatform() : '';
      return _os === 'ios' ? 'native (iOS)' : _os === 'android' ? 'native (Android)' : 'native';
    }
    if (window.matchMedia('(display-mode: standalone)').matches) return 'pwa';
    return 'web';
  }

  // ── Bear Arcade ───────────────────────────────────────────────────────────

  /**
   * Open 🧠 Brain Exercises (the Bear Arcade until 2026-12-11): a random exercise drawn with the mood bears.
   * The games live in js/shared/bear-arcade.js, loaded on the first tap so
   * the pages that never open it don't pay for it.
   */
  window.openArcade = function () {
    // No onHide: "Hide this button" went on 2026-11-03; hold 🧠 on the dock instead.
    const _opts = {};
    if (window.BB && BB.arcade) { BB.arcade.open(_opts); return; }
    if (document.getElementById('bbArcadeScript')) return;
    const _s = document.createElement('script');
    _s.id = 'bbArcadeScript';
    _s.src = 'js/shared/bear-arcade.js';
    _s.onload = () => { if (window.BB && BB.arcade) BB.arcade.open(_opts); };
    _s.onerror = () => _s.remove();
    document.head.appendChild(_s);
  };

  // ── Extra FAB modals ──────────────────────────────────────────────────────

  /** Open the Statistics teaser modal — links across to journal.html. */
  /**
   * The dock's 💊: the 💊 My medicines sheet. It needs the journal's
   * decrypted entries, so on the other pages it opens the journal, which
   * opens the sheet once nothing (a PIN lock) is in front (?openMeds=1,
   * js/journal.js).
   */
  window.openMedsFromDock = function () {
    if (window.BBMeds && typeof window.showMedicationList === 'function') { window.showMedicationList(); return; }
    window.location.href = 'journal.html?openMeds=1';
  };

  /** The dock's 🧰: the Survival Kit (on that page: back to all its sections, at the top). */
  window.openSurvivalFromDock = function () {
    if (typeof window.skShowGrid === 'function') {
      window.skShowGrid({ nav: 'all', scroll: false });
      try { window.scrollTo({ top: 0, behavior: 'smooth' }); document.getElementById('scroll-view')?.scrollTo({ top: 0, behavior: 'smooth' }); } catch (_) {}
      return;
    }
    window.location.href = 'survival-kit.html';
  };
  /**
   * The dock's 🌬️: the breathing player over the page, on the favourite
   * exercise (js/shared/breathing.js, on every dock page). The Survival
   * Kit's Breathing section is only a fallback.
   */
  window.openBreathingFromDock = function () {
    if (window.BB && BB.breathing && typeof BB.breathing.open === 'function') { BB.breathing.open({}); return; }
    window.location.href = 'survival-kit.html#breathing';
  };
  /** The dock's 🏠: the home page (on it: back to the top). */
  window.openHomeFromDock = function () {
    if (/(^|\/)(index\.html)?$/.test(window.location.pathname)) {
      try { window.scrollTo({ top: 0, behavior: 'smooth' }); document.getElementById('scroll-view')?.scrollTo({ top: 0, behavior: 'smooth' }); } catch (_) {}
      return;
    }
    window.location.href = 'index.html';
  };
  /**
   * The dock's 💬: the Bipolar Anonymous board. It needs an account, so
   * signed out it opens the sign-in dialog, as the home page's locked
   * button does.
   */
  window.openAnonFromDock = function () {
    let user = window.currentUser;
    try { if (!user && window.firebase && firebase.auth) user = firebase.auth().currentUser; } catch (_) {}
    if (!user && typeof window.showAuthModal === 'function') { window.showAuthModal(); return; }
    window.location.href = 'anonymous.html';
  };

  window.openStatsModal = function () {
    const _m = document.getElementById('bbStatsModal');
    if (_m) _m.style.display = 'flex';
  };

  /**
   * Open the Goals modal, populating the list from the user's `dailyGoals`
   * localStorage entry (set by the survival-kit page). Empty-state message
   * shown when nothing is configured.
   */
  window.openGoalsModal = function () {
    const _list = document.getElementById('bbGoalsList');
    if (_list) {
      let _goals = [];
      try { _goals = JSON.parse(localStorage.getItem('dailyGoals') || '[]'); } catch (e) {}
      if (_goals.length === 0) {
        _list.innerHTML = '<div style="text-align:center;color:var(--text-muted-ink);font-size:0.9em;padding:16px 0;">' + _bbT('fab.goals.empty', 'No goals added yet.<br>Add goals in the Survival Kit.') + '</div>';
      } else {
        _list.innerHTML = _goals.map(g => `<div style="padding:12px 14px;background:#fff3e0;border-radius:12px;font-size:0.9em;color:#333;border-left:3px solid var(--brand-primary);">${g.text || g.title || String(g)}</div>`).join('');
      }
    }
    const _m = document.getElementById('bbGoalsModal');
    if (_m) _m.style.display = 'flex';
  };
  /** Hide the Goals modal. */
  window.closeGoalsModal = function () {
    const _m = document.getElementById('bbGoalsModal');
    if (_m) _m.style.display = 'none';
  };

  /** Currently displayed index into `_CELEBS` (random on load for variety). */
  let _celebIdx = Math.floor(Math.random() * _CELEBS.length);
  /** Wikipedia thumbnail URL cache, keyed by `wiki` slug. `null` = no thumbnail. */
  const _celebImgCache = {};

  /** Open the Celebrity modal showing the current celebrity. */
  window.openCelebModal = function () {
    _renderCeleb();
    const _m = document.getElementById('bbCelebModal');
    if (_m) _m.style.display = 'flex';
  };
  /** Hide the Celebrity modal. */
  window.closeCelebModal = function () {
    const _m = document.getElementById('bbCelebModal');
    if (_m) _m.style.display = 'none';
  };
  /** Advance to the next celebrity (wraps). */
  window.nextCeleb = function () {
    _celebIdx = (_celebIdx + 1) % _CELEBS.length;
    _renderCeleb();
  };

  /**
   * Paint name + field for the current celebrity and lazy-fetch their
   * Wikipedia thumbnail (cached per slug). Falls back to a ⭐ glyph when no
   * image is available or the fetch fails.
   * @returns {Promise<void>}
   */
  async function _renderCeleb() {
    const c = _CELEBS[_celebIdx];
    const _nameEl  = document.getElementById('bbCelebName');
    const _fieldEl = document.getElementById('bbCelebField');
    const _wikiEl  = document.getElementById('bbCelebWiki');
    const _photoWrap = document.getElementById('bbCelebPhotoWrap');
    if (_nameEl)  _nameEl.textContent  = c.name;
    if (_fieldEl) _fieldEl.textContent = _celebFieldText(c);
    if (_wikiEl)  _wikiEl.href = 'https://en.wikipedia.org/wiki/' + c.wiki;
    if (_photoWrap) {
      _photoWrap.textContent = '⭐';
      if (!_celebImgCache.hasOwnProperty(c.wiki)) {
        try {
          const _res = await fetch('https://en.wikipedia.org/w/api.php?action=query&titles=' + encodeURIComponent(c.wiki.replace(/_/g, ' ')) + '&prop=pageimages&format=json&pithumbsize=120&origin=*');
          const _data = await _res.json();
          const _pages = _data.query.pages;
          const _page = _pages[Object.keys(_pages)[0]];
          _celebImgCache[c.wiki] = (_page && _page.thumbnail) ? _page.thumbnail.source : null;
        } catch (e) { _celebImgCache[c.wiki] = null; }
      }
      const _src = _celebImgCache[c.wiki];
      if (_src) {
        _photoWrap.innerHTML = `<img src="${_src}" alt="${c.name}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;">`;
      }
    }
  }

  /** The quick notes not yet in a saved journal entry. */
  function _qnPending() {
    try { const l = JSON.parse(BB.storage.get('QuickNotes') || '[]'); return Array.isArray(l) ? l.filter(n => n && n.text) : []; } catch (_) { return []; }
  }

  /**
   * The note box grows with what's written, up to half the screen, then
   * scrolls (James, 2026-11-18: "so you can re-read your note easier").
   */
  window._qnGrow = function (el) {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = (el.scrollHeight + 3) + 'px';
  };

  /**
   * Open the Quick Note modal. A note that hasn't gone into a saved entry yet
   * is shown, so it can be added to (James, 2026-11-18); otherwise the box is
   * empty. The cursor goes to the end once the modal has settled (iOS).
   */
  window.openQuickNoteModal = function () {
    const _m   = document.getElementById('bbQuickNoteModal');
    const _inp = document.getElementById('bbQuickNoteInput');
    if (_inp) _inp.value = _qnPending().map(n => n.text).join('\n');
    if (_m) _m.style.display = 'flex';
    window._qnGrow(_inp);
    setTimeout(() => {
      if (!_inp) return;
      _inp.focus();
      const end = _inp.value.length;
      try { _inp.setSelectionRange(end, end); } catch (_) {}
      _inp.scrollTop = _inp.scrollHeight;
    }, 120);
  };

  /** Hide the Quick Note modal. */
  window.closeQuickNoteModal = function () {
    const _m = document.getElementById('bbQuickNoteModal');
    if (_m) _m.style.display = 'none';
  };

  /**
   * Save the box as THE pending quick note: it holds the earlier unsaved
   * note(s) plus anything added, so it replaces them (emptying the box and
   * saving removes them). A transient "Note saved!" toast confirms a note.
   * journal.js (_qnFillNotes) adds it to the notes of the next new entry and
   * drops it from the list once that entry is saved; `bb:quicknotes` tells an
   * open journal form to swap the old text for the new.
   */
  window.saveQuickNote = function () {
    const _inp  = document.getElementById('bbQuickNoteInput');
    const _text = _inp ? _inp.value.trim() : '';
    window.closeQuickNoteModal();
    const _before = _qnPending();
    if (_text === _before.map(n => n.text).join('\n').trim()) return;
    const _after = _text ? { text: _text, ts: Date.now(), id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5) } : null;
    if (_after) BB.storage.set('QuickNotes', JSON.stringify([_after]));
    else BB.storage.remove('QuickNotes');
    try { window.dispatchEvent(new CustomEvent('bb:quicknotes', { detail: { before: _before, after: _after } })); } catch (_) {}
    if (!_after) return;
    const _t = document.createElement('div');
    _t.textContent = _bbT('fab.noteSaved', '📝 Note saved!');
    Object.assign(_t.style, { position: 'fixed', bottom: '80px', left: '50%', transform: 'translateX(-50%)',
      background: 'rgba(0,0,0,0.72)', color: 'white', padding: '9px 18px', borderRadius: '20px',
      fontSize: '0.85em', fontWeight: '600', zIndex: '9999', pointerEvents: 'none', whiteSpace: 'nowrap' });
    (document.getElementById('app-shell') || document.body).appendChild(_t);
    setTimeout(() => _t.remove(), 2000);
  };

  // ── Shared auth modal ────────────────────────────────────────────────────
  // Sign-in / sign-up dialog used by every page that loads fab.js. The page
  // wires up optional hooks (_fabOnShowAuth, _fabOnCloseAuth, _fabOnSignOut,
  // _fabBeforeSignIn) before calling showAuthModal().

  /** Which step the sign-in dialog is on: 'email' | 'code' | 'password' | 'link'. */
  let _bbAuthStep = 'email';
  /** The address the code went to, or whose Bipolar Bear account is being connected. */
  let _bbAuthAddr = '';
  /** A step's submit is in flight. */
  let _bbAuthBusy = false;
  /**
   * The Universal ID session came from Apple, Google or a passkey. Then no
   * Bipolar Bear account is ever made unasked (uidSignIn with create: false):
   * a provider can hand over an address this person never used here.
   */
  let _bbAuthNewMethod = false;
  /** Apple hid the address behind a private relay (wording for the 'new' step). */
  let _bbAuthRelay = false;
  /** A line above the email field, after "I already have an account". */
  let _bbAuthEmailNote = '';
  /** What this page can offer: BB.uid.signInOptions(), once per page. */
  let _bbAuthOptions = null;

  /** Translate a key, falling back to the English literal if i18n isn't ready. */
  function _bbT(key, fallback, vars) {
    return (window.BB && window.BB.t) ? window.BB.t(key, vars) : fallback;
  }

  function _bbAuthEl(id) { return document.getElementById(id); }

  /** Show (or with no text, hide) the dialog's error line. */
  function _bbAuthError(text) {
    const err = _bbAuthEl('bbAuthError');
    if (!err) return;
    err.textContent = text || '';
    err.style.display = text ? 'block' : 'none';
  }

  /**
   * Lay the dialog out for one step of the Universal ID sign-in
   * (js/shared/universal-id.js):
   *   email    — "Email me a sign-in code" (the main route; it also makes accounts)
   *   code     — type the 6-digit code
   *   password — email + password: a Bipolar Bear password, else a Universal ID one
   *   link     — this email already has a Bipolar Bear account: its password, once
   *   twostep  — the Universal ID has an authenticator: its 6-digit code
   *   new      — Apple / Google / a passkey, and no Bipolar Bear account has
   *              this Universal ID or its email: start one, or go back and
   *              sign in the way the old account knows
   */
  function _bbAuthShowStep(step) {
    _bbAuthStep = step;
    _bbAuthError('');
    const show = (id, on) => { const n = _bbAuthEl(id); if (n) n.style.display = on ? '' : 'none'; };
    const title = _bbAuthEl('bbAuthTitle');
    if (title) title.textContent = step === 'link' ? _bbT('uid.linkTitle', 'Connect your Bipolar Bear account')
      : step === 'twostep' ? _bbT('uid.twoStepTitle', 'Two-step verification')
      : step === 'new' ? _bbT('signin144.newTitle', 'New to Bipolar Bear?')
      : _bbT('auth.welcome', 'Welcome to Bipolar Bear 🐻');
    show('bbAuthWhy', step === 'email' || step === 'password');
    const text = _bbAuthEl('bbAuthStepText');
    if (text) {
      text.textContent = step === 'code' ? _bbT('uid.codeSent', '', { email: _bbAuthAddr })
                       : step === 'link' ? _bbT('uid.linkBody', '', { email: _bbAuthAddr })
                       : step === 'twostep' ? _bbT('uid.twoStepBody', '')
                       : step === 'new' ? (_bbAuthRelay ? _bbT('signin144.newBodyRelay', '') : _bbT('signin144.newBody', '', { email: _bbAuthAddr }))
                       : step === 'email' ? _bbAuthEmailNote
                       : '';
      text.style.display = text.textContent ? '' : 'none';
    }
    show('bbAuthEmail', step === 'email' || step === 'password');
    show('bbAuthCode', step === 'code' || step === 'twostep');
    show('bbAuthPassword', step === 'password' || step === 'link');
    show('bbAuthUidNote', step === 'email' || step === 'password');
    _bbAuthShowProviders(step === 'email');
    const submit = _bbAuthEl('bbAuthSubmit');
    if (submit) {
      submit.disabled = false;
      submit.textContent = step === 'email' ? _bbT('uid.sendCode', 'Email me a sign-in code')
                         : step === 'link'  ? _bbT('uid.connect', 'Connect and sign in')
                         : step === 'twostep' ? _bbT('common.continue', 'Continue')
                         : step === 'new' ? _bbT('signin144.createNew', 'Start a new account')
                         : _bbT('common.signIn', 'Sign In');
    }
    const alts = {
      email:    ['usePassword', null],
      code:     ['resend', 'differentEmail'],
      password: ['useCode', null],
      link:     ['forgotPassword', 'differentEmail'],
      twostep:  ['differentEmail', null],
      new:      ['haveAccount', null],
    }[step];
    ['bbAuthAltA', 'bbAuthAltB'].forEach((id, i) => {
      const btn = _bbAuthEl(id);
      if (!btn) return;
      btn.dataset.action = alts[i] || '';
      btn.textContent = !alts[i] ? ''
        : alts[i] === 'haveAccount' ? _bbT('signin144.haveAccount', 'I already have an account')
        : _bbT('uid.' + alts[i], alts[i]);
      btn.style.display = alts[i] ? '' : 'none';
    });
    const pw = _bbAuthEl('bbAuthPassword');
    if (pw) {
      pw.value = '';
      pw.autocomplete = 'current-password';
    }
    const focus = (step === 'code' || step === 'twostep') ? 'bbAuthCode' : step === 'link' ? 'bbAuthPassword'
      : step === 'new' ? 'bbAuthSubmit' : 'bbAuthEmail';
    setTimeout(() => { const n = _bbAuthEl(focus); if (n && n.offsetParent) n.focus(); }, 30);
  }

  /**
   * Show the sign-in dialog at its first step, fields cleared. Fires
   * `_fabOnShowAuth` if the page provided one.
   */
  window.showAuthModal = function () {
    const why = _bbAuthEl('bbAuthWhy');
    if (why) why.textContent = _bbT('auth.why', why.textContent);
    ['bbAuthEmail', 'bbAuthCode', 'bbAuthPassword'].forEach(id => { const n = _bbAuthEl(id); if (n) n.value = ''; });
    _bbAuthAddr = '';
    _bbAuthBusy = false;
    _bbAuthNewMethod = false;
    _bbAuthRelay = false;
    _bbAuthEmailNote = '';
    _bbAuthShowStep('email');
    _bbAuthLoadOptions();
    const verEl = _bbAuthEl('bbAuthVersion');
    if (verEl) verEl.textContent = (window.BB && window.BB.versionLabel) ? window.BB.versionLabel() : '';
    const modal = _bbAuthEl('bbAuthModal');
    if (modal) modal.classList.add('active');
    if (typeof window._fabOnShowAuth === 'function') window._fabOnShowAuth();
  };

  /**
   * Hide the auth modal and fire the optional `_fabOnCloseAuth` page hook.
   */
  window.closeAuthModal = function () {
    const modal = document.getElementById('bbAuthModal');
    if (modal) modal.classList.remove('active');
    if (typeof window._fabOnCloseAuth === 'function') window._fabOnCloseAuth();
  };

  /**
   * Show the account-management dialog (signed-in users only). Reads the
   * current Firebase Auth user fresh each call. Resets all sub-panels
   * (change password / change email) to their collapsed state.
   */
  window.showAccountModal = function () {
    const _fb  = window.firebase;
    const user = _fb && _fb.auth ? _fb.auth().currentUser : null;
    // Signed in, or a guest (the journal's Settings → Advanced → Account opens
    // this for everyone, James 2026-10-20): a guest gets Sign in instead of
    // Sign out / password / email, and Delete all data & reset instead of
    // Delete account. Language and Personal information are for both.
    const _guest = !user;
    [['bbAccountSignOut', !_guest], ['bbAccountGuestSignIn', _guest], ['bbAccountResetDesc', _guest]].forEach(([id, on]) => {
      const n = document.getElementById(id);
      if (n) n.style.display = on ? '' : 'none';
    });
    const delBtn = document.getElementById('bbAccountDeleteBtn');
    if (delBtn) delBtn.textContent = _bbT(_guest ? 'journal.settings.fullResetBtn' : 'account.deleteAccount', _guest ? '🗑️ Delete All Data & Reset Settings' : '🗑️ Delete account');
    const emailEl    = document.getElementById('bbAccountEmail');
    const msg        = document.getElementById('bbAccountMsg');
    const passFields = document.getElementById('bbAccountPassFields');
    const passToggle = document.getElementById('bbAccountPassToggleBtn');
    const cp         = document.getElementById('bbAccountCurrentPass');
    const np         = document.getElementById('bbAccountNewPass');
    if (emailEl && user) emailEl.textContent = user.email || '';
    if (msg)        { msg.style.display = 'none'; msg.textContent = ''; }
    if (passFields) passFields.style.display = 'none';
    if (passToggle) passToggle.style.display = '';
    if (cp) cp.value = '';
    if (np) np.value = '';
    const emailFields  = document.getElementById('bbAccountEmailFields');
    const emailToggle  = document.getElementById('bbAccountEmailToggleBtn');
    const newEmailEl   = document.getElementById('bbAccountNewEmail');
    const emailPassEl  = document.getElementById('bbAccountEmailPass');
    if (emailFields) emailFields.style.display = 'none';
    if (emailToggle) emailToggle.style.display = '';
    if (newEmailEl)  newEmailEl.value  = '';
    if (emailPassEl) emailPassEl.value = '';
    // A Universal ID account has no Bipolar Bear password, and its email is
    // the Universal ID's (kept in step at each sign-in): nothing to change here.
    const _uidOnly = !!(user && window.BB && window.BB.uid && window.BB.uid.isUidOnly(user));
    ['bbAccountPassSection', 'bbAccountEmailSection'].forEach(id => {
      const n = document.getElementById(id);
      if (n) n.style.display = (_uidOnly || _guest) ? 'none' : '';
    });
    // Change journal password: only where the journal can do it (journal.html)
    // and only for an account that has one (asked fresh each time).
    const jpwBtn = document.getElementById('bbAccountJournalPwBtn');
    if (jpwBtn) {
      jpwBtn.style.display = 'none';
      if (!_guest && typeof window._bbJournalPwAvailable === 'function') {
        window._bbJournalPwAvailable().then(ok => { jpwBtn.style.display = ok ? '' : 'none'; }).catch(() => {});
      }
    }
    const uidLink = document.getElementById('bbAccountUidLink');
    if (uidLink) uidLink.style.display = (!_guest && (_uidOnly || (window.BB && window.BB.uid && window.BB.uid.hasSession()))) ? 'block' : 'none';
    if (emailEl && _guest) emailEl.textContent = _bbT('t143.j.guestMode', 'Guest mode');
    const langSel = document.getElementById('bbLangSelect');
    if (langSel && window.BB && window.BB.i18n) langSel.value = window.BB.i18n.getLang();
    // Protected demo/owner account can't be deleted — mirrors the same guard
    // on the journal Danger Zone (see _protected in js/journal.js).
    const _protected = !!(user && user.email === 'inbox@jamesmarkey.co.uk');
    const delSection = document.getElementById('bbAccountDeleteSection');
    const delLocked  = document.getElementById('bbAccountDeleteLocked');
    if (delSection) delSection.style.display = _protected ? 'none' : '';
    if (delLocked)  delLocked.style.display  = _protected ? '' : 'none';
    const verEl = document.getElementById('bbAccountVersion');
    if (verEl) verEl.textContent = (window.BB && window.BB.versionLabel) ? window.BB.versionLabel() : '';
    const modal = document.getElementById('bbAccountModal');
    if (modal) modal.classList.add('active');
    if (typeof window._fabOnShowAuth === 'function') window._fabOnShowAuth();
  };

  // (Version label string is built by BB.versionLabel() in
  // js/shared/version-check.js — single source of truth shared with the
  // home-screen version chip.)

  /** Hide the account modal. */
  window.closeAccountModal = function () {
    const modal = document.getElementById('bbAccountModal');
    if (modal) modal.classList.remove('active');
  };

  /**
   * Sign-out handler for the account modal. Prefers the page-supplied
   * `_fabOnSignOut` hook (lets index/journal clear localStorage, cancel
   * notifications, etc.) and falls back to a plain Firebase sign-out.
   */
  window._bbAccountLogout = function () {
    window.closeAccountModal();
    if (typeof window._fabOnSignOut === 'function') {
      window._fabOnSignOut();
    } else {
      const _fb = window.firebase;
      if (_fb && _fb.auth) _fb.auth().signOut();
    }
  };

  /**
   * Account-deletion handler for the account modal (App Store 5.1.1(v)).
   * index.html and journal.html both define confirmDeleteAll() — the full
   * re-auth → Firestore wipe → user.delete() flow. survival-kit.html has no
   * such code, so it hands off to the home page via ?deleteAccount=1 rather
   * than duplicating the destructive path a third time.
   */
  window._bbAccountDelete = function () {
    window.closeAccountModal();
    // Opened over the journal's Settings: close those too, as the Danger
    // Zone's button did, so the delete's own dialogs are on top.
    const _set = document.getElementById('settingsModal');
    if (_set && _set.classList.contains('active') && typeof window.closeSettingsModal === 'function') window.closeSettingsModal();
    if (typeof window.confirmDeleteAll === 'function') {
      window.confirmDeleteAll();
    } else {
      location.href = 'index.html?deleteAccount=1';
    }
  };

  /**
   * Show a transient status banner inside the account modal.
   * @param {string} text Message to display.
   * @param {boolean} ok  true → green/success, false → red/error.
   */
  function _bbAccountShowMsg(text, ok) {
    const msg = document.getElementById('bbAccountMsg');
    if (!msg) return;
    msg.textContent      = text;
    msg.style.color      = ok ? '#2ECC40'                  : '#dc3545';
    msg.style.background = ok ? 'rgba(46,204,64,0.08)'    : 'rgba(220,53,69,0.08)';
    msg.style.display    = 'block';
  }

  /**
   * Validate inputs, re-authenticate with the current password, then call
   * Firebase `updatePassword`. Shows a green status on success or a red
   * "Current password is incorrect" / generic error otherwise.
   */
  window._bbSubmitPasswordChange = function () {
    const _fb  = window.firebase;
    const user = _fb && _fb.auth ? _fb.auth().currentUser : null;
    if (!user) return;
    const currentPass = (document.getElementById('bbAccountCurrentPass').value || '').trim();
    const newPass     = (document.getElementById('bbAccountNewPass').value     || '').trim();
    if (!currentPass || !newPass) { _bbAccountShowMsg(_bbT('account.msg.fillBothFields', '⚠️ Please fill in both fields.'), false); return; }
    if (newPass.length < 6)       { _bbAccountShowMsg(_bbT('account.msg.passwordTooShort', '⚠️ New password must be at least 6 characters.'), false); return; }
    const credential = _fb.auth.EmailAuthProvider.credential(user.email, currentPass);
    user.reauthenticateWithCredential(credential)
      .then(() => user.updatePassword(newPass))
      .then(() => {
        _bbAccountShowMsg(_bbT('account.msg.passwordUpdated', '✅ Password updated successfully.'), true);
        document.getElementById('bbAccountPassFields').style.display  = 'none';
        document.getElementById('bbAccountPassToggleBtn').style.display = '';
        document.getElementById('bbAccountCurrentPass').value = '';
        document.getElementById('bbAccountNewPass').value     = '';
      })
      .catch(err => {
        const wrongPass = err.code === 'auth/wrong-password' || err.code === 'auth/invalid-credential';
        _bbAccountShowMsg(wrongPass ? _bbT('account.msg.wrongPassword', '⚠️ Current password is incorrect.') : (err.message ? '⚠️ ' + err.message : _bbT('account.msg.passwordUpdateFailed', '⚠️ Could not update password.')), false);
      });
  };

  /**
   * Validate inputs, re-authenticate with the current password, then call
   * Firebase `updateEmail`. Distinguishes between wrong-password,
   * email-already-in-use, and generic errors in the status banner.
   */
  window._bbSubmitEmailChange = function () {
    const _fb  = window.firebase;
    const user = _fb && _fb.auth ? _fb.auth().currentUser : null;
    if (!user) return;
    const newEmail  = (document.getElementById('bbAccountNewEmail').value  || '').trim();
    const pass      = (document.getElementById('bbAccountEmailPass').value || '').trim();
    if (!newEmail || !pass) { _bbAccountShowMsg(_bbT('account.msg.fillBothFields', '⚠️ Please fill in both fields.'), false); return; }
    if (!newEmail.includes('@') || !newEmail.includes('.')) { _bbAccountShowMsg(_bbT('account.msg.invalidEmail', '⚠️ Please enter a valid email address.'), false); return; }
    const credential = _fb.auth.EmailAuthProvider.credential(user.email, pass);
    user.reauthenticateWithCredential(credential)
      .then(() => user.updateEmail(newEmail))
      .then(() => {
        _bbAccountShowMsg(_bbT('account.msg.emailUpdated', '✅ Email updated to {email}').replace('{email}', newEmail), true);
        document.getElementById('bbAccountEmail').textContent = newEmail;
        document.getElementById('bbAccountEmailFields').style.display   = 'none';
        document.getElementById('bbAccountEmailToggleBtn').style.display = '';
        document.getElementById('bbAccountNewEmail').value = '';
        document.getElementById('bbAccountEmailPass').value = '';
      })
      .catch(err => {
        const wrongPass = err.code === 'auth/wrong-password' || err.code === 'auth/invalid-credential';
        const inUse     = err.code === 'auth/email-already-in-use';
        _bbAccountShowMsg(wrongPass ? _bbT('account.msg.wrongPassword', '⚠️ Current password is incorrect.') : inUse ? _bbT('account.msg.emailInUse', '⚠️ That email is already in use.') : (err.message ? '⚠️ ' + err.message : _bbT('account.msg.emailUpdateFailed', '⚠️ Could not update email.')), false);
      });
  };

  /** A Universal ID failure, in words. */
  function _bbUidFailureText(reasonOrCode, retryAfter) {
    switch (reasonOrCode) {
      case 'bad_email':       return _bbT('uid.err.badEmail', 'Enter your email address.');
      case 'invalid_code':    return _bbT('uid.err.badCode', 'That code is wrong or has expired. Check it, or send a new one.');
      case 'bad_credentials': return _bbT('uid.err.badPassword', 'That email and password do not match.');
      case 'rate_limited':    return retryAfter
        ? _bbT('uid.err.waitSeconds', '', { n: retryAfter })
        : _bbT('uid.err.tooMany', 'Too many tries. Wait a minute and try again.');
      case 'network': case 'unavailable':
        return _bbT('uid.err.network', 'Could not reach the sign-in service. Check your connection and try again.');
      case 'unauthenticated': case 'no-session':
        return _bbT('uid.err.sessionEnded', 'Your sign-in ran out. Start again.');
      case 'already-exists':  return _bbT('uid.err.taken', '');
      case 'bad_two_step':    return _bbT('uid.err.badTwoStep', 'That code did not work. Type the newest one from your authenticator app.');
      default:                return _bbT('uid.err.generic', 'Something went wrong. Try again.');
    }
  }

  /** Close the dialog after a sign-in, telling the page about a brand-new account. */
  function _bbAuthDone(created) {
    window.closeAuthModal();
    // Brand-new account: let the page react (index.js opens the profile popup
    // to surface the customise toggles).
    if (created && typeof window._fabOnSignUp === 'function') window._fabOnSignUp();
  }

  /**
   * If the Universal ID has an authenticator still owed a code, start that
   * step and say so (true); otherwise false.
   */
  async function _bbAuthBeginTwoStep() {
    const factor = await window.BB.uid.twoStepFactor();
    if (!factor) return false;
    await window.BB.uid.startTwoStep(factor);
    _bbAuthEl('bbAuthCode').value = '';
    _bbAuthShowStep('twostep');
    return true;
  }

  /**
   * The Universal ID session is live: sign in to Bipolar Bear with it.
   * `makeNew`: the person chose "Start a new account" on the 'new' step.
   */
  async function _bbAuthFinishUid(makeNew) {
    if (await _bbAuthBeginTwoStep()) return;
    let r;
    try {
      r = await window.BB.uid.finishSignIn({ create: !!makeNew || !_bbAuthNewMethod });
    } catch (e) {
      // The server is the lock: it refuses a session that skipped two-step.
      if (e && e.details && e.details.reason === 'two-step' && await _bbAuthBeginTwoStep()) return;
      throw e;
    }
    if (r.status === 'link') {
      _bbAuthAddr = r.email;
      _bbAuthShowStep('link');
      return;
    }
    if (r.status === 'new') {
      _bbAuthAddr = r.email;
      _bbAuthRelay = !!r.relay;
      _bbAuthShowStep('new');
      return;
    }
    _bbAuthDone(r.created);
  }

  // ── Apple / Google / passkey ──────────────────────────────────────────────

  /** Ask once per page what can be offered, then show it if the email step is up. */
  function _bbAuthLoadOptions() {
    if (_bbAuthOptions || !window.BB || !window.BB.uid || !window.BB.uid.signInOptions) return;
    _bbAuthOptions = { apple: false, google: false, passkey: false, pending: true };
    window.BB.uid.signInOptions().then(o => {
      _bbAuthOptions = o || { apple: false, google: false, passkey: false };
      _bbAuthShowProviders(_bbAuthStep === 'email');
    });
  }

  function _bbAuthShowProviders(on) {
    const o = _bbAuthOptions || {};
    const box = _bbAuthEl('bbAuthProviders');
    if (!box) return;
    const any = !!(o.apple || o.google || o.passkey);
    box.style.display = on && any ? '' : 'none';
    if (!on || !any) return;
    const set = (id, labelId, visible, key, fallback) => {
      const b = _bbAuthEl(id);
      if (b) { b.style.display = visible ? '' : 'none'; b.disabled = _bbAuthBusy; }
      const l = _bbAuthEl(labelId);
      if (l) l.textContent = _bbT(key, fallback);
    };
    // Apple first: at least as prominent as Google (App Review 4.8).
    set('bbAuthApple', 'bbAuthAppleLabel', o.apple, 'signin144.apple', 'Continue with Apple');
    set('bbAuthGoogle', 'bbAuthGoogleLabel', o.google, 'signin144.google', 'Continue with Google');
    set('bbAuthPasskey', 'bbAuthPasskeyLabel', o.passkey, 'signin144.passkey', 'Use a passkey or security key');
    const or = _bbAuthEl('bbAuthOr');
    if (or) or.textContent = _bbT('signin144.or', 'or');
  }

  function _bbAuthProvidersDisabled(on) {
    ['bbAuthApple', 'bbAuthGoogle', 'bbAuthPasskey', 'bbAuthSubmit'].forEach(id => {
      const b = _bbAuthEl(id);
      if (b) b.disabled = on;
    });
  }

  /** A provider or passkey failure, in words (null: say nothing — they closed it). */
  function _bbAuthProviderFailureText(r) {
    if (!r || r.reason === 'cancelled') return null;
    if (r.reason === 'no-passkey') return _bbT('signin144.errNoPasskey', 'No passkey or security key for a Universal ID was found. You can add one on the UNI·SIM Hub.');
    if (r.reason === 'provider') return _bbT('signin144.errProvider', "That sign-in didn't finish. Please try again.");
    return _bbUidFailureText(r.reason, r.retryAfter);
  }

  /** Firebase is loaded and initialised on this page (journal.html defers it). */
  function _bbWhenFirebase() {
    return new Promise(resolve => {
      let tries = 0;
      (function check() {
        let ready = false;
        try { ready = !!(window.firebase && firebase.apps && firebase.apps.length && firebase.auth); } catch (e) {}
        if (ready || ++tries > 120) return resolve(ready);
        setTimeout(check, 250);
      })();
    });
  }

  /** The session is in: carry on exactly as after an emailed code. */
  async function _bbAuthAfterNewMethod() {
    _bbAuthNewMethod = true;
    _bbAuthOfferPassword('');
    if (!(await _bbWhenFirebase())) { _bbAuthError(_bbUidFailureText('network')); return; }
    await _bbAuthFinishUid();
  }

  /** "Continue with Apple / Google", "Use a passkey or security key". */
  async function _bbAuthProvider(kind) {
    if (_bbAuthBusy || !window.BB || !window.BB.uid) return;
    _bbAuthError('');
    _bbAuthBusy = true;
    _bbAuthProvidersDisabled(true);
    let leaving = false;
    try {
      const r = kind === 'passkey' ? await window.BB.uid.signInWithPasskey() : await window.BB.uid.startProvider(kind);
      if (r && r.redirected) { leaving = true; return; }
      if (!r || !r.ok) { _bbAuthError(_bbAuthProviderFailureText(r)); return; }
      await _bbAuthAfterNewMethod();
    } catch (e) {
      _bbAuthError(_bbUidFailureText(e && e.code));
    } finally {
      if (!leaving) {
        _bbAuthBusy = false;
        _bbAuthProvidersDisabled(false);
      }
    }
  }

  /** Back from Apple or Google on the web (BB.uid.pendingReturn): reopen the sheet and finish. */
  function _bbAuthResumeReturn() {
    if (!window.BB || !window.BB.uid || !window.BB.uid.pendingReturn) return;
    window.BB.uid.pendingReturn().then(async r => {
      if (!r) return;
      window.showAuthModal();
      if (!r.ok) { _bbAuthError(_bbAuthProviderFailureText(r)); return; }
      _bbAuthBusy = true;
      _bbAuthProvidersDisabled(true);
      try {
        await _bbAuthAfterNewMethod();
      } catch (e) {
        _bbAuthError(_bbUidFailureText(e && e.code));
      } finally {
        _bbAuthBusy = false;
        _bbAuthProvidersDisabled(false);
      }
    });
  }

  /** Hand the typed password to the journal (it unlocks the journal key), or withdraw it. */
  function _bbAuthOfferPassword(password) {
    if (typeof window._fabBeforeSignIn === 'function') window._fabBeforeSignIn(password);
  }

  const _BB_WRONG_PASSWORD = ['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found',
    'auth/invalid-login-credentials', 'auth/invalid-email'];

  /** Run the current step. */
  async function _bbAuthSubmit() {
    if (_bbAuthBusy) return;
    const _fb = window.firebase;
    if (!_fb || !_fb.auth || !window.BB || !window.BB.uid) return;
    const auth  = _fb.auth();
    const email = (_bbAuthEl('bbAuthEmail').value || '').trim();
    const code  = (_bbAuthEl('bbAuthCode').value || '').trim();
    const pw    = _bbAuthEl('bbAuthPassword').value || '';
    const submit = _bbAuthEl('bbAuthSubmit');
    _bbAuthError('');
    _bbAuthBusy = true;
    if (submit) submit.disabled = true;
    try {
      if (_bbAuthStep === 'email') {
        const r = await window.BB.uid.sendCode(email);
        if (!r.ok) { _bbAuthError(_bbUidFailureText(r.reason, r.retryAfter)); return; }
        _bbAuthAddr = email;
        _bbAuthEl('bbAuthCode').value = '';
        _bbAuthShowStep('code');
      } else if (_bbAuthStep === 'code') {
        const r = await window.BB.uid.verifyCode(_bbAuthAddr, code);
        if (!r.ok) { _bbAuthError(_bbUidFailureText(r.reason, r.retryAfter)); return; }
        await _bbAuthFinishUid();
      } else if (_bbAuthStep === 'twostep') {
        const r = await window.BB.uid.verifyTwoStep(code);
        if (!r.ok) {
          _bbAuthEl('bbAuthCode').value = '';
          _bbAuthError(_bbUidFailureText(r.reason === 'invalid_code' ? 'bad_two_step' : r.reason, r.retryAfter));
          return;
        }
        await _bbAuthFinishUid();
      } else if (_bbAuthStep === 'password') {
        if (!email || !pw) { _bbAuthError(_bbUidFailureText('bad_credentials')); return; }
        // Most people with a password have a Bipolar Bear one: try that first
        // (it also opens the journal key), then a Universal ID password.
        _bbAuthOfferPassword(pw);
        try {
          await auth.signInWithEmailAndPassword(email, pw);
          _bbAuthDone(false);
          return;
        } catch (e) {
          _bbAuthOfferPassword('');
          if (_BB_WRONG_PASSWORD.indexOf(e.code) === -1) { _bbAuthError(e.message); return; }
        }
        const r = await window.BB.uid.signInWithPassword(email, pw);
        if (!r.ok) { _bbAuthError(_bbUidFailureText(r.reason, r.retryAfter)); return; }
        await _bbAuthFinishUid();
      } else if (_bbAuthStep === 'new') {
        await _bbAuthFinishUid(true);
      } else if (_bbAuthStep === 'link') {
        if (!pw) return;
        _bbAuthOfferPassword(pw);
        try {
          await auth.signInWithEmailAndPassword(_bbAuthAddr, pw);
        } catch (e) {
          _bbAuthOfferPassword('');
          _bbAuthError(_BB_WRONG_PASSWORD.indexOf(e.code) !== -1
            ? _bbT('uid.err.wrongOldPassword', 'That is not the password for this Bipolar Bear account.')
            : e.message);
          return;
        }
        // Signed in to the old account either way; joining it to Universal ID
        // is retried the next time they use a code if this fails.
        try { await window.BB.uid.linkCurrentAccount(); }
        catch (e) { console.warn('[auth] Universal ID link failed', e); }
        _bbAuthDone(false);
      }
    } catch (e) {
      _bbAuthError(_bbUidFailureText(e && e.code));
    } finally {
      _bbAuthBusy = false;
      if (submit) submit.disabled = false;
    }
  }

  /** The two small links under the button. */
  async function _bbAuthAlt(action) {
    _bbAuthError('');
    if (action === 'usePassword') {
      _bbAuthShowStep('password');
    } else if (action === 'useCode') {
      _bbAuthShowStep('email');
    } else if (action === 'differentEmail') {
      if ((_bbAuthStep === 'link' || _bbAuthStep === 'twostep') && window.BB && window.BB.uid) window.BB.uid.signOut();
      _bbAuthNewMethod = false;
      _bbAuthShowStep('email');
    } else if (action === 'haveAccount') {
      // Nothing was made: drop the provider's session and sign in the old way.
      if (window.BB && window.BB.uid) window.BB.uid.signOut();
      _bbAuthNewMethod = false;
      _bbAuthRelay = false;
      _bbAuthEmailNote = _bbT('signin144.haveAccountNote', 'Sign in with the email your Bipolar Bear account uses. You can add Apple or Google to your Universal ID afterwards, on the UNI·SIM Hub.');
      _bbAuthShowStep('email');
    } else if (action === 'resend') {
      const r = await window.BB.uid.sendCode(_bbAuthAddr);
      _bbAuthError(r.ok ? '' : _bbUidFailureText(r.reason, r.retryAfter));
      if (r.ok) {
        const text = _bbAuthEl('bbAuthStepText');
        if (text) text.textContent = _bbT('uid.codeResent', '', { email: _bbAuthAddr });
      }
    } else if (action === 'forgotPassword') {
      try {
        await window.firebase.auth().sendPasswordResetEmail(_bbAuthAddr);
        const text = _bbAuthEl('bbAuthStepText');
        if (text) text.textContent = _bbT('uid.resetSent', '', { email: _bbAuthAddr });
      } catch (e) {
        _bbAuthError(e.message || _bbUidFailureText('other'));
      }
    }
  }

  /**
   * Attach the submit, link and Enter-key handlers for the auth modal. Called
   * once from `_injectHTML` after the modal markup is in the DOM.
   */
  function _bbWireAuthListeners() {
    const submit = _bbAuthEl('bbAuthSubmit');
    if (submit) submit.addEventListener('click', _bbAuthSubmit);
    ['bbAuthAltA', 'bbAuthAltB'].forEach(id => {
      const btn = _bbAuthEl(id);
      if (btn) btn.addEventListener('click', () => _bbAuthAlt(btn.dataset.action));
    });
    [['bbAuthApple', 'apple'], ['bbAuthGoogle', 'google'], ['bbAuthPasskey', 'passkey']].forEach(([id, kind]) => {
      const btn = _bbAuthEl(id);
      if (btn) btn.addEventListener('click', () => _bbAuthProvider(kind));
    });
    _bbAuthResumeReturn();
    ['bbAuthEmail', 'bbAuthCode', 'bbAuthPassword'].forEach(id => {
      const n = _bbAuthEl(id);
      if (n) n.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); _bbAuthSubmit(); } });
    });
    // Mail apps and SMS autofill hand over "123 456" as often as the six digits.
    const code = _bbAuthEl('bbAuthCode');
    if (code) code.addEventListener('input', () => {
      const digits = code.value.replace(/\D/g, '');
      if (digits !== code.value) code.value = digits;
      if (digits.length === 6 && (_bbAuthStep === 'code' || _bbAuthStep === 'twostep')) _bbAuthSubmit();
    });
  }

  // ── Hide permanently ──────────────────────────────────────────────────────

  /**
   * Permanently hide a default FAB. Closes the matching modal, sets the
   * relevant `bbXxxFabHidden` flag, re-renders the dock and syncs to
   * Firestore. The hidden FAB then appears in the picker as a re-addable
   * option.
   *
   * @param {'chat'|'wa'|'quicknote'|'feedback'|'coffee'|'review'|'game'} type
   */
  window._showHidePermanently = function (type) {
    if (type === 'chat' || type === 'wa') {
      window.closeChatModal();
      BB.storage.set('WaFabHidden', '1');
    } else if (type === 'quicknote') {
      window.closeSecurityModal();
      BB.storage.set('QuickNoteFabHidden', '1');
    } else if (type === 'feedback') {
      window.closeFabFeedback();
      BB.storage.set('FeedbackFabHidden', '1');
    } else if (type === 'coffee') {
      window.closeCoffeeModal();
      BB.storage.set('CoffeeFabHidden', '1');
    } else if (type === 'review') {
      window.closeReviewModal();
      BB.storage.set('ReviewFabHidden', '1');
    } else if (type === 'game') {
      if (window.BB && BB.arcade) BB.arcade.close();
      BB.storage.set('GameFabHidden', '1');
    }
    _applyFabDock();
    _syncFabsToFirestore();
  };

})();
