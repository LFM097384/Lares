// Ember Seal · the organiser's privacy review (isomorphic: runs in the browser and on the server; no Node imports).
//
//   buildReview(source)            → what Ember did, block by block, with evidence and things a human should check
//   applyReview(source, decisions) → source' (pure; the input is never modified)
//   resolveSource(source)          → source' with stable ids, unchanged in meaning (= applyReview(source, []))
//
// Review text: a sealed span is shown as a placeholder ⟦b3.1⟧, where "b3.1" is the seal id. Everything outside a
// placeholder is PUBLIC. Ids are stable: buildReview(applyReview(source, decisions)) keeps the ids of what is left.
//
// Decisions are applied one after another; offsets in a decision refer to the block text as it stands after the decisions
// before it, i.e. to what buildReview(applyReview(source, decisionsSoFar)) shows.
//   {type:'unseal', sealId}               the sealed text becomes public
//   {type:'seal', blockId, start, end}    text.slice(start, end) becomes a room-only seal (UTF-16 offsets, as in JS
//                                         strings). A placeholder must be inside the range completely or not at all.
//   {type:'sealBlock', blockId}           the whole block becomes one room-only seal; its topic becomes the neutral one
//   {type:'edit', blockId, text, topic?}  new public text (and topic). See "Edits and placeholders" below.
//   {type:'drop', blockId}                the block is removed for everyone
//   {type:'keep', blockId}                a remark about a person (block.remark, from minutes another AI wrote) stays in on purpose
//   {type:'owners', blockId, owners}      owners: [{label}|{name}], the whole new list; [] takes them off. Tasks and decisions only.
//   {type:'showOwners', on}               on:false: nobody's version names who is responsible, in the whole meeting
//   {type:'highlights', ids}              the up to three points shown first. A point that is dropped or sealed later leaves the list.
// Edits and placeholders:
//   · a placeholder kept in the new text (anywhere, also moved) keeps its seal;
//   · a placeholder left out removes that seal: its content is then in nobody's version, it does not become public;
//   · a placeholder that is not one of this block's is an error;
//   · typing sealed content in the clear is an error (`exposes_sealed`): a sealed text, a run of four words from it, a
//     figure or a sealed name that is public nowhere else. Use `unseal` to publish it on purpose. A free PARAPHRASE of
//     sealed content cannot be detected; the cue-based flags of buildReview() are the only net under that.
import { TOKEN_RE, terms, overlap } from './lexical.mjs';
import { ownable, cleanOwners, cleanHighlights, mostlyPublic, itemIds, MAX_HIGHLIGHTS } from './owners.mjs';
import { confidentialFigures, figureSpans, hasPersonalCue as anyPersonalCue, personalCueIn, SECRET_TOPICS } from './sensitive.mjs';

export const MAX_TEXT = 4000;
const PH_RE = /⟦(b\d+\.m?\d+)⟧/g;
const ROOM = { zh: '会内事项', en: 'Room-only' };
const zhOf = (source) => source?.meta?.lang === 'zh';
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// ⟦ ⟧ are ours: in anything that did not come from a placeholder they are turned into plain brackets
// eslint-disable-next-line no-control-regex
const plain = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').replace(/⟦/g, '[').replace(/⟧/g, ']');

/** Thrown for every invalid decision. The message never quotes text from the meeting. */
export class ReviewError extends Error {
  constructor(code, index = null, extra = {}) { super(`${code}${index == null ? '' : ` (decision ${index + 1})`}`); this.name = 'ReviewError'; this.code = code; this.index = index; Object.assign(this, extra); }
}

