// Ember Hub · 单页应用。所有解密都在浏览器里完成:私钥在 IndexedDB,封存库从 /lib/seal/ 载入(和服务器同一份代码)。
import { t, getLang, setLang } from './i18n.js';
import * as ks from './keystore.js';

const sealIdentity = await import('/lib/seal/identity.mjs');
const sealArtefact = await import('/lib/seal/artefact.mjs');

const S = { identity: null, user: null, config: null, fp: '', opened: new Map(), chat: [] };
const view = document.getElementById('view');
setLang(getLang());

// ---------- 小工具 ----------
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'html') e.innerHTML = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) e.append(c.nodeType ? c : String(c));
  return e;
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function toast(msg) { const el = h('div', { class: 'toast', role: 'status' }, msg); document.body.append(el); setTimeout(() => el.remove(), 1800); }
async function copy(text) {
  try { await navigator.clipboard.writeText(text); } catch { const ta = h('textarea', {}, text); document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
  toast(t('m.copied'));
}
function download(name, obj) {
  const url = URL.createObjectURL(new Blob([typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2)], { type: 'application/json' }));
  const a = h('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
}
async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status, code: data.error });
  return data;
}
const initials = (n) => (String(n || '?').trim().match(/^[\u4e00-\u9fff]/) ? String(n).trim().slice(-2) : String(n || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase());
const hue = (s) => { let x = 0; for (const c of String(s)) x = (x * 31 + c.charCodeAt(0)) % 360; return x; };
const avatar = (name) => h('span', { class: 'avatar', style: `background:hsl(${hue(name)} 35% 48%)` }, initials(name));
const fmtDate = (d) => { try { return new Date(d + 'T12:00:00').toLocaleDateString(getLang() === 'zh' ? 'zh-CN' : 'en-GB', { year: 'numeric', month: 'short', day: 'numeric', weekday: 'short' }); } catch { return d; } };
function roleBadge(m) {
  const out = [];
  if (m.organiser || m.role === 'organiser') out.push(h('span', { class: 'badge organiser' }, t('role.organiser')));
  if (m.label) out.push(h('span', { class: 'badge speaker' }, t('role.speakerAs', { label: m.label })));
  if (!out.length) out.push(h('span', { class: `badge ${m.role}` }, t(`role.${m.role}`)));
  return out;
}
function statusBadge(s) {
  const cls = s === 'ready' ? 'ok' : s === 'error' ? 'err' : '';
  return h('span', { class: `badge ${cls}` }, h('span', { class: `dot ${s === 'processing' ? 'pulse' : ''}` }), t(`status.${s}`));
}

// ---------- 身份与会话 ----------
async function login(identity) {
  const { challenge, prefix } = await api('/api/auth/challenge');
  const signature = await ks.signLogin(identity, prefix + challenge);
  try { return (await api('/api/auth/login', { method: 'POST', body: { id: identity.id, challenge, signature } })).user; }
  catch (e) {
    if (e.status !== 404) throw e;
    const c2 = await api('/api/auth/challenge');
    const sig2 = await ks.signLogin(identity, c2.prefix + c2.challenge);
    return (await api('/api/auth/register', { method: 'POST', body: { identity: sealIdentity.publicIdentity(identity), challenge: c2.challenge, signature: sig2 } })).user;
  }
}
async function useIdentity(identity) {
  await ks.saveIdentity(identity);
  S.identity = identity; S.opened.clear(); S.chat = [];
  S.user = await login(identity);
  S.fp = await ks.fingerprint(identity);
  renderTop();
}
async function ensureSession() {
  if (S.user) return true;
  S.identity = S.identity || (await ks.loadIdentity().catch(() => null)) || null;
  if (!S.identity) return false;
  S.fp = await ks.fingerprint(S.identity);
  try {
    const me = await api('/api/me');
    if (me.user.id === S.identity.id) { S.user = me.user; return true; }
  } catch { /* 需要登录 */ }
  try { S.user = await login(S.identity); return true; } catch (e) { console.warn(e); return false; }
}

function identityForm({ name = '', onDone, compact = false } = {}) {
  const input = h('input', { class: 'input', id: 'name', placeholder: t('welcome.namePh'), value: name, maxlength: 60, autocomplete: 'name' });
  const btn = h('button', { class: 'btn primary lg', id: 'create' }, t('welcome.create'));
  const fileIn = h('input', { type: 'file', accept: '.json,application/json', class: 'hidden' });
  const err = h('div', { class: 'small', style: 'color:var(--err)' });
  btn.onclick = async () => {
    const n = input.value.trim(); if (!n) { input.focus(); return; }
    btn.disabled = true; btn.textContent = t('welcome.creating');
    try { const id = await sealIdentity.generateIdentity({ name: n }); await useIdentity(id); onDone?.(id, true); }
    catch (e) { err.textContent = t('err.generic', { e: e.message }); btn.disabled = false; btn.textContent = t('welcome.create'); }
  };
  input.onkeydown = (e) => { if (e.key === 'Enter') btn.click(); };
  fileIn.onchange = async () => {
    try { const id = JSON.parse(await fileIn.files[0].text()); if (!ks.isIdentity(id)) throw new Error('bad'); await useIdentity(id); onDone?.(id, false); }
    catch { err.textContent = t('welcome.restoreBad'); }
  };
  return h('div', { class: 'stack' },
    h('div', {}, h('label', { class: 'field', for: 'name' }, t('welcome.name')), input),
    h('div', { class: 'row' }, btn, h('span', { class: 'muted small' }, t('welcome.or')), h('button', { class: 'btn ghost', onclick: () => fileIn.click() }, t('welcome.restore')), fileIn),
    compact ? null : h('p', { class: 'small faint', style: 'margin:0' }, t('welcome.keysNote')), err);
}
function backupIdentity() { download(`ember-key-${S.identity.name.replace(/[^\p{L}\p{N}]+/gu, '-')}.json`, S.identity); }

// ---------- 顶栏 ----------
function renderTop() {
  const top = document.getElementById('top');
  const path = location.pathname;
  const nav = S.user ? h('nav', { class: 'nav' },
    [['/library', 'nav.library'], ['/new', 'nav.new'], ['/ask', 'nav.ask']].map(([p, k]) => h('a', { href: p, 'data-link': '', class: path.startsWith(p) || (p === '/library' && (path === '/' || path.startsWith('/m/'))) ? 'on' : '' }, t(k)))) : null;
  const idChip = S.user ? h('button', { class: 'chip-id', title: t('id.fingerprint'), onclick: () => idMenu() }, avatar(S.user.name), h('span', {}, S.user.name), h('span', { class: 'fp' }, S.fp.slice(0, 9))) : null;
  // replaceChildren(null) would insert the literal text "null": drop the absent pieces first
  top.replaceChildren(...[
    h('a', { class: 'brand', href: '/', 'data-link': '' }, h('span', { class: 'brand-mark' }, '◆'), t('app.name'), h('small', {}, t('app.tagline'))),
    nav, h('div', { class: 'spacer' }),
    h('div', { class: 'tools' },
      h('button', { class: 'btn ghost sm', id: 'lang', onclick: () => { setLang(getLang() === 'zh' ? 'en' : 'zh'); route(); } }, t('nav.lang')),
      h('button', { class: 'icon-btn', title: t('nav.theme'), 'aria-label': t('nav.theme'), onclick: () => { const d = document.documentElement; d.dataset.theme = d.dataset.theme === 'dark' ? 'light' : 'dark'; localStorage.setItem('eh.theme', d.dataset.theme); } }, '◐'),
      idChip)].filter(Boolean));
  document.getElementById('foot').textContent = t('footer');
}
function idMenu() {
  const dlg = h('dialog', { class: 'card', style: 'border:1px solid var(--line);max-width:380px;padding:22px' },
    h('div', { class: 'row' }, avatar(S.user.name), h('b', {}, S.user.name)),
    h('h3', {}, t('id.fingerprint')), h('div', { class: 'fp-big' }, S.fp),
    h('p', { class: 'small muted' }, t('welcome.backupNote')),
    h('div', { class: 'row' }, h('button', { class: 'btn', onclick: backupIdentity }, t('id.backup')),
      h('button', { class: 'btn ghost', onclick: async () => { await api('/api/auth/logout', { method: 'POST' }); S.user = null; dlg.close(); go('/welcome'); } }, t('nav.logout')),
      h('div', { class: 'spacer' }), h('button', { class: 'btn ghost', onclick: () => dlg.close() }, t('common.close'))));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg); dlg.showModal();
}

