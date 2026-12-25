// Ember Seal · minutes written from evidence (Node or browser; no I/O, the model is injected).
//
//   writeMinutes(llm, lines, {lang}) → Promise<{items, dropped}>
//     lines: [{who, text}]   masked transcript lines; `who` is the same token that stands for that person inside the text
//     items: [{topic, kind, text, lines:[index], quotes:[string], room:''|'personal'|'unpublished', fixes, unchecked}]
//
// Why not the gate's rewrite: it sees shuffled fragments, so it cannot know that a claim was taken back ten lines later, that
// "maybe" became a decision, or what "it" refers to. Here the model reads the numbered transcript in order:
//   1. write    items with the line numbers and verbatim quotes they rest on (long meetings: parallel parts, each part with
//               the whole transcript in view, so that it reports the final state);
//   2. complete what is missing or listed twice (in parallel with the first check);
//   3. check    small batches: every sentence against its lines (status, polarity, numbers, scope, final position). A wrong
//               one is rewritten and CHECKED AGAIN; what does not pass after the last round is dropped.
// Code, not the model, verifies that every quote is in the transcript. Nothing here is a privacy step: the caller runs all
// of them on the final text.
import { chatJSON } from '../core/gate/llm.mjs';
import { terms, overlap } from './lexical.mjs';

export const PART = 110;      // lines per writing call
export const BATCH = 5;       // sentences per checking call
export const ROUNDS = 3;      // checks per sentence, at most
const KINDS = { decided: 'decision', decision: 'decision', task: 'todo', todo: 'todo', fact: 'fact', view: 'idea', idea: 'idea', open: 'idea', question: 'idea' };

const STYLE = `HOW A SENTENCE MUST BE
1. FINAL STATE. Lines later in the meeting can correct, take back, answer or decide something said earlier. Report where it ended. A statement that somebody corrected, or that its speaker withdrew, is never reported as if it stood: write the corrected version, and mention the old one only as withdrawn or corrected.
2. EXACT STRENGTH. "It was decided / agreed" only for what the meeting settled (the person in charge settles it, the others accept it, or a closing summary states it as the plan). A proposal that was not settled "was suggested"; an open question "was left open"; somebody's opinion is "one view"; a request to do something is a request or a task, not a question; "might", "probably", "I'd guess", "as far as I know" stay visible; a warning not to say or do something yet is a warning ("nothing should be said about it yet"), not a report that it was not done. The other way round is just as wrong: something that was decided must not be reported as a view or a suggestion.
3. CONDITIONS stay whole and in the right direction: what depends on what, "only if", "unless", "at least", "until", and what happens otherwise. "It works if we find two people" does not mean two people are available.
4. NUMBERS, dates, units and what exactly they count or refer to: copy them; keep "about", "more than", "less than". A result about a sample stays a result about that sample. Do not calculate.
5. SEPARATE VOICES. When people disagree or want different things, say so ("one view … ; another …"). Never blend two people's points into one view, and never give one person's opinion, wish or experience as everybody's.
6. NOTHING ADDED: no reason, cause, consequence, judgement or link between two statements that nobody expressed.
7. CLEAR ALONE. A reader sees one sentence without the others: name the thing it is about. Never "the issue", "one option", "the matter", "the above".
8. NOBODY IDENTIFIED. Never a token such as [Speaker 2] or [发言者2], never a name of a participant, "the chair", "the speaker", "he" or "she", and never who said, wants or will do something. A task is written without its owner: "Action: send the draft round by Friday." Well-known public people and authors named in the lines may be named.`;

