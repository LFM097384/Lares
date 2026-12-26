// Ember Seal · from minutes that another AI wrote to a source for the review (Node only: reads the gate's list of public figures).
//
//   processMinutes({text, title, date, lang, llm, organiserKey, onProgress}) → Promise<{source}>
//
// The wording and the order are the original's. What changes, sentence by sentence:
//   · "张三认为…" → "有人认为…"; that it was 张三 goes into the provenance, which the policy seals to 张三 alone;
//   · the owner of a task leaves the sentence and becomes its owner (responsible.mjs does the same for a transcript);
//   · private matters, internal figures, customers and the names of other private people become room-only seals;
//   · remarks of the AI about people ("王五显得心不在焉") become blocks marked `remark`: the organiser leaves them out or keeps
//     them on purpose; a source with an unanswered one cannot be published (server/app.mjs).
// There is no transcript, so nothing here checks whether the original is right; source.basis = 'minutes' says so, and
// source.lines holds the original sentences. Two calls: a reader who sorts, and a second one who gets only what would be public.
// Rules work on their own as well (no model). People already known are masked before anything is sent.
import { chatJSON } from '../core/gate/llm.mjs';
import { PUBLIC_FIGURES } from '../core/gate/l1.mjs';
import { dominantLang } from '../core/gate/guard.mjs';
import { POLICY } from './policy.mjs';
import { hasPersonalCue, personalSpans, readableSeals, SECRET_TOPICS } from './sensitive.mjs';
import { pickHighlights } from './responsible.mjs';
import { cleanOwners, cleanHighlights, mostlyPublic } from './owners.mjs';
import { NICK_ZH } from './review.mjs';
import { parseMinutes, personLike } from './minutes-text.mjs';
import { findParties, partiesByRule, partySpans, isOpenName } from './parties.mjs';
import { b64u, randomBytes } from './util.mjs';

const PUB = new Set(PUBLIC_FIGURES), esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const cjk = (s) => /[\u3400-\u9fff]/.test(s), solid = (s) => String(s).replace(/\[(?:room-only|name|人物|Person) ?\d+\]/g, '').replace(/[\s\p{P}\p{S}]/gu, '').length;
const TOK = /\[(?:Person |人物)\d+\]/g;

