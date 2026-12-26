// Ember Hub · 读纪要的一页:会议页和个人链接页共用。左上角换「我的 / 外人看到的」,下面是同一张纸。
import { t } from './i18n.js';
import { h } from './dom.js';
import { sealMark, openMark, stampMark } from './marks.js';
import { renderMinutes, partsOf, groupByTopic, topicLabel, kindLabel } from './minutes.js';
import { S, api, fmtDate, download, downloadText, sealArtefact } from './core.js';
import { takeAway, hasRoomText } from './export.js';
import { front, unfold } from './front.js';
import * as seal from '/lib/seal/artefact.mjs';

// 封条明细:只用观看者自己能知道的信息(自己解开的封条类型;正文里火漆的位置本来就公开;其余只给总数)
export function sealBreakdown(v) {
  let name = 0, sensitive = 0, inline = 0;
  for (const b of v.blocks) for (const p of partsOf(b)) if (p.sealId) { if (p.text == null) inline++; else if (p.sealKind === 'name') name++; else sensitive++; }
  const attribution = (v.attributions || []).length, count = (v.counts || []).length;
  const other = Math.max(0, v.opened.length - name - sensitive - attribution - count);
  return { opened: v.opened.length, kinds: { sensitive, name, attribution, count, other }, inline, rest: Math.max(0, (v.sealed ?? 0) - inline) };
}
export function sealStats(v) {
  const s = sealBreakdown(v);
  const list = Object.entries(s.kinds).filter(([, n]) => n > 0).map(([k, n]) => t(`m.k.${k}`, { n })).join(t('list.sep'));
  const pop = h('div', { class: 'stat-pop hidden', id: 'seal-detail', role: 'note' },
    h('p', {}, s.opened ? t('m.statsOpened', { o: s.opened, list }) : t('m.statsOpenedNone')),
    s.inline ? h('p', {}, t('m.statsInline', { n: s.inline })) : null,
    s.rest ? h('p', {}, t('m.statsRest', { n: s.rest })) : null,
    s.inline || s.rest ? h('p', { class: 'muted' }, t('m.statsWhy')) : null);
  const btn = h('button', { class: 'info-btn', id: 'seal-info', type: 'button', title: t('m.statsInfo'), 'aria-label': t('m.statsInfo'), 'aria-expanded': 'false',
    onclick: () => { const open = pop.classList.toggle('hidden') === false; btn.setAttribute('aria-expanded', String(open)); } }, 'i');
  return h('span', { class: 'stat', id: 'seal-stats' }, t('m.stats', { o: s.opened }), ' ', btn, pop);
}
// 图例只列这一页上真有的记号
const has = (v, open) => v.blocks.some((b) => partsOf(b).some((p) => p.sealId && (p.text != null) === open));
export const legend = (v) => [
  has(v, false) ? h('span', { class: 'key key-lock' }, sealMark(), t('m.legendLocked')) : null,
  !has(v, true) ? null : h('span', { class: 'key key-open' }, h('span', { class: 'open' }, openMark(), t('m.legendOpen'))),
  !v.attributions?.length ? null : h('span', { class: 'key key-mine' }, t('m.legendMine'))];
export function howTo() {
  const d = h('details', { class: 'howto', id: 'howto' }, h('summary', {}, t('m.howTitle')), h('ul', {}, ['m.how1', 'm.how2', 'm.how3', 'm.how4'].map((k) => h('li', {}, t(k)))));
  if (localStorage.getItem('eh.howto') === 'open') d.open = true;
  d.ontoggle = () => localStorage.setItem('eh.howto', d.open ? 'open' : 'closed');
  return d;
}
export function viewToText(v) {
  const mine = new Map((v.attributions || []).map((a) => [a.blockId, a.note]));
  const counts = new Map((v.counts || []).map((c) => [c.topic, c.speakers])), marks = seal.taskMarks(v);
  return groupByTopic(v).map((g) => [`## ${topicLabel(g.topic)}${counts.has(g.topic) ? ` (${counts.get(g.topic)} speakers on this topic; identities not recorded)` : ''}`,
    ...g.blocks.map((b) => `- (${b.kind}) [${b.id}] ${b.text}${mine.has(b.id) ? ` {YOUR OWN ATTRIBUTION: ${mine.get(b.id)}}` : ''}${marks.get(b.id) || ''}`)].join('\n')).join('\n\n');
}
// 人读的导出:你能看到的内容,议题名、类型、标注都按界面语言
export function viewToMarkdown(v) {
  const mine = new Set((v.attributions || []).map((a) => a.blockId));
  const counts = new Map((v.counts || []).map((c) => [c.topic, c.speakers]));
  const out = [`# ${v.meta?.title || ''}`, '', fmtDate(v.meta?.date || ''), '', ...(hasRoomText(v) ? [`**${t('tk.noticeMd')}**`, ''] : [])];
  for (const g of groupByTopic(v)) {
    out.push(`## ${topicLabel(g.topic)}${counts.has(g.topic) ? ` (${t('m.count', { n: counts.get(g.topic) })})` : ''}`, '');
    for (const b of g.blocks) out.push(`- **${kindLabel(b.kind)}** ${partsOf(b).map((p) => (p.sealId && p.text == null ? t('m.sealedText') : p.text)).join('')}${mine.has(b.id) ? ` _(${t('m.mine')})_` : ''}`);
    out.push('');
  }
  return out.join('\n');
}