// ---------- 路由 ----------
function go(path) { history.pushState({}, '', path); route(); }
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (a && !e.metaKey && !e.ctrlKey && a.origin === location.origin) { e.preventDefault(); go(a.pathname); }
});
addEventListener('popstate', () => route());
let routeSeq = 0;
async function route() {
  const seq = ++routeSeq;
  const p = location.pathname;
  let m;
  S.config ||= await api('/api/config').catch(() => ({}));
  if ((m = /^\/p\/([\w-]+)$/.exec(p))) { await ensureSession(); renderTop(); return screenPublic(m[1]); }
  if ((m = /^\/demo\/([\w-]+)$/.exec(p))) return screenDemo(m[1]);
  const ok = await ensureSession();
  if (seq !== routeSeq) return;
  renderTop();
  view.replaceChildren();
  if ((m = /^\/claim\/([\w-]+)$/.exec(p))) return screenClaim(m[1]);
  if ((m = /^\/seat\/([\w-]+)$/.exec(p))) return screenSeat(m[1]);
  if (!ok || p === '/welcome') return screenWelcome();
  if (p === '/' || p === '/library') return screenLibrary();
  if (p === '/new') return screenNew();
  if (p === '/ask') return screenAsk();
  if ((m = /^\/m\/([\w-]+)$/.exec(p))) return screenMeeting(m[1]);
  return screenLibrary();
}

// ---------- 1. 欢迎 / 身份 ----------
async function screenWelcome() {
  const right = h('div', { class: 'card', style: 'padding:24px' });
  const after = () => {
    right.replaceChildren(
      h('div', { class: 'check' }, '✓'), h('h2', { style: 'text-align:center' }, t('welcome.done')),
      h('div', { style: 'text-align:center' }, h('div', { class: 'small muted' }, t('welcome.fp')), h('div', { class: 'fp-big', id: 'fingerprint' }, S.fp)),
      h('p', { class: 'small muted' }, t('welcome.backupNote')),
      h('div', { class: 'row', style: 'justify-content:center' }, h('button', { class: 'btn', id: 'backup', onclick: backupIdentity }, '⤓ ', t('welcome.backup')),
        h('button', { class: 'btn primary', id: 'continue', onclick: () => go(sessionStorage.getItem('eh.return') || '/library') }, t('welcome.continue'))));
    sessionStorage.removeItem('eh.return');
  };
  if (S.user && location.pathname === '/welcome') after();
  else right.append(identityForm({ onDone: after }));
  if (S.config?.demo) {
    const list = await api('/api/demo/identities').catch(() => ({ identities: [] }));
    if (list.identities.length) right.append(h('hr'), h('h3', {}, t('welcome.demo')), h('p', { class: 'small muted', style: 'margin-top:0' }, t('welcome.demoNote')),
      h('div', { class: 'row' }, list.identities.map((d) => h('a', { class: 'btn sm', href: `/demo/${d.slug}`, 'data-link': '' }, avatar(d.name), d.name, h('span', { class: 'faint' }, `· ${d.role}`)))));
  }
  const layer = (sw, who, what) => h('div', { class: 'layer' }, h('span', { class: 'sw', style: sw }), h('b', {}, who), h('span', { class: 'muted' }, what));
  const zh = getLang() === 'zh';
  view.replaceChildren(h('section', { class: 'hero' },
    h('div', {},
      h('h1', {}, t('welcome.title')), h('p', { class: 'lead' }, t('welcome.lead')),
      h('div', { class: 'layers' },
        layer('background:var(--sunk)', t('role.outsider'), zh ? '公开层：去名纪要' : 'Public layer: de-named minutes'),
        layer('background:var(--open);border-color:var(--open-line)', t('role.participant'), zh ? '+ 会内敏感片段' : '+ in-room sensitive passages'),
        layer('background:var(--mine);border-color:var(--mine-line)', t('role.speaker'), zh ? '+ 自己那几条的归属' : '+ attributions of their own lines'),
        layer('background:var(--accent-soft);border-color:var(--accent-line)', t('role.organiser'), zh ? '+ 每个议题的发言人数，看不到是谁' : '+ speakers per topic, never who')),
      h('div', { class: 'steps-inline' }, h('span', { 'data-n': '1' }, t('welcome.steps1')), h('span', { 'data-n': '2' }, t('welcome.steps2')), h('span', { 'data-n': '3' }, t('welcome.steps3')))),
    right));
}
async function screenDemo(slug) {
  view.replaceChildren(h('p', { class: 'muted' }, t('common.loading')));
  try {
    const { identity } = await api(`/api/demo/identity/${slug}`);
    await useIdentity(identity);
    history.replaceState({}, '', '/library'); route();
  } catch (e) { view.replaceChildren(h('div', { class: 'banner warn' }, t('err.generic', { e: e.message }))); }
}

