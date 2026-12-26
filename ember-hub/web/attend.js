// Ember Hub · "Paste the meeting link": the first door of a new meeting, the page while Ember is in there, and the two accounts it can use.
// server/attend/ does the work; these pages only show it and can be closed at any time.
import { t, getLang } from './i18n.js';
import './attend-strings.js';
import { h } from './dom.js';
import { S, view, api, avatar, copy, ensureKey, errorBanner, toast } from './core.js';
import { modelStrip, offered as records } from './record.js';

const zh = () => getLang() === 'zh';
const clock = (s) => { const n = Math.max(0, Math.floor(s)), p = (x) => String(x).padStart(2, '0'); return n >= 3600 ? `${Math.floor(n / 3600)}:${p(Math.floor(n / 60) % 60)}:${p(n % 60)}` : `${p(Math.floor(n / 60))}:${p(n % 60)}`; };
const span = (s) => (s < 60 ? `${Math.round(s)} ${zh() ? '秒' : 's'}` : `${Math.round(s / 60)} ${zh() ? '分钟' : 'min'}`);
const time = (iso) => { const d = new Date(iso), same = d.toDateString() === new Date().toDateString(); return d.toLocaleString(zh() ? 'zh-CN' : 'en-GB', { ...(same ? {} : { month: 'long', day: 'numeric' }), hour: '2-digit', minute: '2-digit' }); };
const say = (e) => { const k = `at.e.${e.code}`; return t(k) === k ? t('err.generic', { e: e.message }) : t(k); };
const meetingAt = (label) => t('at.meeting', { label: zh() ? label.replace(/会议$/, '') : label }); // not 腾讯会议会议
const errorLine = () => h('div', { class: 'err-text', role: 'alert' });
const back = (fn) => h('button', { class: 'link small quiet', type: 'button', id: 'at-back', onclick: fn }, `← ${t('at.back')}`);
const way = (id, b, small, onclick) => h('button', { class: 'way', type: 'button', id, onclick }, h('b', {}, b), h('small', {}, small));
const send = (path, body = {}, method = 'POST') => api(`/api/attend${path ? `/${path}` : ''}`, { method, body });
const accountsNow = () => api('/api/attend/accounts').catch(() => null);

