// Contour · desktop-app behaviour: none of the web browser's own menus, shortcuts or navigation.
// Contour's own handlers run first; these only stop what nothing in the app has handled.
'use strict';
(() => {
  const editable = el => el?.closest?.('textarea, [contenteditable=""], [contenteditable="true"], input:not([type]), input[type=text], input[type=search], input[type=email], input[type=url], input[type=number], input[type=password]');
  // the browser's right-click menu: only in text fields (cut, copy, paste); Contour's own menus are unaffected
  addEventListener('contextmenu', e => { if (!e.defaultPrevented && !editable(e.target)) e.preventDefault(); });
  // browser shortcuts that would reload, print, search or navigate the app
  addEventListener('keydown', e => {
    if (e.defaultPrevented) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key, ctrl = e.ctrlKey || e.metaKey;
    const browser =
      k === 'F5' || k === 'F3' || k === 'F7' || k === 'BrowserBack' || k === 'BrowserForward' || k === 'BrowserRefresh' ||
      (ctrl && ['r', 'p', 'f', 'g', 'u', 'j', 'h', 'o', 'n', 't'].includes(k)) ||
      (ctrl && e.shiftKey && ['r', 'i', 'j', 'c', 'delete'].includes(k)) ||
      (e.altKey && (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'Home'));
    if (browser && !(editable(e.target) && ctrl && !e.shiftKey && ['f', 'g'].includes(k))) e.preventDefault();
  });
  // the mouse's back and forward buttons must not leave the app
  const nav = e => { if (e.button === 3 || e.button === 4) e.preventDefault(); };
  addEventListener('mouseup', nav); addEventListener('mousedown', nav); addEventListener('auxclick', nav);
  // images and links don't drag out like web content (Contour's own draggable items still do)
  addEventListener('dragstart', e => { const el = e.target; if (el?.closest && el.closest('img, a') && !el.closest('[draggable="true"]')) e.preventDefault(); });
})();
