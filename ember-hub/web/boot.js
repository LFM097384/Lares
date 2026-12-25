// Ember Hub · runs before everything else, as a classic script in old syntax, so that no browser is left with a blank page:
//   · storage switched off (many WebViews inside apps): the page works on, it just remembers nothing
//   · plain http on another machine: the browser withholds its encryption, so say what to do
//   · a browser too old for the app: say so, and offer the full link to take elsewhere
// The key after '#' is never touched here; it must still be in the address when the person copies it.
(function () {
  'use strict';
  var doc = document, root = doc.documentElement;

  function memory() {
    var m = {};
    return {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; },
      setItem: function (k, v) { m[k] = String(v); }, removeItem: function (k) { delete m[k]; }, clear: function () { m = {}; },
      key: function (i) { return Object.keys(m)[i] || null; }, get length() { return Object.keys(m).length; }
    };
  }
  ['localStorage', 'sessionStorage'].forEach(function (name) {
    try { var s = window[name]; s.setItem('eh.probe', '1'); s.removeItem('eh.probe'); }
    catch (e) { try { Object.defineProperty(window, name, { value: memory(), configurable: true }); } catch (e2) { /* nothing more to do */ } }
  });

  // small things the organiser's pages use and browsers before 2022 lack
  function at(i) { i = Math.trunc(i) || 0; return this[i < 0 ? this.length + i : i]; }
  [Array.prototype, String.prototype].forEach(function (p) { if (!p.at) Object.defineProperty(p, 'at', { value: at, configurable: true, writable: true }); });
  if (!window.structuredClone) window.structuredClone = function (x) { return x === undefined ? x : JSON.parse(JSON.stringify(x)); }; // we only clone plain JSON

  var zh = true;
  try { var l = localStorage.getItem('eh.lang'); zh = l ? l === 'zh' : /^zh/i.test(navigator.language || ''); } catch (e) { /* keep zh */ }
  var words = zh ? {
    insecureT: '这个地址不安全，打不开',
    insecure: '纪要要在你的浏览器里解密。浏览器只在以 https:// 开头的网址上允许这样做，而这个地址以 http:// 开头。',
    insecure1: '请发给你链接的人换一个 https:// 开头的地址。', insecure2: '如果 Ember Hub 就装在你面前这台电脑上，请用 http://localhost 打开。',
    tryHttps: '换成 https:// 试试',
    oldT: '这个浏览器打不开', old: '它的版本太旧，缺少这个页面需要的功能。', old1: '复制完整的链接，在新版的 Chrome、Edge、Firefox 或 Safari 里打开。', old2: '如果是在微信、飞书、钉钉这样的应用里，先点右上角的菜单，再选「在浏览器打开」。',
    failT: '页面没有载入完', fail: '网络断了一下，或者这个浏览器的版本太旧。', again: '重新载入',
    copy: '复制完整的链接', copied: '已复制', select: '长按下面的地址，全选后复制：'
  } : {
    insecureT: 'This address is not secure, so it cannot open',
    insecure: 'Your browser decrypts the minutes itself, and it only does that on addresses that start with https://. This one starts with http://.',
    insecure1: 'Ask the person who sent the link for an https:// address.', insecure2: 'If Ember Hub runs on this very computer, open it at http://localhost.',
    tryHttps: 'Try it with https://',
    oldT: 'This browser cannot open it', old: 'It is too old and lacks what this page needs.', old1: 'Copy the full link and open it in a current Chrome, Edge, Firefox or Safari.', old2: 'If you are inside a chat app, open its menu (top right) and choose “Open in browser”.',
    failT: 'The page did not finish loading', fail: 'The connection dropped for a moment, or this browser is too old.', again: 'Load it again',
    copy: 'Copy the full link', copied: 'Copied', select: 'Press and hold the address below, select all, and copy it:'
  };

  function el(tag, cls, text) { var e = doc.createElement(tag); if (cls) e.className = cls; if (text) e.appendChild(doc.createTextNode(text)); return e; }
  function button(text, primary, fn) { var b = el('button', primary ? 'btn primary' : 'btn', text); b.type = 'button'; b.onclick = fn; return b; }
  function copyLink(box) {
    return button(words.copy, true, function () {
      var b = this, ta = el('textarea', 'input'); ta.value = location.href; ta.readOnly = true; box.appendChild(ta);
      ta.focus(); ta.select(); try { ta.setSelectionRange(0, ta.value.length); } catch (e) { /* old */ }
      var ok = false; try { ok = doc.execCommand('copy'); } catch (e) { /* not allowed */ }
      if (ok) { box.removeChild(ta); b.textContent = words.copied; } else box.insertBefore(el('p', '', words.select), ta);
    });
  }
  var shown = false;
  function page(kind) {
    if (shown) return; shown = true; root.setAttribute('data-blocked', kind);
    var draw = function () {
      var view = doc.getElementById('view'), box = el('div', 'narrow v-note'), row = el('div', 'row'), i, li;
      box.id = 'v-' + kind; root.lang = zh ? 'zh-CN' : 'en';
      box.appendChild(el('h1', '', words[kind + 'T'])); box.appendChild(el('p', 'lead', words[kind]));
      if (words[kind + '1']) { var ul = el('ul'); for (i = 1; i < 3; i++) { li = el('li', '', words[kind + i]); ul.appendChild(li); } box.appendChild(ul); }
      if (kind === 'insecure') row.appendChild(button(words.tryHttps, true, function () { location.href = location.href.replace(/^http:/, 'https:'); }));
      if (kind === 'fail') row.appendChild(button(words.again, true, function () { location.reload(); }));
      if (kind !== 'insecure') row.appendChild(copyLink(box));
      box.appendChild(row); while (view.firstChild) view.removeChild(view.firstChild); view.appendChild(box);
    };
    if (doc.getElementById('view') && doc.readyState !== 'loading') draw(); else doc.addEventListener('DOMContentLoaded', draw);
  }

  // AES and SHA-256 come from the browser; it withholds them on plain http
  if (!(window.crypto && (crypto.subtle || crypto.webkitSubtle))) { page(window.isSecureContext === false || (location.protocol === 'http:' && !/^(localhost|127\.|\[::1\])/.test(location.hostname)) ? 'insecure' : 'old'); return; }
  if (!('noModule' in doc.createElement('script'))) { page('old'); return; }
  // the app says so once its modules have run (window.emberHubRuns); a syntax error in one of them means an old browser
  window.addEventListener('error', function (e) { if (!window.emberHubRuns && e.message && /SyntaxError|is not a function/.test(e.message)) page('old'); });
  window.addEventListener('load', function () { setTimeout(function () { if (!window.emberHubRuns) page('fail'); }, 15000); });
})();
