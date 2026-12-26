// Ember Hub · across all meetings: what is still mine to do, questions worth asking, and answers that point to the very line.
// It is put together in this browser from the copies this person can open; the server is asked for nothing but the sealed files.
import { t } from './i18n.js';
import { h, esc } from './dom.js';
import { S, api, sealArtefact, fmtDate } from './core.js';
import { openMeeting, viewToText } from './reading.js';
import { openSaved } from './personal.js';
import { minesOf, taskItem, taskKey, isDone, runs } from './front.js';
import { groupByTopic, isRoomTopic, partsOf } from './minutes.js';
import * as ks from './keystore.js';

/** Every copy this person can open, newest first: [{id, key, title, date, href, view}]. A meeting that does not open is left out. */
export async function myCopies({ publicToo = true } = {}) {
  const { meetings, publicShares } = S.user ? await api('/api/meetings') : { meetings: [], publicShares: [] }, out = [], have = new Set(meetings.map((m) => m.id));
  for (const m of meetings.filter((x) => x.status === 'ready')) {
    try { const d = await api(`/api/meetings/${m.id}`); out.push({ id: m.id, key: m.id, title: m.title, date: m.date, href: `/m/${m.id}`, view: (await openMeeting(m.id, d.version)).mine }); } catch (e) { console.warn(e); }
  }
  if (publicToo) for (const s of publicShares) {
    try { const { artefact } = await api(`/api/public/${s.token}`); out.push({ id: `p:${s.token}`, key: s.token, title: s.title, date: s.date, href: `/p/${s.token}`, view: await sealArtefact.openArtefact(artefact, null, { signer: S.config.ember }) }); } catch (e) { console.warn(e); }
  }
  for (const r of await ks.allLinks().catch(() => [])) {
    if (have.has(r.meetingId)) continue;
    const o = await openSaved(r).catch(() => null); // 会议删了、或者链接失效了:这一场就不带
    if (o) out.push({ id: `v:${r.meetingId}`, key: r.meetingId, title: o.mine.meta.title, date: o.mine.meta.date, href: `/v/${r.meetingId}`, view: o.mine });
  }
  return out.sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

/** The slip beside the library: what is still open, meeting by meeting. Ticked tasks leave when the page is opened again. */
export function plate() {
  const box = h('aside', { class: 'plate', id: 'plate', 'aria-labelledby': 'plate-h', 'aria-busy': 'true' }, h('h2', { id: 'plate-h' }, t('pl.h')), h('p', { class: 'small muted' }, t('pl.looking')));
  myCopies({ publicToo: false }).then((all) => {
    const groups = all.map((m) => ({ m, open: minesOf(m.view).filter((b) => !isDone(taskKey(m.key, b))) })).filter((g) => g.open.length), any = all.some((m) => minesOf(m.view).length);
    let n = groups.reduce((x, g) => x + g.open.length, 0);
    const count = h('span', { class: 'pl-n', id: 'plate-n' }, n || ''), recount = (on) => { n += on ? -1 : 1; count.textContent = n || ''; };
    box.setAttribute('aria-busy', 'false');
    box.replaceChildren(h('h2', { id: 'plate-h' }, t('pl.h'), ' ', count), ...(groups.length ? groups.map(({ m, open }) => h('section', {}, h('h3', {}, h('a', { href: m.href, 'data-link': '' }, m.title), h('span', { class: 'small muted' }, fmtDate(m.date, { weekday: null }))),
      h('ul', { class: 'tasks' }, open.map((b) => taskItem(b, taskKey(m.key, b), { onchange: recount, extra: h('a', { class: 'to-line', href: `${m.href}#b=${b.id}`, 'data-link': '', 'aria-label': t('pl.see') }, t('pl.see')) }))))) : [h('p', { class: 'muted' }, t(any ? 'pl.clear' : 'pl.none'))]),
    groups.length ? h('p', { class: 'small muted pl-foot' }, t('pl.where')) : '');
  }).catch((e) => { console.warn(e); box.remove(); });
  return box;
}

// ---------- Ask ----------
export async function askContext() { return (await myCopies()).map((c) => ({ ...c, text: viewToText(c.view) })); }
const plainTopic = (g) => g.topic && !isRoomTopic(g.topic) && !/sealed/i.test(g.topic);
/** Three questions this person might really have, made from their own meetings (nothing is sent to find them). */
export function questionsFrom(ctx) {
  const out = [], add = (s) => { if (s && !out.includes(s) && out.length < 3) out.push(s); };
  const withMine = ctx.find((c) => minesOf(c.view).some((b) => !isDone(taskKey(c.key, b))));
  if (withMine) add(t('ask.q.mine', { m: withMine.title }));
  for (const c of ctx.slice(0, 4)) {
    const groups = groupByTopic(c.view).filter(plainTopic), of = (g, k) => g.blocks.filter((b) => b.kind === k && partsOf(b).some((p) => p.text?.trim())).length;
    const decided = groups.filter((g) => of(g, 'decision')).sort((a, b) => of(b, 'decision') - of(a, 'decision') || b.blocks.length - a.blocks.length)[0];
    if (decided) add(t('ask.q.decided', { x: decided.topic }));
    const open = groups.filter((g) => g !== decided && of(g, 'idea')).sort((a, b) => of(b, 'idea') - of(a, 'idea'))[0];
    if (open) add(t('ask.q.open', { x: open.topic }));
    if (c.view.attributions?.length) add(t('ask.q.said', { m: c.title }));
  }
  if (ctx[0]) { add(t('ask.q.todo', { m: ctx[0].title })); add(t('ask.q.sum', { m: ctx[0].title })); }
  return out;
}
const CITE = /\[(M\d+)(?::\s*(b\d+(?:\s*,\s*(?:M\d+:)?b\d+)*))?\]/g;
/** The answer as text with small numbers; each number is one line of one meeting. → {html, notes:[{n, c, b|null}]} */
export function renderAnswer(text, ctx) {
  const notes = [], ref = (r, bid) => {
    const c = ctx[Number(r.slice(1)) - 1]; if (!c) return '';
    const b = bid ? c.view.blocks.find((x) => x.id === bid) || null : null;
    let k = notes.find((x) => x.c === c && x.b === b); if (!k) notes.push(k = { n: notes.length + 1, c, b });
    return `&#8288;<a class="cite" href="${esc(c.href)}${b ? `#b=${b.id}` : ''}" data-link title="${esc(c.title)}">${k.n}</a>`;
  };
  let html = '', list = false;
  for (const l of esc(text).replace(/\[[^\]\n]{0,24}$/, '').split('\n')) { // a reference that is still arriving is not shown
    const li = /^\s*(?:[-*•]|\d+[.、)])\s+(.*)$/.exec(l);
    if (!!li !== list) { html += li ? '<ul>' : '</ul>'; list = !!li; }
    html += li ? `<li>${li[1]}</li>` : `${l}\n`;
  }
  if (list) html += '</ul>';
  html = html.replace(/\n+<ul>/g, '<ul>').replace(/<\/ul>\n+/g, '</ul>').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(CITE, (_, r, bs) => (bs ? bs.split(/\s*,\s*/).map((x) => ref(r, x.replace(/^M\d+:/, ''))).join('') : ref(r))).replace(/ +(?=<a class="cite")/g, '');
  return { html, notes };
}
/** Under the answer: the very lines it rests on, by meeting, each a way to its place in the minutes. */
export function sourcesOf(notes) {
  if (!notes.length) return [h('span', { class: 'small muted' }, t('ask.noSources'))];
  const by = new Map(); for (const x of notes) by.set(x.c, [...(by.get(x.c) || []), x]);
  return [...by].map(([c, xs]) => h('section', { class: 'src-m', 'data-source': c.id }, h('h3', {}, h('a', { href: c.href, 'data-link': '' }, c.title), h('span', { class: 'small muted' }, fmtDate(c.date, { weekday: null }))),
    h('ol', {}, xs.filter((x) => x.b).map((x) => h('li', { value: x.n }, h('a', { class: 'src-line', href: `${c.href}#b=${x.b.id}`, 'data-link': '', 'data-line': x.b.id }, h('b', {}, x.n), h('span', {}, runs(x.b))))))));
}
