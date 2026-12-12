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
 *   balance — Stay Stable: hold to lift, let go to sink, while a growing mood
 *            swing and life events (☕ 🎉 ⚡ up, 🌧️ 🥀 📉 down, 💊 😴 calm) push
 *            the bear around a manic-to-depressed scale. Points for time in the
 *            green; too long at either extreme ends it. The bear's path draws a
 *            mood chart behind it.
 *   missing — What's Missing?: a few self-care things (💊 😴 💧 🥗 🚶 📔 🎧 …)
 *            show for a moment, then come back shuffled with one gone; pick it
 *            from four (the answer and three that were never there). One more
 *            each round, up to nine. Replaced Self-care Catch on 2026-12-12
 *            (James: catching falling things didn't exercise memory).
 *   sleep  — Sleep Guard: tap the things that would wake the sleeping bear
 *            (⏰ 📱 ☕ 🔔 💡 📺) before they reach it; 8 hours finishes a night.
 *   says   — Bear Says: Simon with four mood bears; one more each round.
 *   pairs  — Mood Pairs: card-flip memory. A bear is lost only for a mismatch
 *            when the first card's partner had already been seen.
 *   week   — Mood Week: a week of moods shows for a moment; fill it back in,
 *            in order. Weeks grow from 3 days to 7, then show for less time.
 *
 * Calmer since 2026-12-11. A member wrote that an app for bipolar people
 * shouldn't hold "a range of addictive casual games", and James agreed:
 *   - Bear Snake, Flappy Bear and Bear Bricks went; the six left are about
 *     moods and self-care, or memory;
 *   - no best scores, no "New best!", and the game-over card's first button
 *     goes back to the app (Play again and Another game are smaller);
 *   - opening shows what the games are for (memory and attention, which
 *     bipolar and some medicines can affect; no claim that they treat or
 *     improve anything) until "Don't show this again" is ticked;
 *   - every 10 minutes of play (`LIMIT`, playing time only, across games and
 *     reopenings, forgotten after `REST_MS` without play) the game pauses on
 *     a break card; opening again inside that window asks first; between
 *     23:00 and 05:00 (`_late()`) opening suggests winding down. Each of these
 *     has Back to the app first and lets you carry on.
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
 * "at":1796977896000,"warned":0},"dock":"kept"}` — device-only, never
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

  // ── Stay Stable ───────────────────────────────────────────────────────────

  function _balance(W, H) {
    const s = H / 600;
    // The mood scale, top to bottom, as fractions of the height.
    const BANDS = [['manic', 0.14], ['elevated', 0.18], ['stable', 0.36], ['low', 0.18], ['depressed', 0.14]];
    let edge = 0;
    const bands = BANDS.map(b => { const top = edge * H; edge += b[1]; return { mood: b[0], top: top, bottom: edge * H }; });
    const X = W * 0.32, R = 20 * s;
    const LIFT = 820 * s, SINK = 620 * s, MAXV = 520 * s;
    const PUSH = { up: ['☕', '🎉', '⚡'], down: ['🌧️', '🥀', '📉'], calm: ['💊', '😴'] };
    let y = H / 2, vy = 0, t = 0, phase = 0, holding = false, calm = 0, steady = 1, inStable = 0, spawn = 1.2;
    const events = [], trail = [];

    function bandAt(py) { return bands.find(b => py < b.bottom) || bands[bands.length - 1]; }
    function speed() { return (140 + Math.min(t, 120) * 1.5) * s; }
    function addEvent() {
      const r = Math.random();
      const kind = r < 0.2 ? 'calm' : r < 0.6 ? 'up' : 'down';
      const list = PUSH[kind];
      events.push({ x: W + 24 * s, y: _rand(0.08, 0.92) * H, kind: kind, ch: list[Math.floor(Math.random() * list.length)] });
    }

    const g = {
      score: 0, over: false,
      idle(dt) { t += dt * 0.25; y = H / 2 + Math.sin(t * 6) * 10 * s; },
      start() { t = 0; phase = 0; },
      update(dt) {
        t += dt;
        // A slow mood swing with a faster ripple on top. Both grow stronger and
        // quicker the longer you play, until no one can hold it for ever.
        const amp = Math.min(950, 140 + t * 9) * s * (calm > 0 ? 0.2 : 1);
        phase += dt * (1 + Math.min(t, 150) / 120);
        const swing = amp * Math.sin(phase * 0.85) + amp * 0.45 * Math.sin(phase * 2.2 + 1);
        vy += ((holding ? -LIFT : SINK) * (calm > 0 ? 0.6 : 1) + swing) * dt;
        vy *= 1 - Math.min(1, 1.6 * dt);
        vy = _clamp(vy, -MAXV, MAXV);
        y += vy * dt;
        if (y < R) { y = R; vy = 0; }
        if (y > H - R) { y = H - R; vy = 0; }
        calm = Math.max(0, calm - dt);

        const v = speed();
        spawn -= dt;
        if (spawn <= 0) { addEvent(); spawn = Math.max(0.55, 1.5 - t * 0.012) * _rand(0.7, 1.3); }
        for (let i = events.length - 1; i >= 0; i--) {
          const e = events[i];
          e.x -= v * dt;
          const dx = e.x - X, dy = e.y - y;
          if (dx * dx + dy * dy < (R + 16 * s) * (R + 16 * s)) {
            if (e.kind === 'calm') { calm = 3.5; vy *= 0.3; }
            else vy += (e.kind === 'up' ? -1 : 1) * (380 + Math.min(t, 120) * 2) * s;
            events.splice(i, 1);
          } else if (e.x < -30 * s) {
            events.splice(i, 1);
          }
        }
        trail.forEach(p => { p[0] -= v * dt; });
        trail.push([X, y]);
        while (trail.length && trail[0][0] < 0) trail.shift();

        const m = bandAt(y).mood;
        if (m === 'stable') { inStable += dt; steady = Math.min(1, steady + dt / 6); }
        else if (m === 'manic' || m === 'depressed') steady -= dt / 2.5;
        g.score = Math.floor(inStable);
        if (steady <= 0) { steady = 0; g.over = true; }
      },
      down() { holding = true; },
      up() { holding = false; },
      key(k) { if (k === ' ' || k === 'ArrowUp' || k === 'w' || k === 'W') { holding = true; return true; } return false; },
      keyUp(k) { if (k === ' ' || k === 'ArrowUp' || k === 'w' || k === 'W') holding = false; },
      draw(ctx) {
        ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H);
        bands.forEach(b => {
          ctx.globalAlpha = b.mood === 'stable' ? 0.2 : 0.14;
          ctx.fillStyle = COLORS[b.mood];
          ctx.fillRect(0, b.top, W, b.bottom - b.top);
          ctx.globalAlpha = 1;
          _bear(ctx, b.mood, 16 * s, (b.top + b.bottom) / 2, 22 * s);
        });
        const st = bands[2];
        ctx.strokeStyle = 'rgba(81,207,102,0.7)';
        ctx.lineWidth = 2;
        ctx.setLineDash([6 * s, 6 * s]);
        ctx.beginPath(); ctx.moveTo(0, st.top); ctx.lineTo(W, st.top); ctx.moveTo(0, st.bottom); ctx.lineTo(W, st.bottom); ctx.stroke();
        ctx.setLineDash([]);
        if (trail.length > 1) {
          ctx.strokeStyle = 'rgba(255,255,255,0.55)';
          ctx.lineWidth = 3 * s;
          ctx.lineJoin = 'round';
          ctx.beginPath();
          trail.forEach((p, i) => { if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); });
          ctx.stroke();
        }
        events.forEach(e => _emoji(ctx, e.ch, e.x, e.y, 30 * s));
        if (calm > 0) {
          ctx.strokeStyle = 'rgba(81,207,102,' + (0.4 + 0.4 * Math.sin(t * 10)) + ')';
          ctx.lineWidth = 3 * s;
          ctx.beginPath(); ctx.arc(X, y, R * 1.45, 0, Math.PI * 2); ctx.stroke();
        }
        _bear(ctx, bandAt(y).mood, X, y, R * 2.5);
        // Steadiness: drains at the extremes, refills in the green.
        const bw = W * 0.34, bx = W - bw - 12 * s, by = 12 * s;
        ctx.fillStyle = 'rgba(255,255,255,0.15)';
        _rrect(ctx, bx, by, bw, 8 * s, 4 * s); ctx.fill();
        ctx.fillStyle = steady > 0.35 ? COLORS.stable : COLORS.manic;
        _rrect(ctx, bx, by, bw * steady, 8 * s, 4 * s); ctx.fill();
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

  // ── Sleep Guard ───────────────────────────────────────────────────────────

  function _sleep(W, H) {
    const s = Math.min(W / 360, H / 600);
    const WAKERS = ['⏰', '📱', '☕', '🔔', '💡', '📺'];
    const cx = W / 2, cy = H * 0.56, BR = 36 * s, HOUR = 3.2, HIT = 34 * s;
    const stars = Array.from({ length: 40 }, () => [Math.random() * W, Math.random() * H * 0.8, Math.random() * 6]);
    let night = 1, hours = 0, lives = 3, speed = 55 * s, spawn = 1.2, t = 0, wake = 0, banner = 0;
    const items = [], pops = [];

    function addItem() {
      if (Math.random() < 0.12) {
        items.push({ sheep: true, ch: '🐑', x: -30 * s, y: _rand(0.12, 0.36) * H, vx: 70 * s, vy: 0 });
        return;
      }
      const a = Math.random() * Math.PI * 2, d = Math.hypot(W, H) * 0.55;
      const v = speed * _rand(0.8, 1.25);
      items.push({ ch: WAKERS[Math.floor(Math.random() * WAKERS.length)], x: cx + Math.cos(a) * d, y: cy + Math.sin(a) * d,
        vx: -Math.cos(a) * v, vy: -Math.sin(a) * v });
    }

    const g = {
      score: 0, over: false,
      idle(dt) { t += dt; },
      update(dt) {
        t += dt;
        wake = Math.max(0, wake - dt);
        pops.forEach(p => { p.t -= dt; p.y -= 40 * s * dt; });
        while (pops.length && pops[0].t <= 0) pops.shift();
        if (banner > 0) { banner -= dt; return; }
        hours += dt / HOUR;
        if (hours >= 8) {
          banner = 1.8; items.length = 0; night++; hours = 0; speed *= 1.15;
          g.score = (night - 1) * 8;
          return;
        }
        g.score = Math.floor((night - 1) * 8 + hours);
        spawn -= dt;
        if (spawn <= 0) { addItem(); spawn = Math.max(0.4, 1.3 - night * 0.12 - hours * 0.03) * _rand(0.7, 1.3); }
        for (let i = items.length - 1; i >= 0; i--) {
          const it = items[i];
          it.x += it.vx * dt; it.y += it.vy * dt;
          if (it.sheep) { if (it.x > W + 30 * s) items.splice(i, 1); continue; }
          if (Math.hypot(it.x - cx, it.y - cy) < BR + 8 * s) {
            items.splice(i, 1);
            lives--; wake = 1;
            pops.push({ x: cx, y: cy - BR * 1.6, txt: '!', c: COLORS.manic, t: 0.8 });
            if (lives <= 0) g.over = true;
          }
        }
      },
      down(x, y) {
        let best = -1, bd = HIT;
        items.forEach((it, i) => { const d = Math.hypot(it.x - x, it.y - y); if (d < bd) { bd = d; best = i; } });
        if (best < 0) return;
        const it = items.splice(best, 1)[0];
        if (it.sheep) { hours = Math.min(7.99, hours + 0.5); pops.push({ x: it.x, y: it.y, txt: '+½', c: '#ffd43b', t: 0.8 }); }
        else pops.push({ x: it.x, y: it.y, txt: '✓', c: COLORS.stable, t: 0.6 });
      },
      draw(ctx) {
        const sky = ctx.createLinearGradient(0, 0, 0, H);
        sky.addColorStop(0, '#0d1030'); sky.addColorStop(1, BG);
        ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
        stars.forEach(st => {
          ctx.fillStyle = 'rgba(255,255,255,' + (0.35 + 0.35 * Math.sin(t * 1.5 + st[2])) + ')';
          ctx.fillRect(st[0], st[1], 2, 2);
        });
        // The moon fills its ring as the night's 8 hours go by.
        const mx = W - 44 * s, my = 46 * s;
        ctx.fillStyle = '#ffe9a8';
        ctx.beginPath(); ctx.arc(mx, my, 18 * s, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#0d1030';
        ctx.beginPath(); ctx.arc(mx + 8 * s, my - 5 * s, 15 * s, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.15)'; ctx.lineWidth = 4 * s;
        ctx.beginPath(); ctx.arc(mx, my, 26 * s, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = '#ffd43b';
        ctx.beginPath(); ctx.arc(mx, my, 26 * s, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, hours / 8)); ctx.stroke();
        for (let i = 0; i < lives; i++) _bear(ctx, 'stable', 18 * s + i * 24 * s, 20 * s, 20 * s);
        _text(ctx, _t('night', 'Night {n}', { n: night }), 12 * s, 46 * s, 13 * s, '#bdb6d6', 'left');
        ctx.fillStyle = 'rgba(132,94,247,0.18)';
        ctx.beginPath(); ctx.arc(cx, cy, BR * 1.9, 0, Math.PI * 2); ctx.fill();
        _bear(ctx, wake > 0 ? 'elevated' : 'stable', cx + (wake > 0 ? Math.sin(t * 50) * 3 * s : 0), cy, BR * 2.2);
        if (wake <= 0) _emoji(ctx, '💤', cx + BR * 1.1, cy - BR * 1.1 - Math.sin(t * 2) * 5 * s, 24 * s);
        items.forEach(it => {
          if (!it.sheep) {
            ctx.fillStyle = 'rgba(255,68,68,0.2)';
            ctx.beginPath(); ctx.arc(it.x, it.y, 20 * s, 0, Math.PI * 2); ctx.fill();
          }
          _emoji(ctx, it.ch, it.x, it.y, 30 * s);
        });
        pops.forEach(p => { ctx.globalAlpha = Math.max(0, p.t / 0.8); _text(ctx, p.txt, p.x, p.y, 20 * s, p.c); ctx.globalAlpha = 1; });
        if (banner > 0) _text(ctx, _t('nightDone', 'Night {n} slept 🌙', { n: night - 1 }), W / 2, H * 0.28, 20 * s, '#ffd43b');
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
    { id: 'balance', mood: 'stable',  make: _balance, name: () => _t('balance', 'Stay Stable'), how: () => _t('balanceHow', 'Hold to lift, let go to sink. Life pushes you up and down: keep the bear in the green as long as you can. 💊 and 😴 calm things down.') },
    { id: 'missing', mood: 'low',     make: _missing, name: () => _t('missing', "What's Missing?"), how: () => _t('missingHow', "Remember the self-care things, then spot the one that's gone. One more each round.") },
    { id: 'sleep',  mood: 'stable',   make: _sleep,  name: () => _t('sleep', 'Sleep Guard'), how: () => _t('sleepHow', 'Tap the things that keep the bear awake before they reach it. Sleep 8 hours to finish the night. Tap 🐑 for a bonus.') },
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
  const REST_MS = 30 * 60 * 1000;
  let play = { secs: 0, at: 0, warned: 0 }, savedSecs = 0;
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

  /** Minutes played towards the break, for the cards. */
  function _mins() { return Math.max(1, Math.round(play.secs / 60)); }

  /**
   * Show a card over the board, or hide it (no `kind`).
   * ready / paused / over: the game's own. intro / late / rest: shown on
   * opening, before the game's ready card. break: every LIMIT of play.
   */
  function _card(kind) {
    if (!kind) { card.style.display = 'none'; bottomEl.style.visibility = ''; return; }
    card.style.display = '';
    bottomEl.style.visibility = (kind === 'intro' || kind === 'late' || kind === 'rest' || kind === 'break') ? 'hidden' : '';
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
        <p class="bba-note">${_t('introBreak', "After 10 minutes, or late at night, we'll suggest a break.")}</p>
        <button type="button" class="bba-btn bba-go" data-act="ready">${_t('introGo', "▶ Let's start")}</button>
        <label class="bba-tick"><input type="checkbox" id="bbaIntroOff"> ${_t('introHide', "Don't show this again")}</label>`;
    } else if (kind === 'late') {
      html = `<img src="images/moods/sm/low.png" alt=""><h2>${_t('lateTitle', "🌙 It's late")}</h2>
        <p>${_t('lateBody', 'Screens late at night can make it harder to sleep, and good sleep helps keep your mood steady. How about winding down instead?')}</p>
        ${back}<div class="bba-links"><button type="button" class="bba-btn bba-link" data-act="ready">${_t('playAnyway', 'Start anyway')}</button></div>`;
    } else if (kind === 'rest' || kind === 'break') {
      const body = kind === 'rest'
        ? _t('restBody', "You've spent {n} minutes on these in the last half hour. How about a break first?", { n: _mins() })
        : _t('breakBody', "You've been at it for {n} minutes. Stretch, have a drink of water or rest your eyes for a while.", { n: _mins() });
      html = `<img src="images/moods/sm/stable.png" alt=""><h2>${_t('breakTitle', '☕ Time for a break')}</h2><p>${body}</p>
        ${back}<div class="bba-links"><button type="button" class="bba-btn bba-link" data-act="${kind === 'rest' ? 'ready' : 'play'}">${kind === 'rest' ? _t('playAnyway', 'Start anyway') : _t('resume', '▶ Carry on')}</button></div>`;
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
    if (state === 'ready' && game.start) game.start();
    state = 'playing';
    _card(null);
  }

  function _finish() {
    state = 'over';
    _savePlay();
    _card('over');
  }

  /** Load the play time, forgetting it after REST_MS without play. */
  function _loadPlay() {
    const p = _load().play;
    play = (p && Date.now() - (p.at || 0) < REST_MS)
      ? { secs: +p.secs || 0, at: +p.at || 0, warned: +p.warned || 0 }
      : { secs: 0, at: 0, warned: 0 };
    savedSecs = play.secs;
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
      play.secs += dt;
      play.at = Date.now();
      if (game.over) _finish();
      else if (play.secs >= (play.warned + 1) * LIMIT) {
        play.warned = Math.floor(play.secs / LIMIT);
        _savePlay();
        state = 'break';
        _card('break');
      } else if (play.secs - savedSecs >= 5) _savePlay();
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
    // The game behind a break card starts over, so its card becomes the
    // opening one (Play anyway leads to the new game's ready card).
    if (state === 'notice' || state === 'break') {
      _size(); game = def.make(W, H); shown = -1; _score();
      if (state === 'break') { state = 'notice'; _card('rest'); }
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
    const notice = _late() ? 'late' : play.secs >= LIMIT ? 'rest' : _load().intro !== 'off' ? 'intro' : null;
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