const WRITE = `You write the minutes of a meeting from its transcript. You get numbered LINES; each starts with who speaks. Names are replaced by tokens; a token always means the same person. People who were not there will act on these minutes, so every sentence must be one that all who were there would sign.

First read the whole transcript to the end. Then write sentences ("items"): what was decided, the tasks (what, by when), the facts and figures that matter, the views that were still held at the end, and what was left open.

${STYLE}

WHAT TO LEAVE OUT: greetings, the agenda, thanks, who speaks next, questions that were answered (give the answer), steps on the way to a decision that the decision makes irrelevant. Put the reason for a decision into the same item when it is short. One outcome = one item: never list the same decision, task or number twice (a closing summary repeats what you already have). Every decision, every task with its deadline and every condition must be there; be sparing with everything else.

ROOM-ONLY MATTERS get an item of their own with "room": "personal" for a person's private life (health, family, relationships, money, the reason for an absence) and "room": "unpublished" for a result, figure or plan that a speaker asked to keep inside the group. Put into that item only what is private, and do not touch on it in any other item or topic, not even vaguely.

FOR EVERY ITEM give "l": all the line numbers it rests on, including the later line that settled or changed it, and "q": one to three short passages copied exactly, character by character, from those lines.
"k": "decided" (settled by the meeting), "task" (somebody was asked to do it and did not refuse, or took it on), "fact", "view" (an opinion or a proposal), "open" (left open).
Topics: short and neutral, in the order of the meeting; a room-only matter must not show in a topic.
Output only JSON: {"sections":[{"topic":"...","items":[{"k":"decided","t":"...","l":[12,15],"q":["..."],"room":""}]}]}`;

const COMPLETE = `You check that the minutes of a meeting are complete and not repetitive. You get the numbered transcript LINES and the numbered ITEMS of the minutes. Go through the lines from the first to the last and list every POINT somebody might need later: each decision, each task or request that was accepted (with its deadline), each promise and each condition attached to something, each important number or date, each correction of an earlier statement, each practical reminder, each disagreement that remained, each question left open, each private matter. Not: greetings, agenda, moderation, remarks without consequence.

For every point: "p": the point in at most 8 words; "l": its line numbers; "item": the number of the item that says it, with its deadline, number or condition, or 0 when no item does.
Only when "item" is 0, add the item that is missing: "topic" (one of the topics used, if it fits), "k": "decided", "task", "fact", "view" or "open"; "t": the sentence; "q": one to three short passages copied exactly from those lines; "room": "personal" for a private matter, "unpublished" for something a speaker asked to keep inside the group, otherwise "".

${STYLE}

Then "twice": pairs [keep, remove] of item numbers where the second says nothing that the first does not say.
Output only JSON: {"points":[{"p":"...","l":[7],"item":3},{"p":"...","l":[9],"item":0,"topic":"...","k":"task","t":"...","q":["..."],"room":""}],"twice":[[3,9]]}`;

const CHECK = `You are the strictest reader of the minutes of a meeting. You get the numbered transcript LINES and a few numbered SENTENCES from the minutes, each with its kind and the lines it is said to rest on. Expect mistakes: compare each sentence word by word with what was really said, and look through ALL the lines, above all the later ones.

For each sentence ask: Did they decide this, or only propose, ask or consider it? Or did they decide it, perhaps only later or in the closing summary, and the sentence still calls it a view or a suggestion? Is anything reversed, or a condition dropped or turned round? Is each number, date and unit right, and does it refer to the right thing? Did somebody later correct it, take it back or settle it differently? Are two people's points blended, or is one person's wish given as everybody's? Is there a reason, a link or a judgement that nobody expressed? Would a reader who sees only this sentence know what it is about?

${STYLE}

The sentences hide on purpose who spoke and who owns a task; that is not a mistake. A detail left out is a mistake only when the sentence misleads without it. Do not polish wording that is right.

For each sentence return, in this order:
"q": one to three passages, copied exactly, character by character, from the LINES, that show it (or show that it is wrong);
"why": at most 25 words: what those lines say, compared with the sentence;
"ok": true or false;
"k": the right kind: "decided", "task", "fact", "view" or "open";
"t": only when ok is false: the corrected sentence, following all the rules above, or "" when nothing true and useful is left;
"l": the line numbers it rests on.
Output only JSON: {"checks":[{"i":1,"q":["..."],"why":"...","ok":true,"k":"decided","l":[12]}]}`;

