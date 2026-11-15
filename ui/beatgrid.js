// Contour · the beat grid: the song's real tempo map (bars and beats as the band played them).
// Bar numbers on Studio's ruler, clips that snap to beats, a metronome, and the tempo that the
// Sound drawer's "sync to the song" buttons use for echo and tremolo.
'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  // ───────────────────────── the beat grid ─────────────────────────
  // S.grid = { bpm, beats[], downbeats[], key, minor, detected } — beats cover the whole song.
  const dur = () => (S.source ? S.source.duration : 0);
  function buildGrid(bpm, beats, downbeats, key, minor, detected) {
    bpm = clamp(bpm || 120, 40, 240);
    const period = 60 / bpm, end = dur();
    let all = (beats || []).filter(t => t >= 0 && t <= end + period);
    if (all.length < 4) { all = []; for (let t = 0; t <= end + period; t += period) all.push(t); }
    else {
      all = all.slice();
      const head = all[1] - all[0] || period, tail = all[all.length - 1] - all[all.length - 2] || period;
      while (all[0] - head > -1e-6) all.unshift(all[0] - head);         // back to the start of the song
      while (all[all.length - 1] < end + tail) all.push(all[all.length - 1] + tail); // and past its end
    }
    // which beat of the bar the first beat is (so bar lines match the detected downbeats)
    let phase = 0;
    if (downbeats?.length) {
      const d = downbeats[Math.min(1, downbeats.length - 1)];
      let best = 0, bd = Infinity;
      all.forEach((t, i) => { const x = Math.abs(t - d); if (x < bd) { bd = x; best = i; } });
      phase = best % 4;
    }
    return { bpm, beats: all, phase, key: key ?? 9, minor: minor ?? true, detected: !!detected };
  }
  let detecting = null;
  async function ensureGrid() {
    if (S.grid && S.grid.for === S.source?.path + '|' + dur()) return S.grid;
    if (!S.source) return null;
    if (!detecting) {
      detecting = (async () => {
        let g;
        try { const r = await invoke('song_grid'); g = buildGrid(r.bpm, r.beats, r.downbeats, r.key, r.minor, true); }
        catch { g = buildGrid(120, null, null, 9, true, false); } // no detection: a plain 120 BPM grid you can retime
        g.for = S.source?.path + '|' + dur();
        S.grid = g; detecting = null;
        if (typeof drawStudio === 'function') drawStudio();
        return g;
      })();
    }
    return detecting;
  }
  // Clips snap to beats (and to half or quarter beats once you zoom in far enough to see them).
  window.beatSnap = function (T, pxPerSec) {
    const g = S.grid; if (!g || g.for !== S.source?.path + '|' + dur()) return null;
    const b = g.beats; let lo = 0, hi = b.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (b[m] <= T) lo = m; else hi = m; }
    const span = b[hi] - b[lo]; if (!(span > 0)) return null;
    const px = span * (pxPerSec || 0), div = px >= 96 ? 4 : px >= 48 ? 2 : 1;
    return b[lo] + Math.round(((T - b[lo]) / span) * div) / div * span;
  };
  // Bar lines and bar numbers along the bottom of the ruler.
  function drawGrid(g2d, start, span, W, H) {
    const g = S.grid; if (!g || g.for !== S.source?.path + '|' + dur()) return;
    const b = g.beats, pxBar = (W / span) * (240 / g.bpm);
    const every = pxBar >= 34 ? 1 : pxBar >= 17 ? 2 : pxBar >= 8 ? 4 : pxBar >= 4 ? 8 : 16;
    g2d.save();
    g2d.font = '9.5px ' + getComputedStyle(document.body).fontFamily;
    let bar = 0;
    for (let i = g.phase; i < b.length; i += 4, bar++) {
      const t = b[i]; if (t < start - 1 || t > start + span + 1 || bar % every) continue;
      const x = Math.round(((t - start) / span) * W);
      g2d.fillStyle = 'rgba(126,178,255,.55)'; g2d.fillRect(x, H - 11, 1, 5);
      g2d.fillStyle = 'rgba(126,178,255,.75)'; g2d.fillText(String(bar + 1), x + 3, H - 5);
    }
    if (pxBar / 4 >= 9) { // beats, once there is room
      g2d.fillStyle = 'rgba(126,178,255,.28)';
      for (let i = 0; i < b.length; i++) { if (i % 4 === g.phase) continue; const t = b[i]; if (t < start || t > start + span) continue; g2d.fillRect(Math.round(((t - start) / span) * W), H - 9, 1, 3); }
    }
    g2d.restore();
  }

  // ───────────────────────── metronome ─────────────────────────
  const METRO = { on: false, timer: 0, next: -1, lastPos: 0 };
  function metroTick() {
    const g = S.grid; if (!METRO.on || !S.playing || !g || !S.ctx) { METRO.next = -1; return; }
    const pos = currentPos(), b = g.beats, rate = S.rate || 1;
    if (METRO.next < 0 || pos < METRO.lastPos - 0.05) { METRO.next = b.findIndex(t => t >= pos); if (METRO.next < 0) return; }
    METRO.lastPos = pos;
    while (METRO.next < b.length && b[METRO.next] < pos + 0.14) {
      const t = b[METRO.next], when = S.ctx.currentTime + Math.max(0, (t - pos) / rate);
      if (t >= pos - 0.01) {
        const accent = METRO.next % 4 === g.phase, o = S.ctx.createOscillator(), v = S.ctx.createGain();
        o.frequency.value = accent ? 1568 : 1046; o.type = 'sine';
        v.gain.setValueAtTime(0, when); v.gain.linearRampToValueAtTime(accent ? 0.28 : 0.17, when + 0.002); v.gain.exponentialRampToValueAtTime(0.0008, when + 0.06);
        o.connect(v).connect(S.ctx.destination); o.start(when); o.stop(when + 0.08);
      }
      METRO.next++;
    }
  }
  async function setMetro(on) {
    if (on && !S.source) { toast('Import a song first.'); return; }
    if (on) await ensureGrid();
    METRO.on = on; METRO.next = -1;
    $('metro').setAttribute('aria-pressed', String(on));
    clearInterval(METRO.timer); if (on) METRO.timer = setInterval(metroTick, 30);
  }

  $('metro')?.addEventListener('click', () => setMetro(!METRO.on));
  window.ContourGrid = { ensure: ensureGrid, drawGrid, buildGrid, bpm: () => (S.grid && S.grid.for === S.source?.path + '|' + dur() ? S.grid.bpm : null) };
})();