// ---------- 2. 书架 ----------
async function trySample(e) {
  e.target.disabled = true; e.target.textContent = t('lib.sampling');
  const m = await api('/api/meetings/sample', { method: 'POST', body: { lang: getLang() } });
  history.pushState({}, '', `/m/${m.id}`);
  screenMeeting(m.id);
}
async function screenLibrary() {
  view.replaceChildren(h('p', { class: 'muted' }, t('common.loading')));
  const { meetings, publicShares } = await api('/api/meetings');
  const card = (m) => h('a', { class: 'mcard', href: `/m/${m.id}`, 'data-link': '', 'data-meeting': m.id },
    h('div', { class: 'row', style: 'justify-content:space-between' }, h('span', { class: 'd' }, fmtDate(m.date)), statusBadge(m.status)),
    h('div', { class: 't' }, m.title),
    h('div', { class: 'foot' }, roleBadge(m), m.organiser ? h('span', { class: 'faint small' }, t('lib.claimed', { n: m.claimed, m: m.speakers })) : null));
  view.replaceChildren(h('div', {},
    h('div', { class: 'section-h', style: 'margin-top:0' }, h('h1', {}, t('lib.title')), h('a', { class: 'btn primary', href: '/new', 'data-link': '' }, '+ ', t('lib.new'))),
    meetings.length ? h('div', { class: 'cards', id: 'meetings' }, meetings.map(card)) : h('div', { class: 'empty' }, h('p', {}, t('lib.empty')), h('div', { class: 'row', style: 'justify-content:center' }, h('button', { class: 'btn accent', id: 'try-sample', onclick: trySample }, '▶ ', t('lib.sample')), h('a', { class: 'btn', href: '/new', 'data-link': '' }, t('lib.new'))), h('p', { class: 'small faint' }, t('lib.sampleNote'))),
    publicShares.length ? [h('div', { class: 'section-h' }, h('h2', { style: 'margin:0' }, t('lib.public')), h('span', { class: 'small muted' }, t('lib.publicNote'))),
      h('div', { class: 'cards', id: 'shares' }, publicShares.map((s) => h('a', { class: 'mcard', href: `/p/${s.token}`, 'data-link': '' },
        h('span', { class: 'd' }, fmtDate(s.date)), h('div', { class: 't' }, s.title), h('div', { class: 'foot' }, h('span', { class: 'badge' }, t('role.outsider'))))))] : null));
}

