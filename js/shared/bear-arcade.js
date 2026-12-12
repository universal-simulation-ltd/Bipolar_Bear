/**
 * @file js/shared/bear-arcade.js — 🧠 Brain Exercises, the Bear Arcade until
 * 2026-12-11 (James: "change the name and icon from games to exercises and a
 * brain"; the code and its `arcade.*` strings keep the old name).
 *
 * Loaded on the first tap of the dock's game button (`openArcade()` in
 * fab.js), so pages that never open it don't download it. Each open picks a
 * random game, never the one played last, drawn with the mood bears
 * (images/moods/sm/*) and the mood colours the journal uses:
 *
 *   spots  — Bear Spots: mood bears show on a grid for a moment; tap where
 *            they were. One more each round (3 to 10), on a 3×3 to 5×5 grid.
 *            Replaced Stay Stable on 2026-12-12.
 *   missing — What's Missing?: a few self-care things (💊 😴 💧 🥗 🚶 📔 🎧 …)
 *            show for a moment, then come back shuffled with one gone; pick it
 *            from four (the answer and three that were never there). One more
 *            each round, up to nine. Replaced Self-care Catch on 2026-12-12
 *            (James: catching falling things didn't exercise memory).
 *   nback  — Same as Before?: bedtime things one at a time; say whether each
 *            matches the one before (two before after 10 answers). Self-paced.
 *            Replaced Sleep Guard on 2026-12-12.
 *   says   — Bear Says: Simon with four mood bears; one more each round.
 *   pairs  — Mood Pairs: card-flip memory. A bear is lost only for a mismatch
 *            when the first card's partner had already been seen.
 *   week   — Mood Week: a week of moods shows for a moment; fill it back in,
 *            in order. Weeks grow from 3 days to 7, then show for less time.
 *
 * Calmer since 2026-12-11. A member wrote that an app for bipolar people
 * shouldn't hold "a range of addictive casual games", and James agreed:
 *   - Bear Snake, Flappy Bear and Bear Bricks went; on 2026-12-12 Self-care
 *     Catch, Stay Stable and Sleep Guard went too, so all six are memory tasks;
 *   - no best scores, no "New best!", and the game-over card's first button
 *     goes back to the app (Play again and Another game are smaller);
 *   - opening shows what the games are for (memory and attention, which
 *     bipolar and some medicines can affect; no claim that they treat or
 *     improve anything) until "Don't show this again" is ticked;
 *   - a 10-minute allowance (`LIMIT`, playing time only, across games and
 *     reopenings) counts down in the top bar (`#bbaTime`). When it runs out
 *     the game stops on a break card with only Back to the app, and the
 *     exercises stay closed for 12 hours (`LOCK_MS`, `play.until`; James,
 *     2026-12-12, replacing the old suggested break with Carry on). Opening
 *     inside those 12 hours shows when they open again. Unused minutes are
 *     forgotten after 12 hours without play, so a pause can't top them up.
 *     Between 23:00 and 05:00 (`_late()`) opening still only suggests
 *     winding down, with Start anyway.
 *   - the dock no longer has it by default (fab.js `auto: false`); devices
 *     that had played or written a journal entry keep it (fab.js
 *     `_markArcadeDock` / `_isAuto`).
 *
 * To add a game, write a factory like `_says(W, H)` that returns
 * `{ score, over, update(dt), draw(ctx, state) }` plus any of `idle(dt)`,
 * `start()`, `down(x, y)`, `move(x, y)`, `up()`, `key(k)`, `keyUp(k)`, and
 * list it in `GAMES`.
 *
 * Exposes `BB.arcade.open({ onHide })` and `BB.arcade.close()`. `onHide`
 * adds a "Hide this button" link; fab.js stopped passing it on 2026-11-03,
 * when the dock's hide links went (hold 🕹️ on the dock to hide it instead).
 *
 * localStorage: `bbArcade` = `{"last":"says","intro":"off","play":{"secs":312,
 * "at":1796977896000,"until":0},"dock":"kept"}` — device-only, never
 * synced; cleared on the full reset lists. Old copies may still hold `best`;
 * it's dropped on the next save.
 */
