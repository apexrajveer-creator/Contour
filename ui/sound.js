// Contour · the Sound drawer (per stem: presets, Level, Space, Warmth, Clarity, Punch, Width, Level out)
// and recording in Studio. Everything is heard live through ui/fx-worklet.js, which mirrors the engine's
// renderer, so exports sound exactly like the preview.
'use strict';
(() => {
  const NEUTRAL = { warmth: 0, clarity: 0, punch: 0, width: 0.5, space: 0, gate: -90, lowcut: 0, eq_low: 0, eq_mid: 0, eq_mid_f: 1000, eq_high: 0, deess: 0,
    comp: 0, comp_ratio: 4, comp_attack: 10, comp_release: 120, comp_makeup: 0, drive: 0, chorus: 0, delay_ms: 0, delay_fb: 0.35, delay_mix: 0.25, delay_pong: 0, filter: 0, phaser: 0, flanger: 0, tremolo: 0, trem_hz: 4, autopan: 0, crush: 0, wobble: 0 };
  // Presets: each a whole, well-defined sound (everything not listed goes back to neutral).
  const PRESETS = {
    vocal: {
      Clean: { warmth: 0.15, clarity: 0.35, punch: 0.2, space: 0.12, lowcut: 80, deess: 0.3, comp: -20, comp_ratio: 3, comp_makeup: 3 },
      Pop: { warmth: 0.1, clarity: 0.5, lowcut: 100, eq_mid: -2, eq_mid_f: 350, eq_high: 3, deess: 0.45, comp: -22, comp_ratio: 4, comp_attack: 8, comp_makeup: 5, drive: 0.08, space: 0.3, delay_ms: 420, delay_fb: 0.3, delay_mix: 0.15 },
      Bollywood: { warmth: 0.15, clarity: 0.4, lowcut: 100, eq_low: -2, eq_mid: -2.5, eq_mid_f: 350, eq_high: 3, deess: 0.45, comp: -22, comp_ratio: 4, comp_attack: 8, comp_makeup: 5, drive: 0.08, space: 0.4, delay_ms: 500, delay_fb: 0.3, delay_mix: 0.18 },
      Ballad: { warmth: 0.25, clarity: 0.3, lowcut: 90, eq_mid: -2, eq_mid_f: 350, eq_high: 2, deess: 0.4, comp: -20, comp_ratio: 3, comp_makeup: 4, space: 0.55, delay_ms: 600, delay_fb: 0.35, delay_mix: 0.22 },
      Radio: { warmth: 0.1, clarity: 0.6, punch: 0.4, width: 0.4, space: 0.06, lowcut: 140, eq_mid: 3, eq_mid_f: 2500, comp: -26, comp_ratio: 6, comp_makeup: 6, drive: 0.15, deess: 0.4 },
      Rap: { warmth: 0.1, clarity: 0.55, lowcut: 110, eq_mid: 2, eq_mid_f: 3000, deess: 0.5, comp: -26, comp_ratio: 6, comp_attack: 5, comp_release: 90, comp_makeup: 7, drive: 0.12, space: 0.08 },
      Dreamy: { warmth: 0.25, clarity: 0.3, punch: 0.2, width: 0.7, space: 0.55, lowcut: 90, chorus: 0.45, delay_ms: 360, delay_fb: 0.4, delay_mix: 0.22, deess: 0.3 },
      Sufi: { warmth: 0.25, clarity: 0.25, lowcut: 80, eq_high: 2, comp: -18, comp_ratio: 2.5, comp_release: 200, comp_makeup: 3, space: 0.5, delay_ms: 520, delay_fb: 0.25, delay_mix: 0.15 },
      Stadium: { warmth: 0.2, clarity: 0.45, punch: 0.4, width: 0.6, space: 0.4, lowcut: 100, comp: -22, comp_ratio: 4, comp_makeup: 4, delay_ms: 280, delay_fb: 0.35, delay_mix: 0.18, deess: 0.3 },
      Doubled: { clarity: 0.35, lowcut: 100, comp: -20, comp_ratio: 3, comp_makeup: 3, chorus: 0.4, width: 0.7, space: 0.25 },
      'Lo-fi': { warmth: 0.5, clarity: -0.6, punch: 0.5, width: 0.3, space: 0.15, lowcut: 200, eq_high: -6, drive: 0.45 },
      Telephone: { lowcut: 400, eq_mid: 6, eq_mid_f: 1500, eq_high: -12, drive: 0.35, comp: -24, comp_ratio: 6, comp_makeup: 6, width: 0 },
    },
    drums: {
      Tight: { warmth: 0.1, clarity: 0.3, punch: 0.7, space: 0.03 },
      Punchy: { lowcut: 30, eq_low: 2, eq_mid: -2, eq_mid_f: 400, comp: -22, comp_ratio: 4, comp_attack: 20, comp_release: 120, comp_makeup: 5, clarity: 0.3 },
      'Big room': { warmth: 0.3, clarity: 0.2, punch: 0.5, width: 0.7, space: 0.4 },
      Crushed: { comp: -34, comp_ratio: 10, comp_attack: 2, comp_release: 80, comp_makeup: 10, drive: 0.4, clarity: 0.2 },
      Vintage: { warmth: 0.45, clarity: -0.4, punch: 0.4, width: 0.4, space: 0.1 },
      'Lo-fi': { warmth: 0.4, clarity: -0.7, eq_high: -8, lowcut: 60, drive: 0.35, width: 0.3 },
    },
    bass: {
      Warm: { warmth: 0.5, clarity: -0.2, punch: 0.3, width: 0.35 },
      Deep: { warmth: 0.8, clarity: -0.3, punch: 0.4, width: 0.3 },
      Tight: { lowcut: 35, eq_mid: -2, eq_mid_f: 250, comp: -22, comp_ratio: 5, comp_attack: 10, comp_makeup: 5, width: 0.2 },
      Gritty: { warmth: 0.3, clarity: 0.5, punch: 0.8, width: 0.4, drive: 0.3 },
      Sub: { warmth: 0.6, eq_low: 4, eq_high: -6, clarity: -0.4, width: 0 },
    },
    music: {
      Open: { warmth: 0.1, clarity: 0.3, punch: 0.15, width: 0.65, space: 0.1 },
      Soft: { warmth: 0.25, clarity: -0.35, punch: 0.1, space: 0.15 },
      Wide: { warmth: 0.1, clarity: 0.15, punch: 0.1, width: 0.9, space: 0.12 },
      Bright: { clarity: 0.4, eq_high: 3, lowcut: 30 },
      'Under vocals': { eq_mid: -3, eq_mid_f: 2500, clarity: -0.15, width: 0.65 },
      'Lo-fi': { warmth: 0.4, clarity: -0.6, eq_high: -6, drive: 0.25, width: 0.4 },
    },
  };
  // Effects: creative sounds offered on every kind of stem, after its own presets.
  const FX_PRESETS = {
    Underwater: { filter: -0.72, wobble: 0.3, space: 0.3 },
    Vinyl: { crush: 0.14, wobble: 0.4, lowcut: 60, eq_high: -4, drive: 0.15 },
    '8-bit': { crush: 0.7 },
    Swirl: { phaser: 0.7, width: 0.65 },
    Jet: { flanger: 0.75 },
    Pulse: { tremolo: 0.85, trem_hz: 8 },
    Spin: { autopan: 0.9, trem_hz: 0.5 },
    'Ping-pong': { delay_ms: 380, delay_fb: 0.5, delay_mix: 0.35, delay_pong: 1 },
    'Thin radio': { filter: 0.55, drive: 0.3, crush: 0.1, width: 0.2 },
  };
  for (const kind of Object.keys(PRESETS)) Object.assign(PRESETS[kind], FX_PRESETS);
  const PRESET_INFO = {
    Underwater: 'Muffled and drifting, as if heard through water', Vinyl: 'Crackle-free old record: soft top, slow wobble',
    '8-bit': 'Crunchy, like an old games console', Swirl: 'A slow, sweeping phaser', Jet: 'A flanger’s whoosh',
    Pulse: 'The volume throbs in time', Spin: 'Drifts from ear to ear', 'Ping-pong': 'Echoes that bounce left and right',
    'Thin radio': 'Small, bright and gritty, like a pocket radio',
    Clean: 'Natural and clear: tidied low end, gentle compression, a touch of room', Pop: 'Bright, upfront and polished, with a tempo echo',
    Bollywood: 'Bright, smooth and upfront, with a lush reverb and echo', Ballad: 'Soft and intimate, in a big gentle space',
    Radio: 'Forward, punchy and present: cuts through any mix', Rap: 'Tight, dry and upfront, every word clear',
    Dreamy: 'Wide and shimmering, floating in echo and reverb', Sufi: 'Warm and natural, room for long notes and ornaments',
    Stadium: 'Big and confident, with a slap echo', Doubled: 'A thicker, wider voice, like a double-tracked take',
    'Lo-fi': 'Dusty, warm and gritty', Telephone: 'Thin and boxy, like a phone call',
    Tight: 'Controlled hits, no ring', Punchy: 'Forward kick and snare', 'Big room': 'Drums in a large space',
    Crushed: 'Squashed, aggressive and loud', Vintage: 'Warm and soft, like an old record',
    Warm: 'Round and full', Deep: 'Heavy, sub-weighted low end', Gritty: 'Bitey and distorted', Sub: 'Pure low end, mono and dark',
    Open: 'Airy and spacious', Soft: 'Gentle, darker, laid back', Wide: 'Spread wide around the vocal', Bright: 'More sparkle and detail',
    'Under vocals': 'Makes room for the singer in the middle',
  };

  const kindOf = t => (isVocal?.(t) || /^take|^rec_/.test(t.id) ? 'vocal' : t.id === 'drums' ? 'drums' : t.id === 'bass' ? 'bass' : 'music');
  const sendOf = space => Math.pow(Math.max(0, Math.min(1, space)), 1.5);
  const dB = v => (v <= 0.0005 ? -Infinity : 20 * Math.log10(v));

  /** Apply Sound settings to a stem: heard at once. `commit` records an undo step. */
  function setFx(t, patch, commit = true) {
    Object.assign(t.fx, patch);
    t.fxNode?.port.postMessage(t.fx);
    if (t.send && S.ctx) t.send.gain.setTargetAtTime(sendOf(t.fx.space), S.ctx.currentTime, 0.02);
    if (commit) ContourProduct.changed();
  }
  const same = (a, b) => Object.keys(NEUTRAL).every(k => Math.abs((a[k] ?? NEUTRAL[k]) - (b[k] ?? NEUTRAL[k])) < 1e-3);

  // Every control: slider range in its own units, how to show the value, and a hint.
  const pctC = (label, hint) => ({ label, hint, min: 0, max: 100, step: 1, val: r => r / 100, raw: v => Math.round(v * 100), fmt: v => `${Math.round(v * 100)}%` });
  const dbC = (label, hint) => ({ label, hint, min: -12, max: 12, step: 0.5, val: r => r, raw: v => v, fmt: v => (Math.abs(v) < 0.05 ? '0 dB' : `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(1)} dB`) });
  const C = {
    lowcut: { label: 'Low cut', hint: 'Removes rumble and boom below this frequency', min: 0, max: 400, step: 5, val: r => r, raw: v => v, fmt: v => (v < 1 ? 'Off' : `${Math.round(v)} Hz`) },
    eq_low: dbC('Low', 'Bass shelf at 120 Hz'),
    eq_mid: dbC('Mid', 'A bell at the Mid frequency: cut to clear mud, boost to bring forward'),
    eq_mid_f: { label: 'Mid freq', hint: 'Where the Mid band sits', min: 0, max: 100, step: 1, val: r => Math.round(200 * Math.pow(30, r / 100)), raw: v => Math.round((100 * Math.log(v / 200)) / Math.log(30)), fmt: v => (v >= 1000 ? `${(v / 1000).toFixed(1)} kHz` : `${v} Hz`) },
    eq_high: dbC('High', 'Treble shelf at 6 kHz'),
    warmth: pctC('Warmth', 'Body in the low end'),
    clarity: { label: 'Clarity', hint: 'Brighter to the right, softer to the left', min: -100, max: 100, step: 1, val: r => r / 100, raw: v => Math.round(v * 100), fmt: v => signed(v) },
    punch: pctC('Punch', 'Evens out and tightens the hits (a one-knob compressor)'),
    comp: { label: 'Compressor', hint: 'Threshold: sound above this level is turned down', min: -60, max: 0, step: 1, val: r => r, raw: v => v, fmt: v => (v > -0.01 ? 'Off' : `${v} dB`) },
    comp_ratio: { label: 'Ratio', hint: 'How firmly the compressor turns loud parts down', min: 1, max: 20, step: 0.5, val: r => r, raw: v => v, fmt: v => `${v}:1` },
    comp_attack: { label: 'Attack', hint: 'How fast the compressor reacts', min: 0.5, max: 80, step: 0.5, val: r => r, raw: v => v, fmt: v => `${v} ms` },
    comp_release: { label: 'Release', hint: 'How fast it lets go', min: 20, max: 800, step: 5, val: r => r, raw: v => v, fmt: v => `${v} ms` },
    comp_makeup: { label: 'Make-up', hint: 'Gain added back after compressing', min: 0, max: 18, step: 0.5, val: r => r, raw: v => v, fmt: v => `+${v.toFixed(1)} dB` },
    gate: { label: 'Gate', hint: 'Silences everything quieter than this (breaths, hiss, room)', min: -90, max: -20, step: 1, val: r => r, raw: v => v, fmt: v => (v <= -89 ? 'Off' : `${v} dB`) },
    deess: pctC('De-ess', 'Softens sharp “s” and “t” sounds'),
    drive: pctC('Drive', 'Warm saturation, from subtle to gritty'),
    chorus: pctC('Chorus', 'A doubled, shimmering voice'),
    width: { label: 'Width', hint: '50 = as recorded; left narrows, right widens', min: 0, max: 100, step: 1, val: r => r / 100, raw: v => Math.round(v * 100), fmt: v => width(v) },
    space: pctC('Space', 'Reverb: how much room around the sound'),
    delay_ms: { label: 'Echo', hint: 'Echo time (Off at zero)', min: 0, max: 800, step: 10, val: r => r, raw: v => v, fmt: v => (v < 1 ? 'Off' : `${v} ms`) },
    delay_fb: { label: 'Feedback', hint: 'How many times the echo repeats', min: 0, max: 90, step: 1, val: r => r / 100, raw: v => Math.round(v * 100), fmt: v => `${Math.round(v * 100)}%` },
    delay_mix: pctC('Echo mix', 'How loud the echo is'),
    delay_pong: { label: 'Ping-pong', hint: 'The echo bounces between left and right', min: 0, max: 1, step: 1, val: r => r, raw: v => (v > 0.5 ? 1 : 0), fmt: v => (v > 0.5 ? 'On' : 'Off') },
    filter: { label: 'Filter', hint: 'Left muffles (low-pass), right thins (high-pass), centre is off: the DJ filter', min: -100, max: 100, step: 1, val: r => r / 100, raw: v => Math.round(v * 100), fmt: v => (Math.abs(v) < 0.01 ? 'Off' : v < 0 ? `Muffle ${Math.round(-v * 100)}` : `Thin ${Math.round(v * 100)}`) },
    phaser: pctC('Phaser', 'A slow, swirling sweep'),
    flanger: pctC('Flanger', 'A metallic jet-plane whoosh'),
    tremolo: pctC('Tremolo', 'The volume pulses at the Rate below'),
    autopan: pctC('Auto-pan', 'The sound drifts between left and right at the Rate below'),
    trem_hz: { label: 'Rate', hint: 'How fast Tremolo and Auto-pan move', min: 0, max: 100, step: 1, val: r => Math.round(0.1 * Math.pow(160, r / 100) * 100) / 100, raw: v => Math.round((100 * Math.log(Math.max(0.1, v) / 0.1)) / Math.log(160)), fmt: v => `${v < 10 ? v.toFixed(2) : v.toFixed(1)} Hz` },
    crush: pctC('Crush', 'Lo-fi grit: fewer bits and a lower sample rate'),
    wobble: pctC('Wobble', 'Tape drift: the pitch wavers like a worn cassette'),
  };
  const TABS = [['Tone', ['lowcut', 'eq_low', 'eq_mid', 'eq_mid_f', 'eq_high', 'warmth', 'clarity']], ['Dynamics', ['punch', 'comp', 'comp_ratio', 'comp_attack', 'comp_release', 'comp_makeup', 'gate', 'deess']],
    ['Character', ['drive', 'chorus', 'width']], ['Effects', ['filter', 'phaser', 'flanger', 'crush', 'wobble', 'tremolo', 'autopan', 'trem_hz']], ['Space', ['space', 'delay_ms', 'delay_fb', 'delay_mix', 'delay_pong']]];
  const active = (fx, keys) => keys.some(k => Math.abs((fx[k] ?? NEUTRAL[k]) - NEUTRAL[k]) > 1e-3);
  let lastTab = 'Tone';

  function drawer(t) {
    t.fx = { ...NEUTRAL, ...t.fx }; // older projects: every new control starts neutral
    const el = document.createElement('div');
    el.className = 'fx-drawer';
    el.id = `fx-${t.id}`;
    el.setAttribute('role', 'region');
    el.setAttribute('aria-label', `${t.label} sound`);
    el.style.setProperty('--c', t.color);
    const presets = PRESETS[kindOf(t)];
    const row = (key, label, min, max, val, fmt, hint) => `<label class="fx-row" title="${hint}"><span>${label}</span><input type="range" data-k="${key}" min="${min}" max="${max}" value="${val}" step="1"><output>${fmt}</output></label>`;
    const lvl = Math.max(-24, Math.min(12, dB(t.vol)));
    el.innerHTML = `
      <div class="fx-presets${t.fxMore ? ' more' : ''}">${Object.keys(presets).map((n, i) => `<button type="button" class="chip${same(t.fx, { ...NEUTRAL, ...presets[n] }) ? ' on' : ''}${i >= 5 ? ' extra' : ''}" data-p="${n}" title="${PRESET_INFO[n] || n}">${n}</button>`).join('')}${Object.keys(presets).length > 5 ? `<button type="button" class="chip fx-more" aria-expanded="${!!t.fxMore}">${t.fxMore ? 'Fewer' : `More (${Object.keys(presets).length - 5})`}</button>` : ''}</div>
      <div class="fx-grid">
        <div class="fx-level">${row('level', 'Level', -24, 12, Math.round(lvl * 2) / 2, fmtDb(lvl), 'Volume of this stem, up to +12 dB')}<div class="fx-meter" aria-hidden="true"><i></i><b></b></div></div>
      </div>
      <div class="fx-tabs" role="tablist" aria-label="Sound controls">${TABS.map(([name, keys]) => `<button type="button" role="tab" class="fx-tab${name === lastTab ? ' on' : ''}${active(t.fx, keys) ? ' live' : ''}" data-tab="${name}" aria-selected="${name === lastTab}">${name}<i aria-hidden="true"></i></button>`).join('')}</div>
      ${TABS.map(([name, keys]) => `<div class="fx-grid fx-panel" role="tabpanel" data-panel="${name}"${name === lastTab ? '' : ' hidden'}>${keys.map(k => { const c = C[k]; return `<label class="fx-row" title="${c.hint}"><span>${c.label}</span><input type="range" data-k="${k}" min="${c.min}" max="${c.max}" step="${c.step}" value="${c.raw(t.fx[k])}"><output>${c.fmt(t.fx[k])}</output></label>`; }).join('')}</div>`).join('')}
      <div class="fx-actions">
        <button type="button" class="ghost fx-level-out" title="Even out loud and quiet parts so the whole stem sits at one volume">Level out</button>
        <button type="button" class="ghost fx-sync" ${syncable(t) ? 'title="Pull this lane\'s hits onto the song\'s beat"' : 'disabled title="Separated stems are already in time with the song"'}>Sync to beat</button>
        ${t.modified ? '<button type="button" class="ghost fx-restore" title="Undo Level out and Sync to beat">Restore original</button>' : ''}
        <button type="button" class="ghost fx-reset" title="Every knob back to neutral">Reset</button>
      </div>`;
    const sliders = el.querySelectorAll('input[type=range]');
    sliders.forEach(s => {
      // the double-click reset target; setting it would also move an untouched slider, so restore the value
      const v = s.value;
      s.defaultValue = s.dataset.k === 'level' ? 0 : C[s.dataset.k].raw(NEUTRAL[s.dataset.k]);
      s.value = v;
      s.addEventListener('input', () => {
        const v = +s.value, out = s.nextElementSibling;
        if (s.dataset.k === 'level') {
          t.vol = v <= -24 ? 0 : Math.pow(10, v / 20);
          out.textContent = fmtDb(v <= -24 ? -Infinity : v);
          applyMix?.();
          const lane = t.lane?.querySelector('.vol'); if (lane) lane.value = Math.round(t.vol * 100);
        } else {
          const c = C[s.dataset.k], val = c.val(v);
          setFx(t, { [s.dataset.k]: val }, false);
          out.textContent = c.fmt(val);
          dots();
        }
        markPresets();
      });
      s.addEventListener('change', () => ContourProduct.changed());
    });
    const markPresets = () => el.querySelectorAll('.chip[data-p]').forEach(c => c.classList.toggle('on', same(t.fx, { ...NEUTRAL, ...presets[c.dataset.p] })));
    el.querySelector('.fx-more')?.addEventListener('click', e => { t.fxMore = !t.fxMore; el.querySelector('.fx-presets').classList.toggle('more', t.fxMore); e.currentTarget.textContent = t.fxMore ? 'Fewer' : `More (${Object.keys(presets).length - 5})`; e.currentTarget.setAttribute('aria-expanded', String(t.fxMore)); });
    const sync = () => { sliders.forEach(s => {
      if (s.dataset.k === 'level') return;
      const c = C[s.dataset.k], v = t.fx[s.dataset.k] ?? NEUTRAL[s.dataset.k];
      s.value = c.raw(v);
      s.nextElementSibling.textContent = c.fmt(v);
    }); dots(); };
    // which tabs have something switched on
    const dots = () => el.querySelectorAll('.fx-tab').forEach(b => b.classList.toggle('live', active(t.fx, TABS.find(x => x[0] === b.dataset.tab)[1])));
    el.querySelectorAll('.fx-tab').forEach(b => b.addEventListener('click', () => {
      lastTab = b.dataset.tab;
      el.querySelectorAll('.fx-tab').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-selected', String(x === b)); });
      el.querySelectorAll('.fx-panel').forEach(pn => (pn.hidden = pn.dataset.panel !== lastTab));
    }));
    // "In time with the song": set the echo time or the tremolo / auto-pan rate from the song's tempo
    const inTime = (panel, label, key, notes, toValue) => {
      const host = el.querySelector(`.fx-panel[data-panel="${panel}"]`); if (!host || !window.ContourGrid) return;
      const rowEl = document.createElement('div'); rowEl.className = 'fx-sync-row'; rowEl.title = 'Uses the song’s detected tempo';
      rowEl.innerHTML = `<span>${label}</span>` + notes.map(([name]) => `<button type="button" class="chip" data-n="${name}">${name}</button>`).join('');
      rowEl.querySelectorAll('button').forEach(b => b.addEventListener('click', async () => {
        const g = await ContourGrid.ensure(); if (!g) return;
        const mult = notes.find(([name]) => name === b.dataset.n)[1];
        setFx(t, { [key]: toValue(g.bpm, mult), ...(key === 'delay_ms' && (t.fx.delay_mix ?? 0) < 0.01 ? { delay_mix: 0.25 } : {}) });
        sync(); markPresets();
        status?.(`${label}: ${b.dataset.n} note at ${Math.round(g.bpm)} BPM`);
      }));
      host.append(rowEl);
    };
    inTime('Space', 'Echo in time', 'delay_ms', [['1/4', 1], ['1/8', 0.5], ['1/8 dotted', 0.75], ['1/16', 0.25]], (bpm, m) => Math.min(1000, Math.round((60000 / bpm) * m * 10) / 10));
    inTime('Effects', 'Rate in time', 'trem_hz', [['Bar', 0.25], ['1/4', 1], ['1/8', 2], ['1/16', 4]], (bpm, m) => Math.round((bpm / 60) * m * 100) / 100);
    // presets: hover to hear, click to keep
    let before = null;
    el.querySelectorAll('.chip[data-p]').forEach(c => {
      c.addEventListener('mouseenter', () => { before = { ...t.fx }; setFx(t, { ...NEUTRAL, ...presets[c.dataset.p] }, false); sync(); });
      c.addEventListener('mouseleave', () => { if (before) { setFx(t, before, false); sync(); before = null; markPresets(); } });
      c.addEventListener('click', () => { before = null; setFx(t, { ...NEUTRAL, ...presets[c.dataset.p] }); sync(); markPresets(); status?.(`${t.label}: ${c.dataset.p}`); });
    });
    // a hover preview must never outlive the drawer (closing, or a redraw, restores your real settings)
    el._restore = () => { if (before) { setFx(t, before, false); before = null; } };
    el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); el._toggle?.(); } });
    el.querySelector('.fx-reset').onclick = () => { setFx(t, { ...NEUTRAL }); sync(); markPresets(); };
    el.querySelector('.fx-level-out').onclick = e => audioAction(t, e.currentTarget, 'level');
    el.querySelector('.fx-sync').onclick = e => audioAction(t, e.currentTarget, 'sync');
    el.querySelector('.fx-restore')?.addEventListener('click', e => audioAction(t, e.currentTarget, 'restore'));
    // a live meter for the stem, with the sweet spot shaded
    const bar = el.querySelector('.fx-meter i'), peak = el.querySelector('.fx-meter b');
    let hold = 0;
    const tick = () => {
      if (!el.isConnected) return;
      const lvl = t.level || 0, d = lvl > 0 ? 20 * Math.log10(lvl) : -60, x = Math.max(0, Math.min(1, (d + 48) / 48));
      bar.style.transform = `scaleX(${x.toFixed(3)})`;
      bar.classList.toggle('hot', d > -3);
      hold = Math.max(x, hold - 0.006);
      peak.style.transform = `translateX(${(hold * 100).toFixed(1)}%)`;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return el;
  }
  const pct = v => `${Math.round(v * 100)}%`;
  const signed = v => (Math.abs(v) < 0.005 ? '0' : `${v > 0 ? '+' : '−'}${Math.round(Math.abs(v) * 100)}`);
  const width = v => (Math.abs(v - 0.5) < 0.005 ? 'as is' : `${Math.round(v * 200)}%`);
  const fmtDb = v => (v === -Infinity ? '−∞' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)} dB`);

  /** Recordings, added audio and takes can be synced; separated stems are already in time. */
  const syncable = t => /^(rec_|lane_|take)/.test(t.id);
  /** Level out, Sync to beat, Restore original: rendered by the engine, so preview, waveform and export agree. */
  async function audioAction(t, btn, kind) {
    if (S.busy || btn.disabled) return;
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = { level: 'Levelling…', sync: 'Syncing…', restore: 'Restoring…' }[kind];
    try {
      const res = await invoke(kind === 'level' ? 'level_stem' : kind === 'sync' ? 'sync_stem' : 'restore_stem', { id: t.id });
      const info = res.stem || res;
      if (kind === 'sync' && !res.moved) { status?.(`${t.label} is already on the beat`); return; }
      const buf = await fetchBuffer(t, () => true);
      if (buf) { t.buffer = buf; t.peaks = info.peaks; t.hires = null; scheduleAnalysis?.(t); }
      t.modified = kind !== 'restore';
      S.mode === 'studio' ? renderStudio() : renderSimple();
      renderAll?.(); if (S.playing) restart();
      ContourProduct.audioChanged?.();
      status?.(kind === 'level' ? `${t.label} levelled out` : kind === 'sync' ? `${t.label}: ${res.moved} hit${res.moved === 1 ? '' : 's'} moved onto the beat` : `${t.label} restored`);
    } catch (e) { toast(String(e)); } finally { if (btn.isConnected) { btn.disabled = false; btn.textContent = label; } }
  }
  const levelOut = (t, btn) => audioAction(t, btn, 'level');

  // ── opening and closing: in place (nothing else redraws), interruptible, latest intent wins ──
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  function slide(el, open, done) {
    const now = el.getBoundingClientRect().height; // where it is right now, even mid-animation
    const running = !!el._anim;
    el._anim?.cancel();
    el._anim = null;
    if (reduced()) { el.style.height = ''; el.style.overflow = ''; if (!open) done?.(); return; }
    el.style.height = '';
    const full = el.getBoundingClientRect().height;
    const cs = getComputedStyle(el), pt = parseFloat(cs.paddingTop), pb = parseFloat(cs.paddingBottom), bw = parseFloat(cs.borderBottomWidth);
    const from = running ? now : open ? 0 : full, to = open ? full : 0;
    // padding and border shrink with the height, so the drawer truly reaches zero
    const frame = (h, o) => { const k = full > 0 ? Math.min(1, h / full) : 0; return { height: `${h}px`, paddingTop: `${pt * k}px`, paddingBottom: `${pb * k}px`, borderBottomWidth: `${bw * k}px`, opacity: o }; };
    const ms = Math.round(160 + 120 * Math.min(1, Math.abs(to - from) / 260)); // shorter trips take less time
    el.style.overflow = 'hidden';
    const a = el.animate([frame(from, running ? 1 : open ? 0 : 1), frame(to, open ? 1 : 0)],
      { duration: ms, easing: open ? 'cubic-bezier(.16,1,.3,1)' : 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' });
    el._anim = a;
    a.onfinish = () => {
      if (el._anim !== a) return;
      el._anim = null;
      a.cancel(); // drop the fill: the drawer goes back to its natural height
      el.style.overflow = '';
      if (open) el.scrollIntoView({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' });
      else done?.();
    };
  }
  function toggleDrawer(t, host, btn) {
    t.fxOpen = !t.fxOpen;
    btn.setAttribute('aria-expanded', String(t.fxOpen));
    let el = host.nextElementSibling?.classList?.contains('fx-drawer') ? host.nextElementSibling : null;
    if (t.fxOpen) {
      if (!el) { el = drawer(t); el._toggle = () => toggleDrawer(t, host, btn); host.after(el); }
      el.inert = false;
      slide(el, true);
    } else if (el) {
      el._restore?.();
      el.inert = true; // no focus or clicks inside a closing drawer
      if (el.contains(document.activeElement)) btn.focus();
      slide(el, false, () => { if (!t.fxOpen) el.remove(); });
    }
  }

  // ── drawers in Studio lanes and Simple rows ──
  const fxButton = t => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'fx-btn'; b.setAttribute('aria-expanded', String(!!t.fxOpen));
    b.title = 'Sound: level, space, warmth, clarity, punch, width'; b.setAttribute('aria-label', `${t.label} sound`);
    b.innerHTML = window.ContourIcons?.svg('chevron') || '<svg viewBox="0 0 12 12" width="10" height="10"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    b.setAttribute('aria-controls', `fx-${t.id}`);
    b.addEventListener('pointerdown', e => e.stopPropagation()); // never starts a lane drag
    b.onclick = e => { e.stopPropagation(); toggleDrawer(t, b.closest('.lane, .result'), b); };
    return b;
  };
  if (typeof window.renderStudio === 'function') {
    const raw = window.renderStudio;
    window.renderStudio = (...a) => {
      document.querySelectorAll('.lanes .fx-drawer').forEach(d => d._restore?.());
      raw(...a);
      for (const t of S.tracks) {
        if (!t.lane || !t.leaf) continue;
        const b = fxButton(t);
        t.lane.querySelector('.lane-btns')?.append(b);
        if (t.fxOpen) { const d = drawer(t); d._toggle = () => toggleDrawer(t, t.lane, b); t.lane.after(d); }
      }
    };
  }
  if (typeof window.renderSimple === 'function') {
    const raw = window.renderSimple;
    window.renderSimple = (...a) => {
      document.querySelectorAll('#result-list .fx-drawer').forEach(d => d._restore?.());
      raw(...a);
      for (const t of leaves()) {
        if (!t.row) continue;
        const b = fxButton(t); b.classList.add('in-row');
        t.row.querySelector('.listen')?.before(b);
        if (t.fxOpen) { const d = drawer(t); d._toggle = () => toggleDrawer(t, t.row, b); t.row.after(d); }
      }
    };
  }

  // ── recording in Studio ──
  const REC = { on: false };
  async function startRecording() {
    if (!S.source || REC.on || S.busy) return;
    if ((S.rate || 1) !== 1) { toast('Set the speed back to 100% to record, so the take lines up with the song.'); return; }
    const ctx = audioContext();
    try {
      const saved = (() => { try { return JSON.parse(localStorage.getItem('contour.choices.v1') || '{}')['sing-mic']; } catch { return null; } })();
      REC.stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: saved ? { ideal: saved } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    } catch { toast('Contour needs microphone access to record.'); return; }
    REC.src = ctx.createMediaStreamSource(REC.stream);
    REC.sink = ctx.createGain(); REC.sink.gain.value = 0;
    REC.chunks = []; REC.frame0 = null; REC.rate = ctx.sampleRate;
    const keep = (frame, data) => {
      if (!REC.on) return;
      if (REC.frame0 == null) { if (!S.playing) return; REC.frame0 = frame; REC.song0 = S.offset + (frame / REC.rate - S.started); }
      REC.chunks.push({ frame, data });
    };
    try {
      if (!REC.worklet) { await ctx.audioWorklet.addModule('recorder-worklet.js'); REC.worklet = true; }
      REC.node = new AudioWorkletNode(ctx, 'contour-recorder', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
      REC.node.port.onmessage = e => keep(e.data.frame, e.data.data);
    } catch {
      REC.node = ctx.createScriptProcessor(4096, 1, 1);
      REC.node.onaudioprocess = e => keep(Math.round((e.playbackTime - e.inputBuffer.duration) * REC.rate), new Float32Array(e.inputBuffer.getChannelData(0)));
    }
    REC.src.connect(REC.node).connect(REC.sink).connect(ctx.destination);
    REC.on = true;
    $('rec').setAttribute('aria-pressed', 'true'); $('rec').classList.add('live');
    status?.('Recording… press R or Space to stop');
    if (!S.playing) play();
  }
  async function stopRecording() {
    if (!REC.on) return;
    try { REC.node.port?.postMessage('stop'); } catch { /* script processor */ }
    await new Promise(r => setTimeout(r, 60));
    REC.on = false;
    try { REC.src.disconnect(); REC.node.disconnect(); REC.sink.disconnect(); } catch { /* gone */ }
    REC.stream.getTracks().forEach(x => x.stop());
    $('rec').setAttribute('aria-pressed', 'false'); $('rec').classList.remove('live');
    if (!REC.chunks.length) { status?.('Nothing was recorded'); return; }
    const last = REC.chunks[REC.chunks.length - 1], total = last.frame + last.data.length - REC.frame0, take = new Float32Array(total);
    for (const c of REC.chunks) { const at = c.frame - REC.frame0; if (at >= 0 && at + c.data.length <= total) take.set(c.data, at); }
    const ctx = S.ctx, inLat = REC.stream.getAudioTracks()[0]?.getSettings?.().latency || 0;
    const latency = (ctx.outputLatency || 0) + (ctx.baseLatency || 0) + inLat;
    const offset = Math.round((REC.song0 - latency) * SR);
    try {
      const info = await invoke('add_recording', new Uint8Array(take.buffer), { headers: { 'x-offset': String(offset), 'x-rate': String(REC.rate) } });
      const t = makeTrack(info); t.mute = false;
      S.tracks.push(t);
      renderStudio(); renderExportList?.();
      await loadTrack(t);
      ContourProduct.audioChanged?.();
      status?.(`${info.label} added`);
    } catch (e) { toast(String(e)); }
  }
  const toggleRecording = () => (REC.on ? stopRecording() : startRecording());
  $('rec')?.addEventListener('click', toggleRecording);
  document.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input:not([type=range]),select,textarea,[contenteditable]')) return;
    if (S.mode !== 'studio') return;
    if (e.key.toLowerCase() === 'r') { e.preventDefault(); toggleRecording(); }
    else if (e.key === ' ' && REC.on) { e.preventDefault(); e.stopImmediatePropagation(); stopRecording().then(() => S.playing && togglePlay()); }
  }, true);

  // Escape closes the drawer you're pointing at or working in (focus need not be inside it)
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    const open = [...document.querySelectorAll('.fx-drawer:not([inert])')];
    const d = open.find(x => x.contains(document.activeElement)) || open.find(x => x.matches(':hover'));
    if (d?._toggle) { e.preventDefault(); d._toggle(); }
  });
  window.ContourSound = { setFx, PRESETS, kindOf, levelOut, audioAction, toggleRecording, REC, C, NEUTRAL };
})();
