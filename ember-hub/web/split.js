// Ember Hub · one recording, two meetings: the question, the place, and who was in the smaller one. Suggests; the person decides.
// Loaded when it is needed: only organisers see it.
import { sentencesOf, partsOf, titleTells } from '/lib/seal/audience.mjs';
import { t, getLang } from './i18n.js';
import { h } from './dom.js';
import { api, toast, errText } from './core.js';
import './use-strings.js';

const AROUND = 3, MORE = 8;
const smallTag = (zh) => (zh ? '（小范围）' : ' (smaller group)');

/**
 * splitter({sentences:[[speaker, text]], cuts, mentions, title: () => string, nameOf?, manual?})
 *   → {el, open: number of questions without an answer, value: () => what POST /api/meetings takes as `split`, or undefined}
 */
export function splitter({ sentences, cuts = [], mentions = [], title = () => '', nameOf = (x) => x, manual = false, onchange = () => {} }) {
  const S = sentences.map(([speaker, text, n]) => ({ speaker, text, n })), el = h('section', { class: 'split', id: 'split' }), zh = S.filter((s) => /[\u3400-\u9fff]/.test(s.text)).length > S.length / 2;
  const places = cuts.map((c) => ({ ...c, from: c, answer: null, up: AROUND, down: AROUND }));
  if (manual) places.push({ at: null, to: null, who: 'leave', why: 'mine', answer: null, from: null });
  const extra = [], ticks = new Map(); let smallTitle = null;
  const taken = () => places.filter((p) => p.answer === 'two' && p.to !== null).sort((a, b) => a.at - b.at);
  const parts = () => { try { return partsOf(S, taken().map(({ at, to, who }) => ({ at, to, who })), { mentions }); } catch { return null; } };
  const said = (s) => [h('b', {}, nameOf(s.speaker)), h('span', {}, s.text)];

  function pick(p, i) { // the first line of the next meeting; the request to leave stays outside as long as it is still in front of it
    const c = p.from; p.to = i; p.at = c && i > c.at && i <= c.to + 12 ? c.at : i; if (p.why !== 'mine' && p.at === i) p.why = 'mine'; p.answer = 'two'; draw(); onchange();
  }
  const row = (p, i) => { const s = S[i], side = i < p.at ? 'a' : i < p.to ? 'x' : 'b', first = i === (side === 'a' ? 0 : side === 'x' ? p.at : p.to);
    return h('li', { class: `sp-${side}${mentions.includes(i) && side === 'a' ? ' said' : ''}` }, first && side !== 'a' ? h('span', { class: 'sp-mark' }, t(side === 'x' ? 'sp.out' : 'sp.after')) : null,
      h('button', { type: 'button', 'data-line': i, title: t('sp.here'), 'aria-label': `${nameOf(s.speaker)}: ${s.text}. ${t('sp.here')}`, disabled: i === 0, onclick: () => pick(p, i) }, said(s))); };
  function card(p, k) {
    if (p.to === null) return h('div', { class: 'sp-card' }, h('h3', {}, t('sp.manualH')), h('p', { class: 'small muted' }, t('sp.manualHow')),
      h('ol', { class: 'sp-lines all', id: 'sp-all' }, S.map((s, i) => h('li', { class: 'sp-a' }, h('button', { type: 'button', 'data-line': i, disabled: i === 0, onclick: () => pick(p, i) }, said(s))))),
      h('button', { class: 'link small', type: 'button', onclick: () => { places.splice(places.indexOf(p), 1); draw(); onchange(); } }, t('sp.cancel')));
    const a = Math.max(0, p.at - p.up), b = Math.min(S.length, p.to + p.down), why = p.who === 'join' && p.why === 'said' ? 'join' : p.why, idx = [];
    for (let i = a; i < b; i++) idx.push(i);
    return h('div', { class: `sp-card${p.answer ? ` ${p.answer}` : ''}`, 'data-place': k }, h('h3', {}, places.length > 1 ? t('sp.hN', { n: k + 1 }) : t('sp.h')), h('p', {}, t(`sp.${why}`, { n: Math.round((p.quiet || 0) / 60) })),
      a ? h('button', { class: 'link small', type: 'button', onclick: () => { p.up += MORE; draw(); } }, t('sp.up')) : null,
      h('ol', { class: 'sp-lines' }, idx.map((i) => row(p, i))),
      b < S.length ? h('button', { class: 'link small', type: 'button', onclick: () => { p.down += MORE; draw(); } }, t('sp.down')) : null,
      p.answer === 'one' ? null : h('p', { class: 'small muted' }, t('sp.move')), p.answer === 'one' ? null : h('p', { class: 'small' }, t('sp.why')),
      p.why === 'mine' ? h('label', { class: 'small sp-join' }, h('input', { type: 'checkbox', checked: p.who === 'join', onchange: (e) => { p.who = e.target.checked ? 'join' : 'leave'; ticks.clear(); draw(); onchange(); } }), ' ', t('sp.manualJoin')) : null,
      h('div', { class: 'row sp-answer', role: 'group', 'aria-label': t('sp.h') }, [['two', 'sp.yes'], ['one', 'sp.no']].map(([v, l]) => h('button', { class: `btn${p.answer === v ? ' primary' : ''}`, type: 'button', 'data-answer': v, 'aria-pressed': String(p.answer === v), onclick: () => { p.answer = p.answer === v ? null : v; draw(); onchange(); } }, t(l)))));
  }
  /** The people of a smaller meeting: those who spoke in it, and those who sat there quietly. */
  function people(ps, k) {
    const mine = ps[k].speakers, all = [...new Set([...mine, ...ps.flatMap((p) => p.speakers), ...extra])];
    const on = (n) => ticks.get(`${k}|${n}`) ?? mine.includes(n);
    const add = h('input', { class: 'input', placeholder: t('sp.add'), 'aria-label': t('sp.add'), maxlength: 60, 'data-add': k, onkeydown: (e) => { const n = e.target.value.trim(); if (e.key !== 'Enter' || e.isComposing) return; e.preventDefault(); if (n && !extra.includes(n)) { extra.push(n); ticks.set(`${k}|${n}`, true); draw(); el.querySelector(`[data-add="${k}"]`)?.focus(); } } });
    return h('div', { class: 'sp-who' }, h('b', {}, t('sp.who')), h('p', { class: 'small muted' }, t('sp.whoNote')),
      h('div', { class: 'sp-ticks' }, all.map((n) => h('label', { 'data-who': n }, h('input', { type: 'checkbox', checked: on(n), onchange: (e) => ticks.set(`${k}|${n}`, e.target.checked) }), ' ', nameOf(n)))), add);
  }
  function draw() {
    const had = document.activeElement?.dataset?.answer, place = document.activeElement?.closest?.('[data-place]')?.dataset.place, ps = taken().length ? parts() : null, out = mentions.map((i) => S[i]).filter(Boolean), base = title().trim();
    const small = ps ? ps.map((p, k) => [p, k]).filter(([p]) => p.level > 0) : [], big = ps?.find((p) => p.level === 0);
    const tells = ps && base ? titleTells(base, big.lines, small.flatMap(([p]) => p.lines)) : [];
    el.replaceChildren(...[...places.map(card), taken().length && !ps ? h('p', { class: 'err-text', role: 'alert' }, t('sp.badCut')) : null,
      ps && out.length ? h('div', { class: 'small sp-mentions' }, t('sp.mentions', { n: out.length }), h('ul', {}, out.map((s) => h('li', {}, s.text)))) : null,
      tells.length ? h('p', { class: 'banner warn', id: 'sp-tells' }, t('sp.tells', { x: tells[0] })) : null,
      small.length === 1 ? h('div', { class: 'sp-small' }, h('label', { class: 'field', for: 'sp-title' }, t('sp.name')), h('input', { class: 'input', id: 'sp-title', maxlength: 120, value: smallTitle ?? `${base}${smallTag(zh)}`, oninput: (e) => { smallTitle = e.target.value; } }), h('p', { class: 'small muted' }, t('sp.nameNote'))) : null,
      small.map(([, k]) => people(ps, k))].flat().filter(Boolean));
    if (had && place) el.querySelector(`[data-place="${place}"] [data-answer="${had}"]`)?.focus();
  }
  draw();
  return { el, redraw: draw, get open() { return places.filter((p) => p.answer === null).length; }, get any() { return taken().length > 0; }, get bad() { return taken().length > 0 && !parts(); },
    addPlace() { if (!places.some((p) => p.to === null)) places.push({ at: null, to: null, who: 'leave', why: 'mine', answer: null, from: null }); draw(); },
    value() {
      const list = taken(); if (!list.length) return places.length && places.some((p) => p.answer === null) ? undefined : 'one';
      const ps = parts(), one = ps.filter((p) => p.level > 0).length === 1;
      return { cuts: list.map(({ at, to, who }) => ({ at, to, who })), mentions, parts: ps.map((p, k) => (p.level > 0 ? { ...(one ? { title: (smallTitle ?? '').trim() || undefined } : {}), present: [...new Set([...p.speakers, ...ps.flatMap((q) => q.speakers), ...extra])].filter((n) => ticks.get(`${k}|${n}`) ?? p.speakers.includes(n)).map(nameOf) } : {})) };
    } };
}

