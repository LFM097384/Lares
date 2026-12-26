// Ember Hub · a small window that stays on top of the call (Document Picture-in-Picture; Chrome and Edge on a computer):
// the time, how loud each side is, pause and finish. It shows the same recording as the page; closing it stops nothing.
import { h } from './dom.js';
import { t, getLang } from './i18n.js';

export const miniOffered = () => 'documentPictureInPicture' in window;
/** openMini({rec, clock, level, onpause, onfinish}) → a function that closes it. Needs a click. */
export async function openMini({ rec, clock, level, onpause, onfinish, onclose }) {
  const w = await documentPictureInPicture.requestWindow({ width: 300, height: 140 }), d = w.document;
  d.documentElement.lang = getLang() === 'zh' ? 'zh-CN' : 'en'; d.documentElement.dataset.theme = document.documentElement.dataset.theme; d.title = t('rec.on');
  d.head.append(Object.assign(d.createElement('link'), { rel: 'stylesheet', href: new URL('/style.css', location.origin).href }));
  const time = h('div', { class: 'rec-time', role: 'timer' }), dot = h('span', { class: 'rec-dot' }), bars = Array.from({ length: rec.channels }, () => h('i'));
  const pause = h('button', { class: 'btn', type: 'button', id: 'mini-pause', onclick: async () => { pause.disabled = true; await onpause(); pause.disabled = false; draw(); } });
  const finish = h('button', { class: 'btn primary', type: 'button', id: 'mini-finish', onclick: async () => { finish.disabled = pause.disabled = true; finish.textContent = t('rec.finishing'); if (!await onfinish()) { finish.disabled = pause.disabled = false; finish.textContent = t('mini.finish'); } } }, t('mini.finish'));
  d.body.className = 'mini'; d.body.append(h('div', { class: 'mini-top' }, dot, time, h('div', { class: 'mini-bars', 'aria-hidden': 'true' }, bars.map((b) => h('span', { class: 'track' }, b)))), h('div', { class: 'mini-go' }, finish, pause));
  function draw() {
    if (rec.ended) { close(); return; }
    time.textContent = clock(rec.seconds); dot.classList.toggle('live', !rec.paused); pause.textContent = t(rec.paused ? 'rec.resume' : 'rec.pause');
    bars.forEach((b, i) => { b.style.transform = `scaleX(${rec.paused ? 0 : level(i).toFixed(3)})`; });
  }
  const k = setInterval(draw, 200); draw();
  const close = () => { clearInterval(k); w.close(); };
  w.addEventListener('pagehide', () => { clearInterval(k); onclose?.(); });
  return close;
}
