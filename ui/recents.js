// Contour · Recent: the songs and projects you opened lately, at the bottom of Studio's right panel.
// One click reopens (unsaved changes still get the usual prompt); missing files leave the list.
'use strict';
(() => {
  const KEY = 'contour.recents.v1', MAX = 8;
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
  const save = list => { try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX))); } catch { /* storage full: fine */ } };
  const nameOf = path => String(path).split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
  function remember(kind, path) {
    if (!path) return;
    save([{ kind, path, name: nameOf(path), at: Date.now() }, ...load().filter(r => r.path !== path)]);
    render();
  }
  function forget(path) { save(load().filter(r => r.path !== path)); render(); }
  const ago = t => {
    const s = (Date.now() - t) / 1000;
    return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : s < 7 * 86400 ? `${Math.floor(s / 86400)} d ago` : new Date(t).toLocaleDateString();
  };
  const ICON = {
    song: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 9.2v-2.4M6.1 11.2V4.8M9 12.6V3.4M11.9 10.2V5.8"/></svg>',
    project: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.6" y="3.2" width="10.8" height="9.6" rx="2"/><path d="M2.6 6.4h10.8M2.6 9.6h10.8"/></svg>',
  };
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const panel = document.querySelector('aside.panel.delivery');
  const box = document.createElement('section');
  box.className = 'recents'; box.id = 'recents'; box.setAttribute('aria-label', 'Recent songs and projects');
  panel?.append(box);
  function render() {
    const list = load();
    box.hidden = !list.length;
    if (!list.length) { box.innerHTML = ''; return; }
    box.innerHTML = `<div class="recents-head"><h2>Recent</h2><button type="button" class="recents-all">See all</button><button type="button" class="recents-clear">Clear</button></div>
      <ul>${list.map(r => `<li><button type="button" class="recent" data-path="${esc(r.path)}" data-kind="${r.kind}" title="${esc(r.path)}">
        <span class="recent-ic">${ICON[r.kind] || ICON.song}</span><span class="recent-name">${esc(r.kind === 'song' && window.songLabel ? songLabel(r.name) : r.name)}</span><span class="recent-when">${ago(r.at)}</span></button></li>`).join('')}</ul>`;
    box.querySelector('.recents-clear').onclick = () => { save([]); render(); };
    box.querySelector('.recents-all').onclick = () => window.ContourLibrary?.open();
    box.querySelectorAll('.recent').forEach(b => b.addEventListener('click', () => reopen(b.dataset.kind, b.dataset.path)));
  }
  async function reopen(kind, path) {
    if (S.busy || S.preflighting) return;
    try {
      if (kind === 'project') await openProject(path); else await loadPath(path);
    } catch (e) {
      const msg = String(e);
      if (/not found|no such file|cannot find|does not exist|os error 2/i.test(msg)) { forget(path); toast("That file has moved or been deleted, so it's gone from Recent."); }
      else toast(msg);
    }
  }
  // what was opened: projects by their path, songs by theirs (a song opened from a project counts as the project)
  let lastSong = '', lastProject = '';
  setInterval(() => {
    if (typeof S === 'undefined') return;
    const project = S.projectPath || '', song = S.source?.path || '';
    if (project && project !== lastProject) { lastProject = project; lastSong = song; remember('project', project); return; }
    if (!project) lastProject = '';
    if (song && song !== lastSong && !project) { lastSong = song; remember('song', song); }
    if (!song) lastSong = '';
  }, 600);
  setInterval(render, 60000); // keep "5 min ago" honest
  render();
  window.ContourRecents = { remember, forget, list: load };
})();
