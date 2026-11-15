// Contour · the Library: every song you've opened or downloaded, with its cover, as a bending glass
// carousel (FlexCarousel) or a gallery, filtered by a liquid-glass search bar. Ctrl+L or the header button.
'use strict';
(() => {
  const KEY = 'contour.library.v1', VIEW_KEY = 'contour.library.view';
  const core = () => window.__TAURI__?.core;
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };
  const save = db => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* storage full */ } };
  const fileName = p => String(p).split(/[\\/]/).pop();
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fold = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const ago = t => { if (!t) return ''; const s = (Date.now() - t) / 1000; return s < 3600 ? `${Math.max(1, Math.round(s / 60))} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : s < 30 * 86400 ? `${Math.round(s / 86400)} d ago` : new Date(t).toLocaleDateString(); };
  const MIN_CAROUSEL = 4; // with fewer songs a looping carousel would show the same cover twice

  // every song you open is remembered (no limit, unlike Recent)
  function remember(path, name) {
    if (!path) return;
    const db = load(), now = Date.now(), e = db[path] || { path, added: now, plays: 0 };
    e.name = name || e.name || fileName(path); e.last = now; e.plays = (e.plays || 0) + 1; delete e.hidden;
    db[path] = e; save(db);
  }
  function forget(path, hide) { const db = load(); if (hide) db[path] = { ...(db[path] || { path, name: fileName(path) }), hidden: true }; else delete db[path]; save(db); }
  let lastSeen = '';
  setInterval(() => { const p = window.S?.source?.path; if (p && p !== lastSeen) { lastSeen = p; remember(p, S.source.name); } }, 800);

  // covers: embedded/saved-beside art, then the YouTube thumbnail, then a tile in the song's own colour.
  // Fetched four at a time, and in the gallery only as they scroll into view.
  const covers = new Map(), pending = new Map();
  let running = 0; const queue = [];
  const pump = () => { while (running < 4 && queue.length) { const job = queue.shift(); running++; job().finally(() => { running--; pump(); }); } };
  const toData = (src, size = 512, band = null) => { const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d');
    const sy = band ? band[0] : 0, sw = src.width, sh = band ? band[1] : src.height, k = Math.max(size / sw, size / sh);
    g.drawImage(src, 0, sy, sw, sh, (size - sw * k) / 2, (size - sh * k) / 2, sw * k, sh * k); return c.toDataURL('image/jpeg', 0.86); };
  function tile(title) {
    let hsh = 0; for (const ch of title) hsh = (hsh * 31 + ch.codePointAt(0)) >>> 0;
    const hue = hsh % 360, c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d');
    const bg = g.createLinearGradient(0, 0, 512, 512); bg.addColorStop(0, `hsl(${hue} 55% 34%)`); bg.addColorStop(1, `hsl(${(hue + 40) % 360} 60% 12%)`);
    g.fillStyle = bg; g.fillRect(0, 0, 512, 512);
    const glow = g.createRadialGradient(150, 120, 10, 150, 120, 380); glow.addColorStop(0, `hsla(${hue} 90% 70% / .55)`); glow.addColorStop(1, 'transparent');
    g.fillStyle = glow; g.fillRect(0, 0, 512, 512);
    g.fillStyle = 'rgba(255,255,255,.07)';
    for (let y = 14; y < 512; y += 22) for (let x = 14; x < 512; x += 22) { const r = 1 + 4 * Math.max(0, Math.sin(x / 70 + y / 110 + hue)); g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); }
    const letter = (title.match(/[\p{L}\p{N}]/u) || ['♪'])[0].toUpperCase();
    g.fillStyle = 'rgba(255,255,255,.92)'; g.font = '700 230px "Inter", system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowColor = `hsla(${hue} 90% 60% / .6)`; g.shadowBlur = 40; g.fillText(letter, 256, 270);
    return c.toDataURL('image/jpeg', 0.86);
  }
  async function fetchCover(item) {
    let url = null;
    try {
      let bytes = await core()?.invoke('cover_art', { path: item.path });
      if (Array.isArray(bytes)) bytes = new Uint8Array(bytes);
      if (bytes && bytes.byteLength) url = toData(await createImageBitmap(new Blob([bytes])));
    } catch { /* no art */ }
    if (!url) {
      const id = String(item.path).match(/\[([A-Za-z0-9_-]{11})\]\.[a-z0-9]{2,5}$/i)?.[1];
      if (id) url = await new Promise(res => { const img = new Image(); img.crossOrigin = 'anonymous';
        // YouTube's 4:3 thumbnail letterboxes the video (crop to it); its grey "no thumbnail" placeholder is 120×90 (skip it)
        img.onload = () => { if (img.naturalWidth <= 120) return res(null); try { res(toData(img, 512, [img.naturalHeight * 0.125, img.naturalHeight * 0.75])); } catch { res(null); } };
        img.onerror = () => res(null); img.src = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`; setTimeout(() => res(null), 6000); });
    }
    return url || tile(item.title);
  }
  function cover(item) {
    if (covers.has(item.path)) return Promise.resolve(covers.get(item.path));
    if (!pending.has(item.path)) pending.set(item.path, new Promise(res => { queue.push(() => fetchCover(item).then(u => { covers.set(item.path, u); pending.delete(item.path); res(u); })); pump(); }));
    return pending.get(item.path);
  }

  // the screen
  const root = document.createElement('section');
  root.className = 'library'; root.id = 'library'; root.hidden = true; root.setAttribute('aria-label', 'Library');
  root.innerHTML = `
    <svg width="0" height="0" style="position:absolute" aria-hidden="true"><filter id="lg-refract" x="0" y="0" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency="0.006 0.012" numOctaves="2" seed="7" result="n"/><feGaussianBlur in="n" stdDeviation="2" result="b"/>
      <feDisplacementMap in="SourceGraphic" in2="b" scale="9" xChannelSelector="R" yChannelSelector="G"/></filter></svg>
    <header class="lib-head">
      <div class="lib-titles"><h2>Library</h2><span class="lib-count" id="lib-count"></span></div>
      <label class="glass-search" id="lib-search-box">
        <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.6"/><path d="m10.6 10.6 3 3"/></svg>
        <input id="lib-search" type="search" placeholder="Search your songs" autocomplete="off" spellcheck="false" aria-label="Search your songs">
        <button type="button" class="glass-clear" id="lib-clear" aria-label="Clear the search" hidden>×</button>
      </label>
      <div class="lib-tools">
        <button type="button" class="ghost lib-import" id="lib-import-folder" title="Add every song in a folder, such as an album"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2.8 6.2c0-1 .8-1.8 1.8-1.8h3.3l1.7 1.9h5.8c1 0 1.8.8 1.8 1.8v6.3c0 1-.8 1.8-1.8 1.8H4.6c-1 0-1.8-.8-1.8-1.8Z"/><path d="M10 9.2v4.4M7.8 11.4h4.4"/></svg><span>Import folder</span></button>
        <div class="lib-views" role="radiogroup" aria-label="View">
          <i class="lib-views-pill" aria-hidden="true"></i>
          <button type="button" role="radio" data-view="carousel" title="Carousel"><svg viewBox="0 0 20 20" aria-hidden="true"><rect x="6" y="4" width="8" height="12" rx="1.8"/><path d="M3 6.5v7M17 6.5v7"/></svg></button>
          <button type="button" role="radio" data-view="gallery" title="Gallery"><svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="3" width="6" height="6" rx="1.4"/><rect x="11" y="3" width="6" height="6" rx="1.4"/><rect x="3" y="11" width="6" height="6" rx="1.4"/><rect x="11" y="11" width="6" height="6" rx="1.4"/></svg></button>
        </div>
        <button type="button" class="icon-btn lib-close" id="lib-close" aria-label="Close the library" title="Close (Esc)"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8"/></svg></button>
      </div>
    </header>
    <div class="lib-stage" id="lib-stage"></div>
    <div class="lib-empty" id="lib-empty" hidden></div>
    <div class="lib-grid-head" id="lib-grid-head"><h3>All songs</h3></div>
    <ul class="lib-grid" id="lib-grid"></ul>`;
  document.body.append(root);
  const $l = id => root.querySelector('#' + id);
  const search = $l('lib-search'), stage = $l('lib-stage'), grid = $l('lib-grid');
  let all = [], shown = [], carousel = null, view = localStorage.getItem(VIEW_KEY) === 'gallery' ? 'gallery' : 'carousel', stageItemsKey = '';

  async function gather() {
    const db = load();
    const files = await core()?.invoke('library_files').catch(() => []) || [];
    for (const [path, name, modified] of files) if (!db[path]) db[path] = { path, name, added: modified, downloaded: true, plays: 0 };
    let list = Object.values(db).filter(e => !e.hidden);
    const seen = new Set(); list = list.filter(e => { const k = String(e.path).toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
    const exists = await core()?.invoke('paths_exist', { paths: list.map(e => e.path) }).catch(() => null);
    if (exists) list = list.filter((_, i) => exists[i]);
    return list.map(e => { const p = window.prettySong ? prettySong(e.name || fileName(e.path)) : { title: fileName(e.path), artist: '' };
      return { ...e, title: p.title, artist: p.artist || e.album || '', when: e.last || e.added || 0 }; }) // no artist in the name: the album (folder)
      .sort((a, b) => b.when - a.when);
  }
  const filter = q => { const f = fold(q).trim(); return f ? all.filter(s => fold(`${s.title} ${s.artist} ${fileName(s.path).replace(/\.[a-z0-9]{2,5}$/i, '')}`).includes(f)) : all; }; // not the extension (every .flac would match "la")
  const effectiveView = () => (shown.length < MIN_CAROUSEL ? 'gallery' : view);

  // the gallery: covers load as they scroll into view
  const io = new IntersectionObserver(entries => {
    for (const e of entries) if (e.isIntersecting) { const img = e.target; io.unobserve(img); const s = shown.find(x => x.path === img.dataset.path); if (s) cover(s).then(u => { img.src = u; img.closest('.lib-art')?.classList.add('ready'); }); }
  }, { root, rootMargin: '300px 0px' });
  function renderGrid(list) {
    io.disconnect();
    const now = window.S?.source?.path;
    grid.innerHTML = list.map((s, i) => `<li style="--i:${Math.min(i, 30)}"${fresh.has(s.path) ? ' class="fresh"' : ''}><button type="button" class="lib-card${s.path === now ? ' current' : ''}" data-i="${i}" title="${esc(s.path)}">
      <span class="lib-art"><img alt="" data-path="${esc(s.path)}">${s.path === now ? '<b class="lib-badge">Now open</b>' : ''}</span>
      <span class="lib-name">${esc(s.title)}</span><span class="lib-meta"><span>${esc(s.artist || (s.downloaded && !s.last ? 'Downloaded' : ''))}</span><i>${ago(s.when)}</i></span></button>
      <button type="button" class="lib-remove" data-i="${i}" aria-label="Remove ${esc(s.title)} from the Library" title="Remove from the Library">×</button></li>`).join('');
    grid.querySelectorAll('img[data-path]').forEach(img => { if (covers.has(img.dataset.path)) { img.src = covers.get(img.dataset.path); img.closest('.lib-art').classList.add('ready'); } else io.observe(img); });
    grid.querySelectorAll('.lib-card').forEach(b => b.addEventListener('click', () => openSong(list[+b.dataset.i])));
    grid.querySelectorAll('.lib-remove').forEach(b => b.addEventListener('click', e => {
      e.stopPropagation();
      const s = list[+b.dataset.i], li = b.closest('li');
      forget(s.path, !!s.downloaded); li.classList.add('leaving');
      setTimeout(() => { all = all.filter(x => x.path !== s.path); apply(true); toast(`${s.title} removed from the Library`); }, 260);
    }));
  }
  // the carousel (created only when shown; destroyed when hidden, so it never uses the GPU in the background)
  async function renderStage(list) {
    if (effectiveView() !== 'carousel' || root.hidden) { dropStage(); return; }
    const top = list.slice(0, 24), key = top.map(s => s.path).join('|');
    if (!window.FlexCarousel || !window.OGL) { view = 'gallery'; applyView(); return; }
    if (carousel && key === stageItemsKey) return;
    const items = await Promise.all(top.map(async s => ({ src: await cover(s), title: s.title, subtitle: s.artist || undefined, alt: s.title, song: s })));
    if (root.hidden || effectiveView() !== 'carousel') return;
    stageItemsKey = key;
    if (!carousel) {
      carousel = FlexCarousel(stage, { items, preset: 'liquid', intro: 'rise', fit: 'square', cardHeight: 0.56, gap: 18, radius: 16, squeeze: 0.18,
        focusOnClick: false, captions: true, label: 'Your songs', onSelect: (i, item) => openSong(item.song) });
      if (!carousel.supported) { carousel = null; view = 'gallery'; applyView(); }
    } else carousel.setItems(items);
  }
  let dropTimer = 0;
  function dropStage() { clearTimeout(dropTimer); if (!carousel) return; const c = carousel; carousel = null; stageItemsKey = ''; dropTimer = setTimeout(() => c.destroy(), 480); } // after the collapse
  function applyView() {
    const eff = effectiveView();
    root.dataset.view = eff;
    root.querySelectorAll('.lib-views button').forEach(b => { const on = b.dataset.view === eff; b.setAttribute('aria-checked', String(on)); b.classList.toggle('on', on); });
    const cb = root.querySelector('[data-view="carousel"]');
    cb.disabled = shown.length < MIN_CAROUSEL;
    cb.title = cb.disabled ? `The carousel needs at least ${MIN_CAROUSEL} songs` : 'Carousel';
    root.querySelector('.lib-views').style.setProperty('--pill', eff === 'gallery' ? '1' : '0');
    renderStage(shown);
  }
  let typeTimer = 0;
  function apply(keepStage) {
    shown = filter(search.value);
    $l('lib-clear').hidden = !search.value;
    $l('lib-count').textContent = all.length ? (search.value ? `${shown.length} of ${all.length}` : `${all.length} song${all.length === 1 ? '' : 's'}`) : '';
    const empty = $l('lib-empty');
    if (!all.length) {
      empty.hidden = false; $l('lib-grid-head').hidden = true; root.classList.add('is-empty');
      empty.innerHTML = `<div class="lib-empty-art" aria-hidden="true"><svg viewBox="0 0 20 20"><rect x="3" y="3" width="6" height="6" rx="1.6"/><rect x="11" y="3" width="6" height="6" rx="1.6"/><rect x="3" y="11" width="6" height="6" rx="1.6"/><rect x="11" y="11" width="6" height="6" rx="1.6"/></svg></div>
        <p>Songs you open, download or import appear here.</p><div><button type="button" class="primary" id="lib-import-empty">Import a folder</button><button type="button" class="ghost" id="lib-import">Import a song</button>${window.ContourDownloader ? '<button type="button" class="ghost" id="lib-find">Search song</button>' : ''}</div>`;
      empty.querySelector('#lib-import').onclick = () => { close(); document.getElementById('choose')?.click(); };
      empty.querySelector('#lib-import-empty').onclick = importFolder;
      empty.querySelector('#lib-find')?.addEventListener('click', () => { close(); ContourDownloader.open(); });
    } else if (!shown.length) {
      empty.hidden = false; $l('lib-grid-head').hidden = true; root.classList.remove('is-empty');
      empty.innerHTML = `<p>No songs match “${esc(search.value)}”.</p>${window.ContourDownloader ? `<div><button type="button" class="ghost" id="lib-find">Search YouTube for “${esc(search.value)}”</button></div>` : ''}`;
      empty.querySelector('#lib-find')?.addEventListener('click', () => { const q = search.value; close(); ContourDownloader.open(q); });
    } else { empty.hidden = true; $l('lib-grid-head').hidden = false; root.classList.remove('is-empty'); }
    renderGrid(shown);
    clearTimeout(typeTimer);
    if (keepStage === true) applyView(); else typeTimer = setTimeout(applyView, search.value ? 260 : 0);
  }
  // Import folder: every song in a folder (an album, with its Disc subfolders), in album order
  let fresh = new Set();
  async function importFolder() {
    const btn = $l('lib-import-folder');
    const dir = await core()?.invoke('pick_folder', { start: null }).catch(() => null);
    if (!dir) return;
    const album = String(dir).split(/[\\/]/).filter(Boolean).pop() || 'that folder';
    btn.disabled = true; btn.classList.add('working'); btn.querySelector('span').textContent = 'Adding…';
    try {
      const files = await core().invoke('scan_folder', { path: dir });
      if (!files.length) { toast(`No songs found in ${album}.`); return; }
      const db = load(), now = Date.now(), added = [];
      let had = 0;
      files.forEach(([path, name], i) => {
        if (db[path] && !db[path].hidden) { had++; return; }
        db[path] = { path, name, album, imported: true, plays: 0, added: now + (files.length - i) }; // track 1 first
        added.push(path);
      });
      save(db);
      fresh = new Set(added);
      if (search.value) search.value = ''; // show what arrived
      all = await gather(); apply();
      toast(added.length ? `Added ${added.length} song${added.length === 1 ? '' : 's'} from ${album}${had ? ` · ${had} already in your Library` : ''}` : `Every song in ${album} is already in your Library.`);
      setTimeout(() => { fresh = new Set(); grid.querySelectorAll('li.fresh').forEach(li => li.classList.remove('fresh')); }, 2600);
    } catch (e) { toast(`Couldn't import ${album}: ${e}`); }
    finally { btn.disabled = false; btn.classList.remove('working'); btn.querySelector('span').textContent = 'Import folder'; }
  }
  async function openSong(s) {
    if (!s) return;
    if (S.busy || S.preflighting) { toast('Finish or cancel the current job first, then open another song.'); return; }
    if (S.source?.path === s.path) { close(); return; } // already open
    const ok = await core()?.invoke('paths_exist', { paths: [s.path] }).then(r => r[0]).catch(() => true);
    if (!ok) { forget(s.path); all = all.filter(x => x.path !== s.path); apply(true); toast(`${s.title} has moved or been deleted, so it's gone from the Library.`); return; }
    root.classList.add('opening');
    try { await loadPath(s.path); } catch (e) { toast(`Couldn't open ${s.title}: ${e}`); }
    root.classList.remove('opening');
    if (S.source?.path === s.path) close(); // stays open if the song didn't load (or an unsaved-changes prompt was cancelled)
  }
  async function open() {
    if (!root.hidden && !root.classList.contains('closing')) return;
    clearTimeout(closeTimer); root.classList.remove('closing');
    root.style.setProperty('--lib-top', `${Math.round(document.querySelector('header')?.getBoundingClientRect().bottom || 0)}px`); // below the title bar
    root.hidden = false; document.getElementById('open-library')?.setAttribute('aria-pressed', 'true');
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add('open')));
    all = await gather(); apply();
    setTimeout(() => search.focus({ preventScroll: true }), 80);
  }
  let closeTimer = 0;
  function close() {
    if (root.hidden || root.classList.contains('closing')) return;
    root.classList.remove('open'); root.classList.add('closing');
    document.getElementById('open-library')?.setAttribute('aria-pressed', 'false');
    closeTimer = setTimeout(() => { root.hidden = true; root.classList.remove('closing'); dropStage(); }, 280);
  }
  search.addEventListener('input', () => apply());
  search.addEventListener('keydown', e => {
    if (e.key === 'Enter' && shown.length) openSong(effectiveView() === 'carousel' && carousel?.index >= 0 && !search.value ? shown[carousel.index] : shown[0]);
    if (e.key === 'ArrowDown' && effectiveView() === 'gallery') { e.preventDefault(); grid.querySelector('.lib-card')?.focus(); }
  });
  $l('lib-clear').addEventListener('click', () => { search.value = ''; apply(); search.focus(); });
  $l('lib-close').addEventListener('click', close);
  $l('lib-import-folder').addEventListener('click', importFolder);
  root.querySelectorAll('.lib-views button').forEach(b => b.addEventListener('click', () => {
    if (b.disabled || b.dataset.view === effectiveView()) return;
    view = b.dataset.view; try { localStorage.setItem(VIEW_KEY, view); } catch { /* fine */ }
    applyView();
  }));
  root.addEventListener('keydown', e => { if (e.key === 'Escape' && !document.querySelector('.modal:not([hidden])')) { e.stopPropagation(); if (search.value) { search.value = ''; apply(); } else close(); } });
  const box = $l('lib-search-box');
  box.addEventListener('pointermove', e => { const r = box.getBoundingClientRect(); box.style.setProperty('--mx', `${((e.clientX - r.left) / r.width) * 100}%`); box.style.setProperty('--my', `${((e.clientY - r.top) / r.height) * 100}%`); });
  document.getElementById('open-library')?.addEventListener('click', () => (root.hidden || root.classList.contains('closing') ? open() : close()));
  // going somewhere else closes the Library (dialogs like Settings simply open on top of it)
  document.getElementById('close-song')?.addEventListener('click', () => close());
  if (typeof window.setMode === 'function') { const setMode0 = window.setMode; window.setMode = (...a) => { close(); return setMode0(...a); }; } // any mode change, by click or shortcut
  document.addEventListener('contour:closed', () => close());
  addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === 'l' || e.key === 'L')) { e.preventDefault(); root.hidden || root.classList.contains('closing') ? open() : close(); } });
  addEventListener('resize', () => { if (!root.hidden) root.style.setProperty('--lib-top', `${Math.round(document.querySelector('header')?.getBoundingClientRect().bottom || 0)}px`); });
  window.ContourLibrary = { open, close, remember, importFolder, cover: (path, title) => cover({ path, title: title || (window.prettySong ? prettySong(path).title : path) }) };
})();