// ── working form: blocks with ⟦id⟧ placeholders ──────────────────────────────────────────────────────────────────────
function toBlocks(source) {
  if (!source || typeof source !== 'object' || !Array.isArray(source.items) || !source.items.every((it) => it && typeof it === 'object')) throw new ReviewError('bad_source');
  const ids = itemIds(source.items);
  return source.items.map((it, i) => {
    const id = ids[i];
    const all = [
      ...(it.names || []).map((n) => ({ find: String(n?.token ?? ''), kind: 'name', plaintext: String(n?.realName ?? ''), public: !!n?.public, id: n?.id, category: 'name', by: n?.by || 'gate' })),
      ...(it.sensitive || []).map((s) => ({ find: String(s?.placeholderText ?? ''), kind: 'sensitive', plaintext: String(s?.plaintext ?? ''), id: s?.id, category: s?.category || 'other', by: s?.by || null })),
    ].filter((s) => s.find);
    const seals = [], used = new Set(all.map((s) => s.id).filter(Boolean));
    let n = 0, text = String(it.text ?? '').replace(/\u0001/g, ' ');
    const marks = [];
    for (const s of [...all].sort((a, b) => b.find.length - a.find.length)) { // same order as the policy: "[Person 12]" before "[Person 1]"
      if (!text.includes(s.find)) continue;
      let rep = plain(s.plaintext);
      if (!s.public) {
        let sid = new RegExp(`^${id}\\.m?\\d+$`).test(s.id ?? '') ? s.id : null;
        while (!sid) { const c = `${id}.${++n}`; if (!used.has(c)) { used.add(c); sid = c; } }
        seals.push({ id: sid, kind: s.kind, plaintext: plain(s.plaintext), category: s.category, by: s.by });
        rep = `⟦${sid}⟧`;
      }
      marks.push(rep);
      text = text.split(s.find).join(`\u0001${marks.length - 1}\u0001`);
    }
    // eslint-disable-next-line no-control-regex
    text = text.split(/(\u0001\d+\u0001)/).map((p) => (/^\u0001\d+\u0001$/.test(p) ? marks[Number(p.slice(1, -1))] : plain(p))).join('');
    return { id, topic: plain(it.topic), kind: it.kind, text, seals, provenance: [...(it.provenance || [])], origin: it.origin || 'minutes', repaired: !!it.repaired, verified: !!it.verified,
      evidence: [...(it.evidence || [])], check: it.check ? { ...it.check } : null, edited: !!it.edited, remark: it.remark === true, mseq: Number(it.mseq) || 0, owners: ownable(it.kind) ? cleanOwners(it.owners, source.speakers) : [] };
  });
}
const toSource = (source, blocks) => {
  const out = structuredClone({ ...source, items: [], highlights: shownFirst(source.highlights, blocks), showOwners: source.showOwners !== false });
  out.items = blocks.map((b) => ({ id: b.id, topic: b.topic, kind: b.kind, text: b.text, provenance: b.provenance,
    sensitive: b.seals.filter((s) => s.kind === 'sensitive').map((s) => ({ placeholderText: `⟦${s.id}⟧`, plaintext: s.plaintext, id: s.id, category: s.category, by: s.by })),
    names: b.seals.filter((s) => s.kind === 'name').map((s) => ({ token: `⟦${s.id}⟧`, realName: s.plaintext, public: false, id: s.id, by: s.by })),
    origin: b.origin, repaired: b.repaired, verified: b.verified, evidence: b.evidence, check: b.check, edited: b.edited, mseq: b.mseq, owners: b.owners, ...(b.remark ? { remark: true } : {}) }));
  return out;
};
const literal = (text) => text.replace(PH_RE, ' \u2063 '); // what is public in a block's text; the separator stops matches across a seal
const fill = (text, seals) => { const by = new Map(seals.map((s) => [s.id, s.plaintext])); return text.replace(PH_RE, (m, id) => by.get(id) ?? m); };
const canLead = (b) => !!b && mostlyPublic(literal(b.text), b.seals.map((s) => s.plaintext));
const shownFirst = (ids, blocks) => cleanHighlights(ids, (id) => canLead(blocks.find((b) => b.id === id)));
const prune = (b) => { const left = new Set([...b.text.matchAll(PH_RE)].map((m) => m[1])); b.seals = b.seals.filter((s) => left.has(s.id)); };

export const resolveSource = (source) => toSource(source, toBlocks(source));