// ---------- 3. 新会议 ----------
const stepStart = new Map(); // `${meetingId}:${step}` → 开始时间(给进度条计时)
function progressList(steps, id = '') {
  return h('ul', { class: 'progress', id: 'progress' }, steps.map((s) => {
    const k = `${id}:${s.name}`;
    if (s.state === 'active' && !stepStart.has(k)) stepStart.set(k, Date.now());
    return h('li', { class: s.state, 'data-step': s.name }, h('span', { class: 'ic' }, s.state === 'done' ? '✓' : s.state === 'error' ? '!' : ''),
      h('div', { style: 'flex:1' }, t(`step.${s.name}`), s.state === 'active' ? h('div', { class: 'small muted', style: 'font-weight:400' }, t(`step.hint.${s.name}`)) : null),
      s.state === 'active' ? h('span', { class: 'small faint elapsed', 'data-since': stepStart.get(k) }, '0s') : null);
  }));
}
function failBanner(id, err, canRetry) {
  const b = h('div', { class: 'banner warn', id: 'failed', style: 'margin-top:12px' }, t('m.error', { e: err === 'interrupted' ? (getLang() === 'zh' ? '处理被中断（服务重启）' : 'interrupted by a restart') : err }));
  if (canRetry) b.append(' ', h('button', { class: 'btn sm', id: 'retry', style: 'margin-left:10px', onclick: async (e) => { e.target.disabled = true; e.target.textContent = t('m.retrying'); try { await api(`/api/meetings/${id}/retry`, { method: 'POST' }); } catch (x) { b.append(' ', t('err.generic', { e: x.message })); return; } screenMeeting(id); } }, t('m.retry')));
  return b;
}
function watchProgress(id, box, onReady, canRetry = false) {
  const es = new EventSource(`/api/meetings/${id}/events`);
  const tick = setInterval(() => { if (!box.isConnected) { clearInterval(tick); es.close(); return; } for (const el of box.querySelectorAll('.elapsed')) el.textContent = `${Math.round((Date.now() - Number(el.dataset.since)) / 1000)}s`; }, 500);
  es.onmessage = (ev) => {
    const p = JSON.parse(ev.data);
    box.replaceChildren(progressList(p.steps, id), p.status === 'error' ? failBanner(id, p.error, canRetry) : h('p', { class: 'small faint', style: 'margin:12px 0 0' }, t('step.note')));
    if (p.status !== 'processing') { es.close(); clearInterval(tick); if (p.status === 'ready') onReady(); }
  };
  return es;
}
function screenNew() {
  const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const title = h('input', { class: 'input', id: 'title', placeholder: t('new.mtitlePh') });
  const date = h('input', { class: 'input', id: 'date', type: 'date', value: today });
  const lang = h('select', { class: 'input', id: 'lang' }, h('option', { value: 'auto' }, t('new.langAuto')), h('option', { value: 'zh' }, '中文'), h('option', { value: 'en' }, 'English'));
  const ta = h('textarea', { class: 'input', id: 'transcript', placeholder: t('new.paste'), spellcheck: 'false' });
  const fileIn = h('input', { type: 'file', accept: '.vtt,.srt,.txt,text/*', class: 'hidden', id: 'file' });
  const drop = h('div', { class: 'drop', id: 'drop' }, '⇪ ', t('new.drop'), ' ', h('span', { class: 'link', onclick: () => fileIn.click() }, t('new.pick')), h('div', { class: 'small faint', id: 'fname' }));
  const detect = h('div', { id: 'detect' });
  const me = h('select', { class: 'input', id: 'me' });
  const go_ = h('button', { class: 'btn accent lg', id: 'process' }, t('new.go'));
  const err = h('div', { class: 'small', style: 'color:var(--err)' });
  let timer, speakers = [];
  const loadFile = async (f) => { ta.value = await f.text(); drop.querySelector('#fname').textContent = f.name; if (!title.value) title.value = f.name.replace(/\.(vtt|srt|txt)$/i, '').replace(/[_-]+/g, ' '); preview(); };
  fileIn.onchange = () => fileIn.files[0] && loadFile(fileIn.files[0]);
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) loadFile(f); };
  async function preview() {
    if (!ta.value.trim()) { detect.replaceChildren(); speakers = []; return; }
    const r = await api('/api/parse', { method: 'POST', body: { transcript: ta.value } });
    speakers = r.speakers;
    me.replaceChildren(h('option', { value: '' }, t('new.meNone')), speakers.map((s) => h('option', { value: s.label }, s.label)));
    const mine = speakers.find((s) => s.label === S.user.name); if (mine) me.value = mine.label;
    detect.replaceChildren(h('div', { class: 'sunk' },
      h('div', { class: 'row', style: 'justify-content:space-between' }, h('b', {}, t('new.detected', { n: speakers.length })), h('span', { class: 'small muted' }, t('new.format', { f: r.format.toUpperCase() }), ' · ', t('new.lines', { n: r.lines }))),
      speakers.length ? h('div', { class: 'speakers', id: 'speakers' }, speakers.map((s) => h('span', { class: 'spk', 'data-label': s.label }, avatar(s.label), s.label, h('span', { class: 'n' }, s.lines)))) : h('div', { class: 'small', style: 'color:var(--err)' }, t('new.noSpeakers')),
      speakers.length ? h('div', { style: 'margin-top:12px;max-width:320px' }, h('label', { class: 'field', for: 'me' }, t('new.me')), me) : null));
  }
  ta.oninput = () => { clearTimeout(timer); timer = setTimeout(preview, 350); };
  go_.onclick = async () => {
    err.textContent = '';
    if (!ta.value.trim()) { err.textContent = t('new.needText'); return; }
    go_.disabled = true;
    try {
      const m = await api('/api/meetings', { method: 'POST', body: { title: title.value, date: date.value, lang: lang.value, transcript: ta.value, myLabel: me.value || null } });
      history.pushState({}, '', `/m/${m.id}`);
      screenMeeting(m.id);
    } catch (e) { err.textContent = t('err.generic', { e: e.message }); go_.disabled = false; }
  };
  view.replaceChildren(h('div', { class: 'narrow stack' },
    h('div', {}, h('h1', {}, t('new.title')), h('p', { class: 'lead', style: 'margin-bottom:0' }, t('new.lead'))),
    h('div', { class: 'grid-3' }, h('div', {}, h('label', { class: 'field', for: 'title' }, t('new.mtitle')), title), h('div', {}, h('label', { class: 'field', for: 'date' }, t('new.date')), date), h('div', {}, h('label', { class: 'field', for: 'lang' }, t('new.lang')), lang)),
    drop, fileIn, ta, detect,
    h('div', { class: 'row' }, go_, err), h('p', { class: 'small faint' }, t('new.privacy'))));
}

// ---------- 打开封存纪要(浏览器内解密) ----------
async function openMeeting(id, version) {
  const k = `${id}:${version}`;
  if (S.opened.has(k)) return S.opened.get(k);
  const a = await api(`/api/meetings/${id}/artefact`);
  const mine = await sealArtefact.openArtefact(a, S.identity, { signer: S.config.ember });
  const pub = await sealArtefact.openArtefact(await api(`/api/meetings/${id}/public`), null, { signer: S.config.ember });
  const r = { artefact: a, mine, pub };
  S.opened.set(k, r);
  return r;
}
// View.blocks[].parts:[{text} | {sealId, sealKind, text: 明文|null}];没有 parts 时按 [sealed] 标记切开
const partsOf = (block) => (Array.isArray(block.parts) ? block.parts : splitSealed(block.text));
function splitSealed(text) {
  const out = []; let last = 0;
  for (const m of String(text).matchAll(/\[sealed\]/g)) { if (m.index > last) out.push({ text: text.slice(last, m.index) }); out.push({ sealId: 'x', text: null }); last = m.index + m[0].length; }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}