/** Remarks about how somebody behaved, not about the matter. */
export const REMARK = [
  /(?:显得|看起来|看上去|似乎|表现(?:得|出)|神情|语气|态度|情绪)[^，。；]{0,10}(?:心不在焉|不耐烦|慌乱|慌张|紧张|敷衍|消极|冷淡|激动|犹豫|不满|强硬|尴尬|不屑|焦虑|疲惫|抵触|傲慢|迟疑|不自信|不情愿|急躁|被动|生硬)/,
  /心不在焉|圆滑|(?:避开|回避|绕开|岔开)了?[^，。]{0,12}(?:问题|话题|追问)|偷换概念|甩锅|踢皮球|皮球踢|打太极|和稀泥|搪塞|顾左右而言他|答非所问|缺乏(?:兴趣|准备|热情|诚意|耐心)|兴趣(?:不大|缺缺)|气氛[^，。]{0,8}(?:尴尬|紧张|僵|火药味|沉闷|微妙)|情绪(?:激动|低落)|不以为然|当场识破/,
  /\b(?:seem(?:ed|s)|appear(?:ed|s)|look(?:ed|s)|sound(?:ed|s)|became|was (?:visibly|clearly|somewhat|rather|quite)|came across as)\s+(?:[\w-]+\s+){0,2}(?:distracted|nervous|defensive|impatient|annoyed|irritated|hesitant|uninterested|disengaged|bored|frustrated|evasive|unprepared|anxious|dismissive|angry|tense|reluctant|uncomfortable)\b/i,
  /\b(?:dodg(?:ed|ing)|evad(?:ed|ing)|sidestepp(?:ed|ing)|deflect(?:ed|ing))\b/i, /\black(?:ed|s)? (?:of )?(?:interest|enthusiasm|preparation|confidence|engagement)\b/i, /\b(?:atmosphere|mood|tone)\b[^.]{0,20}\b(?:tense|awkward|heated|uneasy|cold)\b/i,
];
const isRemark = (s) => REMARK.some((re) => re.test(s));
// money, margins, discounts: in the minutes of a firm these are internal unless the organiser opens them
const N = '(?:\\d+(?:,\\d{3})*(?:\\.\\d+)?|[零〇一二两三四五六七八九十百千半]+(?:点[零〇一二三四五六七八九]+)?)';
const MONEY = [new RegExp(`(?:[¥￥$€£]\\s*)${N}(?:\\s*(?:万|亿|k|m|bn|million|billion|thousand))?(?:元)?`, 'gi'), new RegExp(`${N}\\s*(?:万元|亿元|万亿|亿|万(?!人|字|次|名|件|份|册|张|个|套|家|台|公里|步|用户|粉丝|物)|元(?!旦|素|件|月)|块钱|美元|欧元|港币|美金)`, 'g'), /\b\d[\d,.]*\s*(?:k|m|bn|million|billion|thousand)?\s*(?:dollars|euros|pounds|usd|eur|gbp|rmb|cny)\b/gi, /\b\d[\d,.]*\s*(?:million|billion)\b/gi];
const RATE = new RegExp(`(?:百分之${N}|${N}\\s*(?:%|％|个点|percent\\b|per cent\\b))|[一二三四五六七八九\\d.]{1,3}折`, 'gi');
const FINANCE = /利润|毛利|净利|营收|收入|成本|折|涨价|降价|提价|报价|价格|房租|月租|租金|佣金|提成|预算|股份|股权|持股|回款|薪|margin|profit|revenue|discount|budget|price|cost|equity|commission|rent\b/i;
const CONTACT = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}|(?<!\d)(?:\+?86[- ]?)?1[3-9]\d(?:[- ]?\d{4}){2}(?!\d)|(?<![\d.,-])(?!20\d\d-\d\d-\d\d)\+?\d[\d ()-]{8,16}\d(?![\d.,-])|(?<!\d)\d{17}[\dXx](?!\d)/gu;
const cue = (s) => hasPersonalCue(/(?:住|去|到|在|进|送)(?:了)?医院|住院/.test(s) ? s : String(s).replace(/医院/g, '')) && !/^(?:奖金|工资)(?:制度|方案)$/.test(s);

const SORT = `You prepare minutes that another AI wrote, so that they can be sent to people who were not in the meeting. You get numbered SENTENCES of these minutes. Names that are already known are tokens such as [Person 2] or [人物2]. You do not rewrite anything; you only point at things. Return:
1. "names": every other personal name in the sentences, exactly as written, also surnames with a title (刘主任, 王总), nicknames (小周) and first names. "public": true only for a public figure or the author of a published work. Not: places, organisations, products.
2. "said": sentences that tell who thought, said, asked, presented, reported or argued something: "i" and "who": the tokens or names of these people, exactly as written. Not the people a task is given to, and not people who are only talked about.
3. "remarks": what the AI says about how a person behaved, felt or came across, instead of what was said: distracted, evasive, nervous, defensive, "dodged the question", "shifted the blame", 心不在焉, 圆滑地避开, 偷换概念, 气氛尴尬. "i" and "t": the exact words of this part of the sentence, whole clauses. Not: that people disagreed, that something was left open, or that somebody is worried about a matter.
4. "seal": what outsiders should not read: "i", "t" = the shortest exact words that must go, "c":
   "personal": somebody's private life: health, family, relationships, pay, the reason for an absence, a complaint about a person, performance or dismissal of a person;
   "internal": internal figures (turnover, margin, cost, price, budget, salary, a discount) and business that is not public yet (layoffs, a takeover, a contract under negotiation), and the names of customers, suppliers and partners.
   Not internal: dates, deadlines, numbers of people, pieces or hours, the subject of the meeting, ordinary plans and tasks, public institutions and places in general.
5. "owners": for sentences marked [task] or [decided] that say in their own words who does it: "i" and "who".
Copy all words exactly, character by character. Output only JSON: {"names":[{"n":"...","public":false}],"said":[{"i":3,"who":["[Person 1]"]}],"remarks":[{"i":5,"t":"..."}],"seal":[{"i":7,"t":"...","c":"internal"}],"owners":[{"i":9,"who":["[Person 2]"]}]}`;
const SECOND = `You are the last reader before minutes are sent to outsiders and to the whole company. You get numbered SENTENCES; [sealed] stands for words that are already hidden. Look for what was overlooked. For each find: "i", "t" = the shortest exact words, "c":
"name": the name of a private person (also a surname with a title, a nickname); not public figures, places, organisations;
"personal": somebody's health, family, relationships, pay, reason for an absence, a complaint about a person, or how good a person's work is;
"internal": an internal figure (turnover, margin, cost, price, budget, discount), a customer, supplier or partner by name, layoffs, a takeover, a contract under negotiation;
"remark": a judgement about how somebody behaved, felt or came across.
Do not object to dates, deadlines, ordinary plans, tasks, numbers of people or things, "a participant", 有人, 一位参会者. Usually there is little or nothing.
Output only JSON: {"found":[{"i":4,"t":"...","c":"name"}]}`;

