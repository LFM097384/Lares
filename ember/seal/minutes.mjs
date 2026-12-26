// Ember Seal · minutes written from evidence (Node or browser; no I/O, the model is injected).
//
//   writeMinutes(llm, lines, {lang}) → Promise<{items, dropped}>
//     lines: [{who, text}]   masked transcript lines; `who` is the same token that stands for that person inside the text
//     items: [{topic, kind, text, lines:[index], quotes:[string], room:''|'personal'|'unpublished', fixes, unchecked}]
//
// Why not the gate's rewrite: it sees shuffled fragments, so it cannot know that a claim was taken back ten lines later, that
// "maybe" became a decision, or what "it" refers to. Here the model reads the numbered transcript in order:
//   1. write    items with the line numbers and verbatim quotes they rest on. How many depends on how much was said, not on
//               the number of lines: a long meeting gets a selection for somebody with three minutes, not a protocol;
//   2. notes    independently of the draft: how did each question end? (another framing of the same transcript);
//   3. check    small batches: every sentence against its lines (status, polarity, numbers, scope, final position). A wrong
//               one is rewritten and CHECKED AGAIN; what does not pass after the last round is dropped;
//   4. compare  the notes with the checked sentences: what is missing is added, what contradicts the notes is checked again
//               with the objection in view, what is listed twice is left out.
// `watch` {point(item), checked(item), gone(item)} is told about every draft, correction, check and removal as it happens (see
// peek.mjs); it changes nothing here.
// Every call starts with the same text, the numbered transcript, so all but the first are read from the provider's cache.
// Code, not the model, verifies that every quote is in the transcript. Nothing here is a privacy step: the caller runs all
// of them on the final text.
import { chatJSON } from '../core/gate/llm.mjs';
import { terms, overlap } from './lexical.mjs';

export const LONG = 1500;     // words: from here on the minutes are a selection
export const PART = 40;       // sentences per writing call, at most
export const BATCH = 5;       // sentences per checking call
export const ROUNDS = 3;      // checks per sentence, at most
const KINDS = { decided: 'decision', decision: 'decision', task: 'todo', todo: 'todo', fact: 'fact', view: 'idea', idea: 'idea', open: 'idea', question: 'idea' };

const STYLE = `HOW A SENTENCE MUST BE
1. FINAL STATE. Lines later in the meeting can correct, take back, answer or decide something said earlier. Report where it ended. A statement that somebody corrected, or that its speaker withdrew, is never reported as if it stood: write the corrected version, and mention the old one only as withdrawn or corrected. This goes for rules and scales too: when they were changed on the way, only the last version counts. What was asked for and then done during the meeting is no longer a task: give the result.
2. EXACT STRENGTH. "It was decided / agreed" only for what the meeting settled (the person in charge settles it, the others accept it, or a closing summary states it as the plan). A proposal that was not settled "was suggested"; an open question "was left open"; somebody's opinion is "one view"; a request to do something is a request or a task, not a question; "might", "probably", "I'd guess", "as far as I know" stay visible; a warning not to say or do something yet is a warning ("nothing should be said about it yet"), not a report that it was not done. The other way round is just as wrong: something that was decided must not be reported as a view or a suggestion. An objection that nobody answered, or an idea nobody took up, is not a decision against it.
3. CONDITIONS stay whole and in the right direction: what depends on what, "only if", "unless", "at least", "until", and what happens otherwise. "It works if we find two people" does not mean two people are available. "If you put it there, it gets in the way" says what would happen, not where it is.
4. NUMBERS, dates, units and what exactly they count or refer to: copy them; keep "about", "more than", "less than". A result about a sample stays a result about that sample. Do not calculate.
5. SEPARATE VOICES. When people disagree or want different things, say so ("one view … ; another …"). Never blend two people's points into one view, and never give one person's opinion, wish or experience as everybody's.
6. NOTHING ADDED: no reason, cause, consequence, judgement or link between two statements that nobody expressed. Do not explain an abbreviation or say what a word stands for unless the lines do.
7. CLEAR ALONE. A reader sees one sentence without the others: name the thing it is about. Never "the issue", "one option", "the matter", "the above".
8. NOBODY IDENTIFIED. Never a token such as [Speaker 2] or [发言者2], never a name of a participant, "the chair", "the speaker", "he" or "she", and never who said, wants or will do something. A task is written without its owner: "Action: send the draft round by Friday." Colleagues, students, contacts and other private people who are only talked about are not named either: "a colleague", "a contact at the university", 一位同事. Only well-known public people and authors of cited works may be named. Write "the group", not "we" or "our".
9. HOW A TALK ENDS. A short reply can settle a matter: "OK", "fine", "let's do that", 行, 好, 可以 to a proposal or a condition accepts it, and it is then agreed, not a question or a suggestion. A short reply can also give a point up: "yeah, true", "fair enough", "well, OK", 这倒是, 也是 after an objection means that the speaker no longer holds what was said before; do not report it as a view that stood.
10. A SENTENCE SOMEBODY WOULD WRITE. Complete, plain and grammatical, also when the talk was not. No brackets, no broken words, no quotation of slips.`;

