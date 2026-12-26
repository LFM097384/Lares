// Ember Hub · 把 openArtefact 的 View 排成一页纪要(会议页、公开页、落地页共用)。
import { h } from './dom.js';
import { t } from './i18n.js';
import { sealMark, openMark, crackMark } from './marks.js';

// View.blocks[].parts:[{text} | {sealId, sealKind, text: 明文|null}];没有 parts 时按 [sealed] 标记切开
export const partsOf = (block) => (Array.isArray(block.parts) ? block.parts : splitSealed(block.text));
function splitSealed(text) {
  const out = []; let last = 0;
  for (const m of String(text).matchAll(/\[sealed\]/g)) { if (m.index > last) out.push({ text: text.slice(last, m.index) }); out.push({ sealId: 'x', text: null }); last = m.index + m[0].length; }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}
export const KIND_ORDER = ['decision', 'todo', 'idea', 'fact'];
// 系统议题名:库按会议语言存 'Room-only' / '会内事项'(存储值不变),界面按当前语言显示
const ROOM_TOPICS = new Set(['Room-only', '会内事项']);
export const isRoomTopic = (topic) => ROOM_TOPICS.has(topic);
export const topicLabel = (topic) => (ROOM_TOPICS.has(topic) ? t('topic.roomOnly') : topic);
export const kindLabel = (kind) => (t(`m.kind.${kind}`) === `m.kind.${kind}` ? kind : t(`m.kind.${kind}`));
export function groupByTopic(v) {
  const topics = [];
  for (const b of v.blocks) { let g = topics.find((x) => x.topic === b.topic); if (!g) topics.push(g = { topic: b.topic, blocks: [] }); g.blocks.push(b); }
  return topics;
}
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export const lockedMark = (id) => h('span', { class: 'locked', title: t('m.lockedTip'), 'data-seal': id }, sealMark(), h('span', { class: 'sr' }, t('m.sealed')));
/** 打开的片段。breaking=第几枚(用来错开时间),null=不放动画。 */
function openedMark(p, breaking) {
  const lead = p.sealKind === 'name' && p.text.length <= 16 ? p.text : /^(?:[\u3000-\uffef]|[^\s\u3000-\uffef]{1,14})/.exec(p.text)?.[0] || ''; // 记号和第一个词不拆到两行;短名字整个不拆
  const m = h('mark', { class: breaking == null ? 'open' : 'open breaking', title: t('m.unlockedTip'), 'data-seal': p.sealId },
    h('span', { class: 'sr' }, t('m.openSr')), h('span', { class: 'ink' }, p.text.slice(lead.length)));
  m.querySelector('.ink').before(h('span', { class: 'ink lead-in' }, openMark(), lead));
  if (breaking != null) {
    const c = crackMark(); m.prepend(c);
    m.style.setProperty('--d', `${Math.min(breaking * 30, 210)}ms`);
    setTimeout(() => { c.remove(); m.classList.remove('breaking'); m.removeAttribute('style'); }, 900);
  }
  return m;
}
export const openRun = (p) => openedMark(p, null);
// 连着几条都整条封着:排成一行,配一句话。一枚一行地摞起来只是噪音
const allSealed = (b) => { const p = partsOf(b).filter((x) => x.sealId || x.text.trim()); return p.length === 1 && p[0].sealId && p[0].text == null; };
function sealedRuns(blocks) {
  const out = [];
  for (let i = 0; i < blocks.length; i++) {
    if (!allSealed(blocks[i])) { out.push(blocks[i]); continue; }
    let j = i; while (j < blocks.length && allSealed(blocks[j]) && blocks[j].kind === blocks[i].kind) j++;
    out.push({ kind: blocks[i].kind, run: h('div', { class: `block sealed-run k-${blocks[i].kind}` }, h('span', { class: 'kind-h' }, kindLabel(blocks[i].kind)),
      h('p', { class: 'txt' }, blocks.slice(i, j).map((b) => h('span', { 'data-block': b.id }, lockedMark(partsOf(b).find((p) => p.sealId).sealId))), h('span', { class: 'run-note' }, t(j - i > 1 ? 'm.sealedRun' : 'm.sealedOne', { n: j - i })))) });
    i = j - 1;
  }
  return out;
}
/**
 * renderMinutes(view, {outsider, level, animate, byKind, id})
 *   level: 议题标题用 h2 还是 h3; animate: 打开的片段放一次开封动画; byKind: 议题内按 决定/待办/想法/事实 归类(落地页按原顺序)
 */
