// Ember Hub · taking the minutes elsewhere: copy (rich and plain together), the to-dos alone, a Word file.
// Two versions, public by default. What was said in the room carries a line that says so, at the top of whatever leaves
// this page, and it is highlighted; the marks "you said this" and the speaker counts never leave.
import { h } from './dom.js';
import { t, tIn } from './i18n.js';
import { partsOf, groupByTopic, isRoomTopic, KIND_ORDER } from './minutes.js';
import { toast, hush, fmtDate, saveBlob } from './core.js';
import { copyText } from './clip.js';
import './reach-strings.js';

const inRoom = (p) => p.sealId && p.text != null;
/** Is there anything here that an outsider cannot read? */
export const hasRoomText = (view) => view.blocks.some((b) => partsOf(b).some(inRoom));
/**
 * minutesModel(view, {title, date}) → {title, date, lang, room, notice, topics:[{topic, items:[{kind, label, runs:[{text, room?, sealed?}]}], hidden}]}
 * Labels follow the language of the meeting, not of this page. `room`: does it contain things said in the room?
 */
export function minutesModel(view, { title = view.meta?.title || '', date = view.meta?.date || '' } = {}) {
  const lang = view.meta?.lang === 'zh' || (!view.meta?.lang && /[\u4e00-\u9fff]/.test(title)) ? 'zh' : 'en', w = (k, v) => tIn(lang, k, v), room = hasRoomText(view);
  const topics = groupByTopic(view).map((g) => {
    const items = []; let hidden = 0;
    for (const kind of KIND_ORDER.concat([...new Set(g.blocks.map((b) => b.kind))].filter((k) => !KIND_ORDER.includes(k)))) for (const b of g.blocks.filter((x) => x.kind === kind)) {
      const runs = partsOf(b).filter((p) => p.sealId || p.text).map((p) => (!p.sealId ? { text: p.text } : p.text != null ? { text: p.text, room: true } : { text: w('m.sealedText'), sealed: true }));
      if (runs.every((r) => r.sealed || !r.text.trim())) { hidden++; continue; } // a point that is sealed as a whole says nothing: count it
      items.push({ kind, label: w(`m.kind.${kind}`), runs });
    }
    return { topic: isRoomTopic(g.topic) ? w('topic.roomOnly') : g.topic, items, hidden: hidden ? w('tk.hidden', { n: hidden }) : '' };
  });
  return { title, date: date ? fmtDate(date, { lang, weekday: null }) : '', lang, room, notice: w(room ? 'tk.noticeRoom' : 'tk.noticePublic'), topics, colon: lang === 'zh' ? '：' : ': ', todoTitle: w('tk.todoTitle', { title }) };
}
const plain = (runs) => runs.map((r) => r.text).join('').replace(/\s+/g, ' ').trim();
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const rich = (runs) => runs.map((r) => (r.room ? `<span style="background-color:#fdeebf">${esc(r.text)}</span>` : r.sealed ? `<span style="color:#7a6a5c">${esc(r.text)}</span>` : esc(r.text))).join('');
const NOTE = { true: 'color:#8b1a1a;background-color:#fbe3da', false: 'color:#7a6a5c' };
// plain tags only: Feishu, Notion, Word and mail programs all turn h1/h2/ul/li/strong into their own headings and lists
const page = (m, body) => `<meta charset="utf-8"><h1>${esc(m.title)}</h1><p>${esc(m.date)}</p><p style="${NOTE[m.room]}">${m.room ? `<strong>${esc(m.notice)}</strong>` : esc(m.notice)}</p>${body}`;

