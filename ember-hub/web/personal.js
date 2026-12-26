// Ember Hub · 个人链接 /v/<会议>#k=<种子>。不用账号:种子变成一把钥匙,在这个浏览器里打开封给他的那一份。
//   读到钥匙以后马上从地址栏和这条历史记录里拿掉;放进 sessionStorage(只属于这个标签页),所以刷新还能开。
//   浏览器打不开时(太旧)钥匙留在地址里,好让人把完整链接复制到别的浏览器。
import { t } from './i18n.js';
import { h } from './dom.js';
import { sealMark } from './marks.js';
import * as ks from './keystore.js';
import { S, view, api, toast, copy, fmtDate, sealArtefact } from './core.js';
import { openBoth, readingSheet, exportList } from './reading.js';
import { inApp, appName, inAppNote } from './inapp.js';
import { landOn } from './front.js';
import * as link from '/lib/seal/link.mjs';

const slot = (id) => `eh.v.${id}`;
const memory = new Map(); // sessionStorage 不可用时的退路
const remember = (id, seed) => { memory.set(id, seed); try { sessionStorage.setItem(slot(id), seed); } catch { /* */ } };
const recall = (id) => { try { return sessionStorage.getItem(slot(id)) || memory.get(id); } catch { return memory.get(id); } };
const works = async () => { try { await link.identityFromSeed(link.newLinkSeed()); return true; } catch { return false; } };
const inText = (a) => a.blocks.some((b) => /⟦s[\w-]+⟧/.test(b.text));

/** 收藏的链接 → 能进「问答」和书架的内容(打不开就返回 null)。 */
export async function openSaved(rec) {
  const a = await api(`/api/v/${rec.meetingId}`).catch((e) => { if (e.status === 404) return null; throw e; });
  return a && openBoth(a, await link.identityFromSeed(rec.seed));
}