// ---------- the door ----------
export async function attendDoor({ go, step }) {
  const accounts = S.user ? await accountsNow() : null;
  // several lines, because the time stands on a line of its own in an invitation
  const box = h('textarea', { class: 'input', id: 'at-link', rows: 1, placeholder: t('at.ph'), 'aria-label': t('at.ph'), spellcheck: 'false', autocomplete: 'off', style: 'resize:none;padding-block:14px;line-height:24px;min-height:54px;font-family:inherit' });
  const btn = h('button', { class: 'btn primary lg', type: 'button', id: 'at-go' }, t('at.go')), err = errorLine();
  const next = async () => {
    const text = box.value.trim(); if (!text) return box.focus();
    btn.disabled = true; btn.textContent = t('at.reading'); err.textContent = '';
    try { await ensureKey(); const r = await send('read', { text }); if (r.found) step(nextStep({ ...r, text, go, step })); else { err.textContent = t(`at.no.${r.why}`); box.focus(); } }
    catch (e) { err.textContent = say(e); } finally { btn.disabled = false; btn.textContent = t('at.go'); }
  };
  btn.onclick = next;
  box.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); next(); } };
  box.addEventListener('paste', (e) => { e.stopPropagation(); setTimeout(next, 0); }); // elsewhere on this page a pasted text is a transcript
  const tm = accounts?.tencent.on, fs = accounts?.feishu.on;
  return h('section', { id: 'at-door', 'aria-labelledby': 'at-h' }, h('div', { class: 'door-h' }, h('h2', { id: 'at-h' }, t('at.h'))), h('p', { class: 'door-p' }, t('at.p')), h('div', { class: 'attend-go' }, box, btn), err,
    h('div', { class: 'attend-accounts' }, way('at-tencent', t(tm ? 'at.tmOn' : 'at.tm'), t(tm ? 'at.tmOnNote' : 'at.tmNote'), () => step(tencent({ go, step }))), way('at-feishu', t(fs ? 'at.fsOn' : 'at.fs'), t(fs ? 'at.fsOnNote' : 'at.fsNote'), () => step(feishu({ step })))));
}
/** What to do when Ember does not go into this kind of meeting, or did not get in. */
function others({ step = null, go, tm = false }) {
  const doors = (id) => { if (!step) return go('/new'); step(null); document.getElementById(id)?.focus(); };
  return h('div', { class: 'ways', id: 'at-others' }, tm && step ? way('at-way-tm', t('at.way.tm'), t('at.way.tmNote'), () => step(tencent({ go, step }))) : null,
    records() ? way('at-way-rec', t('at.way.rec'), t('at.way.recNote'), () => doors('rec-call')) : null, way('at-way-bring', t('at.way.bring'), t('at.way.bringNote'), () => doors('pick')));
}
function nextStep({ found: f, accounts, text, go, step }) {
  const head = (...kids) => h('div', { class: 'rec-step stack', id: 'at-step', 'data-platform': f.platform }, back(() => step(null)), h('h1', {}, f.title || meetingAt(f.label)), ...kids);
  if (!['teams', 'jitsi', 'lark'].includes(f.platform)) return head(h('p', { class: 'lead', id: 'at-why' }, t(`at.why.${f.platform}`)), others({ step, go, tm: f.platform === 'tencent' }));
  if (f.platform === 'lark' && !accounts?.feishu.on) return feishu({ step, then: () => step(nextStep({ found: f, accounts: { ...accounts, feishu: { on: true } }, text, go, step })) });
  const title = h('input', { class: 'input big', id: 'at-title', value: f.title || '', placeholder: t('at.titlePh'), maxlength: 120, autocomplete: 'off' });
  const me = h('input', { class: 'input', id: 'at-me', value: localStorage.getItem('eh.attendme') || '', placeholder: t('at.mePh'), maxlength: 60, autocomplete: 'off' });
  const lang = h('select', { class: 'input', id: 'at-lang' }, h('option', { value: 'zh', selected: zh() }, t('at.langZh')), h('option', { value: 'en', selected: !zh() }, t('at.langEn')));
  const err = errorLine(), ahead = f.start && Date.parse(f.start) > Date.now() + 60_000;
  const join = async (later, b) => {
    const all = [...row.querySelectorAll('button')], was = b.textContent; for (const x of all) x.disabled = true;
    b.textContent = t('at.joining'); err.textContent = ''; localStorage.setItem('eh.attendme', me.value.trim());
    try { go(`/attend/${(await send('', { text, title: title.value, me: me.value, lang: lang.value, later })).id}`); }
    catch (e) { err.textContent = say(e); for (const x of all) x.disabled = false; b.textContent = was; }
  };
  const row = h('div', { class: 'row' }, ahead ? h('button', { class: 'btn primary lg', type: 'button', id: 'at-later', onclick: (e) => join(true, e.currentTarget) }, t('at.joinAt', { time: time(f.start) })) : null,
    h('button', { class: `btn lg ${ahead ? '' : 'primary'}`, type: 'button', id: 'at-now', onclick: (e) => join(false, e.currentTarget) }, t(ahead ? 'at.joinNow' : 'at.join')));
  return head(h('p', { class: 'lead' }, t(`at.${f.platform}`)), h('label', { class: 'field' }, t('at.title'), title), h('div', { class: 'st-row' }, h('label', { class: 'field' }, t('at.me'), me), h('label', { class: 'field' }, t('at.lang'), lang)), h('p', { class: 'small muted' }, t('at.meNote')),
    f.platform === 'jitsi' ? modelStrip() : null, row, err, ahead ? h('p', { class: 'small muted' }, t('at.laterNote')) : null, h('p', { class: 'small muted' }, t('at.tell')), h('p', { class: 'small muted' }, t('at.truth')));
}