const LATER = `You get the numbered transcript LINES of a meeting, the DECISIONS that its minutes already contain, and numbered VIEWS from the minutes: opinions, suggestions and open points. For each one, look for what happened to it LATER in the meeting, up to the last line, including the closing summary. Do not judge the wording.
"state": "settled" when a later line decides it, accepts it or lists it as the plan, wholly or in part; "withdrawn" when its speaker took it back or it was shown to be wrong; "same" when nothing changed it (the usual case; other people disagreeing changes nothing), and also when what was settled is already one of the DECISIONS: the view is then simply what somebody thought.
Only for "settled" and "withdrawn": "q": the passage that settles or withdraws it, copied exactly from that later line; "t": the sentence rewritten so that it says how the matter ended (for a part that was settled, "It was decided that …"; what stayed a view stays a view). Keep every number, amount, reason and condition of the old sentence, and bring in no other matter.

${STYLE}

Output only JSON: {"views":[{"i":1,"state":"same"},{"i":2,"state":"settled","l":[40],"q":["..."],"t":"..."}]}`;

const norm = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** Index of the line that contains a quoted passage word for word (punctuation and case aside), or -1. */
export function findQuote(quote, lines) {
  const q = norm(quote);
  if (q.length < (/[\u3400-\u9fff]/.test(q) ? 4 : 8)) return lines.findIndex((l) => q.length > 1 && norm(l.text) === q);
  return lines.findIndex((l) => (l._n ??= norm(l.text)).includes(q));
}
/** The quotes that are really in the transcript, and the lines they are in. A made-up quote counts for nothing. */
export function verifiedQuotes(quotes, lines) {
  const out = { quotes: [], lines: [] };
  for (const q of (Array.isArray(quotes) ? quotes : [quotes]).slice(0, 4)) {
    const i = typeof q === 'string' ? findQuote(q, lines) : -1;
    if (i >= 0) { out.quotes.push(q.trim()); out.lines.push(i); }
  }
  return out;
}
const lineNos = (v, n) => [...new Set((Array.isArray(v) ? v : []).map((x) => Number(String(x).replace(/^L/i, '')) - 1).filter((x) => Number.isInteger(x) && x >= 0 && x < n))];
// the kind is shown next to the sentence, and "Action:" in front of a Chinese one is only noise
const plainText = (t) => { const x = String(t ?? '').replace(/\s+/g, ' ').trim(); return /[\u3400-\u9fff]/.test(x) ? x.replace(/^(?:Action|待办|行动项?)\s*[:：]\s*/i, '') : x; };
const roomOf = (v) => (v === 'personal' || v === 'unpublished' ? v : '');
/** Kind, text and room-only mark as they come from the model → a clean item, or null. An item without real evidence is null. */
export function readItem(r, lines, topic = '') {
  const text = plainText(r?.t);
  if (text.length < 4 || text.length > 900) return null;
  const v = verifiedQuotes(r?.q, lines), given = lineNos(r?.l, lines.length);
  const at = [...new Set([...given, ...v.lines])].sort((a, b) => a - b).slice(0, 12);
  if (!at.length) return null;
  return { topic: String(r?.topic ?? topic ?? '').replace(/\s+/g, ' ').trim().slice(0, 120), kind: KINDS[String(r?.k ?? '').toLowerCase()] || 'idea', text, lines: at, quotes: v.quotes, room: roomOf(r?.room), fixes: 0, unchecked: false };
}

const numbered = (lines) => lines.map((l, i) => `${i + 1}. ${l.who}: ${l.text}`).join('\n');
const ask = async (llm, system, user, lang) => (await chatJSON(llm, [{ role: 'system', content: system }, { role: 'user', content: `${user}\n\n${lang === 'zh' ? 'Write topics and sentences in Chinese (简体中文); do not begin sentences with 有观点提到 unless it really is one view among several.' : 'Write topics and sentences in English.'} Return the JSON now.` }], { temperature: 0 })).data;

async function write(llm, lines, lang) {
  const all = `LINES:\n${numbered(lines)}`, parts = [];
  const n = Math.max(1, Math.ceil(lines.length / PART)), size = Math.ceil(lines.length / n);
  for (let a = 0; a < lines.length; a += size) parts.push([a, Math.min(lines.length, a + size)]);
  const got = await Promise.all(parts.map(async ([a, b]) => {
    const room = Math.max(6, Math.round((b - a) / 2.8));
    const scope = parts.length > 1 ? `\n\nThis is a long meeting; other writers do the rest. Write items only for matters raised in lines ${a + 1}–${b}, but read all lines: report how those matters ended, even when that is after line ${b}.` : '';
    const data = await ask(llm, WRITE, `${all}${scope}\n\nAt most about ${room} items.`, lang);
    return (Array.isArray(data?.sections) ? data.sections : []).flatMap((s) => (Array.isArray(s?.items) ? s.items : []).map((r) => readItem({ ...r, topic: s.topic }, lines)).filter(Boolean));
  }));
  return got.flat();
}

