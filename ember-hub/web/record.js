// Ember Hub · recording pages: the start panel on /new, /record/<id> (recording → waiting → who is who), and the list of unfinished ones.
import { t, tIn, getLang } from './i18n.js';
import './record-strings.js';
import { h } from './dom.js';
import { S, view, api, avatar, copy, ensureKey, errorBanner, fmtDate, myName, toast, SILENT_NAME } from './core.js';
import { lineIcon } from './marks.js';
import * as rec from './recorder.js';
import * as V from './voices.js';
import { openMini, miniOffered } from './mini.js';
import { flip } from './flip.js';
import { calm } from './minutes.js';

const clock = (s) => { const n = Math.max(0, Math.floor(s)), p = (x) => String(x).padStart(2, '0'); return n >= 3600 ? `${Math.floor(n / 3600)}:${p(Math.floor(n / 60) % 60)}:${p(n % 60)}` : `${p(Math.floor(n / 60))}:${p(n % 60)}`; };
const span = (s) => { const zh = getLang() === 'zh', m = Math.round(s / 60); return s < 60 ? (zh ? `${Math.round(s)} 秒` : `${Math.round(s)} s`) : m < 60 ? (zh ? `${m} 分钟` : `${m} min`) : (zh ? `${Math.floor(m / 60)} 小时 ${m % 60} 分` : `${Math.floor(m / 60)} h ${m % 60} min`); };
/** A hub on the public internet does not record: the audio must stay on the user's own computer. */
export const offered = () => !!S.config && !S.config.public && S.config?.recording !== false;
const mb = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${n >= 1e7 ? Math.round(n / 1e6) : (n / 1e6).toFixed(1)} MB`);
const localDay = (iso) => { const d = new Date(iso); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const every = (el, ms, fn) => { const k = setInterval(() => { if (!el.isConnected) clearInterval(k); else fn(); }, ms); return k; };
const say = (e) => { const k = `rec.e.${e.code}`; return t(k) === k ? t('err.generic', { e: e.message }) : t(k); };

// ---------- the speech models: a strip that shows itself only while something is missing ----------
export function modelStrip({ onReady } = {}) {
  const box = h('div', { class: 'rec-model', id: 'model', hidden: true }); let was = null;
  const draw = (s) => {
    box.hidden = s.state === 'ready'; box.dataset.state = s.state;
    if (s.state === 'ready') { if (was && was !== 'ready') onReady?.(); was = s.state; return; }
    was = s.state;
    const go = (label) => h('button', { class: 'btn sm', type: 'button', id: 'model-get', onclick: async () => { await ensureKey(); draw(await api('/api/speech', { method: 'POST' })); } }, label);
    if (s.state === 'unsupported') box.replaceChildren(h('p', {}, t('rec.modelNo')));
    else if (s.state === 'downloading') box.replaceChildren(
      h('p', {}, t('rec.modelGoing', { done: mb(s.done), total: mb(s.total) }), s.perSecond > 0 ? t('rec.modelRate', { rate: mb(s.perSecond) }) : ''),
      h('div', { class: 'bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(100 * s.done / s.total) }, h('i', { style: `width:${100 * s.done / s.total}%` })),
      h('button', { class: 'link small', type: 'button', onclick: async () => draw(await api('/api/speech', { method: 'DELETE' })) }, t('rec.modelStop')));
    else box.replaceChildren(h('p', { class: s.error ? 'err-text' : '' }, s.error ? t(s.error === 'disk_full' ? 'rec.modelDisk' : s.error === 'bad_checksum' ? 'rec.modelBad' : 'rec.modelFail') : t('rec.modelFirst', { size: mb(s.total) })), go(s.error || s.done ? t('rec.modelRetry') : t('rec.modelGet')));
  };
  const look = () => api('/api/speech').then(draw).catch(() => {});
  look(); every(box, 1500, () => { if (was !== 'ready' && was !== 'unsupported') look(); });
  return box;
}

// ---------- /new: start ----------
/** A sketch of Chrome's sharing window: people miss the sound switch, so it is the only thing in colour. */
const shareSketch = () => h('div', { class: 'share-fig', role: 'img', 'aria-label': t('rec.shareFig') },
  h('div', { class: 'sf-tabs', 'aria-hidden': 'true' }, h('span', {}, t('rec.figTab')), h('span', {}, t('rec.figWin')), h('span', { class: 'on' }, t('rec.figScreen'))),
  h('div', { class: 'sf-screen', 'aria-hidden': 'true' }, h('i')),
  h('div', { class: 'sf-foot', 'aria-hidden': 'true' }, h('span', { class: 'sf-switch' }), h('b', {}, t('rec.figAudio')), h('span', { class: 'sf-btn' }, t('rec.figShare'))));

/** The left door on /new: two kinds of meeting, each one click. What has to be known before recording comes on the next step. */
export function recordDoor({ go, onpick }) {
  if (!offered()) return null;
  const can = rec.support(), live = rec.active();
  const door = (...kids) => h('section', { class: 'door record', id: 'rec-new', 'aria-labelledby': 'rec-h' }, h('div', { class: 'door-h' }, h('h2', { id: 'rec-h' }, t('st.record'))), h('p', { class: 'door-p' }, t('st.recordNote')), ...kids);
  if (live) return door(h('div', { class: 'door-go' }, h('button', { class: 'btn primary lg', type: 'button', onclick: () => go(`/record/${live.id}`) }, t('rec.back'))));
  if (!can.secure || !can.mic) return door(h('p', { class: 'banner' }, t(can.secure ? 'rec.noMic' : 'rec.insecure')));
  const way = (m, ok) => h('button', { class: 'way', type: 'button', id: `rec-${m}`, disabled: !ok, onclick: () => onpick(m) }, h('b', {}, t(m === 'call' ? 'rec.modeCall' : 'rec.modeRoom')), h('small', {}, t(m === 'call' ? 'rec.modeCallNote' : 'rec.modeRoomNote')));
  return door(h('div', { class: 'ways' }, way('call', can.screen), way('room', true)), can.screen ? null : h('p', { class: 'small muted' }, t('rec.noScreen')));
}
/** Before the first second is recorded: tell the others, and for a call, where the sound switch is. Then one button. */
export function recordStep(mode, { go, back }) {
  const call = mode === 'call', err = h('div', { class: 'banner warn', role: 'alert', id: 'rec-error', hidden: true });
  const btn = h('button', { class: 'btn primary lg rec-start', id: 'rec-start', type: 'button' }, h('span', { class: 'rec-dot' }), h('span', {}, t('rec.start'))), label = btn.lastChild;
  btn.onclick = async () => {
    btn.disabled = true; label.textContent = t('rec.starting'); err.hidden = true;
    try {
      const r = await rec.start(mode, { prepare: ensureKey });
      api('/api/speech').then((s) => s.state === 'missing' && api('/api/speech', { method: 'POST' })).catch(() => {}); // recording needs it sooner or later; it runs alongside
      go(`/record/${r.id}`);
    } catch (e) { err.textContent = say(e); err.hidden = false; btn.disabled = false; label.textContent = t('rec.start'); err.scrollIntoView({ block: 'nearest' }); }
  };
  const item = (n, title, ...kids) => h('li', {}, h('span', { class: 'num', 'aria-hidden': 'true' }, n), h('div', {}, h('h2', {}, title), kids));
  return h('div', { class: 'rec-step', id: 'rec-step', 'data-mode': mode }, h('button', { class: 'link small quiet', type: 'button', id: 'rec-other', onclick: back }, `← ${t('st.back')}`), h('h1', {}, t(call ? 'rec.modeCall' : 'rec.modeRoom')),
    h('ol', { class: 'rec-before' },
      item('1', t('rec.tellH'), h('p', { class: 'muted' }, t('rec.tell')), h('blockquote', { id: 'rec-sentence' }, t('rec.sentence')), h('button', { class: 'btn sm', type: 'button', id: 'rec-copy', onclick: () => copy(t('rec.sentence'), t('rec.copied')) }, t('rec.copy'))),
      call ? item('2', t('st.shareH'), h('div', { class: 'share-how', id: 'share-how' }, h('p', {}, t('rec.shareHow')), shareSketch())) : item('2', t('st.placeH'), h('p', { class: 'muted' }, t('st.place')))),
    h('div', { class: 'row' }, btn), err, modelStrip(), call ? h('p', { class: 'small muted' }, t('rec.headset')) : null, h('p', { class: 'small muted' }, t('rec.truth'), ' ', h('a', { href: '/about', target: '_blank' }, t('new.privacyMore'))));
}

// ---------- the library's list, and the pill in the header ----------
export async function unfinished() {
  if (!S.user || !offered()) return null;
  const list = (await api('/api/recordings').catch(() => ({ recordings: [] }))).recordings; if (!list.length) return null;
  return h('section', { class: 'rec-left', id: 'rec-left' }, h('div', { class: 'section-h first' }, h('h2', {}, t('rec.left'))),
    h('ul', { class: 'ledger' }, list.map((r) => h('li', {}, h('a', { class: 'entry', href: `/record/${r.id}`, 'data-link': '' }, h('span', { class: 'd' }, clock(r.seconds)), h('span', { class: 't' }, r.title || t(r.mode === 'call' ? 'rec.modeCall' : 'rec.modeRoom')),
      h('span', { class: 'foot muted small' }, t('rec.leftWhen', { day: fmtDate(localDay(r.createdAt), { weekday: false }), len: span(r.seconds) })), h('span', { class: 'badge' }, h('span', { class: 'dot' }), t(rec.active()?.id === r.id ? 'rec.s.live' : `rec.s.${r.state}`)))))));
}
export function pill() {
  const r = rec.active(); if (!r || location.pathname === `/record/${r.id}`) return null;
  const time = h('span', {}, clock(r.seconds)), a = h('a', { class: 'rec-pill', id: 'rec-pill', href: `/record/${r.id}`, 'data-link': '', title: t('rec.back') }, h('span', { class: `rec-dot ${r.paused ? '' : 'live'}` }), time);
  every(a, 500, () => { time.textContent = clock(r.seconds); });
  return a;
}

// ---------- /record/<id> ----------
let seq = 0;
export async function screenRecord(id, { go }) {
  const my = ++seq, live = rec.active();
  if (live?.id === id) return recording(live, { go });
  let r; try { r = await api(`/api/recordings/${id}`); } catch (e) { view.replaceChildren(h('div', { class: 'narrow' }, e.status === 404 ? h('div', { class: 'banner' }, t('rec.discarded'), ' ', h('a', { href: '/library', 'data-link': '' }, t('nav.library'))) : errorBanner(e))); return; }
  if (my !== seq) return;
  if (r.state === 'naming') return naming(id, { go });
  if (r.state === 'finishing') return waiting(id, { go });
  return interrupted(r, { go });
}
const discardButton = (fn, label = t('rec.discard')) => h('button', { class: 'link small quiet', type: 'button', id: 'rec-discard', onclick: async (e) => { if (!confirm(t('rec.discardQ'))) return; e.target.disabled = true; try { await fn(); toast(t('rec.discarded')); } catch (x) { e.target.disabled = false; toast(x.code === 'delete_failed' ? t('nm.keptAudio') : t('err.generic', { e: x.message }), { ms: 6000 }); } } }, label);

/** How loud, 0…1: from what the microphone or the computer really gives (−60 dB is nothing, −10 dB is full). */
const loud = (x) => Math.max(0, Math.min(1, (20 * Math.log10((x || 0) + 1e-6) + 60) / 50));
/** The page that stays open during the meeting: what was just said is in the middle, everything else is one quiet bar at the bottom. */
function recording(r, { go }) {
  const id = r.id, time = h('div', { class: 'rec-time', id: 'rec-time', role: 'timer' }, clock(r.seconds)), state = h('p', { class: 'rec-state', role: 'status' });
  const notes = h('div', { class: 'rec-notes', 'aria-live': 'polite' }), heard = h('div', { class: 'rec-heard', id: 'rec-heard' }), err = h('p', { class: 'err-text small', role: 'alert' });
  const names = r.mode === 'call' ? ['rec.youShort', 'rec.othersShort'] : ['rec.room'];
  const meters = names.map((k, i) => { const fill = h('i'); return { fill, row: h('div', { class: 'meter', 'data-ch': i }, h('span', {}, t(k)), h('div', { class: 'track', role: 'meter', 'aria-label': t(k), 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': 0 }, fill)) }; });
  const again = (i) => h('button', { class: 'btn sm', type: 'button', onclick: async (e) => { e.target.disabled = true; try { await r.reconnect(i); err.textContent = ''; } catch (x) { err.textContent = say(x); } draw(); } }, t(r.lost[i] ? 'rec.reconnect' : 'rec.q.again'));
  let shown = '';
  function draw() {
    if (r.ended && r.trouble !== 'taken_over') return;
    document.documentElement.dataset.rec = '1';
    state.replaceChildren(h('span', { class: `rec-dot ${r.paused || r.ended ? '' : 'live'}` }), t(r.paused || r.ended ? 'rec.paused' : 'rec.on'));
    pause.textContent = t(r.paused ? 'rec.resume' : 'rec.pause');
    pause.hidden = finish.hidden = r.ended; root.classList.toggle('still', r.paused || r.ended);
    const now = Date.now(), list = [];
    if (r.trouble) list.push([r.trouble, 'warn', t(`rec.t.${r.trouble}`)]);
    if (r.slept) list.push(['slept', '', t('rec.slept', { n: span(r.slept) })]);
    if (!r.ended) for (let i = 0; i < r.channels; i++) {
      if (r.lost[i]) list.push([`lost${i}`, 'warn', t(i ? 'rec.lostSys' : 'rec.lostMic'), i]);
      else if (!r.paused && now - r.quiet[i] > (i && !r.heard[i] ? 12_000 : 60_000)) list.push([`quiet${i}${r.heard[i]}`, '', t(i ? (r.heard[i] ? 'rec.q.sys' : 'rec.q.sysNever') : r.mode === 'call' ? 'rec.q.mic' : 'rec.q.room'), i ? i : null]);
    }
    const key = JSON.stringify(list); if (key === shown) return; shown = key; // do not rebuild a button somebody is about to press
    notes.replaceChildren(...list.map(([k, cls, text, i]) => h('div', { class: `banner ${cls}`, 'data-note': k }, text, i == null ? null : again(i))));
  }
  const toggle = async () => { pause.disabled = true; await r.pause(!r.paused); pause.disabled = false; draw(); };
  const pause = h('button', { class: 'btn lg', type: 'button', id: 'rec-pause', onclick: toggle });
  const end = async () => {
    finish.disabled = pause.disabled = true; finish.textContent = t('rec.finishing'); err.textContent = '';
    try { await r.finish(); closeMini?.(); go(`/record/${id}`); return true; } catch (e) { err.textContent = t(`rec.t.${e.code}`) === `rec.t.${e.code}` ? t('err.generic', { e: e.message }) : t(`rec.t.${e.code}`); finish.disabled = pause.disabled = false; finish.textContent = t('rec.finish'); return false; }
  };
  const finish = h('button', { class: 'btn primary lg', type: 'button', id: 'rec-finish', onclick: end }, t('rec.finish'));
  const mini = !miniOffered() ? null : h('button', { class: 'btn ghost lg', type: 'button', id: 'rec-mini', title: t('mini.what'), onclick: async () => { if (closeMini) { closeMini(); return; } try { closeMini = await openMini({ rec: r, clock, level: (i) => loud(r.level?.rms[i]), onpause: toggle, onfinish: end, onclose: () => { closeMini = null; mini.textContent = t('mini.open'); } }); mini.textContent = t('mini.close'); } catch (e) { console.warn(e); } } }, t(closeMini ? 'mini.close' : 'mini.open'));
  const keyOf = (l) => `${l.ch}|${l.from}|${l.text}`; let had = [];
  async function listen() {
    const s = await api(`/api/recordings/${id}`).catch(() => null); if (!s || !heard.isConnected) return;
    const lag = s.seconds * (1 - s.heard), tail = s.tail.slice(-5), keys = tail.map(keyOf);
    if (!tail.length) heard.replaceChildren(h('p', { class: 'muted quietly' }, s.speech.state === 'ready' ? t('rec.heardNone') : ''));
    else if (keys.join() !== had.join()) {
      const lines = tail.map((l, i) => h('p', { 'data-age': Math.min(4, tail.length - 1 - i), 'data-said': keys[i] }, r.mode === 'call' ? h('b', {}, t(l.ch === 'mic' ? 'rec.heardMe' : 'rec.heardOther')) : null, h('span', {}, l.text)));
      flip(heard, 'p[data-said]', (e) => e.dataset.said, () => heard.replaceChildren(...lines), { ms: 520 });
      lines.filter((_, i) => !had.includes(keys[i])).forEach((e) => { if (!calm()) e.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 700, easing: 'ease-out' }); });
      had = keys;
    }
    late.textContent = lag > 90 && s.speech.state === 'ready' ? t('rec.behind', { n: span(lag) }) : '';
  }
  const late = h('p', { class: 'small muted rec-late' });
  r.on('state', draw);
  r.on('level', ({ rms }) => rms.forEach((x, i) => { if (meters[i]) meters[i].fill.style.transform = `scaleX(${(r.paused ? 0 : loud(x)).toFixed(3)})`; }));
  every(time, 250, () => { time.textContent = clock(r.seconds); draw(); });
  every(time, 1000, () => meters.forEach((m, i) => m.row.querySelector('[role=meter]').setAttribute('aria-valuenow', Math.round(100 * loud(r.level?.rms[i])))));
  const root = h('div', { class: 'rec', id: 'recording' }, h('h1', { class: 'sr' }, t('rec.on')), h('div', { class: 'rec-top' }, state, h('p', { class: 'small muted' }, t('rec.tabNote'))), notes, modelStrip(), h('h2', { class: 'sr' }, t('rec.heard')), heard, late, err,
    h('p', { class: 'rec-end' }, discardButton(async () => { closeMini?.(); await r.discard(); go('/new'); })));
  view.replaceChildren(root, h('div', { class: 'composer rec-bar' }, h('div', { class: 'composer-in' }, time, h('div', { class: 'meters' }, meters.map((m) => m.row)), h('div', { class: 'spacer' }), mini, pause, finish)));
  draw(); listen(); every(heard, 3000, listen);
}
let closeMini = null;

function interrupted(r, { go }) {
  const err = h('div', { class: 'banner warn', role: 'alert', hidden: true }), box = h('div', { class: 'row' });
  const act = (btnId, cls, label, fn) => h('button', { class: `btn lg ${cls}`, type: 'button', id: btnId, onclick: async (e) => { for (const b of box.children) b.disabled = true; try { await fn(); go(`/record/${r.id}`); } catch (x) { err.textContent = say(x); err.hidden = false; for (const b of box.children) b.disabled = false; } } }, label);
  const old = Date.now() - r.lastAudioAt > 3 * 3600_000; // after a few hours the meeting is over for sure
  box.append(act('rec-on', old ? '' : 'primary', t('rec.goOn'), () => rec.start(r.mode, { id: r.id, prepare: ensureKey })), act('rec-end', old ? 'primary' : '', t('rec.finishLeft'), () => rec.finishLeft(r.id)));
  view.replaceChildren(h('div', { class: 'narrow stack', id: 'interrupted' }, h('div', {}, h('h1', {}, t('rec.stopped', { at: clock(r.seconds) })), h('p', { class: 'lead', style: 'margin-bottom:0' }, t('rec.stoppedNote'))), box, err, r.mode === 'call' ? h('p', { class: 'small muted' }, t('rec.shareAgain')) : null, h('p', {}, discardButton(async () => { await rec.forget(r.id); await api(`/api/recordings/${r.id}`, { method: 'DELETE' }); go('/library'); }))));
}

function waiting(id, { go }) {
  const list = h('ul', { class: 'progress', id: 'rec-wait' }), extra = h('div'), model = modelStrip();
  async function look() {
    const s = await api(`/api/recordings/${id}`).catch(() => null); if (!s || !list.isConnected) return;
    if (s.state === 'naming') return go(`/record/${id}`, '', true);
    const noModel = s.speech.state !== 'ready', step = (key, part, on) => h('li', { class: part >= 1 ? 'done' : on ? 'active' : '' }, h('span', { class: 'ic' }, part >= 1 ? lineIcon('check') : ''), h('div', { style: 'flex:1' }, t(key)), on && part < 1 ? h('span', { class: 'small muted' }, `${Math.floor(part * 100)}%`) : null);
    list.replaceChildren(...(noModel ? [h('li', { class: 'active' }, h('span', { class: 'ic' }), h('div', {}, t('rec.w.model')))] : []), step('rec.w.words', noModel ? Math.min(s.heard, 0.99) : s.heard, !noModel), step('rec.w.voices', s.heard < 1 || noModel ? Math.min(s.sorted, 0.99) : s.sorted, !noModel && s.heard >= 1));
    extra.replaceChildren(s.trouble ? h('div', { class: 'banner warn', role: 'alert' }, t('rec.w.trouble'), h('button', { class: 'btn sm', type: 'button', onclick: () => api(`/api/recordings/${id}/retry`, { method: 'POST' }).then(look) }, t('rec.w.retry'))) : '');
  }
  view.replaceChildren(h('div', { class: 'narrow stack' }, h('div', {}, h('h1', {}, t('rec.w.h')), h('p', { class: 'lead', style: 'margin-bottom:0' }, t('rec.w.lead'))), h('div', { class: 'panel' }, list), extra, model, h('p', {}, discardButton(async () => { await api(`/api/recordings/${id}`, { method: 'DELETE' }); go('/new'); }))));
  look(); every(list, 1000, look);
}

// ---------- who is who ----------
const player = new Audio(); let playing = null;
function playButton(id, line) {
  const b = h('button', { class: 'play', type: 'button', 'aria-label': `${t('nm.play')} ${clock(line.from)}`, title: t('nm.play') });
  const stop = () => { b.classList.remove('on'); b.setAttribute('aria-label', `${t('nm.play')} ${clock(line.from)}`); if (playing === stop) playing = null; };
  b.onclick = () => {
    if (playing === stop) { player.pause(); stop(); return; }
    playing?.(); playing = stop; b.classList.add('on'); b.setAttribute('aria-label', t('nm.stop'));
    player.src = `/api/recordings/${id}/clip?ch=${line.ch}&from=${line.from}&to=${line.to}`; player.onended = stop; player.play().catch(stop);
  };
  return b;
}
async function naming(id, { go }) {
  const my = ++seq; let d; try { d = await api(`/api/recordings/${id}/naming`); } catch (e) { view.replaceChildren(h('div', { class: 'narrow' }, errorBanner(e))); return; }
  if (my !== seq) return;
  const lines = d.lines, zh = lines.filter((l) => /[一-鿿]/.test(l.text)).length > lines.length / 2, call = d.mode === 'call';
  let places = null; // split.js: a changed name makes its question stale
  let edits = d.edits, audio = d.audio, open = null, timer;
  if (call && !edits.names.me && S.user && S.user.name !== SILENT_NAME) edits = V.rename(edits, 'me', V.cleanName(myName()));
  const save = () => { clearTimeout(timer); timer = setTimeout(() => api(`/api/recordings/${id}/edits`, { method: 'PUT', body: edits }).catch(() => {}), 400); };
  const change = (next, msg) => { const before = edits; edits = next; save(); draw(); places?.reset(); if (msg) toast(msg, { label: t('nm.undo'), action: () => { edits = before; save(); draw(); } }); };
  const list = h('ol', { class: 'voices', id: 'voices' }), brief = h('details', { class: 'brief' }), me = h('select', { class: 'input', id: 'nm-me' });
  let mine = call ? 'me' : '?';
  const label = (v, all) => V.cleanName(edits.names[v.id]) || (v.id === 'me' ? t('nm.me') : t('nm.ph', { n: all.indexOf(v) + 1 }));

  function row(v, all) {
    const name = h('input', { class: 'input v-name', value: edits.names[v.id] || '', placeholder: v.id === 'me' ? t('nm.me') : t('nm.ph', { n: all.indexOf(v) + 1 }), maxlength: 40, 'aria-label': `${t('nm.name')} ${all.indexOf(v) + 1}`, autocomplete: 'off', spellcheck: 'false', 'data-voice': v.id });
    name.oninput = () => { places?.reset(); edits = V.rename(edits, v.id, name.value.trim()); save(); face.replaceWith(face = avatar(label(v, all))); hints.replaceChildren(...suggest()); meOptions(all); };
    name.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) { const ins = [...document.querySelectorAll('.v-name')]; (ins[ins.indexOf(name) + 1] || document.getElementById('nm-title'))?.focus(); } };
    const suggest = () => (edits.names[v.id] ? [] : [...new Set(v.lines.length ? (d.hints[v.id] || []) : [])].map((n) => h('button', { class: 'chip', type: 'button', onclick: () => change(V.rename(edits, v.id, n)) }, t('nm.hint', { name: n }))));
    const hints = h('span', { class: 'hints' }, suggest()); let face = avatar(label(v, all));
    const others = all.filter((o) => o !== v), same = others.length ? h('select', { class: 'same', 'aria-label': t('nm.same'), onchange: () => change(V.merge(edits, v.id, same.value), t('nm.merged')) }, h('option', { value: '' }, t('nm.same')), others.map((o) => h('option', { value: o.id }, label(o, all)))) : null;
    const more = h('button', { class: 'link small', type: 'button', 'aria-expanded': String(open === v.id), onclick: () => { open = open === v.id ? null : v.id; draw(); } }, open === v.id ? t('nm.hideLines') : t('nm.lines', { n: v.lines.length }));
    return h('li', { class: 'voice', 'data-voice': v.id },
      h('div', { class: 'v-head' }, face, name, hints, h('span', { class: 'small muted v-time' }, t('nm.time', { t: span(v.seconds) }))),
      v.id === 'me' ? h('p', { class: 'small muted v-note' }, t('nm.meIs')) : null,
      open === v.id ? all_(v, all) : h('ul', { class: 'clips' }, V.clipsOf(v, v.id === 'me' ? 1 : 3).map((l) => clip(l))),
      h('div', { class: 'row v-act' }, more, same));
  }
  const clip = (l, tick) => h('li', { 'data-line': l.id }, tick || null, audio ? playButton(id, l) : null, h('span', { class: 'at' }, clock(l.from)), h('span', { class: 'q' }, l.text));
  function all_(v, all) {
    const picked = new Set(), bar = h('div', { class: 'row move', hidden: true }), to = h('select', { class: 'input', 'aria-label': t('nm.someone'), onchange: () => { if (!to.value) return; const next = V.move(edits, [...picked], to.value === '+' ? null : to.value); open = null; change(next, t('nm.moved')); } });
    const upd = () => { bar.hidden = !picked.size; bar.replaceChildren(h('span', {}, t('nm.moveTo', { n: picked.size })), to); };
    to.append(h('option', { value: '' }, '…'), ...all.filter((o) => o !== v).map((o) => h('option', { value: o.id }, label(o, all))), h('option', { value: '+' }, t('nm.someone')));
    return h('div', { class: 'v-all' }, h('p', { class: 'small muted' }, t('nm.linesNote')), h('ul', { class: 'clips all' }, v.lines.map((l) => clip(l, h('input', { type: 'checkbox', 'aria-label': `${clock(l.from)} ${l.text.slice(0, 40)}`, onchange: (e) => { if (e.target.checked) picked.add(l.id); else picked.delete(l.id); upd(); } })))), bar);
  }
  function meOptions(all) {
    if (call) return; const was = mine; me.replaceChildren(h('option', { value: '?', disabled: true, hidden: true }, t('new.mePick')), h('option', { value: '' }, t('new.meNone')), ...all.map((v) => h('option', { value: v.id }, label(v, all))));
    me.value = [...me.options].some((o) => o.value === V.rootOf(edits, was)) ? V.rootOf(edits, was) : '?'; mine = me.value;
  }
  function draw() {
    const all = V.voicesOf(lines, edits), small = (v) => v.id !== 'me' && !v.id.startsWith('x') && !edits.names[v.id] && v.seconds < 6 && all.length > 2, main = all.filter((v) => !small(v)), rest = all.filter(small), at = document.activeElement?.closest?.('[data-voice]')?.dataset.voice;
    player.pause(); playing?.();
    list.replaceChildren(...main.map((v) => row(v, all)));
    brief.hidden = !rest.length; const was = brief.open; brief.replaceChildren(h('summary', {}, t('nm.brief', { n: rest.length })), h('p', { class: 'small muted' }, t('nm.briefNote')), h('ol', { class: 'voices' }, rest.map((v) => row(v, all)))); brief.open = was || rest.some((v) => v.id === open);
    meOptions(all); if (at) list.querySelector(`.v-name[data-voice="${at}"]`)?.focus();
  }
  me.onchange = () => { mine = me.value; };
  const leave = () => api(`/api/recordings/${id}`, { method: 'DELETE' }).then(() => rec.forget(id)).then(() => go('/library'));
  const left = d.skipped ? h('div', { class: 'banner' }, t('nm.skipped', { t: span(d.skipped) })) : null;
  if (!lines.length) { view.replaceChildren(h('div', { class: 'narrow stack', id: 'naming' }, h('h1', {}, t('nm.none')), h('p', { class: 'lead' }, t('nm.noneNote')), h('div', { class: 'row' }, discardButton(leave)))); return; }
  const day = localDay(d.createdAt), ml = zh ? 'zh' : 'en';
  const title = h('input', { class: 'input', id: 'nm-title', maxlength: 120, value: d.title || tIn(ml, 'nm.defTitle', { day: fmtDate(day, { lang: ml, weekday: false }) }) }), lang = h('select', { class: 'input', id: 'nm-lang' }, h('option', { value: 'auto' }, t('new.langAuto')), h('option', { value: 'zh' }, '中文'), h('option', { value: 'en' }, 'English'));
  const err = h('div', { class: 'small err-text', role: 'alert' }), sound = h('p', { class: 'small', id: 'nm-sound' });
  const soundNote = () => sound.replaceChildren(audio ? h('button', { class: 'link small quiet', type: 'button', id: 'nm-delaudio', onclick: async () => { if (!confirm(t('nm.delAudioQ'))) return; player.pause(); player.removeAttribute('src'); try { await api(`/api/recordings/${id}/audio`, { method: 'DELETE' }); await rec.forget(id); audio = false; draw(); soundNote(); toast(t('nm.audioGone')); } catch (e) { err.textContent = t('err.generic', { e: e.message }); } } }, t('nm.delAudio')) : t('nm.noAudio'));
  const slot = h('div', { id: 'split-slot', hidden: true }), { gate } = await import('./split.js');
  places = gate({ slot, title: () => title.value, lead: h('p', { class: 'small', id: 'sp-first' }, t('sp.first')), look: () => api(`/api/recordings/${id}/splits`, { method: 'POST', body: { edits, lang: lang.value } }) });
  const mark = h('button', { class: 'link small', type: 'button', id: 'split-mark', onclick: async () => { err.textContent = ''; try { await places.mark(); mark.hidden = true; } catch (e) { err.textContent = t('err.generic', { e: e.message }); } } }, t('sp.manual'));
  const ok = h('button', { class: 'btn primary lg', type: 'button', id: 'nm-go', onclick: async () => {
    err.textContent = ''; if (!title.value.trim()) { err.textContent = t('nm.untitled'); title.focus(); return; }
    if (mine === '?') { err.textContent = t('new.needMe'); me.focus(); return; }
    ok.disabled = true; ok.textContent = t(slot.hidden ? 'sp.look' : 'nm.going'); clearTimeout(timer); player.pause(); player.removeAttribute('src');
    try {
      const answer = await places.check(); if (!answer) { ok.disabled = false; ok.textContent = t('sp.go'); mark.hidden = true; return; } ok.textContent = t('nm.going');
      const m = await api(`/api/recordings/${id}/confirm`, { method: 'POST', body: { title: title.value, date: day, lang: lang.value, me: mine || null, edits, ...answer } });
      await rec.forget(id); if (!m.audioDeleted) toast(t('nm.keptAudio'), { ms: 8000 }); go(`/m/${m.id}`);
    } catch (e) { err.textContent = e.code === 'bad_name' ? t('nm.badName') : e.plain ? e.message : t('err.generic', { e: e.message }); ok.disabled = false; ok.textContent = t('nm.go'); }
  } }, t('nm.go'));
  soundNote();
  view.replaceChildren(h('div', { class: 'naming stack', id: 'naming' }, h('div', {}, h('h1', {}, t('nm.h')), h('p', { class: 'lead', style: 'margin-bottom:0' }, t('nm.lead'))),
    new Set(lines.map((l) => l.voice)).size >= (call ? 9 : 8) ? h('div', { class: 'banner' }, t('nm.eight')) : null, left, list, brief,
    h('section', { class: 'panel stack' }, h('h2', {}, t('nm.titleH')), h('div', { class: call ? '' : 'grid-2' }, h('div', {}, h('label', { class: 'field', for: 'nm-title' }, t('new.mtitle')), title, h('p', { class: 'small muted hint' }, t('new.titleHint'))), call ? null : h('div', {}, h('label', { class: 'field', for: 'nm-me' }, t('new.me')), me, h('p', { class: 'small muted hint' }, t('new.meHint')))),
      h('div', { class: 'grid-2' }, h('div', {}, h('label', { class: 'field', for: 'nm-lang' }, t('new.lang')), lang)),
      slot, h('div', { class: 'row' }, ok, mark, err), h('p', { class: 'small muted' }, t('nm.after')), sound, h('p', {}, discardButton(leave)))));
  draw();
}
