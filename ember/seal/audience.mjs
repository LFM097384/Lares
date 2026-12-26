// Ember Seal · one recording, two audiences (isomorphic; the model, if any, is injected).
//
// "Everyone else can drop off now": from here on it is another meeting. This file finds such places, and cuts a transcript
// into meetings that know nothing of each other. It only suggests; the organiser decides.
//
//   sentencesOf(lines)            → [{speaker, text, t?, n}]   the unit everything below counts in; n = index of the line it came from
//   findCuts(sentences)           → {cuts, mentions, hints}    by rules alone
//   suggestCuts(llm, lines)       → {sentences, cuts, mentions, by:'model'|'rules'}   the rules and a model that reads the whole text
//   partsOf(sentences, cuts, …)   → [{lines, speakers, level, left}]   one entry per meeting
//   splitByAudience(lines, [{at|time, present}]) → the same, from a participant list instead of a guess
//   titleTells(title, own, other) → words of a title that only the other meeting explains
//
// A cut = {at, to, who, why, gone, stay}: sentence `at` is the first one of the change ("the others can go now"), sentence `to`
// the first one of the next meeting. What lies between (the request, the goodbyes) belongs to neither: it would tell the first
// group about the second meeting, and make the people who said goodbye speakers of the second. who: 'leave' = fewer people
// afterwards, 'join' = more. `mentions` are sentences of the larger meeting that announce or recall the smaller one ("you three
// stay on afterwards"); they are left out of the larger one too.
import { terms } from './lexical.mjs';