const WRITE = `You write the minutes of a meeting from its transcript. You get numbered LINES; each starts with who speaks. Names are replaced by tokens; a token always means the same person. People who were not there will act on these minutes, so every sentence must be one that all who were there would sign.

First read the whole transcript to the end. Then write sentences ("items"): what was decided, the tasks (what, by when), the facts and figures that matter, the views that were still held at the end, and what was left open.

${STYLE}

WHAT TO LEAVE OUT: greetings, the agenda, thanks, who speaks next, questions that were answered (give the answer), steps on the way to a decision that the decision makes irrelevant. Put the reason for a decision into the same item when it is short. One outcome = one item: never list the same decision, task or number twice (a closing summary repeats what you already have). Every decision, every task with its deadline and every condition must be there; be sparing with everything else.

ROOM-ONLY MATTERS get an item of their own with "room": "personal" for a person's private life (health, family, relationships, money, the reason for an absence) and "room": "unpublished" for a result, figure or plan that a speaker asked to keep inside the group. Put into that item only what is private, and do not touch on it in any other item or topic, not even vaguely.

FOR EVERY ITEM give "l": all the line numbers it rests on, including the later line that settled or changed it, and "q": one to three short passages copied exactly, character by character, from those lines.
"k": "decided" (settled by the meeting), "task" (somebody was asked to do it and did not refuse, or took it on), "fact", "view" (an opinion or a proposal), "open" (left open).
Topics: short and neutral, in the order of the meeting; a room-only matter must not show in a topic.
Output only JSON: {"sections":[{"topic":"...","items":[{"k":"decided","t":"...","l":[12,15],"q":["..."],"room":""}]}]}`;

const SELECT = (n, topics) => `

HOW MUCH: this was a long meeting, and the reader was not there and has three minutes. Write AT MOST ${n} items under at most ${topics} topics; this rule goes before "every decision, every task". Real talk is mostly on the way to something: give where it arrived. Before you write an item, ask: would somebody who missed the meeting do, know or decide something differently because of it? If not, leave it out.
One question = one item: what was asked, how it ended, and the reason or the two positions, in one or two sentences (up to 50 words). Never one item per remark, and never two items about the same question, not even under different topics.
In this order of importance: decisions and agreed plans; tasks and deadlines; results, figures and problems that change the work; disagreements and open questions that somebody will have to settle; offers and news from outside. A report on something the others did not know (a result, a conference, a paper) deserves one or two items with its main message.
Leave out: jokes and what was only said for fun, small talk, stories, how the devices on the table behave (unless something is to be done about it), explanations of how something works that everybody present knew, ideas nobody took up, travel and arrival of single people. When a form or a questionnaire was filled in together, give the overall result in one item, not every line of it.`;

