// Ember Hub · 发给大家:每个人一条自己的链接,外人另有一条公开链接。两种链接分开放、分开说,免得贴错地方。
import { t, tIn } from './i18n.js';
import './attend-strings.js';
import { h } from './dom.js';
import { sealMark, stampMark } from './marks.js';
import { S, view, api, toast, copy, avatar, fmtDate, backLink, backupIdentity, hasBackup, errText } from './core.js';
import { loadDraft, newLinkSeed, identityFromSeed, review, split } from './draft.js';
import { digestOf, personMessage } from '/lib/seal/messages.mjs';
import { sendBox } from './send.js';

/** 这个地址只有本机打得开吗? */
export const onlyHere = (host = location.hostname) => !S.config?.public && /^(?:localhost|127(?:\.\d+){3}|\[?::1\]?|.+\.localhost)$/i.test(host);
/** 给某个人的消息,用会议的语言写:先写这个人自己的待办。文字在 ember/seal/messages.mjs。 */
export const messageFor = personMessage;
/** 已经发布的那一版里,别人读得到的要点和待办。 */
function published(D) {
  if (!D.published) return null;
  const R = review.buildReview(review.applyReview(D.source, D.published.decisions));
  return digestOf(R.showOwners ? R.blocks : R.blocks.map((b) => ({ ...b, owners: [] })), R.highlights);
}
/** Somebody who came late or left early: when they were there. '' for people who were there throughout, or when nobody knows. */
export function thereOf(source, name) {
  const p = source.attended?.find((x) => x.name === name), [from, to] = (source.between || []).map((x) => Date.parse(x)); if (!p || !(to > from)) return '';
  const parts = p.in.map((x) => x.map((y) => Date.parse(y))); if (parts.reduce((n, [a, b]) => n + b - a, 0) >= 0.9 * (to - from)) return '';
  const at = (x) => new Date(x).toTimeString().slice(0, 5); return parts.map(([a, b]) => t('sh.there', { from: at(a), to: at(b) })).join(t('list.sep'));
}
/** 会议页用:有没有改了还没发布的东西。 */
export async function pendingChanges(id, m) { return (await (await loadDraft(id, m)).changes()).any; }

