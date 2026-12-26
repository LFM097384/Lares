// Ember Hub · the first thing a reader sees: what was decided, what is theirs to do, what else there is. Then the full minutes.
// Everything here is already in their copy; this page only puts it in the order in which people ask.
import { h } from './dom.js';
import { t } from './i18n.js';
import { sealMark, crackMark } from './marks.js';
import { partsOf, groupByTopic, topicLabel, isRoomTopic, lockedMark, openRun, calm } from './minutes.js';

// ---------- the day somebody named, as it was written ----------
const N = '[一二三四五六七八九十两\\d]';
const ZH = new RegExp(`(?:(?:这|本|下下|下)?(?:个)?(?:周|星期|礼拜)[一二三四五六日天末]|(?:这|本|下)(?:周|星期|个?月)(?![一-鿿]{0,1}(?:刊|报))|今天|明天|后天|月底|年底|年前|节前|${N}{1,3}月(?:${N}{1,3}[号日]|底|初|中旬|(?=(?:之|以)?前))|${N}{1,3}[号日](?!线|楼)|${N}{1,2}(?:天|周|个月)(?:之)?内|(?:下次|下一次)[^，。；、]{0,6}会)(?:早上|上午|中午|下午|晚上)?(?:${N}{1,3}点(?:半)?)?(?:之前|以前|前)?`, 'gu');
const DAY = '(?:mon|tues|wednes|thurs|fri|satur|sun)day', MON = '(?:january|february|march|april|may|june|july|august|september|october|november|december)';
const EN = new RegExp(`\\b(?:(?:by|before|until|no later than|on|due|within) )?(?:the )?(?:(?:next |this )?${DAY}(?: (?:morning|afternoon|evening|night|noon))?|(?:next|this) (?:week|month|meeting)|end of (?:the |this |next )?(?:week|month|day|year|${MON})|tomorrow|tonight|${MON} \\d{1,2}(?:st|nd|rd|th)?|\\d{1,2}(?:st|nd|rd|th)?(?: of)? ${MON}|(?:one|two|three|four|\\d+) (?:days|weeks|months))\\b`, 'giu');
/** Where a day or a deadline is written in this text: [[from, to], …]. Marks words that are there; never works out a date. */
export function dueSpans(text) { return [...String(text).matchAll(/[\u4e00-\u9fff]/.test(text) ? ZH : EN)].map((m) => [m.index, m.index + m[0].length]); }
function withDue(text) {
  const out = []; let at = 0;
  for (const [a, z] of dueSpans(text)) { if (a > at) out.push(text.slice(at, a)); out.push(h('b', { class: 'due' }, text.slice(a, z))); at = z; }
  if (at < text.length) out.push(text.slice(at));
  return out;
}
/** One point as a line of its own: the same words, wax where wax is. */
export const runs = (b, due = false) => partsOf(b).flatMap((p) => (!p.sealId ? (due ? withDue(p.text) : p.text) : p.text != null ? openRun(p) : lockedMark(p.sealId)));

// ---------- ticked off: kept in this browser, by the words of the task (ids change when the minutes are published again) ----------
const hash = (s) => { let x = 5381; for (let i = 0; i < s.length; i++) x = ((x * 33) ^ s.charCodeAt(i)) >>> 0; return x.toString(36); };
export const taskKey = (meetingId, b) => `${meetingId}:${hash(b.text)}`;
const read = () => { try { return JSON.parse(localStorage.getItem('eh.done') || '{}') || {}; } catch { return {}; } };
export const isDone = (key) => !!read()[key];
export function setDone(key, on) { const d = read(); if (on) d[key] = Date.now(); else delete d[key]; try { localStorage.setItem('eh.done', JSON.stringify(d)); } catch { /* a browser that keeps nothing */ } }
/** A task with its box. `live`: it can be ticked. */
export function taskItem(b, key, { live = true, extra = null, onchange } = {}) {
  const words = runs(b, true); if (typeof words[0] === 'string') words[0] = words[0].replace(/^Action:\s*(\p{L})/u, (_, c) => c.toUpperCase()); // in a list of tasks the word says nothing
  const text = h('span', { class: 'task-t' }, words, extra);
  if (!live) return h('li', { class: 'task', 'data-task': b.id }, h('span', { class: 'box', 'aria-hidden': 'true' }), text);
  const li = h('li', { class: `task${isDone(key) ? ' done' : ''}`, 'data-task': b.id });
  li.append(h('label', { title: t('fr.tick') }, h('input', { type: 'checkbox', class: 'box', checked: isDone(key), onchange: (e) => { setDone(key, e.target.checked); li.classList.toggle('done', e.target.checked); onchange?.(e.target.checked); } }), text));
  return li;
}
export const minesOf = (v) => { const own = new Set(v.mine || []); return v.blocks.filter((b) => own.has(b.id)); };

/** "Yours": a name-chop, square and solid, so that it is told apart from wax (round) and from "you said this" (a double line). */
export const chop = () => h('span', { class: 'chop' }, t('fr.chop'));
/**
 * front(view, {outsider, meetingId, live}) → the first screen, or null when there is nothing to put there.
 *   highlights in the organiser's order; the reader's own tasks; then the topics, each a way down into the minutes.
 */