const KIND_ORDER = ['decision', 'todo', 'idea', 'fact'];
// 系统议题名:库按会议语言存 'Room-only' / '会内事项'(存储值不变),界面按当前语言显示
const ROOM_TOPICS = new Set(['Room-only', '会内事项']);
const topicLabel = (topic) => (ROOM_TOPICS.has(topic) ? t('topic.roomOnly') : topic);
const kindLabel = (kind) => (t(`m.kind.${kind}`) === `m.kind.${kind}` ? kind : t(`m.kind.${kind}`));
// 封条明细:只用观看者自己能知道的信息(自己解开的封条类型;正文里 🔒 的位置本来就公开;其余只给总数)
function sealBreakdown(v) {
  let name = 0, sensitive = 0, inline = 0;
  for (const b of v.blocks) for (const p of partsOf(b)) if (p.sealId) { if (p.text == null) inline++; else if (p.sealKind === 'name') name++; else sensitive++; }
  const attribution = (v.attributions || []).length, count = (v.counts || []).length;
  const other = Math.max(0, v.opened.length - name - sensitive - attribution - count);
  return { opened: v.opened.length, kinds: { sensitive, name, attribution, count, other }, inline, rest: Math.max(0, (v.sealed ?? 0) - inline) };
}
function sealStats(v) {
  const s = sealBreakdown(v);
  const list = Object.entries(s.kinds).filter(([, n]) => n > 0).map(([k, n]) => t(`m.k.${k}`, { n })).join(getLang() === 'zh' ? '、' : ', ');
  const pop = h('div', { class: 'stat-pop hidden', id: 'seal-detail', role: 'note' },
    h('p', {}, s.opened ? t('m.statsOpened', { o: s.opened, list }) : t('m.statsOpenedNone')),
    s.inline ? h('p', {}, t('m.statsInline', { n: s.inline })) : null,
    s.rest ? h('p', {}, t('m.statsRest', { n: s.rest })) : null,
    s.inline || s.rest ? h('p', { class: 'muted' }, t('m.statsWhy')) : null);
  const btn = h('button', { class: 'info-btn', id: 'seal-info', type: 'button', title: t('m.statsInfo'), 'aria-label': t('m.statsInfo'), 'aria-expanded': 'false',
    onclick: () => { const open = pop.classList.toggle('hidden') === false; btn.setAttribute('aria-expanded', String(open)); } }, 'i');
  return h('span', { class: 'stat', id: 'seal-stats' }, t('m.stats', { o: s.opened }), ' ', btn, pop);
}
function groupByTopic(v) {
  const topics = [];
  for (const b of v.blocks) { let g = topics.find((x) => x.topic === b.topic); if (!g) topics.push(g = { topic: b.topic, blocks: [] }); g.blocks.push(b); }
  return topics;
}
function renderMinutes(v, pubView, { outsider = false } = {}) {
  const mineIds = new Map((v.attributions || []).map((a) => [a.blockId, a.note]));
  const counts = new Map((v.counts || []).map((c) => [c.topic, c.speakers]));
  return h('div', { id: 'minutes', 'data-view': outsider ? 'outsider' : 'me' }, groupByTopic(v).map((g) => h('section', { class: 'topic' },
    h('div', { class: 'topic-h' }, h('h2', {}, topicLabel(g.topic) || '—'), counts.has(g.topic) ? h('span', { class: 'badge organiser', title: t('m.countTip'), 'data-count': counts.get(g.topic) }, t('m.count', { n: counts.get(g.topic) })) : null),
    KIND_ORDER.concat([...new Set(g.blocks.map((b) => b.kind))].filter((k) => !KIND_ORDER.includes(k))).map((kind) => {
      const bs = g.blocks.filter((b) => b.kind === kind);
      if (!bs.length) return null;
      return [h('div', { class: 'kind-h' }, kindLabel(kind)), bs.map((b) => {
        const parts = partsOf(b);
        const mine = mineIds.has(b.id);
        return h('div', { class: `block k-${b.kind} ${mine ? 'mine' : ''}`, 'data-block': b.id },
          h('div', { class: 'txt' }, parts.map((p) => !p.sealId ? p.text
            : p.text != null ? h('mark', { class: 'open', title: t('m.unlockedTip'), 'data-seal': p.sealId }, p.text)
            : h('span', { class: 'locked', title: t('m.lockedTip'), 'data-seal': p.sealId }, '🔒 ', t('m.sealed')))),
          mine ? h('div', { class: 'note', title: t('m.mineTip'), 'data-mine': '' }, '← ', t('m.mine')) : h('div'));
      })];
    }))));
}