async function complete(llm, lines, items, lang) {
  const data = await ask(llm, COMPLETE, `LINES:\n${numbered(lines)}\n\nITEMS:\n${items.map((x, i) => `${i + 1}. [${x.topic}] ${x.text}`).join('\n')}`, lang);
  const missing = (Array.isArray(data?.points) ? data.points : []).filter((r) => !Number(r?.item) && r?.t).slice(0, 15).map((r) => readItem(r, lines)).filter((x) => x?.quotes.length);
  const twice = (Array.isArray(data?.twice) ? data.twice : []).map((p) => (Array.isArray(p) ? p.map((x) => Number(x) - 1) : [])).filter(([a, b]) => items[a] && items[b] && a !== b);
  return { missing, twice };
}

/** Lines after the evidence that share the most words with a sentence: where it may have been settled, changed or summed up. */
export function laterLines(item, lines, max = 3) {
  const c = terms(item.text), last = item.lines[0] ?? 0;
  return lines.map((l, i) => [i, i > last && !item.lines.includes(i) ? overlap(c, (l._t ??= terms(l.text))) : 0]).filter(([, s]) => s >= 0.15).sort((a, b) => b[1] - a[1]).slice(0, max).map(([i]) => i).sort((a, b) => a - b);
}

/** One check of a batch. Returns per sentence {ok, kind, text, lines, quotes} | null (no usable answer: check again). */
export async function checkBatch(llm, lines, batch, lang) {
  const later = (x) => { const l = laterLines(x, lines); return l.length ? `; read also ${l.map((i) => i + 1).join(', ')}` : ''; };
  const user = `LINES:\n${numbered(lines)}\n\nSENTENCES:\n${batch.map((x, i) => `${i + 1}. [${x.kind === 'todo' ? 'task' : x.kind === 'decision' ? 'decided' : x.kind === 'idea' ? 'view/open' : 'fact'}] ${x.text} (lines ${x.lines.map((l) => l + 1).join(', ')}${later(x)})`).join('\n')}`;
  const data = await ask(llm, CHECK, user, lang);
  const out = batch.map(() => null);
  for (const r of Array.isArray(data?.checks) ? data.checks : []) {
    const i = Number(r?.i) - 1;
    if (!batch[i]) continue;
    const v = verifiedQuotes(r?.q, lines);
    if (!v.lines.length) continue; // no words from the transcript behind this verdict: it does not count
    const ok = r?.ok === true || r?.ok === 'true';
    out[i] = { ok, kind: KINDS[String(r?.k ?? '').toLowerCase()] || batch[i].kind, text: ok ? batch[i].text : plainText(r?.t),
      lines: [...new Set([...lineNos(r?.l, lines.length), ...v.lines])].sort((a, b) => a - b).slice(0, 12), quotes: v.quotes, why: String(r?.why ?? '').trim().slice(0, 240) };
  }
  return out;
}

async function checkAll(llm, lines, items, lang) {
  const batches = [];
  for (let i = 0; i < items.length; i += BATCH) batches.push(items.slice(i, i + BATCH));
  const failed = new Set();
  const res = (await Promise.all(batches.map((b) => checkBatch(llm, lines, b, lang).catch(() => { b.forEach((x) => failed.add(x)); return b.map(() => null); })))).flat();
  return { res, failed };
}

