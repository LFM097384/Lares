// Ember Hub · 单页应用。所有解密都在浏览器里完成:私钥在 IndexedDB,封存库从 /lib/seal/ 载入(和服务器同一份代码)。
import { t, getLang, setLang } from './i18n.js';
import * as ks from './keystore.js';
import { h, esc } from './dom.js';
import { mountSprite, sealMark, stampMark, openMark, lineIcon } from './marks.js';
import { renderMinutes, partsOf, groupByTopic, topicLabel, kindLabel } from './minutes.js';
import { landing } from './landing.js';

const sealIdentity = await import('/lib/seal/identity.mjs');
const sealArtefact = await import('/lib/seal/artefact.mjs');

const S = { identity: null, user: null, config: null, fp: '', opened: new Map(), chat: [] };
const view = document.getElementById('view');
mountSprite();
setLang(getLang());

// ---------- 小工具 ----------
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
const initials = (n) => (String(n || '?').trim().match(/^[\u4e00-\u9fff]/) ? String(n).trim().slice(-1) : String(n || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase());
const avatar = (name) => h('span', { class: 'avatar', 'aria-hidden': 'true' }, initials(name));
const fmtDate = (d) => { try { return new Date(d + 'T12:00:00').toLocaleDateString(getLang() === 'zh' ? 'zh-CN' : 'en-GB', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' }); } catch { return d; } };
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
  const err = h('div', { class: 'small err-text', role: 'alert' });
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
    h('div', { class: 'row' }, btn, h('span', { class: 'muted small' }, t('welcome.or')), h('button', { class: 'btn ghost', id: 'restore', type: 'button', onclick: () => fileIn.click() }, t('welcome.restore')), fileIn),
    compact ? null : h('p', { class: 'small muted' }, t('welcome.keysNote')), err);
}
function backupIdentity() { download(`ember-key-${S.identity.name.replace(/[^\p{L}\p{N}]+/gu, '-')}.json`, S.identity); }

// ---------- 顶栏 ----------
function renderTop() {
  const top = document.getElementById('top');
  const path = location.pathname;
  const nav = S.user ? h('nav', { class: 'nav', 'aria-label': t('nav.main') },
    [['/library', 'nav.library'], ['/new', 'nav.new'], ['/ask', 'nav.ask']].map(([p, k]) => h('a', { href: p, 'data-link': '', class: path.startsWith(p) || (p === '/library' && (path === '/' || path.startsWith('/m/'))) ? 'on' : '', 'aria-current': path === p ? 'page' : null }, t(k)))) : null;
  const idChip = S.user ? h('button', { class: 'chip-id', title: t('id.fingerprint'), onclick: () => idMenu() }, avatar(S.user.name), h('span', {}, S.user.name), h('span', { class: 'fp' }, S.fp.slice(0, 9))) : null;
  // replaceChildren(null) would insert the literal text "null": drop the absent pieces first
  top.replaceChildren(...[
    h('a', { class: 'brand', href: '/', 'data-link': '' }, sealMark(), h('span', {}, t('app.name')), h('small', {}, t('app.tagline'))),
    nav, h('div', { class: 'spacer' }),
    h('div', { class: 'tools' },
      !S.user && path !== '/welcome' ? h('a', { class: 'btn ghost sm', id: 'signin', href: '/welcome', 'data-link': '' }, t('nav.signin')) : null,
      h('button', { class: 'btn ghost sm', id: 'lang', type: 'button', lang: getLang() === 'zh' ? 'en' : 'zh-CN', onclick: async () => { setLang(getLang() === 'zh' ? 'en' : 'zh'); await route(); document.getElementById('lang')?.focus(); } }, t('nav.lang')),
      h('button', { class: 'icon-btn', title: t('nav.theme'), 'aria-label': t('nav.theme'), onclick: () => { const d = document.documentElement; d.dataset.theme = d.dataset.theme === 'dark' ? 'light' : 'dark'; localStorage.setItem('eh.theme', d.dataset.theme); } }, lineIcon('theme')),
      idChip)].filter(Boolean));
  document.getElementById('foot').replaceChildren(t('footer'), ' · ', h('a', { href: '/about', 'data-link': '' }, t('nav.about')));
  document.getElementById('skip').textContent = t('nav.skip');
}
function idMenu() {
  const dlg = h('dialog', { class: 'id-dlg', 'aria-label': t('id.fingerprint') },
    h('div', { class: 'row' }, avatar(S.user.name), h('b', {}, S.user.name)),
    h('h2', { class: 'label' }, t('id.fingerprint')), h('div', { class: 'fp-big' }, S.fp),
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
let shownPath = '';
addEventListener('popstate', () => { if (location.pathname !== shownPath) route(); }); // 页内锚点也会触发 popstate,不必重画
let routeSeq = 0;
async function route() {
  const seq = ++routeSeq;
  const p = shownPath = location.pathname;
  document.title = t('l.title');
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
  if (p === '/about' || (p === '/' && !ok)) return screenLanding();
  if (!ok) { if (p !== '/welcome') sessionStorage.setItem('eh.return', p); return screenWelcome(); }
  if (p === '/welcome') return screenWelcome();
  if (p === '/sample') return startSample();
  if (p === '/' || p === '/library') return screenLibrary();
  if (p === '/new') return screenNew();
  if (p === '/ask') return screenAsk();
  if ((m = /^\/m\/([\w-]+)$/.exec(p))) return screenMeeting(m[1]);
  return screenLibrary();
}

// ---------- 0. 落地页 ----------
function screenLanding() {
  const via = (path) => ({ href: path, link: true });
  view.replaceChildren(landing({ seal: sealArtefact, actions: { bring: via('/new'), sample: via('/sample') } }));
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
}
async function startSample() {
  view.replaceChildren(h('p', { class: 'muted' }, t('lib.sampling')));
  try {
    const m = await api('/api/meetings/sample', { method: 'POST', body: { lang: getLang() } });
    history.replaceState({}, '', `/m/${m.id}`); shownPath = location.pathname;
    screenMeeting(m.id);
  } catch (e) { view.replaceChildren(h('div', { class: 'banner warn', role: 'alert' }, t('err.generic', { e: e.message }))); }
}

// ---------- 1. 欢迎 / 身份 ----------
async function screenWelcome() {
  const right = h('div', { class: 'panel' });
  const after = () => {
    const back = sessionStorage.getItem('eh.return');
    right.replaceChildren(
      h('h2', {}, t('welcome.done')),
      h('div', {}, h('div', { class: 'small muted' }, t('welcome.fp')), h('div', { class: 'fp-big', id: 'fingerprint' }, S.fp)),
      h('p', { class: 'small muted' }, t('welcome.backupNote')),
      h('div', { class: 'row' }, h('button', { class: 'btn primary', id: 'continue', onclick: () => go(back || '/library') }, back ? t('welcome.next') : t('welcome.continue')),
        h('button', { class: 'btn', id: 'backup', onclick: backupIdentity }, t('welcome.backup'))));
    sessionStorage.removeItem('eh.return');
  };
  if (S.user && location.pathname === '/welcome') after();
  else right.append(identityForm({ onDone: after }));
  if (S.config?.demo) {
    const list = await api('/api/demo/identities').catch(() => ({ identities: [] }));
    if (list.identities.length) right.append(h('hr'), h('h2', { class: 'label' }, t('welcome.demo')), h('p', { class: 'small muted', style: 'margin-top:0' }, t('welcome.demoNote')),
      h('div', { class: 'row' }, list.identities.map((d) => h('a', { class: 'btn sm', href: `/demo/${d.slug}`, 'data-link': '' }, avatar(d.name), d.name, h('span', { class: 'muted' }, `· ${d.role}`)))));
  }
  view.replaceChildren(h('div', { class: 'narrow' }, sealMark('big'), h('h1', {}, t('welcome.title')), h('p', { class: 'lead' }, t('welcome.lead')), right));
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
async function screenLibrary() {
  view.replaceChildren(h('p', { class: 'muted' }, t('common.loading')));
  const { meetings, publicShares } = await api('/api/meetings');
  const card = (m) => h('li', {}, h('a', { class: 'entry', href: `/m/${m.id}`, 'data-link': '', 'data-meeting': m.id },
    h('span', { class: 'd' }, fmtDate(m.date)),
    h('span', { class: 't' }, m.title),
    h('span', { class: 'foot' }, roleBadge(m), m.organiser && m.flow !== 'links' ? h('span', { class: 'muted small' }, t('lib.claimed', { n: m.claimed, m: m.speakers })) : null),
    statusBadge(m.status)));
  view.replaceChildren(h('div', {},
    h('div', { class: 'section-h first' }, h('h1', {}, t('lib.title')), h('a', { class: 'btn primary', href: '/new', 'data-link': '' }, t('lib.new'))),
    meetings.length ? h('ul', { class: 'ledger', id: 'meetings' }, meetings.map(card)) : h('div', { class: 'empty' }, sealMark('big'), h('p', { class: 'empty-t' }, t('lib.empty')), h('div', { class: 'row' }, h('a', { class: 'btn', id: 'try-sample', href: '/sample', 'data-link': '' }, t('lib.sample'))), h('p', { class: 'small muted' }, t('lib.sampleNote'))),
    publicShares.length ? [h('div', { class: 'section-h' }, h('h2', {}, t('lib.public')), h('span', { class: 'small muted' }, t('lib.publicNote'))),
      h('ul', { class: 'ledger', id: 'shares' }, publicShares.map((s) => h('li', {}, h('a', { class: 'entry', href: `/p/${s.token}`, 'data-link': '' },
        h('span', { class: 'd' }, fmtDate(s.date)), h('span', { class: 't' }, s.title), h('span', { class: 'foot' }, h('span', { class: 'badge' }, t('role.outsider')))))))] : null));
}

// ---------- 3. 新会议 ----------
const stepStart = new Map(); // `${meetingId}:${step}` → 开始时间(给进度条计时)
function progressList(steps, id = '') {
  return h('ul', { class: 'progress', id: 'progress' }, steps.map((s) => {
    const k = `${id}:${s.name}`;
    if (s.state === 'active' && !stepStart.has(k)) stepStart.set(k, Date.now());
    return h('li', { class: s.state, 'data-step': s.name }, h('span', { class: 'ic' }, s.state === 'done' ? lineIcon('check') : s.state === 'error' ? '!' : ''),
      h('div', { style: 'flex:1' }, t(`step.${s.name}`), s.state === 'active' ? h('div', { class: 'small muted', style: 'font-weight:400' }, t(`step.hint.${s.name}`)) : null),
      s.state === 'active' ? h('span', { class: 'small muted elapsed', 'data-since': stepStart.get(k) }, '0s') : null);
  }));
}
function failBanner(id, err, canRetry) {
  const b = h('div', { class: 'banner warn', id: 'failed', role: 'alert' }, t('m.error', { e: err === 'interrupted' ? t('m.interrupted') : err }));
  if (canRetry) b.append(' ', h('button', { class: 'btn sm', id: 'retry', onclick: async (e) => { e.target.disabled = true; e.target.textContent = t('m.retrying'); try { await api(`/api/meetings/${id}/retry`, { method: 'POST' }); } catch (x) { b.append(' ', t('err.generic', { e: x.message })); return; } screenMeeting(id); } }, t('m.retry')));
  return b;
}
function watchProgress(id, box, onReady, canRetry = false) {
  const es = new EventSource(`/api/meetings/${id}/events`);
  const tick = setInterval(() => { if (!box.isConnected) { clearInterval(tick); es.close(); return; } for (const el of box.querySelectorAll('.elapsed')) el.textContent = `${Math.round((Date.now() - Number(el.dataset.since)) / 1000)}s`; }, 500);
  es.onmessage = (ev) => {
    const p = JSON.parse(ev.data);
    box.replaceChildren(progressList(p.steps, id), p.status === 'error' ? failBanner(id, p.error, canRetry) : h('p', { class: 'small muted', style: 'margin:12px 0 0' }, t('step.note')));
    if (p.status !== 'processing') { es.close(); clearInterval(tick); if (p.status === 'ready') onReady(); }
  };
  return es;
}
function screenNew() {
  const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const title = h('input', { class: 'input', id: 'title', placeholder: t('new.mtitlePh') });
  const date = h('input', { class: 'input', id: 'date', type: 'date', value: today });
  const lang = h('select', { class: 'input', id: 'mlang' }, h('option', { value: 'auto' }, t('new.langAuto')), h('option', { value: 'zh' }, '中文'), h('option', { value: 'en' }, 'English'));
  const ta = h('textarea', { class: 'input', id: 'transcript', placeholder: t('new.paste'), 'aria-label': t('new.paste'), spellcheck: 'false' });
  const fileIn = h('input', { type: 'file', accept: '.vtt,.srt,.txt,text/*', class: 'hidden', id: 'file' });
  const drop = h('div', { class: 'drop', id: 'drop' }, t('new.drop'), ' ', h('button', { class: 'link', type: 'button', onclick: () => fileIn.click() }, t('new.pick')), h('div', { class: 'small muted', id: 'fname' }));
  const detect = h('div', { id: 'detect' });
  const me = h('select', { class: 'input', id: 'me' });
  const go_ = h('button', { class: 'btn primary lg', id: 'process' }, t('new.go'));
  const err = h('div', { class: 'small err-text', role: 'alert' });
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
    me.replaceChildren(h('option', { value: '' }, t('new.meNone')), ...speakers.map((s) => h('option', { value: s.label }, s.label)));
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
      history.pushState({}, '', `/m/${m.id}`); shownPath = location.pathname;
      screenMeeting(m.id);
    } catch (e) { err.textContent = t('err.generic', { e: e.message }); go_.disabled = false; }
  };
  view.replaceChildren(h('div', { class: 'narrow stack' },
    h('div', {}, h('h1', {}, t('new.title')), h('p', { class: 'lead', style: 'margin-bottom:0' }, t('new.lead'))),
    h('div', { class: 'grid-3' }, h('div', {}, h('label', { class: 'field', for: 'title' }, t('new.mtitle')), title), h('div', {}, h('label', { class: 'field', for: 'date' }, t('new.date')), date), h('div', {}, h('label', { class: 'field', for: 'mlang' }, t('new.lang')), lang)),
    drop, fileIn, ta, detect,
    h('div', { class: 'row' }, go_, err), h('p', { class: 'small muted' }, t('new.privacy'))));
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
// 封条明细:只用观看者自己能知道的信息(自己解开的封条类型;正文里火漆的位置本来就公开;其余只给总数)
function sealBreakdown(v) {
  let name = 0, sensitive = 0, inline = 0;
  for (const b of v.blocks) for (const p of partsOf(b)) if (p.sealId) { if (p.text == null) inline++; else if (p.sealKind === 'name') name++; else sensitive++; }
  const attribution = (v.attributions || []).length, count = (v.counts || []).length;
  const other = Math.max(0, v.opened.length - name - sensitive - attribution - count);
  return { opened: v.opened.length, kinds: { sensitive, name, attribution, count, other }, inline, rest: Math.max(0, (v.sealed ?? 0) - inline) };
}
function sealStats(v) {
  const s = sealBreakdown(v);
  const list = Object.entries(s.kinds).filter(([, n]) => n > 0).map(([k, n]) => t(`m.k.${k}`, { n })).join(t('list.sep'));
  const pop = h('div', { class: 'stat-pop hidden', id: 'seal-detail', role: 'note' },
    h('p', {}, s.opened ? t('m.statsOpened', { o: s.opened, list }) : t('m.statsOpenedNone')),
    s.inline ? h('p', {}, t('m.statsInline', { n: s.inline })) : null,
    s.rest ? h('p', {}, t('m.statsRest', { n: s.rest })) : null,
    s.inline || s.rest ? h('p', { class: 'muted' }, t('m.statsWhy')) : null);
  const btn = h('button', { class: 'info-btn', id: 'seal-info', type: 'button', title: t('m.statsInfo'), 'aria-label': t('m.statsInfo'), 'aria-expanded': 'false',
    onclick: () => { const open = pop.classList.toggle('hidden') === false; btn.setAttribute('aria-expanded', String(open)); } }, 'i');
  return h('span', { class: 'stat', id: 'seal-stats' }, t('m.stats', { o: s.opened }), ' ', btn, pop);
}
// ---------- 4. 会议视图 ----------
async function screenMeeting(id) {
  renderTop();
  view.replaceChildren(h('p', { class: 'muted' }, t('common.loading')));
  let m;
  try { m = await api(`/api/meetings/${id}`); } catch (e) { view.replaceChildren(h('div', { class: 'banner warn' }, t('claim.notFound'))); return; }
  const back = h('a', { href: '/library', 'data-link': '', class: 'back' }, h('span', { 'aria-hidden': 'true' }, '← '), t('nav.library'));
  const head = h('div', { class: 'mhead' }, back, h('h1', { id: 'mtitle' }, m.title), h('div', { class: 'row' }, h('span', { class: 'muted' }, fmtDate(m.date)), roleBadge(m), statusBadge(m.status)));
  if (m.status === 'review') { view.replaceChildren(h('div', { class: 'narrow' }, head, h('div', { class: 'banner' }, t('m.review')))); return; }
  if (m.status !== 'ready') {
    const box = h('div', { class: 'panel', 'aria-live': 'polite' });
    view.replaceChildren(h('div', { class: 'narrow' }, head, h('h2', {}, t('step.title')), box));
    box.append(progressList(m.steps, id));
    if (m.status === 'processing') watchProgress(id, box, () => screenMeeting(id), !!m.organiser);
    else box.append(failBanner(id, m.error, !!m.organiser));
    return;
  }
  let opened;
  try { opened = await openMeeting(id, m.version); } catch (e) { view.replaceChildren(head, h('div', { class: 'banner warn' }, t('err.generic', { e: e.message }))); return; }
  const { mine, pub, artefact } = opened;
  let mode = 'me', first = true; // 开封动画每次打开页面只放一次
  const body = h('div', { class: 'sheet-body' }), role = h('div', { class: 'sheet-role' }, roleBadge(m));
  const tabs = h('fieldset', { class: 'tabs' }, h('legend', {}, t('m.viewAs')), h('div', { class: 'tabs-in' }, [['me', 'm.viewMe'], ['outsider', 'm.viewOutsider']].map(([k, l]) => h('label', { class: 'tab', 'data-viewas': k },
    h('input', { type: 'radio', name: 'viewas', value: k, checked: k === mode, onchange: () => { mode = k; draw(); } }), h('span', {}, t(l))))));
  const draw = () => {
    const out = mode === 'outsider';
    role.hidden = out;
    body.replaceChildren(...[
      h('p', { class: 'who-line', id: 'who-note', 'data-role': out ? 'outsider' : m.role }, t(out ? 'm.who.asOutsider' : `m.who.${m.role}`)),
      h('div', { class: 'legend' }, legend(out ? pub : mine), out ? null : sealStats(mine)),
      out ? h('p', { class: 'aside', id: 'outsider-note' }, t('m.outsiderNote')) : null,
      howTo(),
      renderMinutes(out ? pub : mine, { outsider: out, animate: first }),
      h('p', { class: 'print-only' }, t(out ? 'p.notePublic' : 'p.note'))].filter(Boolean)); // replaceChildren(null) 会写出 "null"
    first = false;
  };
  draw();

  const side = h('aside', { class: 'side', 'aria-label': t('m.export') });
  side.append(h('section', {}, h('h2', { class: 'label' }, t('m.export')),
    h('div', { class: 'side-list' },
      h('button', { class: 'btn', id: 'dl-sealed', onclick: () => download(`${m.title}.ember.json`, artefact) }, t('m.download')),
      h('button', { class: 'btn', id: 'dl-text', onclick: () => downloadText(`${m.title}.md`, viewToMarkdown(mine)) }, t('m.downloadText')),
      h('button', { class: 'btn', id: 'dl-public', onclick: async () => download(`${m.title}.public.ember.json`, await api(`/api/meetings/${id}/public`)) }, t('m.downloadPublic')),
      h('button', { class: 'btn', id: 'print', onclick: () => print() }, t('m.print')),
      h('a', { class: 'btn', href: '/ask', 'data-link': '' }, t('m.askThis')))));
  if (m.organiser) side.append(h('section', {}, h('h2', { class: 'label' }, t('m.shareOn')), shareBox(m)));
  if (m.organiser && m.claims?.length) side.append(seatsPanel(m));
  view.replaceChildren(h('div', { class: 'layout' },
    h('div', {}, back, tabs, h('article', { class: 'sheet' },
      h('header', { class: 'sheet-h' }, head.querySelector('h1'), h('span', { class: 'sheet-date' }, fmtDate(m.date)), role),
      body,
      h('footer', { class: 'signed', title: S.config.ember?.id || '' }, stampMark(), h('span', {}, t('m.signed'))))), side));
}
// 图例只列这一页上真有的记号
const has = (v, open) => v.blocks.some((b) => partsOf(b).some((p) => p.sealId && (p.text != null) === open));
const legend = (v) => [
  has(v, false) ? h('span', { class: 'key key-lock' }, sealMark(), t('m.legendLocked')) : null,
  !has(v, true) ? null : h('span', { class: 'key key-open' }, h('span', { class: 'open' }, openMark(), t('m.legendOpen'))),
  !v.attributions?.length ? null : h('span', { class: 'key key-mine' }, t('m.legendMine'))];
function howTo() {
  const d = h('details', { class: 'howto', id: 'howto' }, h('summary', {}, t('m.howTitle')), h('ul', {}, ['m.how1', 'm.how2', 'm.how3', 'm.how4'].map((k) => h('li', {}, t(k)))));
  if (localStorage.getItem('eh.howto') === 'open') d.open = true;
  d.ontoggle = () => localStorage.setItem('eh.howto', d.open ? 'open' : 'closed');
  return d;
}
function shareBox(m) {
  const box = h('div', { id: 'sharebox' });
  const draw = () => box.replaceChildren(m.shareUrl
    ? h('div', { class: 'small' }, h('div', { class: 'share-url', id: 'share-url' }, h('a', { href: m.shareUrl, target: '_blank' }, m.shareUrl)),
      h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => copy(m.shareUrl) }, t('m.copy')), h('button', { class: 'btn ghost sm', onclick: async () => { await api(`/api/meetings/${m.id}/share`, { method: 'DELETE' }); m.shareUrl = null; draw(); } }, t('m.unshare'))))
    : h('div', {}, h('button', { class: 'btn', id: 'share', onclick: async () => { m.shareUrl = (await api(`/api/meetings/${m.id}/share`, { method: 'POST' })).url; draw(); } }, t('m.share')), h('p', { class: 'small muted' }, t('m.shareNote'))));
  draw();
  return box;
}
function seatsPanel(m) {
  return h('section', { id: 'seats' },
    h('h2', { class: 'label' }, t('m.seats')), h('p', { class: 'small muted' }, t('m.seatsNote')),
    m.claims.map((c) => h('div', { class: 'seat', 'data-label': c.label },
      avatar(c.label),
      h('div', { class: 'who' }, h('div', {}, h('b', {}, c.label)), h('div', { class: 'small muted' }, c.claimed ? [t('m.claimedBy', { name: c.claimedName }), c.me ? t('m.you') : ''] : t('m.unclaimed'))),
      c.claimed ? h('button', { class: 'btn ghost sm', onclick: async () => { if (!confirm(t('m.resetConfirm'))) return; await api(`/api/meetings/${m.id}/speakers/${encodeURIComponent(c.label)}/reset`, { method: 'POST' }); screenMeeting(m.id); } }, t('m.reset'))
        : h('button', { class: 'btn sm', 'data-claim-url': c.url, onclick: () => copy(c.url) }, t('m.copy')))),
    m.attendees?.length ? h('p', { class: 'small muted' }, t('m.attendees', { list: m.attendees.join(', ') })) : null,
    h('div', { class: 'small seat-all' }, h('b', {}, t('m.seatPage')), h('div', { class: 'muted' }, t('m.seatPageNote'))),
    h('button', { class: 'btn sm', id: 'copy-seat', 'data-url': m.seatUrl, onclick: () => copy(m.seatUrl) }, t('m.copy')));
}

// ---------- 5. 认领 ----------
async function needIdentity(box, name) {
  box.replaceChildren(h('p', { class: 'muted' }, t('claim.needId')), identityForm({ name, compact: true, onDone: () => route() }));
}
async function screenClaim(token) {
  const card = h('div', { class: 'claim-card narrow' });
  view.replaceChildren(card);
  let c;
  try { c = await api(`/api/claim/${token}`); } catch { card.replaceChildren(h('p', {}, t('claim.notFound'))); return; }
  const header = [h('div', { class: 'small muted' }, c.title, ' · ', fmtDate(c.date)), h('h1', { }, t('claim.title'))];
  if (!S.user) { const box = h('div', { class: 'panel' }); card.replaceChildren(...header, h('div', { class: 'who' }, c.label), box); needIdentity(box, c.label); return; }
  if (c.mine) return claimDone(card, c.meetingId, header, t('claim.mine'));
  if (c.claimed) { card.replaceChildren(...header, h('div', { class: 'who' }, c.label), h('div', { class: 'banner warn' }, t('claim.taken'))); return; }
  if (c.status !== 'ready') { card.replaceChildren(...header, h('div', { class: 'banner' }, t('claim.notReady'))); return; }
  const btn = h('button', { class: 'btn primary lg', id: 'confirm' }, t('claim.confirm'));
  const err = h('div', { class: 'small err-text', role: 'alert' });
  btn.onclick = async () => {
    btn.disabled = true;
    try { await api(`/api/claim/${token}`, { method: 'POST' }); claimDone(card, c.meetingId, header, t('claim.doneNote')); }
    catch (e) { err.textContent = e.code === 'already_claimed' ? t('claim.taken') : t('err.generic', { e: e.message }); btn.disabled = false; }
  };
  card.replaceChildren(...header, h('p', { class: 'muted' }, t('claim.qPre')), h('div', { class: 'who', id: 'claim-label' }, c.label, h('span', { class: 'muted' }, t('claim.qPost'))), btn, err,
    h('p', { class: 'small muted explain' }, t('claim.explain')));
}
const brokenSeal = () => h('div', { class: 'broken-big' }, openMark());
function claimDone(card, meetingId, header, note) {
  card.replaceChildren(...header.slice(0, 1), brokenSeal(), h('h1', { id: 'claimed' }, t('claim.done')), h('p', { class: 'muted' }, note),
    h('a', { class: 'btn primary', href: `/m/${meetingId}`, 'data-link': '', id: 'open-minutes' }, t('step.open')));
}
async function screenSeat(token) {
  const card = h('div', { class: 'claim-card narrow' });
  view.replaceChildren(card);
  let s;
  try { s = await api(`/api/seat/${token}`); } catch { card.replaceChildren(h('p', {}, t('claim.notFound'))); return; }
  const header = [h('div', { class: 'small muted' }, s.title, ' · ', fmtDate(s.date)), h('h1', { }, t('seat.title'))];
  if (!S.user) { const box = h('div', { class: 'panel' }); card.replaceChildren(...header, box); needIdentity(box, ''); return; }
  const mine = s.seats.find((x) => x.mine);
  if (mine || s.attendee) return claimDone(card, s.meetingId, header, t('claim.mine'));
  if (s.status !== 'ready') { card.replaceChildren(...header, h('div', { class: 'banner' }, t('claim.notReady'))); return; }
  let pick = null;
  const choices = h('div', { class: 'choices', role: 'radiogroup', 'aria-label': t('seat.lead') });
  const opts = [...s.seats.map((x) => ({ key: x.label, label: x.label, dis: x.claimed })), { key: '__attendee', label: t('seat.attendee'), dis: false }];
  const btn = h('button', { class: 'btn primary lg', id: 'seat-confirm', disabled: true }, t('seat.confirm'));
  const drawChoices = () => choices.replaceChildren(...opts.map((o) => h('label', { class: `choice ${o.dis ? 'dis' : ''} ${pick === o.key ? 'sel' : ''}`, 'data-seat': o.key },
    h('input', { type: 'radio', name: 'seat', disabled: o.dis, checked: pick === o.key, onchange: () => { pick = o.key; btn.disabled = false; for (const l of choices.children) l.classList.toggle('sel', l.dataset.seat === o.key); } }),
    o.key === '__attendee' ? h('span', { class: 'avatar', 'aria-hidden': 'true' }, '·') : avatar(o.label), h('span', {}, o.label), o.dis ? h('span', { class: 'badge end' }, t('seat.taken')) : null)));
  drawChoices();
  const err = h('div', { class: 'small err-text', role: 'alert' });
  btn.onclick = async () => {
    btn.disabled = true;
    try { await api(`/api/seat/${token}`, { method: 'POST', body: pick === '__attendee' ? { attendee: true } : { label: pick } }); claimDone(card, s.meetingId, header, t('claim.doneNote')); }
    catch (e) { err.textContent = e.code === 'already_claimed' ? t('claim.taken') : t('err.generic', { e: e.message }); btn.disabled = false; }
  };
  card.replaceChildren(...header, h('p', { class: 'muted' }, t('seat.lead')), choices, h('div', { class: 'row' }, btn, err), h('p', { class: 'small muted explain' }, t('claim.explain')));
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
    for (const b of g.blocks) out.push(`- **${kindLabel(b.kind)}** ${partsOf(b).map((p) => (p.sealId && p.text == null ? t('m.sealedText') : p.text)).join('')}${mine.has(b.id) ? ` _(${t('m.mine')})_` : ''}`);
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
  html = html.replace(/\n+<ul>/g, '<ul>').replace(/<\/ul>\n+/g, '</ul>');
  return html.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\[(M\d+)\]/g, (all, r) => byRef.has(r) ? `<a class="cite" href="${esc(byRef.get(r).href)}" data-link title="${esc(byRef.get(r).title)}">${r}</a>` : all);
}
async function screenAsk() {
  const chat = h('div', { class: 'chat', id: 'chat', 'aria-live': 'polite' });
  const input = h('input', { id: 'question', placeholder: t('ask.ph'), 'aria-label': t('ask.title'), autocomplete: 'off' });
  const send = h('button', { class: 'btn primary', id: 'ask-send' }, t('ask.send'));
  const notice = h('div', { class: 'notice', id: 'ask-notice' }, h('p', { class: 'notice-t' }, t('ask.notice')), h('p', { class: 'small muted', id: 'ask-count' }, t('ask.loading')));
  let ctxP = buildContext().then((c) => { notice.querySelector('#ask-count').textContent = t('ask.noticeMore', { n: c.length }); return c; });
  const examples = h('div', { class: 'examples' }, ['ask.ex1', 'ask.ex2', 'ask.ex3'].map((k) => h('button', { class: 'btn sm', onclick: () => { input.value = t(k); ask(); } }, t(k))));
  const drawHistory = () => { chat.replaceChildren(...S.chat.map((x) => x.el)); if (S.chat.length) { examples.classList.add('hidden'); document.getElementById('ask-empty')?.classList.add('hidden'); } };
  async function ask() {
    const q = input.value.trim(); if (!q) return;
    input.value = ''; send.disabled = true;
    const ctx = await ctxP;
    const bodyEl = h('div', { class: 'body caret' }, h('span', { class: 'muted' }, t('ask.thinking')));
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
            const chips = cited.map((r) => h('a', { class: 'src', href: r.href, 'data-link': '', 'data-source': r.meetingId }, h('b', {}, r.ref), r.title, h('span', { class: 'muted' }, r.date)));
            srcEl.replaceChildren(h('span', { class: 'small muted' }, t('ask.sources')), ...(chips.length ? chips : [h('span', { class: 'small muted' }, t('ask.noSources'))]));
          }
        }
      }
    } catch (e) { bodyEl.classList.remove('caret'); bodyEl.append(h('div', { class: 'banner warn' }, t('err.generic', { e: e.message }))); }
    send.disabled = false; input.focus();
  }
  send.onclick = ask;
  input.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) ask(); };
  view.replaceChildren(h('div', { class: 'narrow ask' }, h('h1', {}, t('ask.title')), notice, h('p', { class: 'muted', id: 'ask-empty' }, t('ask.empty')), examples, chat),
    h('div', { class: 'composer' }, h('div', { class: 'composer-in' }, input, send)));
  drawHistory();
  input.focus();
}