// ---------- 4. 会议视图 ----------
async function screenMeeting(id) {
  renderTop();
  view.replaceChildren(h('p', { class: 'muted' }, t('common.loading')));
  let m;
  try { m = await api(`/api/meetings/${id}`); } catch (e) { view.replaceChildren(h('div', { class: 'banner warn' }, t('claim.notFound'))); return; }
  const head = h('div', { class: 'mhead' },
    h('div', {}, h('div', { class: 'small muted' }, h('a', { href: '/library', 'data-link': '', class: 'faint' }, '← ', t('nav.library')), ' · ', fmtDate(m.date)), h('h1', { id: 'mtitle' }, m.title), h('div', { class: 'row' }, roleBadge(m), statusBadge(m.status))));
  if (m.status !== 'ready') {
    const box = h('div', { class: 'card narrow' });
    view.replaceChildren(head, h('div', { class: 'narrow' }, h('h2', {}, t('step.title'))), box);
    box.append(progressList(m.steps, id));
    if (m.status === 'processing') watchProgress(id, box, () => screenMeeting(id), !!m.organiser);
    else box.append(failBanner(id, m.error, !!m.organiser));
    return;
  }
  let opened;
  try { opened = await openMeeting(id, m.version); } catch (e) { view.replaceChildren(head, h('div', { class: 'banner warn' }, t('err.generic', { e: e.message }))); return; }
  const { mine, pub, artefact } = opened;
  let mode = 'me';
  const body = h('div');
  const seg = h('div', { class: 'seg', role: 'tablist', 'aria-label': t('m.viewAs') });
  const draw = () => {
    seg.replaceChildren(...[['me', 'm.viewMe'], ['outsider', 'm.viewOutsider']].map(([k, l]) => h('button', { class: mode === k ? 'on' : '', role: 'tab', 'data-viewas': k, onclick: () => { mode = k; draw(); } }, t(l))));
    const v = mode === 'me' ? mine : pub;
    body.replaceChildren(
      h('div', { class: 'banner who', id: 'who-note', 'data-role': mode === 'outsider' ? 'outsider' : m.role }, t(`m.who.${mode === 'outsider' ? 'outsider' : m.role}`)),
      howTo(),
      mode === 'outsider' ? h('div', { class: 'banner outsider', id: 'outsider-note' }, t('m.outsiderNote'))
        : h('div', { class: 'legend' }, h('span', {}, h('i', { class: 'sw-open' }), t('m.legendOpen')), h('span', {}, h('i', { class: 'sw-lock' }), t('m.legendLocked')), h('span', {}, h('i', { class: 'sw-mine' }), t('m.legendMine')),
          sealStats(mine)),

      renderMinutes(v, pub, { outsider: mode === 'outsider' }));
  };
  draw();

  const side = h('aside', { class: 'side' });
  side.append(h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, t('m.export')),
    h('div', { class: 'stack' },
      h('button', { class: 'btn', style: 'width:100%', id: 'dl-sealed', onclick: () => download(`${m.title}.ember.json`, artefact) }, '⤓ ', t('m.download')),
      h('button', { class: 'btn', style: 'width:100%', id: 'dl-text', onclick: () => downloadText(`${m.title}.md`, viewToMarkdown(mine)) }, '⤓ ', t('m.downloadText')),
      h('button', { class: 'btn', style: 'width:100%', id: 'dl-public', onclick: async () => download(`${m.title}.public.ember.json`, await api(`/api/meetings/${id}/public`)) }, t('m.downloadPublic')),
      m.organiser ? shareBox(m) : null,
      h('a', { class: 'btn ghost', style: 'width:100%', href: '/ask', 'data-link': '' }, '✦ ', t('m.askThis')))));
  if (m.organiser) side.append(seatsPanel(m));
  view.replaceChildren(head,
    h('div', { class: 'layout' }, h('div', {},
      h('div', { class: 'row', style: 'justify-content:space-between' }, h('div', { class: 'row' }, h('span', { class: 'small muted' }, t('m.viewAs')), seg),
        h('span', { class: 'badge ok', title: S.config.ember?.id || '' }, '✓ ', t('m.signed'))), body), side));
}
function howTo() {
  const d = h('details', { class: 'howto', id: 'howto' }, h('summary', {}, t('m.howTitle')), h('ul', {}, ['m.how1', 'm.how2', 'm.how3', 'm.how4'].map((k) => h('li', {}, t(k)))));
  if (localStorage.getItem('eh.howto') !== 'closed') d.open = true;
  d.ontoggle = () => localStorage.setItem('eh.howto', d.open ? 'open' : 'closed');
  return d;
}
function shareBox(m) {
  const box = h('div', { id: 'sharebox' });
  const draw = () => box.replaceChildren(m.shareUrl
    ? h('div', { class: 'sunk small' }, h('div', { class: 'muted' }, t('m.shareOn')), h('div', { style: 'word-break:break-all;margin:4px 0 8px', id: 'share-url' }, h('a', { href: m.shareUrl, target: '_blank' }, m.shareUrl)),
      h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => copy(m.shareUrl) }, t('m.copy')), h('button', { class: 'btn ghost sm', onclick: async () => { await api(`/api/meetings/${m.id}/share`, { method: 'DELETE' }); m.shareUrl = null; draw(); } }, t('m.unshare'))))
    : h('div', {}, h('button', { class: 'btn', style: 'width:100%', id: 'share', onclick: async () => { m.shareUrl = (await api(`/api/meetings/${m.id}/share`, { method: 'POST' })).url; draw(); } }, '↗ ', t('m.share')), h('p', { class: 'small faint', style: 'margin:6px 0 0' }, t('m.shareNote'))));
  draw();
  return box;
}
function seatsPanel(m) {
  return h('div', { class: 'card', id: 'seats' },
    h('h3', { style: 'margin-top:0' }, t('m.seats')), h('p', { class: 'small muted', style: 'margin-top:0' }, t('m.seatsNote')),
    m.claims.map((c) => h('div', { class: 'seat', 'data-label': c.label },
      avatar(c.label),
      h('div', { class: 'who' }, h('div', {}, h('b', {}, c.label)), h('div', { class: 'small ' + (c.claimed ? '' : 'faint') }, c.claimed ? [t('m.claimedBy', { name: c.claimedName }), c.me ? t('m.you') : ''] : t('m.unclaimed'))),
      c.claimed ? h('button', { class: 'btn ghost sm', onclick: async () => { if (!confirm(t('m.resetConfirm'))) return; await api(`/api/meetings/${m.id}/speakers/${encodeURIComponent(c.label)}/reset`, { method: 'POST' }); screenMeeting(m.id); } }, t('m.reset'))
        : h('button', { class: 'btn sm', 'data-claim-url': c.url, onclick: () => copy(c.url) }, t('m.copy')))),
    m.attendees?.length ? h('p', { class: 'small muted' }, t('m.attendees', { list: m.attendees.join(', ') })) : null,
    h('hr', { style: 'margin:12px 0' }),
    h('div', { class: 'small' }, h('b', {}, t('m.seatPage')), h('div', { class: 'muted' }, t('m.seatPageNote'))),
    h('button', { class: 'btn sm', style: 'margin-top:8px', id: 'copy-seat', 'data-url': m.seatUrl, onclick: () => copy(m.seatUrl) }, t('m.copy')));
}