const COMPLETE = `You check that the minutes of a meeting are complete and not repetitive. You get the numbered transcript LINES and the numbered ITEMS of the minutes. Go through the lines from the first to the last and list every POINT somebody might need later: each decision, each task or request that was accepted (with its deadline), each promise and each condition attached to something, each important number or date, each correction of an earlier statement, each practical reminder, each disagreement that remained, each question left open, each private matter. Not: greetings, agenda, moderation, remarks without consequence.

For every point: "p": the point in at most 8 words; "l": its line numbers; "item": the number of the item that says it, with its deadline, number or condition, or 0 when no item does.
Under NOTES you find how somebody else, who has not seen the items, noted the end of each matter. The notes can be wrong; the LINES decide.
Only when "item" is 0, add the item that is missing: "topic" (one of the topics used, if it fits), "k": "decided", "task", "fact", "view" or "open"; "t": the sentence; "q": one to three short passages copied exactly from those lines; "room": "personal" for a private matter, "unpublished" for something a speaker asked to keep inside the group, otherwise "".

${STYLE}

Then "twice": pairs [keep, remove] of item numbers where the second says nothing that the first does not say.
Then "doubt": items that do not fit how the matter ended, according to the NOTES or to the LINES (the end was different, it was settled or given up, the wrong person's position, a wrong number): "i": the number of the item, "why": at most 20 words. Not matters of wording, and not what is only left out.
Output only JSON: {"points":[{"p":"...","l":[7],"item":3},{"p":"...","l":[9],"item":0,"topic":"...","k":"task","t":"...","q":["..."],"room":""}],"twice":[[3,9]],"doubt":[{"i":4,"why":"..."}]}`;

const BRIEF = (n) => `

This was a long meeting and the minutes are a selection on purpose. In "points", list ONLY what is missing AND important, at most ${n} points: a decision, a task with its deadline, a result or a problem that somebody who was not there would be annoyed not to find. Never a remark, a joke, an explanation or a side of a discussion that an item already covers. An empty list is a good answer.`;

const NOTES = (n) => `A colleague missed this meeting and asks you: "How did it end?" Go through the transcript LINES once from the first to the last and find the matters that were discussed (at most ${n}, the important ones). For each matter look at its LAST mention, including closing summaries, and at the short replies that follow a proposal or an objection. Then write down only the end, not the way there.
"m": the matter as a question, at most 12 words;
"end": how it ended, one sentence with the figures, deadlines and conditions that are valid at the end;
"s": "decided", "task", "answered" (a fact or a result that nobody corrected), "disagreement" (it remained), "given up" (an idea, a claim or a plan that did not survive) or "open";
"l": the line numbers where it ended.
Name nobody. Output only JSON: {"notes":[{"m":"...","end":"...","s":"decided","l":[41]}]}`;

