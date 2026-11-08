// Contour · fluid motion: one shared feel for the whole app.
//  · results count up when their numbers arrive
// Overlays, panels, messages and button presses are animated in CSS (product.css, "fluid motion").
// Everything is skipped when reduced motion is on.
'use strict';
(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const still = () => reduced.matches || document.hidden;

  // ── a soft press on every button (a class, so custom pointer handling can't suppress it) ──
  let pressed = null;
  const release = () => { pressed?.classList.remove('is-pressed'); pressed = null; };
  document.addEventListener('pointerdown', e => {
    const b = e.target.closest?.('button');
    if (!b || b.disabled || e.button !== 0) return;
    release(); pressed = b; b.classList.add('is-pressed');
  }, true);
  ['pointerup', 'pointercancel', 'dragstart', 'blur'].forEach(ev => window.addEventListener(ev, release, true));
  document.addEventListener('pointerout', e => { if (pressed && e.target === pressed && !pressed.contains(e.relatedTarget)) release(); }, true);

  // ── results count up when their numbers arrive ──
  // count up whenever a results number changes to a new value (it may be filled in after the screen appears)
  const writing = new WeakSet();
  function watch(el) {
    let last = el.textContent;
    new MutationObserver(() => {
      if (writing.has(el)) return; // our own steps
      const now = el.textContent;
      if (now === last) return;
      last = now;
      if (!/^\D*\d+\D*$/.test(now) || el.closest('[hidden]')) return;
      writing.add(el);
      const done = () => writing.delete(el);
      const m = now.match(/^(\D*)(\d+)(\D*)$/), to = +m[2], t0 = performance.now();
      if (still()) { done(); return; }
      const step = t => {
        const k = Math.min(1, (t - t0) / 900), e = 1 - Math.pow(1 - k, 3);
        el.textContent = m[1] + Math.round(to * e) + m[3];
        if (k < 1) requestAnimationFrame(step); else { last = el.textContent; requestAnimationFrame(done); }
      };
      el.textContent = m[1] + '0' + m[3];
      requestAnimationFrame(step);
    }).observe(el, { childList: true, characterData: true, subtree: true });
  }
  const score = document.getElementById('sing-score');
  if (score) watch(score);
  // the party leaderboard is rebuilt each time: count its scores up as they arrive
  const board = document.getElementById('party-board');
  if (board) new MutationObserver(() => board.querySelectorAll('.pb-score:not([data-counted])').forEach(el => {
    el.dataset.counted = '1';
    if (still()) return;
    const m = el.textContent.match(/^(\D*)(\d+)(\D*)$/);
    if (!m) return;
    const to = +m[2], t0 = performance.now();
    const step = t => { const k = Math.min(1, (t - t0) / 900), e = 1 - Math.pow(1 - k, 3); el.textContent = m[1] + Math.round(to * e) + m[3]; if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  })).observe(board, { childList: true });
})();