// ---------- 5. 认领 ----------
async function needIdentity(box, name) {
  box.replaceChildren(h('p', { class: 'muted' }, t('claim.needId')), identityForm({ name, compact: true, onDone: () => route() }));
}
async function screenClaim(token) {
  const card = h('div', { class: 'card claim-card narrow' });
  view.replaceChildren(card);
  let c;
  try { c = await api(`/api/claim/${token}`); } catch { card.replaceChildren(h('p', {}, t('claim.notFound'))); return; }
  const header = [h('div', { class: 'small muted' }, c.title, ' · ', fmtDate(c.date)), h('h1', { style: 'margin-top:6px' }, t('claim.title'))];
  if (!S.user) { const box = h('div', { style: 'text-align:left' }); card.replaceChildren(...header, h('div', { class: 'who' }, c.label), box); needIdentity(box, c.label); return; }
  if (c.mine) return claimDone(card, c.meetingId, header, t('claim.mine'));
  if (c.claimed) { card.replaceChildren(...header, h('div', { class: 'who' }, c.label), h('div', { class: 'banner warn' }, t('claim.taken'))); return; }
  if (c.status !== 'ready') { card.replaceChildren(...header, h('div', { class: 'banner' }, t('claim.notReady'))); return; }
  const btn = h('button', { class: 'btn accent lg', id: 'confirm' }, t('claim.confirm'));
  const err = h('div', { class: 'small', style: 'color:var(--err);margin-top:8px' });
  btn.onclick = async () => {
    btn.disabled = true;
    try { await api(`/api/claim/${token}`, { method: 'POST' }); claimDone(card, c.meetingId, header, t('claim.doneNote')); }
    catch (e) { err.textContent = e.code === 'already_claimed' ? t('claim.taken') : t('err.generic', { e: e.message }); btn.disabled = false; }
  };
  card.replaceChildren(...header, h('p', { class: 'muted', style: 'margin:0' }, t('claim.qPre')), h('div', { class: 'who', id: 'claim-label' }, c.label, h('span', { class: 'faint' }, t('claim.qPost'))), btn, err,
    h('p', { class: 'small muted', style: 'text-align:left;margin-top:22px' }, t('claim.explain')));
}
function claimDone(card, meetingId, header, note) {
  card.replaceChildren(...header.slice(0, 1), h('div', { class: 'check', style: 'margin-top:14px' }, '✓'), h('h2', { id: 'claimed' }, t('claim.done')), h('p', { class: 'muted' }, note),
    h('a', { class: 'btn primary', href: `/m/${meetingId}`, 'data-link': '', id: 'open-minutes' }, t('step.open')));
}
async function screenSeat(token) {
  const card = h('div', { class: 'card narrow', style: 'padding:28px' });
  view.replaceChildren(card);
  let s;
  try { s = await api(`/api/seat/${token}`); } catch { card.replaceChildren(h('p', {}, t('claim.notFound'))); return; }
  const header = [h('div', { class: 'small muted' }, s.title, ' · ', fmtDate(s.date)), h('h1', { style: 'margin-top:6px' }, t('seat.title'))];
  if (!S.user) { const box = h('div'); card.replaceChildren(...header, box); needIdentity(box, ''); return; }
  const mine = s.seats.find((x) => x.mine);
  if (mine || s.attendee) return claimDone(card, s.meetingId, header, t('claim.mine'));
  if (s.status !== 'ready') { card.replaceChildren(...header, h('div', { class: 'banner' }, t('claim.notReady'))); return; }
  let pick = null;
  const choices = h('div', { class: 'choices' });
  const opts = [...s.seats.map((x) => ({ key: x.label, label: x.label, dis: x.claimed })), { key: '__attendee', label: t('seat.attendee'), dis: false }];
  const btn = h('button', { class: 'btn accent lg', id: 'seat-confirm', disabled: true }, t('seat.confirm'));
  const drawChoices = () => choices.replaceChildren(...opts.map((o) => h('label', { class: `choice ${o.dis ? 'dis' : ''} ${pick === o.key ? 'sel' : ''}`, 'data-seat': o.key },
    h('input', { type: 'radio', name: 'seat', disabled: o.dis, checked: pick === o.key, onchange: () => { pick = o.key; btn.disabled = false; drawChoices(); } }),
    o.key === '__attendee' ? h('span', { class: 'avatar', style: 'background:var(--faint)' }, '·') : avatar(o.label), h('span', {}, o.label), o.dis ? h('span', { class: 'badge', style: 'margin-left:auto' }, t('seat.taken')) : null)));
  drawChoices();
  const err = h('div', { class: 'small', style: 'color:var(--err)' });
  btn.onclick = async () => {
    btn.disabled = true;
    try { await api(`/api/seat/${token}`, { method: 'POST', body: pick === '__attendee' ? { attendee: true } : { label: pick } }); claimDone(card, s.meetingId, header, t('claim.doneNote')); }
    catch (e) { err.textContent = e.code === 'already_claimed' ? t('claim.taken') : t('err.generic', { e: e.message }); btn.disabled = false; }
  };
  card.replaceChildren(...header, h('p', { class: 'muted' }, t('seat.lead')), choices, h('div', { class: 'row' }, btn, err), h('p', { class: 'small muted', style: 'margin-top:18px' }, t('claim.explain')));
}