export function renderMinutes(v, { outsider = false, level = 2, animate = false, byKind = true, id = 'minutes' } = {}) {
  const mineIds = new Set((v.attributions || []).map((a) => a.blockId));
  const counts = new Map((v.counts || []).map((c) => [c.topic, c.speakers]));
  const owners = new Map((v.owners || []).map((o) => [o.blockId, o.names])), sealedOwner = new Set(v.lockedOwners || []), yours = new Set(v.mine || []);
  // who is responsible: a chop when it is the reader, the name for the others who were there, wax for everybody else
  const ownerOf = (b) => (yours.has(b.id) ? [h('span', { class: 'chop', title: t('m.yoursTip'), 'data-yours': '' }, t('fr.chop')), owners.get(b.id)?.length > 1 ? h('span', { class: 'own', 'data-owner': '' }, owners.get(b.id).join(t('list.sep'))) : null]
    : owners.has(b.id) ? h('span', { class: 'own', title: t('m.ownerTip'), 'data-owner': '' }, h('span', { class: 'sr' }, t('m.ownerSr')), owners.get(b.id).join(t('list.sep')))
      : sealedOwner.has(b.id) ? h('span', { class: 'own own-lock', title: t('m.ownerLocked'), 'data-owner-locked': '' }, sealMark(), t('m.ownerWax')) : null);
  let n = 0;
  const go = animate && !calm();
  return h('div', { class: 'minutes', id, 'data-view': outsider ? 'outsider' : 'me' }, groupByTopic(v).map((g) => {
    const kinds = KIND_ORDER.concat([...new Set(g.blocks.map((b) => b.kind))].filter((k) => !KIND_ORDER.includes(k)));
    const blocks = byKind ? kinds.flatMap((k) => g.blocks.filter((b) => b.kind === k)) : g.blocks;
    return h('section', { class: 'topic' },
      h('div', { class: 'topic-h' }, h(`h${level}`, {}, topicLabel(g.topic) || '—'),
        counts.has(g.topic) ? h('span', { class: 'count', title: t('m.countTip'), 'data-count': counts.get(g.topic) }, t('m.count', { n: counts.get(g.topic) })) : null),
      sealedRuns(blocks).map((b, i, arr) => {
        if (b.run) return b.run;
        const mine = mineIds.has(b.id), who = ownerOf(b), parts = partsOf(b).filter((p) => p.sealId || p.text.trim());
        // 整条都是会内内容时,只留裂开的火漆,不给整段画线
        const whole = parts.length === 1 && parts[0].sealId;
        return h('div', { class: `block k-${b.kind}${mine ? ' mine' : ''}${whole ? ' whole' : ''}`, 'data-block': b.id },
          i && arr[i - 1].kind === b.kind ? h('span', { class: 'kind-h', 'aria-hidden': 'true' }) : h('span', { class: 'kind-h' }, kindLabel(b.kind)),
          h('p', { class: 'txt' }, partsOf(b).map((p) => (!p.sealId ? p.text : p.text != null ? openedMark(p, go ? n++ : null) : lockedMark(p.sealId)))),
          mine || who ? h('div', { class: 'margin' }, who, mine ? h('span', { class: 'note', title: t('m.mineTip'), 'data-mine': '' }, t('m.mine')) : null) : null);
      }));
  }));
}