export async function screenShare(id, m, { go }) {
  view.replaceChildren(h('p', { class: 'muted' }, t('common.loading')));
  let D;
  try { D = await loadDraft(id, m); } catch (e) { view.replaceChildren(h('div', { class: 'narrow' }, backLink('/library', t('nav.library')), h('div', { class: 'banner warn', role: 'alert' }, e.code ? errText(e) : t('rv.cannotOpen')))); return; }
  const lang = D.source.meta?.lang === 'zh' ? 'zh' : 'en', box = h('div', { class: 'share' });
  const keyOf = new Map(); // 种子 → 公钥,只为判断「这条链接现在能不能用」
  const pubX = async (p) => { if (!p.seed) return p.pub?.encPub?.x; if (!keyOf.has(p.seed)) keyOf.set(p.seed, (await identityFromSeed(p.seed)).enc.publicJwk.x); return keyOf.get(p.seed); };
  const nameOf = (p) => p.name.trim() || t('sh.someone');
  let justNow = false, digest = published(D);
  const small = m.pair?.level > 0;
  const makePublic = async () => { m.shareUrl ||= (await api(`/api/meetings/${id}/share`, { method: 'POST' })).url; box.querySelector('#sh-public')?.replaceWith(publicBox()); return location.origin + new URL(m.shareUrl).pathname; };

  async function draw(focus) {
    const live = new Set((D.published?.recipients || []).map((r) => r.pub.encPub.x)), ch = await D.changes();
    const rows = [];
    for (const p of D.people) rows.push(person(p, live.has(await pubX(p))));
    const sent = !!D.published, publish = h('button', { class: 'btn primary lg', id: 'publish', type: 'button', }, t(sent ? 'sh.publishAgain' : 'sh.publish'));
    const err = h('div', { class: 'err-text', role: 'alert', id: 'publish-err' });
    publish.onclick = async () => {
      publish.disabled = true; publish.textContent = t('sh.publishing'); err.textContent = '';
      try { await D.publish(); digest = published(D); S.opened.clear(); justNow = true; await draw('#sh-title'); scrollTo(0, 0); }
      catch (e) { err.textContent = t(`sh.err.${e.code}`) === `sh.err.${e.code}` ? errText(e) : t(`sh.err.${e.code}`); publish.disabled = false; publish.textContent = t(sent ? 'sh.publishAgain' : 'sh.publish');
        if (e.code === 'split_open' && !box.querySelector('#split-ask')) { const q = split.askAgain({ id, D, m, go, onone: async () => { await split.oneMeeting(id, m); q.remove(); publish.click(); } }); publish.closest('section').after(q); q.scrollIntoView({ block: 'start' }); } }
    };
    const todo = [ch.text && t('sh.ch.text'), ch.title && t('sh.ch.title'), ch.people && t('sh.ch.people')].filter(Boolean).join(t('list.sep'));
    const go2 = h('section', { class: 'sh-publish', id: 'sh-publish' }, sent ? (ch.any ? h('p', {}, h('b', {}, t('sh.pending')), ' ', t('sh.pendingWhat', { x: todo })) : null) : h('p', {}, t('sh.beforePublish')), h('div', { class: 'row' }, publish, err));
    const nameIn = h('input', { class: 'input', id: 'add-name', placeholder: t('sh.addPh'), 'aria-label': t('sh.addPh'), maxlength: 60 });
    const add = async () => { const n = nameIn.value.trim(); if (!n) return nameIn.focus(); D.people.push({ label: null, name: n, seed: newLinkSeed(), pub: null, on: true }); D.touch(); await draw('#add-name'); };
    nameIn.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) add(); };
    box.replaceChildren(...[
      backLink(sent ? `/m/${id}` : `/m/${id}/edit`, sent ? m.title : t('sh.back')),
      h('h1', { id: 'sh-title', tabindex: '-1' }, t(!sent ? 'sh.h' : justNow ? (D.revision > 1 ? 'sh.hAgain' : 'sh.hDone') : 'sh.hSent')),
      h('p', { class: 'lead' }, t(sent ? 'sh.leadSent' : 'sh.lead')), split.pairStrip(m, '/share'), small ? h('p', { class: 'banner', id: 'sh-small' }, t('sp.smallShare')) : null,
      sent && ch.any ? go2 : null,
      onlyHere() ? h('div', { class: 'banner', id: 'only-here' }, h('b', {}, t('sh.localT')), ' ', t('sh.local'), sent ? [' ', h('span', { id: 'no-link' }, t('sd.noLink'))] : null) : null,
      sent ? sendBox({ m, lang, digest, small, link: onlyHere() ? null : makePublic }) : null,
      h('section', { class: 'sh-personal' }, h('h2', {}, t('sh.personal')), h('p', { class: 'small muted' }, t(sent ? 'sh.personalSent' : 'sh.personalNote')),
        h('ul', { class: 'people', id: 'people' }, rows),
        h('div', { class: 'sh-add' }, nameIn, h('button', { class: 'btn', type: 'button', id: 'add', onclick: add }, t('sh.add'))),
        sent ? h('details', { class: 'small' }, h('summary', {}, t('sh.preview')), h('pre', { class: 'sh-msg', lang }, messageFor({ name: D.people.find((p) => !p.me)?.name || '', label: D.people.find((p) => !p.me)?.label, digest, title: m.title, date: m.date, lang, url: onlyHere() ? null : `${location.origin}/v/…` }))) : null),
      sent ? null : go2,
      sent ? h('p', { class: 'small', id: 'sh-revoke' }, t('sh.revoke')) : null,
      m.expiresAt ? h('p', { class: 'small', id: 'sh-expires' }, t('sh.expires', { date: fmtDate(m.expiresAt.slice(0, 10), { weekday: null }) })) : null,
      sent ? publicBox() : null,
      sent && !hasBackup() ? h('section', { class: 'sunk', id: 'sh-backup' }, h('b', {}, t('sh.backupT')), h('p', {}, t('sh.backup')), h('button', { class: 'btn', type: 'button', id: 'backup', onclick: () => { backupIdentity(); draw(); } }, t('id.backup'))) : null,
      h('p', { class: 'sh-more' }, h('a', { class: 'btn', href: `/m/${id}/edit`, 'data-link': '', id: 'to-edit' }, t(sent ? 'sh.edit' : 'sh.back')), sent ? h('a', { class: 'btn', href: `/m/${id}`, 'data-link': '', id: 'to-minutes' }, t('step.open')) : null)].filter(Boolean));
    if (focus) box.querySelector(focus)?.focus({ preventScroll: true });
  }

  function person(p, live) {
    const input = h('input', { class: 'p-name', value: p.name, 'aria-label': t('sh.nameOf', { x: p.name || t('sh.someone') }), placeholder: t('sh.someone'), maxlength: 60 });
    const face = avatar(p.name || '·');
    input.oninput = () => { p.name = input.value; face.textContent = avatar(p.name || '·').textContent; };
    input.onchange = () => D.touch();
    input.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) input.blur(); };
    const url = D.linkOf(p), ready = live && p.on && url;
    const what = p.me ? t('sh.you') : !p.on ? t(live ? 'sh.offPending' : 'sh.off') : !p.seed ? t('sh.ownKey') : D.published && !live ? t('sh.newPending') : p.label === null ? t('sh.silent') : t('sh.spoke');
    const mark = (b) => { p.copied = Date.now(); D.touch(); b.closest('.person').querySelector('.p-done').textContent = t('sh.copied'); };
    const acts = p.me ? null : h('div', { class: 'p-acts' },
      ready ? [h('button', { class: 'btn primary sm', type: 'button', 'data-copy': 'message', onclick: async (e) => { await copy(messageFor({ name: p.name, label: p.label, digest, title: m.title, date: m.date, lang, url: onlyHere() ? null : url }), t('sh.copiedMsg', { x: nameOf(p) })); mark(e.target); } }, t('sh.copyMsg')),
        h('button', { class: 'btn sm', type: 'button', 'data-copy': 'link', 'data-url': url, onclick: async (e) => { await copy(url, t('sh.copiedLink', { x: nameOf(p) })); mark(e.target); } }, t('sh.copyLink'))] : null,
      p.on && p.seed ? h('a', { class: 'link small', href: `/m/${id}/edit#as=${D.people.indexOf(p)}`, 'data-link': '', 'data-read': '', 'aria-label': t('ra.readSr', { x: nameOf(p) }) }, t('ra.read')) : null,
      h('button', { class: 'link small', type: 'button', 'data-toggle': '', onclick: async () => { p.on = !p.on; D.touch(); await draw(); [...box.querySelectorAll('.person')][D.people.indexOf(p)].querySelector('[data-toggle]').focus(); } }, t(p.on ? (live ? 'sh.remove' : 'sh.leaveOut') : 'sh.restore')),
      p.on && live ? h('button', { class: 'link small', type: 'button', 'data-renew': '', onclick: async () => { if (!confirm(t('sh.renewConfirm', { x: nameOf(p) }))) return; p.seed = newLinkSeed(); p.pub = null; delete p.copied; D.touch(); await draw(); } }, t(p.seed ? 'sh.renew' : 'sh.renewOwn')) : null);
    return h('li', { class: `person${p.on ? '' : ' off'}${p.me ? ' me' : ''}`, 'data-person': p.label ?? p.name }, face,
      h('div', { class: 'p-who' }, input, h('span', { class: 'small muted' }, what, thereOf(D.source, p.label ?? p.name) ? h('span', { class: 'p-there' }, ` · ${thereOf(D.source, p.label ?? p.name)}`) : '', h('span', { class: 'p-done' }, ready && p.copied ? t('sh.copied') : ''))), acts);
  }

  function publicBox() {
    const el = h('section', { class: 'sh-public', id: 'sh-public' });
    const drawPub = () => {
      const url = m.shareUrl && location.origin + new URL(m.shareUrl).pathname;
      el.replaceChildren(h('h2', {}, stampMark(), t('sh.public')), h('p', { class: 'small' }, t('sh.publicNote')),
        url ? h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', id: 'copy-public', 'data-url': url, onclick: () => copy(url, t('sh.copiedPublic')) }, t('sh.copyPublic')), h('a', { href: url, target: '_blank', class: 'small' }, t('sh.openPublic')),
          h('button', { class: 'link small', type: 'button', id: 'unshare', onclick: async () => { await api(`/api/meetings/${id}/share`, { method: 'DELETE' }); m.shareUrl = null; drawPub(); box.querySelector('#sh-group')?.redraw(null); } }, t('m.unshare')))
          : h('button', { class: 'btn', type: 'button', id: 'share', onclick: async () => { m.shareUrl = (await api(`/api/meetings/${id}/share`, { method: 'POST' })).url; drawPub(); box.querySelector('#sh-group')?.redraw(location.origin + new URL(m.shareUrl).pathname); el.querySelector('#copy-public').focus(); } }, t('m.share')));
    };
    drawPub();
    return el;
  }
  D.onstate = (s) => { if (s === 'conflict' || s === 'failed') toast(t(`rv.state.${s}`), { ms: 8000 }); };
  view.replaceChildren(h('div', { class: 'narrow sh' }, box));
  await draw();
}
