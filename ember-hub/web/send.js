// Ember Hub · the message for the group chat and the mail. The texts themselves: ember/seal/messages.mjs.
import { groupMessage, mailMessage } from '/lib/seal/messages.mjs';
import { t } from './i18n.js';
import { h } from './dom.js';
import { copy } from './core.js';
import './use-strings.js';

/** sendBox({m, lang, digest, link}) link() → Promise<public URL>, made on the first use; null: nobody else can open one, so the texts carry the minutes themselves. */
export function sendBox({ m, lang, digest, link, small = false }) {
  const el = h('section', { class: 'sh-group', id: 'sh-group' }); let names = false, url = link && m.shareUrl && location.origin + new URL(m.shareUrl).pathname, shown = !small;
  const base = () => ({ title: m.title, date: m.date, lang, digest, withOwners: names, url: link ? url || t('sd.link') : null });
  const get = async () => { if (link) url ||= await link(); return url; }, ready = () => !link || !!url;
  function draw() {
    if (!shown) { el.replaceChildren(h('h2', {}, t('sd.h')), h('p', { class: 'small' }, t('sd.small')), h('button', { class: 'btn', type: 'button', id: 'sd-anyway', onclick: () => { shown = true; draw(); } }, t('sd.smallShow'))); return; }
    const mail = mailMessage(base()), someone = digest.todos.some((x) => x.owners.length), href = () => `mailto:?subject=${encodeURIComponent(mail.subject)}&body=${encodeURIComponent(mail.body.replace(/\n/g, '\r\n'))}`;
    el.replaceChildren(h('h2', {}, t('sd.h')), h('p', { class: 'small muted' }, t(link ? 'sd.note' : 'sd.noteText')), small ? h('p', { class: 'small err-text' }, t('sd.small')) : '', h('pre', { class: 'sh-msg', id: 'group-msg', lang }, groupMessage(base())),
      someone ? h('label', { class: 'sd-names' }, h('input', { type: 'checkbox', id: 'sd-names', checked: names, onchange: (e) => { names = e.target.checked; draw(); el.querySelector('#sd-names').focus(); } }), h('span', {}, t('sd.names'), h('span', { class: 'small muted' }, t('sd.namesNote')))) : '',
      h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'button', id: 'copy-group', onclick: async (e) => { e.target.disabled = true; try { await get(); draw(); await copy(groupMessage(base()), t('sd.copied')); } finally { const b = el.querySelector('#copy-group'); b.disabled = false; b.focus(); } } }, t(ready() ? 'sd.copy' : 'sd.make'))),
      h('details', { class: 'sd-mail', id: 'sd-mail', open: el.querySelector('#sd-mail')?.open || false }, h('summary', {}, t('sd.mail')), !ready() ? h('button', { class: 'btn', type: 'button', id: 'mail-make', onclick: async () => { await get(); draw(); el.querySelector('#sd-mail').open = true; } }, t('sd.mailMake')) : [
        h('p', {}, h('b', {}, t('sd.subject')), ' ', h('span', { id: 'mail-subject' }, mail.subject)), h('pre', { class: 'sh-msg', id: 'mail-body', lang }, mail.body),
        h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', id: 'copy-subject', onclick: () => copy(mail.subject, t('sd.copiedSubject')) }, t('sd.copySubject')), h('button', { class: 'btn', type: 'button', id: 'copy-mail', onclick: () => copy(mail.body, t('sd.copiedBody')) }, t('sd.copyBody')),
          href().length < 1900 ? h('a', { class: 'btn ghost', id: 'mail-open', href: href() }, t('sd.open')) : '')]));
  }
  draw(); el.redraw = (u) => { url = link && u; draw(); };
  return el;
}