/** What a person may be called in the text. */
function formsOf(n) {
  if (cjk(n)) return /^[\u4e00-\u9fff]{3}$/.test(n) ? [n, n.slice(1)] : [n];
  const w = n.split(/\s+/); return w.length > 1 ? [n, w[0], ...(w.at(-1).length > 2 ? [w.at(-1)] : [])] : [n];
}
const SPEECH = '(?:认为|觉得|指出|提出|提到|表示|建议|强调|担心|主张|质疑|反对|补充|说(?:明|会|，|：)?|介绍|汇报|反馈|分享|解释|回应|同意|支持|希望|要求|询问|提醒|总结|透露|试图|询问|问|答)';
const SPEECH_EN = '(?:said|says|suggest\\w*|propos\\w*|argu\\w*|not(?:ed|es)|ask\\w*|(?:dis)?agree\\w*|explain\\w*|rais\\w*|express\\w*|mention\\w*|confirm\\w*|present\\w*|report\\w*|recommend\\w*|emphasi\\w*|highlight\\w*|pointed out|shar(?:ed|es)|stat(?:ed|es)|warn\\w*|worr\\w*|felt|feels|thought|thinks|believ\\w*|want\\w*|seem\\w*|appear\\w*|dodg\\w*|became|showed|requested|introduced|described|questioned|offered to)';
const SPLIT_ZH = '(?:[、和与跟及]|以及)', T1 = '\\[(?:Person |人物)\\d+\\]';
/** The names of `who` (tokens) out of a sentence, everything else as it is: "有人认为…", "One participant suggested…". */
export function unattribute(text, who, lang) {
  let s = text; const set = [...who], one = set.map(esc).join('|'); if (!one) return s;
  if (lang === 'zh') {
    s = s.replace(new RegExp(`(?:${T1})(?:${SPLIT_ZH}(?:${T1}))+`, 'g'), (m) => ((m.match(TOK) || []).every((t) => who.has(t)) ? '几位参会者' : m));
    let n = 0; const seen = new Map();
    return s.replace(new RegExp(`(^|[，。；！？：:、\\s]|但是?|而|同时|随后|不过)?(${one})`, 'g'), (all, pre, t, off) => {
      const start = off === 0 || !!pre, after = s.slice(off + all.length);
      if (start && new RegExp(`^(?:则|也|还|又|都|进一步|随后|最后|明确|特别|就|在|对)?[^，。]{0,8}?${SPEECH}`).test(after)) { const w = seen.get(t) || (seen.size ? '另有人' : '有人'); seen.set(t, w); return `${pre || ''}${w}`; }
      return `${pre || ''}${seen.has(t) ? '这位参会者' : n++ ? '另一位参会者' : '一位参会者'}`;
    });
  }
  s = s.replace(new RegExp(`(?:${T1})(?:, (?:${T1}))*(?:,? and (?:${T1}))`, 'g'), (m, off) => { const l = m.match(TOK); return l.every((t) => who.has(t)) ? (off && !/[.!?:]\s*$/.test(s.slice(0, off)) ? 't' : 'T') + (l.length === 2 ? 'wo participants' : 'hree or more participants').replace(/^hree or more/, l.length === 3 ? 'hree' : 'he') : m; });
  const seen = new Map();
  return s.replace(new RegExp(one, 'g'), (t, off) => {
    const w = seen.has(t) ? 'this participant' : seen.size ? 'another participant' : 'one participant'; seen.set(t, w);
    return /(?:^|[.!?:]\s*)$/.test(s.slice(0, off)) ? w[0].toUpperCase() + w.slice(1) : w;
  });
}
/** Take a remark out of a sentence. → {rest|null, remark}; rest = null when nothing worth keeping is left. */
export function cutRemark(text, words) {
  const at = text.indexOf(words); if (at < 0) return { rest: text, remark: null };
  const z = cjk(text), cuts = z ? /[，,；;。！？]/ : /[,;.!?](?=\s|$)/;
  let a = at, b = at + words.length;
  while (a > 0 && !cuts.test(text.slice(a - 1, a + 1).slice(0, z ? 1 : 2))) a--;
  while (b < text.length && !cuts.test(z ? text[b] : text.slice(b, b + 2))) b++;
  const remark = text.slice(a, b).trim(), end = /[。.！!？?]$/.exec(text)?.[0] || '';
  const rest = `${text.slice(0, a).replace(/[，,；;、\s]+$/, '')}${text.slice(b).replace(/^[，,；;、\s]+/, a ? (z ? '，' : ', ') : '').replace(/^[，,]\s*(?=[。.！!？?]?$)/, '')}`.replace(/^[，,、\s]+/, '').replace(/[，,；;]\s*([。.]?)$/, '$1');
  const left = rest.replace(TOK, '').replace(/[\s\p{P}\p{S}]/gu, '').length;
  if (left < (z ? 8 : 18) || /^(?:when|while|after|because|as)\b|^(?:对|在|当|面对)/i.test(rest) && left < (z ? 14 : 40)) return { rest: null, remark: text };
  return { rest: end && !rest.endsWith(end) ? rest.replace(/[，,；;。.]$/, '') + end : rest, remark };
}