// ---------- 6. 问答 ----------
function viewToText(v) {
  const mine = new Map((v.attributions || []).map((a) => [a.blockId, a.note]));
  const counts = new Map((v.counts || []).map((c) => [c.topic, c.speakers]));
  return groupByTopic(v).map((g) => [`## ${topicLabel(g.topic)}${counts.has(g.topic) ? ` (${counts.get(g.topic)} speakers on this topic; identities not recorded)` : ''}`,
    ...g.blocks.map((b) => `- (${b.kind}) ${b.text}${mine.has(b.id) ? ` {YOUR OWN ATTRIBUTION: ${mine.get(b.id)}}` : ''}`)].join('\n')).join('\n\n');
}
// 人读的导出:你能看到的内容,议题名、类型、标注都按界面语言
function viewToMarkdown(v) {
  const mine = new Set((v.attributions || []).map((a) => a.blockId));
  const counts = new Map((v.counts || []).map((c) => [c.topic, c.speakers]));
  const out = [`# ${v.meta?.title || ''}`, '', fmtDate(v.meta?.date || ''), ''];
  for (const g of groupByTopic(v)) {
    out.push(`## ${topicLabel(g.topic)}${counts.has(g.topic) ? ` (${t('m.count', { n: counts.get(g.topic) })})` : ''}`, '');
    for (const b of g.blocks) out.push(`- **${kindLabel(b.kind)}** ${partsOf(b).map((p) => (p.sealId && p.text == null ? `🔒${t('m.sealed')}` : p.text)).join('')}${mine.has(b.id) ? ` _(${t('m.mine')})_` : ''}`);
    out.push('');
  }
  return out.join('\n');
}
function downloadText(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  const a = h('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
}
async function buildContext() {
  const { meetings, publicShares } = await api('/api/meetings');
  const ctx = [];
  for (const m of meetings.filter((x) => x.status === 'ready')) {
    const d = await api(`/api/meetings/${m.id}`);
    const { mine } = await openMeeting(m.id, d.version);
    ctx.push({ meetingId: m.id, title: m.title, date: m.date, href: `/m/${m.id}`, text: viewToText(mine) });
  }
  for (const s of publicShares) {
    const { artefact } = await api(`/api/public/${s.token}`);
    ctx.push({ meetingId: `p:${s.token}`, title: s.title, date: s.date, href: `/p/${s.token}`, text: viewToText(await sealArtefact.openArtefact(artefact, null, { signer: S.config.ember })) });
  }
  return ctx;
}
function renderAnswer(text, refs) {
  const byRef = new Map(refs.map((r) => [r.ref, r]));
  const lines = esc(text).split('\n');
  let html = '', inList = false;
  for (const l of lines) {
    const li = /^\s*[-*•]\s+(.*)$/.exec(l);
    if (li && !inList) { html += '<ul>'; inList = true; }
    if (!li && inList) { html += '</ul>'; inList = false; }
    html += li ? `<li>${li[1]}</li>` : `${l}\n`;
  }
  if (inList) html += '</ul>';
  return html.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\[(M\d+)\]/g, (all, r) => byRef.has(r) ? `<a class="cite" href="${esc(byRef.get(r).href)}" data-link title="${esc(byRef.get(r).title)}">${r}</a>` : all);
}
async function screenAsk() {
  const chat = h('div', { class: 'chat', id: 'chat' });
  const input = h('input', { id: 'question', placeholder: t('ask.ph'), autocomplete: 'off' });
  const send = h('button', { class: 'btn primary', id: 'ask-send' }, t('ask.send'));
  const notice = h('div', { class: 'notice', id: 'ask-notice' }, h('span', {}, '🔑'), h('div', {}, h('b', {}, t('ask.notice')), h('div', { class: 'small', id: 'ask-count' }, t('ask.loading'))));
  let ctxP = buildContext().then((c) => { notice.querySelector('#ask-count').textContent = t('ask.noticeMore', { n: c.length }); return c; });
  const examples = h('div', { class: 'examples' }, ['ask.ex1', 'ask.ex2', 'ask.ex3'].map((k) => h('button', { class: 'btn sm', onclick: () => { input.value = t(k); ask(); } }, t(k))));
  const drawHistory = () => { chat.replaceChildren(...S.chat.map((x) => x.el)); if (S.chat.length) { examples.classList.add('hidden'); document.getElementById('ask-empty')?.classList.add('hidden'); } };
  async function ask() {
    const q = input.value.trim(); if (!q) return;
    input.value = ''; send.disabled = true;
    const ctx = await ctxP;
    const bodyEl = h('div', { class: 'body caret' }, h('span', { class: 'faint' }, t('ask.thinking')));
    const srcEl = h('div', { class: 'sources' });
    const a = h('div', { class: 'msg a', 'data-answer': '' }, bodyEl, srcEl);
    S.chat.push({ el: h('div', { class: 'msg q' }, q) }, { el: a });
    drawHistory();
    const refs = ctx.map((c, i) => ({ ref: `M${i + 1}`, ...c }));
    let text = '';
    try {
      const res = await fetch('/api/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: q, context: ctx.map(({ meetingId, title, date, text: tx }) => ({ meetingId, title, date, text: tx })) }) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
      for (;;) {
        const { value, done } = await reader.read(); if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const line = buf.slice(0, i).replace(/^data:\s*/, ''); buf = buf.slice(i + 2);
          const ev = JSON.parse(line);
          if (ev.delta) { text += ev.delta; bodyEl.innerHTML = renderAnswer(text, refs); }
          if (ev.error) throw new Error(ev.error);
          if (ev.done) {
            bodyEl.classList.remove('caret');
            const cited = ev.cited.map((c) => refs.find((r) => r.ref === c.ref)).filter(Boolean);
            const chips = cited.map((r) => h('a', { class: 'src', href: r.href, 'data-link': '', 'data-source': r.meetingId }, h('b', {}, r.ref), r.title, h('span', { class: 'faint' }, r.date)));
            srcEl.replaceChildren(h('span', { class: 'small muted' }, t('ask.sources')), ...(chips.length ? chips : [h('span', { class: 'small faint' }, t('ask.noSources'))]));
          }
        }
      }
    } catch (e) { bodyEl.classList.remove('caret'); bodyEl.append(h('div', { class: 'banner warn' }, t('err.generic', { e: e.message }))); }
    send.disabled = false; input.focus();
  }
  send.onclick = ask;
  input.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) ask(); };
  view.replaceChildren(h('div', { class: 'narrow', style: 'max-width:760px' }, h('h1', {}, t('ask.title')), notice, h('p', { class: 'muted', id: 'ask-empty', style: 'text-align:center;margin-top:40px' }, t('ask.empty')), examples, chat),
    h('div', { class: 'composer' }, h('div', { class: 'composer-in' }, input, send)));
  drawHistory();
  input.focus();
}

// ---------- 7. 公开分享页 ----------
async function screenPublic(token) {
  view.replaceChildren(h('p', { class: 'muted' }, t('common.loading')));
  let r;
  try { r = await api(`/api/public/${token}`); } catch { view.replaceChildren(h('div', { class: 'card narrow' }, h('p', {}, t('pub.notFound')))); return; }
  const v = await sealArtefact.openArtefact(r.artefact, null, { signer: S.config.ember });
  view.replaceChildren(h('div', { style: 'max-width:780px;margin:0 auto' },
    h('div', { class: 'small muted' }, t('pub.title'), ' · ', fmtDate(v.meta.date)),
    h('h1', { id: 'ptitle' }, v.meta.title),
    h('div', { class: 'pub-rule' }, h('span', { style: 'font-size:18px' }, '⚖'), h('div', {}, h('div', {}, t('pub.rule')), h('div', { class: 'small faint', style: 'margin-top:4px' }, t('pub.signed')))),
    h('div', { class: 'banner who', id: 'who-note', 'data-role': 'outsider' }, t('m.who.outsider')),
    howTo(),
    renderMinutes(v, v, { outsider: true }),
    S.user ? null : h('p', { style: 'margin-top:36px;text-align:center' }, h('a', { class: 'btn', href: '/welcome', 'data-link': '' }, t('pub.cta')))));
}

window.addEventListener('unhandledrejection', (e) => { console.error(e.reason); });
const p0 = location.pathname;
if (/^\/(claim|seat)\//.test(p0)) sessionStorage.setItem('eh.return', p0);
route();
