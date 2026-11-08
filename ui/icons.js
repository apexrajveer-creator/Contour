// Contour · icons: one original set, drawn on a 16 px grid with the wave logo's stroke (1.6 px,
// rounded ends and joins). Several icons morph between states: play ↔ pause, record ↔ stop,
// maximise ↔ restore; loop turns when switched on; the faders slide; close turns; swap flips.
'use strict';
(() => {
  const S = (cls, body, extra = '') => `<svg class="ic ${cls}" viewBox="0 0 16 16" aria-hidden="true"${extra}>${body}</svg>`;
  const ICONS = {
    // play's triangle is two halves that reshape into pause's two bars (same shape structure, so it morphs)
    play: S('pp', '<path class="a" d="M5 3.4 L8.7 5.7 L8.7 10.3 L5 12.6 Z"/><path class="b" d="M8.7 5.7 L12.5 8 L12.5 8 L8.7 10.3 Z"/>'),
    back: S('back', '<path d="M4 3.8v8.4"/><path class="fill" d="M12.2 4.5v7a.7.7 0 0 1-1.1.6L6.4 8.6a.7.7 0 0 1 0-1.2l4.7-3.5a.7.7 0 0 1 1.1.6Z"/>'),
    record: S('recd', '<rect class="rec" x="3.6" y="3.6" width="8.8" height="8.8" rx="4.4"/>'),
    loop: S('loop', '<path d="M3.5 9.2V8.3a3.1 3.1 0 0 1 3.1-3.1h6"/><path d="M10.6 3.1l2.1 2.1-2.1 2.1"/><path d="M12.5 6.8v.9a3.1 3.1 0 0 1-3.1 3.1h-6"/><path d="M5.4 12.9l-2.1-2.1 2.1-2.1"/>'),
    // a wave, cut in two
    split: S('split', '<path d="M1.6 8.6c1.5 0 1.7-3.6 3.2-3.6 1 0 1.4 1.5 1.8 2.6"/><path d="M9.4 8.4c.4 1.1.8 2.6 1.8 2.6 1.5 0 1.7-3.6 3.2-3.6"/><path class="cut" d="M8 2.2v11.6"/>'),
    // a magnet: its pole tips fill in while Snap is on
    snap: S('snap', '<path d="M3 2.7v5.5a5 5 0 0 0 10 0V2.7h-2.9v5.5a2.1 2.1 0 0 1-4.2 0V2.7Z"/><path d="M3 5.5h2.9M10.1 5.5H13"/><path class="tips" d="M3.4 3.1h2.1v2h-2.1zM10.5 3.1h2.1v2h-2.1z"/>'),
    // an automation line through two points
    curves: S('curves', '<path d="M1.8 11.6c2.6 0 3.3-6.2 6.2-6.2 2.6 0 3.2 4.2 6.2 4.2"/><circle class="fill" cx="8" cy="5.4" r="1.25"/><circle class="fill" cx="14.2" cy="9.6" r="1.25"/>'),
    // two waves in opposite phase: they cancel
    null: S('nul', '<path d="M1.8 5.6c1.6 0 1.6-2.4 3.1-2.4s1.6 2.4 3.1 2.4 1.6-2.4 3.1-2.4 1.6 2.4 3.1 2.4"/><path d="M1.8 10.4c1.6 0 1.6 2.4 3.1 2.4s1.6-2.4 3.1-2.4 1.6 2.4 3.1 2.4 1.6-2.4 3.1-2.4"/>'),
    // three mixer faders: settings
    settings: S('faders', '<path d="M4 2.6v10.8M8 2.6v10.8M12 2.6v10.8" opacity=".55"/><rect class="k k1 fill" x="2.3" y="8.7" width="3.4" height="2.4" rx="1.1"/><rect class="k k2 fill" x="6.3" y="4.4" width="3.4" height="2.4" rx="1.1"/><rect class="k k3 fill" x="10.3" y="7.2" width="3.4" height="2.4" rx="1.1"/>'),
    close: S('x', '<path d="M4.6 4.6l6.8 6.8M11.4 4.6l-6.8 6.8"/>'),
    minimize: S('min', '<path d="M3.8 8.4h8.4"/>'),
    // maximise's square splits into restore's two stacked windows
    maximize: S('max', '<rect class="w-b" x="3.6" y="3.6" width="8.8" height="8.8" rx="2"/><rect class="w-a" x="3.6" y="3.6" width="8.8" height="8.8" rx="2"/>'),
    swap: S('swap', '<path d="M2.8 5.6h9.4"/><path d="M10 3.3l2.3 2.3L10 7.9"/><path d="M13.2 10.4H3.8"/><path d="M6 8.1l-2.3 2.3L6 12.7"/>'),
    // two channel strips with their faders at different heights: the Mixer
    mixer: S('mixer', '<rect x="2.6" y="2.4" width="4.6" height="11.2" rx="1.6"/><rect x="8.8" y="2.4" width="4.6" height="11.2" rx="1.6"/><path d="M3.9 9.6h2M10.1 6h2"/>'),
    chevron: S('chev', '<path d="M4.4 6.3 8 9.9l3.6-3.6"/>'),
    zoomIn: S('zin', '<circle cx="7" cy="7" r="4.3"/><path d="m10.2 10.2 3.4 3.4"/><path d="M5.1 7h3.8M7 5.1v3.8"/>'),
    zoomOut: S('zout', '<circle cx="7" cy="7" r="4.3"/><path d="m10.2 10.2 3.4 3.4"/><path d="M5.1 7h3.8"/>'),
    search: S('srch', '<circle cx="7" cy="7" r="4.3"/><path d="m10.2 10.2 3.4 3.4"/>'),
    ready: S('ok', '<circle cx="8" cy="8" r="5.6"/><path d="M5.6 8.2l1.7 1.7 3.2-3.5"/>'),
    missing: S('none', '<circle cx="8" cy="8" r="5.6" stroke-dasharray="2.2 2.4"/>'),
  };
  window.ContourIcons = { svg: n => ICONS[n] || '', names: Object.keys(ICONS) };
  if (!document.getElementById('play')) return; // a proof sheet: nothing to wire up

  const $i = id => document.getElementById(id);
  const put = (el, name) => { if (el) el.innerHTML = ICONS[name]; };
  // the header and sheet buttons
  put($i('open-models'), 'settings'); $i('open-models')?.setAttribute('title', 'Settings');
  put($i('window-minimize'), 'minimize');
  put($i('window-close'), 'close');
  put($i('stop'), 'back');
  put($i('mash-swap'), 'swap');
  document.querySelectorAll('.icon-btn[aria-label="Close"]').forEach(b => put(b, 'close'));
  put($i('zoom-in'), 'zoomIn'); put($i('zoom-out'), 'zoomOut');
  // the play buttons: one morphing icon each
  ['play', 'simple-play', 'mash-play', 'global-play'].forEach(id => typeof setPlayIcon === 'function' && setPlayIcon($i(id), false));
  // the maximise button morphs to restore when the window is maximised (glass-ui.js toggles .is-max)
  const max = $i('window-maximize');
  if (max && !max.querySelector('.ic.max')) put(max, 'maximize');
  // the tools: an icon beside each label
  const tool = (id, name) => {
    const b = $i(id);
    if (!b || b.querySelector('.tool-ic')) return;
    b.querySelector(':scope > i')?.remove(); // the old record dot
    // the label in its own span, so a tight transport can show icons only (the name stays as a tooltip)
    const text = [...b.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim();
    [...b.childNodes].filter(n => n.nodeType === 3).forEach(n => n.remove());
    b.insertAdjacentHTML('afterbegin', `<span class="tool-ic">${ICONS[name]}</span><span class="tool-label">${text}</span>`);
    if (!b.getAttribute('aria-label')) b.setAttribute('aria-label', text);
    if (!b.title) b.title = text;
  };
  // The transport never overflows: when the tools don't fit, they show icons only.
  const bar = document.querySelector('footer.transport');
  if (bar) {
    const fit = () => {
      bar.classList.remove('compact');
      if (bar.scrollWidth > bar.clientWidth + 1) bar.classList.add('compact');
    };
    new ResizeObserver(fit).observe(bar);
    window.addEventListener('resize', fit);
    requestAnimationFrame(fit);
  }
  tool('mixer-toggle', 'mixer'); tool('loop', 'loop'); tool('tool-split', 'split'); tool('snap', 'snap'); tool('curves', 'curves'); tool('null', 'null'); tool('rec', 'record');
  // swap flips half a turn each time it's used
  let turns = 0;
  $i('mash-swap')?.addEventListener('click', () => { const s = $i('mash-swap').querySelector('svg'); if (s) s.style.rotate = `${(++turns) * 180}deg`; });
})();