/** Views that the meeting settled or withdrew later are rewritten to their final state (and then checked like all others). */
export async function followUp(llm, lines, items, lang) {
  const views = items.filter((x) => x.kind === 'idea');
  if (!views.length) return;
  const data = await ask(llm, LATER, `LINES:\n${numbered(lines)}\n\nDECISIONS:\n${items.filter((x) => x.kind === 'decision').map((x) => `- ${x.text}`).join('\n') || '(none)'}\n\nVIEWS:\n${views.map((x, i) => `${i + 1}. ${x.text} (lines ${x.lines.map((l) => l + 1).join(', ')})`).join('\n')}`, lang).catch(() => null);
  for (const r of Array.isArray(data?.views) ? data.views : []) {
    const x = views[Number(r?.i) - 1], text = plainText(r?.t), v = verifiedQuotes(r?.q, lines);
    if (!x || !/^(?:settled|withdrawn)$/.test(r?.state) || text.length < 8 || !v.lines.some((l) => l > x.lines[0])) continue;
    Object.assign(x, { text, kind: r.state === 'settled' ? 'decision' : x.kind, lines: [...new Set([...x.lines, ...v.lines])].sort((a, b) => a - b).slice(0, 12), quotes: v.quotes, fixes: x.fixes + 1 });
  }
}

/** Sentences whose words and numbers are all in another one are left out. */
export function dedupe(items) {
  const T = items.map((x) => terms(x.text)), nums = (s) => String(s).match(/\d+(?:[.,]\d+)*/g) || [];
  const gone = new Set();
  items.forEach((x, i) => {
    if (T[i].size < 4) return;
    const j = items.findIndex((y, k) => k !== i && !gone.has(k) && y.room === x.room && y.lines.some((l) => x.lines.includes(l)) && overlap(T[i], T[k]) >= 0.8 && nums(x.text).every((n) => nums(y.text).includes(n))
      && (y.kind === x.kind || y.kind === 'decision') && (T[k].size > T[i].size || k < i));
    if (j >= 0) gone.add(i);
  });
  return items.filter((_, i) => !gone.has(i));
}

/** Check, repair, check again. Mutates the items; returns {passed, dropped}. A repaired sentence never passes unchecked. */
export async function settle(llm, lines, items, lang, rounds = ROUNDS) {
  const passed = new Set(), dropped = [];
  let todo = items;
  for (let r = 0; r < rounds && todo.length; r++) {
    const { res, failed } = await checkAll(llm, lines, todo, lang);
    const next = [];
    todo.forEach((x, i) => {
      const v = res[i];
      if (v?.ok) { x.kind = v.kind; x.lines = [...new Set([...x.lines, ...v.lines])].sort((a, b) => a - b).slice(0, 12); x.quotes = v.quotes; x.unchecked = false; passed.add(x); return; }
      if (!v) { x.unchecked = failed.has(x); next.push(x); return; }
      if (v.text.length < 4) { dropped.push({ ...x, why: v.why }); return; }
      if (v.text === x.text && v.kind === x.kind) { next.push(x); return; }
      Object.assign(x, { text: v.text, kind: v.kind, lines: v.lines, quotes: v.quotes, fixes: x.fixes + 1, issue: v.why, unchecked: false });
      next.push(x);
    });
    todo = next;
  }
  // the model could not be reached for these: keep them, marked, so that the organiser decides (never silently vouched for)
  for (const x of todo) if (x.unchecked) passed.add(x); else dropped.push({ ...x });
  return { passed, dropped };
}

export async function writeMinutes(llm, input, { lang = 'en' } = {}) {
  const lines = input.map((l) => ({ who: String(l.who), text: String(l.text) }));
  const first = await write(llm, lines, lang);
  if (!first.length) throw new Error('no items');
  const [a, extra] = await Promise.all([
    followUp(llm, lines, first, lang).then(() => settle(llm, lines, first, lang)),
    complete(llm, lines, first.map((x) => ({ ...x })), lang).then(async (c) => ({ ...c, ...(await settle(llm, lines, c.missing, lang)) }), () => ({ missing: [], twice: [], passed: new Set(), dropped: [] })),
  ]);
  const gone = new Set(extra.twice.map(([keep, drop]) => (a.passed.has(first[keep]) && first[keep].room === first[drop].room ? first[drop] : null)).filter(Boolean));
  const items = first.filter((x) => a.passed.has(x) && !gone.has(x));
  for (const x of extra.missing) { // next to its topic, otherwise at the end
    if (!extra.passed.has(x)) continue;
    const at = items.findLastIndex((y) => y.topic === x.topic);
    if (at >= 0) items.splice(at + 1, 0, x); else items.push(x);
  }
  if (!items.length) throw new Error('no item passed the check');
  return { items: dedupe(items), dropped: [...a.dropped, ...extra.dropped] };
}