(function () {
  'use strict';

  window.BB = window.BB || {};

  const MOODS = ['manic', 'elevated', 'stable', 'low', 'depressed'];
  const COLORS = { manic: '#ff4444', elevated: '#ff9500', stable: '#51cf66', low: '#845ef7', depressed: '#5c7cfa' };
  const BG = '#14121f';
  const FONT = '700 {px}px ui-monospace, "SF Mono", Menlo, Consolas, monospace';

  const _img = {};
  MOODS.forEach(m => { const i = new Image(); i.src = 'images/moods/sm/' + m + '.png'; _img[m] = i; });

  /** Translate `arcade.<key>`, falling back to the English text. */
  function _t(key, fallback, vars) {
    const k = 'arcade.' + key;
    const v = (window.BB && BB.t) ? BB.t(k, vars) : null;
    if (v && v !== k) return v;
    return vars ? fallback.replace(/\{(\w+)\}/g, (_, n) => vars[n]) : fallback;
  }

  function _load() {
    try { return JSON.parse(localStorage.getItem('bbArcade')) || {}; } catch (_) { return {}; }
  }
  function _save(d) {
    try { localStorage.setItem('bbArcade', JSON.stringify(d)); } catch (_) { /* private mode */ }
  }

  // ── Drawing helpers ───────────────────────────────────────────────────────

  function _rrect(ctx, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /** Draw a mood bear centred on (x, y), `size` across; a coloured disc until the image loads. */
  function _bear(ctx, mood, x, y, size, rot) {
    const i = _img[mood];
    ctx.save();
    ctx.translate(x, y);
    if (rot) ctx.rotate(rot);
    if (i && i.complete && i.naturalWidth) {
      ctx.drawImage(i, -size / 2, -size / 2, size, size);
    } else {
      ctx.fillStyle = COLORS[mood];
      ctx.beginPath(); ctx.arc(0, 0, size * 0.42, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  function _text(ctx, str, x, y, px, color, align) {
    ctx.font = FONT.replace('{px}', Math.round(px));
    ctx.fillStyle = color;
    ctx.textAlign = align || 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(str, x, y);
  }

  function _emoji(ctx, ch, x, y, size) {
    // Colour emoji take the fill's alpha, so draw them with an opaque fill.
    ctx.fillStyle = '#fff';
    ctx.font = Math.round(size) + 'px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ch, x, y);
  }

  const _clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const _rand = (a, b) => a + Math.random() * (b - a);

  // ── Bear Spots ────────────────────────────────────────────────────────────
  // Replaced Stay Stable on 2026-12-12 (James: "Same as stay stable", after
  // Self-care Catch went for not exercising memory). Spatial memory.

  function _spots(W, H) {
    const s = Math.min(W / 360, H / 600);
    let round = 0, lives = 3, mode = 'idle', timer = 0, showFor = 1, t = 0;
    let dim = 3, cells = [], cell = 0, ox = 0, oy = 0, found = 0;

    function next() {
      const n = Math.min(10, 3 + round);
      dim = n <= 4 ? 3 : n <= 7 ? 4 : 5;
      cell = Math.min((W - 32 * s) / dim, (H * 0.62) / dim);
      ox = (W - cell * dim) / 2; oy = H * 0.2 + (H * 0.62 - cell * dim) / 2;
      const idx = Array.from({ length: dim * dim }, (_, i) => i);
      for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
      const on = new Set(idx.slice(0, n));
      cells = idx.map((_, i) => ({ bear: on.has(i) ? MOODS[Math.floor(Math.random() * 5)] : null, state: 'hidden' }));
      found = 0;
      showFor = Math.max(1.2, (1.0 + n * 0.35) * Math.pow(0.93, Math.max(0, round - 6)));
      timer = showFor;
      mode = 'show';
      round++;
    }
    function tap(i) {
      if (mode !== 'tap' || i < 0 || cells[i].state !== 'hidden') return;
      if (cells[i].bear) {
        cells[i].state = 'found'; found++; g.score++;
        if (found === cells.filter(c => c.bear).length) { mode = 'pause'; timer = 0.9; }
      } else {
        cells[i].state = 'wrong'; lives--;
        if (lives <= 0) { mode = 'end'; timer = 1.4; }
      }
    }

    const g = {
      score: 0, over: false,
      idle(dt) { t += dt; },
      start() { next(); },
      update(dt) {
        t += dt;
        timer -= dt;
        if (mode === 'show' && timer <= 0) mode = 'tap';
        else if (mode === 'pause' && timer <= 0) next();
        else if (mode === 'end' && timer <= 0) g.over = true;
      },
      down(x, y) {
        const c = Math.floor((x - ox) / cell), r = Math.floor((y - oy) / cell);
        if (c >= 0 && c < dim && r >= 0 && r < dim) tap(r * dim + c);
      },
      draw(ctx) {
        ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H);
        for (let i = 0; i < lives; i++) _bear(ctx, 'stable', 18 * s + i * 24 * s, 22 * s, 20 * s);
        _text(ctx, _t('level', 'Level {n}', { n: Math.max(1, round) }), W - 12 * s, 22 * s, 13 * s, '#bdb6d6', 'right');
        const title = mode === 'show' ? _t('spotsShow', 'Remember where they are…') : mode === 'tap' ? _t('spotsTap', 'Tap where they were') : '';
        if (title) _text(ctx, title, W / 2, H * 0.12, 18 * s, mode === 'tap' ? COLORS.stable : '#f1edff');
        if (mode === 'show') {
          ctx.fillStyle = 'rgba(255,255,255,0.15)';
          _rrect(ctx, W * 0.25, H * 0.16, W * 0.5, 6 * s, 3 * s); ctx.fill();
          ctx.fillStyle = COLORS.elevated;
          _rrect(ctx, W * 0.25, H * 0.16, W * 0.5 * Math.max(0, timer / showFor), 6 * s, 3 * s); ctx.fill();
        }
        const reveal = mode === 'show' || mode === 'end' || mode === 'pause';
        cells.forEach((c, i) => {
          const x = ox + (i % dim) * cell, y = oy + Math.floor(i / dim) * cell, pad = cell * 0.06;
          ctx.fillStyle = c.state === 'wrong' ? 'rgba(255,68,68,0.35)' : '#1c1930';
          _rrect(ctx, x + pad, y + pad, cell - pad * 2, cell - pad * 2, 12 * s); ctx.fill();
          if (c.state === 'found') { ctx.lineWidth = 2; ctx.strokeStyle = COLORS.stable; ctx.stroke(); }
          if (c.bear && (reveal || c.state === 'found')) {
            ctx.globalAlpha = c.state === 'found' || mode === 'show' ? 1 : 0.45;
            _bear(ctx, c.bear, x + cell / 2, y + cell / 2, cell * 0.72);
            ctx.globalAlpha = 1;
          }
        });
      },
    };
    return g;
  }

  // ── What's Missing? ───────────────────────────────────────────────────────
  // Replaced Self-care Catch on 2026-12-12 (James: "I'm not sure the self care
  // catch helps with cognitive?" … "Maybe replace with another memory based
  // exercise"). Same self-care things, now a short-term memory task.

  function _missing(W, H) {
    const s = Math.min(W / 360, H / 600);
    const ITEMS = ['💊', '😴', '💧', '🥗', '🚶', '📔', '🎧', '☀️', '🛁', '🧘', '🍎', '🌳'];
    const COLS = 3, cell = Math.min((W - 40 * s) / COLS, 92 * s), gridY = H * 0.24;
    const choiceY = H * 0.8, choiceSize = Math.min(64 * s, (W - 40 * s) / 4 - 10 * s);
    const choiceX = i => W / 2 + (i - 1.5) * (choiceSize + 12 * s);
    let round = 0, lives = 3, mode = 'idle', timer = 0, showFor = 1, t = 0;
    let shown = [], left = [], gone = '', choices = [], picked = -1;

    function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
    function cellPos(i, n) {
      const rows = Math.ceil(n / COLS), r = Math.floor(i / COLS), inRow = Math.min(COLS, n - r * COLS);
      return { x: W / 2 + ((i % COLS) - (inRow - 1) / 2) * cell, y: gridY + (r + 0.5) * cell + (3 - rows) * cell * 0.25 };
    }
    function next() {
      const n = Math.min(9, 3 + round);
      const pool = shuffle(ITEMS.slice());
      shown = pool.slice(0, n);
      gone = shown[Math.floor(Math.random() * n)];
      // The rest come back in a new order, so where something sat is no clue.
      left = shuffle(shown.filter(c => c !== gone));
      // The answer and three things that were never there.
      choices = shuffle([gone].concat(pool.slice(n, n + 3)));
      picked = -1;
      showFor = Math.max(1.4, (1.2 + n * 0.5) * Math.pow(0.92, Math.max(0, round - 5)));
      timer = showFor;
      mode = 'show';
      round++;
    }
    function pick(i) {
      if (mode !== 'pick') return;
      picked = i;
      if (choices[i] === gone) { g.score++; mode = 'pause'; timer = 1.0; }
      else { lives--; mode = lives <= 0 ? 'end' : 'pause'; timer = 1.4; }
    }

    const g = {
      score: 0, over: false,
      idle(dt) { t += dt; },
      start() { next(); },
      update(dt) {
        t += dt;
        timer -= dt;
        if (mode === 'show' && timer <= 0) { mode = 'blank'; timer = 0.6; }
        else if (mode === 'blank' && timer <= 0) mode = 'pick';
        else if (mode === 'pause' && timer <= 0) next();
        else if (mode === 'end' && timer <= 0) g.over = true;
      },
      down(x, y) {
        if (Math.abs(y - choiceY) > choiceSize * 0.7) return;
        for (let i = 0; i < choices.length; i++) if (Math.abs(x - choiceX(i)) < choiceSize / 2 + 6 * s) { pick(i); return; }
      },
      key(k) { const i = '1234'.indexOf(k); if (i >= 0) { pick(i); return true; } return false; },
      draw(ctx) {
        ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H);
        for (let i = 0; i < lives; i++) _bear(ctx, 'stable', 18 * s + i * 24 * s, 22 * s, 20 * s);
        const title = mode === 'show' ? _t('missingShow', 'Remember these…') : mode === 'pick' ? _t('missingPick', 'Which one is missing?') : '';
        if (title) _text(ctx, title, W / 2, H * 0.14, 18 * s, mode === 'pick' ? COLORS.stable : '#f1edff');
        if (mode === 'show') {
          ctx.fillStyle = 'rgba(255,255,255,0.15)';
          _rrect(ctx, W * 0.25, H * 0.19, W * 0.5, 6 * s, 3 * s); ctx.fill();
          ctx.fillStyle = COLORS.elevated;
          _rrect(ctx, W * 0.25, H * 0.19, W * 0.5 * Math.max(0, timer / showFor), 6 * s, 3 * s); ctx.fill();
        }
        const board = mode === 'show' ? shown : mode === 'blank' ? [] : left;
        board.forEach((ch, i) => {
          const p = cellPos(i, board.length);
          ctx.fillStyle = '#1c1930';
          _rrect(ctx, p.x - cell * 0.42, p.y - cell * 0.42, cell * 0.84, cell * 0.84, 14 * s); ctx.fill();
          _emoji(ctx, ch, p.x, p.y, cell * 0.48);
        });
        // The choices only appear once the board has changed: shown alongside it,
        // the one choice that is on the board would give the answer away.
        if (mode === 'pick' || mode === 'pause' || mode === 'end') choices.forEach((ch, i) => {
          const done = mode === 'pause' || mode === 'end';
          const right = done && ch === gone, wrong = done && i === picked && ch !== gone;
          ctx.globalAlpha = mode === 'pick' || right || wrong ? 1 : 0.35;
          ctx.fillStyle = right ? COLORS.stable : wrong ? COLORS.manic : '#2a2540';
          ctx.beginPath(); ctx.arc(choiceX(i), choiceY, choiceSize / 2, 0, Math.PI * 2); ctx.fill();
          _emoji(ctx, ch, choiceX(i), choiceY, choiceSize * 0.5);
          ctx.globalAlpha = 1;
        });
        _text(ctx, _t('level', 'Level {n}', { n: Math.max(1, round) }), W - 12 * s, 22 * s, 13 * s, '#bdb6d6', 'right');
      },
    };
    return g;
  }

  // ── Same as Before? ───────────────────────────────────────────────────────
  // Replaced Sleep Guard on 2026-12-12 (James: "And maybe sleep guard too").
  // An n-back working-memory task with bedtime things, at your own pace:
  // one back for the first 10 answers, then two back.

  function _nback(W, H) {
    const s = Math.min(W / 360, H / 600);
    const ITEMS = ['😴', '🛁', '📖', '🌙', '🧸', '💡', '🎧', '🕯️'];
    const bw = Math.min(150 * s, (W - 48 * s) / 2), bh = 64 * s, by = H * 0.78;
    const bx = i => W / 2 + (i === 0 ? -bw - 8 * s : 8 * s);
    let lives = 3, mode = 'idle', timer = 0, t = 0, answers = 0, flash = 0, flashOk = true, banner = 0;
    const seq = [];

    function back() { return answers < 10 ? 1 : 2; }
    function add() {
      const n = back();
      const match = seq.length >= n && Math.random() < 0.35;
      let ch;
      if (match) ch = seq[seq.length - n];
      else { do { ch = ITEMS[Math.floor(Math.random() * ITEMS.length)]; } while (seq.length >= n && ch === seq[seq.length - n]); }
      seq.push(ch);
      // Until there is something n back, the item just shows and moves on.
      if (seq.length <= n) { mode = 'watch'; timer = 1.3; } else mode = 'ask';
    }
    function answer(same) {
      if (mode !== 'ask') return;
      const n = back(), truth = seq[seq.length - 1] === seq[seq.length - 1 - n];
      flashOk = same === truth; flash = 0.5;
      if (flashOk) g.score++; else lives--;
      answers++;
      if (lives <= 0) { mode = 'end'; timer = 1.2; return; }
      if (answers === 10) { banner = 2; seq.length = 0; mode = 'gap'; timer = 2; return; }
      mode = 'gap'; timer = 0.45;
    }

    const g = {
      score: 0, over: false,
      idle(dt) { t += dt; },
      start() { add(); },
      update(dt) {
        t += dt; timer -= dt; flash = Math.max(0, flash - dt); banner = Math.max(0, banner - dt);
        // A short blank between every two items, so a repeat still reads as a new one.
        if (mode === 'watch' && timer <= 0) { mode = 'gap'; timer = 0.35; }
        else if (mode === 'gap' && timer <= 0) add();
        else if (mode === 'end' && timer <= 0) g.over = true;
      },
      down(x, y) {
        if (Math.abs(y - by) > bh / 2 + 6 * s) return;
        for (let i = 0; i < 2; i++) if (x >= bx(i) && x <= bx(i) + bw) { answer(i === 0); return; }
      },
      key(k) {
        if (k === '1' || k === 's' || k === 'S' || k === 'ArrowLeft') { answer(true); return true; }
        if (k === '2' || k === 'd' || k === 'D' || k === 'ArrowRight') { answer(false); return true; }
        return false;
      },
      draw(ctx) {
        ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H);
        for (let i = 0; i < lives; i++) _bear(ctx, 'stable', 18 * s + i * 24 * s, 22 * s, 20 * s);
        const n = back();
        const q = banner > 0 ? _t('nbackNowTwo', 'Now: two before') : mode === 'watch' ? _t('nbackWatch', 'Remember this…')
          : n === 1 ? _t('nbackOne', 'Same as the one before?') : _t('nbackTwo', 'Same as two before?');
        _text(ctx, q, W / 2, H * 0.16, 18 * s, banner > 0 ? COLORS.elevated : '#f1edff');
        const cur = seq[seq.length - 1];
        const size = Math.min(W * 0.5, H * 0.3);
        ctx.fillStyle = flash > 0 ? (flashOk ? 'rgba(81,207,102,0.25)' : 'rgba(255,68,68,0.3)') : '#1c1930';
        _rrect(ctx, W / 2 - size / 2, H * 0.44 - size / 2, size, size, 24 * s); ctx.fill();
        if (cur && mode !== 'gap') _emoji(ctx, cur, W / 2, H * 0.44, size * 0.55);
        [_t('nbackSame', 'Same'), _t('nbackDiff', 'Different')].forEach((label, i) => {
          ctx.globalAlpha = mode === 'ask' ? 1 : 0.35;
          ctx.fillStyle = i === 0 ? COLORS.stable : '#2a2540';
          _rrect(ctx, bx(i), by - bh / 2, bw, bh, 18 * s); ctx.fill();
          _text(ctx, label, bx(i) + bw / 2, by, 18 * s, i === 0 ? BG : '#f1edff');
          ctx.globalAlpha = 1;
        });
      },
    };
    return g;
  }

  // ── Bear Says ─────────────────────────────────────────────────────────────

  function _says(W, H) {
    const s = Math.min(W / 360, H / 600);
    const PADS = ['manic', 'elevated', 'low', 'depressed'];
    const size = Math.min(W * 0.9, H * 0.7) * 0.46, gap = 14 * s, cx = W / 2, cy = H * 0.46;
    const rects = PADS.map((m, i) => ({ mood: m, x: cx - gap / 2 - size + (i % 2) * (size + gap), y: cy - gap / 2 - size + Math.floor(i / 2) * (size + gap) }));
    const seq = [];
    let mode = 'idle', idx = 0, timer = 0, lit = -1, litT = 0, wrong = -1, t = 0;

    function next() { seq.push(Math.floor(Math.random() * 4)); mode = 'watch'; idx = 0; timer = 0.7; }
    function press(i) {
      if (mode !== 'input') return;
      lit = i; litT = 0.22;
      if (i === seq[idx]) {
        idx++;
        if (idx === seq.length) { g.score = seq.length; mode = 'pause'; timer = 0.8; }
      } else {
        wrong = seq[idx]; mode = 'wrong'; timer = 0.9;
      }
    }

    const g = {
      score: 0, over: false,
      idle(dt) { t += dt; },
      start() { next(); },
      update(dt) {
        t += dt;
        litT -= dt;
        if (litT <= 0 && mode !== 'watch') lit = -1;
        timer -= dt;
        if (mode === 'watch') {
          const on = Math.max(0.28, 0.6 - seq.length * 0.025), off = 0.2;
          if (litT <= 0) lit = -1;
          if (timer <= 0) {
            if (idx < seq.length) { lit = seq[idx]; litT = on; timer = on + off; idx++; }
            else { mode = 'input'; idx = 0; lit = -1; }
          }
        } else if (mode === 'pause' && timer <= 0) next();
        else if (mode === 'wrong' && timer <= 0) g.over = true;
      },
      down(x, y) {
        const i = rects.findIndex(r => x >= r.x && x <= r.x + size && y >= r.y && y <= r.y + size);
        if (i >= 0) press(i);
      },
      key(k) { const i = '1234'.indexOf(k); if (i >= 0) { press(i); return true; } return false; },
      draw(ctx) {
        ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H);
        rects.forEach((r, i) => {
          const on = lit === i, bad = mode === 'wrong' && wrong === i && Math.sin(t * 20) > 0;
          ctx.globalAlpha = on || bad ? 1 : 0.32;
          if (on) { ctx.shadowColor = COLORS[r.mood]; ctx.shadowBlur = 30 * s; }
          ctx.fillStyle = COLORS[r.mood];
          _rrect(ctx, r.x, r.y, size, size, 22 * s); ctx.fill();
          ctx.shadowBlur = 0;
          ctx.globalAlpha = on || bad ? 1 : 0.6;
          _bear(ctx, r.mood, r.x + size / 2, r.y + size / 2, size * (on ? 0.62 : 0.54));
          ctx.globalAlpha = 1;
        });
        ctx.fillStyle = BG;
        ctx.beginPath(); ctx.arc(cx, cy, 30 * s, 0, Math.PI * 2); ctx.fill();
        _text(ctx, String(seq.length), cx, cy, 22 * s, '#fff');
        const msg = mode === 'watch' ? _t('watch', 'Watch…') : mode === 'input' ? _t('yourTurn', 'Your turn') : '';
        if (msg) _text(ctx, msg, cx, cy + size + gap + 34 * s, 18 * s, mode === 'input' ? COLORS.stable : '#bdb6d6');
      },
    };
    return g;
  }

  // ── Mood Pairs ────────────────────────────────────────────────────────────

  function _pairs(W, H) {
    const s = Math.min(W / 360, H / 600);
    const FACES = MOODS.concat(['💊', '😴', '🎧']);
    const LEVELS = [[2, 3], [2, 4], [3, 4], [4, 4]];
    let level = 0, lives = 3, wait = 0, rebuild = 0, banner = 0, t = 0;
    let cards = [], open = [];
    const seen = new Set();

    function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
    function build() {
      const [c, r] = LEVELS[Math.min(level, LEVELS.length - 1)];
      const faces = shuffle(FACES.slice()).slice(0, (c * r) / 2);
      const deck = shuffle(faces.concat(faces));
      const gap = 10 * s, top = 52 * s, availH = H - top - 16 * s;
      const cw = Math.min((W - 24 * s - gap * (c - 1)) / c, (availH - gap * (r - 1)) / r / 1.25);
      const ch = cw * 1.25, ox = (W - (cw * c + gap * (c - 1))) / 2, oy = top + (availH - (ch * r + gap * (r - 1))) / 2;
      cards = deck.map((f, i) => ({ face: f, x: ox + (i % c) * (cw + gap), y: oy + Math.floor(i / c) * (ch + gap), w: cw, h: ch, state: 'down', anim: 0 }));
      open = []; seen.clear();
    }
    build();

    function flip(card) {
      if (wait > 0 || rebuild > 0 || card.state !== 'down') return;
      card.state = 'up';
      open.push(card);
      if (open.length < 2) return;
      const [a, b] = open;
      if (a.face === b.face) {
        a.state = b.state = 'done'; open = []; g.score++;
        if (cards.every(c => c.state === 'done')) { level++; banner = 1.4; rebuild = 1.4; }
      } else {
        // Only a real slip costs a bear: the first card's match had been seen.
        const partner = cards.find(c => c !== a && c.face === a.face);
        if (seen.has(partner)) lives--;
        wait = 0.9;
      }
      seen.add(a); seen.add(b);
    }

    const g = {
      score: 0, over: false,
      idle(dt) { t += dt; },
      update(dt) {
        t += dt;
        cards.forEach(c => { const target = c.state === 'down' ? 0 : 1; c.anim += _clamp(target - c.anim, -dt * 6, dt * 6); });
        if (banner > 0) banner -= dt;
        if (rebuild > 0) { rebuild -= dt; if (rebuild <= 0) build(); return; }
        if (wait > 0) {
          wait -= dt;
          if (wait <= 0) {
            open.forEach(c => { c.state = 'down'; });
            open = [];
            if (lives <= 0) g.over = true;
          }
        }
      },
      down(x, y) { const c = cards.find(k => x >= k.x && x <= k.x + k.w && y >= k.y && y <= k.y + k.h); if (c) flip(c); },
      draw(ctx) {
        ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H);
        for (let i = 0; i < lives; i++) _bear(ctx, 'stable', 18 * s + i * 24 * s, 22 * s, 20 * s);
        _text(ctx, _t('level', 'Level {n}', { n: level + 1 }), W - 12 * s, 22 * s, 13 * s, '#bdb6d6', 'right');
        cards.forEach(c => {
          const sx = Math.abs(Math.cos(c.anim * Math.PI));
          const w = Math.max(2, c.w * sx), x = c.x + (c.w - w) / 2, front = c.anim > 0.5;
          ctx.globalAlpha = c.state === 'done' ? 0.55 : 1;
          ctx.fillStyle = front ? '#f1edff' : '#2a2540';
          _rrect(ctx, x, c.y, w, c.h, 10 * s); ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = c.state === 'done' ? COLORS.stable : front ? '#d0c8ee' : COLORS.elevated;
          ctx.stroke();
          if (sx > 0.2) {
            ctx.save();
            ctx.translate(c.x + c.w / 2, c.y + c.h / 2); ctx.scale(sx, 1);
            if (!front) _text(ctx, '?', 0, 0, c.w * 0.4, COLORS.elevated);
            else if (COLORS[c.face]) _bear(ctx, c.face, 0, 0, c.w * 0.7);
            else _emoji(ctx, c.face, 0, 0, c.w * 0.5);
            ctx.restore();
          }
          ctx.globalAlpha = 1;
        });
        if (banner > 0) _text(ctx, _t('level', 'Level {n}', { n: level + 1 }), W / 2, H / 2, 26 * s, COLORS.elevated);
      },
    };
    return g;
  }

  // ── Mood Week ─────────────────────────────────────────────────────────────

  function _week(W, H) {
    const s = Math.min(W / 360, H / 600);
    const lang = (window.BB && BB.i18n && BB.i18n.getLang) ? BB.i18n.getLang() : 'en';
    const DAYS = Array.from({ length: 7 }, (_, i) => {
      try { return new Date(2024, 0, 1 + i).toLocaleDateString(lang === 'zh' ? 'zh-Hans' : lang, { weekday: 'narrow' }); }
      catch (_) { return 'MTWTFSS'[i]; }
    });
    const slotW = Math.min(46 * s, (W - 24 * s) / 7 - 6 * s), slotGap = 6 * s, slotY = H * 0.36;
    const palY = H * 0.74, palSize = Math.min(58 * s, (W - 24 * s) / 5 - 8 * s);
    const palX = i => W / 2 + (i - 2) * (palSize + 10 * s);
    let round = 0, lives = 3, mode = 'idle', timer = 0, showFor = 1, idx = 0, t = 0;
    let seq = [], got = [];

    function slotX(i) { return W / 2 - (seq.length * slotW + (seq.length - 1) * slotGap) / 2 + i * (slotW + slotGap); }
    function next() {
      const n = Math.min(7, 3 + round);
      seq = Array.from({ length: n }, () => Math.floor(Math.random() * 5));
      got = [];
      idx = 0;
      showFor = Math.max(1.2 + n * 0.25, (1.2 + n * 0.45) * Math.pow(0.9, Math.max(0, round - 4)));
      timer = showFor;
      mode = 'show';
      round++;
    }
    function pick(m) {
      if (mode !== 'fill') return;
      const ok = m === seq[idx];
      got.push({ m: m, ok: ok });
      if (ok) g.score++; else lives--;
      idx++;
      if (lives <= 0) { mode = 'end'; timer = 1.2; }
      else if (idx === seq.length) { mode = 'pause'; timer = 1.1; }
    }

    const g = {
      score: 0, over: false,
      idle(dt) { t += dt; },
      start() { next(); },
      update(dt) {
        t += dt;
        timer -= dt;
        if (mode === 'show' && timer <= 0) mode = 'fill';
        else if (mode === 'pause' && timer <= 0) next();
        else if (mode === 'end' && timer <= 0) g.over = true;
      },
      down(x, y) {
        if (Math.abs(y - palY) > palSize * 0.7) return;
        for (let i = 0; i < 5; i++) if (Math.abs(x - palX(i)) < palSize / 2 + 5 * s) { pick(i); return; }
      },
      key(k) { const i = '12345'.indexOf(k); if (i >= 0) { pick(i); return true; } return false; },
      draw(ctx) {
        ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H);
        for (let i = 0; i < lives; i++) _bear(ctx, 'stable', 18 * s + i * 24 * s, 22 * s, 20 * s);
        const title = mode === 'show' ? _t('remember', 'Remember the week…') : mode === 'fill' ? _t('fillIn', 'Now fill it in') : '';
        if (title) _text(ctx, title, W / 2, H * 0.2, 18 * s, mode === 'fill' ? COLORS.stable : '#f1edff');
        if (mode === 'show') {
          ctx.fillStyle = 'rgba(255,255,255,0.15)';
          _rrect(ctx, W * 0.25, H * 0.25, W * 0.5, 6 * s, 3 * s); ctx.fill();
          ctx.fillStyle = COLORS.elevated;
          _rrect(ctx, W * 0.25, H * 0.25, W * 0.5 * Math.max(0, timer / showFor), 6 * s, 3 * s); ctx.fill();
        }
        seq.forEach((m, i) => {
          const x = slotX(i);
          _text(ctx, DAYS[i], x + slotW / 2, slotY - 16 * s, 13 * s, '#9d95bb');
          const r = got[i];
          ctx.lineWidth = 2;
          ctx.strokeStyle = r ? (r.ok ? COLORS.stable : COLORS.manic) : 'rgba(255,255,255,0.25)';
          ctx.fillStyle = '#1c1930';
          _rrect(ctx, x, slotY, slotW, slotW, 10 * s); ctx.fill();
          if (!r && mode === 'fill') ctx.setLineDash([4 * s, 4 * s]);
          ctx.stroke(); ctx.setLineDash([]);
          const show = mode === 'show' ? m : r ? (r.ok ? r.m : seq[i]) : (mode === 'end' || mode === 'pause') ? seq[i] : -1;
          if (show >= 0) _bear(ctx, MOODS[show], x + slotW / 2, slotY + slotW / 2, slotW * 0.85);
          if (r && !r.ok) _bear(ctx, MOODS[r.m], x + slotW * 0.85, slotY + slotW * 0.85, slotW * 0.42);
        });
        MOODS.forEach((m, i) => {
          ctx.globalAlpha = mode === 'fill' ? 1 : 0.35;
          ctx.fillStyle = COLORS[m];
          ctx.beginPath(); ctx.arc(palX(i), palY, palSize / 2, 0, Math.PI * 2); ctx.fill();
          _bear(ctx, m, palX(i), palY, palSize * 0.86);
          ctx.globalAlpha = 1;
        });
      },
    };
    return g;
  }

  const GAMES = [
    { id: 'spots',   mood: 'stable',  make: _spots,  name: () => _t('spots', 'Bear Spots'), how: () => _t('spotsHow', 'Bears appear on the grid for a moment. Tap where they were. One more each round.') },
    { id: 'missing', mood: 'low',     make: _missing, name: () => _t('missing', "What's Missing?"), how: () => _t('missingHow', "Remember the self-care things, then spot the one that's gone. One more each round.") },
    { id: 'nback',   mood: 'stable',  make: _nback,  name: () => _t('nback', 'Same as Before?'), how: () => _t('nbackHow', 'Bedtime things appear one at a time. Is each the same as the one before? Later, two before.') },
    { id: 'says',   mood: 'elevated', make: _says,   name: () => _t('says', 'Bear Says'), how: () => _t('saysHow', 'Watch the bears light up, then tap them in the same order. One more each round.') },
    { id: 'pairs',  mood: 'stable',   make: _pairs,  name: () => _t('pairs', 'Mood Pairs'), how: () => _t('pairsHow', "Turn the cards two at a time to find the pairs. You only lose a bear if you'd already seen the match.") },
    { id: 'week',   mood: 'low',      make: _week,   name: () => _t('week', 'Mood Week'), how: () => _t('weekHow', "Watch the week's moods, then fill them back in, in order. The weeks get longer.") },
  ];

  // ── Overlay + runner ──────────────────────────────────────────────────────

  const CSS = `
    .bba { position: fixed; inset: 0; z-index: 9998; display: none; flex-direction: column;
      background: ${BG}; color: #f1edff; overscroll-behavior: contain;
      padding: max(env(safe-area-inset-top, 0px), var(--safe-area-inset-top, 0px), 10px) 0
               max(env(safe-area-inset-bottom, 0px), var(--safe-area-inset-bottom, 0px), 8px);
      font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace; }
    .bba-top { display: flex; align-items: center; gap: 10px; padding: 6px 16px 10px; }
    .bba-title { flex: 1; font-weight: 800; font-size: 1.05em; color: #ff9500; letter-spacing: 0.04em;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .bba-time { font-weight: 700; font-size: 0.9em; color: #9d95bb; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .bba-time.low { color: #ff9500; }
    .bba-score { font-weight: 800; font-size: 1.25em; font-variant-numeric: tabular-nums; }
    .bba-btn { border: none; border-radius: 12px; font: inherit; font-weight: 800; cursor: pointer;
      -webkit-tap-highlight-color: transparent; }
    .bba-x { width: 40px; height: 40px; background: #2a2540; color: #f1edff; font-size: 1.05em; }
    .bba-stage { position: relative; flex: 1; min-height: 0; margin: 0 16px; border-radius: 16px; overflow: hidden;
      touch-action: none; user-select: none; -webkit-user-select: none; box-shadow: inset 0 0 0 2px #2a2540; }
    .bba-stage canvas { display: block; width: 100%; height: 100%; }
    .bba-card { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%);
      width: min(300px, calc(100% - 32px)); box-sizing: border-box; padding: 20px 18px 18px; text-align: center;
      background: rgba(20,18,31,0.92); border: 2px solid #ff9500; border-radius: 18px;
      box-shadow: 0 0 0 4px rgba(255,149,0,0.15), 0 12px 40px rgba(0,0,0,0.5); }
    .bba-card img { width: 64px; height: 64px; object-fit: contain; }
    /* A long card (the intro in German on a small phone) scrolls inside the board. */
    .bba-card { max-height: calc(100% - 16px); overflow-y: auto; touch-action: pan-y; overscroll-behavior: contain; }
    @media (max-height: 640px) {
      .bba-card { padding: 14px 14px 12px; }
      .bba-card img { width: 44px; height: 44px; }
      .bba-card p { margin-bottom: 10px; }
    }
    .bba-card h2 { margin: 6px 0 6px; font-size: 1.25em; color: #ff9500; letter-spacing: 0.05em; }
    .bba-card p { margin: 0 0 14px; font-size: 0.85em; line-height: 1.45; color: #cfc8ea; }
    .bba-card .bba-big { font-size: 2.2em; font-weight: 800; color: #fff; margin: 2px 0 2px; }
    .bba-card .bba-new { color: #51cf66; font-weight: 800; margin-bottom: 12px; }
    .bba-go { display: block; width: 100%; padding: 13px; background: #ff9500; color: #1a1300; font-size: 1em; }
    .bba-go + .bba-go { margin-top: 8px; background: #2a2540; color: #f1edff; }
    .bba-card .bba-note { font-size: 0.78em; color: #9d95bb; }
    .bba-links { display: flex; justify-content: center; gap: 6px; margin-top: 8px; }
    .bba-link { padding: 8px 10px; background: none; color: #cfc8ea; font-size: 0.85em; font-weight: 700; }
    .bba-tick { display: flex; align-items: center; justify-content: center; gap: 8px; margin-top: 10px;
      font-size: 0.8em; color: #9d95bb; cursor: pointer; }
    .bba-tick input { width: 18px; height: 18px; margin: 0; accent-color: #ff9500; }
    .bba-bottom { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 10px 16px 4px; }
    .bba-another { padding: 11px 20px; background: #2a2540; color: #f1edff; font-size: 0.95em; }
    .bba-hide { padding: 6px 10px; background: none; color: #6f678f; font-size: 0.8em; font-weight: 600; }
    @media (hover: hover) and (pointer: fine) {
      .bba-btn:hover { filter: brightness(1.12); }
    }
  `;

  let root, stage, canvas, ctx, card, titleEl, scoreEl, hideBtn, bottomEl;
  let def = null, game = null, state = 'ready', raf = 0, lastT = 0, W = 0, H = 0, shown = -1;
  /** Playing time towards the break (see the header), saved every few seconds. */
  const LIMIT = 10 * 60;
  const LOCK_MS = 12 * 60 * 60 * 1000;
  let play = { secs: 0, at: 0, until: 0 }, savedSecs = 0, timeShown = -1;
  let opts = {}, returnFocus = null, pointerId = null;

  function _build() {
    if (root) return;
    const st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);
    root = document.createElement('div');
    root.className = 'bba';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-labelledby', 'bbaTitle');
    root.innerHTML = `
      <div class="bba-top">
        <div class="bba-title" id="bbaTitle"></div>
        <div class="bba-time" id="bbaTime" role="timer"></div>
        <div class="bba-score"><span id="bbaScore">0</span></div>
        <button type="button" class="bba-btn bba-x" id="bbaClose">✕</button>
      </div>
      <div class="bba-stage" id="bbaStage"><canvas aria-hidden="true"></canvas><div class="bba-card" id="bbaCard"></div></div>
      <div class="bba-bottom">
        <button type="button" class="bba-btn bba-another" id="bbaAnother"></button>
        <button type="button" class="bba-btn bba-hide" id="bbaHide"></button>
      </div>`;
    (document.getElementById('app-shell') || document.body).appendChild(root);
    stage = root.querySelector('#bbaStage');
    canvas = stage.querySelector('canvas');
    ctx = canvas.getContext('2d');
    card = root.querySelector('#bbaCard');
    titleEl = root.querySelector('#bbaTitle');
    scoreEl = root.querySelector('#bbaScore');
    bottomEl = root.querySelector('.bba-bottom');
    hideBtn = root.querySelector('#bbaHide');
    root.querySelector('#bbaClose').addEventListener('click', close);
    root.querySelector('#bbaAnother').addEventListener('click', _pick);
    hideBtn.addEventListener('click', () => { const h = opts.onHide; close(); if (h) h(); });

    stage.addEventListener('pointerdown', e => {
      if (card.contains(e.target)) return;
      // A notice or the break card only goes away with its buttons.
      if (state === 'ready' || state === 'paused') _play();
      if (state !== 'playing') return;
      pointerId = e.pointerId;
      try { stage.setPointerCapture(e.pointerId); } catch (_) { /* not supported */ }
      const p = _pos(e);
      if (game.down) game.down(p[0], p[1]);
      e.preventDefault();
    });
    stage.addEventListener('pointermove', e => {
      if (state !== 'playing' || !game.move) return;
      if (pointerId !== null && e.pointerId !== pointerId) return;
      const p = _pos(e);
      game.move(p[0], p[1]);
    });
    const up = e => {
      if (pointerId !== null && e.pointerId !== pointerId) return;
      pointerId = null;
      if (game && game.up) game.up();
    };
    stage.addEventListener('pointerup', up);
    stage.addEventListener('pointercancel', up);
  }

  function _pos(e) {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  function _size() {
    const r = stage.getBoundingClientRect();
    W = Math.max(200, Math.floor(r.width));
    H = Math.max(200, Math.floor(r.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /** Pick a game other than the last one played, and show its start card. */
  function _pick() {
    const d = _load();
    const pool = GAMES.filter(gm => gm.id !== d.last);
    def = pool[Math.floor(Math.random() * pool.length)];
    d.last = def.id;
    _save(d);
    _setup();
  }

  function _setup() {
    _size();
    game = def.make(W, H);
    state = 'ready';
    shown = -1;
    titleEl.textContent = '🧠 ' + def.name();
    _score();
    _card('ready');
  }

  function _score() {
    if (game.score === shown) return;
    shown = game.score;
    scoreEl.textContent = String(game.score);
  }

  /** The countdown in the top bar, redrawn when the shown second changes. */
  function _time() {
    const left = Math.max(0, Math.ceil(LIMIT - play.secs));
    if (left === timeShown) return;
    timeShown = left;
    const el = root.querySelector('#bbaTime');
    el.textContent = '⏱ ' + Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');
    el.classList.toggle('low', left <= 60);
    el.setAttribute('aria-label', _t('timeLeft', 'Time left'));
  }

  /** Inside the 12 hours after the allowance ran out. */
  function _locked() { return play.until > Date.now(); }

  /** When the exercises open again, in the app's language. */
  function _when() {
    const lang = (window.BB && BB.i18n && BB.i18n.getLang && BB.i18n.getLang()) || undefined;
    try { return new Date(play.until).toLocaleString(lang, { weekday: 'short', hour: '2-digit', minute: '2-digit' }); }
    catch (_) { return new Date(play.until).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' }); }
  }

  /**
   * Show a card over the board, or hide it (no `kind`).
   * ready / paused / over: the game's own. intro / late / rest: shown on
   * opening, before the game's ready card. break: every LIMIT of play.
   */
  function _card(kind) {
    if (!kind) { card.style.display = 'none'; bottomEl.style.visibility = ''; return; }
    card.style.display = '';
    bottomEl.style.visibility = (kind === 'intro' || kind === 'late' || kind === 'locked') ? 'hidden' : '';
    const back = `<button type="button" class="bba-btn bba-go" data-act="close">${_t('back', '✓ Back to the app')}</button>`;
    let html;
    if (kind === 'ready') {
      html = `<img src="images/moods/sm/${def.mood}.png" alt=""><h2>${def.name()}</h2><p>${def.how()}</p>
        <button type="button" class="bba-btn bba-go" data-act="play">${_t('start', '▶ Start')}</button>`;
    } else if (kind === 'paused') {
      html = `<h2>${_t('paused', 'Paused')}</h2>
        <button type="button" class="bba-btn bba-go" data-act="play">${_t('resume', '▶ Carry on')}</button>`;
    } else if (kind === 'intro') {
      html = `<img src="images/moods/sm/stable.png" alt=""><h2>${_t('introTitle', '🧠 Exercises for your mind')}</h2>
        <p>${_t('introBody', 'Memory and concentration can be affected by bipolar and by some medicines. These short exercises give your memory and attention a workout.')}</p>
        <p class="bba-note">${_t('introBreak', 'You get 10 minutes of exercises, then they close for 12 hours.')}</p>
        <button type="button" class="bba-btn bba-go" data-act="ready">${_t('introGo', "▶ Let's start")}</button>
        <label class="bba-tick"><input type="checkbox" id="bbaIntroOff"> ${_t('introHide', "Don't show this again")}</label>`;
    } else if (kind === 'late') {
      html = `<img src="images/moods/sm/low.png" alt=""><h2>${_t('lateTitle', "🌙 It's late")}</h2>
        <p>${_t('lateBody', 'Screens late at night can make it harder to sleep, and good sleep helps keep your mood steady. How about winding down instead?')}</p>
        ${back}<div class="bba-links"><button type="button" class="bba-btn bba-link" data-act="ready">${_t('playAnyway', 'Start anyway')}</button></div>`;
    } else if (kind === 'locked') {
      html = `<img src="images/moods/sm/stable.png" alt=""><h2>${_t('breakTitle', '☕ Time for a break')}</h2>
        <p>${_t('lockBody', "That's your 10 minutes. Stretch, have a drink of water or rest your eyes.")}</p>
        <p class="bba-note">${_t('lockAgain', 'Open again: {when}', { when: _when() })}</p>
        ${back}`;
    } else {
      html = `<img src="images/moods/sm/stable.png" alt=""><h2>${_t('gameOver', 'Finished')}</h2>
        <div class="bba-big">${game.score}</div>
        ${back}<div class="bba-links">
          <button type="button" class="bba-btn bba-link" data-act="again">${_t('again', '↻ Try again')}</button>
          <button type="button" class="bba-btn bba-link" data-act="another">${_t('another', '🎲 Another exercise')}</button>
        </div>`;
    }
    card.innerHTML = html;
    const off = card.querySelector('#bbaIntroOff');
    if (off) off.addEventListener('change', () => { const d = _load(); if (off.checked) d.intro = 'off'; else delete d.intro; _save(d); });
    card.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', () => {
      const a = b.dataset.act;
      if (a === 'close') close();
      else if (a === 'ready') { state = 'ready'; _card('ready'); }
      else if (a === 'play') _play();
      else if (a === 'again') { _setup(); _play(); }
      else _pick();
    }));
    const first = card.querySelector('button');
    if (first) first.focus({ preventScroll: true });
  }

  function _play() {
    if (_locked()) return;
    if (state === 'ready' && game.start) game.start();
    state = 'playing';
    _card(null);
  }

  function _finish() {
    state = 'over';
    _savePlay();
    _card('over');
  }

  /**
   * Load the play time. A finished 12-hour break, or 12 hours without play,
   * starts a fresh allowance.
   */
  function _loadPlay() {
    const p = _load().play, now = Date.now();
    const keep = p && (+p.until ? now < +p.until : now - (+p.at || 0) < LOCK_MS);
    play = keep ? { secs: +p.secs || 0, at: +p.at || 0, until: +p.until || 0 } : { secs: 0, at: 0, until: 0 };
    savedSecs = play.secs;
    timeShown = -1;
  }
  function _savePlay() {
    const d = _load();
    d.play = play;
    delete d.best;
    _save(d);
    savedSecs = play.secs;
  }

  /** Between 23:00 and 05:00 on this device's clock. */
  function _late() { const h = new Date().getHours(); return h >= 23 || h < 5; }

  function _frame(t) {
    raf = requestAnimationFrame(_frame);
    const dt = lastT ? Math.min(0.05, (t - lastT) / 1000) : 0;
    lastT = t;
    if (state === 'playing') {
      game.update(dt);
      _score();
      play.secs = Math.min(LIMIT, play.secs + dt);
      play.at = Date.now();
      _time();
      if (play.secs >= LIMIT) {
        play.until = play.at + LOCK_MS;
        _savePlay();
        state = 'break';
        _card('locked');
      } else if (game.over) _finish();
      else if (play.secs - savedSecs >= 5) _savePlay();
    } else if (state === 'ready' && game.idle) {
      game.idle(dt);
    }
    game.draw(ctx, state);
  }

  function _onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    const onButton = e.target && e.target.tagName === 'BUTTON';
    if ((e.key === ' ' || e.key === 'Enter') && onButton) return;
    if (state === 'ready' || state === 'paused') {
      if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); _play(); }
      return;
    }
    if (state === 'playing' && game.key && game.key(e.key)) e.preventDefault();
  }
  function _onKeyUp(e) { if (game && game.keyUp) game.keyUp(e.key); }

  function _onVis() {
    if (document.hidden && state === 'playing') { state = 'paused'; _card('paused'); }
    lastT = 0;
  }

  function _onResize() {
    if (!root || root.style.display === 'none') return;
    // A rotation or window resize changes the board, so the game starts over.
    // A notice or break card stays up: only the board behind it is redrawn.
    if (state === 'notice' || state === 'break') {
      _size(); game = def.make(W, H); shown = -1; _score();
      if (state === 'break') state = 'notice';
      return;
    }
    _setup();
  }

  /**
   * Open the arcade on a random game.
   * @param {{onHide?: function}} [o] `onHide` adds "Hide this button".
   */
  function open(o) {
    opts = o || {};
    _build();
    returnFocus = document.activeElement;
    root.style.display = 'flex';
    root.querySelector('#bbaClose').setAttribute('aria-label', (window.BB && BB.t) ? BB.t('common.close') : 'Close');
    root.querySelector('#bbaAnother').textContent = _t('another', '🎲 Another exercise');
    hideBtn.textContent = (window.BB && BB.t) ? BB.t('common.hideButton') : '🙈 Hide this button';
    hideBtn.style.display = opts.onHide ? '' : 'none';
    document.addEventListener('keydown', _onKey, true);
    document.addEventListener('keyup', _onKeyUp, true);
    document.addEventListener('visibilitychange', _onVis);
    window.addEventListener('resize', _onResize);
    _pick();
    _loadPlay();
    _time();
    const notice = _locked() ? 'locked' : _late() ? 'late' : _load().intro !== 'off' ? 'intro' : null;
    if (notice) { state = 'notice'; _card(notice); }
    lastT = 0;
    if (!raf) raf = requestAnimationFrame(_frame);
  }

  /** Close the arcade and stop the game loop. */
  function close() {
    if (!root || root.style.display === 'none') return;
    if (play.secs !== savedSecs) _savePlay();
    root.style.display = 'none';
    cancelAnimationFrame(raf);
    raf = 0;
    document.removeEventListener('keydown', _onKey, true);
    document.removeEventListener('keyup', _onKeyUp, true);
    document.removeEventListener('visibilitychange', _onVis);
    window.removeEventListener('resize', _onResize);
    if (returnFocus && returnFocus.focus) returnFocus.focus({ preventScroll: true });
  }

  BB.arcade = { open: open, close: close };
})();