// ── exposure check for edits ─────────────────────────────────────────────────────────────────────────────────────────
const norm = (s) => String(s).normalize('NFKC').toLowerCase().replace(/[’‘]/g, "'").replace(/\u2063/g, ' zsepz ').replace(/\s+/g, ' ').trim(); // zsepz: no match across a seal or block boundary
const wordsOf = (s) => norm(s).match(/[\p{L}\p{N}][\p{L}\p{N}'’.,%-]*/gu)?.map((w) => w.replace(/[.,'-]+$/, '')) || [];
const figsOf = (s) => new Set((String(s).normalize('NFKC').match(/\d[\d.,]*\d/g) || []).map((x) => x.replace(/,/g, '.')));
/** Pieces of a sealed text that would give it away in the clear. */
function tellTales(seal) {
  const out = new Set(), p = norm(seal.plaintext), cjk = /[\u3400-\u9fff]/.test(p);
  if (p.length >= (cjk ? 2 : 3)) out.add(p.replace(/[.。!?！？]+$/, ''));
  if (seal.kind === 'name') { for (const w of p.split(/\s+/)) if (w.length >= 3) out.add(w); if (/^[\u4e00-\u9fff]{3}$/.test(p)) out.add(p.slice(1)); return out; }
  const w = wordsOf(p);
  for (let i = 0; i + 4 <= w.length; i++) { const run = w.slice(i, i + 4).join(' '); if (terms(run).size >= 2) out.add(run); }
  if (cjk) for (const r of p.match(/[\u3400-\u9fff]{6,}/g) || []) for (let i = 0; i + 6 <= r.length; i++) out.add(r.slice(i, i + 6));
  return out;
}
function exposed(newPublic, blocks) {
  const before = norm(blocks.map((b) => `${b.topic} \u2063 ${literal(b.text)}`).join(' \u2063 ')), beforeW = ` ${wordsOf(before).join(' ')} `, beforeF = figsOf(before);
  const now = norm(newPublic), nowW = ` ${wordsOf(now).join(' ')} `, nowF = figsOf(now);
  const has = (hay, hayW, x) => (/[\u3400-\u9fff]/.test(x) ? hay.includes(x) : hayW.includes(` ${wordsOf(x).join(' ')} `));
  for (const b of blocks) for (const s of b.seals) {
    for (const x of tellTales(s)) if (wordsOf(x).length && has(now, nowW, x) && !has(before, beforeW, x)) return s.id;
    for (const f of figsOf(s.plaintext)) if (nowF.has(f) && !beforeF.has(f)) return s.id;
  }
  return null;
}