export async function processMinutes({ text, title = 'Meeting', date = null, lang = null, llm = null, organiserKey = null, onProgress = () => {} } = {}) {
  const step = (s) => { try { onProgress(s); } catch { /* */ } };
  const P = parseMinutes(text);
  if (!P.items.length) throw new Error('processMinutes: nothing in it');
  step('denaming');
  const L = lang === 'en' || lang === 'zh' ? lang : dominantLang(P.items.map((x) => x.text)), TOKEN = (i) => (L === 'zh' ? `[人物${i}]` : `[Person ${i}]`);
  const people = [], tokenOf = new Map(); // {token, name, there, public}
  const know = (name, there) => { let p = people.find((x) => x.name === name || (!there && formsOf(x.name).includes(name))); if (!p) { p = { name, there, token: TOKEN(people.length + 1), public: PUB.has(name) }; people.push(p); tokenOf.set(p.token, p); } if (there) p.there = true; return p; };
  for (const n of P.people) if (!PUB.has(n)) know(n, true);
  let RE = null, byForm = new Map();
  const learn = () => {
    byForm = new Map(); const seen = new Map();
    for (const p of people) if (!p.public) for (const [k, f] of formsOf(p.name).entries()) { if (k && (seen.has(f) || f.length < 2)) { if (seen.get(f) !== p && byForm.get(f)?.name !== f) byForm.delete(f); continue; } seen.set(f, p); byForm.set(f, p); }
    // 高总, 刘主任: the surname of exactly one of them
    const alt = [...byForm.keys()].sort((a, b) => b.length - a.length).map((f) => (cjk(f) ? esc(f) : `(?<![\\p{L}\\p{N}@])${esc(f)}(?![\\p{L}\\p{N}@])`));
    RE = alt.length ? new RegExp(alt.join('|'), 'gu') : null;
  };
  learn();
  const mask = (s) => (RE ? String(s).replace(RE, (m) => byForm.get(m)?.token ?? m) : String(s));
  const unmask = (s) => String(s).replace(TOK, (t) => tokenOf.get(t)?.name ?? t);
  const token = (raw) => { const s = String(raw ?? '').trim(); return tokenOf.has(s) ? s : byForm.get(s)?.token || null; };

  // the gate knows nobody in the text itself: names the rules can see (小周, 刘主任)
  const found = new Set(P.items.flatMap((x) => [...(x.orig.match(NICK_ZH) || []), ...(x.orig.match(/(?<![\u4e00-\u9fff])[\u4e00-\u9fff]?(?:客户方|对方)?([\u4e00-\u9fff])(?:总|主任|经理|老师|工程师|院长|校长|医生|律师|书记|局长|处长|科长)(?![\u4e00-\u9fff]{0,1}(?:办|室|会))/g) || []).map((m) => m.replace(/^.*?(?=[\u4e00-\u9fff](?:总|主任|经理|老师|工程师|院长|校长|医生|律师|书记|局长|处长|科长)$)/, ''))]).filter((n) => personLike(n.slice(0, 1) + '伟')));
  for (const n of found) { const same = people.filter((p) => p.there && p.name[0] === n[0] && cjk(p.name) && !/^[老小]/.test(n)); if (same.length === 1) byForm.set(n, same[0]); else know(n, false); }
  const extra = [...byForm].filter(([f, p]) => !formsOf(p.name).includes(f)); learn(); for (const [f, p] of extra) byForm.set(f, p);
  if (extra.length) { const alt = [...byForm.keys()].sort((a, b) => b.length - a.length).map((f) => (cjk(f) ? esc(f) : `(?<![\\p{L}\\p{N}@])${esc(f)}(?![\\p{L}\\p{N}@])`)); RE = new RegExp(alt.join('|'), 'gu'); }

  const items = P.items.map((x, i) => ({ topic: x.topic, kind: x.kind, line: i, raw: x.text, by: new Set(x.by.map((n) => know(n, true).token)), owners: x.owners.map((n) => know(n, true).token), said: new Set(), remarks: [], points: [], phrases: [] }));
  const label = (x) => (x.kind === 'todo' ? 'task' : x.kind === 'decision' ? 'decided' : x.kind === 'idea' ? 'view/open' : 'text');
  const ask = async (system, body) => (await chatJSON(llm, [{ role: 'system', content: system }, { role: 'user', content: `SENTENCES:\n${body}\n\nReturn the JSON now.` }], { temperature: 0 })).data;
  const list = (v) => (Array.isArray(v) ? v : []);
  step('privacy');
  let parties = [];
  if (llm) {
    const shown = items.map((x) => mask(x.raw)), asked = findParties((task) => ask(task.replaceAll('LINES', 'SENTENCES'), shown.map((t, i) => `${i + 1}. ${t}`).join('\n')), shown).then((p) => { parties = p; }).catch(() => {}); // the rules still look
    const BATCH = 90, starts = Array.from({ length: Math.ceil(items.length / BATCH) }, (_, k) => k * BATCH);
    const data = await Promise.all(starts.map((a) => ask(SORT, items.slice(a, a + BATCH).map((x, k) => `${k + 1}. [${label(x)}] ${mask(x.raw)}`).join('\n')).then((d) => ({ a, d }))));
    const all = P.items.map((x) => x.text).join('\n');
    for (const { d } of data) for (const r of list(d?.names)) { const n = String(r?.n ?? '').replace(/['’]s$/, '').trim(); if (n.length >= 2 && n.length <= 40 && !TOK.test(n) && all.includes(n)) { TOK.lastIndex = 0; const p = know(n, false); if (r.public === true || r.public === 'true') p.public = true; } TOK.lastIndex = 0; }
    const more = [...byForm].filter(([f, p]) => !formsOf(p.name).includes(f)); learn(); for (const [f, p] of more) byForm.set(f, p);
    { const alt = [...byForm.keys()].sort((x, y) => y.length - x.length).map((f) => (cjk(f) ? esc(f) : `(?<![\\p{L}\\p{N}@])${esc(f)}(?![\\p{L}\\p{N}@])`)); RE = alt.length ? new RegExp(alt.join('|'), 'gu') : null; }
    await asked;
    for (const { a, d } of data) {
      const at = (r) => items[a + Number(r?.i) - 1], has = (x, t) => { const s = mask(unmask(String(t ?? '').trim())); return s.length > 1 && mask(x.raw).includes(s) ? s : null; };
      for (const r of list(d?.said)) { const x = at(r); if (x) for (const w of list(r.who)) { const t = token(w); if (t && mask(x.raw).includes(t)) { x.said.add(t); tokenOf.get(t).there = true; } } }
      for (const r of list(d?.remarks)) { const x = at(r), t = x && has(x, r.t); if (t) x.remarks.push(t); }
      for (const r of list(d?.seal)) { const x = at(r), t = x && has(x, r.t); if (t && !isOpenName(t)) (r.c === 'personal' ? x.phrases : x.points).push({ t, c: r.c === 'personal' ? 'personal' : 'internal', by: 'model' }); }
      for (const r of list(d?.owners)) { const x = at(r); if (x && !x.owners.length && ['todo', 'decision'].includes(x.kind)) x.owners = list(r.who).map(token).filter((t) => t && mask(x.raw).includes(t)); }
    }
  }
  for (const x of items) for (const t of x.owners) tokenOf.get(t).there = true;

  const ROOM = L === 'zh' ? '会内事项' : 'Room-only', OTHER = L === 'zh' ? '某人' : 'somebody', WHOLE = '[withheld]';
  const speech = L === 'zh' ? new RegExp(`(${T1})(?=(?:则|也|还|又|都|进一步|随后|最后|明确)?${SPEECH})`, 'g') : new RegExp(`(${T1})(?=(?: also| then| further| strongly)? ${SPEECH_EN}\\b)`, 'g');
  // two people who argued with each other: the room was there, but who was on which side is not for the minutes
  const argued = L === 'zh' ? new RegExp(`${T1}(?:${SPLIT_ZH}${T1})+[^，。；]{0,16}(?:争论|争执|争吵|辩论|分歧|僵持|讨论)`, 'g') : new RegExp(`${T1}(?:,? and ${T1})[^.;]{0,30}(?:argued|debated|disagreed|clashed|discussed)`, 'g');
  /** One sentence → a block, with its seals. */
  function block(x, s0, remark) {
    let s = s0; const pair = s.match(argued)?.flatMap((m) => m.match(TOK) || []) || [], said = new Set([...x.said, ...(s.match(speech) || []), ...pair].filter((t) => s.includes(t)));
    const personal = x.phrases.filter((p) => s.includes(p.t)).length > 0 || cue(s);
    // whose private life it is stays with the organiser: the room reads "a participant"
    const hide = new Set(personal || remark ? s.match(TOK) || [] : said); for (const t of [...hide]) if (tokenOf.get(t)?.public) hide.delete(t);
    const plain = (t) => unattribute(t, hide, L), was = s; s = plain(s);
    const moved = (p) => { if (s.includes(p.t)) return p.t; const q = plain(p.t); if (s.includes(q)) return q; const bare = p.t.split(TOK).map((y) => y.trim()).sort((m, n) => n.length - m.length)[0]; return bare.length > 1 && s.includes(bare) ? bare : was.includes(p.t) ? s : null; };
    const spans = [...x.points, ...x.phrases].filter((p) => was.includes(p.t)).map((p) => ({ ...p, t: moved(p) })).filter((p) => p.t);
    const it = { topic: x.topic, kind: x.kind, line: x.line, text: s, provenance: [...new Set([...x.by, ...said])], owners: x.owners, sensitive: [], names: [], remark, whole: false };
    seal(it, spans.filter((p) => p.c === 'internal'), spans.filter((p) => p.c === 'personal'));
    return it;
  }
  const fill = (it) => it.sensitive.reduce((t, q) => t.split(q.placeholderText).join(q.plaintext), it.text);
  function whole(it, category, by) { const all = fill(it); it.sensitive = [{ placeholderText: WHOLE, plaintext: all, category, by }]; it.text = WHOLE; it.whole = true; it.topic = ROOM; }
  /** points are cut out where they stand, phrases take their clause with them. The rules add theirs. */
  function seal(it, points, phrases) {
    if (it.whole) return;
    const s = it.text, rule = (t, c) => ({ t, c, by: 'backstop' }), clean = (l) => l.filter((p) => p.t.trim() && !/\[(?:room-only|name) /.test(p.t) && s.includes(p.t));
    const long = (t) => t.length > (cjk(t) ? 14 : 34);
    const pts = clean([...points.filter((p) => !long(p.t)), ...MONEY.flatMap((re) => s.match(re) || []).map((t) => rule(t, 'internal')), ...partySpans(s, parties).map((p) => ({ t: p.name, c: 'party', by: 'model' })), ...partiesByRule(s).map((t) => rule(t, 'party')), ...(FINANCE.test(s) ? s.match(RATE) || [] : []).map((t) => rule(t, 'internal')), ...(s.match(CONTACT) || []).map((t) => rule(t, 'identifying'))]);
    const phr = clean([...phrases, ...points.filter((p) => long(p.t)), ...personalSpans(s).filter(cue).map((t) => rule(t, 'personal')), ...SECRET_TOPICS.flatMap((re) => s.match(re)?.[0] || []).map((t) => rule(t, 'internal'))]);
    if (!pts.length && !phr.length) return;
    const why = (sp) => { const l = [...phr, ...pts].filter((p) => p.t.includes(sp) || sp.includes(p.t)), m = l.find((p) => p.by === 'model'), b = l.find((p) => p.by === 'backstop'); return { category: (l.find((p) => p.c === 'party' && p.t === sp) || l.find((p) => p.c === 'personal') || m || b)?.c || 'internal', by: m && b ? 'both' : m ? 'model' : 'backstop' }; };
    const cut = readableSeals(s, [...new Set(pts.map((p) => p.t))].filter((t, _, a) => !a.some((u) => u !== t && u.includes(t))), [...new Set(phr.map((p) => p.t))]);
    if (cut.whole) return whole(it, why(s).category, why(s).by);
    const before = solid(fill(it));
    for (const sp of cut.spans.sort((a, b) => b.length - a.length)) { if (!it.text.includes(sp)) continue; const ph = `[room-only ${it.sensitive.length + 1}]`; it.sensitive.push({ placeholderText: ph, plaintext: it.sensitive.reduce((t, q) => t.split(q.placeholderText).join(q.plaintext), sp), ...why(sp) }); it.text = it.text.split(sp).join(ph); }
    if (solid(it.text) < 0.4 * before) { const w = it.sensitive.find((q) => q.category === 'personal') || it.sensitive[0]; whole(it, w.category, w.by); }
  }
  let blocks = items.flatMap((x) => {
    const s = mask(x.raw), out = []; let rest = s;
    for (let k = 0; k < 6 && rest !== null; k++) { const w = x.remarks.find((t) => rest.includes(t)) || REMARK.map((re) => rest.match(re)?.[0]).find(Boolean); if (!w) break; const c = cutRemark(rest, w); if (c.rest === rest) break; rest = c.rest; if (c.remark) out.push(c.remark); }
    if (rest === null && out.length > 1) out.splice(0, out.length, s); // nothing of it is about the matter: one remark, as it was written
    return [...(rest === null ? [] : [block(x, rest, false)]), ...out.map((t) => block(x, t, true))];
  });
  const show = (it) => it.sensitive.reduce((t, q) => t.split(q.placeholderText).join('[sealed]'), it.text).replace(TOK, (t) => (tokenOf.get(t)?.public ? tokenOf.get(t).name : '[sealed]'));
  step('second look');
  if (llm) {
    const open = blocks.filter((it) => !it.whole && !it.remark), d = open.length ? await ask(SECOND, open.map((it, i) => `${i + 1}. ${show(it)}`).join('\n')) : null;
    for (const r of list(d?.found)) {
      const it = open[Number(r?.i) - 1], t = String(r?.t ?? '').trim(); if (!it || t.length < 2 || /\[sealed\]/.test(t) || !it.text.includes(t)) continue;
      if (r.c === 'name') { if (!PUB.has(t) && !/^(?:有人|另有人|.*参会者|.*participants?|客户|同事)$/i.test(t)) { const p = know(t, false); if (!p.public) it.text = it.text.split(t).join(p.token); } }
      else if (r.c === 'remark') { if (!isRemark(t)) continue; it.remark = true; }
      else seal(it, r.c === 'internal' ? [{ t, c: 'internal', by: 'model' }] : [], r.c === 'personal' ? [{ t, c: 'personal', by: 'model' }] : []);
    }
  }
  // names that are left: known to the room, sealed for everybody else
  blocks.forEach((it) => {
    for (const q of it.sensitive) q.plaintext = unmask(q.plaintext);
    let n = 0;
    it.text = it.text.replace(TOK, (t) => { const p = tokenOf.get(t); if (!p) return t; if (p.public) return p.name; let e = it.names.find((y) => y.realName === p.name); if (!e) { e = { token: `[name ${++n}]`, realName: p.name, public: false, by: 'gate' }; it.names.push(e); } return e.token; });
    it.topic = mask(it.topic).replace(TOK, (t) => (tokenOf.get(t)?.public ? tokenOf.get(t).name : OTHER));
    if (cue(it.topic) || SECRET_TOPICS.some((re) => re.test(it.topic))) it.topic = ROOM;
  });
  const speakers = people.filter((p) => p.there && !p.public).map((p) => p.name), nameOf = (t) => tokenOf.get(t)?.name;
  const publicText = (it) => [...it.sensitive.map((q) => q.placeholderText), ...it.names.map((q) => q.token)].reduce((t, ph) => t.split(ph).join(' '), it.text);
  const lead = blocks.map((it, i) => i).filter((i) => !blocks[i].remark && !blocks[i].whole && mostlyPublic(publicText(blocks[i]), [...blocks[i].sensitive.map((q) => q.plaintext), ...blocks[i].names.map((q) => q.realName)]));
  const best = llm ? await pickHighlights(llm, lead.map((i) => ({ kind: blocks[i].kind, text: publicText(blocks[i]).replace(/ {2,}/g, ' [sealed] ') }))).then((p) => p.map((k) => lead[k])).catch(() => []) : [];
  const meta = { title: String(title), date: date || P.date || new Date().toISOString().slice(0, 10), lang: L, policy: POLICY, participants: speakers.map((_, i) => `p${i + 1}`) };
  const source = {
    v: 2, meta, basis: 'minutes', tool: P.tool, salt: b64u(randomBytes(16)), checked: false, method: 'minutes', speakers, organiserKey: speakers.includes(organiserKey) ? organiserKey : null, showOwners: true,
    lines: P.items.map((x) => ({ speaker: '', text: x.orig })), privateNames: [...new Set(people.filter((p) => !p.public).flatMap((p) => formsOf(p.name)))].filter((n) => n.length > 1), publicNames: people.filter((p) => p.public).map((p) => p.name), namesChecked: !!llm, parties: parties.map((p) => p.name),
    items: blocks.map((it, i) => ({ id: `b${i + 1}`, topic: it.topic, kind: it.kind, text: it.text, provenance: it.provenance.map(nameOf), sensitive: it.sensitive, names: it.names, origin: 'minutes', repaired: false, verified: true, evidence: [it.line], check: null, ...(it.remark ? { remark: true } : {}),
      owners: it.whole ? [] : cleanOwners(it.owners.map((t) => ({ label: nameOf(t), name: nameOf(t) })), speakers) })),
  };
  source.highlights = cleanHighlights(best.map((i) => `b${i + 1}`), () => true);
  step('done');
  return { source, skipped: P.skipped };
}
