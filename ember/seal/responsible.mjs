// Ember Seal · who is responsible for a task, and which points come first (no I/O, the model is injected).
//
//   findOwners(llm, lines, items, lang) → Promise<Map(item → [token or name])>
//     lines: [{who, text}] masked, as in minutes.mjs; items: [{kind, text, lines}]
//     1. name    who took each task on or was given it, with the lines and the words that show it;
//     2. doubt   a second look at every pair, asked to find out why it is wrong. Only what passes both is kept.
//     Code checks in between that the words are in the transcript and that the person speaks or is addressed there. When
//     anything fails, the task has no owner: an empty place is better than the wrong name.
//   pickHighlights(llm, points, lang) → Promise<[index]>   the points for somebody with ten seconds, best first
import { chatJSON } from '../core/gate/llm.mjs';
import { askLines, verifiedQuotes } from './minutes.mjs';
import { ownable, MAX_OWNERS } from './owners.mjs';

const FIND = `The minutes of this meeting list tasks without saying whose they are. The people who were there need to know who is responsible for each. You get numbered TASKS with the lines they rest on. For every one, find out from the LINES who has to do it at the end of the meeting.

A person is responsible only when the LINES show one of these:
"took": the person said they would do it ("I'll ask them", "I can do that", 我来, 我去查一下, 这个我改), or was asked and said yes ("OK", "sure", "by Friday", 好, 可以, 没问题);
"given": somebody gave it to this person, by name or by speaking to them directly, and the person did not refuse, pass it on or leave it open; or the person asked for it and was told to go ahead.
A [decision] often means work as well: find out who took that work on, or whom an instruction inside it ("wait before you order it") was spoken to and who said yes to it. When it only settles how things are, or forbids something, nobody is responsible.
NOT responsible: who proposed it, asked for it, reported it, decided it or knows about it; who declined or only said "maybe"; who did something similar before.
When it moved to somebody else later, only the last one counts. When a sentence contains several things to do and different people do them, name everyone who has a part. Agreeing with a plan of the group ("yes, we can start soon", "fine, Tuesday") is not taking it on. When the whole group does it, when a department or a firm does it, or when you are not sure: nobody. An empty answer is a good answer; a wrong name is a serious mistake.
"I" is the person at the start of that line. To find who "you" is, look at who answers and at the lines before.

For every task return:
"i": its number;
"l": the numbers of the lines where it was given and where it was accepted;
"q": one or two passages copied exactly, character by character, from those lines;
"who": the people, as the token at the start of the line, e.g. "[Speaker 2]" or "[发言者2]". Somebody who was not there but was given the task: exactly as the LINES call them.
Output only JSON: {"tasks":[{"i":1,"l":[12,13],"q":["..."],"who":["[Speaker 2]"]},{"i":2,"l":[],"q":[],"who":[]}]}`;

const DOUBT = `Somebody claims to know who is responsible for the tasks from this meeting. You get numbered CLAIMS: a person and a task or decision that this person is said to have a part in (a token stands for the person whose lines start with it). Your job is to find the wrong ones. A wrong name on a task causes trouble; expect mistakes.

A claim is right only when the LINES show that this very person said they would do it or a part of it, or said yes when asked, was given it by name or directly and did not refuse, or asked for it and was told to go ahead. It is wrong when the person only proposed it, asked for it or decided that it should be done; when "you" was somebody else; when somebody else took it later; when it was left open, declined or only considered; when what the person took on is not in the sentence at all; when the person only agreed with what the group ("we") is going to do.
Many sentences hold several things to do, or a decision and the work that follows from it. The claim says "has a part in": it is right when this person took on ANY one of them, also when other people do the rest.

For each claim return, in this order:
"q": one or two passages copied exactly from the LINES that decide it, best the person's own words;
"why": at most 20 words: who said what to whom;
"ok": true or false. Not sure is false.
Output only JSON: {"claims":[{"i":1,"q":["..."],"why":"...","ok":true}]}`;