// ---------- /attend/<id> ----------
let shown = 0;
export async function screenAttend(id, { go }) {
  const my = ++shown, load = () => api(`/api/attend/${id}`); let v;
  try { v = await load(); } catch (e) { view.replaceChildren(h('div', { class: 'narrow' }, e.status === 404 ? h('div', { class: 'banner' }, t('at.e.not_found'), ' ', h('a', { href: '/library', 'data-link': '' }, t('nav.library'))) : errorBanner(e))); return; }
  if (my !== shown) return;
  const root = h('div', { class: 'rec', id: 'attend' }), notes = h('div', { class: 'rec-notes', 'aria-live': 'polite' }), err = errorLine(); let kind = null, busy = false, P = null;
  const act = async (what, body) => { if (busy) return; busy = true; err.textContent = ''; try { const r = await send(`${id}/${what}`, body); if (r.gone) return go('/new'); v = r; draw(); } catch (e) { err.textContent = say(e); } finally { busy = false; } };
  const button = (what, label, cls = '', ask = null) => h('button', { class: `btn lg ${cls}`, type: 'button', id: `at-${what}`, onclick: () => { if (!ask || confirm(ask)) act(what); } }, label);
  const name = () => v.title || meetingAt(v.label), narrow = (...kids) => root.replaceChildren(h('div', { class: 'narrow stack', style: 'width:100%' }, ...kids.filter(Boolean)));

  function draw() {
    root.dataset.state = v.state; root.classList.toggle('still', v.state !== 'in');
    const live = ['in', 'paused', 'parted'].includes(v.state), k = live ? 'live' : `${v.state}/${v.why}/${v.state === 'joining' ? v.detail : ''}`;
    if (k !== kind) { kind = k; (live ? liveView : { failed, naming, done, held }[v.state] || waiting)(); }
    if (live) update();
  }
  function waiting() {
    const at = v.state === 'joining' && ['lobby', 'slow', 'not-started'].includes(v.detail) ? v.detail : v.state;
    narrow(h('p', { class: 'small muted' }, name()), h('h1', { id: 'at-state', role: 'status' }, t(`at.s.${at}`, { time: v.startsAt ? time(v.startsAt) : '' })),
      at === 'planned' ? h('p', { class: 'lead' }, t('at.s.plannedNote')) : at === 'lobby' ? h('p', { class: 'lead' }, t('at.s.lobbyNote', { name: v.name })) : v.state === 'joining' && v.platform === 'lark' ? h('p', { class: 'lead' }, t('at.lark')) : null,
      v.state === 'writing' ? null : h('div', { class: 'row' }, at === 'planned' ? button('now', t('at.joinNow'), 'primary') : null, button('leave', t('at.cancel'))), err);
  }
  function liveView() {
    P = { state: h('p', { class: 'rec-state', id: 'at-state', role: 'status' }), people: h('div', { class: 'small muted', id: 'at-people' }), heard: h('div', { class: 'rec-heard', id: 'at-heard' }), time: h('div', { class: 'rec-time', role: 'timer' }), pause: h('button', { class: 'btn lg', type: 'button', id: 'at-pause' }), leave: button('leave', t('at.leave'), 'primary', t('at.leaveQ')), note: '', said: '' };
    root.replaceChildren(h('div', { class: 'rec-top' }, P.state, h('p', { class: 'small muted' }, name())), P.people, notes, P.heard, err, h('div', { class: 'composer rec-bar' }, h('div', { class: 'composer-in' }, P.time, h('span', { class: 'spacer', style: 'flex:1' }), P.pause, P.leave)));
  }
  function update() {
    const on = v.state === 'in', here = v.people.filter((p) => p.here), sep = zh() ? '、' : ', ';
    P.state.replaceChildren(h('span', { class: `rec-dot ${on ? 'live' : ''}` }), t(`at.s.${v.state}`)); P.time.textContent = clock(v.now);
    P.pause.textContent = t(on ? 'at.pause' : v.state === 'parted' ? 'at.resumeApart' : 'at.resume'); P.pause.onclick = () => act(on ? 'pause' : 'resume'); P.leave.textContent = t(v.state === 'parted' ? 'at.end' : 'at.leave');
    P.people.replaceChildren(...(v.people.length ? [h('b', {}, t('at.people', { n: here.length })), ' · ', ...[...here, ...v.people.filter((p) => !p.here)].flatMap((p, i) => [i ? sep : '', h('span', { 'data-here': p.here ? '1' : '0' }, p.name, p.here ? '' : ` (${t('at.gone')})`)])] : [v.knows ? '' : t('at.noPeople')]));
    const list = [!on && ['', `at.s.${v.state}Note`], v.trouble && ['warn', `at.t.${v.trouble}`], v.chat === false && ['', 'at.t.noChat']].filter(Boolean), note = JSON.stringify(list);
    if (note !== P.note) { P.note = note; notes.replaceChildren(...list.map(([c, key]) => h('div', { class: `banner ${c}`, 'data-note': key }, t(key)))); }
    const said = JSON.stringify(v.tail) + v.tail.length; if (said === P.said) return; P.said = said;
    P.heard.replaceChildren(...(v.tail.length ? v.tail.map((l, i) => h('p', { 'data-age': String(v.tail.length - 1 - i) }, h('b', {}, clock(l.at)), h('span', {}, l.name ? h('span', { class: 'muted' }, l.name, zh() ? '：' : ': ') : '', l.text))) : [h('p', { class: 'quietly muted' }, t('at.tailNone'))]));
  }
  function failed() {
    const key = `at.f.${v.why}`, late = ['nothing_yet', 'nothing_said', 'interrupted'].includes(v.why), final = ['denied', 'bots_refused', 'ended', 'signin'].includes(v.why);
    narrow(h('h1', {}, t(late ? 'at.f.hLate' : 'at.f.h')), h('p', { class: 'lead', id: 'at-why' }, t(key) === key ? t('at.f.internal') : t(key)), final || late ? null : h('p', {}, h('a', { class: 'btn', href: '/new', 'data-link': '', id: 'at-again' }, t('at.f.again'))), h('p', { class: 'muted' }, t('at.f.other')), others({ go }));
  }
  function held() { narrow(h('h1', {}, t('at.s.held')), h('p', { class: 'lead' }, t(v.why === 'key_missing' ? 'at.w.no_key' : v.why === 'interrupted' ? 'at.w.interrupted' : 'at.w.other')), h('div', { class: 'row' }, button('write', t('at.w.go'), 'primary'), button('discard', t('at.n.discard'), 'ghost', t('at.n.discardQ'))), err); }
  function naming() {
    const fields = v.voices.map((x, i) => ({ x, label: t('at.n.voice', { n: i + 1, t: span(x.seconds) }) })).map((o) => ({ ...o, input: h('input', { class: 'input', 'data-voice': o.x.id, list: 'at-known', placeholder: t('at.n.ph'), 'aria-label': o.label, maxlength: 60, autocomplete: 'off' }) }));
    const title = h('input', { class: 'input big', id: 'at-title', value: v.title || '', placeholder: t('at.titlePh'), maxlength: 120 });
    const names = () => Object.fromEntries(fields.map(({ x, input }) => [x.id, input.value.trim()]).filter(([, n]) => n));
    narrow(h('h1', {}, t('at.n.h')), h('p', { class: 'lead' }, t('at.n.lead')), h('datalist', { id: 'at-known' }, v.known.map((n) => h('option', { value: n }))),
      ...fields.map(({ x, label, input }) => h('div', { class: 'im-voice sunk' }, h('div', { class: 'im-label' }, avatar('·'), h('b', {}, label)), input, h('ul', { class: 'im-quotes' }, x.said.map((s) => h('li', {}, h('span', { class: 'muted small' }, `${clock(s.at)} `), s.text))))),
      v.missed ? h('p', { class: 'small muted' }, t('at.n.missed', { t: span(v.missed) })) : null, h('label', { class: 'field' }, t('at.title'), title),
      h('div', { class: 'row' }, h('button', { class: 'btn primary lg', type: 'button', id: 'at-write', onclick: () => act('write', { names: names(), title: title.value }) }, t('at.n.go')), button('discard', t('at.n.discard'), 'ghost', t('at.n.discardQ'))), err);
  }
  function done() {
    if (v.meetings?.length === 1) return go(`/m/${v.meetings[0].id}`, '', true);
    narrow(h('h1', {}, t('at.s.done')), h('p', { class: 'lead' }, t('at.d.two')), h('ul', { class: 'ledger', id: 'at-done' }, (v.meetings || []).map((m) => h('li', {}, h('a', { class: 'entry', href: `/m/${m.id}`, 'data-link': '' }, h('span', { class: 'd' }), h('span', { class: 't' }, m.title), h('span', { class: 'foot muted small' }, t('at.d.open')))))));
  }
  view.replaceChildren(root); draw();
  const k = setInterval(async () => {
    if (!root.isConnected || my !== shown) return clearInterval(k);
    if (busy || ['naming', 'held', 'failed', 'done'].includes(v.state)) return;
    const x = await load().catch(() => null); if (x && !busy && root.isConnected) { v = x; draw(); }
  }, 1000);
}

