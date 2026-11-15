// Search song: search YouTube and download a song in one click (see src-tauri/src/downloader.rs).
// The Search song buttons appear only when this build carries yt-dlp and ffmpeg.
'use strict';
(() => {
  const $d = id => document.getElementById(id);
  const sheet = $d('yt-sheet'), input = $d('yt-query'), list = $d('yt-results'), note = $d('yt-note');
  let searchSeq = 0, downloading = null, results = [], sel = -1, lastAction = null, typeTimer = 0, shownFor = '';
  let target = null; // where a download goes: the main song (default) or a Mashup card
  const cache = new Map(); // query → results (searches repeat instantly)
  const RECENT = 'contour.downloader.recent';
  const fmtDur = s => (s > 0 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : 'Live');
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  let swapping = Promise.resolve();
  /** Replace the list's contents without a jump: fade the old rows out, glide the height, let the new ones cascade in. */
  function setList(html) {
    swapping = swapping.then(async () => {
      const h0 = list.offsetHeight;
      if (list.children.length && !calm()) await list.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: 'cubic-bezier(.5,0,.75,0)' }).finished.catch(() => {});
      list.innerHTML = html;
      if (calm()) return;
      const h1 = list.offsetHeight;
      if (Math.abs(h1 - h0) > 2) list.animate([{ height: `${h0}px` }, { height: `${h1}px` }], { duration: 340, easing: 'cubic-bezier(.16,1,.3,1)' });
    });
    return swapping;
  }
  const recent = () => { try { return JSON.parse(localStorage.getItem(RECENT) || '[]'); } catch { return []; } };
  const remember = q => { try { localStorage.setItem(RECENT, JSON.stringify([q, ...recent().filter(x => x.toLowerCase() !== q.toLowerCase())].slice(0, 6))); } catch { /* fine */ } };

  // ── terms: accepted once (per version), before the first search ──
  const TERMS_KEY = 'contour.downloader.terms', TERMS_VERSION = '1';
  const accepted = () => { try { return JSON.parse(localStorage.getItem(TERMS_KEY) || 'null')?.version === TERMS_VERSION; } catch { return false; } };
  const terms = $d('yt-terms'), agree = $d('yt-agree'), accept = $d('yt-terms-accept');
  let afterAccept = null;
  function showTerms(then) {
    afterAccept = then || null;
    agree.checked = accepted();
    accept.disabled = !agree.checked;
    accept.textContent = accepted() ? 'Close' : 'Accept';
    terms.hidden = false;
    requestAnimationFrame(() => { terms.classList.add('open'); (accepted() ? accept : agree).focus(); });
  }
  function hideTerms() { terms.classList.remove('open'); setTimeout(() => (terms.hidden = true), 180); }
  agree.addEventListener('change', () => { accept.disabled = !agree.checked; });
  accept.addEventListener('click', () => {
    if (!agree.checked) return;
    try { localStorage.setItem(TERMS_KEY, JSON.stringify({ version: TERMS_VERSION, at: new Date().toISOString() })); } catch { /* storage unavailable */ }
    hideTerms();
    const then = afterAccept; afterAccept = null;
    then?.();
  });
  $d('yt-terms-cancel').addEventListener('click', () => { afterAccept = null; hideTerms(); });
  terms.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); afterAccept = null; hideTerms(); } });
  terms.addEventListener('mousedown', e => { if (e.target === terms) { afterAccept = null; hideTerms(); } });

  function open(to = null) {
    if (S.busy || S.preflighting) return;
    target = to;
    if (!accepted()) { showTerms(() => open(to)); return; } // the terms come first, once
    sheet.hidden = false;
    if (!input.value.trim()) showRecent();
    requestAnimationFrame(() => { sheet.classList.add('open'); input.focus(); input.select(); });
  }
  // other screens (the Library) can open the search with a query
  window.ContourDownloader = { open(query) { if (query) input.value = query; open(); if (query) input.dispatchEvent(new Event('input')); } };
  function close() {
    if (downloading) return; // a running download keeps the panel; Cancel first
    clearTimeout(typeTimer);
    sheet.classList.remove('open');
    setTimeout(() => (sheet.hidden = true), 180);
  }
  /** A message under the results, optionally with buttons (Retry, Update downloader). */
  function say(text, actions = []) {
    note.innerHTML = '';
    if (!text) return;
    const span = document.createElement('span'); span.textContent = text; note.append(span);
    for (const [label, fn] of actions) { const b = document.createElement('button'); b.type = 'button'; b.className = 'ghost tiny'; b.textContent = label; b.onclick = fn; note.append(b); }
    if (!calm()) note.animate([{ opacity: 0, transform: 'translateY(5px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.16,1,.3,1)' });
  }
  const outdated = e => /bot|sign in|403|unable to extract|update/i.test(String(e));
  function failed(e, retry) {
    const acts = [['Retry', retry]];
    if (outdated(e)) acts.push(['Update downloader', updateTool]);
    say(String(e), acts);
  }
  async function updateTool() {
    say('Updating the downloader…');
    try { say(await invoke('yt_update'), lastAction ? [['Retry', lastAction]] : []); } catch (e) { say(String(e)); }
  }
  function showRecent() {
    const r = recent();
    results = []; sel = -1;
    setList(r.length ? `<li class="yt-recent"><span>Recent</span>${r.map((q, i) => `<button type="button" class="chip" data-q="${esc(q)}" style="--i:${i}">${esc(q)}</button>`).join('')}</li>` : '<li class="yt-hint">Type a song or an artist. Results appear as you type.</li>')
      .then(() => list.querySelectorAll('[data-q]').forEach(b => b.addEventListener('click', () => { input.value = b.dataset.q; search(); })));
  }
  async function search() {
    const q = input.value.trim();
    clearTimeout(typeTimer);
    if (!accepted()) return;
    if (q.length < 2) { showRecent(); return; }
    if (!navigator.onLine) { setList(''); say("You're offline. Connect to the internet to search."); return; }
    const seq = ++searchSeq;
    lastAction = search;
    say('');
    const hit = cache.get(q.toLowerCase());
    if (hit) { show(hit, q); remember(q); return; }
    setList(Array.from({ length: 6 }, (_, i) => `<li class="yt-row skeleton" style="--i:${i}"><span class="yt-thumb"></span><span class="yt-meta"><b></b><i></i></span></li>`).join(''));
    try {
      const r = await invoke('yt_search', { query: q });
      if (seq !== searchSeq) return; // a newer search is on its way
      cache.set(q.toLowerCase(), r);
      if (cache.size > 30) cache.delete(cache.keys().next().value);
      if (r.length) remember(q);
      show(r, q);
    } catch (e) {
      if (seq !== searchSeq || /superseded/.test(String(e))) return;
      setList('');
      failed(e, search);
    }
  }
  async function show(r, q = '') {
    results = r; sel = r.length ? 0 : -1; shownFor = q.toLowerCase();
    if (!r.length) { setList(''); say('No results. Try different words.'); return; }
    await setList(r.map((x, i) => `<li class="yt-row" data-id="${esc(x.id)}" style="--i:${Math.min(i, 12)}" aria-selected="${i === 0}">
        <span class="yt-thumb"><img src="${esc(x.thumb)}" alt="" loading="lazy" decoding="async"><span class="yt-dur">${fmtDur(x.duration)}</span></span>
        <span class="yt-meta"><b>${esc(x.title)}</b><i>${esc(x.channel)}</i></span>
        <span class="yt-act"><button type="button" class="primary yt-get">Download</button>
        <span class="yt-progress"><span class="yt-bar"><i></i></span><span class="yt-stage">Starting</span><button type="button" class="ghost yt-cancel">Cancel</button></span></span>
      </li>`).join(''));
    list.querySelectorAll('.yt-row').forEach((row, i) => {
      const img = row.querySelector('img');
      const ready = () => row.querySelector('.yt-thumb').classList.add('loaded');
      img.addEventListener('load', ready, { once: true });
      img.addEventListener('error', () => { row.querySelector('.yt-thumb').classList.add('missing'); ready(); }, { once: true }); // a tidy tile instead of a broken image
      if (img.complete && img.naturalWidth) ready();
      row.querySelector('.yt-get').addEventListener('click', e => { e.stopPropagation(); download(row); });
      row.addEventListener('dblclick', () => download(row));
      row.addEventListener('mouseenter', () => select(i, false));
      row.querySelector('.yt-cancel').addEventListener('click', e => { e.stopPropagation(); invoke('yt_cancel'); });
    });
  }
  function select(i, scroll = true) {
    const rows = list.querySelectorAll('.yt-row:not(.skeleton)');
    if (!rows.length) return;
    sel = Math.max(0, Math.min(rows.length - 1, i));
    rows.forEach((r, k) => r.setAttribute('aria-selected', String(k === sel)));
    if (scroll) rows[sel].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  async function download(row) {
    if (downloading) return;
    if (!navigator.onLine) { say("You're offline. Connect to the internet to download."); return; }
    downloading = row;
    lastAction = () => download(row);
    sheet.classList.add('busy');
    row.classList.add('active'); // Download fades away as the progress bar fades in
    say('');
    try {
      const path = await invoke('yt_download', { id: row.dataset.id });
      row.classList.add('done');
      row.querySelector('.yt-stage').textContent = 'Ready';
      await new Promise(r => setTimeout(r, 450)); // a brief moment of "done"
      downloading = null;
      sheet.classList.remove('busy');
      close();
      if (target) await target(path); // e.g. into a Mashup card
      else {
        const mode = S.mode;
        await loadPath(path);
        if (mode !== 'simple' && S.mode !== mode) setMode(mode); // stay in the mode you searched from
      }
    } catch (e) {
      downloading = null;
      sheet.classList.remove('busy');
      row.classList.remove('active', 'done');
      setTimeout(() => { row.querySelector('.yt-bar i').style.transform = 'scaleX(0)'; }, 300);
      if (!/cancel/i.test(String(e))) failed(e, () => download(row));
    }
  }
  listen('dl-progress', ({ payload: p }) => {
    if (!downloading) return;
    downloading.querySelector('.yt-bar i').style.transform = `scaleX(${p.fraction.toFixed(3)})`;
    downloading.querySelector('.yt-stage').textContent = p.stage === 'Downloading' ? `Downloading · ${Math.round((p.fraction / 0.9) * 100)}%` : p.stage === 'Done' ? 'Ready' : p.stage;
  });
  input.addEventListener('input', () => { clearTimeout(typeTimer); typeTimer = setTimeout(search, 650); }); // search as you type
  input.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      // new words: search; the results already match what's typed: download the highlighted one
      const same = results.length && sel >= 0 && input.value.trim().toLowerCase() === shownFor;
      if (same) download(list.querySelectorAll('.yt-row:not(.skeleton)')[sel]); else search();
    }
    else if (e.key === 'ArrowDown') { e.preventDefault(); select(sel + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); select(sel - 1); }
    else if (e.key === 'Escape') close();
  });
  sheet.addEventListener('keydown', e => {
    if (e.key === 'Escape') close();
    if (e.target === input) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); select(sel + 1); }
    if (e.key === 'ArrowUp') { e.preventDefault(); select(sel - 1); }
    if (e.key === 'Enter' && sel >= 0) { const row = list.querySelectorAll('.yt-row:not(.skeleton)')[sel]; if (row) download(row); }
  });
  $d('yt-search-go').addEventListener('click', search);
  $d('yt-terms-link').addEventListener('click', () => showTerms(null));
  if (window.ContourIcons) $d('yt-close').innerHTML = window.ContourIcons.svg('close'); // the same close as the rest of the app
  $d('yt-close').addEventListener('click', close);
  sheet.addEventListener('mousedown', e => { if (e.target === sheet) close(); });
  window.addEventListener('beforeunload', () => { invoke('yt_cancel').catch(() => {}); }); // closing the window stops downloads
  // ── the Search buttons: wherever a song is chosen (only in builds that carry the tools) ──
  const ICON = window.ContourIcons?.svg('search') || '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m10.6 10.6 3.4 3.4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
  function makeButton(label, cls, to, withIcon = true) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = `${cls} yt-open`;
    b.innerHTML = `${withIcon ? ICON : ''}<span>${label}</span>`;
    b.title = 'Find a song on YouTube and download it in one click';
    b.addEventListener('click', () => open(to));
    return b;
  }
  function place() {
    // Simple: beside Choose a song, in one row
    const choose = $d('choose');
    if (choose && !choose.parentElement.classList.contains('cta-row')) {
      const row = document.createElement('div'); row.className = 'cta-row';
      choose.before(row); row.append(choose, makeButton('Search song', 'ghost', null));
    }
    // Sing: beside Choose a song
    const sc = $d('sing-choose');
    if (sc && !sc.nextElementSibling?.classList.contains('yt-open')) sc.after(makeButton('Search song', sc.className, null));
    // Studio: under Import song… in the side panel
    const st = $d('studio-choose');
    if (st && !st.nextElementSibling?.classList.contains('yt-open')) st.after(makeButton('Search song…', st.className.replace('primary', 'ghost'), null, false));
    // Mashup: a Search… on each card, loading into that card
    document.querySelectorAll('.mash-slot').forEach(card => {
      const pick = card.querySelector('.mash-pick');
      if (pick && !card.querySelector('.yt-open')) {
        // Search… and Choose… share the card's top-right corner
        const acts = document.createElement('div'); acts.className = 'mash-acts';
        pick.before(acts);
        acts.append(makeButton('Search…', 'ghost mash-search', p => mashLoad(card.dataset.slot, p), false), pick);
      }
    });
    // Studio's empty state is drawn on demand: add a Search there whenever it appears
    document.querySelectorAll('.empty-actions').forEach(box => {
      if (!box.querySelector('.yt-open')) box.append(makeButton('Search song', 'ghost', null));
    });
  }
  invoke('yt_available').then(ok => {
    if (!ok) return;
    place();
    new MutationObserver(() => { if (document.querySelector('.empty-actions:not(:has(.yt-open))')) place(); }).observe(document.body, { childList: true, subtree: true });
  }).catch(() => {});
})();
