// Ember Hub · 单页应用。所有解密都在浏览器里完成:私钥在 IndexedDB,封存库从 /lib/seal/ 载入(和服务器同一份代码)。
import { t, getLang, setLang, setHosted } from './i18n.js';
import * as ks from './keystore.js';
import { h } from './dom.js';
import { mountSprite, sealMark, stampMark, openMark, lineIcon } from './marks.js';
import { renderMinutes } from './minutes.js';
import { front, landOn } from './front.js';
import { landing } from './landing.js';
import { S, view, sealIdentity, sealArtefact, api, copy, avatar, fmtDate, roleBadge, statusBadge, errorBanner, backLink, useIdentity, ensureSession, ensureKey, myName, backupIdentity, hasBackup, SILENT_NAME, needsCode, useCode, failure, errText, toast } from './core.js';
import { openMeeting, readingSheet, exportList, legend } from './reading.js';
import { screenReview, deleteButton } from './review.js';
import { screenShare, pendingChanges } from './share.js';
import { parseLink } from '/lib/seal/link.mjs';
import { screenPersonal } from './personal.js';
import { screenRecord, unfinished, pill, offered } from './record.js';
import { screenNew } from './start.js';
import { screenWriting } from './writing.js';
import { plate, askContext, questionsFrom, renderAnswer, sourcesOf } from './plate.js';
import { takeAway } from './export.js';
import './wow-strings.js';
import './use-strings.js';

window.emberHubRuns = true; // boot.js: the modules loaded
mountSprite();
setLang(getLang());

// ---------- 钥匙 ----------
function identityForm({ name = '', onDone, compact = false } = {}) {
  const input = h('input', { class: 'input', id: 'name', placeholder: t('welcome.namePh'), value: name, maxlength: 60, autocomplete: 'name' });
  const btn = h('button', { class: 'btn primary lg', id: 'create' }, t('welcome.create'));
  const fileIn = h('input', { type: 'file', accept: '.json,application/json', class: 'hidden' });
  const err = h('div', { class: 'small err-text', role: 'alert' });
  btn.onclick = async () => {
    const n = input.value.trim(); if (!n) { input.focus(); return; }
    btn.disabled = true; btn.textContent = t('welcome.creating');
    try { const id = await sealIdentity.generateIdentity({ name: n }); await useIdentity(id); onDone?.(id, true); }
    catch (e) { if (e.code === 'code_required') return go('/code'); err.textContent = errText(e); btn.disabled = false; btn.textContent = t('welcome.create'); }
  };
  input.onkeydown = (e) => { if (e.key === 'Enter') btn.click(); };
  fileIn.onchange = async () => {
    try { const id = JSON.parse(await fileIn.files[0].text()); if (!ks.isIdentity(id)) throw new Error('bad'); await useIdentity(id); onDone?.(id, false); }
    catch (e) { if (e.code === 'code_required') return go('/code'); err.textContent = t('welcome.restoreBad'); }
  };
  const make = h('div', { class: 'stack' }, h('div', {}, h('label', { class: 'field', for: 'name' }, t('welcome.name')), input), btn);
  const back = h('button', { class: compact ? 'btn ghost' : 'btn primary lg', id: 'restore', type: 'button', onclick: () => fileIn.click() }, t('welcome.restore'));
  return h('div', { class: 'stack' }, compact ? [make, back] : [back, h('p', { class: 'muted small' }, t('welcome.or')), make], fileIn, err);
}