export async function screenPersonal(id, { go }) {
  view.replaceChildren(h('p', { class: 'muted' }, t('v.opening')));
  const hash = location.hash, given = /[#&]k=/.test(hash), here = link.parseLink(location.href);
  const saved = await ks.loadLink(id).catch(() => null);
  let seed = here?.seed || recall(id) || saved?.seed || null; // 链接坏了但这里存过好的:用存过的
  const page = (key, ...kids) => view.replaceChildren(h('div', { class: 'narrow v-note', id: `v-${key}` }, sealMark('big'), h('h1', {}, t(`v.${key}T`)), h('p', { class: 'lead' }, t(`v.${key}`)), kids));

  let artefact;
  try { S.config ||= await api('/api/config'); artefact = await api(`/api/v/${id}`); } catch (e) {
    if (e.status !== 404) return page('offline', h('button', { class: 'btn primary', type: 'button', onclick: () => screenPersonal(id, { go }) }, t('common.retry')));
    if (given) history.replaceState(history.state, '', location.pathname);
    return page('gone', h('ul', {}, h('li', {}, t('v.gone1')), h('li', {}, t('v.gone2'))), saved ? h('button', { class: 'btn', type: 'button', id: 'forget', onclick: async () => { await ks.removeLink(id); go('/library'); } }, t('v.forget')) : null);
  }
  const publicBtn = () => h('button', { class: 'btn', type: 'button', id: 'see-public', onclick: () => show(null, null, 'public') }, t('v.seePublic'));
  if (seed && !(await works())) {
    const url = link.linkFor({ origin: location.origin, meetingId: id, seed });
    return page('old', h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'button', id: 'v-again', onclick: () => screenPersonal(id, { go }) }, t('common.retry')), h('button', { class: 'btn', type: 'button', id: 'copy-full', onclick: () => copy(url) }, t('v.copyFull'))));
  }
  if (given) history.replaceState(history.state, '', location.pathname); // 读过了:地址栏和返回列表里不再有钥匙
  if (here) remember(id, seed);

  let opened = null;
  if (seed) opened = await openBoth(artefact, await link.identityFromSeed(seed));
  else if (S.identity) { const o = await openBoth(artefact, S.identity); if (o.mine.opened.length) opened = o; }
  // 钥匙打不开任何东西:链接被改过、被组织者去掉了,或者这场会本来就没有封存的内容
  if (seed && !opened.mine.opened.length && inText(artefact)) {
    const before = saved?.opened || (() => { try { return localStorage.getItem(`eh.opened.${id}`); } catch { return null; } })();
    if (!saved) { try { sessionStorage.removeItem(slot(id)); } catch { /* */ } memory.delete(id); }
    return before ? page('removed', h('div', { class: 'row' }, publicBtn())) : page('damaged', h('p', {}, t('v.damagedWhy')), paste(), h('div', { class: 'row' }, publicBtn()));
  }
  if (!opened) return page(given ? 'damaged' : 'missing', h('p', {}, t(given ? 'v.damagedWhy' : 'v.missingWhy')), cut(), paste(), h('div', { class: 'row' }, publicBtn()));
  return show(opened, seed, 'mine');

  // inside a chat app the likely reason is the app itself, and opening the same short address elsewhere would not help
  function cut() { return inApp() && h('div', { class: 'ia-lost', id: 'ia-lost' }, h('p', {}, t('ia.lost', { app: appName() })), h('ol', { class: 'ia-steps' }, h('li', {}, t('ia.lost1')), h('li', {}, t('ia.lost2')))); }
  function paste() {
    const input = h('input', { class: 'input', id: 'paste-link', placeholder: `${location.origin}/v/…#k=…`, 'aria-label': t('v.paste'), autocomplete: 'off', spellcheck: 'false' }), err = h('p', { class: 'small err-text', role: 'alert' });
    const use = () => { const p = link.parseLink(input.value.trim()); if (!p) { err.textContent = t('v.pasteBad'); return; } go(`/v/${p.meetingId}`, `#k=${p.seed}`); };
    input.onkeydown = (e) => { if (e.key === 'Enter') use(); };
    return h('div', { class: 'v-paste' }, h('label', { class: 'field', for: 'paste-link' }, t('v.paste')), h('div', { class: 'row nowrap' }, input, h('button', { class: 'btn primary', type: 'button', id: 'paste-go', onclick: use }, t('v.open'))), err);
  }
  async function show(o, key, kind) {
    const mineView = kind === 'mine';
    o ||= await openBoth(artefact, null);
    const { title, date } = artefact.meta, v = o.mine;
    document.title = title;
    const wax = v.blocks.reduce((n, b) => n + b.parts.filter((p) => p.sealId && p.text != null).length, 0), said = v.attributions.length;
    const who = !mineView ? t('v.who.public') : t(`v.who.${said ? 'spoke' : 'there'}${wax ? '' : 'NoWax'}`, { n: wax, k: said });
    let fresh = mineView, letter = mineView && !/[#&]b=/.test(location.hash);
    if (mineView) { try { letter &&= localStorage.getItem(`eh.opened.${id}`) !== '1'; fresh = !sessionStorage.getItem(`${slot(id)}.seen`); sessionStorage.setItem(`${slot(id)}.seen`, '1'); if (key) localStorage.setItem(`eh.opened.${id}`, '1'); } catch { /* */ } }
    const sheet = readingSheet({ opened: o, title, date, who, roleKey: !mineView ? 'outsider' : said ? 'speaker' : 'participant', animate: fresh, stats: false, meetingId: id, letter });
    const side = h('aside', { class: 'side', 'aria-label': t('m.export') }, mineView && key ? [inAppNote(() => copy(link.linkFor({ origin: location.origin, meetingId: id, seed: key }))), saveBox(key, title, date)] : null, exportList({ opened: o, title }));
    view.replaceChildren(h('div', { class: 'layout v-page' }, h('div', {}, mineView ? sheet.tabs : null, sheet.article), side), h('p', { class: 'v-own' }, t('v.own'), ' ', h('a', { href: '/new', 'data-link': '' }, t('v.ownLink'))));
    landOn(view);
  }
  function saveBox(key, title, date) {
    const el = h('section', { class: 'v-save', id: 'v-save' });
    const draw = (rec) => el.replaceChildren(...[h('h2', { class: 'label' }, t(rec ? 'v.savedT' : 'v.saveT')), h('p', { class: 'small' }, t(rec ? 'v.saved' : 'v.saveNote')), rec ? null : h('p', { class: 'small muted' }, t('v.shared')),
      rec ? h('div', { class: 'row' }, h('a', { class: 'btn sm', href: '/library', 'data-link': '', id: 'to-library' }, t('v.toLibrary')), h('a', { class: 'btn sm', href: '/ask', 'data-link': '', id: 'to-ask' }, t('m.askThis')), h('button', { class: 'link small', type: 'button', id: 'forget', onclick: async () => { await ks.removeLink(id); document.dispatchEvent(new Event('eh:saved')); draw(null); } }, t('v.forget')))
        : h('button', { class: 'btn primary', type: 'button', id: 'save-link', onclick: async () => { const r = { meetingId: id, seed: key, title, date, savedAt: new Date().toISOString(), opened: true }; try { await ks.saveLink(r); } catch (e) { toast(t('err.generic', { e: e.message })); return; } document.dispatchEvent(new Event('eh:saved')); draw(r); el.querySelector('#to-library').focus(); } }, t('v.save'))].filter(Boolean));
    draw(saved?.seed === key ? saved : null);
    return el;
  }
}