// ── applyReview ──────────────────────────────────────────────────────────────────────────────────────────────────────
export function applyReview(source, decisions = []) {
  if (!Array.isArray(decisions)) throw new ReviewError('bad_decisions');
  let blocks = toBlocks(source), highlights = source.highlights, showOwners = source.showOwners !== false;
  const room = zhOf(source) ? ROOM.zh : ROOM.en;
  decisions.forEach((d, i) => {
    const bad = (code, extra) => { throw new ReviewError(code, i, extra); };
    if (!d || typeof d !== 'object') bad('bad_decision');
    const block = () => blocks.find((b) => b.id === d.blockId) || bad('unknown_block');
    const addSeal = (b, plaintext) => { const id = `${b.id}.m${++b.mseq}`; b.seals.push({ id, kind: 'sensitive', plaintext, category: 'organiser', by: 'organiser' }); return `⟦${id}⟧`; };
    switch (d.type) {
      case 'unseal': {
        const b = blocks.find((x) => x.seals.some((s) => s.id === d.sealId)) || bad('unknown_seal');
        b.text = fill(b.text, b.seals.filter((s) => s.id === d.sealId));
        break;
      }
      case 'seal': {
        const b = block(), { start, end } = d;
        if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > b.text.length || start >= end) bad('bad_range');
        for (const m of b.text.matchAll(PH_RE)) { const a = m.index, z = a + m[0].length; if (start < z && end > a && !(start <= a && end >= z)) bad('range_cuts_seal', { sealId: m[1] }); }
        const cut = b.text.slice(start, end);
        if (!literal(cut).replace(/[\s\u2063\p{P}]/gu, '')) bad('nothing_to_seal');
        b.text = b.text.slice(0, start) + addSeal(b, fill(cut, b.seals)) + b.text.slice(end);
        break;
      }
      case 'sealBlock': {
        const b = block();
        b.topic = room;
        if (/^⟦b\d+\.m?\d+⟧$/.test(b.text.trim())) break; // already sealed whole
        b.text = addSeal(b, fill(b.text, b.seals));
        break;
      }
      case 'edit': {
        const b = block();
        if (d.text === undefined && d.topic === undefined) bad('bad_text');
        for (const k of ['text', 'topic']) if (d[k] !== undefined && (typeof d[k] !== 'string' || !d[k].trim() || d[k].length > (k === 'text' ? MAX_TEXT : 200))) bad(`bad_${k}`);
        const own = new Set(b.seals.map((s) => s.id));
        const text = d.text === undefined ? b.text : d.text.trim(), topic = d.topic === undefined ? b.topic : d.topic.trim();
        for (const m of text.matchAll(PH_RE)) if (!own.has(m[1])) bad('unknown_placeholder');
        if (/[⟦⟧]/.test(text.replace(PH_RE, '')) || /[⟦⟧]/.test(topic)) bad('unknown_placeholder');
        const leak = exposed(`${topic} \u2063 ${literal(text)}`, blocks);
        if (leak) bad('exposes_sealed', { sealId: leak });
        // eslint-disable-next-line no-control-regex
        const cleanText = (s) => s.replace(/[\u0000-\u001f\u007f]+/g, ' ');
        if (cleanText(text) !== b.text) { b.repaired = false; b.verified = false; b.check = null; b.edited = true; }
        b.text = cleanText(text); b.topic = cleanText(topic);
        break;
      }
      case 'drop': { const b = block(); blocks = blocks.filter((x) => x !== b); break; }
      case 'keep': { block().remark = false; break; }
      case 'owners': {
        const b = block();
        if (!ownable(b.kind)) bad('not_a_task');
        b.owners = cleanOwners(d.owners, source.speakers, { strict: true }) || bad('bad_owner');
        break;
      }
      case 'showOwners': { if (typeof d.on !== 'boolean') bad('bad_flag'); showOwners = d.on; break; }
      case 'highlights': {
        if (!Array.isArray(d.ids) || d.ids.length > MAX_HIGHLIGHTS || !d.ids.every((id) => canLead(blocks.find((b) => b.id === id)))) bad('bad_highlight');
        highlights = d.ids;
        break;
      }
      default: bad('unknown_type');
    }
    blocks.forEach(prune);
    highlights = shownFirst(highlights, blocks); // gone is gone: a point sealed and then opened again does not come back by itself
  });
  return toSource({ ...source, highlights, showOwners }, blocks);
}

// ── buildReview ──────────────────────────────────────────────────────────────────────────────────────────────────────
const REASON = {
  party: 'The name of a customer, supplier, partner or deal.',  internal: 'An internal figure, a customer or partner, or business that is not public yet.', personal: 'Personal, family or health matter, or the reason for an absence.', unpublished: 'A result or figure somebody asked to keep inside the group.',
  'money-person': 'Money tied to one identifiable person.', identifying: 'A detail that could single out one member of a small group.',
  name: 'The name of a private person.', figure: "A speaker's own figure.", role: "The statement gives away the speaker's role.",
  withheld: "Ember's checks removed this statement from the public minutes.", omitted: 'A private matter that the public minutes leave out.',
  organiser: 'You sealed this.', other: 'Marked as room-only.',
};
const BY = { backstop: ' Sealed by a keyword rule alone; the model did not ask for it.', model: ' The model asked for this; no keyword rule confirms it.', both: ' The model and a keyword rule agree.', gate: '', organiser: '' };
const CONFIDENCE = { both: 'high', organiser: 'high', gate: 'medium', model: 'medium', backstop: 'low' };

