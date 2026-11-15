// Contour · Mix: two songs mixed like a DJ. The transition stage shows both songs stacked and aligned in
// time (warm bass, cool highs), the transition bracketed, and every stem's fade curve: what you hear.
'use strict';
(() => {
  const root = document.getElementById('mashup');
  if (!root) return;
  const core = () => window.__TAURI__?.core;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  const STYLES = [['auto', 'Auto'], ['smooth', 'Smooth'], ['club', 'Club'], ['drop', 'Drop swap'], ['echo', 'Echo out']];
  const BARS = [4, 8, 16, 32];
  const STEMS = { bass: 'Bass', drums: 'Drums', other: 'Music', vocals: 'Vocals' };
  const DJ = { info: null, style: 'auto', bars: null, aOut: null, buffer: null, src: null, raf: 0, playing: false, at: 0, building: false };

  // ── the Mashup / Mix switch ──
  const sw = document.createElement('div');
  sw.className = 'mix-switch'; sw.setAttribute('role', 'radiogroup'); sw.setAttribute('aria-label', 'Mashup or mix');
  sw.innerHTML = `<i class="mix-switch-pill" aria-hidden="true"></i><button type="button" role="radio" data-m="mashup" aria-checked="true">Mashup</button><button type="button" role="radio" data-m="mix" aria-checked="false">Mix</button>`;
  root.prepend(sw);
  const roles = [...root.querySelectorAll('.mash-slot')].map(s => ({ role: s.querySelector('.mash-role'), meta: s.querySelector('.mash-meta') }));
  const ROLE = { mashup: [['Vocals from', 'Its singer will be lifted out'], ['Music from', 'Its band will play under the vocals']], mix: [['Plays first', 'The mix starts with this song'], ['Mixes in', 'Contour finds the best moment to bring it in']] };

  // ── the Mix screen ──
  const panel = document.createElement('section');
  panel.className = 'djmix'; panel.id = 'djmix'; panel.hidden = true; panel.setAttribute('aria-label', 'Mix');
  panel.innerHTML = `
    <div class="dj-card" data-side="a"></div>
    <div class="dj-stage" id="dj-stage">
      <canvas class="dj-canvas" id="dj-canvas" aria-hidden="true"></canvas>
      <div class="dj-empty" id="dj-empty"><p>Choose two songs, then make the mix.</p><button type="button" class="primary big" id="dj-make">Make mix</button></div>
      <button type="button" class="dj-play" id="dj-play" aria-label="Play the transition" hidden><svg viewBox="0 0 16 16" aria-hidden="true"><path class="pl" d="M5.5 3.8v8.4L12.4 8Z"/><rect class="st" x="4.6" y="4.6" width="6.8" height="6.8" rx="1.4"/></svg></button>
      <div class="dj-chips" id="dj-chips" hidden>
        <button type="button" class="dj-chip" id="dj-bars"></button>
        <button type="button" class="dj-chip" id="dj-style"></button>
      </div>
      <div class="dj-legend" id="dj-legend" hidden></div>
    </div>
    <div class="dj-card" data-side="b"></div>
    <div class="dj-actions" id="dj-actions" hidden>
      <button type="button" class="ghost" id="dj-earlier" title="Start the transition a phrase earlier">‹ Earlier</button>
      <span class="dj-when" id="dj-when"></span>
      <button type="button" class="ghost" id="dj-later" title="Start the transition a phrase later">Later ›</button>
      <span class="dj-gap"></span>
      <button type="button" class="ghost" id="dj-remake">Remix</button>
      <button type="button" class="primary" id="dj-export">Export mix</button>
    </div>
    <p class="dj-note" id="dj-note" aria-live="polite"></p>`;
  root.querySelector('.mash-slots').after(panel);
  const $d = id => panel.querySelector('#' + id);
  const canvas = $d('dj-canvas'), stage = $d('dj-stage');

  function setMode(m) {
    root.classList.toggle('mix-mode', m === 'mix');
    sw.querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', String(b.dataset.m === m)));
    sw.style.setProperty('--pill', m === 'mix' ? '1' : '0');
    roles.forEach((r, i) => { if (r.role) r.role.textContent = ROLE[m][i][0]; if (r.meta && !(typeof MASH !== "undefined" && MASH[i ? "b" : "a"])) r.meta.textContent = ROLE[m][i][1]; });
    if (window.ContourMotion) ContourMotion.show(panel, m === 'mix'); else panel.hidden = m !== 'mix';
    if (m !== 'mix') stopPreview();
    try { localStorage.setItem('contour.mashup.mode', m); } catch { /* fine */ }
    requestAnimationFrame(draw);
  }
  sw.querySelectorAll('button').forEach(b => b.addEventListener('click', () => setMode(b.dataset.m)));

  // ── song cards ──
  const camelotHue = code => { const n = parseInt(code, 10) || 1; return ((n - 1) * 30 + 200) % 360; };
  async function card(side, s, shifted) {
    const el = panel.querySelector(`.dj-card[data-side="${side}"]`);
    if (!s) { el.innerHTML = ''; return; }
    const p = window.prettySong ? prettySong(s.name) : { title: s.name, artist: '' };
    const key = shifted ? `<span class="dj-key" style="--h:${camelotHue(s.camelot)}" title="Original key">${esc(s.camelot)}</span><span class="dj-arrow">→</span><span class="dj-key" style="--h:${camelotHue(shifted)}" title="Played in">${esc(shifted)}</span>`
      : `<span class="dj-key" style="--h:${camelotHue(s.camelot)}">${esc(s.camelot)}</span>`;
    el.innerHTML = `<span class="dj-art"><img alt=""></span><span class="dj-text"><strong>${esc(p.title)}</strong><span>${esc(p.artist || (side === 'a' ? 'Plays first' : 'Mixes in'))}</span></span>
      <span class="dj-badges"><span class="dj-bpm"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 10.6h6L7.3 1.6H4.7Z"/><path d="M6 8 9.4 3"/></svg>${Math.round(s.bpm)} BPM</span><span class="dj-keys">${key}<i>${fmt(s.duration)}</i></span></span>`;
    const img = el.querySelector('img');
    if (window.ContourLibrary?.cover) ContourLibrary.cover(s.path, p.title).then(u => { img.src = u; img.parentElement.classList.add('ready'); });
  }
  const shiftCamelot = (code, semis) => { // a semitone is 7 steps around the wheel
    const n = parseInt(code, 10), letter = code.slice(-1);
    return `${(((n - 1 + 7 * semis) % 12) + 12) % 12 + 1}${letter}`;
  };

  // ── build ──
  async function build(opts = {}) {
    if (DJ.building || S.busy) return;
    if (typeof MASH === "undefined" || !MASH.a || !MASH.b) { toast('Choose a song to play first and one to mix in.'); return; }
    DJ.building = true; stage.classList.add('building'); stopPreview();
    $d('dj-note').textContent = 'Finding the best moment to mix…';
    try {
      if (!MASH.result || MASH.stale) { // separate both songs first (the second with its drums, bass and other)
        const split = document.getElementById('mash-split'); if (split) split.checked = true;
        $d('dj-note').textContent = 'Separating both songs…';
        await mashBuild();
        if (!MASH.result) throw new Error('The songs could not be separated.');
      }
      $d('dj-note').textContent = 'Mixing…';
      const info = await core().invoke('mix_build', { style: DJ.style, bars: DJ.bars, aOut: opts.aOut ?? DJ.aOut });
      DJ.info = info; DJ.buffer = null; DJ.aOut = info.plan.a_out; DJ.bars = info.plan.bars;
      if (DJ.style === 'auto') DJ.used = info.plan.style;
      card('a', info.a); card('b', info.b, info.plan.semitones ? shiftCamelot(info.b.camelot, info.plan.semitones) : null);
      const styleName = STYLES.find(s => s[0] === info.plan.style)?.[1] || info.plan.style;
      $d('dj-note').textContent = info.plan.note || `${styleName} transition over ${info.plan.bars} bars at ${fmt(info.start)}${info.plan.speed !== 1 ? ` · the second song at ${Math.round(info.plan.speed * 100)}% speed` : ''}${info.plan.semitones ? ` · shifted ${info.plan.semitones > 0 ? '+' : ''}${info.plan.semitones} to a matching key` : ''}.`;
      showControls(); draw();
    } catch (e) { $d('dj-note').textContent = ''; if (!/cancel/i.test(String(e))) toast(`Couldn't make the mix: ${e}`); }
    finally { DJ.building = false; stage.classList.remove('building'); }
  }
  function showControls() {
    const has = !!DJ.info;
    $d('dj-empty').hidden = has; $d('dj-play').hidden = !has; $d('dj-chips').hidden = !has; $d('dj-actions').hidden = !has; $d('dj-legend').hidden = !has;
    if (!has) return;
    $d('dj-bars').innerHTML = `${DJ.info.plan.bars} bars <svg viewBox="0 0 10 10" aria-hidden="true"><path d="m2.5 4 2.5 2.5L7.5 4"/></svg>`;
    const st = STYLES.find(s => s[0] === DJ.style)?.[1];
    $d('dj-style').innerHTML = `${DJ.style === 'auto' ? `Auto · ${STYLES.find(s => s[0] === DJ.info.plan.style)?.[1]}` : st} <svg viewBox="0 0 10 10" aria-hidden="true"><path d="m2.5 4 2.5 2.5L7.5 4"/></svg>`;
    $d('dj-when').textContent = `Transition at ${fmt(DJ.info.start)}`;
    const ph = DJ.info.plan.a_phrases, i = ph.findIndex(t => Math.abs(t - DJ.info.plan.a_out) < 0.05);
    $d('dj-earlier').disabled = i <= 0; $d('dj-later').disabled = i < 0 || i >= ph.length - 1;
    $d('dj-legend').innerHTML = Object.entries(STEMS).map(([k, v]) => `<span data-stem="${k}"><i></i>${v}</span>`).join('');
  }
  const menu = (btn, items, pick) => {
    const r = btn.getBoundingClientRect();
    if (typeof openMenu === 'function') openMenu({ clientX: r.left, clientY: r.bottom + 4, preventDefault() {}, stopPropagation() {} }, items.map(([v, label, on]) => [`${label}${on ? '  ✓' : ''}`, () => pick(v)]));
  };
  $d('dj-bars').addEventListener('click', e => { e.stopPropagation(); menu($d('dj-bars'), BARS.map(n => [n, `${n} bars`, n === DJ.info?.plan.bars]), n => { DJ.bars = n; build(); }); });
  $d('dj-style').addEventListener('click', e => { e.stopPropagation(); menu($d('dj-style'), STYLES.map(([v, l]) => [v, l, v === DJ.style]), v => { DJ.style = v; DJ.bars = null; build(); }); });
  const movePhrase = d => { const ph = DJ.info.plan.a_phrases, i = ph.findIndex(t => Math.abs(t - DJ.info.plan.a_out) < 0.05); const t = ph[i + d]; if (t != null) { DJ.aOut = t; build({ aOut: t }); } };
  $d('dj-earlier').addEventListener('click', () => movePhrase(-1));
  $d('dj-later').addEventListener('click', () => movePhrase(1));
  $d('dj-make').addEventListener('click', () => build());
  $d('dj-remake').addEventListener('click', () => { DJ.aOut = null; build(); });
  $d('dj-export').addEventListener('click', async () => {
    const dir = await core().invoke('pick_folder', { start: null }).catch(() => null);
    if (!dir) return;
    const name = (s => (window.prettySong ? prettySong(s.name).title : s.name))(DJ.info.a) + ' × ' + (s => (window.prettySong ? prettySong(s.name).title : s.name))(DJ.info.b) + ' (Contour mix)';
    const format = document.getElementById('format')?.value || 'wav24';
    try { const out = await core().invoke('mix_export', { path: `${dir}/${name.replace(/[\\/:*?"<>|]/g, '')}`, format }); toast(`Mix saved: ${out.split(/[\\/]/).pop()}`); }
    catch (e) { toast(`Couldn't save the mix: ${e}`); }
  });

  // ── preview: the transition, about six seconds either side ──
  async function ensureBuffer() {
    if (DJ.buffer) return DJ.buffer;
    const raw = await core().invoke('mix_pcm'); const f = new Float32Array(raw), n = f.length / 2;
    const ctx = audioContext(); const b = ctx.createBuffer(2, n, 44100);
    b.copyToChannel(f.subarray(0, n), 0); b.copyToChannel(f.subarray(n), 1);
    return (DJ.buffer = b);
  }
  async function playFrom(t) {
    if (!DJ.info) return;
    if (S.playing) togglePlay?.(); // the main player steps aside
    stopPreview(true);
    const buf = await ensureBuffer(), ctx = audioContext();
    const src = ctx.createBufferSource(); src.buffer = buf;
    const g = ctx.createGain(); g.gain.value = 0; g.gain.setTargetAtTime(1, ctx.currentTime, 0.02);
    src.connect(g).connect(ctx.destination);
    const from = Math.max(0, t), until = Math.min(buf.duration, DJ.info.end + 6);
    src.start(ctx.currentTime + 0.02, from, Math.max(0.1, until - from));
    DJ.src = src; DJ.gain = g; DJ.playing = true; DJ.t0 = ctx.currentTime + 0.02 - from;
    stage.classList.add('playing'); $d('dj-play').setAttribute('aria-label', 'Stop');
    src.onended = () => { if (DJ.src === src) stopPreview(); };
    const tick = () => { if (!DJ.playing) return; DJ.at = audioContext().currentTime - DJ.t0; draw(); DJ.raf = requestAnimationFrame(tick); };
    tick();
  }
  function stopPreview(quiet) {
    if (DJ.src) { const { src, gain } = DJ; try { gain.gain.setTargetAtTime(0, audioContext().currentTime, 0.03); setTimeout(() => { try { src.stop(); } catch { /* ended */ } }, 120); } catch { /* gone */ } }
    DJ.src = null; DJ.playing = false; cancelAnimationFrame(DJ.raf);
    stage.classList.remove('playing'); $d('dj-play').setAttribute('aria-label', 'Play the transition');
    if (!quiet) draw();
  }
  $d('dj-play').addEventListener('click', () => (DJ.playing ? stopPreview() : playFrom(DJ.info.start - 6)));
  canvas.addEventListener('pointerdown', e => {
    if (!DJ.info) return;
    const r = canvas.getBoundingClientRect(), [v0, v1] = DJ.info.view;
    playFrom(v0 + ((e.clientX - r.left) / r.width) * (v1 - v0));
  });

  // ── the transition stage ──
  function css(name, fallback) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback; }
  function draw() {
    const dpr = Math.min(2, devicePixelRatio || 1), W = canvas.clientWidth, H = canvas.clientHeight;
    if (!W || !H) return;
    if (canvas.width !== Math.round(W * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    const g = canvas.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const info = DJ.info;
    if (!info) return;
    const [v0, v1] = info.view, X = t => ((t - v0) / (v1 - v0)) * W;
    const lane = (side) => side === 'a' ? { y: H * 0.27, h: H * 0.22 } : { y: H * 0.73, h: H * 0.22 };
    const cool = css('--c-accent', '#6aa8ff'), warm = '#f2a54a', gold = '#f6c453';
    // bar grid
    g.strokeStyle = 'rgba(255,255,255,.05)'; g.lineWidth = 1;
    for (let t = info.start - Math.ceil((info.start - v0) / info.plan.bar) * info.plan.bar; t < v1; t += info.plan.bar) { const x = Math.round(X(t)) + 0.5; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
    // the transition zone
    const x0 = X(info.start), x1 = X(info.end + (info.plan.style === 'drop' ? 0 : 0));
    const zone = g.createLinearGradient(0, 0, 0, H); zone.addColorStop(0, 'rgba(255,255,255,.035)'); zone.addColorStop(1, 'rgba(255,255,255,.015)');
    g.fillStyle = zone; g.beginPath(); g.roundRect?.(x0, 6, Math.max(2, x1 - x0), H - 12, 14); g.fill();
    // waveforms: cool highs with warm bass over them
    const wave = (full, low, side, live) => {
      const { y, h } = lane(side), n = full.length, cw = W / n;
      const peak = Math.max(0.05, ...full);
      for (let k = 0; k < n; k++) {
        const x = k * cw, inZone = x >= x0 && x <= x1;
        const a = (full[k] / peak) * h, b = (low[k] / peak) * h;
        g.globalAlpha = live(k / n) ? 1 : 0.32;
        g.fillStyle = cool; g.fillRect(x, y - a, Math.max(1, cw - 0.4), a * 2);
        g.fillStyle = warm; g.fillRect(x, y - b, Math.max(1, cw - 0.4), b * 2);
        if (!inZone) { g.fillStyle = 'rgba(8,12,22,.18)'; g.fillRect(x, y - a, Math.max(1, cw - 0.4), a * 2); }
      }
      g.globalAlpha = 1;
    };
    const fa = (info.end + 0.75 * info.plan.bar - v0) / (v1 - v0), fb = (info.start - v0) / (v1 - v0);
    wave(info.a_full, info.a_low, 'a', f => f <= fa);
    wave(info.b_full, info.b_low, 'b', f => f >= fb - 0.01);
    // brackets around the zone, one per song
    const bracket = (side) => {
      const { y, h } = lane(side), top = y - h - 10, bot = y + h + 10;
      g.strokeStyle = 'rgba(120,210,255,.9)'; g.lineWidth = 2; g.lineCap = 'round';
      g.beginPath(); g.moveTo(x0 + 7, top); g.lineTo(x0, top); g.lineTo(x0, bot); g.lineTo(x0 + 7, bot); g.stroke();
      g.beginPath(); g.moveTo(x1 - 7, top); g.lineTo(x1, top); g.lineTo(x1, bot); g.lineTo(x1 - 7, bot); g.stroke();
    };
    bracket('a'); bracket('b');
    // the fade curves: each stem's gain, top of the lane = full, bottom = silent
    const order = ['vocals', 'other', 'drums', 'bass'];
    for (const c of info.curves) {
      const { y, h } = lane(c.side), top = y - h, bot = y + h;
      const pts = c.points.slice().sort((p, q) => p[0] - q[0]);
      const at = t => { if (t <= pts[0][0]) return pts[0][1]; for (let i = 1; i < pts.length; i++) if (t <= pts[i][0]) { const u = (t - pts[i - 1][0]) / Math.max(1e-6, pts[i][0] - pts[i - 1][0]), s = u * u * (3 - 2 * u); return pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * s; } return pts[pts.length - 1][1]; };
      const k = order.indexOf(c.stem);
      g.strokeStyle = gold; g.globalAlpha = [0.55, 0.7, 0.85, 1][k] ?? 0.8; g.lineWidth = c.stem === 'bass' ? 2.2 : 1.6;
      g.setLineDash(c.stem === 'vocals' ? [5, 4] : []);
      g.beginPath();
      for (let x = Math.max(0, x0 - 2); x <= Math.min(W, x1 + 2); x += 2) { const t = v0 + (x / W) * (v1 - v0), gy = bot - at(t) * (bot - top); x === Math.max(0, x0 - 2) ? g.moveTo(x, gy) : g.lineTo(x, gy); }
      g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
    }
    // the swap marker and the playhead
    const xs = X(info.swap);
    g.strokeStyle = 'rgba(246,196,83,.5)'; g.setLineDash([2, 4]); g.beginPath(); g.moveTo(xs, 10); g.lineTo(xs, H - 10); g.stroke(); g.setLineDash([]);
    const tPlay = DJ.playing ? DJ.at : info.start;
    const xp = X(tPlay);
    const ph = css('--c-accent2', '#5cf2a0');
    g.strokeStyle = DJ.playing ? ph : 'rgba(92,242,160,.55)'; g.lineWidth = 2; g.shadowColor = ph; g.shadowBlur = DJ.playing ? 12 : 0;
    g.beginPath(); g.moveTo(xp, 0); g.lineTo(xp, H); g.stroke(); g.shadowBlur = 0;
    const btn = $d('dj-play'); btn.style.left = `${Math.min(W - 30, Math.max(30, DJ.playing ? xp : (x0 + x1) / 2))}px`;
  }
  new ResizeObserver(() => requestAnimationFrame(draw)).observe(stage);
  // a new song in either slot makes the old mix stale
  const obs = new MutationObserver(() => { if (DJ.info && (!MASH.a || !MASH.b)) { DJ.info = null; DJ.buffer = null; stopPreview(true); showControls(); draw(); } });
  root.querySelectorAll('.mash-name').forEach(n => obs.observe(n, { childList: true, characterData: true, subtree: true }));
  try { if (localStorage.getItem('contour.mashup.mode') === 'mix') setMode('mix'); } catch { /* fine */ }
  window.ContourMix = { build, setMode, get info() { return DJ.info; } };
})();