// ---------- 顶栏 ----------
function renderTop() {
  const top = document.getElementById('top');
  const path = location.pathname;
  const nav = S.user || S.saved ? h('nav', { class: 'nav', 'aria-label': t('nav.main') },
    [['/library', 'nav.library'], ['/new', 'nav.new'], ['/ask', 'nav.ask']].map(([p, k]) => h('a', { href: p, 'data-link': '', class: path.startsWith(p) || (p === '/library' && (path === '/' || path.startsWith('/m/'))) ? 'on' : '', 'aria-current': path === p ? 'page' : null }, t(k)))) : null;
  const idChip = S.user ? h('button', { class: 'chip-id', title: t('id.fingerprint'), id: 'me', onclick: () => idMenu() }, S.user.name === SILENT_NAME ? sealMark('key-face') : avatar(S.user.name), h('span', {}, myName())) : null;
  // replaceChildren(null) would insert the literal text "null": drop the absent pieces first
  top.replaceChildren(...[
    h('a', { class: 'brand', href: '/', 'data-link': '' }, sealMark(), h('span', {}, t('app.name')), h('small', {}, t('app.tagline'))),
    nav, h('div', { class: 'spacer' }), pill(),
    h('div', { class: 'tools' },
      !S.user && !/^\/(?:welcome$|v\/|p\/)/.test(path) ? h('a', { class: 'btn ghost sm', id: 'signin', href: '/welcome', 'data-link': '' }, t('nav.signin')) : null,
      h('button', { class: 'btn ghost sm', id: 'lang', type: 'button', lang: getLang() === 'zh' ? 'en' : 'zh-CN', onclick: async () => { setLang(getLang() === 'zh' ? 'en' : 'zh'); await route(); document.getElementById('lang')?.focus(); } }, t('nav.lang')),
      h('button', { class: 'icon-btn', title: t('nav.theme'), 'aria-label': t('nav.theme'), onclick: () => { const d = document.documentElement; d.dataset.theme = d.dataset.theme === 'dark' ? 'light' : 'dark'; localStorage.setItem('eh.theme', d.dataset.theme); } }, lineIcon('theme')),
      idChip)].filter(Boolean));
  document.getElementById('foot').replaceChildren(t('footer'), ' · ', h('a', { href: '/about', 'data-link': '' }, t('nav.about')));
  document.getElementById('skip').textContent = t('nav.skip');
}
function idMenu() {
  const fileIn = h('input', { type: 'file', accept: '.json,application/json', class: 'hidden' }), err = h('p', { class: 'small err-text', role: 'alert' });
  fileIn.onchange = async () => {
    try { const id = JSON.parse(await fileIn.files[0].text()); if (!ks.isIdentity(id)) throw new Error('bad'); if (id.id !== S.identity.id && !hasBackup() && !confirm(t('id.swapConfirm'))) return; await useIdentity(id); dlg.close(); go('/library'); }
    catch { err.textContent = t('welcome.restoreBad'); }
  };
  const dlg = h('dialog', { class: 'id-dlg', 'aria-label': t('id.mine') },
    h('h2', {}, myName()), h('p', {}, t('id.what')), h('p', { class: 'small muted' }, t('welcome.backupNote')),
    h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'button', id: 'id-backup', onclick: backupIdentity }, t('id.backup')), h('button', { class: 'btn', type: 'button', id: 'id-restore', onclick: () => fileIn.click() }, t('id.swap')), fileIn), err,
    h('p', { class: 'small muted' }, t('id.fingerprint'), ' ', h('span', { class: 'fp' }, S.fp)),
    h('div', { class: 'row' }, h('button', { class: 'link small', type: 'button', id: 'id-remove', onclick: async () => { if (!confirm(t(hasBackup() ? 'id.removeConfirm' : 'id.removeConfirmNoBackup'))) return; await api('/api/auth/logout', { method: 'POST' }).catch(() => {}); await ks.clearIdentity(); S.user = S.identity = null; S.opened.clear(); S.chat = []; dlg.close(); go('/'); } }, t('id.remove')),
      h('div', { class: 'spacer' }), h('button', { class: 'btn ghost', type: 'button', onclick: () => dlg.close() }, t('common.close'))));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg); dlg.showModal();
}
document.addEventListener('eh:signed-in', renderTop);
document.addEventListener('eh:recording', renderTop);
document.addEventListener('eh:saved', async () => { await countSaved(); renderTop(); });
const countSaved = async () => { S.saved = (await ks.allLinks().catch(() => [])).length; };