/** For the library: where Ember is now, will be, or is waiting for an answer. */
export async function attending() {
  if (!S.user || !S.config?.attend) return null;
  const list = (await api('/api/attend').catch(() => ({ visits: [] }))).visits.filter((v) => !['done', 'failed'].includes(v.state)); if (!list.length) return null;
  return h('section', { class: 'rec-left', id: 'at-left' }, h('div', { class: 'section-h first' }, h('h2', {}, t('at.left'))), h('ul', { class: 'ledger' }, list.map((v) => h('li', {}, h('a', { class: 'entry', href: `/attend/${v.id}`, 'data-link': '' }, h('span', { class: 'd' }, v.startedAt ? clock(v.now) : ''), h('span', { class: 't' }, v.title || meetingAt(v.label)),
    h('span', { class: 'foot muted small' }, v.state === 'naming' ? t('at.n.h') : t(`at.s.${v.state}`, { time: v.startsAt ? time(v.startsAt) : '' })))))));
}

// ---------- the accounts ----------
const steps = (...items) => h('ol', { class: 'rec-before' }, items.map((kids, i) => h('li', {}, h('span', { class: 'num', 'aria-hidden': 'true' }, i + 1), h('div', {}, kids))));
const out = (href, label) => h('p', {}, h('a', { class: 'btn', href, target: '_blank', rel: 'noopener noreferrer' }, label));
/** A button that says what it is doing, and puts the reason under it when it fails. */
const doing = (btn, busyLabel, err, fn) => async () => { const was = btn.textContent; btn.disabled = true; btn.textContent = busyLabel; err.textContent = ''; try { await fn(); } catch (e) { err.textContent = say(e); btn.disabled = false; btn.textContent = was; } };