// ---------- 7. 公开分享页 ----------
async function screenPublic(token) {
  view.replaceChildren(h('p', { class: 'muted' }, t('common.loading')));
  let r;
  try { r = await api(`/api/public/${token}`); } catch { view.replaceChildren(h('div', { class: 'narrow' }, h('h1', {}, t('pub.title')), h('p', { class: 'muted' }, t('pub.notFound')))); return; }
  const v = await sealArtefact.openArtefact(r.artefact, null, { signer: S.config.ember });
  view.replaceChildren(h('div', { class: 'reading' },
    h('article', { class: 'sheet' },
      h('header', { class: 'sheet-h' }, h('h1', { id: 'ptitle' }, v.meta.title), h('span', { class: 'sheet-date' }, fmtDate(v.meta.date)), h('div', { class: 'sheet-role' }, h('span', { class: 'badge' }, t('pub.title')))),
      h('div', { class: 'sheet-body' },
        h('p', { class: 'who-line' }, t('pub.rule')),
        h('p', { class: 'aside', id: 'who-note', 'data-role': 'outsider' }, t('m.who.outsider')),
        h('div', { class: 'legend' }, legend(v)),
        renderMinutes(v, { outsider: true }),
        h('p', { class: 'print-only' }, t('p.notePublic'))),
      h('footer', { class: 'signed' }, stampMark(), h('span', {}, t('pub.signed')))),
    S.user ? null : h('p', { class: 'after' }, h('a', { class: 'btn', href: '/about', 'data-link': '' }, t('nav.about')))));
}

window.addEventListener('unhandledrejection', (e) => { console.error(e.reason); });
const p0 = location.pathname;
if (/^\/(claim|seat)\//.test(p0)) sessionStorage.setItem('eh.return', p0);
route();