export const minutesHtml = (m) => page(m, m.topics.map((g) => `<h2>${esc(g.topic || '—')}</h2>${g.items.length ? `<ul>${g.items.map((i) => `<li><strong>${esc(i.label + m.colon)}</strong>${rich(i.runs)}</li>`).join('')}</ul>` : ''}${g.hidden ? `<p style="${NOTE.false}">${esc(g.hidden)}</p>` : ''}`).join(''));
const plainNotice = (m) => (m.room ? tIn(m.lang, 'tk.noticeMd') : m.notice); // nothing is highlighted in plain text
/** For WeChat and other places that take no formatting: no Markdown signs. */
export const minutesText = (m) => [m.title, m.date, plainNotice(m), ...m.topics.map((g) => [`\n${m.lang === 'zh' ? `【${g.topic || '—'}】` : (g.topic || '—').toUpperCase()}`, ...g.items.map((i) => `· ${i.label}${m.colon}${plain(i.runs)}`), g.hidden].filter(Boolean).join('\n'))].filter(Boolean).join('\n');

export const todosOf = (m) => m.topics.flatMap((g) => g.items.filter((i) => i.kind === 'todo').map((i) => ({ ...i, topic: g.topic })));
/** The to-dos alone; `room` here means that one of THEM contains something said in the room. */
export function todoModel(m) { const items = todosOf(m), room = items.some((i) => i.runs.some((r) => r.room)); return { ...m, title: m.todoTitle, items, room, notice: tIn(m.lang, room ? 'tk.noticeRoom' : 'tk.noticePublic') }; }
export const todosHtml = (d) => page(d, `<ul>${d.items.map((i) => `<li>${rich(i.runs)}</li>`).join('')}</ul>`);
export const todosText = (d) => [d.title, d.date, plainNotice(d), '', ...d.items.map((i) => `☐ ${plain(i.runs)}`)].filter((x, i) => x || i === 3).join('\n');

/** takeAway({opened:{mine, pub}, title, date}) → the box beside the minutes. */
export function takeAway({ opened, title, date }) {
  const both = hasRoomText(opened.mine);
  let room = false; // never remembered: every page starts with the public version
  const model = () => minutesModel(room ? opened.mine : opened.pub, { title, date });
  const say = (r) => toast(t(r ? 'tk.copiedRoom' : 'tk.copiedPublic'));
  const warn = h('p', { class: 'small tk-warn', id: 'tk-warn', role: 'status' });
  const copyAll = h('button', { class: 'btn primary', type: 'button', id: 'copy-minutes', onclick: async () => { const m = model(); if (await copyText(minutesText(m), minutesHtml(m))) say(m.room); } });
  const copyTodo = h('button', { class: 'btn', type: 'button', id: 'copy-todos', onclick: async () => { const d = todoModel(model()); if (await copyText(todosText(d), todosHtml(d))) say(d.room); } });
  const word = h('button', { class: 'btn', type: 'button', id: 'dl-docx', onclick: async () => { word.disabled = true; try { const { minutesDocx, DOCX } = await import('./docx.js'); const m = model(); saveBlob(`${title}${m.lang === 'zh' ? '（' : ' ('}${tIn(m.lang, m.room ? 'tk.fileRoom' : 'tk.filePublic')}${m.lang === 'zh' ? '）' : ')'}.docx`, new Blob([minutesDocx(m)], { type: DOCX })); } catch (e) { toast(t('err.generic', { e: e.message })); } finally { word.disabled = false; } } });
  const draw = () => {
    const n = todosOf(model()).length;
    copyAll.textContent = t(room ? 'tk.copyRoom' : 'tk.copyPublic'); word.textContent = t(room ? 'tk.wordRoom' : 'tk.wordPublic');
    copyTodo.textContent = t('tk.todos', { n }); copyTodo.hidden = !n;
    warn.textContent = room ? t('tk.warn') : both ? t('tk.publicNote') : ''; warn.classList.toggle('on', room);
  };
  const pick = both && h('fieldset', { class: 'tk-pick', id: 'tk-pick' }, h('legend', { class: 'small' }, t('tk.which')), [['public', 'tk.public'], ['room', 'tk.room']].map(([k, l]) => h('label', {},
    h('input', { type: 'radio', name: 'takeaway', value: k, checked: k === 'public', onchange: () => { room = k === 'room'; hush(); draw(); } }), h('span', {}, t(l)))));
  draw();
  return h('section', { class: 'take', id: 'take' }, h('h2', { class: 'label' }, t('tk.h')), pick, warn, h('div', { class: 'take-acts' }, copyAll, copyTodo, word));
}