const EN_NUM = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
/** Every number in a text, digits or English words ("two hundred", "twelve and a half"). */
export function numbersIn(text) {
  const out = new Set(), s = String(text ?? '').normalize('NFKC').toLowerCase()
    .replace(/(\d);\s+(\d{3})(?!\d)/g, '$1$2').replace(/(\d);\s+(\d)/g, '$1.$2'); // the gate splits long runs: "6; 800", "71; 4"
  for (const m of s.match(/\d[\d,]*(?:\.\d+)?/g) || []) out.add(Number(m.replace(/,/g, '')));
  let cur = null, half = false;
  const flush = () => { if (cur != null) { out.add(cur); } cur = null; half = false; };
  for (const w of s.match(/[a-z]+|[^a-z\s-]/g) || []) {
    if (w in EN_NUM) cur = cur == null ? EN_NUM[w] : cur + EN_NUM[w];
    else if (w === 'hundred') cur = (cur ?? 1) * 100;
    else if (w === 'thousand') cur = (cur ?? 1) * 1000;
    else if (cur != null && (w === 'and' || w === 'a')) half = true;
    else if (w === 'half' && cur != null && half) { cur += 0.5; flush(); }
    else flush();
  }
  flush();
  return out;
}
const ABSENT = /\b(?:away from (?:\w+ ){0,3}meeting|(?:will|would|may|might|to) be (?:away|absent|out|gone|unavailable|on leave)|(?:is|are|while) (?:\w+ ){0,3}(?:away|absent|on leave|unavailable)|absence|absent|on leave|(?:given|during|because of|due to|before|after) (?:\w+ ){0,3}leave\b|before (?:leaving|departure|(?:he|she|they|you|someone|anyone) (?:go|goes|leaves?))|slow on email|(?:cannot|can't|unable to|will not|won't|not) (?:be able to )?(?:attend|come|make it|be at)|miss(?:es|ing)? (?:the|next|this) (?:\w+ )?meeting)\b|请假|缺席|不在(?=[，。；\s]|$)|休假|离开几|不能来|来不了/i;
const ROLE = /\b(?:the|our|a|an) (?:only |new(?:est)? |junior |senior )?(?:chair|organi[sz]er|PI|postdoc|director|head of|team lead|lead author|intern|PhD student|professor|assistant)\b|\bthe only (?:one|person|participant|member)\b|主持人|组织者|导师|博后|实习生|唯一/i;
// a later line by somebody else that objects, or anybody conceding: the claim may state something that did not stand
const OBJECTS = /\b(?:I disagree|I don['’]t agree|not (?:true|quite|right|correct)|that['’]s wrong|(?:is|was) wrong|correction)\b|不同意|不对|不完全同意|不是这样/i;
const CONCEDES = /\b(?:I (?:didn['’]t|did not) know|(?:does|did) change things|I stand corrected|I was wrong|I take (?:that|it) back|my mistake|you['’]re right)\b|我不知道|我之前不知道|我错了|你说得对|收回/i;
const HEDGED = /\b(?:view|argued|suggest\w*|concern\w*|proposed|claimed|counter-?\w*|objection|noted|disput\w*)\b|认为|建议|担心|主张|质疑/i;
const ONE_VIEW = /\b(?:one|a|another|the other) (?:\w+[ -])?(?:view|opinion|position|argument|suggestion|proposal|concern)\b|一种(?:看法|观点|意见)/i;
const FIRST = /(?<![\p{L}'’"“])(?:I|I'm|I'd|I'll|I've|my|mine|myself)(?![\p{L}])|我(?!们)/u;
const SINGLE = /\b(?:one|a|another|a named) (?:participant|member|person|colleague|attendee)\b|\bsomeone\b|一位|某位|某人/i;
const NEG = /\b(?:not|no|never|none|without|cannot|neither|nor)\b|n['’]t\b|不|没|未|无/i;
const DECIDED = /\b(?:decision|decid\w+|agree[ds]?|agreement|let['’]?s|approved?|settled|we (?:will|['’]ll|run|go)|we['’]ll|stays?|make that)\b|决定|同意|定了|就这么|那就/i;
const TASK = /\b(?:will|['’]?ll|can you|could you|please|need(?:s)? to|by (?:mon|tues|wednes|thurs|fri|satur|sun)day|by \w+ \d+|due|owns?|send|have to|going to)\b|['’]ll\b|请|负责|之前|前交|要/i;
const NOT_A_NAME = new Set('january february march april may june july august september october november december monday tuesday wednesday thursday friday saturday sunday english chinese room-only ember decision'.split(' '));
// 小周, 老王: how colleagues are called in Chinese; not a speaker label, so the masking does not know them
export const NICK_ZH = /(?<![\u4e00-\u9fff大中从])[小老][王李张刘陈杨黄赵吴周徐孙马朱胡郭何林罗郑梁谢宋唐许韩冯邓曹彭曾萧田董袁潘蒋蔡余杜叶程苏魏吕丁任沈姚卢姜崔钟谭陆汪范石廖贾夏韦付方邹熊孟秦邱侯江尹薛闫段雷](?![\u4e00-\u9fff]{0,1}(?:期|末|年|会|边|围|面|里|程|块|学))|(?<=[留请让找跟和与由给叫问是])[小老][王李张刘陈杨黄赵吴周徐孙马朱胡郭何林罗郑梁谢宋唐许韩冯邓曹彭曾萧田董袁潘蒋蔡余杜叶程苏魏吕丁任沈姚卢姜崔钟谭陆汪范石廖贾夏韦付方邹熊孟秦邱侯江尹薛闫段雷]/gu;
const AFTERWARDS = /(?:其他|其余|部分)(?:的)?(?:人|人员|同事|参会者|成员|与会者)?[^，。]{0,4}(?:离会|离开|退出|下线|离场)(?:之|以)?后|小范围(?:讨论|会议|沟通)|\bafter (?:the )?(?:others|rest|other participants|everyone else)\b[^.]{0,16}\b(?:left|dropped|leave)/i;
const SEVERITY = { high: 3, medium: 2, low: 1 };

function scorer(source) {
  const lines = (source.lines || []).map((l) => ({ speaker: String(l?.speaker ?? ''), text: String(l?.text ?? '') }));
  const T = lines.map((l) => terms(l.text));
  return { lines, match(text, given, sure = false) {
    const c = terms(text), score = T.map((t) => overlap(c, t)), top = Math.max(0, ...score);
    const lex = top >= 0.2 ? score.map((s, i) => [s, i]).filter(([s]) => s >= Math.max(0.25, 0.7 * top)).sort((a, b) => b[0] - a[0]).slice(0, 3).map(([, i]) => i) : [];
    const mine = (given || []).filter((i) => Number.isInteger(i) && i >= 0 && i < lines.length);
    // a verified sentence comes with the lines it was written from and checked against: no guessing by shared words
    const idx = [...new Set(sure && mine.length ? mine : [...mine, ...(mine.length >= 2 ? lex.slice(0, 1) : lex)])].slice(0, sure ? 8 : 5).sort((a, b) => a - b);
    const joined = new Set(idx.flatMap((i) => [...T[i]]));
    return { idx, mine, support: overlap(c, joined) };
  } };
}

/**
 * buildReview(source) → {summary, blocks, flags, highlights:[block id], showOwners}
 *   basis: 'transcript' | 'minutes' (another AI wrote them; `evidence` is then the original sentence and nothing checks its truth)
 *   summary: {lines, blocks, sealed, needsAttention, checked}   needsAttention = blocks with a high or medium flag;
 *            checked = the second accuracy pass by the model ran (false: no model, or it failed)
 *   blocks:  [{id, topic, kind, text, seals:[{id, kind, plaintext, reason, category, confidence}], evidence:[{speaker, text}],
 *              flags:[{code, severity:'high'|'medium'|'low', detail, sealId?}], edited, owners:[{label|null, name}]}]
 *   flags:   the same shape, about the title.
 */
export function buildReview(source) {
  const given = source.basis === 'minutes', blocks = toBlocks(source), { lines, match } = scorer(source), hasPersonalCue = lines.length ? personalCueIn(lines) : anyPersonalCue;
  const figs = confidentialFigures(lines), allText = lines.map((l) => l.text).join('\n'), allNums = numbersIn(allText);
  const labels = (source.speakers || []).map(String);
  const privateNames = [...new Set([...(source.privateNames || []), ...labels, ...labels.flatMap((l) => l.split(/\s+/)), ...blocks.flatMap((b) => b.seals.filter((s) => s.kind === 'name').map((s) => s.plaintext))])]
    .map((n) => String(n).trim()).filter((n) => n.length >= 2 && !/^(?:unknown|speaker|participant|guest|\d+)$/i.test(n)).sort((a, b) => b.length - a.length);
  const nameRe = (n) => (/[\u3400-\u9fff]/.test(n) ? new RegExp(esc(n)) : new RegExp(`(?<![\\p{L}\\p{N}])${esc(n)}(?![\\p{L}\\p{N}])`, 'u'));
  const seen = (t) => privateNames.filter((n) => nameRe(n).test(t));
  const spokenLower = new Set(allText.match(/(?<![\p{L}])[a-z][a-z'’-]+/gu) || []);
  const known = new Set((source.publicNames || []).flatMap((n) => String(n).split(/\s+/)));
  const strangers = (t) => [...new Set([...t.matchAll(/(?<=[\p{Ll}\p{N},;:)]\s+)(?<![\p{L}])(\p{Lu}[\p{Ll}'’-]{2,})(?![\p{L}])/gu)].map((m) => m[1].replace(/['’]s$/, '')))]
    .filter((w) => !NOT_A_NAME.has(w.toLowerCase()) && !spokenLower.has(w.toLowerCase()) && !privateNames.includes(w) && !known.has(w));
  let needsAttention = 0, sealed = 0;
  const out = blocks.map((b) => {
    const pub = literal(b.text).replace(/\u2063/g, ' ').replace(/\s+/g, ' ').trim(), whole = !pub.replace(/[\p{P}\s]/gu, ''), full = fill(b.text, b.seals);
    const { idx, mine, support } = match(full, b.evidence, b.verified), sure = b.verified;
    const evidence = idx.map((i) => lines[i]), said = evidence.map((l) => l.text).join('\n');
    const flags = [], flag = (code, severity, detail, extra = {}) => flags.push({ code, severity, detail, ...extra });
    // — what the outside can read —
    const names = seen(`${b.topic} \u2063 ${pub}`);
    if (names.length) flag('name-in-public', 'high', `A private name is still in the public text: ${names[0]}.`);
    const maybe = [...strangers(`${b.topic}. ${pub}`), ...new Set(`${b.topic} ${pub}`.match(NICK_ZH) || [])];
    // when the model has already looked for names of absent people, an unknown capitalised word is mostly a product or an event
    if (maybe.length) flag('possible-name', source.namesChecked && !maybe.some((x) => /[\u4e00-\u9fff]/.test(x)) ? 'low' : 'medium', `Is this a private person's name? ${maybe.slice(0, 3).join(', ')}`);
    if (figureSpans(`${b.topic} ${pub}`, figs).length) flag('confidential-figure', 'high', 'A figure somebody asked to keep inside the group is public.');
    if (hasPersonalCue(`${b.topic} ${pub}`)) flag('personal-in-public', 'high', 'The public text touches on a personal, family or health matter.');
    if (SECRET_TOPICS.some((re) => re.test(`${b.topic} ${pub}`))) flag('sensitive-topic', 'medium', 'Money from investors, dismissals, takeovers or legal action: should outsiders read this?');
    if (ABSENT.test(pub)) flag('identifiable', 'medium', 'Someone being away is easy to match to a person in a small group.');
    else if (ROLE.test(pub) || FIRST.test(pub)) flag('identifiable', 'medium', 'The wording points at one person (a role, or the first person).');
    else if (SINGLE.test(pub)) flag('single-person', 'low', 'About one unnamed person; people who know the group may guess who.');
    // — is it accurate? —
    if (b.check?.ok === false) flag('disputed', 'high', b.check.issue || 'A second check by the model found this claim inaccurate.');
    if (b.remark) flag('remark', 'high', 'A remark about how a person behaved, not about the matter. Leave it out?');
    if (given && AFTERWARDS.test(full)) flag('after-others-left', 'high', 'This seems to have been said after others had left the meeting.');
    if (lines.length && !given) {
      if (!evidence.length || (support < 0.34 && !mine.length)) flag('weak-evidence', 'medium', 'No line of the transcript clearly supports this.');
      else if (source.checked && b.check && !mine.length) flag('weak-evidence', 'medium', 'The second check named no line that supports this; the lines shown only share words with it.');
      const nums = /[零〇一二三四五六七八九十百千万]/.test(said) ? [] : [...numbersIn(full)].filter((n) => n >= 3 && !numbersIn(said).has(n));
      if (evidence.length && nums.length) flag('number-mismatch', nums.some((n) => !allNums.has(n)) ? 'high' : sure ? 'low' : 'medium', `Not in the lines shown: ${nums.join(', ')}.`);
      if (evidence.length && NEG.test(full) && !NEG.test(said)) flag('negation', b.check?.ok || sure ? 'low' : 'medium', 'The claim says "not", the lines do not.');
      if (evidence.length && !sure && b.kind === 'decision' && !DECIDED.test(said)) flag('kind-unsure', 'medium', 'Listed as a decision, but the lines do not show one.');
      if (evidence.length && !sure && b.kind === 'todo' && !TASK.test(said)) flag('kind-unsure', 'medium', 'Listed as a task, but the lines do not show anyone taking it on.');
      const after = [...new Set(idx.flatMap((i) => [i + 1, i + 2]))].filter((i) => i < lines.length && !idx.includes(i)).map((i) => lines[i]);
      if (!HEDGED.test(full) && b.kind !== 'decision' && after.some((l) => CONCEDES.test(l.text) || (OBJECTS.test(l.text) && !evidence.some((e) => e.speaker === l.speaker)))) flag('contested', sure ? 'low' : 'medium', 'Someone objected or conceded right after this was said; check that it still stood.');
      const oneView = ONE_VIEW.test(full) && !(sure && /\b(?:another|the other|others)\b|另一|也有/i.test(full)); // "one view …; another …" keeps them apart
      if (new Set((mine.length ? mine : idx).map((i) => lines[i].speaker)).size > 1) flag('several-speakers', oneView && !sure ? 'medium' : 'low', oneView ? 'Presented as one view, but drawn from more than one speaker.' : 'Drawn from more than one speaker; check that their points are not merged.');
    }
    if (b.repaired) flag('rewritten', 'medium', 'Ember found an error in its first version and rewrote this.');
    // — is it sealed for a good reason? —
    for (const s of b.seals) if (s.by === 'backstop') flag('keyword-seal', 'medium', 'Sealed by a keyword rule alone; it may be harmless.', { sealId: s.id });
    if (whole && b.origin === 'deleted-by-gate') flag('withheld', 'low', 'Removed from the public minutes by an automatic check; only the room sees it.');
    flags.sort((x, y) => SEVERITY[y.severity] - SEVERITY[x.severity]);
    if (flags.some((f) => SEVERITY[f.severity] >= 2)) needsAttention++;
    sealed += b.seals.length;
    return { id: b.id, topic: b.topic, kind: b.kind, text: b.text,
      seals: b.seals.map((s) => ({ id: s.id, kind: s.kind, plaintext: s.plaintext, reason: (REASON[s.category] || REASON.other) + (BY[s.by] || ''), category: s.category, confidence: CONFIDENCE[s.by] || 'medium' })),
      evidence: evidence.map((l) => ({ ...l })), flags, edited: b.edited, owners: b.owners, ...(b.remark ? { remark: true } : {}) };
  });
  const title = String(source.meta?.title ?? ''), flags = [];
  const inTitle = seen(title);
  if (inTitle.length) flags.push({ code: 'name-in-title', severity: 'high', detail: `The title is public and contains a private name: ${inTitle[0]}.` });
  else if ((source.parties || []).some((n) => title.includes(n))) flags.push({ code: 'party-in-title', severity: 'medium', detail: 'The title is public and names a customer, supplier or partner.' });
  else if (hasPersonalCue(title)) flags.push({ code: 'personal-in-title', severity: 'high', detail: 'The title is public and touches on a personal matter.' });
  return { basis: given ? 'minutes' : 'transcript', summary: { lines: lines.length, blocks: out.length, sealed, needsAttention, checked: !!source.checked }, blocks: out, flags, highlights: shownFirst(source.highlights, blocks), showOwners: source.showOwners !== false };
}

/** Split review text for rendering: [{text, start, end} | {sealId, start, end}] (offsets as `seal` decisions need them). */
export function reviewParts(text) {
  const out = []; let last = 0;
  for (const m of String(text).matchAll(PH_RE)) {
    if (m.index > last) out.push({ text: text.slice(last, m.index), start: last, end: m.index });
    out.push({ sealId: m[1], start: m.index, end: m.index + m[0].length });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), start: last, end: text.length });
  return out;
}
export { TOKEN_RE };