// ---------- 路由 ----------
function go(path, hash = '', replace = false) { history[replace || path === location.pathname ? 'replaceState' : 'pushState']({}, '', path + hash); route(); scrollTo(0, 0); }
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (a && !e.metaKey && !e.ctrlKey && a.origin === location.origin) { e.preventDefault(); go(a.pathname, a.hash); }
});
let shownPath = '';
addEventListener('popstate', () => { if (location.pathname !== shownPath) route(); }); // 页内锚点也会触发 popstate,不必重画
// 在同一个标签页里粘贴另一条个人链接:地址只有 # 后面变了,浏览器不会重新载入
addEventListener('hashchange', () => { if ((/^\/v\//.test(location.pathname) && /[#&]k=/.test(location.hash)) || /[#&]b=b\d/.test(location.hash)) route(); });
let routeSeq = 0;
async function route() {
  if (document.documentElement.dataset.blocked) return; // boot.js has said why nothing can open here
  const odd = /^\/v\/[\w-]+\/?%23/i.test(location.pathname) && parseLink(location.href); // some apps encode the '#'
  if (odd) history.replaceState({}, '', `/v/${odd.meetingId}#k=${odd.seed}`);
  const seq = ++routeSeq;
  const p = shownPath = location.pathname;
  document.title = t('l.title');
  let m;
  S.config ||= await api('/api/config').catch(() => null); // 连不上时不记住,下次再问:公开模式的说明不能因为一次断网就换成本地的
  setHosted(S.config?.public);
  document.querySelectorAll('.composer, .selbar, dialog').forEach((x) => { if (!view.contains(x)) x.remove(); });
  if ((m = /^\/demo\/([\w-]+)$/.exec(p))) return screenDemo(m[1]);
  const ok = await ensureSession();
  await countSaved();
  if (seq !== routeSeq) return;
  renderTop();
  view.replaceChildren();
  if ((m = /^\/v\/([\w-]+)\/?$/.exec(p))) return screenPersonal(m[1], { go });
  if ((m = /^\/p\/([\w-]+)$/.exec(p))) return screenPublic(m[1]);
  if ((m = /^\/claim\/([\w-]+)$/.exec(p))) return screenClaim(m[1]);
  if ((m = /^\/seat\/([\w-]+)$/.exec(p))) return screenSeat(m[1]);
  if (p === '/about' || (p === '/' && !ok && !S.saved)) return screenLanding();
  if (p === '/welcome') return screenWelcome();
  if (p === '/code' || (needsCode() && ['/new', '/sample', '/ask'].includes(p))) return screenCode(p);
  if (p === '/key') return screenKey(p);
  if (keyMissing() && ['/new', '/sample', '/ask'].includes(p)) return screenKey(p);
  if (p === '/new') return screenNew({ go });
  if (p === '/sample') return startSample();
  if (S.config?.attend && (m = /^\/attend\/([\w-]+)$/.exec(p))) return ok ? (await import('./attend.js')).screenAttend(m[1], { go }) : screenWelcome();
  if (offered() && (m = /^\/record\/([\w-]+)$/.exec(p))) return ok ? screenRecord(m[1], { go }) : screenWelcome();
  if (p === '/ask') return ok ? screenAsk() : screenAskLocked();
  if ((m = /^\/m\/([\w-]+)(?:\/(edit|share))?$/.exec(p))) { if (!ok) { sessionStorage.setItem('eh.return', p); return screenWelcome(); } return screenMeeting(m[1], m[2]); }
  return screenLibrary();
}

// ---------- 0. 落地页 ----------
function screenLanding() {
  const via = (path) => ({ href: path, link: true });
  view.replaceChildren(landing({ seal: sealArtefact, actions: { bring: via('/new'), sample: via('/sample') }, note: S.config?.public && needsCode() ? t('l.note') : null }));
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
}
/** 公开模式:第一次导入会议或提问之前要一个邀请码。链接里可以带着(/new#code=…),读完就从地址栏拿掉。 */
function screenCode(p) {
  if (!needsCode()) return go('/new');
  const given = /^#code=([\w-]+)$/.exec(location.hash)?.[1] || '';
  if (given) history.replaceState({}, '', p);
  const input = h('input', { class: 'input', id: 'code', value: given, autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', maxlength: 60 }), err = h('p', { class: 'small err-text', role: 'alert', id: 'code-err' });
  const btn = h('button', { class: 'btn primary', type: 'submit', id: 'code-go' }, t('code.go'));
  const form = h('form', { class: 'panel stack', onsubmit: async (e) => {
    e.preventDefault(); err.textContent = '';
    if (!input.value.trim()) return input.focus();
    btn.disabled = true; btn.textContent = t('code.going');
    try { await useCode(input.value); renderTop(); p === '/code' ? go('/new') : route(); }
    catch (x) { err.textContent = errText(x); btn.disabled = false; btn.textContent = t('code.go'); input.focus(); }
  } }, h('div', {}, h('label', { class: 'field', for: 'code' }, t('code.label')), input), err, h('div', {}, btn));
  view.replaceChildren(h('div', { class: 'narrow' }, h('h1', {}, t('code.title')), h('p', { class: 'lead' }, t(p === '/ask' ? 'code.ask' : 'code.new')), form, h('p', { class: 'small muted' }, t('code.reader'))));
  if (!given) input.focus();
}
/** 本机运行、还没有 DeepSeek 密钥:在这里粘贴一次。密钥只写进这台电脑上的一个文件,页面上不再显示。 */
const keyMissing = () => !S.config?.public && S.config?.key === 'missing';
function screenKey(p) {
  if (!keyMissing()) return view.replaceChildren(h('div', { class: 'narrow', id: 'key-page' }, h('h1', {}, t('key.has')), h('p', { class: 'lead' }, t('key.hasNote')), h('a', { class: 'btn primary', href: '/new', 'data-link': '' }, t('nav.new'))));
  const input = h('input', { class: 'input', id: 'ds-key', type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: 'sk-…' }), err = h('p', { class: 'small err-text', role: 'alert', id: 'key-err' });
  const btn = h('button', { class: 'btn primary lg', type: 'submit', id: 'key-go' }, t('key.go'));
  const form = h('form', { class: 'stack', onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ''; const key = input.value.trim(); if (!key) return input.focus();
    btn.disabled = true; btn.textContent = t('key.going');
    try { await api('/api/key', { method: 'PUT', body: { key } }); input.value = ''; S.config = await api('/api/config'); toast(t('key.ok')); p === '/key' ? go('/new') : route(); }
    catch (x) { const k = `key.e.${x.code}`; err.textContent = t(k) === k ? errText(x) : t(k); btn.disabled = false; btn.textContent = t('key.go'); input.focus(); }
  } }, h('div', {}, h('label', { class: 'field', for: 'ds-key' }, t('key.label')), input), err, h('div', { class: 'row' }, btn, h('a', { class: 'btn ghost', href: '/library', 'data-link': '' }, t('key.later'))));
  view.replaceChildren(h('div', { class: 'narrow', id: 'key-page' }, h('h1', {}, t('key.h')), h('p', { class: 'lead' }, t('key.lead')),
    h('ol', { class: 'key-steps' }, h('li', {}, t('key.s1'), ' ', h('a', { href: 'https://platform.deepseek.com/api_keys', target: '_blank', rel: 'noreferrer noopener' }, 'platform.deepseek.com')), h('li', {}, t('key.s2')), h('li', {}, t('key.s3'))), form, h('p', { class: 'small muted explain' }, t('key.where'))));
  input.focus();
}
async function startSample() {
  view.replaceChildren(h('p', { class: 'muted' }, t('lib.sampling')));
  try {
    await ensureKey();
    const m = await api('/api/meetings/sample', { method: 'POST', body: { lang: getLang() } });
    history.replaceState({}, '', `/m/${m.id}`); shownPath = location.pathname;
    screenMeeting(m.id);
  } catch (e) { view.replaceChildren(errorBanner(e)); }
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
  const [{ meetings, publicShares }, saved] = [S.user ? await api('/api/meetings') : { meetings: [], publicShares: [] }, await ks.allLinks().catch(() => [])];
  const countsOf = (m) => [m.decisions ? t(m.decisions === 1 ? 'lib.dec1' : 'lib.dec', { n: m.decisions }) : '', m.todos ? t(m.todos === 1 ? 'lib.todo1' : 'lib.todo', { n: m.todos }) : ''].filter(Boolean).join(t('list.sep'));
  const card = (m) => h('li', {}, h('a', { class: 'entry', href: `/m/${m.id}`, 'data-link': '', 'data-meeting': m.id },
    h('span', { class: 'd' }, fmtDate(m.date)),
    h('span', { class: 't' }, m.title),
    h('span', { class: 'foot' }, m.decisions || m.todos ? h('span', { class: 'muted small', 'data-counts': '' }, countsOf(m)) : null, roleBadge(m), m.pair?.meetings.length > 1 ? h('span', { class: 'badge', 'data-pair': m.pair.part }, m.pair.level ? t('sp.badgeSmall') : t('sp.badge', { a: m.pair.part, b: m.pair.of })) : null, m.organiser && m.flow !== 'links' ? h('span', { class: 'muted small' }, t('lib.claimed', { n: m.claimed, m: m.speakers })) : null),
    statusBadge(m.status)));
  const own = meetings.length || S.user || !saved.length, left = [S.user && S.config?.attend ? await (await import('./attend.js')).attending() : null, await unfinished()];
  const slip = meetings.some((m) => m.status === 'ready') || saved.length ? plate() : null;
  view.replaceChildren(h('div', { class: slip ? 'lib' : 'lib alone' }, h('div', { class: 'lib-main' }, left,
    h('div', { class: 'section-h first' }, h('h1', {}, t('lib.title')), h('a', { class: `btn ${own ? 'primary' : ''}`, href: '/new', 'data-link': '' }, t('lib.new'))),
    meetings.length ? h('ul', { class: 'ledger', id: 'meetings' }, meetings.map(card)) : !saved.length ? h('div', { class: 'empty' }, sealMark('big'), h('p', { class: 'empty-t' }, t('lib.empty')), h('div', { class: 'row' }, h('a', { class: 'btn', id: 'try-sample', href: '/sample', 'data-link': '' }, t('lib.sample'))), h('p', { class: 'small muted' }, t('lib.sampleNote'))) : null,
    saved.length ? [meetings.length ? h('div', { class: 'section-h' }, h('h2', {}, t('lib.saved')), h('span', { class: 'small muted' }, t('lib.savedNote'))) : h('p', { class: 'muted' }, t('lib.savedNote')),
      h('ul', { class: 'ledger', id: 'saved-links' }, saved.sort((a, b) => String(b.date).localeCompare(String(a.date))).map((r) => h('li', {}, h('a', { class: 'entry', href: `/v/${r.meetingId}`, 'data-link': '' },
        h('span', { class: 'd' }, fmtDate(r.date)), h('span', { class: 't' }, r.title), h('span', { class: 'foot' }, h('span', { class: 'badge' }, t('lib.yourLink')))))))] : null,
    publicShares.length ? [h('div', { class: 'section-h' }, h('h2', {}, t('lib.public')), h('span', { class: 'small muted' }, t('lib.publicNote'))),
      h('ul', { class: 'ledger', id: 'shares' }, publicShares.map((s) => h('li', {}, h('a', { class: 'entry', href: `/p/${s.token}`, 'data-link': '' },
        h('span', { class: 'd' }, fmtDate(s.date)), h('span', { class: 't' }, s.title), h('span', { class: 'foot' }, h('span', { class: 'badge' }, t('role.outsider')))))))] : null), slip));
}

// ---------- 4. 会议视图 ----------
async function screenMeeting(id, sub, from = {}) { // from.swapped: the writing page is on the screen and turns into what comes next
  if (!from.swapped) view.replaceChildren(h('p', { class: 'muted' }, t('common.loading')));
  let m;
  try { m = await api(`/api/meetings/${id}`); } catch (e) { view.replaceChildren(h('div', { class: 'narrow' }, backLink('/library', t('nav.library')), e.status === 404 ? h('div', { class: 'banner warn' }, t('m.notFound')) : errorBanner(e))); return; }
  const mineLinks = m.organiser && m.flow === 'links' && ['review', 'ready'].includes(m.status);
  if (mineLinks && sub === 'share') return screenShare(id, m, { go });
  if (mineLinks && (sub === 'edit' || m.status === 'review')) return screenReview(id, m, { go, swapped: from.swapped });
  const back = backLink('/library', t('nav.library'));
  const head = h('div', { class: 'mhead' }, back, h('h1', { id: 'mtitle' }, m.title), h('div', { class: 'row' }, h('span', { class: 'muted' }, fmtDate(m.date)), roleBadge(m), statusBadge(m.status)));
  if (m.status === 'review') { view.replaceChildren(h('div', { class: 'narrow' }, head, h('div', { class: 'banner' }, t('m.review')))); return; }
  if (m.status !== 'ready') return screenWriting(id, m, { done: (next) => screenMeeting(id, null, next), remove: () => deleteButton(m, go) });
  let opened;
  try { opened = await openMeeting(id, m.version); } catch (e) { view.replaceChildren(head, errorBanner(e)); return; }
  const links = m.flow === 'links', said = opened.mine.attributions.length > 0;
  const { tabs, article } = readingSheet({ opened, title: m.title, date: m.date, role: roleBadge(m), roleKey: m.role, meetingId: id, who: t(m.role === 'organiser' && links ? (said ? 'm.who.organiserLinksSpoke' : 'm.who.organiserLinks') : `m.who.${m.role}`) });
  const side = h('aside', { class: 'side', 'aria-label': t('m.export') });
  if (m.organiser && links) side.append(h('section', {}, h('h2', { class: 'label' }, t('m.sendOut')), h('div', { class: 'side-list' }, h('a', { class: 'btn', id: 'to-share', href: `/m/${id}/share`, 'data-link': '' }, t('m.toLinks')), h('a', { class: 'btn', id: 'to-edit', href: `/m/${id}/edit`, 'data-link': '' }, t('m.toEdit')))));
  side.append(...exportList({ opened, title: m.title }, h('a', { class: 'btn', href: '/ask', 'data-link': '' }, t('m.askThis'))));
  if (m.organiser && !links) side.append(h('section', {}, h('h2', { class: 'label' }, t('m.shareOn')), shareBox(m)));
  if (m.organiser && m.claims?.length) side.append(seatsPanel(m));
  if (m.organiser && !links) side.append(convertBox(m));
  if (m.organiser) side.append(h('p', { class: 'small' }, deleteButton(m, go)), m.expiresAt ? h('p', { class: 'small muted', id: 'm-expires' }, t('sh.expires', { date: fmtDate(m.expiresAt.slice(0, 10), { weekday: null }) })) : '');
  const pending = h('div'), pair = h('div');
  if (m.pair) import('./split.js').then((x) => pair.replaceChildren(x.pairStrip(m) || ''));
  view.replaceChildren(h('div', { class: 'layout' }, h('div', {}, back, pair, pending, tabs, article), side)); landOn(view);
  if (m.organiser && links) pendingChanges(id, m).then((any) => { if (any && pending.isConnected) pending.replaceChildren(h('div', { class: 'banner', id: 'pending' }, t('m.pending'), ' ', h('a', { href: `/m/${id}/share`, 'data-link': '' }, t('m.pendingGo')))); }).catch((e) => console.warn(e));
}
/** 旧会议:可以改成每人一条链接。不催,说清楚会变什么。 */
function convertBox(m) {
  const err = h('p', { class: 'small err-text', role: 'alert' });
  return h('section', { id: 'convert' }, h('h2', { class: 'label' }, t('cv.title')), h('p', { class: 'small muted' }, t('cv.what')),
    h('button', { class: 'btn sm', id: 'do-convert', type: 'button', onclick: async (e) => { if (!confirm(t('cv.confirm'))) return; e.target.disabled = true; try { await api(`/api/meetings/${m.id}/convert`, { method: 'POST' }); go(`/m/${m.id}/share`); } catch (x) { e.target.disabled = false; err.textContent = t('err.generic', { e: x.message }); } } }, t('cv.do')), err);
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
function screenAskLocked() {
  const btn = h('button', { class: 'btn primary lg', id: 'ask-key', type: 'button', onclick: async () => { btn.disabled = true; try { await ensureKey(); route(); } catch (e) { btn.disabled = false; btn.after(errorBanner(e)); } } }, t('ask.makeKey'));
  view.replaceChildren(h('div', { class: 'narrow' }, h('h1', {}, t('ask.title')), h('p', { class: 'lead' }, t('ask.locked')), btn, h('p', { class: 'small muted explain' }, t('ask.lockedNote'))));
}
const localDay = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
async function screenAsk() {
  const chat = h('div', { class: 'chat', id: 'chat', 'aria-live': 'polite' });
  const input = h('input', { id: 'question', placeholder: t('ask.ph'), 'aria-label': t('ask.title'), autocomplete: 'off' });
  const send = h('button', { class: 'btn primary', id: 'ask-send' }, t('ask.send'));
  const notice = h('div', { class: 'notice', id: 'ask-notice' }, h('p', { class: 'notice-t' }, t('ask.notice')), h('p', { class: 'small muted', id: 'ask-count' }, t('ask.loading')));
  const examples = h('div', { class: 'examples', id: 'ask-examples', 'aria-busy': 'true' });
  const ctxP = askContext().then((c) => {
    notice.querySelector('#ask-count').textContent = t('ask.noticeMore', { n: c.length });
    const qs = c.length ? questionsFrom(c) : [];
    examples.replaceChildren(...qs.map((q) => h('button', { class: 'q', type: 'button', onclick: () => { input.value = q; ask(); } }, h('span', {}, q)))); examples.setAttribute('aria-busy', 'false');
    if (!c.length) document.getElementById('ask-empty')?.replaceChildren(t('ask.nothing'));
    return c;
  });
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
    let text = '';
    try {
      const res = await fetch('/api/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: q, today: localDay(), context: ctx.map(({ id, title, date, text: tx }) => ({ meetingId: id, title, date, text: tx })) }) });
      if (!res.ok) throw failure(res.status, await res.json().catch(() => ({})));
      const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
      for (;;) {
        const { value, done } = await reader.read(); if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const line = buf.slice(0, i).replace(/^data:\s*/, ''); buf = buf.slice(i + 2);
          const ev = JSON.parse(line);
          if (ev.delta) { text += ev.delta; bodyEl.innerHTML = renderAnswer(text, ctx).html; }
          if (ev.error) throw failure(500, { error: ev.error });
          if (ev.done) {
            bodyEl.classList.remove('caret');
            srcEl.replaceChildren(...sourcesOf(renderAnswer(text, ctx).notes));
          }
        }
      }
    } catch (e) { bodyEl.classList.remove('caret'); bodyEl.append(errorBanner(e)); }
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
  try { S.config ||= await api('/api/config'); r = await api(`/api/public/${token}`); } catch { view.replaceChildren(h('div', { class: 'narrow' }, h('h1', {}, t('pub.title')), h('p', { class: 'muted' }, t('pub.notFound')))); return; }
  const v = await sealArtefact.openArtefact(r.artefact, null, { signer: S.config.ember });
  view.replaceChildren(h('div', { class: 'reading' }, h('div', { class: 'reading-take' }, takeAway({ opened: { mine: v, pub: v }, title: v.meta.title, date: v.meta.date })),
    h('article', { class: 'sheet' },
      h('header', { class: 'sheet-h' }, h('h1', { id: 'ptitle' }, v.meta.title), h('span', { class: 'sheet-date' }, fmtDate(v.meta.date)), h('div', { class: 'sheet-role' }, h('span', { class: 'badge' }, t('pub.title')))),
      h('div', { class: 'sheet-body' },
        front(v, { outsider: true }),
        h('p', { class: 'who-line' }, t('pub.rule')),
        h('p', { class: 'aside', id: 'who-note', 'data-role': 'outsider' }, t('m.who.outsider')),
        h('div', { class: 'legend' }, legend(v)),
        renderMinutes(v, { outsider: true }),
        h('p', { class: 'print-only' }, t('p.notePublic'))),
      h('footer', { class: 'signed' }, stampMark(), h('span', {}, t('pub.signed')))),
    S.user ? null : h('p', { class: 'after' }, h('a', { class: 'btn', href: '/about', 'data-link': '' }, t('nav.about')))));
  landOn(view);
}

window.addEventListener('unhandledrejection', (e) => { console.error(e.reason); });
const p0 = location.pathname;
if (/^\/(claim|seat)\//.test(p0)) sessionStorage.setItem('eh.return', p0);
route();
