// Contour · the Mixer: a channel strip for every stem and a master strip with one-click mastering.
// Opens over the timeline from the transport, so the main screen stays clean.
'use strict';
(() => {
  const $m = id => document.getElementById(id);
  const timeline = document.querySelector('.timeline');
  const btn = $m('mixer-toggle');
  if (!timeline || !btn) return;
  const panel = document.createElement('section');
  panel.className = 'mixer-panel'; panel.id = 'mixer'; panel.hidden = true; panel.setAttribute('aria-label', 'Mixer');
  timeline.append(panel);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const strips = () => (S.tracks || []).filter(t => t.leaf || t.id === 'original');
  // a fader tapered like a mixing desk: most of the travel around 0 dB
  const TOP = 12, FLOOR = -60;
  const posOf = db => (db <= FLOOR ? 0 : Math.pow((db - FLOOR) / (TOP - FLOOR), 2));
  const dbOfPos = p => (p <= 0.0005 ? -Infinity : FLOOR + (TOP - FLOOR) * Math.sqrt(p));
  const dbOfGain = g => (g <= 1e-5 ? -Infinity : Math.max(FLOOR, Math.min(TOP, 20 * Math.log10(g))));
  const gainOfDb = d => (d === -Infinity || d <= FLOOR ? 0 : Math.pow(10, d / 20));
  const fmt = d => (d === -Infinity || d <= FLOOR + 0.05 ? '−∞' : `${d > 0.05 ? '+' : d < -0.05 ? '−' : ''}${Math.abs(d).toFixed(1)}`);
  const TICKS = [12, 6, 0, -6, -12, -24, -48];
  let shown = '';

  /** A fader: drag, wheel, arrow keys, double-click for 0 dB. `get`/`set` work in dB. */
  function fader(label, get, set, commit) {
    const el = document.createElement('div');
    el.className = 'mx-fader'; el.tabIndex = 0;
    el.setAttribute('role', 'slider'); el.setAttribute('aria-label', label); el.setAttribute('aria-valuemin', String(FLOOR)); el.setAttribute('aria-valuemax', String(TOP));
    el.innerHTML = `<div class="mx-track"><i class="mx-level"></i></div>${TICKS.map(d => `<span class="mx-tick${d === 0 ? ' zero' : ''}" style="--p:${posOf(d)}">${d > 0 ? '+' + d : d}</span>`).join('')}<div class="mx-thumb"></div>`;
    const show = () => { const d = get(); el.style.setProperty('--p', posOf(d === -Infinity ? FLOOR : d)); el.setAttribute('aria-valuenow', String(d === -Infinity ? FLOOR : +d.toFixed(1))); el.setAttribute('aria-valuetext', `${fmt(d)} dB`); };
    const fromY = y => { const r = el.getBoundingClientRect(), th = 18; return Math.min(1, Math.max(0, 1 - (y - r.top - th / 2) / Math.max(1, r.height - th))); };
    el.addEventListener('pointerdown', e => {
      e.preventDefault(); el.focus(); el.setPointerCapture(e.pointerId); el.classList.add('drag');
      const move = ev => { set(dbOfPos(fromY(ev.clientY))); show(); };
      move(e);
      const up = () => { el.removeEventListener('pointermove', move); el.classList.remove('drag'); commit(); };
      el.addEventListener('pointermove', move); el.addEventListener('pointerup', up, { once: true }); el.addEventListener('pointercancel', up, { once: true });
    });
    el.addEventListener('wheel', e => { e.preventDefault(); const d = get(); set(Math.max(FLOOR, Math.min(TOP, (d === -Infinity ? FLOOR : d) - Math.sign(e.deltaY) * (e.shiftKey ? 0.1 : 0.5)))); show(); commit(); }, { passive: false });
    el.addEventListener('keydown', e => {
      const step = e.shiftKey ? 0.1 : 1, d0 = get(), d = d0 === -Infinity ? FLOOR : d0;
      if (e.key === 'ArrowUp' || e.key === 'ArrowRight') set(Math.min(TOP, d + step));
      else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') set(Math.max(FLOOR, d - step));
      else if (e.key === 'Home' || e.key === '0') set(0);
      else return;
      e.preventDefault(); show(); commit();
    });
    el.addEventListener('dblclick', () => { set(0); show(); commit(); });
    show();
    el.refresh = show;
    return el;
  }

  function render() {
    const list = strips();
    shown = list.map(t => t.id).join('|');
    panel.innerHTML = `<div class="mx-head"><span>Mixer</span><button type="button" class="icon-btn mx-close" aria-label="Close the mixer">${window.ContourIcons?.svg('close') || '×'}</button></div>
      <div class="mx-strips">${list.length ? '' : '<p class="mx-empty">Open a song to start mixing.</p>'}</div>
      <div class="mx-master"><div class="mx-name">Master</div><div class="mx-master-body"><div class="mx-master-fader"></div>
        <div class="mx-mastering" role="radiogroup" aria-label="Mastering"><span class="mx-label">Mastering</span>
        ${Object.entries(MASTERING).map(([k, m]) => `<button type="button" role="radio" class="mx-mode${S.mastering === k ? ' on' : ''}" data-k="${k}" aria-checked="${S.mastering === k}">${m ? m.label : 'Off'}</button>`).join('')}
        <p class="mx-hint"></p></div></div></div>`;
    const box = panel.querySelector('.mx-strips');
    for (const t of list) box.append(strip(t));
    // master: output volume and its meter
    const vol = $m('volume');
    const mf = fader('Master level', () => dbOfGain((+vol?.value || 0) / 100), d => { if (!vol) return; vol.value = String(Math.round(Math.min(1, gainOfDb(d)) * 100)); vol.dispatchEvent(new Event('input')); }, () => vol?.dispatchEvent(new Event('change')));
    mf.classList.add('master'); mf.style.setProperty('--c', 'var(--c-accent)');
    panel.querySelector('.mx-master-fader').append(mf);
    const hint = panel.querySelector('.mx-hint');
    const describe = () => { hint.textContent = MASTERING[S.mastering]?.hint || 'No mastering: the mix as it is.'; };
    describe();
    panel.querySelectorAll('.mx-mode').forEach(b => b.addEventListener('click', () => {
      setMastering(b.dataset.k);
      panel.querySelectorAll('.mx-mode').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', String(x === b)); });
      describe();
      status(MASTERING[b.dataset.k] ? `Mastering: ${MASTERING[b.dataset.k].label}` : 'Mastering off');
    }));
    panel.querySelector('.mx-close').onclick = () => toggle(false);
  }
  function strip(t) {
    const el = document.createElement('div');
    el.className = 'mx-strip'; el.dataset.id = t.id; el.style.setProperty('--c', t.color || '#9aa8b2');
    el.innerHTML = `<div class="mx-name" title="${esc(t.label)}">${esc(t.label)}</div><div class="mx-fader-slot"></div><output class="mx-db"></output>
      <input class="mx-pan" type="range" min="-100" max="100" step="1" value="${Math.round((t.pan || 0) * 100)}" aria-label="${esc(t.label)} pan" title="Pan (double-click to centre)">
      <div class="mx-btns"><button type="button" class="mx-m${t.mute ? ' on' : ''}" title="Mute">M</button><button type="button" class="mx-s${t.solo ? ' on' : ''}" title="Solo (Shift: add to the solo)">S</button></div>
      <button type="button" class="mx-fx" title="Open ${esc(t.label)}’s Sound drawer">Sound</button>`;
    const out = el.querySelector('.mx-db');
    const f = fader(`${t.label} level`, () => dbOfGain(t.vol), d => {
      t.vol = gainOfDb(d); out.textContent = fmt(d); applyMix?.();
      const lane = t.lane?.querySelector('.vol'); if (lane) lane.value = Math.round(t.vol * 100);
    }, () => ContourProduct.changed());
    out.textContent = fmt(dbOfGain(t.vol));
    el.querySelector('.mx-fader-slot').append(f);
    const pan = el.querySelector('.mx-pan');
    pan.addEventListener('input', () => { t.pan = +pan.value / 100; if (t.panner && S.ctx) t.panner.pan.setTargetAtTime(t.pan, S.ctx.currentTime, 0.01); const lp = t.lane?.querySelector('.pan'); if (lp) lp.value = Math.round(t.pan * 100); });
    pan.addEventListener('change', () => ContourProduct.changed());
    pan.addEventListener('dblclick', () => { pan.value = 0; pan.dispatchEvent(new Event('input')); ContourProduct.changed(); });
    el.querySelector('.mx-m').onclick = e => { t.mute = !t.mute; applyMix(); e.currentTarget.classList.toggle('on', t.mute); ContourProduct.changed(); };
    el.querySelector('.mx-s').onclick = e => { if (e.shiftKey) { t.solo = !t.solo; applyMix(); } else soloOnly(t); refreshButtons(); ContourProduct.changed(); };
    el.querySelector('.mx-fx').onclick = () => { toggle(false); t.fxOpen = true; renderStudio(); t.lane?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); };
    return el;
  }
  function refreshButtons() {
    panel.querySelectorAll('.mx-strip').forEach(el => {
      const t = S.tracks.find(x => x.id === el.dataset.id); if (!t) return;
      el.querySelector('.mx-m').classList.toggle('on', !!t.mute); el.querySelector('.mx-s').classList.toggle('on', !!t.solo);
    });
  }
  // live levels, shown inside each fader's track
  const peakOf = an => { if (!an) return 0; const b = (peakOf.b ||= new Float32Array(1024)); an.getFloatTimeDomainData(b); let p = 0; for (let i = 0; i < b.length; i += 2) p = Math.max(p, Math.abs(b[i])); return p; };
  const levelPos = lvl => posOf(lvl > 0 ? Math.max(FLOOR, 20 * Math.log10(lvl)) : FLOOR);
  function tick() {
    if (panel.hidden) return;
    if (strips().map(t => t.id).join('|') !== shown) render();
    panel.querySelectorAll('.mx-strip').forEach(el => {
      const t = S.tracks.find(x => x.id === el.dataset.id), p = levelPos(t?.level || 0);
      const i = el.querySelector('.mx-level'); i.style.transform = `scaleY(${p.toFixed(3)})`; i.classList.toggle('hot', (t?.level || 0) > 0.98);
    });
    const m = panel.querySelector('.mx-fader.master .mx-level');
    if (m) { const lv = peakOf(S.masterAn); m.style.transform = `scaleY(${levelPos(lv).toFixed(3)})`; m.classList.toggle('hot', lv > 0.98); }
    requestAnimationFrame(tick);
  }
  function toggle(on = panel.hidden) {
    if (window.ContourMotion) ContourMotion.show(panel, on); else panel.hidden = !on; // fades in and out like every other panel
    btn.setAttribute('aria-pressed', String(on));
    timeline.classList.toggle('mixer-on', on);
    if (on) { render(); requestAnimationFrame(tick); }
  }
  btn.addEventListener('click', () => toggle());
  panel.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); toggle(false); btn.focus(); } });
  document.addEventListener('contour:closed', () => toggle(false));
  window.ContourMixer = { toggle };
})();
