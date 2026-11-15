// Contour · song names and covers: "Arijit_Singh_-_Channa_Mereya_Lyrical_Video_… [jglVv0JfZUc].mp3"
// reads as "Channa Mereya" by "Arijit Singh". The full file name stays available as a tooltip.
'use strict';
(() => {
  // labels that mark the end of a title; anything after them is credits
  const NOISE = /\b(?:official\s+(?:music\s+)?(?:video|audio|version|lyric(?:al)?\s+video|visuali[sz]er)|lyric(?:al)?s?\s+video|lyrical|full\s+(?:video|song|audio)|video\s+song|audio\s+song|music\s+video|lyrics?|visuali[sz]er|hd|4k|1080p|720p)\b/i;
  function prettySong(raw) {
    let s = String(raw || '').split(/[\\/]/).pop();
    s = s.replace(/\.[a-z0-9]{2,5}$/i, '');                      // extension
    // yt-dlp swaps characters Windows forbids for look-alikes (：｜＂？⧸＊＜＞⧹): read them as the originals
    s = s.replace(/[：｜＂？⧸＊＜＞⧹]/g, ch => ({ '：': ':', '｜': '|', '＂': '"', '？': '?', '⧸': '/', '＊': '*', '＜': '<', '＞': '>', '⧹': '\\' }[ch]));
    s = s.replace(/\s*[[(][A-Za-z0-9_-]{11}[\])]\s*$/, '');      // a YouTube id
    s = s.replace(/_/g, ' ').replace(/["“”«»]/g, ' ').replace(/\s+/g, ' ').trim();
    s = s.replace(/^(?:\d{1,3}\s*[-.)_]\s+|\d{1,3}[._]|0\d\s+)(?=\S)/, ''); // a track number ("01 - ", "01. ", "1) ", "01 "), not "7 Rings"
    // "Full Song: O Saki Saki | Batla House | Nora Fatehi, …": drop the label, keep the title and the next part
    s = s.replace(/^(?:full\s+(?:video|song|audio)|video\s+song|audio\s+song|lyrical(?:\s+video)?|official\s+(?:video|audio))\s*[:：\-–|｜]\s*/i, '');
    const bars = s.split(/\s*[|｜]\s*/).map(x => x.trim()).filter(Boolean);
    if (bars.length > 1) { const p = prettySong(bars[0] + '.mp3'); return { title: p.title, artist: p.artist || (bars[1].length <= 40 ? bars[1] : '') }; }
    const m = s.match(NOISE);
    if (m && m.index > 0) s = s.slice(0, m.index);
    s = s.replace(/[\s|\-–—:,([]+$/, '').replace(/\(\s*\)|\[\s*\]/g, '').trim();
    let artist = '', title = s;
    const parts = s.split(/\s+[-–—|]\s+/);
    if (parts.length >= 2 && parts[0].length <= 60) { artist = parts[0].trim(); title = parts.slice(1).join(' – ').trim(); }
    return { title: title || String(raw || ''), artist };
  }
  const label = raw => { const p = prettySong(raw); return p.artist ? `${p.title} · ${p.artist}` : p.title; };

  // the cover on Sing's start screen: the file's art, or a tile in the song's colours
  let coverFor = '', coverUrl = '';
  async function showCover(path, name) {
    const box = document.getElementById('sing-cover');
    if (!box) return;
    const img = box.querySelector('img'), mark = box.querySelector('.sing-cover-mark');
    mark.textContent = (prettySong(name).title.match(/[\p{L}\p{N}]/u) || ['♪'])[0].toUpperCase();
    if (path === coverFor) return;
    coverFor = path;
    img.hidden = true; box.classList.remove('has-art');
    if (!path || !window.__TAURI__) return;
    let bytes = await window.__TAURI__.core.invoke('cover_art', { path }).catch(() => null);
    if (path !== coverFor) return;
    if (Array.isArray(bytes)) bytes = new Uint8Array(bytes);
    img.onload = () => { img.hidden = false; box.classList.add('has-art'); };
    if (bytes && bytes.byteLength) {
      if (coverUrl) URL.revokeObjectURL(coverUrl);
      coverUrl = URL.createObjectURL(new Blob([bytes]));
      img.onerror = null;
      img.src = coverUrl;
      return;
    }
    // a song from Search song without art inside: its YouTube thumbnail, by the id in its file name
    const id = String(path).match(/\[([A-Za-z0-9_-]{11})\]\.[a-z0-9]{2,5}$/i)?.[1];
    if (!id) return;
    const sizes = ['maxresdefault', 'hqdefault'];
    img.onerror = () => { const next = sizes.shift(); if (next && path === coverFor) img.src = `https://i.ytimg.com/vi/${id}/${next}.jpg`; };
    img.src = `https://i.ytimg.com/vi/${id}/${sizes.shift()}.jpg`;
  }
  addEventListener('DOMContentLoaded', () => {
    const g = document.getElementById('sing-guide'), gv = document.getElementById('sing-guide-v');
    const showGuide = () => { if (g && gv) gv.textContent = `${g.value}%`; };
    g?.addEventListener('input', showGuide); showGuide();
  });
  window.prettySong = prettySong;
  window.songLabel = label;
  window.ContourSongInfo = { prettySong, label, showCover };
})();
