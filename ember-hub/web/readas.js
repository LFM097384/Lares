// Ember Hub · "read it as someone else", for the organiser's own meeting, before anything is sent.
// Nothing here is a mock-up: the draft is sealed in this browser with the code that publishing uses, for the very keys that are in
// the links, and then opened with one person's key. The signature is made with a key thrown away afterwards, so the result can be
// read here and passed off as published nowhere.
import { t } from './i18n.js';
import { h } from './dom.js';
import { S, avatar, sealArtefact, sealIdentity } from './core.js';
import { identityFromSeed } from './draft.js';
import { renderMinutes, calm } from './minutes.js';
import { front } from './front.js';
import { legend } from './reading.js';
import { places } from './flip.js';
import { stampMark } from './marks.js';

/** Everybody the organiser can read as: outsiders first, then the list on the send page (people left out get nothing of their own). */
export const readersOf = (D) => [{ key: 'out', name: t('ra.outsider'), out: true }, ...D.people.map((p, i) => ({ key: String(i), i, p, me: !!p.me, name: p.name.trim() || t('sh.someone') })).filter((r) => r.p.on && (r.me || r.p.seed))];

export function reader(D, m) {
  let state = '', sealed = null; const views = new Map();
  /** Seal the draft as it stands now; the same draft and the same people are sealed only once. */
  function seal() {
    const now = JSON.stringify([D.decisions, D.people.map((p) => [p.label, p.seed, p.pub?.encPub?.x, p.on]), m.title]);
    if (now === state && sealed) return sealed;
    state = now; views.clear();
    return sealed = (async () => {
      const [{ publishable, resealFor }, signer, recipients] = await Promise.all([import('/lib/seal/policy.mjs'), sealIdentity.generateIdentity({ name: 'preview' }), D.recipients()]);
      const { source, roster, slots } = publishable({ reviewed: structuredClone(D.applied), recipients, organiser: sealIdentity.publicIdentity(S.identity), meta: { meetingId: D.id, title: m.title, date: m.date }, revision: D.revision + 1 });
      return { signer, artefact: await resealFor(source, roster, { signer, organiser: sealIdentity.publicIdentity(S.identity), slots }) };
    })().catch((e) => { state = ''; throw e; });
  }
  /** What this person gets → {view, total, ms}. */
  function openAs(r) {
    const s = seal(); // first: it empties `views` when something changed
    if (!views.has(r.key)) views.set(r.key, s.then(async ({ artefact, signer }) => {
      const key = r.out ? null : r.me ? S.identity : await identityFromSeed(r.p.seed), t0 = performance.now();
      const v = await sealArtefact.openArtefact(r.out ? sealArtefact.publicOnly(artefact) : artefact, key, { signer });
      return { view: v, total: artefact.seals.length, ms: Math.max(1, Math.round(performance.now() - t0)) };
    }));
    return views.get(r.key);
  }
  return { openAs };
}

/** The people as index tabs on the edge of the sheet. Arrow keys turn from one to the next. */
export function peopleTabs(list, current, onpick) {
  return h('fieldset', { class: 'ra-tabs', id: 'ra-tabs' }, h('legend', { class: 'ra-l' }, t('ra.as')), h('div', { class: 'ra-in' }, list.map((r) => h('label', { class: `ra-tab${r.out ? ' out' : ''}`, 'data-as': r.key },
    h('input', { type: 'radio', name: 'readas', value: r.key, checked: r.key === current, onchange: () => onpick(r.key) }), h('span', {}, r.out ? stampMark() : avatar(r.name), h('b', {}, r.name), r.me ? h('small', {}, t('ra.you')) : null)))));
}

/** One person's copy on the sheet. `paper` keeps its place; what differs glides, breaks open or is covered with wax. */
export function readingOf({ R, r, head, first, state = '' }) { // state: '' | 'ra.unsent' | 'ra.changed'
  const v = R.view, n = v.opened.length;
  const why = r.out ? 'ra.isOut' : v.mine.length ? 'ra.isMine' : v.attributions.length ? 'ra.isSpoke' : 'ra.isThere';
  const page = renderMinutes(v, { outsider: !!r.out, animate: !first && !r.out });
  if (r.out && !first && !calm()) page.classList.add('closing');
  return h('article', { class: 'sheet ra-sheet', 'data-reader': r.key }, head, h('div', { class: 'sheet-body' },
    h('div', { class: 'ra-note' }, h('p', { class: 'who-line', id: 'who-note', 'data-role': r.out ? 'outsider' : 'person' }, t(why, { x: r.me ? t('ra.youAre') : r.name })), h('p', { class: 'small muted', id: 'ra-count' }, t(n ? 'ra.count' : 'ra.count0', { n: R.total, o: n, ms: R.ms }), state ? ` ${t(state)}` : '')),
    front(v, { outsider: !!r.out, live: false }), h('div', { class: 'legend' }, legend(v)), page));
}
const KEYS = '.topic-h, #minutes .block, .fr-h, .fr-list li, .fr-rest, .legend, .ra-note';
const keyOf = (e) => e.dataset.block || e.dataset.top || (e.matches('.topic-h') ? `t:${e.textContent}` : e.className);
export const turning = (root) => { const settle = places(root, KEYS, keyOf); return () => settle(root, { ms: 460 }); };