/**
 * For the pages that start a meeting. gate({slot, look, title, nameOf}) → {check(): Promise<{split}|null>}: the first press looks for places and,
 * when there are any, shows the question and returns null; the next press goes on. An open question may stay open: it comes back before publishing.
 */
export function gate({ slot, look, title, nameOf, lead = null }) {
  let sp = null, key = null, asked = false;
  const show = (r, manual) => { sp = splitter({ ...r, title, nameOf, manual }); slot.replaceChildren(sp.el, lead || ''); slot.hidden = false; slot.scrollIntoView({ block: 'nearest' }); };
  return {
    reset() { sp = null; key = null; asked = false; slot.replaceChildren(); slot.hidden = true; },
    async mark() { if (sp) return sp.addPlace(); const r = await look(); key = r.key; asked = true; show(r, !r.cuts.length); if (r.cuts.length) sp.addPlace(); },
    async check() {
      const r = sp ? null : await look().catch((e) => { if (e.status === 413 || e.code === 'empty_transcript') throw e; return null; }); // not reachable: asked before publishing
      if (!sp) { if (!r) return {}; key = r.key; if (!r.cuts.length) return { split: 'one' }; show(r); asked = true; return null; }
      if (sp.bad) throw Object.assign(new Error(t('sp.badCut')), { plain: true });
      if (sp.any && sp.open) throw Object.assign(new Error(t('sp.need')), { plain: true });
      void key; void asked; return { split: sp.value() };
    },
  };
}

