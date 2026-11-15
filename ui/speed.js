// Contour · Speed and key: faster, slower, higher or lower (Signalsmith Stretch), from the song's info line.
'use strict';
(() => {
  const close = document.getElementById('close-song');
  if (!close) return;
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'now-close now-speed'; btn.id = 'speed-key'; btn.hidden = true;
  btn.title = 'Make the song faster, slower, higher or lower';
  close.before(btn);
  const pop = document.createElement('div');
  pop.className = 'sk-pop'; pop.hidden = true; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Speed and key');
  pop.innerHTML = `
    <div class="sk-row"><label for="sk-speed">Speed</label><output id="sk-speed-out"></output></div>
    <input id="sk-speed" type="range" min="50" max="150" step="1">
    <div class="sk-chips">${[75, 90, 100, 110, 125].map(v => `<button type="button" class="chip" data-speed="${v}">${v}%</button>`).join('')}</div>
    <div class="sk-row"><label for="sk-key">Key</label><output id="sk-key-out"></output></div>
    <input id="sk-key" type="range" min="-12" max="12" step="1">
    <div class="sk-foot"><span class="sk-note">Pitch stays put when you change speed.</span><button type="button" class="ghost sk-reset">Reset</button></div>`;
  document.body.append(pop);
  const sp = pop.querySelector('#sk-speed'), ky = pop.querySelector('#sk-key');
  const fmtSpeed = r => `${(Math.round(r * 100) / 100).toFixed(2)}×`;
  const fmtKey = k => (k === 0 ? 'Original key' : `${k > 0 ? '+' : '−'}${Math.abs(k)} semitone${Math.abs(k) === 1 ? '' : 's'}`);
  function sync() {
    const r = S.rate || 1, k = S.key || 0, neutral = Math.abs(r - 1) < 1e-4 && k === 0;
    btn.textContent = neutral ? 'Speed & key' : `${fmtSpeed(r)}${k ? ` · ${k > 0 ? '+' : '−'}${Math.abs(k)}` : ''}`;
    btn.classList.toggle('on', !neutral);
    sp.value = Math.round(r * 100); ky.value = k;
    pop.querySelector('#sk-speed-out').textContent = `${Math.round(r * 100)}%  ·  ${fmtSpeed(r)}`;
    pop.querySelector('#sk-key-out').textContent = fmtKey(k);
    pop.querySelectorAll('[data-speed]').forEach(c => c.classList.toggle('on', +c.dataset.speed === Math.round(r * 100)));
  }
  const place = () => { const r = btn.getBoundingClientRect(); pop.style.left = `${Math.max(12, Math.min(innerWidth - 300, r.left + r.width / 2 - 140))}px`; pop.style.top = `${r.bottom + 10}px`; };
  const open = on => { btn.setAttribute('aria-expanded', String(on)); if (on) { sync(); place(); } window.ContourMotion ? ContourMotion.show(pop, on) : (pop.hidden = !on); if (on) setTimeout(() => sp.focus(), 30); };
  btn.addEventListener('click', e => { e.stopPropagation(); open(pop.hidden || pop.inert); });
  document.addEventListener('pointerdown', e => { if (!pop.hidden && !pop.contains(e.target) && e.target !== btn) open(false); });
  pop.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); open(false); btn.focus(); } });
  sp.addEventListener('input', () => setSpeedKey(+sp.value / 100, S.key));
  ky.addEventListener('input', () => setSpeedKey(S.rate, +ky.value));
  sp.addEventListener('dblclick', () => setSpeedKey(1, S.key));
  ky.addEventListener('dblclick', () => setSpeedKey(S.rate, 0));
  pop.querySelectorAll('[data-speed]').forEach(c => c.addEventListener('click', () => setSpeedKey(+c.dataset.speed / 100, S.key)));
  pop.querySelector('.sk-reset').addEventListener('click', () => setSpeedKey(1, 0));
  // shown whenever a song is open (it follows "Close song")
  new MutationObserver(() => { btn.hidden = close.hidden; if (close.hidden) open(false); }).observe(close, { attributes: true, attributeFilter: ['hidden'] });
  btn.hidden = close.hidden;
  addEventListener('resize', () => { if (!pop.hidden) place(); });
  sync();
  window.ContourSpeed = { sync, open };
})();
