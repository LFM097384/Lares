// Ember Hub · while Ember works: the minutes are written on the same sheet that is reviewed afterwards.
// Everything on it comes from an event of the pipeline (ember/seal/peek.mjs): names go under wax in the organiser's own lines,
// topics become headings, points take their place, a word is corrected, seals are pressed. Nothing is typed out for show and there
// is no percentage. Points that arrive all at once are set down one after another, quickly; that is the only thing added here.
import { t } from './i18n.js';
import { h } from './dom.js';
import { sealMark, lineIcon } from './marks.js';
import { KIND_ORDER, kindLabel, topicLabel, calm } from './minutes.js';
import { view, api, fmtDate, backLink, S, errText } from './core.js';
import { flip, places, EASE } from './flip.js';

const PLACE = '.topic-h, .block';
const placeKey = (e) => e.dataset.key || e.dataset.pid || null;
const wide = () => matchMedia('(min-width: 1101px)').matches;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- names in the organiser's own lines ----------
/** Every way this meeting writes its speakers' names: "Maya Chen", "Maya", 周建国, 建国. */
export function nameParts(speakers) {
  const out = new Set();
  for (const s of speakers) {
    if (!s || /^(?:speaker|participant|guest|unknown|发言人|说话人)[\s_-]*\d*$/i.test(s)) continue;
    out.add(s);
    for (const w of s.split(/[\s·.]+/)) if (/^\p{Lu}[\p{L}'’-]{2,}$/u.test(w)) out.add(w);
    if (/^[\u4e00-\u9fff]{3}$/.test(s)) out.add(s.slice(1));
  }
  return [...out].sort((a, b) => b.length - a.length);
}
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function nameRe(speakers) {
  const parts = nameParts(speakers); if (!parts.length) return null;
  return new RegExp(parts.map((p) => (/[\u4e00-\u9fff]/.test(p) ? esc(p) : `(?<![\\p{L}\\p{N}])${esc(p)}(?![\\p{L}\\p{N}])`)).join('|'), 'gu');
}
const name = (text, waxed) => h('span', { class: `nm${waxed ? ' waxed' : ''}` }, h('span', { class: 'nm-t' }, text), sealMark());
function lineEl([who, text], re, waxed) {
  const out = []; let at = 0;
  if (re) for (const m of text.matchAll(re)) { if (m.index > at) out.push(text.slice(at, m.index)); out.push(name(m[0], waxed)); at = m.index + m[0].length; }
  out.push(text.slice(at));
  return h('p', { class: 'wl' }, who ? h('b', {}, name(who, waxed)) : null, h('span', {}, out));
}

// ---------- a corrected sentence: the old words struck out, the new ones beside them ----------
const words = (s) => s.match(/\[sealed\]|[\u3400-\u9fff]|[\p{L}\p{N}'’%.-]+|\s+|[^\s]/gu) || [];
/** diff(old, new) → [{same}|{del}|{ins}…] by words (by characters in Chinese); null when little of the sentence is left. */
export function diffWords(a, b) {
  const x = words(a), y = words(b), n = x.length, m = y.length; if (n * m > 90000) return null;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  if (L[0][0] < 0.45 * Math.max(n, m)) return null;
  const out = [], push = (k, s) => { const last = out.at(-1); if (last?.k === k) last.s += s; else out.push({ k, s }); };
  let i = 0, j = 0;
  while (i < n || j < m) { if (i < n && j < m && x[i] === y[j]) { push('same', x[i++]); j++; } else if (i < n && (j >= m || L[i + 1][j] >= L[i][j + 1])) push('del', x[i++]); else push('ins', y[j++]); }
  // a single letter that happens to be the same between two changes only makes the change unreadable
  const calmed = [];
  for (const [q, o] of out.entries()) {
    const small = o.k === 'same' && q && q < out.length - 1 && o.s.trim().length <= 1;
    for (const [k, s] of small ? [['del', o.s], ['ins', o.s]] : [[o.k, o.s]]) {
      const last = calmed.at(-1), before = calmed.at(-2);
      if (last?.k === k) last.s += s; else if (k !== 'same' && before?.k === k && last.k !== 'same') before.s += s; else calmed.push({ k, s });
    }
  }
  return calmed;
}
/** Text with its sealed places: a gap in the line until the seal is pressed. */
const masked = (s, pressed) => s.split(/(\[sealed\])/).filter(Boolean).map((p) => (p === '[sealed]' ? h('span', { class: `wgap${pressed ? ' pressed' : ''}` }, sealMark(), h('span', { class: 'sr' }, t('m.sealed'))) : p));

/** What a point says apart from its sealed places: to find it again on the review page. */
const sayKey = (kind, text) => `${kind}|${text.replace(/\[sealed\]|⟦[^⟧]+⟧/g, '').replace(/\s+/g, '')}`;

export function screenWriting(id, m, { done, remove }) {
  const kept = () => { try { return Number(sessionStorage.getItem(`eh.w.${id}`)); } catch { return 0; } }; // set by Retry
  const t0 = Math.min(Date.now(), kept() || Date.parse(m.createdAt) || Date.now());
  const minutes = h('div', { class: 'minutes', id: 'writing' }), lines = h('div', { class: 'wr-lines', id: 'wr-lines' }), body = h('div', { class: 'sheet-body' }, lines, minutes);
  const paper = h('div', { class: 'rv-paper wr-paper' }, h('article', { class: 'sheet', 'aria-label': m.title }, h('header', { class: 'sheet-h' }, h('div', { class: 'rv-title' }, h('h1', { id: 'mtitle' }, m.title)), h('span', { class: 'sheet-date' }, fmtDate(m.date))), body));
  const now = h('p', { class: 'muted', id: 'wr-now' }), sr = h('p', { class: 'sr', role: 'status', id: 'wr-say' }), clock = h('span', { class: 'small muted', id: 'wr-clock' });
  const rail = h('ol', { class: 'wr-rail', id: 'progress', 'aria-label': t('wr.steps') });
  const bar = h('div', { class: 'composer rv-bar wr-bar' }, h('div', { class: 'composer-in' }, rail, h('div', { class: 'spacer' }), clock));
  const root = h('div', { class: 'rv wr', id: 'writing-page', 'data-phase': 'lines' }, backLink('/library', t('nav.library')),
    h('div', { class: 'rv-top' }, h('div', {}, h('h2', { class: 'rv-h' }, t(m.input === 'minutes' ? 'wr.hMinutes' : 'wr.h')), now)), paper, h('p', { class: 'small muted wr-leave' }, t('wr.leave')), sr);
  view.replaceChildren(root, bar);

  // ---------- state, only ever changed by events ----------
  let P = { status: m.status, steps: m.steps || [], error: m.error }, names = null, heads = [], said = '', total = 0, over = false;
  const points = new Map(); // id → {el, topic, kind, text, checked}
  const queue = []; let pumping = false;

  function drawNow() {
    const step = P.steps.find((s) => s.state === 'active')?.name || (P.status === 'processing' ? 'names' : 'seal'), n = points.size, ok = [...points.values()].filter((p) => p.checked).length;
    const text = P.status === 'error' ? t('wr.stopped')
      : step === 'names' ? t(names == null ? (m.input === 'minutes' ? 'wr.readMinutes' : total ? 'wr.reading' : 'wr.reading0') : 'wr.names', { n: names ?? total })
        : step === 'write' ? (n ? t('wr.wrote', { n }) : names != null ? t('wr.names', { n: names }) : t('wr.write'))
          : step === 'check' ? t(ok ? 'wr.checked' : 'wr.check', { n, k: ok }) : t(`wr.${step}`, { n });
    if (now.textContent !== text) now.textContent = text;
    const phase = P.status === 'error' ? 'error' : step; if (phase !== said) { said = phase; sr.textContent = text; } // a screen reader hears the steps, not every sentence
    P.steps.forEach((s, i) => { // only what changed: a seal that is there already must not be pressed again
      let li = rail.children[i]; if (li?.className === s.state && li.dataset.step === s.name) return;
      const el = h('li', { class: s.state, 'data-step': s.name, 'aria-current': s.state === 'active' ? 'step' : null }, h('i', { 'aria-hidden': 'true' }, s.state === 'done' ? sealMark() : ''), h('span', {}, t(`wr.s.${s.name}`)), h('span', { class: 'sr' }, s.state === 'done' ? t('wr.done') : ''));
      if (li) li.replaceWith(el); else rail.append(el);
    });
  }
  const tick = setInterval(() => { if (!root.isConnected) return stop(); const s = Math.round((Date.now() - t0) / 1000); clock.textContent = P.status === 'processing' ? (s >= 60 ? t('wr.clockM', { m: Math.floor(s / 60), s: s % 60 }) : t('wr.clock', { s })) : ''; }, 500);

  // ---------- the organiser's lines ----------
  let raw = null, re = null;
  const listOf = (n, waxed) => raw.slice(0, n).map((l) => lineEl(l, re, waxed));
  async function drawLines() {
    const r = await api(`/api/meetings/${id}/transcript`).catch(() => null);
    if (!r?.lines?.length || over || !root.isConnected) return;
    raw = r.lines; total = raw.length; re = nameRe([...new Set(raw.map((l) => l[0]))]);
    if (root.dataset.phase === 'lines') { const n = Math.min(total, 22); lines.replaceChildren(...listOf(n, false)); if (total > n) lines.append(h('p', { class: 'small muted wl-more' }, t('wr.more', { n: total - n }))); if (names != null) wax(); } else margin();
    drawNow();
  }
  /** The names event: every name the page knows goes under wax, from the top down. */
  function wax() {
    const all = [...lines.querySelectorAll('.nm:not(.waxed)')], gap = Math.min(45, 1500 / Math.max(1, all.length));
    all.forEach((e, i) => { e.style.setProperty('--d', `${Math.round(i * gap)}ms`); e.classList.add('waxed', 'pressing'); });
    waxedAt = performance.now() + (calm() ? 0 : all.length * gap + 500);
  }
  let waxedAt = 0, moved = false;
  /** The first heading or point arrives: the lines leave the sheet and stay readable in the margin. */
  async function clearSheet() {
    if (moved) return; moved = true;
    await wait(Math.max(0, waxedAt - performance.now()));
    if (lines.firstChild && !calm()) await lines.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateX(${wide() ? 56 : 0}px)` }], { duration: 300, easing: 'ease-in', fill: 'forwards' }).finished.catch(() => {});
    lines.remove(); root.dataset.phase = 'writing'; if (raw) margin();
  }
  function margin() {
    if (root.querySelector('.wr-side')) return;
    const n = Math.min(total, 60), box = h('aside', { class: 'wr-side', 'aria-label': t('wr.lines') }, h('div', { class: 'wr-stick' }, h('h3', { class: 'label' }, t('wr.lines')), h('div', { class: 'wr-scroll', tabindex: '0', role: 'group', 'aria-label': t('wr.lines') }, listOf(n, true), total > n ? h('p', { class: 'small muted wl-more' }, t('wr.more', { n: total - n })) : null)));
    paper.append(box);
    if (!calm()) box.animate([{ opacity: 0, transform: `translateX(${wide() ? -36 : 0}px)` }, { opacity: 1, transform: 'none' }], { duration: 420, easing: EASE });
  }

  // ---------- headings and points ----------
  const section = (topic) => [...minutes.children].find((s) => s.dataset.topic === topic);
  function heading(topic) {
    let s = section(topic);
    if (!s) { s = h('section', { class: 'topic waiting', 'data-topic': topic }, h('div', { class: 'topic-h', 'data-key': `t:${topic}` }, h('h2', {}, topicLabel(topic) || '—'))); const empty = [...minutes.children].find((x) => !x.querySelector('.block') && !heads.includes(topic)); if (empty) empty.before(s); else minutes.append(s); fresh(s); }
    return s;
  }
  const fresh = (el) => { el.classList.add('fresh'); setTimeout(() => el.classList.remove('fresh'), 900); };
  const settle = (change) => flip(minutes, PLACE, placeKey, change);
  /** Two wordings of one heading ("封面选题", "六月刊封面选题"): the first list comes from a quick look, the second from the draft. */
  const alike = (a, b) => { const x = new Set(words(a.toLowerCase()).filter((w) => w.trim())), y = words(b.toLowerCase()).filter((w) => w.trim()); return y.filter((w) => x.has(w)).length / Math.max(1, Math.min(x.size, y.length)); };
  function setTopics(list) {
    heads = list;
    settle(() => {
      for (const s of [...minutes.children]) if (!list.includes(s.dataset.topic) && !s.querySelector('.block')) { // reworded: the heading stays where it is
        const to = list.filter((x) => !section(x)).map((x) => [alike(s.dataset.topic, x), x]).sort((a, b) => b[0] - a[0])[0];
        if (to?.[0] >= 0.5) { s.dataset.topic = to[1]; const head = s.querySelector('.topic-h'); head.dataset.key = `t:${to[1]}`; head.firstChild.textContent = topicLabel(to[1]); if (!calm()) head.firstChild.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 420 }); }
      }
      for (const s of [...minutes.children]) if (!list.includes(s.dataset.topic) && !s.querySelector('.block')) s.remove();
      for (const x of list) heading(x);
      for (const x of list) minutes.append(section(x)); // the order of the meeting
    });
  }
  const kinds = (s) => { let last = null; for (const b of s.querySelectorAll('.block')) { const k = b.dataset.kind; b.querySelector('.kind-h').textContent = k === last ? '' : kindLabel(k); last = k; } };
  const rank = (k) => { const i = KIND_ORDER.indexOf(k); return i < 0 ? 9 : i; };
  function place(p) {
    const s = heading(p.topic), blocks = [...s.querySelectorAll('.block')].filter((b) => b !== p.el), next = blocks.find((b) => rank(b.dataset.kind) > rank(p.kind));
    if (next) next.before(p.el); else s.append(p.el);
    s.classList.remove('waiting'); kinds(s);
  }
  function tidy() { for (const s of [...minutes.children]) if (s.querySelector('.block')) kinds(s); else if (!heads.includes(s.dataset.topic)) s.remove(); else s.classList.add('waiting'); }
  function setPoint(e) {
    let p = points.get(e.id);
    if (!p) {
      const text = h('p', { class: 'txt rtext' }, masked(e.text)), el = h('div', { class: `block rblock k-${e.kind}`, 'data-pid': e.id, 'data-kind': e.kind }, h('span', { class: 'kind-h' }), h('div', { class: 'rmain' }, text), h('span', { class: 'wr-ok' }));
      p = { ...e, el, p: text }; points.set(e.id, p);
      settle(() => place(p)); fresh(el); return;
    }
    const was = p.text, moves = p.topic !== e.topic || p.kind !== e.kind;
    p.checked = false; p.el.querySelector('.wr-ok').replaceChildren();
    if (moves) { p.el.classList.replace(`k-${p.kind}`, `k-${e.kind}`); p.el.dataset.kind = e.kind; }
    Object.assign(p, { topic: e.topic, kind: e.kind, text: e.text });
    if (moves) settle(() => { place(p); tidy(); });
    if (was !== e.text) correct(p, was);
  }
  function correct(p, was) {
    const parts = calm() ? null : diffWords(was, p.text), at = p.text, gone = /^\s*\[sealed\]\s*$/;
    const settled = () => setTimeout(() => { if (p.text === at && p.el.isConnected) settle(() => p.p.replaceChildren(...masked(p.text, true))); }, 1500);
    if (!calm() && gone.test(p.text) && !gone.test(was)) { // the whole point stays in the room: one seal over the sentence
      p.sealed = true; p.p.replaceChildren(h('span', { class: 'under' }, was), h('span', { class: 'wgap pressed on-top' }, sealMark(), h('span', { class: 'sr' }, t('m.sealed')))); settled(); return;
    }
    if (parts?.some((x, i) => x.k === 'ins' && gone.test(x.s) && parts[i - 1]?.k === 'del' && parts[i - 1].s.length <= 24)) { // words that go under wax are not struck out
      p.sealed = true;
      p.p.replaceChildren(...parts.flatMap((x, i) => { const under = x.k === 'ins' && gone.test(x.s) && parts[i - 1]?.k === 'del', next = parts[i + 1]; return under ? [h('span', { class: 'nm waxed pressing' }, h('span', { class: 'nm-t' }, parts[i - 1].s.trim()), sealMark())] : x.k === 'del' ? (next?.k === 'ins' && gone.test(next.s) ? [] : [h('del', {}, masked(x.s))]) : x.k === 'same' ? masked(x.s, true) : [h('ins', {}, masked(x.s))]; }));
      settled(); return;
    }
    if (!parts) { settle(() => p.p.replaceChildren(...masked(p.text))); if (!calm()) p.p.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 420 }); p.el.classList.add('corrected'); setTimeout(() => p.el.classList.remove('corrected'), 1600); return; }
    settle(() => p.p.replaceChildren(...parts.flatMap((x) => (x.k === 'same' ? masked(x.s) : [h(x.k, {}, masked(x.s))]))));
    setTimeout(() => { if (p.text === at && p.el.isConnected) { settle(() => p.p.replaceChildren(...masked(p.text, p.sealed))); } }, 2400);
  }
  function setGone(pid) {
    const p = points.get(pid); if (!p) return; points.delete(pid);
    p.el.classList.add('leaving'); p.el.removeAttribute('data-pid');
    setTimeout(() => { if (p.el.isConnected) settle(() => { p.el.remove(); tidy(); }); }, calm() ? 0 : 650);
  }
  function setChecked(pid) { const p = points.get(pid); if (!p) return; p.checked = true; p.el.querySelector('.wr-ok').replaceChildren(lineIcon('check'), h('span', { class: 'sr' }, t('wr.ok'))); }
  function setSealed(pid) { const p = points.get(pid); if (!p) return; p.sealed = true; p.el.querySelectorAll('.wgap').forEach((g) => g.classList.add('pressed')); }

  // Most of a long meeting is written below the edge of the screen. Unless somebody is reading, the page follows the pen: to a point
  // that is new or corrected, not more often than every second and a half, and back to the top at the end. One scroll, key or click
  // and it stays where the reader puts it.
  let hands = false, looked = 0, strayed = false; const touched = () => { hands = true; };
  /** → true when the page had to move for it. */
  function look(el, every = 1500) {
    if (hands || calm() || !el?.isConnected || performance.now() - looked < every) return false;
    const r = el.getBoundingClientRect(); if (r.top > 70 && r.bottom < innerHeight - 100) return false;
    looked = performance.now(); strayed = true; scrollTo({ top: Math.max(0, scrollY + r.top - innerHeight * 0.42), behavior: 'smooth' }); return true;
  }
  for (const k of ['wheel', 'touchmove', 'keydown', 'pointerdown']) addEventListener(k, touched, { passive: true, once: true });
  let shown = false;
  async function showSeals() {
    if (shown || hands || calm()) return; shown = true;
    const first = [...points.values()].map((p) => p.el).filter((e) => e.querySelector('.wgap')).map((e) => e.closest('.topic')).sort((a, b) => a.offsetTop - b.offsetTop)[0];
    if (first && look(first, 0)) await wait(P.status === 'processing' ? 620 : 380);
  }
  // Events come in bursts (a whole chunk of the meeting at once). They are set down one by one; the page is never more than a few seconds behind.
  const COST = { point: 190, topics: 420, gone: 60, checked: 45, sealed: 240, names: 0 };
  async function pump() {
    if (pumping) return; pumping = true;
    while (queue.length) {
      if (!root.isConnected) break;
      // the headings of a draft are sent just after its points; they belong on the sheet first
      if (queue[0].what === 'point' && !section(queue[0].topic) && !queue.some((x) => x.what === 'topics')) await wait(80);
      const later = queue[0].what === 'point' && !section(queue[0].topic) ? queue.findIndex((x) => x.what === 'topics') : -1, e = later > 0 ? queue.splice(later, 1)[0] : queue.shift(), behind = queue.reduce((n, x) => n + (COST[x.what] || 0), 0);
      if (e.what === 'names') { names = e.count; if (raw && !moved) wax(); }
      else {
        if ((e.what === 'topics' || e.what === 'point') && !moved) await clearSheet();
        if (e.what === 'sealed') await showSeals();
        if (e.what === 'topics') setTopics(e.topics); else if (e.what === 'point') { const old = points.get(e.id); if (old && old.text !== e.text && look(old.el, 600)) await wait(560); setPoint(e); look(points.get(e.id)?.el); } else if (e.what === 'gone') setGone(e.id); else if (e.what === 'checked') setChecked(e.id); else if (e.what === 'sealed') setSealed(e.id);
      }
      drawNow();
      const limit = P.status === 'processing' ? 4500 : 650, // when the page is ready it is not kept waiting for long; one touch and it is not kept at all
         pace = (COST[e.what] || 0) * Math.min(1, limit / Math.max(1, behind + (COST[e.what] || 0)));
      if (!calm() && pace > 4 && !(hands && P.status !== 'processing')) await wait(pace);
    }
    pumping = false; if (over) finish();
  }

  // ---------- the end: this page becomes the review page ----------
  let finishing = false;
  async function finish() {
    if (finishing || queue.length || pumping || !root.isConnected) return; finishing = true;
    try { sessionStorage.removeItem(`eh.w.${id}`); } catch { /* */ }
    if (points.size && !calm() && !hands) await wait(360); // the last seal is still being pressed
    if (strayed && !hands && root.isConnected) { scrollTo({ top: 0, behavior: 'smooth' }); await wait(420); }
    if (!root.isConnected) return;
    sr.textContent = t('wr.ready');
    const keep = scrollY > 40 ? [...minutes.querySelectorAll(PLACE)].find((e) => e.getBoundingClientRect().top > 70) : null; // they are reading further down: stay there
    const keyOf = (e) => (e.dataset.pid ? sayKey(points.get(e.dataset.pid)?.kind, points.get(e.dataset.pid)?.text || '') : e.dataset.key);
    const settleInto = places(root, PLACE, keyOf), sheetTop = paper.querySelector('.sheet').getBoundingClientRect().top, anchor = keep && { key: keyOf(keep), top: keep.getBoundingClientRect().top };
    await done({
      swapped(page) {
        const seen = new Map(), keyNow = (e) => { if (!seen.has(e)) seen.set(e, e.dataset.block ? sayKey(e.dataset.kind, [...e.querySelectorAll('.rtext > *')].filter((x) => !x.dataset.seal).map((x) => x.textContent).join('') || e.querySelector('.txt')?.textContent || '') : `t:${e.closest('.topic')?.dataset.topic ?? e.querySelector('h2')?.textContent}`); return seen.get(e); };
        const same = anchor && [...page.querySelectorAll(PLACE)].find((e) => keyNow(e) === anchor.key);
        if (same) scrollTo(0, scrollY + same.getBoundingClientRect().top - anchor.top); else if (!anchor) scrollTo(0, 0);
        const sheet = page.querySelector('.sheet'), shift = calm() ? 0 : Math.max(-innerHeight, Math.min(innerHeight, sheetTop - sheet.getBoundingClientRect().top)); // on a phone the notes lie above the sheet and push it down
        settleInto(page, { ms: 760, keyOf: keyNow, shift });
        if (Math.abs(shift) > 1) sheet.animate([{ transform: `translateY(${shift}px)` }, { transform: 'none' }], { duration: 760, easing: EASE });
        if (!calm()) for (const e of page.querySelectorAll('.rv-notes, .rv-front, .legend, .rv-side, .src-btn, .rv-hint, .rv-top .tabs, .rv-title .link, .rflag, .rown')) e.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 520, delay: 380, easing: 'ease-out', fill: 'backwards' });
      },
    });
  }

  function failed() {
    const b = h('div', { class: 'banner warn', id: 'failed', role: 'alert' }, P.error === 'budget' && S.config?.public ? t('e.budget') : t('m.error', { e: P.error === 'interrupted' ? t('m.interrupted') : P.error }));
    if (m.organiser) b.append(' ', h('button', { class: 'btn sm', id: 'retry', type: 'button', onclick: async (e) => { e.target.disabled = true; e.target.textContent = t('m.retrying'); try { await api(`/api/meetings/${id}/retry`, { method: 'POST' }); } catch (x) { b.append(' ', errText(x)); return; } try { sessionStorage.setItem(`eh.w.${id}`, Date.now()); } catch { /* */ } done({ again: true }); } }, t('m.retry')));
    paper.before(b); root.querySelector('.wr-leave').replaceChildren(...(m.organiser ? [t('m.failedKeeps'), ' ', remove()] : []));
    root.dataset.phase = 'error';
  }

  // ---------- the stream ----------
  let es = null;
  function stop() { es?.close(); clearInterval(tick); }
  function connect() {
    es = new EventSource(`/api/meetings/${id}/events`);
    es.onmessage = (ev) => {
      if (!root.isConnected) return stop();
      const p = JSON.parse(ev.data);
      if (p.type === 'peek') { queue.push(p); pump(); return; }
      P = p; drawNow();
      if (p.status === 'processing') return;
      stop();
      if (p.status === 'error') failed(); else { over = true; finish(); }
    };
  }
  drawNow(); drawLines();
  if (m.status === 'processing') connect(); else { stop(); if (m.status === 'error') failed(); }
}
