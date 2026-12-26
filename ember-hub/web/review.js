// Ember Hub · 发出去之前,看一遍。版面就是大家会读到的那一页;封着的地方对组织者是看得见的,并且标了出来。
// 点一条:旁边(窄屏在下面)出现它的原话、为什么请你留意、能做的几件事。每个动作都是一条决定,能一步步撤销。
import { t } from './i18n.js';
import { h } from './dom.js';
import { sealMark } from './marks.js';
import { topicLabel, kindLabel, groupByTopic, KIND_ORDER, isRoomTopic } from './minutes.js';
import { view, api, toast, hush, fmtDate, backLink, errorBanner } from './core.js';
import { loadDraft, review, split, pasted } from './draft.js';
import './use-strings.js';
import { reader, readersOf, peopleTabs, readingOf, turning } from './readas.js';

const reviewParts = (x) => review.reviewParts(x);
const RANK = { high: 0, medium: 1, low: 2 };
const wide = () => matchMedia('(min-width: 1101px)').matches;

// ---------- 提示:规则给的是英文说明和代码,这里换成界面语言的白话 ----------
const tail = (s) => /[:?]\s+(.+?)\.?$/.exec(s)?.[1] || '';
function flagText(f) {
  if (f.code === 'disputed') return t('f.disputed', { x: f.detail });
  if (f.code === 'identifiable') return t(/being away/.test(f.detail) ? 'f.away' : 'f.role');
  if (['name-in-public', 'possible-name', 'number-mismatch', 'name-in-title'].includes(f.code)) return t(`f.${f.code}`, { x: tail(f.detail) });
  const k = `f.${f.code}`; return t(k) === k ? f.detail : t(k);
}
const MASKED = /\[(?:某[^\]]{1,8}|a figure|date|a role|handle|email|phone|contact)\]/i; // 自动遮掉的词,读起来往往不顺
function flagsOf(b) {
  const out = b.flags.filter((f) => !(f.code === 'several-speakers' && f.severity === 'low'));
  const m = MASKED.exec(b.text); if (m) out.push({ code: 'masked-word', severity: 'medium', detail: `: ${m[0]}`, x: m[0] });
  return out;
}
const say = (f) => (f.code === 'masked-word' ? t('f.masked-word', { x: f.x }) : flagText(f));

const wholeSeal = (b) => (b.seals.length === 1 && b.text.trim() === `⟦${b.seals[0].id}⟧` ? b.seals[0] : null); // 整条封着的条目

