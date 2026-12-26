// Ember Hub · minutes that another tool has already written: what was recognised, and what will happen to them.
// The same shape as importer() in import.js, so the New meeting page uses one or the other.
import { looksLikeMinutes, parseMinutes } from '/lib/seal/minutes-text.mjs';
import { h } from './dom.js';
import { t } from './i18n.js';
import { avatar } from './core.js';
import './use-strings.js';

export { looksLikeMinutes };
export function minutesImporter({ box, onother }) {
  let P = null, raw = '';
  const cut = (s) => (s.length > 120 ? `${s.slice(0, 118)}…` : s);
  function draw() {
    const todos = P.items.filter((x) => x.kind === 'todo').length;
    box.replaceChildren(h('div', { class: 'sunk mi', id: 'minutes-in' }, !P.items.length ? h('div', { class: 'small err-text' }, t('mi.empty')) : [
      h('b', {}, P.tool ? t('mi.from', { tool: t(`mi.tool.${P.tool}`) }) : t('mi.is')), h('p', {}, t('mi.count', { n: P.items.length, k: todos })),
      P.people.length ? h('div', { class: 'speakers', id: 'mi-people' }, h('span', { class: 'small muted' }, t('mi.people')), P.people.map((n) => h('span', { class: 'spk', 'data-label': n }, avatar(n), n))) : null,
      h('p', { class: 'small' }, t('mi.what')), h('p', { class: 'small mi-check', id: 'mi-nocheck' }, t('mi.noCheck'))],
    P.skipped.length ? h('details', { class: 'im-skipped' }, h('summary', { class: 'small' }, t('mi.skipped', { n: P.skipped.length })), h('ul', {}, P.skipped.slice(0, 30).map((s) => h('li', { class: 'small muted' }, cut(s))))) : null,
    h('p', {}, h('button', { class: 'link small', type: 'button', id: 'mi-other', onclick: onother }, t('mi.isTranscript')))));
  }
  return {
    minutes: true,
    read(text) { raw = text; P = parseMinutes(text); draw(); return { lines: P.items.map((x) => ({ speaker: '', text: x.text })), speakers: P.people, tool: P.tool }; },
    clear() { P = null; box.replaceChildren(); },
    title: () => P?.title || '', date: () => P?.date || null, ready: () => !!P?.items.length,
    speakers: () => (P?.people || []).map((n) => ({ label: n, name: n, lines: 0 })),
    blocked: () => (P?.items.length ? '' : t('mi.empty')),
    result: (label) => ({ minutes: raw, myLabel: label || null }),
  };
}
/** For a transcript that was taken for one but is not. */
export const otherLink = (onclick) => h('p', {}, h('button', { class: 'link small', type: 'button', id: 'mi-as-minutes', onclick }, t('mi.isMinutes')));

/** The top of the review for such minutes: nothing to check against, and the remarks about people. push(what, decisions) */
export function reviewNote({ R, act, select }) {
  const remarks = R.blocks.filter((b) => b.remark), text = (b) => b.seals.reduce((s, x) => s.split(`⟦${x.id}⟧`).join(x.plaintext), b.text);
  return h('div', { class: 'mi-note', id: 'mi-note' }, h('p', { class: 'who-line' }, t('mi.rv')), h('p', { class: 'aside' }, t('mi.rvLines')),
    remarks.length ? h('section', { class: 'mi-remarks', id: 'mi-remarks' }, h('b', {}, t('mi.remarks', { n: remarks.length })), h('ul', {}, remarks.map((b) => h('li', { 'data-remark': b.id }, h('button', { class: 'link', type: 'button', onclick: () => select(b.id) }, text(b)),
      h('span', { class: 'row' }, h('button', { class: 'btn sm', type: 'button', 'data-do': 'drop', onclick: () => act([{ type: 'drop', blockId: b.id }]) }, t('mi.drop')), h('button', { class: 'btn ghost sm', type: 'button', 'data-do': 'keep', onclick: () => act([{ type: 'keep', blockId: b.id }]) }, t('mi.keep')))))),
    h('div', { class: 'row' }, h('button', { class: 'btn primary sm', type: 'button', id: 'mi-drop-all', onclick: () => act(remarks.map((b) => ({ type: 'drop', blockId: b.id }))) }, t('mi.dropAll')), h('span', { class: 'small muted' }, t('mi.mustAnswer')))) : null);
}