/** The question once more, on the draft: before publishing, and at the top of the review. */
export function askAgain({ id, D, m, go, onone, atOnce = false }) { // atOnce: "it was one meeting" needs no second press (nothing is sent by it)
  const s = D.source.splits, S = sentencesOf(D.source.lines), box = h('section', { class: 'split ask', id: 'split-ask' }), err = h('p', { class: 'err-text small', role: 'alert' });
  const sp = splitter({ sentences: S.map((x) => [x.speaker, x.text, x.n]), cuts: s?.cuts || [], mentions: s?.mentions || [], title: () => m.title, onchange: () => { buttons(); if (atOnce && !sp.any && !sp.open) one(); } }), acts = h('div', { class: 'row' });
  const busy = (on) => acts.querySelectorAll('button').forEach((b) => { b.disabled = on; });
  const one = async () => { busy(true); try { await onone(); } catch (e) { err.textContent = errText(e); busy(false); } };
  function buttons() {
    acts.replaceChildren(sp.any ? h('button', { class: 'btn primary', type: 'button', id: 'split-do', onclick: async () => {
      if (sp.open) { err.textContent = t('sp.need'); return; } if (!confirm(t('sp.lost'))) return;
      busy(true); err.textContent = '';
      try { const r = await api(`/api/meetings/${id}/split`, { method: 'POST', body: { source: D.source, split: sp.value() } }); go(`/m/${r.id}`); } catch (e) { err.textContent = errText(e); busy(false); }
    } }, t('sp.askYes')) : sp.open || atOnce ? '' : h('button', { class: 'btn primary', type: 'button', id: 'split-one', onclick: one }, t('sp.askNo')));
  }
  buttons();
  box.append(h('h2', {}, t('sp.askH')), h('p', {}, t('sp.ask')), sp.el, acts, h('p', { class: 'small muted' }, t('sp.askNote')), err);
  return box;
}
/** "It was one meeting": remembered by the server, nobody is asked again. */
export const oneMeeting = async (id, m) => { await api(`/api/meetings/${id}/split`, { method: 'POST', body: { answer: 'one' } }); m.splitOpen = 0; toast(t('sp.oneDone')); };

/** The meetings of one recording, for their organiser. */
export function pairStrip(m, sub = '') {
  if (!(m.pair?.meetings.length > 1)) return null;
  return h('nav', { class: 'pair', id: 'pair', 'aria-label': t('sp.pair', { n: m.pair.meetings.length }) }, h('span', { class: 'small muted' }, t('sp.pair', { n: m.pair.meetings.length })), m.pair.meetings.map((x) => {
    const what = h('span', { class: 'small muted' }, `${t(x.level ? 'sp.small' : 'sp.big')}${x.id === m.id ? `${getLang() === 'zh' ? '，' : ', '}${t('sp.this')}` : ''}`);
    return x.id === m.id ? h('span', { class: 'on', 'aria-current': 'page' }, x.title, ' ', what) : h('a', { href: `/m/${x.id}${sub}`, 'data-link': '' }, x.title, ' ', what);
  }));
}