// ---------- 编辑框里的封条:⟦b3.1⟧ 写成〔封1〕 ----------
function editable(b) {
  const parts = reviewParts(b.text), seals = [...new Set(parts.filter((p) => p.sealId).map((p) => p.sealId))];
  const token = (id) => t('rv.token', { n: seals.indexOf(id) + 1 });
  let shown = '';
  const map = parts.map((p) => { const from = shown.length; shown += p.sealId ? token(p.sealId) : p.text; return { ...p, from, to: shown.length }; });
  return { shown, seals, token,
    raw: (s) => seals.reduce((x, id) => x.split(token(id)).join(`⟦${id}⟧`), s),
    at: (o, end) => { const p = map.find((m) => (end ? o > m.from && o <= m.to : o >= m.from && o < m.to)); return !p ? null : p.sealId ? (end ? p.end : p.start) : p.start + (o - p.from); } };
}
const LATIN = /[A-Za-z0-9\u00c0-\u024f'’]/;
/** 选区收拾一下:去掉两头的空白;拉丁文字不从词中间切开。 */
export function tidy(text, start, end) {
  while (start < end && /\s/.test(text[start])) start++;
  while (end > start && /\s/.test(text[end - 1])) end--;
  if (start >= end) return null;
  while (start > 0 && LATIN.test(text[start]) && LATIN.test(text[start - 1])) start--;
  while (end < text.length && LATIN.test(text[end - 1]) && LATIN.test(text[end])) end++;
  return { start, end };
}
/** 同样的字在别的条目里还公开着:给出能一次封起来的决定(从后往前,偏移不会错位)。 */
export function elsewhere(blocks, words) {
  const w = words.trim(); if (w.length < 2) return [];
  const out = [];
  for (const b of blocks) for (const p of reviewParts(b.text).reverse()) {
    if (p.sealId) continue;
    for (let i = p.text.lastIndexOf(w); i >= 0; i = i ? p.text.lastIndexOf(w, i - 1) : -1) {
      if ((LATIN.test(w[0]) && LATIN.test(p.text[i - 1] || ' ')) || (LATIN.test(w.at(-1)) && LATIN.test(p.text[i + w.length] || ' '))) continue;
      out.push({ type: 'seal', blockId: b.id, start: p.start + i, end: p.start + i + w.length });
    }
  }
  return out;
}

export async function screenReview(id, m, { go, swapped = null }) { // swapped: the writing page is still there and becomes this one
  if (!swapped) view.replaceChildren(h('p', { class: 'muted' }, t('rv.opening')));
  let D;
  try { D = await loadDraft(id, m); } catch (e) { view.replaceChildren(h('div', { class: 'narrow' }, backLink('/library', t('nav.library')), h('h1', {}, m.title), h('div', { class: 'banner warn', role: 'alert' }, t(e.code ? 'err.generic' : 'rv.cannotOpen', { e: e.message })))); return; }
  const asked = /[#&]as=(\w+)/.exec(location.hash)?.[1];
  let R = D.build(), cur = null, mode = asked ? 'read' : 'review', as = asked || 'out', panelMode = 'view', note = null, context = false;
  const again = !!D.published;

  const paper = h('div', { class: 'rv-paper' });
  const tabs = h('fieldset', { class: 'tabs' }, h('legend', { class: 'sr' }, t('rv.tabs')), h('div', { class: 'tabs-in' }, [['review', 'rv.tab.review'], ['read', 'rv.tab.read']].map(([k, l]) => h('label', { class: 'tab', 'data-mode': k },
    h('input', { type: 'radio', name: 'rvmode', value: k, checked: k === mode, onchange: (e) => { if (busy()) { e.target.checked = false; tabs.querySelector(`[value=${mode}]`).checked = true; return; } mode = k; hideBar(); if (k === 'read') scrollTo(0, Math.min(scrollY, paper.getBoundingClientRect().top + scrollY - 20)); draw(); } }), h('span', {}, t(l))))));

  // ---------- 底栏 ----------
  const undoBtn = h('button', { class: 'btn', id: 'undo', type: 'button', onclick: () => undo() }, t('rv.undo'));
  const redoBtn = h('button', { class: 'btn ghost', id: 'redo', type: 'button', onclick: () => { const w = D.again(); if (w) after(t('rv.redone')); } }, t('rv.redo'));
  const saved = h('span', { class: 'small muted', id: 'saved', role: 'status' });
  const next = h('a', { class: 'btn primary', id: 'to-share', href: `/m/${id}/share`, 'data-link': '', onclick: (e) => { if (busy()) { e.preventDefault(); e.stopPropagation(); } } }, t(again ? 'rv.nextAgain' : 'rv.next'));
  const bar = h('div', { class: 'composer rv-bar' }, h('div', { class: 'composer-in' }, undoBtn, redoBtn, saved, h('div', { class: 'spacer' }), next));
  D.onstate = (s) => { saved.textContent = D.steps.length || s !== 'saved' ? t(`rv.state.${s}`) : ''; saved.classList.toggle('err-text', s === 'failed' || s === 'conflict'); };
  function drawBar() { undoBtn.disabled = !D.steps.length; undoBtn.title = D.steps.length ? t('rv.undoWhat', { x: t(`rv.did.${D.steps.at(-1).what}`) }) : ''; redoBtn.hidden = !D.redo.length; D.onstate(D.state); }

  // ---------- 动作 ----------
  const block = (bid) => R.blocks.find((b) => b.id === bid);
  function after(msg, { undoable = false } = {}) {
    R = D.build(); panelMode = 'view'; hideBar(); draw();
    if (msg) toast(msg, undoable ? { label: t('rv.undo'), action: () => undo() } : {});
  }
  function act(what, decisions, { say: msg = t(`rv.done.${what}`), then } = {}) {
    try { D.push(what, decisions); } catch (e) { if (!(e instanceof review.ReviewError)) throw e; toast(t(`rv.err.${e.code}`) === `rv.err.${e.code}` ? t('err.generic', { e: e.code }) : t(`rv.err.${e.code}`)); return false; }
    note = null; then?.();
    after(msg, { undoable: true });
    return true;
  }
  function undo() { if (busy()) return; const w = D.undo(); if (!w) return; note = null; hush(); after(t('rv.undone', { x: t(`rv.did.${w}`) })); }
  function sealRange(bid, start, end) {
    const b = block(bid), r = tidy(b.text, start, end); if (!r) return false;
    const parts = reviewParts(b.text.slice(r.start, r.end)), words = parts.map((p) => (p.sealId ? '' : p.text)).join('');
    const plainOnly = parts.length === 1 && !parts[0].sealId;
    cur = bid;
    return act('seal', [{ type: 'seal', blockId: bid, ...r }], { then: () => { if (plainOnly) { const more = elsewhere(D.build().blocks, words); if (more.length) note = { bid, words, n: more.length }; } } });
  }

  // ---------- 选中文字就能封 ----------
  let picked = null, hideT = 0;
  const selBtn = h('button', { class: 'btn primary', id: 'seal-selection', type: 'button' }, sealMark(), h('span', {}, t('rv.sealSel')));
  const selbar = h('div', { class: 'selbar', id: 'selbar', hidden: true }, selBtn);
  selBtn.addEventListener('pointerdown', (e) => e.preventDefault()); // 不让浏览器先把选区清掉
  selBtn.addEventListener('click', () => { const p = picked; if (!p || busy()) return; getSelection().removeAllRanges(); hideBar(); if (p.many) toast(t('rv.oneAtATime')); else sealRange(p.bid, p.start, p.end); });
  function hideBar() { picked = null; selbar.hidden = true; }
  function onSelect() {
    if (!paper.isConnected) { document.removeEventListener('selectionchange', onSelect); document.removeEventListener('keydown', onKey); return; }
    if (mode !== 'review') return;
    const s = getSelection(), r = s.rangeCount && !s.isCollapsed ? s.getRangeAt(0) : null;
    clearTimeout(hideT);
    if (!r || !paper.contains(r.commonAncestorContainer)) { hideT = setTimeout(hideBar, 250); return; }
    const hit = [...paper.querySelectorAll('.rtext')].filter((p) => r.intersectsNode(p)).map((p) => ({ p, range: offsets(p, r) })).filter((x) => x.range);
    if (!hit.length) { hideT = setTimeout(hideBar, 250); return; }
    picked = hit.length > 1 ? { many: true } : { bid: hit[0].p.dataset.for, ...hit[0].range };
    selbar.hidden = false;
    const box = r.getBoundingClientRect(), w = selbar.offsetWidth;
    if (matchMedia('(pointer: coarse)').matches) selbar.style.cssText = ''; // 触屏:系统菜单在选区旁边,我们的按钮放在底栏上面
    else selbar.style.cssText = `left:${Math.max(12, Math.min(innerWidth - w - 12, box.left + box.width / 2 - w / 2))}px;top:${box.top > 110 ? box.top - selbar.offsetHeight - 8 : box.bottom + 8}px;bottom:auto`;
  }
  function offsets(p, r) {
    let a = Infinity, z = -1;
    for (const el of p.querySelectorAll('[data-s]')) {
      if (!r.intersectsNode(el)) continue;
      const s = +el.dataset.s, e = +el.dataset.e;
      if (el.dataset.seal) { a = Math.min(a, s); z = Math.max(z, e); continue; }
      const n = el.firstChild, from = r.startContainer === n ? r.startOffset : 0, to = r.endContainer === n ? r.endOffset : n.length;
      if (to > from) { a = Math.min(a, s + from); z = Math.max(z, s + to); }
    }
    return z > a ? { start: a, end: z } : null;
  }
  document.addEventListener('selectionchange', onSelect);

  // ---------- 键盘 ----------
  function onKey(e) {
    if (!paper.isConnected) return;
    const typing = /^(TEXTAREA|INPUT|SELECT)$/.test(e.target.tagName) && e.target.type !== 'radio';
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing && !document.querySelector('dialog[open]')) { e.preventDefault(); if (e.shiftKey) redoBtn.hidden || redoBtn.click(); else undo(); return; }
    if (e.key === 'Escape' && cur && !typing && panelMode === 'view') { const b = cur; select(null); paper.querySelector(`[data-open="${b}"]`)?.focus(); return; }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && e.target.matches?.('.src-btn')) {
      const all = [...paper.querySelectorAll('.src-btn')], to = all[all.indexOf(e.target) + (e.key === 'ArrowDown' ? 1 : -1)];
      if (to) { e.preventDefault(); select(to.dataset.open); to.focus({ preventScroll: true }); to.closest('.rblock').scrollIntoView({ block: 'nearest' }); }
    }
  }
  document.addEventListener('keydown', onKey);

  // ---------- 一条的旁注 ----------
  function lineIndexes(ev) { let from = 0; return ev.map((l) => { let i = D.source.lines.findIndex((x, k) => k >= from && x.speaker === l.speaker && x.text === l.text); if (i < 0) i = D.source.lines.findIndex((x) => x.speaker === l.speaker && x.text === l.text); from = i + 1; return i; }); }
  function quotes(b) {
    if (!D.source.lines?.length) return h('p', { class: 'small muted' }, t('rv.noLines'));
    if (!b.evidence.length) return h('p', { class: 'small err-text' }, t('rv.noEvidence'));
    const hit = new Set(lineIndexes(b.evidence)), show = new Set(hit);
    if (context) for (const i of hit) for (let k = i - 1; k <= i + 3; k++) if (k >= 0 && k < D.source.lines.length) show.add(k);
    const idx = [...show].sort((a, z) => a - z);
    return h('div', {}, h('ul', { class: 'quotes', id: 'quotes' }, idx.map((i, k) => [k && idx[k - 1] !== i - 1 ? h('li', { class: 'gap', 'aria-hidden': 'true' }, '···') : null,
      h('li', { class: hit.has(i) ? 'hit' : 'near' }, D.source.lines[i].speaker ? h('b', {}, D.source.lines[i].speaker) : null, h('span', {}, D.source.lines[i].text))])),
    h('button', { class: 'link small', type: 'button', id: 'context', 'aria-expanded': String(context), onclick: () => { context = !context; repanel('#context'); } }, t(context ? 'rv.contextLess' : 'rv.context')));
  }
  function sealsOf(b) {
    if (!b.seals.length) return null;
    return h('div', { class: 'rv-seals' }, h('h3', { class: 'label' }, t('rv.sealedHere')), b.seals.map((s) => h('div', { class: 'rv-seal', 'data-sealrow': s.id },
      h('p', {}, sealMark(), ' ', s.plaintext),
      h('p', { class: 'small muted' }, t(`r.${s.category}`) === `r.${s.category}` ? t('r.other') : t(`r.${s.category}`), s.confidence === 'low' ? ` ${t('r.keyword')}` : ''),
      h('button', { class: 'btn sm', type: 'button', 'data-unseal': s.id, onclick: () => act('unseal', (s.category === 'party' ? R.blocks.flatMap((x) => x.seals).filter((x) => x.category === 'party' && x.plaintext === s.plaintext) : [s]).map((x) => ({ type: 'unseal', sealId: x.id }))) }, t('rv.unseal')))));
  }
  function panel(b) {
    const flags = flagsOf(b).filter((f) => f.code !== 'keyword-seal'), whole = !!wholeSeal(b);
    const box = h('div', { class: 'rv-side', id: `side-${b.id}`, role: 'region', 'aria-label': t('rv.sideOf') });
    if (panelMode !== 'view') { box.append(editor(b, panelMode)); return box; }
    if (note?.bid === b.id) box.append(h('div', { class: 'banner rv-note', id: 'elsewhere' }, h('p', {}, t('rv.elsewhere', { x: note.words, n: note.n })),
      h('button', { class: 'btn sm', type: 'button', id: 'seal-elsewhere', onclick: () => act('seal', elsewhere(R.blocks, note.words), { say: t('rv.done.elsewhere') }) }, t('rv.elsewhereDo'))));
    if (flags.length) box.append(h('ul', { class: 'rv-flags' }, flags.map((f) => h('li', { 'data-flag': f.code }, say(f)))));
    box.append(h('h3', { class: 'label' }, t(R.basis === 'minutes' ? 'mi.orig' : 'rv.lines')), quotes(b));
    const s = sealsOf(b); if (s) box.append(s);
    const o = ownersOf(b); if (o) box.append(o);
    if (isRoomTopic(b.topic) && !whole) { // 从「会内事项」里公开出来的一条:标题不再合适,让它回到该去的议题
      const sel = h('select', { class: 'input', id: 'move-to', onchange: () => act('topic', [{ type: 'edit', blockId: b.id, topic: sel.value }]) }, h('option', { value: '' }, t('rv.movePick')), [...new Set(R.blocks.map((x) => x.topic))].filter((x) => !isRoomTopic(x)).map((x) => h('option', { value: x }, x)));
      box.append(h('div', {}, h('label', { class: 'field', for: 'move-to' }, t('rv.move')), sel));
    }
    box.append(h('div', { class: 'rv-acts' },
      h('button', { class: 'btn sm', type: 'button', 'data-act': 'edit', onclick: () => { panelMode = 'edit'; repanel('textarea'); } }, t('rv.edit')),
      whole ? null : h('button', { class: 'btn sm', type: 'button', 'data-act': 'pick', onclick: () => { panelMode = 'pick'; repanel('textarea'); } }, t('rv.pick')),
      whole ? null : h('button', { class: 'btn sm', type: 'button', 'data-act': 'sealBlock', onclick: () => act('sealBlock', [{ type: 'sealBlock', blockId: b.id }]) }, t('rv.sealBlock')),
      topButton(b),
      h('button', { class: 'btn sm', type: 'button', 'data-act': 'drop', onclick: () => drop(b) }, t('rv.drop'))));
    return box;
  }
  // ---------- 归谁做:只有待办和决定可以写人 ----------
  function ownersOf(b) {
    if (!['todo', 'decision'].includes(b.kind) || !b.owners) return null;
    const on = R.showOwners !== false, have = b.owners, others = have.filter((o) => o.label === null), people = D.source.speakers;
    const set = (list) => act('owners', [{ type: 'owners', blockId: b.id, owners: list.map((o) => (o.label === null ? { name: o.name } : { label: o.label })) }]);
    const chip = (o, sel) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(sel), 'data-owner-chip': o.name, onclick: () => set(sel ? have.filter((x) => x.name !== o.name) : [...have, o]) }, o.name);
    const input = h('input', { class: 'input', id: 'owner-name', placeholder: t('ow.other'), 'aria-label': t('ow.other'), maxlength: 60, autocomplete: 'off', onkeydown: (e) => { if (e.key === 'Enter' && !e.isComposing && input.value.trim()) set([...have, { label: null, name: input.value.trim() }]); } });
    return h('div', { class: 'rv-owners', id: 'owners' }, h('h3', { class: 'label' }, t('ow.h')), !on ? null : [h('div', { class: 'chips' }, people.map((n) => chip({ label: n, name: n }, have.some((x) => x.name === n))), others.map((o) => chip(o, true)), input),
      h('p', { class: 'small muted' }, t(have.length ? 'ow.who' : 'ow.nobody'))],
    h('label', { class: 'small ow-switch' }, h('input', { type: 'checkbox', id: 'show-owners', checked: on, onchange: (e) => act('showOwners', [{ type: 'showOwners', on: e.target.checked }]) }), t('ow.show')));
  }
  // ---------- 开头几条:每个人打开链接,最先看到的 ----------
  function topButton(b) {
    if (!R.highlights) return null;
    const at = R.highlights.includes(b.id), full = R.highlights.length >= 3;
    if (wholeSeal(b)) return null;
    return h('button', { class: 'btn sm', type: 'button', 'data-act': 'top', 'aria-pressed': String(at), onclick: () => { if (!at && full) return toast(t('tp.full')); act(at ? 'untop' : 'top', [{ type: 'highlights', ids: at ? R.highlights.filter((x) => x !== b.id) : [...R.highlights, b.id] }]); } }, t(at ? 'tp.off' : 'tp.on'));
  }
  function topList() {
    if (!R.highlights) return null;
    const list = R.highlights.map(block).filter(Boolean), say = (b) => reviewParts(b.text).map((p) => (p.sealId ? sealMark() : p.text));
    const move = (i, d) => { const ids = [...R.highlights]; [ids[i], ids[i + d]] = [ids[i + d], ids[i]]; act('untop', [{ type: 'highlights', ids }], { say: t('tp.moved') }); };
    return h('section', { class: 'front rv-front', id: 'rv-front' }, h('h2', { class: 'fr-h' }, t('tp.h')), list.length ? h('ol', {}, list.map((b, i) => h('li', { 'data-top': b.id }, h('button', { class: 'link', type: 'button', onclick: () => { select(b.id); const el = paper.querySelector(`[data-block="${b.id}"]`); el.scrollIntoView({ block: 'center' }); el.querySelector('.src-btn').focus({ preventScroll: true }); } }, say(b)),
      h('span', { class: 'rv-fa' }, i ? h('button', { class: 'link small quiet', type: 'button', 'aria-label': t('tp.upSr', { n: i + 1 }), onclick: () => move(i, -1) }, t('tp.up')) : null, h('button', { class: 'link small quiet', type: 'button', 'aria-label': t('tp.offSr', { n: i + 1 }), onclick: () => act('untop', [{ type: 'highlights', ids: R.highlights.filter((x) => x !== b.id) }]) }, t('tp.offShort')))))) : h('p', { class: 'small muted' }, t('tp.none')));
  }
  function drop(b) {
    const order = R.blocks.map((x) => x.id), i = order.indexOf(b.id);
    act('drop', [{ type: 'drop', blockId: b.id }], { then: () => { cur = null; focusNext = order[i + 1] || order[i - 1] || null; } });
  }
  // 改文字 / 只选不改(键盘和触屏都能在这里选中要封的字)
  function editor(b, kind) {
    const hidden = wholeSeal(b), E = hidden ? { shown: hidden.plaintext, seals: [], raw: (s) => s, token: () => '' } : editable(b), pick = kind === 'pick', err = h('div', { class: 'rv-err', role: 'alert' });
    const ta = h('textarea', { class: 'input rv-ta', id: 'edit-text', 'aria-label': t(pick ? 'rv.pickLabel' : 'rv.editLabel'), rows: 5, inputmode: pick ? 'none' : null, 'data-pick': pick }); ta.defaultValue = E.shown;
    const close = () => { panelMode = 'view'; repanel('[data-act]'); };
    const lost = h('p', { class: 'small err-text', hidden: true });
    // 只选不改。不能用 readonly:Chrome 里只读的框没有光标,方向键选不了字
    if (pick) { ta.addEventListener('beforeinput', (e) => e.preventDefault()); ta.addEventListener('input', () => { ta.value = E.shown; }); }
    else ta.oninput = () => { const gone = E.seals.filter((s) => !ta.value.includes(E.token(s))); lost.hidden = !gone.length; lost.textContent = t('rv.lostSeal', { x: gone.map(E.token).join(' ') }); };
    const save = (extra = []) => {
      let text = E.raw(ta.value).trim();
      if (hidden) { // 整条封着的:同一步里打开、改、再封上,中间哪一版都不会公开
        if (text === hidden.plaintext.trim()) return close();
        const flat = text.replace(/[\u0000-\u001f\u007f]+/g, ' ');
        try { D.push('edit', [...extra, { type: 'unseal', sealId: hidden.id }, { type: 'edit', blockId: b.id, text: flat }, { type: 'seal', blockId: b.id, start: 0, end: flat.length }]); note = null; after(t('rv.done.edit'), { undoable: true }); }
        catch (e) { if (!(e instanceof review.ReviewError)) throw e; err.replaceChildren(h('p', { class: 'small err-text' }, t(e.code === 'exposes_sealed' ? 'rv.err.sealedElsewhere' : 'rv.err.bad_text'))); }
        return;
      }
      if (extra.length) for (const x of extra) { const s = b.seals.find((y) => y.id === x.sealId); if (s) text = text.split(`⟦${s.id}⟧`).join(s.plaintext); }
      if (!extra.length && text === b.text) return close();
      try { D.push('edit', [...extra, { type: 'edit', blockId: b.id, text }]); note = null; after(t('rv.done.edit'), { undoable: true }); }
      catch (e) {
        if (!(e instanceof review.ReviewError)) throw e;
        if (e.code === 'exposes_sealed') {
          const secret = R.blocks.flatMap((x) => x.seals).find((s) => s.id === e.sealId);
          err.replaceChildren(h('div', { class: 'banner warn', id: 'exposes' }, h('p', {}, h('b', {}, t('rv.exposesT')), ' ', t('rv.exposes')), h('blockquote', {}, secret?.plaintext || ''),
            h('p', { class: 'small' }, t('rv.exposesHow')), h('button', { class: 'btn sm', type: 'button', id: 'exposes-unseal', onclick: () => save([...extra, { type: 'unseal', sealId: e.sealId }]) }, t('rv.exposesUnseal'))));
        } else err.replaceChildren(h('p', { class: 'small err-text' }, t(`rv.err.${e.code}`) === `rv.err.${e.code}` ? t('err.generic', { e: e.code }) : t(`rv.err.${e.code}`)));
        err.scrollIntoView({ block: 'center' });
      }
    };
    const seal = () => {
      const a = E.at(ta.selectionStart, false), z = E.at(ta.selectionEnd, true);
      if (a == null || z == null || z <= a || !sealRange(b.id, a, z)) err.replaceChildren(h('p', { class: 'small err-text' }, t('rv.pickFirst')));
    };
    ta.onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); (pick ? seal : save)(); } };
    return h('div', { class: 'rv-edit' }, h('h3', { class: 'label' }, t(pick ? 'rv.pickLabel' : 'rv.editLabel')), ta,
      h('p', { class: 'small muted' }, t(pick ? 'rv.pickHow' : hidden ? 'rv.editHowSealed' : 'rv.editHow')),
      E.seals.length ? h('ul', { class: 'small rv-tokens' }, E.seals.map((s) => h('li', {}, h('b', {}, E.token(s)), ' ', b.seals.find((x) => x.id === s)?.plaintext)), pick ? null : h('li', { class: 'muted' }, t('rv.tokenHow'))) : null, lost, err,
      h('div', { class: 'row' }, h('button', { class: 'btn primary sm', type: 'button', id: pick ? 'pick-seal' : 'edit-save', onclick: () => (pick ? seal() : save()) }, t(pick ? 'rv.sealSel' : 'rv.save')), h('button', { class: 'btn ghost sm', type: 'button', onclick: close }, t('common.cancel'))));
  }

  // ---------- 画 ----------
  let focusNext = null;
  /** 正改到一半:别的动作先等等,免得把刚写的字弄丢。 */
  function busy() {
    const ta = paper.querySelector('#edit-text');
    if (!ta || 'pick' in ta.dataset || ta.value === ta.defaultValue) return false;
    toast(t('rv.unsaved')); ta.focus(); return true;
  }
  function select(bid) { if ((cur === bid && panelMode === 'view') || busy()) return; cur = bid; panelMode = 'view'; context = false; if (note && note.bid !== bid) note = null; repanel(); }
  function repanel(focus) {
    paper.querySelectorAll('.rv-side').forEach((x) => x.remove());
    for (const el of paper.querySelectorAll('.rblock')) { const on = el.dataset.block === cur; el.classList.toggle('on', on); el.querySelector('.src-btn').setAttribute('aria-expanded', String(on)); if (on) { const p = panel(block(cur)); el.append(p); if (focus) p.querySelector(focus)?.focus({ preventScroll: true }); } }
    paper.querySelector('.rv-hint')?.toggleAttribute('hidden', !!cur);
    fit();
  }
  /** 旁注悬在纸外面:最后几条的旁注比纸长时,把纸撑开,别盖住下面的东西。 */
  function fit() { const s = paper.querySelector('.rv-side'), a = paper.querySelector('.sheet'); if (!a) return; paper.style.minHeight = ''; if (s && wide()) { const n = paper.querySelector('.rv-notes'), over = n ? Math.ceil(n.getBoundingClientRect().bottom + 26 - s.parentNode.getBoundingClientRect().top) : 0; s.style.top = over > 0 ? `${over}px` : ''; s.parentNode.classList.toggle('low', over > 40); const need = s.getBoundingClientRect().bottom - paper.getBoundingClientRect().top; if (need > paper.offsetHeight) paper.style.minHeight = `${Math.ceil(need)}px`; } }
  function point(b, prevKind) {
    const heads = flagsOf(b).filter((f) => f.severity !== 'low').sort((x, y) => RANK[x.severity] - RANK[y.severity]);
    const whole = !!wholeSeal(b);
    return h('div', { class: `block rblock k-${b.kind}${whole ? ' whole' : ''}`, 'data-block': b.id, 'data-kind': b.kind },
      prevKind === b.kind ? h('span', { class: 'kind-h', 'aria-hidden': 'true' }) : h('span', { class: 'kind-h' }, kindLabel(b.kind)),
      h('div', { class: 'rmain' },
        h('p', { class: 'txt rtext', 'data-for': b.id }, reviewParts(b.text).map((p) => (!p.sealId ? h('span', { 'data-s': p.start, 'data-e': p.end }, p.text)
          : h('mark', { class: 'rseal', 'data-s': p.start, 'data-e': p.end, 'data-seal': p.sealId, title: t('rv.sealTip') }, h('span', { class: 'lead-in' }, sealMark(), h('span', { class: 'sr' }, t('rv.sealSr'))), h('span', { class: 'ink' }, b.seals.find((s) => s.id === p.sealId)?.plaintext || ''))))),
        b.owners?.length && R.showOwners !== false ? h('p', { class: 'rown', 'data-rown': '' }, t('ow.is', { x: b.owners.map((o) => o.name).join(t('list.sep')) }))
          : b.kind === 'todo' && b.owners && R.showOwners !== false ? h('button', { class: 'rown rown-add', type: 'button', 'data-pick-owner': b.id, onclick: (e) => { e.stopPropagation(); select(b.id); paper.querySelector('#owners .chip')?.focus({ preventScroll: true }); paper.querySelector('#owners')?.scrollIntoView({ block: 'nearest' }); } }, t('ow.add')) : null,
        heads.length ? h('p', { class: 'rflag', 'data-sev': heads[0].severity }, say(heads[0])) : null,
        b.edited ? h('p', { class: 'small muted redited' }, t('rv.edited')) : null),
      h('button', { class: 'src-btn', type: 'button', 'data-open': b.id, 'aria-expanded': 'false', 'aria-label': t('rv.openSr', { n: b.evidence.length }), onclick: (e) => { e.stopPropagation(); select(cur === b.id ? null : b.id); } }, t('rv.open')));
  }
  function firstLook() {
    const list = [...R.flags.map((f) => ({ f, title: true })), ...R.blocks.flatMap((b) => { if (b.remark) return []; const f = flagsOf(b).filter((x) => x.severity !== 'low').sort((x, y) => RANK[x.severity] - RANK[y.severity])[0]; return f ? [{ f, b }] : []; })]
      .sort((x, y) => RANK[x.f.severity] - RANK[y.f.severity]);
    if (!list.length) return null;
    const label = (b) => { const s = reviewParts(b.text).map((p) => (p.sealId ? b.seals.find((x) => x.id === p.sealId)?.plaintext || '' : p.text)).join(''); return s; };
    const row = ({ f, b, title }) => h('li', {}, h('button', { class: 'link', type: 'button', 'data-look': b?.id || 'title', onclick: () => { if (title) return editTitle(); select(b.id); const el = paper.querySelector(`[data-block="${b.id}"]`); el.scrollIntoView({ block: 'center' }); el.querySelector('.src-btn').focus({ preventScroll: true }); } }, title ? t('rv.theTitle') : label(b)), h('span', { class: 'muted' }, say(f)));
    const more = list.slice(3);
    return h('section', { class: 'rv-look', id: 'look' }, h('h2', { class: 'label' }, t(list.length > 1 ? 'rv.look' : 'rv.look1', { n: list.length })), h('ol', {}, list.slice(0, 3).map(row)), more.length ? h('details', {}, h('summary', { class: 'small' }, t('rv.lookMore', { n: more.length })), h('ol', {}, more.map(row))) : null);
  }
  function editTitle() {
    const input = h('input', { class: 'input', id: 'title-input', value: m.title, maxlength: 120 }), err = h('p', { class: 'small err-text', role: 'alert' });
    const save = async () => { const v = input.value.trim(); if (!v) return input.focus(); try { m.title = (await api(`/api/meetings/${id}`, { method: 'PATCH', body: { title: v } })).title; dlg.close(); after(t('rv.done.title')); } catch (e) { err.textContent = t('err.generic', { e: e.message }); } };
    input.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) save(); };
    ask(t('rv.titleEdit'), h('p', { class: 'small muted' }, t('rv.titleHow')), input, err, save);
  }
  function editTopic(g) {
    const input = h('input', { class: 'input', id: 'topic-input', value: g.topic, maxlength: 200 }), err = h('p', { class: 'small err-text', role: 'alert' });
    const save = () => {
      const v = input.value.trim(); if (!v || v === g.topic) return dlg.close();
      try { D.push('topic', g.blocks.map((b) => ({ type: 'edit', blockId: b.id, topic: v }))); dlg.close(); after(t('rv.done.topic'), { undoable: true }); }
      catch (e) { if (!(e instanceof review.ReviewError)) throw e; err.textContent = t(e.code === 'exposes_sealed' ? 'rv.topicExposes' : 'rv.err.bad_text'); }
    };
    input.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) save(); };
    ask(t('rv.topicEdit'), null, input, err, save);
  }
  let dlg = null;
  function ask(title, lead, input, err, save) {
    dlg = h('dialog', { class: 'id-dlg', 'aria-label': title }, h('h2', {}, title), lead, input, err, h('div', { class: 'row', style: 'margin-top:14px' }, h('button', { class: 'btn primary', type: 'button', id: 'dlg-save', onclick: save }, t('rv.save')), h('button', { class: 'btn ghost', type: 'button', onclick: () => dlg.close() }, t('common.cancel'))));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal(); input.select();
  }
  /** Nobody has said yet whether this was one meeting: the question, with the lines around the place. */
  let asking = null; const above = h('div', { class: 'rv-above' });
  const splitAsk = () => (m.splitOpen ? (asking ||= split.askAgain({ id, D, m, go, atOnce: true, onone: async () => { await split.oneMeeting(id, m); draw(); } })) : null);
  const readings = reader(D, m); let turn = 0;
  /** 换个人来读:真的封一遍,再用那个人的钥匙打开。纸不动,只有不一样的地方在动。 */
  async function drawReading(head) {
    const my = ++turn, list = readersOf(D), r = list.find((x) => x.key === as) || list[0], first = !paper.querySelector('.ra-sheet'); as = r.key;
    const y = scrollY;
    if (first) paper.replaceChildren(h('article', { class: 'sheet', 'aria-busy': 'true' }, head(), h('div', { class: 'sheet-body' }, h('p', { class: 'muted', role: 'status' }, t('ra.sealing')))), peopleTabs(list, as, pickReader));
    else paper.querySelector('.ra-sheet').setAttribute('aria-busy', 'true');
    let got; try { got = await readings.openAs(r); } catch (e) { if (my === turn && mode === 'read') paper.querySelector('.sheet-body').replaceChildren(errorBanner(e)); return; }
    const ch = await D.changes(), state = ch.first ? 'ra.unsent' : ch.any ? 'ra.changed' : '';
    if (my !== turn || mode !== 'read' || !paper.isConnected) return;
    const settle = turning(paper), had = document.activeElement?.closest?.('.ra-tab');
    paper.querySelector('.sheet').replaceWith(readingOf({ R: got, r, head: head(), first, state }));
    if (had) paper.querySelector(`.ra-tab[data-as="${as}"] input`)?.focus({ preventScroll: true });
    scrollTo(0, y); settle();
  }
  const pickReader = (k) => { as = k; draw(); };
  function draw() {
    const y = scrollY, had = document.activeElement?.closest?.('.rblock')?.dataset.block || (document.activeElement === undoBtn ? 'undo' : null);
    const out = mode === 'read';
    if (cur && !block(cur)) cur = null;
    if (tabs.querySelector(`[value=${mode}]`)) tabs.querySelector(`[value=${mode}]`).checked = true;
    const head = () => h('header', { class: 'sheet-h' }, h('div', { class: 'rv-title' }, h('h1', { id: 'mtitle' }, m.title), out ? null : h('button', { class: 'link small', type: 'button', id: 'edit-title', onclick: editTitle }, t('rv.titleEdit'))), h('span', { class: 'sheet-date' }, fmtDate(m.date)));
    paper.classList.toggle('previewing', out);
    if (out) { drawBar(); paper.style.minHeight = ''; drawReading(head); return; }
    turn++; above.replaceChildren(...[split.pairStrip(m, '/edit'), splitAsk()].filter(Boolean));
    const notes = h('div', { class: 'rv-notes', id: 'rv-notes' }, R.basis === 'minutes' ? pasted.reviewNote({ R, act: (d) => act('remarks', d), select: (b) => { select(b); paper.querySelector(`[data-block="${b}"]`)?.scrollIntoView({ block: 'center' }); } }) : h('div', { class: 'rv-warn', id: 'rv-warn' }, h('p', { class: 'who-line' }, t('rv.warn')), h('p', { class: 'aside' }, t('rv.warnHow'))), D.source.lines?.length ? null : h('p', { class: 'aside' }, t('rv.noLinesNote')), firstLook());
    const body = [topList(),
        h('p', { class: 'legend' }, h('span', { class: 'key' }, h('mark', { class: 'rseal' }, sealMark(), h('span', { class: 'ink' }, t('rv.key'))))),
        h('div', { class: 'minutes', id: 'review' }, groupByTopic({ blocks: R.blocks }).map((g) => {
          const kinds = KIND_ORDER.concat([...new Set(g.blocks.map((b) => b.kind))].filter((k) => !KIND_ORDER.includes(k))), bs = kinds.flatMap((k) => g.blocks.filter((b) => b.kind === k));
          return h('section', { class: 'topic', 'data-topic': g.topic }, h('div', { class: 'topic-h' }, h('h2', {}, topicLabel(g.topic) || '—'), isRoomTopic(g.topic) ? null : h('button', { class: 'link small topic-edit', type: 'button', 'aria-label': t('rv.topicEditSr', { x: g.topic }), onclick: () => editTopic(g) }, t('rv.topicEdit'))),
            bs.map((b, i) => point(b, bs[i - 1]?.kind)));
        }), R.blocks.length ? null : h('p', { class: 'muted' }, t('rv.empty')))];
    paper.replaceChildren(notes, h('article', { class: 'sheet' }, head(), h('div', { class: 'sheet-body' }, body.filter(Boolean))), h('p', { class: 'rv-hint small muted' }, t('rv.hint')));
    drawBar();
    repanel();
    const f = focusNext || had; focusNext = null;
    if (f && f !== 'undo') paper.querySelector(`[data-open="${f}"]`)?.focus({ preventScroll: true });
    scrollTo(0, y);
  }
  paper.addEventListener('click', (e) => {
    if (mode !== 'review' || !getSelection().isCollapsed || e.target.closest('.rv-side, button, a')) return;
    const b = e.target.closest('.rblock'); if (b) select(b.dataset.block);
  });

  const page = h('div', { class: 'rv' }, backLink(again ? `/m/${id}` : '/library', again ? m.title : t('nav.library')),
    above, h('div', { class: 'rv-top' }, h('div', {}, h('h2', { class: 'rv-h' }, t(again ? 'rv.hAgain' : 'rv.h')), h('p', { class: 'muted' }, t(again ? 'rv.leadAgain' : 'rv.lead'))), tabs),
    paper, h('p', { class: 'small rv-del' }, deleteButton(m, go)));
  view.replaceChildren(page, selbar, bar);
  if (wide() && R.blocks.length) cur = groupByTopic({ blocks: R.blocks })[0].blocks.sort((a, z) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(z.kind))[0].id;
  draw(); swapped?.(page);
}

export function deleteButton(m, go) {
  return h('button', { class: 'link small', type: 'button', id: 'delete-meeting', onclick: async (e) => {
    if (!confirm(t(m.publishedAt ? 'm.deleteConfirmSent' : 'm.deleteConfirm', { x: m.title }))) return;
    e.target.disabled = true;
    try { await api(`/api/meetings/${m.id}`, { method: 'DELETE' }); go('/library'); } catch (x) { e.target.disabled = false; e.target.after(errorBanner(x)); }
  } }, t('m.delete'));
}
