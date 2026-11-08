// Contour · album colours: the song's colour (from its embedded cover art, or, without one, the
// character of its sound) takes the place of Contour's blue: accents, hairlines, the background's
// dark tint, the halftone and a light tint on the stems. A switch in Settings (Appearance) turns it off.
'use strict';
(() => {
  const KEY = 'contour.albumColours';
  let on = localStorage.getItem(KEY) === 'on', palette = null, job = 0; // off until switched on
  const BASE = { ...COLORS }; // the stems' own colours: tints always start from these, never stack
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const toHex = rgb => '#' + rgb.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
  const mix = (a, b, k) => toHex(hex(a).map((v, i) => v + (hex(b)[i] - v) * k));
  function hsl([r, g, b]) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    if (!d) return [0, 0, l];
    const s = d / (1 - Math.abs(2 * l - 1));
    const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [(h * 60 + 360) % 360, s, l];
  }
  function rgbOf(h, s, l) {
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
    const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
  }
  /** Readable on Contour's dark surfaces: a clear but not shouting colour. */
  const tame = (h, s, l) => toHex(rgbOf(h, Math.min(0.85, s), Math.min(0.7, Math.max(0.56, l))));
  const hueGap = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

  /** Two colours from the cover: the strongest hue, and the strongest one clearly different from it. */
  async function fromCover(path) {
    let bytes = await invoke('cover_art', { path }).catch(() => null);
    if (!bytes) return null;
    if (Array.isArray(bytes)) bytes = new Uint8Array(bytes);
    if (bytes instanceof ArrayBuffer) bytes = new Uint8Array(bytes);
    if (!bytes.byteLength) return null;
    const img = await createImageBitmap(new Blob([bytes])).catch(() => null);
    if (!img) return null;
    const c = new OffscreenCanvas(64, 64), g = c.getContext('2d');
    g.drawImage(img, 0, 0, 64, 64);
    const px = g.getImageData(0, 0, 64, 64).data, bins = Array.from({ length: 24 }, () => ({ w: 0, h: 0, s: 0, l: 0 }));
    for (let i = 0; i < px.length; i += 4) {
      const [h, s, l] = hsl([px[i], px[i + 1], px[i + 2]]);
      if (s < 0.18 || l < 0.12 || l > 0.9) continue; // greys, near-black and near-white say nothing
      const w = s * (1 - Math.abs(l - 0.5) * 1.2), b = bins[Math.floor(h / 15) % 24];
      b.w += w; b.h += h * w; b.s += s * w; b.l += l * w;
    }
    const ranked = bins.filter(b => b.w > 0).map(b => ({ w: b.w, h: b.h / b.w, s: b.s / b.w, l: b.l / b.w })).sort((a, b) => b.w - a.w);
    const coloured = ranked.reduce((n, b) => n + b.w, 0) / (64 * 64);
    if (!ranked.length || coloured < 0.04) return { a: '#c9cdd2', b: '#8f959c', mono: true, from: 'cover' }; // black and white: so is the theme
    const a = ranked[0], b = ranked.find(x => hueGap(x.h, a.h) >= 35 && x.w > a.w * 0.08) || { h: (a.h + 32) % 360, s: a.s, l: a.l + 0.05 };
    return { a: tame(a.h, a.s, a.l), b: tame(b.h, b.s, b.l), from: 'cover' };
  }
  /** Without a cover: the sound's character. Brighter mixes lean teal and blue, darker and warmer
   *  ones lean rose and violet; busier songs are more saturated. Each song gets its own nuance. */
  function fromSound() {
    const buf = (S.tracks || []).find(t => t.id === 'original')?.buffer;
    if (!buf) return null;
    const x = buf.getChannelData(0), n = Math.min(x.length, buf.sampleRate * 30), off = Math.max(0, Math.floor(x.length / 2 - n / 2));
    let zc = 0, e = 0, peak = 0;
    for (let i = off + 1; i < off + n; i++) { if ((x[i] >= 0) !== (x[i - 1] >= 0)) zc++; e += x[i] * x[i]; peak = Math.max(peak, Math.abs(x[i])); }
    const bright = Math.min(1, (zc / n) * buf.sampleRate / 3000), rms = Math.sqrt(e / n), dense = Math.min(1, rms / Math.max(peak, 1e-6) * 3.2);
    let seed = 0; for (const ch of String(S.source?.name || '')) seed = (seed * 31 + ch.charCodeAt(0)) % 997;
    const h = (340 + bright * 200 + (seed % 21) - 10) % 360, s = 0.5 + dense * 0.3;
    return { a: tame(h, s, 0.62), b: tame((h + 38) % 360, s, 0.6), from: 'sound' };
  }
  const dim = (h, k) => hex(h).map(v => (v / 255) * k);
  // Contour's own colours, restored when album colours are off
  const DEFAULT = { accent: '#8db8f0', line: '#adcdfa', deep: '#0b1a33', deep2: '#081429', base: '#040912' };
  /** The song's colour takes the place of Contour's blue: the accent, the hairlines and a very dark
   *  shade of it for the background. Surfaces stay calm; nothing is lit up. */
  /** Perceptual hue and colourfulness (OKLCH), the same colour model the styles re-hue in. */
  function oklch(h) {
    const [r, g, b] = hex(h).map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), q = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * q, B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * q;
    return { C: Math.hypot(A, B), H: (Math.atan2(B, A) * 180 / Math.PI + 360) % 360 };
  }
  /** The song's look: its hue and colourfulness, applied to every bluish colour in the interface
   *  (each keeps its own lightness), plus the accent, hairlines and background shades. A black and
   *  white cover gives a neutral, grey theme. */
  function theme(p) {
    if (!p) return { ...DEFAULT, hue: 250, k: 1 };
    if (p.mono) return { accent: '#d0d3d7', line: '#dcdfe2', deep: '#18191b', deep2: '#121315', base: '#070708', neutral: '#a6aab0', hue: 0, k: 0 };
    const [h, s] = hsl(hex(p.a)), { C, H } = oklch(p.a);
    const sat = Math.min(0.72, Math.max(0.06, s * 0.9));
    return {
      accent: toHex(rgbOf(h, sat, 0.72)),
      line: toHex(rgbOf(h, sat * 0.75, 0.85)),
      deep: toHex(rgbOf(h, sat * 0.7, 0.115)),
      deep2: toHex(rgbOf(h, sat * 0.62, 0.085)),
      base: toHex(rgbOf(h, sat * 0.55, 0.035)),
      neutral: toHex(rgbOf(h, sat * 0.35, 0.7)), // the Original lane: the theme's own neutral
      hue: H, k: Math.min(1.6, C / 0.12), // a vivid cover: vivid; a muted one: muted
    };
  }
  function rehueDot(rgb, t) {
    const [, s0, l0] = hsl(rgb.map(v => v * 255));
    const hue = t.k === 0 ? 0 : hsl(hex(t.accent))[0];
    return rgbOf(hue, Math.min(0.9, s0 * Math.min(1.2, t.k)), l0).map(v => v / 255);
  }
  function apply(p) {
    const root = document.documentElement, t = theme(p);
    root.style.setProperty('--c-accent', t.accent); root.style.setProperty('--c-line', t.line);
    root.style.setProperty('--c-deep', t.deep); root.style.setProperty('--c-deep2', t.deep2); root.style.setProperty('--c-base', t.base);
    root.style.setProperty('--tint', '0%'); // surfaces are re-hued in place (they keep their own depth)
    root.style.setProperty('--rehue', p ? '100%' : '0%'); root.style.setProperty('--c-h', String(t.hue)); root.style.setProperty('--c-k', String(t.k));
    if (p) { root.style.setProperty('--album-a', p.a); root.style.setProperty('--album-b', p.b); } // the subtle corner light
    root.classList.toggle('has-album', !!p);
    // the canvas drawings (loop regions, selections, meters, Sing's lines) use the same colours
    if (typeof UI_RGB !== 'undefined') { UI_RGB.accent = hex(t.accent); UI_RGB.line = hex(t.line); }
    try { ACCENT = t.accent; } catch { /* not ready yet */ }
    // the halftone takes the hue too (Contour's blue when off)
    // the halftone keeps its own lightness and takes the song's hue and colourfulness, like the rest of
    // the interface: red dots as rich as the blue ones were; neutral grey for black and white
    window.ContourBackground?.set({ colors: p ? { color: rehueDot([0.065, 0.21, 0.43], t), accent: rehueDot([0.16, 0.36, 0.6], t) } : null });
    for (const tr of S.tracks || []) {
      tr.baseColor ??= BASE[tr.id] || tr.color;
      tr.color = !p ? tr.baseColor : tr.id === 'original' ? t.neutral : p.mono ? tr.baseColor : mix(tr.baseColor, p.a, 0.18); // stems keep their identity; the Original lane takes the theme's neutral
    }
    for (const k of Object.keys(BASE)) COLORS[k] = !p ? BASE[k] : k === 'original' ? t.neutral : p.mono ? BASE[k] : mix(BASE[k], p.a, 0.18);
    try { typeof renderAll === 'function' && renderAll(); } catch { /* not ready yet */ }
  }
  // Per song: the cover is read once; without colours from it, the sound is used as soon as the audio
  // has loaded (it can arrive a moment after the song opens). New stems get the song's tint.
  let current = '', coverDone = false, reading = false, tinted = -1;
  async function refresh() {
    if (!on || !S.source) {
      if (palette || current) { palette = null; current = ''; apply(null); }
      return;
    }
    const song = S.source.path || S.source.name || '';
    if (song !== current) { current = song; palette = null; coverDone = false; tinted = -1; job++; }
    const mine = job;
    if (!coverDone) {
      if (reading) return;
      reading = true;
      const p = S.source.path ? await fromCover(S.source.path).catch(() => null) : null;
      reading = false;
      if (mine !== job) return; // another song since
      coverDone = true;
      if (p) { palette = p; tinted = (S.tracks || []).length; apply(p); return; }
    }
    if (!palette) {
      const p = fromSound(); // null until the audio has loaded: tried again on the next tick
      if (p) { palette = p; tinted = (S.tracks || []).length; apply(p); }
      return;
    }
    const n = (S.tracks || []).length;
    if (n !== tinted) { tinted = n; apply(palette); } // new stems after a separation take the tint
  }
  setInterval(() => { if (typeof S !== 'undefined') refresh(); }, 400);
  function set(v) {
    on = !!v;
    try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* fine */ }
    palette = null; current = ''; job++;
    if (!on) apply(null); else refresh();
    const sw = document.getElementById('setting-album'); if (sw) sw.checked = on;
  }
  const sw = document.getElementById('setting-album');
  if (sw) { sw.checked = on; sw.addEventListener('change', () => set(sw.checked)); }
  window.ContourAlbum = { set, get on() { return on; }, get palette() { return palette; } };
})();