const ZH = /[\u3400-\u9fff]/;
/** Every sentence on its own, so that a cut can fall inside a turn ("Friday it is. Everyone else can go."). */
export function sentencesOf(lines) {
  return lines.flatMap((l, n) => {
    const text = String(l.text ?? '').trim();
    const parts = ZH.test(text) ? text.match(/[^。！？!?；;…]+[。！？!?；;…]*|[。！？!?；;…]+/g) : text.match(/.+?(?:[.!?]+["'”’)]*(?=\s)|$)\s*/gs);
    return (parts || []).map((p) => p.trim()).filter(Boolean).map((p) => ({ speaker: String(l.speaker ?? ''), text: p, ...(l.t === undefined ? {} : { t: l.t }), n }));
  });
}
const rejoin = (list) => {
  const out = []; let last = null;
  for (const s of list) {
    if (last && last.n === s.n && last.speaker === s.speaker) out.at(-1).text += `${ZH.test(s.text) || ZH.test(last.text) ? '' : ' '}${s.text}`;
    else out.push({ speaker: s.speaker, text: s.text, ...(s.t === undefined ? {} : { t: s.t }) });
    last = s;
  }
  return out;
};

// ── what people say ──────────────────────────────────────────────────────────────────────────────────────────────────
const REST_ZH = '(?:其他|其余|别的|剩下的?|无关|不相关|没(?:什么|别的)?事(?:情|儿)?|没有(?:什么|别的)?事(?:情|儿)?|(?<!跟|和|给|让)大家|各位|同事们|你们(?!几个|两个|三个|俩|仨))';
const GO_ZH = '(?:下(?!周|午|次|个|一|面|载|来|月|季|半|单|班|去|达|调|降|属|发|令)|走(?!势|向|一遍|流程)|撤(?!回|销)|退(?!款|货|回|费|休)|离开|离会|散(?!步)|(?:先|去)忙|忙(?:去|吧|自己)|回去)';
const LEAVE = [new RegExp(`${REST_ZH}(?:的)?[^，。！？]{0,8}?[，,]?\\s*(?:可以|就|请|都|那)*\\s*(?:先|可以|能)[^，。！？]{0,4}?${GO_ZH}`), new RegExp(`(?:请|让|麻烦)${REST_ZH}[^，。！？]{0,8}?(?:先)?${GO_ZH}`), /(?:其他|其余)(?:的)?[^，。]{0,8}(?:散会|到这(?:里|儿)|辛苦了)/,
  /\b(?:(?:every(?:one|body)|any(?:one|body)) else|the rest of (?:you|the (?:team|group|staff))|(?:the|all the) others?|every(?:one|body) who is(?:n['’]t| not)|you (?:guys|folks|all)|(?:the )?rest)\b[^.?!]{0,60}\b(?:drop(?: off)?|leave|(?:hop|jump|log|sign|step) (?:off|out)|free to go|can go(?! +(?:back|to|on|ahead|with|from|into|through|for|over|up|down|and|a|the|by|in)\b)|head off|be off)\b/i,
  /\b(?:drop|hop|jump|log|sign) off\b[^.?!]{0,30}\b(?:every(?:one|body) else|the rest|the others|if you)\b/i, /\bif (?:you|this)[^.?!]{0,50}\b(?:free to (?:go|leave|drop)|(?:can|may) (?:go|leave|drop|hop|jump))\b(?! +(?:back|to|on|ahead|with|from|into|through|for|over|up|down|and|a|the|by|in)\b)/i];
// said to one person: only when the circle has already been getting smaller
const ONE = [/\byou can (?:go|leave|drop(?: off)?)(?: too| now| as well)\b/i, /你(?:也)?可以(?:先)?(?:下|走|撤)了/];
const TOLD = /\b(?:said|says|told|asked|last (?:week|time|month)|yesterday)\b|上次|昨天|上周|他们说|听说/i;
const STAY = [/(?:[你咱我]们?(?:几|两|俩|三|仨|四)(?:个|位)?|股东|董事|高管|管理层|合伙人|负责人|经理们?|老板|[总哥姐]|你)[^，。！？]{0,8}(?:留一下|留下|再?留(?:一会|几分钟|步)|别(?:急着)?(?:下|走|挂)|先别(?:下|走|挂)|再?待一会)/, /(?:留一下|先别(?:下线?|走|挂)|别急着(?:下|走))/,
  /\b(?:stay (?:on|behind|back)|hang (?:on|back) (?:for|a)|stick around|remain on|keep (?:just )?(?:\w+ ){1,4}on (?:the (?:call|line))?)\b/i, /\btake (?:this|that|it) offline with\b/i];
const JOIN = [/(?:让|叫|请|放|把|喊)[^，。]{0,8}(?:大家|其他人|他们|其余|同事们?)[^，。]{0,6}(?:进来|进会|入会|进吧|加入|上线|上来)/, /(?:大家|其他人|他们)(?:都)?(?:进来了|进来吧|陆续进来|开始进)/,
  /\b(?:let|bring|admit|have)\b[^.?!]{0,8}\b(?:the others|every(?:one|body)(?: else)?|them all|the rest(?: of the \w+)?|the (?:whole )?team)\b[^.?!]{0,12}\b(?:in|join)\b/i, /\badmit (?:every(?:one|body)|the others)\b/i, /\b(?:the others|every(?:one|body) else|the rest(?: of the \w+)?|the team) (?:are|is) (?:joining|coming in|in the waiting room)\b/i];
const LATER = /等(?:会|一会|下|一下)|待会|会后|散会|开完会|结束(?:以|之)?后|一会儿|回头|最后留|\b(?:after (?:this|the (?:meeting|call)|we)|afterwards?|later|at the end|when we(?:['’]re| are) done|once (?:we|this))\b/i;
const PRIVATE = /小范围|小会|单独(?:聊|说|留|谈|碰|开|讲)|私下(?:聊|说|谈)|\b(?:smaller (?:group|circle|round)|just (?:the )?(?:\w+ )?(?:two|three|four|few) of us|in private|privately|separately with)\b/i;
const RECALL = /(?:刚才|刚刚|之前|开会前|你们进来(?:之|以)?前|大家进来(?:之|以)?前)[^。]{0,10}(?:我们(?:几|两|俩|三)(?:个|位)?|小范围|单独)|\b(?:before (?:you|everyone|the others|the rest)(?: all)? (?:joined|came|got here)|(?:the \w+ of us|we) (?:already )?(?:talked|spoke|discussed)[^.]{0,30}(?:earlier|beforehand|just now|before))\b/i;
const BYES = /[嗯好哦行噢啊吧的了啦呢哈嘞]|没问题|收到|明白|知道|谢谢|多谢|辛苦|再见|拜拜?|回见|我?们?(?:先|就)?(?:下|走|撤|退)|没事|大家|各位|那我?|\b(?:ok(?:ay)?|alright|sure|right|yes|yep|thanks?|thank you|bye(?:-?bye)?|see (?:you|ya)|cheers|great|fine|good|perfect|take care|have a (?:good|nice) (?:day|one|evening|weekend)|talk (?:to you )?(?:soon|later|tomorrow)|later|soon|tomorrow|everyone|everybody|all|then|so|i['’]ll|i am|i['’]m|will|drop(?:ping)?(?: off)?|leav(?:e|ing)|hop|jump|off|now|in|a|bit|and|you|both|guys|folks)\b/gi;
/** Nothing but a goodbye or a yes; a name may be in it. */
const isBye = (s) => { const left = s.replace(BYES, '').replace(/[\s\p{P}\p{S}]/gu, ''); return left.length <= (ZH.test(s) ? 3 : 7) && left.length < s.length - 1; };
const CLEAR = /(?:都|人|他们)(?:都)?(?:下|走|退|撤)(?:了|完|干净)|还有(?:谁|人|别人)(?:没(?:下|走)|在)|(?:就)?剩(?:下)?(?:我们|咱们)|等他们(?:下|走|退)|稍等[^。]{0,8}(?:下|走|退)|\b(?:(?:is|has|have|are) (?:every(?:one|body)(?: else)?|they|the others)(?: all)? (?:gone|off|left|dropped)|just us|only us|(?:they|the others|every(?:one|body)) (?:are|is|have|has)(?: all)? (?:gone|off|left|dropped)|still (?:on|here)\?)/i;
const any = (list, s) => list.some((re) => re.test(s));
const isShort = (s) => s.length <= (ZH.test(s) ? 18 : 48);
const solid = (s) => s.replace(/[\s\p{P}\p{S}]/gu, '').length;

const MIN = 3; // sentences on each side of a cut; less is the end of the meeting, not another one
const WINDOW = 24; // sentences: how long a change may take
/** Who speaks before `at` and never from `to` on, and who goes on. */
function voices(S, at, to) {
  const after = new Set(S.slice(to).map((s) => s.speaker)), before = new Set(S.slice(0, to).map((s) => s.speaker));
  return { gone: [...before].filter((x) => !after.has(x)), stay: [...after] };
}
/** Where the next meeting begins: after the goodbyes and "is everybody gone?". */
function endOfChange(S, at, who = 'leave') {
  let to = at + 1;
  const lastOf = new Map(); S.forEach((s, i) => lastOf.set(s.speaker, i));
  const small = (i) => isBye(S[i].text) || CLEAR.test(S[i].text) || any(who === 'leave' ? [...LEAVE, ...STAY] : JOIN, S[i].text) && !LATER.test(S[i].text);
  for (let i = to; i < S.length && i <= to + 3 && i < at + WINDOW; i++) {
    // the last word of somebody who is never heard again, or one more goodbye
    if (small(i) || (who === 'leave' && isShort(S[i].text) && lastOf.get(S[i].speaker) === i && S.length - i > MIN + 2)) to = i + 1;
  }
  return to;
}
/** The change starts where it is first mentioned: "One more thing for you three, please stay. The others can go." */
const startOfChange = (S, i) => { let at = i; while (at > 0 && i - at < 4 && S[at - 1].speaker === S[i].speaker && any([...LEAVE, ...STAY, ...ONE], S[at - 1].text)) at--; return at; };
const fits = (S, c) => c.at >= MIN && c.to > c.at && S.length - c.to >= MIN && S.slice(c.to).reduce((n, s) => n + solid(s.text), 0) >= 24;

/** A group that stops speaking at the same moment although it spoke often: {at, gone, p} (p = chance of that if nobody had left). */
function vanishing(S) {
  const last = new Map(), first = new Map(); S.forEach((s, i) => { last.set(s.speaker, i); if (!first.has(s.speaker)) first.set(s.speaker, i); });
  const out = [], ends = [...last].sort((a, b) => a[1] - b[1]);
  for (const [, e] of ends) {
    const at = e + 1, turns = (a, b) => S.slice(a, b).filter((s, i, l) => !i || l[i - 1].speaker !== s.speaker);
    // turns, not sentences: one long answer is one chance to speak. The last words of a meeting are often between two people.
    const after = turns(at, S.length).length;
    if (after < 8 || at < 8 || S.length - at < Math.max(8, S.length * 0.06)) continue;
    const gone = ends.filter(([k, i]) => i < at && at - i <= Math.max(14, S.length * 0.12) && at - first.get(k) > 4).map(([k]) => k);
    if (gone.length < 2) continue;
    const from = Math.max(0, at - 60), before = turns(from, at), share = before.filter((s) => gone.includes(s.speaker)).length / before.length, p = (1 - Math.min(0.95, share)) ** after;
    if (p < 1e-4) out.push({ at, gone, p });
  }
  return out.sort((a, b) => a.p - b.p).slice(0, 2);
}
/** Silence longer than five minutes, after allowing for the time the words before it take. */
function gaps(S) {
  const out = [];
  for (let i = 1; i < S.length; i++) {
    if (S[i].t === undefined || S[i - 1].t === undefined || S[i].n === S[i - 1].n) continue;
    const said = S.filter((s) => s.n === S[i - 1].n).reduce((n, s) => n + (ZH.test(s.text) ? s.text.length / 3.5 : s.text.split(/\s+/).length / 2), 0);
    const quiet = S[i].t - S[i - 1].t - said;
    if (quiet >= 300) out.push({ at: i, quiet: Math.round(quiet) });
  }
  return out;
}

export function findCuts(S) {
  const cuts = [], hints = [];
  const near = (at, far = 2) => cuts.some((c) => at >= c.at - 4 && at <= c.to + far);
  S.forEach((s, i) => {
    const later = LATER.test(s.text), leave = any(LEAVE, s.text), stay = any(STAY, s.text), join = any(JOIN, s.text), one = any(ONE, s.text);
    if (!(leave || stay || join || one) || near(i)) return;
    if (join && !leave) { // people come in: the part before was the smaller one
      const to = endOfChange(S, i, 'join'), c = { at: i, to, who: 'join', why: 'said', ...voices(S, i, to) };
      const fresh = c.stay.filter((x) => !S.slice(0, i).some((q) => q.speaker === x));
      if (fits(S, c) && fresh.length) cuts.push({ ...c, sure: true }); else if (fits(S, c)) hints.push(c);
      return;
    }
    const at = startOfChange(S, i), to = endOfChange(S, i), c = { at, to, who: 'leave', why: 'said', ...voices(S, at, to) };
    if (!fits(S, c)) return;
    // "you two stay on" for later is an announcement; when people do go silent at this point it was the change itself
    if (!later && !TOLD.test(s.text) && (leave || c.gone.length > 1 || (one && cuts.length && c.gone.length))) cuts.push({ ...c, sure: c.gone.length > 0 }); else hints.push(c);
  });
  const lost = vanishing(S), quiet = gaps(S);
  for (const g of quiet) {
    const v = voices(S, g.at, g.at), c = { at: g.at, to: g.at, who: 'leave', why: 'gap', quiet: g.quiet, ...v };
    if (near(g.at, WINDOW) || g.at < MIN || S.length - g.at < MIN) continue;
    if (v.gone.length > 1 && v.gone.length >= v.stay.length / 2 && S.length - g.at >= 6) cuts.push({ ...c, sure: true }); else hints.push(c);
  }
  for (const l of lost) if (!near(l.at, WINDOW)) cuts.push({ at: l.at, to: l.at, who: 'leave', why: 'voices', ...voices(S, l.at, l.at), sure: false });
  cuts.sort((a, b) => a.at - b.at);
  return { cuts, mentions: cuts.length ? mentionsOf(S, cuts) : [], hints };
}
/** Sentences of the larger meeting about the smaller one. */
export function mentionsOf(S, cuts) {
  const out = [], bigger = biggerSide(S.length, cuts);
  S.forEach((s, i) => { if (bigger(i) && ((LATER.test(s.text) && (any(STAY, s.text) || PRIVATE.test(s.text))) || RECALL.test(s.text) || (PRIVATE.test(s.text) && /我们|咱们|\b(?:we|us)\b/i.test(s.text)))) out.push(i); });
  return out;
}
/** Is sentence i part of a meeting that borders on a smaller one? */
function biggerSide(n, cuts) {
  const spans = spansOf(n, cuts);
  return (i) => { const k = spans.findIndex(([a, b]) => i >= a && i < b); return k >= 0 && (['leave', 'both'].includes(cuts[k]?.who) || ['join', 'both'].includes(cuts[k - 1]?.who)); };
}
const spansOf = (n, cuts) => { const out = []; let a = 0; for (const c of cuts) { out.push([a, c.at]); a = c.to; } out.push([a, n]); return out; };

/** cuts as they come from outside → sorted, in range, or an Error with code 'bad_cut'. */
export function cleanCuts(n, cuts) {
  const bad = () => { throw Object.assign(new Error('bad_cut'), { code: 'bad_cut', status: 400 }); };
  if (!Array.isArray(cuts) || cuts.length > 6) bad();
  const out = cuts.map((c) => ({ at: c?.at, to: c?.to ?? c?.at, who: ['join', 'both'].includes(c?.who) ? c.who : 'leave' })).sort((a, b) => a.at - b.at);
  let from = 0;
  for (const c of out) { if (!Number.isInteger(c.at) || !Number.isInteger(c.to) || c.at <= from || c.to < c.at || c.to >= n) bad(); from = c.to; }
  return out;
}
/**
 * The meetings. lines: what the minutes of this one are written from, and all anybody working on it may see.
 * level: 0 = the largest circle, 1 = fewer people, …; left: how many sentences about the smaller meeting were taken out.
 */
export function partsOf(S, rawCuts, { mentions = [] } = {}) {
  const cuts = cleanCuts(S.length, rawCuts), out = new Set([...mentionsOf(S, cuts), ...mentions.filter((i) => Number.isInteger(i))]), bigger = biggerSide(S.length, cuts);
  let level = 0; const spans = spansOf(S.length, cuts);
  const levels = spans.map((_, k) => { if (k) level += cuts[k - 1].who === 'join' ? -1 : 1; return level; }), top = Math.min(...levels);
  return spans.map(([a, b], k) => {
    const kept = []; let left = 0;
    for (let i = a; i < b; i++) if (out.has(i) && bigger(i)) left++; else kept.push(S[i]);
    const lines = rejoin(kept);
    return { lines, speakers: [...new Set(lines.map((l) => l.speaker))], level: levels[k] - top, left };
  });
}
const same = (a, b) => String(a).normalize('NFKC').trim().toLowerCase() === String(b).normalize('NFKC').trim().toLowerCase();
/**
 * Exact input: who was there, from when on. audience = [{at: line index | time: seconds as in line.t, present: [names]}], one entry
 * per meeting, in order; the first one starts at 0 whatever it says. → {sentences, cuts, mentions, present:[[names]]}
 * The words that send people off are looked for just before the given place, and left out like everywhere else.
 */
export function cutsFromAudience(lines, audience) {
  const bad = () => { throw Object.assign(new Error('bad_audience'), { code: 'bad_audience', status: 400 }); };
  if (!Array.isArray(audience) || !audience.length || audience.length > 7) bad();
  const S = sentencesOf(lines), present = audience.map((a) => { if (!Array.isArray(a?.present) || a.present.length > 300) bad(); return [...new Set(a.present.map((n) => String(n ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)).filter(Boolean))]; });
  const place = (a) => {
    if (Number.isInteger(a.at)) return S.findIndex((s) => s.n >= a.at);
    if (!Number.isFinite(a.time)) bad();
    // line.t is the start of a turn: a turn that was going on when people left counts as heard by them
    return S.findIndex((s) => s.t !== undefined && s.t >= a.time);
  };
  const cuts = []; let from = 0;
  audience.slice(1).forEach((a, k) => {
    const pos = place(a); if (pos <= from) bad(); // also when nothing was said after it
    const [p, q] = [present[k], present[k + 1]], left = p.some((x) => !q.some((y) => same(x, y))), came = q.some((x) => !p.some((y) => same(x, y)));
    const who = left && came ? 'both' : came ? 'join' : 'leave';
    let at = pos, to = pos;
    for (let i = pos - 1; i > from && i >= pos - WINDOW; i--) if (any(who === 'join' ? JOIN : [...LEAVE, ...STAY, ...ONE], S[i].text) && !LATER.test(S[i].text) && !TOLD.test(S[i].text)) {
      at = who === 'join' ? i : startOfChange(S, i); const end = endOfChange(S, i, who === 'join' ? 'join' : 'leave');
      // what was said between the goodbyes and the moment the last of them was gone goes to the smaller meeting
      to = who === 'join' ? Math.max(pos, end) : Math.min(pos, end); break;
    }
    if (at === pos) { while (at > from + 1 && pos - at < 8 && isBye(S[at - 1].text)) at--; }
    while (to < S.length - 1 && to - pos < 8 && to >= pos && isBye(S[to].text)) to++;
    if (at <= from) at = pos;
    cuts.push({ at, to: Math.max(at, to), who }); from = Math.max(at, to);
  });
  return { sentences: S, cuts, mentions: mentionsOf(S, cuts), present };
}
/** → [{lines, speakers, present, level, left}]: write each one's minutes from its own `lines` and give links to `present` only. */
export function splitByAudience(lines, audience) {
  const { sentences, cuts, mentions, present } = cutsFromAudience(lines, audience);
  return partsOf(sentences, cuts, { mentions }).map((p, i) => ({ ...p, present: present[i] }));
}
/** Words of the title that are said only in the other meeting: "Weekly and layoffs" on the minutes for everybody. */
export function titleTells(title, own, other) {
  const mine = new Set(own.flatMap((l) => [...terms(l.text)])), theirs = new Set(other.flatMap((l) => [...terms(l.text)]));
  return [...terms(title)].filter((w) => theirs.has(w) && !mine.has(w));
}

// ── a reader who understands ─────────────────────────────────────────────────────────────────────────────────────────
const ASK = `You get the transcript of one recording, one numbered sentence per line. Sometimes a recording holds two or more meetings: some of the people are asked to leave and a smaller group goes on ("the others can drop off now", 其他人可以先下了, 你们几个留一下), or a small group talks first and the others are let in later. The minutes of the smaller meeting must not go to those who were not there, so find every such place.

It IS a change when, at that point in the recording, a part of the people leaves or comes in and the talk goes on with the others. People often say so in passing, politely or indirectly, and sometimes nobody says it: a group simply never speaks again, and the talk turns to something the others should not hear.
It is NOT a change when: one person leaves early or comes late for a reason of their own and the meeting simply goes on; everybody takes a break and comes back; the meeting ends for all; somebody only proposes to talk about it another time ("let's take this offline", 会后再说) and the meeting goes on with the same people; people talk ABOUT another meeting, or quote what somebody said there; a new topic starts with the same people.

For every change:
"from": the number of the first sentence that asks people to leave (or lets them in), including a request to somebody to stay in the same breath;
"to": the number of the first sentence of the next meeting, after goodbyes, thanks and "are they all gone?";
"who": "leave" when fewer people are there afterwards, "join" when more;
"q": the words that show it, copied exactly from the sentence "from" (or, when nobody says it, from the first sentence of the next meeting);
"sure": true or false.
Then "about": the numbers of sentences in the LARGER meeting that announce or mention the smaller one, or say what it will be about ("you two stay on after this", 一会儿股东留一下, "we already talked about it before you joined"). Only when there is a change. Not the sentences between "from" and "to".
Output only JSON: {"changes":[{"from":31,"to":36,"who":"leave","q":"...","sure":true}],"about":[12]}. {"changes":[],"about":[]} is the usual answer.`;

const flat = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/**
 * ask(system, user) → Promise<object>: one JSON call, already masked by the caller. Never throws: without a usable answer the
 * rules stand alone.
 */
export async function suggestCuts(ask, lines, { max = 60_000, mask = (t) => t } = {}) {
  const S = sentencesOf(lines), rules = findCuts(S), out = (cuts, mentions, by) => ({ sentences: S, cuts: cuts.map(({ sure, ...c }) => c), mentions, by }); // eslint-disable-line no-unused-vars
  if (!ask || S.length < 2 * MIN + 1) return out(rules.cuts, rules.mentions, 'rules');
  const text = S.map((s) => mask(s.text)); // what the model sees, and what its quotes are compared with
  const known = [...rules.cuts, ...rules.hints], size = S.reduce((n, s) => n + s.text.length, 0);
  // a very long transcript: only the surroundings of every place where something points to a change
  const show = size <= max ? null : new Set(known.slice(0, 40).flatMap((c) => Array.from({ length: 50 }, (_, k) => c.at - 25 + k)));
  if (show && !show.size) return out([], [], 'rules');
  let row = ''; S.forEach((s, i) => { if (!show || show.has(i)) row += `${i + 1}. ${mask(s.speaker)}: ${text[i]}\n`; });
  const doubt = known.map((c) => `sentence ${c.at + 1} (${c.why === 'gap' ? `${Math.round(c.quiet / 60)} minutes of silence before it` : c.why === 'voices' ? 'several people never speak again' : 'words that can mean it'})`);
  let data; try { data = await ask(ASK, `SENTENCES:\n${row}${doubt.length ? `\nLook closely at: ${doubt.join('; ')}. These come from simple rules and are often wrong.\n` : ''}\nReturn the JSON now.`); } catch { return out(rules.cuts, rules.mentions, 'rules'); }
  if (!Array.isArray(data?.changes)) return out(rules.cuts, rules.mentions, 'rules');
  const cuts = [];
  for (const r of data.changes) {
    const f = Number(r?.from) - 1, t0 = Number(r?.to) - 1, q = flat(r?.q), who = r?.who === 'join' ? 'join' : 'leave';
    if (!Number.isInteger(f) || f < 0 || f >= S.length || q.length < 2) continue;
    // the words must be there: at the place named, or close to it
    const at = [f, f + 1, f - 1, f + 2, f - 2, t0].find((i) => S[i] && (flat(text[i]).includes(q) || (q.length > 6 && q.includes(flat(text[i])) && flat(text[i]).length > 5)));
    if (at === undefined) continue;
    const rule = rules.cuts.find((c) => c.who === who && Math.abs(c.at - at) <= 6), silent = at === t0 && at !== f;
    const start = Math.min(at, rule && rule.why === 'said' ? rule.at : at), end = silent ? at : Math.max(endOfChange(S, at, who), rule?.why === 'said' ? rule.to : 0, t0 > at && t0 - at <= WINDOW ? t0 : 0);
    const c = { at: start, to: end, who, why: silent ? 'voices' : 'said', ...voices(S, start, end) };
    if (fits(S, c) && !cuts.some((x) => c.at < x.to + MIN && c.to > x.at - MIN)) cuts.push(c);
  }
  // the model overlooked it, but it was said and people did go silent: the organiser is asked anyway
  for (const c of rules.cuts) if (c.sure && !cuts.some((x) => Math.abs(x.at - c.at) <= WINDOW)) cuts.push(c);
  cuts.sort((a, b) => a.at - b.at);
  const about = (Array.isArray(data.about) ? data.about : []).map((x) => Number(x) - 1).filter((i) => S[i]).slice(0, 6);
  const bigger = cuts.length ? biggerSide(S.length, cuts) : () => false;
  return out(cuts, cuts.length ? [...new Set([...mentionsOf(S, cuts), ...about.filter(bigger)])].sort((a, b) => a - b) : [], 'model');
}