const TOKEN = /^\[(?:Speaker|Person|发言者|人物)\s?\d+\]$/;
const NOBODY = /^(?:i|you|we|he|she|they|someone|everybody|everyone|all|nobody|none|the .*|a .*|an .*|我|你|您|他|她|我们|你们|他们|大家|各位|有人|某人|所有人|全体.*|.*(?:部|组|处|方|团队|公司|那边|老师们|同事们?))$/i;
const nums = (v, n) => (Array.isArray(v) ? v : []).map((x) => Number(String(x).replace(/^L/i, '')) - 1).filter((x) => Number.isInteger(x) && x >= 0 && x < n);
/** The person, as this meeting knows them: the token of a speaker or of somebody mentioned, or a name that is said in `lines`. */
export function person(raw, at, lines) {
  const s = String(raw ?? '').trim();
  if (TOKEN.test(s)) return lines.some((l) => l.who === s) || at.some((i) => lines[i].text.includes(s)) ? s : null;
  if (s.length < 2 || s.length > 40 || NOBODY.test(s) || !/^[\p{Lu}\u3400-\u9fff]/u.test(s) || /[[\]{}⟦⟧]/.test(s)) return null;
  return at.some((i) => lines[i].text.includes(s)) ? s : null;
}
/** Does the evidence concern this person at all: do they speak there, are they named there, or do they answer right after? */
const present = (who, at, lines) => at.some((i) => lines[i].who === who || lines[i].text.includes(who) || lines[i + 1]?.who === who);

export async function findOwners(llm, lines, items, lang = 'en') {
  const out = new Map(), tasks = items.filter((x) => ownable(x.kind));
  if (!tasks.length) return out;
  const shown = (x) => `[${x.kind === 'todo' ? 'task' : 'decision'}] ${x.text}${x.lines?.length ? ` (lines ${x.lines.map((l) => l + 1).join(', ')})` : ''}`;
  const data = await askLines(llm, lines, FIND, `TASKS:\n${tasks.map((x, i) => `${i + 1}. ${shown(x)}`).join('\n')}`, lang);
  const pairs = [], seen = new Set();
  for (const r of Array.isArray(data?.tasks) ? data.tasks : []) {
    const x = tasks[Number(r?.i) - 1], v = verifiedQuotes(r?.q, lines);
    if (!x || seen.has(x) || !v.lines.length) continue; // no words from the transcript: no owner
    seen.add(x);
    const at = [...new Set([...v.lines, ...nums(r?.l, lines.length)])];
    for (const raw of (Array.isArray(r?.who) ? r.who : [r?.who]).slice(0, MAX_OWNERS)) {
      const who = person(raw, at, lines);
      if (who && present(who, at, lines) && !pairs.some((p) => p.x === x && p.who === who)) pairs.push({ x, who });
    }
  }
  if (!pairs.length) return out;
  const second = await askLines(llm, lines, DOUBT, `CLAIMS:\n${pairs.map((p, i) => `${i + 1}. ${p.who} has a part in: ${p.x.text}${p.x.lines?.length ? ` (lines ${p.x.lines.map((l) => l + 1).join(', ')})` : ''}`).join('\n')}`, lang);
  const verdict = new Map();
  for (const r of Array.isArray(second?.claims) ? second.claims : []) {
    const i = Number(r?.i) - 1;
    if (pairs[i]) verdict.set(i, !verdict.has(i) && (r.ok === true || r.ok === 'true') && verifiedQuotes(r.q, lines).lines.length > 0); // two verdicts on one claim: not sure
  }
  pairs.forEach((p, i) => { if (verdict.get(i)) out.set(p.x, [...(out.get(p.x) || []), p.who]); });
  return out;
}

const PICK = `You get the numbered POINTS of the minutes of a meeting. Somebody opens them and has ten seconds. Which points must they read? Choose at most five, the most important first.
First: what was decided and changes what people do; tasks with a deadline or whose delay hurts. Then: a result or a problem that changes the plan. Not: opinions, open remarks, background, organisational trifles. Never two points about the same matter. [sealed] stands for words this reader cannot see: do not choose a point that says little without them.
Output only JSON: {"points":[4,1,9]}. Do not write anything about the points.`;
/** Numbers only: whatever else the model writes is thrown away, so this step cannot add a word to the minutes. */
export async function pickHighlights(llm, points) {
  if (points.length < 4) return []; // three points are read in ten seconds anyway
  const { data } = await chatJSON(llm, [{ role: 'system', content: PICK }, { role: 'user', content: `POINTS:\n${points.map((p, i) => `${i + 1}. [${p.kind === 'todo' ? 'task' : p.kind === 'decision' ? 'decided' : p.kind === 'idea' ? 'view/open' : 'fact'}] ${p.text}`).join('\n')}\n\nReturn the JSON now.` }], { temperature: 0 });
  return [...new Set((Array.isArray(data?.points) ? data.points : []).map((x) => Number(x) - 1))].filter((i) => Number.isInteger(i) && points[i]);
}