export function front(v, { outsider = false, meetingId = '', live = true } = {}) {
  const by = new Map(v.blocks.map((b) => [b.id, b])), top = (v.highlights || []).map((id) => by.get(id)).filter(Boolean), all = outsider ? [] : minesOf(v), own = new Set(all.map((b) => b.id)), mine = all.filter((b) => !top.includes(b)); // blue means yours, wherever it stands; nothing is said twice
  if (!top.length && !mine.length) return null;
  const jump = (id) => () => { const to = document.querySelector(`#minutes [data-block="${id}"]`)?.closest('.topic'); to?.scrollIntoView({ behavior: calm() ? 'auto' : 'smooth', block: 'start' }); const head = to?.querySelector('h2, h3'); if (head) { head.tabIndex = -1; head.focus({ preventScroll: true }); } };
  return h('section', { class: 'front', id: 'front', 'aria-label': t('fr.label') },
    top.length ? h('div', { class: 'fr-top' }, h('h2', { class: 'fr-h' }, t(top.every((b) => b.kind === 'decision') ? 'fr.decided' : 'fr.main')), h('ol', { class: 'fr-list', id: 'fr-top' }, top.map((b) => h('li', { 'data-top': b.id }, h('p', {}, runs(b, own.has(b.id)), own.has(b.id) ? [' ', chop()] : null))))) : null,
    outsider ? null : mine.length ? h('div', { class: 'fr-mine' }, h('h2', { class: 'fr-h' }, chop(), h('span', {}, t(`fr.${mine.length < all.length ? 'more' : 'mine'}${mine.length > 1 ? '' : '1'}`, { n: mine.length }))), h('ul', { class: 'tasks', id: 'fr-mine' }, mine.map((b) => taskItem(b, taskKey(meetingId, b), { live }))))
      : (v.owners || []).length && !all.length ? h('p', { class: 'fr-none', id: 'fr-none' }, t('fr.none')) : null,
    h('nav', { class: 'fr-rest', 'aria-label': t('fr.rest') }, h('span', { class: 'fr-restl' }, t('fr.rest')), groupByTopic(v).map((g) => h('button', { type: 'button', class: 'fr-topic', onclick: jump(g.blocks[0].id) }, topicLabel(g.topic) || '—', h('small', {}, isRoomTopic(g.topic) && outsider ? sealMark() : String(g.blocks.length))))));
}

/**
 * The letter is closed with one big seal; it breaks, the paper unfolds. Once, a little over a second, and any key or click skips it.
 * The words are on the page all the time (a screen reader starts reading at once); the folds only lie on top.
 */
export function unfold(article, { title = '', to = '' } = {}) {
  if (calm() || !article.animate) return;
  const H = Math.round(Math.max(260, Math.min(article.offsetHeight, innerHeight - article.getBoundingClientRect().top - 28)));
  const seal = h('div', { class: 'cover-seal' }, crackMark()), up = h('div', { class: 'flap up' }, h('p', { class: 'flap-t' }, title)), down = h('div', { class: 'flap down' }, h('p', {}, to));
  const cover = h('div', { class: 'cover', 'aria-hidden': 'true', style: `height:${H}px` }, up, down, seal);
  article.classList.add('folded'); article.append(cover);
  const hold = 480, run = [
    article.animate([{ clipPath: `inset(-2px -2px calc(100% - ${H}px) -2px)` }, { clipPath: 'inset(-2px -2px -2px -2px)' }], { delay: hold + 420, duration: 480, easing: 'ease-in-out', fill: 'backwards' }),
    up.animate([{ transform: 'rotateX(0)', opacity: 1 }, { transform: 'rotateX(80deg)', opacity: 1, offset: 0.85 }, { transform: 'rotateX(92deg)', opacity: 0 }], { delay: hold + 320, duration: 600, easing: 'cubic-bezier(.45,0,.35,1)', fill: 'both' }),
    down.animate([{ transform: 'rotateX(0)', opacity: 1 }, { transform: 'rotateX(-80deg)', opacity: 1, offset: 0.85 }, { transform: 'rotateX(-92deg)', opacity: 0 }], { delay: hold + 400, duration: 600, easing: 'cubic-bezier(.45,0,.35,1)', fill: 'both' })];
  cover.style.setProperty('--d', `${hold}ms`);
  let over = false;
  const end = () => { if (over) return; over = true; removeEventListener('pointerdown', end); removeEventListener('keydown', end); run.forEach((a) => a.cancel()); cover.remove(); article.classList.remove('folded'); };
  addEventListener('pointerdown', end); addEventListener('keydown', end);
  Promise.all(run.map((a) => a.finished)).then(end, end);
}

/** The address ends in #b=<id>: go to that very point and mark it for a moment. */
export function landOn(root = document) {
  const id = /[#&]b=(b\d+)\b/.exec(location.hash)?.[1], el = id && root.querySelector(`#minutes [data-block="${id}"]`);
  if (!el) return false;
  requestAnimationFrame(() => { el.scrollIntoView({ block: 'center' }); el.classList.add('found'); el.tabIndex = -1; el.focus({ preventScroll: true }); });
  return true;
}
