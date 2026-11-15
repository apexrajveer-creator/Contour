// Contour · diagnostics: every failure is written to the log (never lost silently), and Settings → Help
// copies a report for bug reports. Loaded before app.js so it can watch every engine call.
'use strict';
(() => {
  const core = window.__TAURI__?.core;
  if (!core) return;
  const raw = core.invoke.bind(core);
  const recent = new Map(); // message → last time logged (one problem can't flood the log)
  const log = (level, message) => {
    const now = Date.now(), last = recent.get(message) || 0;
    if (now - last < 10_000) return;
    recent.set(message, now);
    if (recent.size > 200) recent.delete(recent.keys().next().value);
    raw('log_event', { level, message: String(message).slice(0, 4000) }).catch(() => {});
  };
  // every engine call: failures are logged (deliberate cancellations are not errors)
  const quiet = new Set(['log_event', 'diagnostics']);
  core.invoke = (cmd, args, opts) => raw(cmd, args, opts).catch(e => {
    const msg = String(e?.message || e);
    if (!quiet.has(cmd) && !/cancel/i.test(msg)) log('warn', `${cmd} failed: ${msg}`);
    throw e;
  });
  // uncaught errors in the interface
  let shown = 0;
  const report = (what, where) => {
    log('error', `${what}${where ? `  (${where})` : ''}`);
    if (Date.now() - shown > 15_000 && typeof window.toast === 'function') {
      shown = Date.now();
      window.toast('Something went wrong, and it has been logged. If it keeps happening, use Settings → Copy diagnostics.');
    }
  };
  window.addEventListener('error', e => report(e.message || 'Error', e.filename ? `${e.filename.split('/').pop()}:${e.lineno}:${e.colno}` : ''));
  window.addEventListener('unhandledrejection', e => {
    const r = e.reason, msg = String(r?.message || r);
    if (/cancel/i.test(msg)) return;
    report(`Unhandled: ${msg}`, (r?.stack || '').split('\n')[1]?.trim().split('/').pop() || '');
  });
  log('info', `Interface ready · ${navigator.userAgent.match(/(Edg|Chrome)\/[\d.]+/)?.[0] || 'webview'} · ${screen.width}×${screen.height} @${devicePixelRatio}x`);
  // Settings → Help
  addEventListener('DOMContentLoaded', () => {
    document.getElementById('copy-diagnostics')?.addEventListener('click', async () => {
      try {
        const text = await raw('diagnostics');
        await navigator.clipboard.writeText(text);
        window.toast?.('Diagnostics copied. Paste them into your bug report.');
      } catch (e) { window.toast?.(`Couldn't copy the diagnostics: ${e}`); }
    });
    document.getElementById('show-log')?.addEventListener('click', () => raw('show_log').catch(e => window.toast?.(String(e))));
  });
  // Performance monitor (Ctrl+Shift+F): live smoothness numbers on this machine, summarised to the log
  let hud = null, hudRaf = 0, hudTimer = 0;
  const perf = { frames: [], long: [] };
  try { new PerformanceObserver(l => { for (const e of l.getEntries()) perf.long.push({ t: performance.now(), d: e.duration }); }).observe({ type: 'longtask', buffered: false }); } catch { /* not supported */ }
  function hudFrame(now) {
    perf.frames.push(now);
    while (perf.frames.length && now - perf.frames[0] > 5000) perf.frames.shift();
    while (perf.long.length && now - perf.long[0].t > 5000) perf.long.shift();
    if (hud && (!hud._at || now - hud._at > 250)) {
      hud._at = now;
      const f = perf.frames, gaps = f.slice(1).map((x, i) => x - f[i]);
      const fps = gaps.length ? Math.round(1000 / (gaps.reduce((a, b) => a + b, 0) / gaps.length)) : 0;
      const worst = Math.round(Math.max(0, ...gaps)), janky = gaps.filter(g => g > 33).length;
      const mem = performance.memory ? `${Math.round(performance.memory.usedJSHeapSize / 1048576)} MB` : 'n/a';
      const ctx = window.S?.ctx, lat = ctx ? `${Math.round(((ctx.baseLatency || 0) + (ctx.outputLatency || 0)) * 1000)} ms` : 'n/a';
      hud.textContent = `${fps} fps · worst frame ${worst} ms · ${janky} slow frames (5 s)\nlong tasks ${perf.long.length} · memory ${mem} · audio latency ${lat}`;
      hud.classList.toggle('bad', worst > 50 || perf.long.length > 0);
    }
    hudRaf = requestAnimationFrame(hudFrame);
  }
  function toggleHud() {
    if (hud) { hud.remove(); hud = null; cancelAnimationFrame(hudRaf); clearInterval(hudTimer); return; }
    hud = document.createElement('pre'); hud.className = 'perf-hud'; hud.setAttribute('aria-live', 'off');
    document.body.append(hud); hudRaf = requestAnimationFrame(hudFrame);
    hudTimer = setInterval(() => log('info', `perf: ${hud?.textContent.replace(/\n/g, ' · ')}`), 60_000);
    log('info', 'performance monitor on');
  }
  addEventListener('keydown', e => { if (e.ctrlKey && e.shiftKey && (e.key === 'F' || e.key === 'f')) { e.preventDefault(); toggleHud(); } });
  window.ContourDiag = { log, toggleHud };
})();