/** 一场会议,用我的钥匙打开(同一版只解一次)。 */
export async function openMeeting(id, version) {
  const k = `${id}:${version}`;
  if (!S.opened.has(k)) S.opened.set(k, await openBoth(await api(`/api/meetings/${id}/artefact`), S.identity));
  return S.opened.get(k);
}
/** 一份 artefact 的两种打开方式:用给定的钥匙(没有就是 null),以及把封条全拿掉的公开版。 */
export async function openBoth(artefact, identity) {
  const signer = S.config.ember;
  const pubFile = sealArtefact.publicOnly(artefact);
  return { artefact, pubFile, mine: await sealArtefact.openArtefact(artefact, identity, { signer }), pub: await sealArtefact.openArtefact(pubFile, null, { signer }) };
}
/** readingSheet({opened, title, date, role, who, animate, name}) → {tabs, article};who:这份纪要对他是什么样,一句话。 */
export function readingSheet({ opened, title, date, role = null, who, roleKey, animate = true, stats = true, meetingId = '', letter = false }) {
  const { mine, pub } = opened;
  let mode = 'me', first = animate && !letter; // 开封动画每次打开页面只放一次;拆信的时候不再一枚枚地裂
  const body = h('div', { class: 'sheet-body' }), roleEl = role ? h('div', { class: 'sheet-role' }, role) : null;
  const tabs = h('fieldset', { class: 'tabs' }, h('legend', {}, t('m.viewAs')), h('div', { class: 'tabs-in' }, [['me', 'm.viewMe'], ['outsider', 'm.viewOutsider']].map(([k, l]) => h('label', { class: 'tab', 'data-viewas': k },
    h('input', { type: 'radio', name: 'viewas', value: k, checked: k === mode, onchange: () => { mode = k; draw(); } }), h('span', {}, t(l))))));
  const draw = () => {
    const out = mode === 'outsider';
    if (roleEl) roleEl.hidden = out;
    body.replaceChildren(...[
      front(out ? pub : mine, { outsider: out, meetingId }),
      h('p', { class: 'who-line', id: 'who-note', 'data-role': out ? 'outsider' : roleKey }, out ? t('m.who.asOutsider') : who),
      h('div', { class: 'legend' }, legend(out ? pub : mine), out || !stats ? null : sealStats(mine)),
      out ? h('p', { class: 'aside', id: 'outsider-note' }, t('m.outsiderNote')) : null,
      howTo(),
      renderMinutes(out ? pub : mine, { outsider: out, animate: first }),
      h('p', { class: 'print-only' }, t(out ? 'p.notePublic' : 'p.note'))].filter(Boolean)); // replaceChildren(null) 会写出 "null"
    first = false;
  };
  draw();
  const article = h('article', { class: 'sheet' },
    h('header', { class: 'sheet-h' }, h('h1', { id: 'mtitle' }, title), h('span', { class: 'sheet-date' }, fmtDate(date)), roleEl),
    body,
    h('footer', { class: 'signed', title: S.config.ember?.id || '' }, stampMark(), h('span', {}, t('m.signed'))));
  if (letter) queueMicrotask(() => { if (article.isConnected) unfold(article, { title, to: t('fr.cover') }); });
  return { tabs, article };
}
export const exportList = ({ opened, title }, ...more) => [takeAway({ opened, title, date: opened.mine.meta?.date }), h('section', {}, h('h2', { class: 'label' }, t('m.export')),
  h('div', { class: 'side-list' },
    h('button', { class: 'btn', id: 'dl-text', type: 'button', onclick: () => downloadText(`${title}.md`, viewToMarkdown(opened.mine)) }, t('m.downloadText')),
    h('button', { class: 'btn', id: 'print', type: 'button', onclick: () => print() }, t('m.print')),
    h('button', { class: 'btn', id: 'dl-sealed', type: 'button', onclick: () => download(`${title}.ember.json`, opened.artefact) }, t('m.download')),
    h('button', { class: 'btn', id: 'dl-public', type: 'button', onclick: () => download(`${title}.public.ember.json`, opened.pubFile) }, t('m.downloadPublic')),
    more))];