export function tencent({ go, step }) {
  const box = h('div', { class: 'rec-step stack', id: 'tm-step' }), top = (title) => [back(() => step(null)), h('h1', {}, title)];
  const off = () => h('button', { class: 'link small quiet', type: 'button', id: 'tm-off', onclick: async () => { if (!confirm(t('tm.offQ'))) return; await send('accounts/tencent', undefined, 'DELETE'); toast(t('tm.offDone')); go('/new'); } }, t('tm.off'));
  function connect() {
    const token = h('input', { class: 'input', id: 'tm-token', type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: t('tm.ph'), 'aria-label': t('tm.ph') }), btn = h('button', { class: 'btn primary lg', type: 'button', id: 'tm-go' }, t('tm.go')), err = errorLine();
    btn.onclick = doing(btn, t('tm.going'), err, async () => { await ensureKey(); await send('accounts/tencent', { token: token.value }, 'PUT'); token.value = ''; await list(); });
    token.onkeydown = (e) => { if (e.key === 'Enter') btn.click(); };
    box.replaceChildren(...top(t('tm.h')), h('p', { class: 'lead' }, t('tm.lead')), steps([h('p', {}, t('tm.1')), out('https://meeting.tencent.com/ai-skill.html', t('tm.1a'))], [h('p', {}, t('tm.2'))], [h('p', {}, t('tm.3')), h('div', { class: 'attend-go', style: 'margin-top:12px' }, token, btn), err]), h('p', { class: 'sunk', id: 'tm-can' }, t('tm.can')), h('p', { class: 'small muted' }, t('tm.need')));
  }
  async function list() {
    box.replaceChildren(...top(t('tm.listH')), h('p', { class: 'muted' }, t('common.loading'))); let r, acc; const err = errorLine();
    try { acc = await api('/api/attend/accounts'); r = await api('/api/attend/tencent'); }
    catch (e) { box.replaceChildren(...top(t('tm.listH')), h('div', { class: 'banner warn', role: 'alert' }, say(e)), h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', id: 'tm-again', onclick: connect }, t('tm.again')), off())); return; }
    const row = (m) => {
      const b = h('button', { class: 'btn sm', type: 'button', 'data-bring': m.id, disabled: !m.ready }, t('tm.bring'));
      b.onclick = doing(b, t('tm.bringing'), err, async () => go(`/attend/${(await send('tencent/bring', { id: m.id, sub: m.sub, lang: getLang(), me: localStorage.getItem('eh.attendme') || '' })).id}`));
      const about = [m.start ? time(new Date(m.start).toISOString()) : '', m.minutes ? t('tm.min', { n: m.minutes }) : '', !m.ready ? t('tm.wait') : m.used ? t('tm.used') : ''].filter(Boolean).join(' · ');
      return h('li', { class: 'person' }, avatar(m.title || '·'), h('div', { class: 'p-who' }, h('b', {}, m.title || t('tm.untitled')), h('span', { class: 'small muted' }, about)), h('div', { class: 'p-acts' }, b));
    };
    const auto = h('input', { type: 'checkbox', id: 'tm-auto', checked: acc.tencent.auto });
    auto.onchange = async () => { try { await send('tencent/auto', { on: auto.checked, lang: getLang() }); } catch (e) { auto.checked = !auto.checked; err.textContent = say(e); } };
    box.replaceChildren(...[...top(t('tm.listH')), acc.tencent.trouble ? h('div', { class: 'banner warn' }, say({ code: acc.tencent.trouble })) : null, r.meetings.length ? h('ul', { class: 'people', id: 'tm-list' }, r.meetings.map(row)) : h('p', { class: 'lead' }, t('tm.none')), err,
      h('label', { class: 'row', style: 'cursor:pointer' }, auto, h('span', {}, t('tm.auto'))), h('p', { class: 'small muted', style: 'margin-top:4px' }, t('tm.autoNote')), h('p', { class: 'small muted' }, t('tm.need')), h('p', {}, off())].filter(Boolean));
  }
  accountsNow().then((a) => (a?.tencent.on ? list() : connect())); return box;
}

export function feishu({ step, then }) {
  const box = h('div', { class: 'rec-step stack', id: 'fs-step' });
  const connected = (app) => box.replaceChildren(back(() => step(null)), h('h1', {}, t('fs.onH')), h('p', { class: 'lead' }, t('fs.onP', { app })), h('p', { class: 'sunk' }, t('fs.each')),
    h('p', {}, h('button', { class: 'link small quiet', type: 'button', id: 'fs-off', onclick: async () => { if (!confirm(t('fs.offQ'))) return; await send('accounts/feishu', undefined, 'DELETE'); toast(t('fs.offDone')); connect(); } }, t('fs.off'))));
  function connect() {
    const id = h('input', { class: 'input', id: 'fs-id', autocomplete: 'off', spellcheck: 'false', placeholder: 'cli_…' }), secret = h('input', { class: 'input', id: 'fs-secret', type: 'password', autocomplete: 'off', spellcheck: 'false' }), btn = h('button', { class: 'btn primary lg', type: 'button', id: 'fs-go' }, t('fs.go')), err = errorLine();
    const scope = (s, what) => h('p', {}, h('code', {}, s), ' ', h('span', { class: 'small muted' }, what), ' ', h('button', { class: 'link small', type: 'button', onclick: () => copy(s, t('fs.copied')) }, t('fs.copy')));
    btn.onclick = doing(btn, t('fs.going'), err, async () => { await ensureKey(); const a = await send('accounts/feishu', { appId: id.value, appSecret: secret.value }, 'PUT'); secret.value = ''; if (then) then(); else connected(a.feishu.app); });
    box.replaceChildren(back(() => step(null)), h('h1', {}, t('fs.h')), h('p', { class: 'lead' }, t('fs.lead')), h('p', { class: 'sunk' }, t('fs.org')),
      steps([h('p', {}, t('fs.1')), out('https://open.feishu.cn/app', t('fs.1a'))], [h('p', {}, t('fs.2'))], [h('p', {}, t('fs.3')), scope('vc:meeting.bot.join:write', t('fs.s1')), scope('vc:meeting.message:write', t('fs.s2'))], [h('p', {}, t('fs.4'))],
        [h('p', {}, t('fs.5')), h('label', { class: 'field' }, 'App ID', id), h('label', { class: 'field' }, 'App Secret', secret), h('div', { class: 'row', style: 'margin-top:12px' }, btn), err, h('p', { class: 'small muted' }, t('fs.keep'))]),
      h('p', { class: 'sunk' }, t('fs.each')), h('p', { class: 'small muted' }, t('fs.may')));
  }
  accountsNow().then((a) => (a?.feishu.on ? connected(a.feishu.app) : connect())); return box;
}