const CHECK = `You are the strictest reader of the minutes of a meeting. You get the numbered transcript LINES and a few numbered SENTENCES from the minutes, each with its kind and the lines it is said to rest on. Expect mistakes: compare each sentence word by word with what was really said, and look through ALL the lines, above all the later ones.

For each sentence ask: Did they decide this, or only propose, ask or consider it? Or did they decide it, perhaps only later or in the closing summary, and the sentence still calls it a view or a suggestion? Is anything reversed, or a condition dropped or turned round? Is each number, date and unit right, and does it refer to the right thing? Did somebody later correct it, take it back or settle it differently? Are two people's points blended, or is one person's wish given as everybody's? Is there a reason, a link or a judgement that nobody expressed? Would a reader who sees only this sentence know what it is about? Did a short reply right after it ("yeah, true", "OK then", 这倒是, 行) give it up or settle it? Is a joke taken for a proposal, or a guess for a fact? When a sentence carries an OBJECTION by another reader, find out from the LINES who is right.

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
  // the model likes to copy the beginning of the line as well ("12. [Speaker 2]: …"); that is no part of what was said
  const q = norm(String(quote ?? '').replace(/^\s*(?:\d+\.\s*)?(?:\[?(?:Speaker|Person|发言者|人物)\s?\d+\]?\s*[:：]\s*)?/, ''));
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
const label = (x) => (x.kind === 'todo' ? 'task' : x.kind === 'decision' ? 'decided' : x.kind === 'idea' ? 'view/open' : 'fact');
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
const TWINS = `You get the numbered sentences of the minutes of a meeting. Find pairs that tell the reader the same outcome twice, also under different topics or in other words: the same decision, the same figure, the same task. Not pairs that only have the topic in common.
"keep": the number of the fuller sentence, "drop": the number of the one a reader would not miss: everything in it is also in the other. Usually there are none or few.
Output only JSON: {"pairs":[{"keep":3,"drop":9}]}`;
/** The finished sentences once more, without the transcript: what is said twice goes. A pair counts only when the words agree. */
export async function dropTwins(llm, items) {
  if (items.length < 6) return items;
  const { data } = await chatJSON(llm, [{ role: 'system', content: TWINS }, { role: 'user', content: `ITEMS:\n${items.map((x, i) => `${i + 1}. [${label(x)}] ${x.text}`).join('\n')}\n\nReturn the JSON now.` }], { temperature: 0 });
  const nums = (s) => String(s).match(/\d+(?:[.,]\d+)*/g) || [], gone = new Set();
  for (const p of Array.isArray(data?.pairs) ? data.pairs : []) {
    const a = items[Number(p?.keep) - 1], b = items[Number(p?.drop) - 1];
    if (!a || !b || a === b || gone.has(a) || a.room !== b.room || (b.kind === 'todo' && a.kind !== 'todo') || (b.kind === 'decision' && a.kind === 'idea')) continue;
    if (overlap(terms(b.text), terms(a.text)) >= 0.5 && nums(b.text).every((n) => nums(a.text).includes(n))) gone.add(b);
  }
  return items.filter((x) => !gone.has(x));
}

const QUIET = { point() {}, checked() {}, gone() {} };
const BASE = 'You work on the minutes of a meeting. First comes its transcript, one numbered line per turn; people are tokens such as [Speaker 2] or [发言者2]. What you have to do with it comes after the transcript. Answer with JSON only.';
/** One call. The transcript always comes first and in the same words, so the provider reads it from its cache after the first call. */
export const askLines = async (llm, lines, task, data, lang) => (await chatJSON(llm, [{ role: 'system', content: BASE }, { role: 'user', content: `LINES:\n${numbered(lines)}\n\n=== YOUR TASK ===\n${task}${data ? `\n\n${data}` : ''}\n\n${lang === 'zh' ? 'Write topics and sentences in Chinese (简体中文); 有观点提出 or 有建议提出 only for one view among several, never for a task, a fact or a decision.' : 'Write topics and sentences in English.'} Return the JSON now.` }], { temperature: 0 })).data;
/** How much was said, in words (a Chinese character counts for 0.6), and how many sentences the minutes should have. */
export const wordsIn = (lines) => lines.reduce((n, l) => n + (l.text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).reduce((k, w) => k + (/[\u3400-\u9fff]/.test(w) ? w.length * 0.6 : 1), 0), 0);
export function plan(lines) {
  const words = wordsIn(lines), long = words > LONG;
  return { words, long, items: Math.min(80, long ? Math.round(18 + (words - LONG) / 700) : Math.max(6, Math.round(lines.length / 2.8))) };
}

async function write(llm, lines, lang, { items, long }, watch = QUIET) {
  const parts = [], n = Math.ceil(items / PART), size = Math.ceil(lines.length / n);
  for (let a = 0; a < lines.length; a += size) parts.push([a, Math.min(lines.length, a + size)]);
  const one = async ([a, b]) => {
    const room = Math.max(6, Math.round(items / parts.length));
    const scope = parts.length > 1 ? `This is a very long meeting; other writers do the rest. Write items only for matters raised in lines ${a + 1}–${b}, but read all lines: report how those matters ended, even when that is after line ${b}.\n\n` : '';
    const data = await askLines(llm, lines, `${WRITE}${long ? SELECT(room, Math.max(4, Math.round(room / 3))) : ''}`, `${scope}${long ? 'Remember: at' : 'At'} most ${long ? '' : 'about '}${room} items.`, lang);
    const got = (Array.isArray(data?.sections) ? data.sections : []).flatMap((s) => (Array.isArray(s?.items) ? s.items : []).map((r) => readItem({ ...r, topic: s.topic }, lines)).filter(Boolean));
    got.forEach((x) => watch.point(x));
    return got;
  };
  const first = await one(parts[0]); // alone: it fills the cache for the others
  return [...first, ...(await Promise.all(parts.slice(1).map(one))).flat()];
}

/** How each matter ended, noted without sight of the draft. An empty list when the model does not answer. */
async function notes(llm, lines, lang, { items, long }) {
  const data = await askLines(llm, lines, NOTES(long ? Math.round(items * 0.8) : 30), '', lang).catch(() => null);
  return (Array.isArray(data?.notes) ? data.notes : []).filter((r) => r?.end).slice(0, 60).map((r) => ({ m: plainText(r.m), end: plainText(r.end), s: String(r.s ?? ''), l: lineNos(r.l, lines.length) }));
}

async function complete(llm, lines, items, lang, noted = [], { items: size = 0, long = false } = {}) {
  const max = long ? Math.max(4, Math.round(size / 5)) : 15;
  const data = await askLines(llm, lines, `${COMPLETE}${long ? BRIEF(max) : ''}`, `NOTES:\n${noted.map((r) => `- ${r.m} → [${r.s}] ${r.end} (lines ${r.l.map((l) => l + 1).join(', ')})`).join('\n') || '(none)'}\n\nITEMS:\n${items.map((x, i) => `${i + 1}. [${x.topic}] [${label(x)}] ${x.text}`).join('\n')}`, lang);
  const missing = (Array.isArray(data?.points) ? data.points : []).filter((r) => !Number(r?.item) && r?.t).slice(0, max).map((r) => readItem(r, lines)).filter((x) => x?.quotes.length);
  const twice = (Array.isArray(data?.twice) ? data.twice : []).map((p) => (Array.isArray(p) ? p.map((x) => Number(x) - 1) : [])).filter(([a, b]) => items[a] && items[b] && a !== b);
  const doubt = (Array.isArray(data?.doubt) ? data.doubt : []).map((r) => [items[Number(r?.i) - 1], String(r?.why ?? '').replace(/\s+/g, ' ').trim().slice(0, 200)]).filter(([x, why]) => x && why);
  return { missing, twice, doubt };
}

/** Lines after the evidence that share the most words with a sentence: where it may have been settled, changed or summed up. */
export function laterLines(item, lines, max = 3) {
  const c = terms(item.text), last = item.lines[0] ?? 0;
  return lines.map((l, i) => [i, i > last && !item.lines.includes(i) ? overlap(c, (l._t ??= terms(l.text))) : 0]).filter(([, s]) => s >= 0.15).sort((a, b) => b[1] - a[1]).slice(0, max).map(([i]) => i).sort((a, b) => a - b);
}

/** One check of a batch. Returns per sentence {ok, kind, text, lines, quotes} | null (no usable answer: check again). */
export async function checkBatch(llm, lines, batch, lang) {
  const later = (x) => { const l = laterLines(x, lines); return l.length ? `; read also ${l.map((i) => i + 1).join(', ')}` : ''; };
  const data = await askLines(llm, lines, CHECK, `SENTENCES:\n${batch.map((x, i) => `${i + 1}. [${label(x)}] ${x.text} (lines ${x.lines.map((l) => l + 1).join(', ')}${later(x)})${x.objection ? ` OBJECTION: ${x.objection}` : ''}`).join('\n')}`, lang);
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
export async function followUp(llm, lines, items, lang, watch = QUIET) {
  const views = items.filter((x) => x.kind === 'idea');
  if (!views.length) return;
  const data = await askLines(llm, lines, LATER, `DECISIONS:\n${items.filter((x) => x.kind === 'decision').map((x) => `- ${x.text}`).join('\n') || '(none)'}\n\nVIEWS:\n${views.map((x, i) => `${i + 1}. ${x.text} (lines ${x.lines.map((l) => l + 1).join(', ')})`).join('\n')}`, lang).catch(() => null);
  for (const r of Array.isArray(data?.views) ? data.views : []) {
    const x = views[Number(r?.i) - 1], text = plainText(r?.t), v = verifiedQuotes(r?.q, lines);
    if (!x || !/^(?:settled|withdrawn)$/.test(r?.state) || text.length < 8 || !v.lines.some((l) => l > x.lines[0])) continue;
    Object.assign(x, { text, kind: r.state === 'settled' ? 'decision' : x.kind, lines: [...new Set([...x.lines, ...v.lines])].sort((a, b) => a - b).slice(0, 12), quotes: v.quotes, fixes: x.fixes + 1 });
    watch.point(x);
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
export async function settle(llm, lines, items, lang, rounds = ROUNDS, watch = QUIET) {
  const passed = new Set(), dropped = [];
  let todo = items;
  for (let r = 0; r < rounds && todo.length; r++) {
    const { res, failed } = await checkAll(llm, lines, todo, lang);
    const next = [];
    todo.forEach((x, i) => {
      const v = res[i];
      if (v?.ok) { if (v.kind !== x.kind) { x.kind = v.kind; watch.point(x); } x.lines = [...new Set([...x.lines, ...v.lines])].sort((a, b) => a - b).slice(0, 12); x.quotes = v.quotes; x.unchecked = false; passed.add(x); watch.checked(x); return; }
      if (!v) { x.unchecked = failed.has(x); next.push(x); return; }
      if (v.text.length < 4) { dropped.push({ ...x, why: v.why }); watch.gone(x); return; }
      if (v.text === x.text && v.kind === x.kind) { next.push(x); return; }
      Object.assign(x, { text: v.text, kind: v.kind, lines: v.lines, quotes: v.quotes, fixes: x.fixes + 1, issue: v.why, unchecked: false });
      watch.point(x);
      delete x.objection; // it was about the old wording
      next.push(x);
    });
    todo = next;
  }
  // the model could not be reached for these: keep them, marked, so that the organiser decides (never silently vouched for)
  for (const x of todo) if (x.unchecked) passed.add(x); else { dropped.push({ ...x }); watch.gone(x); }
  return { passed, dropped };
}

export async function writeMinutes(llm, input, { lang = 'en', audit = null, watch = QUIET } = {}) {
  const lines = input.map((l) => ({ who: String(l.who), text: String(l.text) })), size = plan(lines);
  const first = await write(llm, lines, lang, size, watch);
  if (!first.length) throw new Error('no items');
  const [a, noted] = await Promise.all([followUp(llm, lines, first, lang, watch).then(() => settle(llm, lines, first, lang, ROUNDS, watch)), notes(llm, lines, lang, size)]);
  const passed = first.filter((x) => a.passed.has(x));
  const none = { missing: [], twice: [], doubt: [] };
  // `audit(lines, items)`: another reader, possibly another model → [[item, what is wrong], …]
  const [extra, audited] = await Promise.all([complete(llm, lines, passed, lang, noted, size).catch(() => none), audit ? audit(lines, passed).catch(() => []) : []]);
  // an objection goes back to the checker, which reads the lines again and has the last word
  extra.missing.forEach((x) => watch.point(x));
  const doubted = [...extra.doubt, ...audited].map(([x, why]) => Object.assign(x, { objection: x.objection ? `${x.objection}; ${why}` : why }));
  const [again, added] = await Promise.all([doubted.length ? settle(llm, lines, [...new Set(doubted)], lang, ROUNDS, watch) : { passed: new Set(), dropped: [] }, extra.missing.length ? settle(llm, lines, extra.missing, lang, ROUNDS, watch) : { passed: new Set(), dropped: [] }]);
  for (const x of doubted) delete x.objection;
  const out = new Set(doubted.filter((x) => !again.passed.has(x)));
  // the model calls two points on one topic "twice": only a sentence whose words are mostly in the other one may go
  for (const [keep, drop] of extra.twice) if (!out.has(passed[keep]) && passed[keep].room === passed[drop].room && !(passed[drop].kind === 'todo' && passed[keep].kind !== 'todo') && overlap(terms(passed[drop].text), terms(passed[keep].text)) >= 0.5) out.add(passed[drop]);
  const items = passed.filter((x) => !out.has(x));
  for (const x of extra.missing) { // next to its topic, otherwise at the end
    if (!added.passed.has(x)) continue;
    const at = items.findLastIndex((y) => y.topic === x.topic);
    if (at >= 0) items.splice(at + 1, 0, x); else items.push(x);
  }
  if (!items.length) throw new Error('no item passed the check');
  const left = await dropTwins(llm, dedupe(items)).catch(() => dedupe(items));
  for (const x of [...passed, ...extra.missing]) if (!left.includes(x)) watch.gone(x);
  return { items: left, dropped: [...a.dropped, ...again.dropped, ...added.dropped] };
}
