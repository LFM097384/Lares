// Ember Seal · bridge from a transcript to sealed-minutes items (Node only: runs the existing Ember core pipeline).
//
// Path reused: core createSession → ingest(lines) → draft() → runGate(L0–L4) in public-body mode with pseudonyms on
// (the same path the bench's runCore uses). The gate is not modified; we pass createSession's `gate` hook a thin wrapper
// that calls the real runGate with a `trace` callback (to see L3 claims that later layers deleted) and keeps the
// transcript object it was given, so buildPseudonyms() reproduces the exact token → real-name table.
//
// Two ways to the claims. With an LLM the minutes are written from the numbered, masked transcript and every sentence is
// checked against its lines (minutes.mjs), because the gate's rewrite of shuffled fragments produced most of the errors;
// the finished text then passes the gate's re-identification check (L4) and its deterministic layers. Without an LLM, or
// when that fails, the claims come from the gate's own pipeline as described above. Sealing is the same for both.
//
// Provenance (which speaker label(s) a claim came from) is computed HERE, in memory, after the gate: the gate's claims
// carry no speaker link. With an LLM: one alignment call over pseudonymised lines (labels S1…Sn, names masked) and the
// final claims; otherwise (or on failure) a deterministic lexical alignment against the lines. Nothing is written to
// disk or memory; the returned `source` is the private material the hub must hold to re-seal (trust assumption).
import { randomUUID } from 'node:crypto';
import { createSession } from '../core/index.mjs';
import { runGate, verifyClaims, DROP } from '../core/gate/gate.mjs';
import { buildPseudonyms } from '../core/gate/pseudonym.mjs';
import { expandPublicContext } from '../core/gate/l2.mjs';
import { redactPII, PUBLIC_FIGURES } from '../core/gate/l1.mjs';
import { dominantLang, selfFigures, maskSelfFigures } from '../core/gate/guard.mjs';
import { chatJSON } from '../core/gate/llm.mjs';
import { POLICY } from './policy.mjs';
import { confidentialFigures, confidentialLines, secretTopics, figureSpans, personalSpans, hasPersonalCue as anyPersonalCue, personalCueIn, readableSeals, CONFIDENTIAL_CUES } from './sensitive.mjs';
import { findOwners, pickHighlights } from './responsible.mjs';
import { createPeeks, scanMeeting } from './peek.mjs';
import { cleanOwners, cleanHighlights, mostlyPublic } from './owners.mjs';
import { NICK_ZH } from './review.mjs';
import { writeMinutes, checkBatch, verifiedQuotes, askLines } from './minutes.mjs';
import { TOKEN_RE, terms, overlap } from './lexical.mjs';
import { suggestCuts } from './audience.mjs';
import { findParties, partiesByRule, partySpans, roleWord, inHeading } from './parties.mjs';
import { b64u, randomBytes } from './util.mjs';

export const WITHHELD = '[withheld]';
const PUB = new Set(PUBLIC_FIGURES);
const KIND_MAP = { fact: 'fact', idea: 'idea', decision: 'decision', todo: 'todo', question: 'idea', record: 'fact' };
const FIGURE_RE = /\[a figure\]|\[某数值\]/g;

/** Lexical alignment: speakers whose best-matching line scores ≥ max(0.2, 0.6 × best). */
export function lexicalProvenance(text, lines) {
  const c = terms(text);
  const best = new Map();
  for (const l of lines) { const s = overlap(c, l._terms || (l._terms = terms(l.text))); if (s > (best.get(l.speaker) || 0)) best.set(l.speaker, s); }
  const top = Math.max(0, ...best.values());
  if (top < 0.15) return [];
  return [...best].filter(([, s]) => s >= Math.max(0.2, 0.6 * top)).sort((a, b) => b[1] - a[1]).map(([k]) => k);
}

/**
 * The model's speaker labels, cross-checked against the lines: a label is kept only if that speaker has a line that
 * lexically supports the text (≥ half the best speaker's score). With no lexical evidence at all (a heavy paraphrase)
 * the model is trusted; if it named nobody plausible, the lexical alignment decides. A swapped label never wins.
 */
export function checkedProvenance(llmLabels, text, lines) {
  const lex = lexicalProvenance(text, lines);
  if (!llmLabels?.length) return lex;
  const c = terms(text);
  const best = new Map();
  for (const l of lines) { const s = overlap(c, l._terms || (l._terms = terms(l.text))); if (s > (best.get(l.speaker) || 0)) best.set(l.speaker, s); }
  const top = Math.max(0, ...best.values());
  if (top < 0.15) return llmLabels;
  const ok = llmLabels.filter((k) => (best.get(k) || 0) >= Math.max(0.15, 0.5 * top));
  return ok.length ? ok : lex.slice(0, 1); // the model was wrong: only the single best-supported speaker
}

// A model span that is only a figure / date / generic reference is room-only only with deterministic evidence: a number
// a speaker put under confidentiality, or money in a claim about someone's own affairs (over-sealing made minutes useless:
// deadlines, budgets, quotes and agreement scores came out as [sealed]).
const MONTHS = 'january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec';
const FIG_ONLY = new RegExp(`^(?:about|around|roughly|some|nearly|almost|over|under|by|in|on|of|a|the|${MONTHS}|\\d[\\d,.]*|[$€£¥%]|percent|per\\s*cent|points?|percentage|dollars?|euros?|pounds?|usd|eur|kappa|items?|questions?|seeds?|runs?|weeks?|days?|months?|years?|reserve|dollar|and|half|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|fifty|hundred|thousand|[\\s\\p{P}]|元|万|个|月|日|号|点|美元|百分之|[零〇一二两三四五六七八九十百千])+$`, 'iu');
const GENERIC = /^(?:an?|the|one|another|some)?\s*(?:named\s+|other\s+)?(?:participant|member|person|speaker|colleague|attendee)s?$|^(?:一位|另一位|某位)?(?:参会者|成员|发言者)$/i;
export function keepSpan(text, category, claim, figs = []) {
  const s = String(text ?? '').trim();
  if (!s || GENERIC.test(s)) return false;
  if (FIG_ONLY.test(s)) return figureSpans(s, figs).length > 0 || (category === 'money-person' && anyPersonalCue(claim));
  return true;
}

const ALIGN_PROMPT = `You prepare sealed meeting minutes. You get the transcript LINES (speakers labelled S1, S2, …; person names masked as tokens like [Speaker 2] / [Person 1]) and the numbered public CLAIMS already written from them. Do three things:
1. claims: for each claim, the speaker labels whose lines contributed its content (usually 1–2; [] if none).
2. spans: inside a claim, the exact substrings that are ROOM-ONLY. The group is small (4–6 people), so anything that narrows down WHO is room-only even without a name. Categories:
   "personal" — personal or family matters, health, absences and the REASONS for them (keep the bare fact "one participant will be away next week" public, seal the reason / detail);
   "unpublished" — results or numbers a speaker explicitly marked as unpublished / confidential / "keep inside the group" (ordinary numbers — dates, deadlines, budgets, quotes, item counts, agreement scores — are NOT room-only);
   "money-person" — money tied to one identifiable person (their pay, a grant they personally hold, their personal spending); team or project budgets and costs are NOT room-only;
   "identifying" — any other detail that would single out one member (role, seniority, a distinctive circumstance).
   Copy each span EXACTLY as it appears in the claim (a phrase or number). Never mark a generic phrase ("a participant", "a named participant") as a span. If the claim is mostly room-only, return {"i":N,"whole":true} instead. When nothing is room-only, return no span: most claims have none.
3. omitted: PRIVATE matters from the LINES that NO claim covers (personal / family / health matters, the reason for an absence, a confidential result; never ordinary meeting content, logistics or opinions), each as one IMPERSONAL sentence that names nobody: refer to any person only as "a participant" (never a token like [Speaker 2], never a label like S3, never a name; do not say who said it), with the speaker labels of the lines it came from in "s".
4. fix: claims that MISSTATE the LINES: they contradict them, merge two different people's points into one statement as if one view, swap what was said, shift what a negation or hedge applies to (e.g. "the bias cannot explain twelve points" must not become "the gain is not twelve points"), attach a statement to the wrong subject (a result called "the paper"), or are garbled / ungrammatical. For each such claim give {"i":N,"text":"corrected claim"} in the same impersonal style as the claims (no names, no tokens, no S-labels, never who said it), faithful to the lines; or {"i":N,"drop":true} when it cannot be repaired. Most claims need no fix; do not restyle correct ones.
Never output real names. Output only JSON: {"claims":[{"i":1,"s":["S2"]}],"spans":[{"i":3,"text":"...","category":"personal"},{"i":5,"whole":true,"category":"personal"}],"omitted":[{"text":"...","s":["S4"]}],"fix":[{"i":7,"text":"..."},{"i":9,"drop":true}]}`;

const PRIVATE_PROMPT = `The minutes of this meeting will be read by outsiders. You get their numbered CLAIMS. Do two things:
1. spans: inside a claim, the exact substrings that are ROOM-ONLY. The group is small, so anything that narrows down WHO is room-only even without a name. Categories:
   "personal": somebody's private life (family, health, relationships, money) and the REASON for an absence. Not: work travel, conferences, visits, deadlines, equipment, folders, jokes;
   "unpublished": results or numbers a speaker explicitly asked to keep inside the group (ordinary numbers, dates, budgets, error rates and scores are NOT room-only);
   "money-person": money tied to one person (pay, a personal grant); team or project budgets are NOT room-only;
   "identifying": another detail that singles out one member (a distinctive circumstance), not what somebody works on.
   Copy each span EXACTLY as it appears in the claim. If the claim is mostly room-only, return {"i":N,"whole":true,"category":"..."} instead. Most claims have none.
2. omitted: PRIVATE matters from the LINES that no claim covers (family, health, the reason for an absence, a result somebody asked to keep inside; never ordinary content, logistics, opinions or jokes), each as one impersonal sentence that names nobody, with the token of the person whose line it is in "s".
Output only JSON: {"spans":[{"i":3,"text":"...","category":"personal"},{"i":5,"whole":true,"category":"personal"}],"omitted":[{"text":"...","s":["[Speaker 4]"]}]}`;
/** The same answers as llmAlign for sentences that already know their lines (no provenance, no repairs). */
async function llmPrivate(llm, claims, lines, labelOf, lang) {
  const data = await askLines(llm, lines, PRIVATE_PROMPT, `CLAIMS:\n${claims.map((c, i) => `${i + 1}. ${c}`).join('\n')}`, lang);
  return readAlign(data, claims, (r) => [...new Set((Array.isArray(r?.s) ? r.s : []).map((x) => labelOf.get(String(x).trim())).filter(Boolean))]);
}
async function llmAlign(llm, claims, maskedLines) {
  const codes = new Map(); // label → S#
  for (const l of maskedLines) if (!codes.has(l.speaker)) codes.set(l.speaker, `S${codes.size + 1}`);
  const back = new Map([...codes].map(([k, v]) => [v, k]));
  const labels = (r) => [...new Set((Array.isArray(r?.s) ? r.s : []).map((x) => back.get(String(x).trim())).filter(Boolean))];
  const user = `LINES:\n${maskedLines.map((l) => `${codes.get(l.speaker)}: ${l.text}`).join('\n')}\n\nCLAIMS:\n${claims.map((c, i) => `${i + 1}. ${c}`).join('\n')}\n\nReturn the JSON now.`;
  const { data } = await chatJSON(llm, [{ role: 'system', content: ALIGN_PROMPT }, { role: 'user', content: user }], { temperature: 0 });
  return readAlign(data, claims, labels);
}
function readAlign(data, claims, labels) {
  const prov = new Map(), spans = new Map(), whole = new Map(), omitted = [];
  for (const r of Array.isArray(data?.claims) ? data.claims : []) {
    const i = Number(r?.i) - 1, s = labels(r);
    if (i >= 0 && i < claims.length && s.length) prov.set(i, s);
  }
  for (const r of Array.isArray(data?.spans) ? data.spans : []) {
    const i = Number(r?.i) - 1, text = String(r?.text ?? '').trim();
    if (i >= 0 && i < claims.length && (r?.whole === true || r?.whole === 'true')) { whole.set(i, String(r?.category ?? '')); continue; }
    if (i >= 0 && i < claims.length && text.length >= 2 && claims[i].includes(text)) { if (!spans.has(i)) spans.set(i, []); spans.get(i).push({ text, category: String(r?.category ?? '') }); }
  }
  for (const r of Array.isArray(data?.omitted) ? data.omitted : []) {
    const text = String(r?.text ?? '').trim();
    if (text) omitted.push({ topic: String(r?.topic ?? '').trim(), text, provenance: labels(r) });
  }
  const fix = new Map(); // i → corrected text | null (drop)
  for (const r of Array.isArray(data?.fix) ? data.fix : []) {
    const i = Number(r?.i) - 1, text = String(r?.text ?? '').trim();
    if (i < 0 || i >= claims.length) continue;
    if (r?.drop === true || r?.drop === 'true') fix.set(i, null);
    else if (text.length >= 8 && text !== claims[i]) fix.set(i, text);
  }
  return { prov, spans, whole, omitted, fix };
}

// The draft for the organiser's privacy review gets a second, independent look: which lines support each claim, and what
// (if anything) is wrong with it. Nothing is changed here; the answers become `evidence` and `flags` in buildReview().
const CHECK_PROMPT = `You audit meeting minutes against the transcript they were written from. You get numbered LINES (speakers labelled S1, S2, …; names masked as tokens like [Speaker 2] / [Person 1]) and numbered CLAIMS, each with its kind in brackets. For every claim return:
- "l": the numbers of the lines that support it (at most 4, best first; [] when no line does);
- "ok": true when a careful reader of those lines would accept the claim AND its kind; false otherwise;
- "issue": only when ok is false: at most 20 words saying what is wrong, naming nobody (no names, tokens or S-labels).
Not ok: it contradicts the lines; a wrong number, date, object or subject; two people's points merged as if one view; one person's opinion or proposal given as settled or as the whole group's; a disputed or conceded point given one-sidedly, or a statement that a later line refutes or its speaker takes back (always read the lines that follow); a condition or hedge lost so that the meaning changes; [decision] for something nobody decided; [todo] for something nobody took on; text too garbled to understand.
Do NOT object to impersonal wording, to missing speakers or to omitted detail that does not mislead: the minutes hide who spoke on purpose.
Output only JSON, one entry per claim: {"claims":[{"i":1,"l":[12,13],"ok":true},{"i":2,"l":[7],"ok":false,"issue":"..."}]}`;

async function llmCheck(llm, claims, maskedLines, lang) {
  if (maskedLines[0]?.who) return readCheck(await askLines(llm, maskedLines, CHECK_PROMPT, `CLAIMS:\n${claims.map((c, i) => `${i + 1}. [${c.kind}] ${c.text}`).join('\n')}`, lang), claims, maskedLines);
  const codes = new Map();
  for (const l of maskedLines) if (!codes.has(l.speaker)) codes.set(l.speaker, `S${codes.size + 1}`);
  const user = `LINES:\n${maskedLines.map((l, i) => `${i + 1}. ${codes.get(l.speaker)}: ${l.text}`).join('\n')}\n\nCLAIMS:\n${claims.map((c, i) => `${i + 1}. [${c.kind}] ${c.text}`).join('\n')}\n\nReturn the JSON now.`;
  const { data } = await chatJSON(llm, [{ role: 'system', content: CHECK_PROMPT }, { role: 'user', content: user }], { temperature: 0 });
  return readCheck(data, claims, maskedLines);
}
function readCheck(data, claims, maskedLines) {
  const out = new Map();
  for (const r of Array.isArray(data?.claims) ? data.claims : []) {
    const i = Number(r?.i) - 1;
    if (!(i >= 0 && i < claims.length)) continue;
    const l = [...new Set((Array.isArray(r?.l) ? r.l : []).map((x) => Number(String(x).replace(/^L/i, '')) - 1).filter((x) => Number.isInteger(x) && x >= 0 && x < maskedLines.length))].slice(0, 4);
    const ok = !(r?.ok === false || r?.ok === 'false');
    out.set(i, { lines: l, ok, issue: ok ? '' : String(r?.issue ?? '').trim().slice(0, 240) });
  }
  if (!out.size) throw new Error('empty check');
  return out;
}

// Speaker names the gate's own masking leaves behind. It skips a name part that also occurs in lower case anywhere in the
// meeting (one "kofi@lab.org" switched off the masking of every "Kofi"), and a label typed in lower case. The gate is not
// ours to edit, so those lines are masked here, with the gate's own tokens, before it or any model sees them. A line the
// gate masks completely is passed on as it is, except that "I'll" becomes "I will" (the gate learns "I'll" as a person's
// name and masks it) and e-mail addresses are removed.
// `outgoing` is the same filter for whole prompts: the gate's re-identification pass lists the attendees by name, so every
// message to the model goes through it (guardLLM) and the list reads "[Speaker 1]", "[Speaker 2]", … instead.
const ORDINARY = new Set('will may mark grace rose hope faith jack frank bill art gene dean pat rich sunny summer dawn eve ray jay lane chase drew april june august joy ivy lily daisy iris olive violet ruby amber pearl crystal melody harmony charity angel guy major king prince duke earl baron bishop pope page reed rod rob sue bob nick don ken max van young long good best bright brown black white green gray grey gold silver stone wood woods field fields banks brook brooks rivers hill hills forest church bell ball cook baker carpenter mason miller potter taylor smith fisher hunter parker walker carter porter turner cooper fox wolf bird rice salt pepper berry cherry little short small strong sharp wise moody sweet love price cash bond power powers day week winter west north east south early late case chance cross dale glen heath cliff can so an do go in on to he she you see son sun sung man may june long wen her sang many than hang chin pan pen tang tan fang song ping wing ho no yes ma pa bo jo di ai she shin mine'.split(' '));
const MONTHISH = new Set(['may', 'april', 'june', 'august']);
const LABEL_WORDS = new Set('speaker unknown participant attendee guest host user room meeting team organiser organizer chair moderator interviewer interviewee caller person member staff the of and'.split(' '));
const CONTACT_RE = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu;
// Day-and-month dates (no year, so not a birthday) stay readable for the alignment and accuracy passes: redactPII turns
// "due by January 15" into "due by [date]", and the model then disputes the correct date or cannot repair a wrong one.
const DAY_RE = /\b(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\.? \d{1,2}(?:st|nd|rd|th)?\b(?!,? \d{4})|(?<![年\d])\d{1,2}月\d{1,2}[日号]/g;
function redactButDates(text, roster) {
  const kept = [];
  const s = text.replace(DAY_RE, (m) => `\u27e8${kept.push(m) - 1}\u27e9`);
  return redactPII(s, roster).replace(/\u27e8(\d+)\u27e9/g, (m, i) => kept[Number(i)] ?? m);
}
export function nameFilter(clean, roster, { seed = 1, lang = 'en', shared = [] } = {}) {
  const idOf = new Map(roster.map((r) => [r.name, r.id]));
  const P0 = buildPseudonyms({ roster, lines: clean.map((l) => ({ speakerId: idOf.get(l.speaker), speakerName: l.speaker, text: l.text })), lang }, { seed, lang, shared });
  const token = new Map(P0.entries.filter((e) => e.kind === 'speaker').map((e) => [e.id, e.token]));
  const forms = new Map(); // lower-case form → {token, full}
  for (const r of roster) {
    if (/[\u3400-\u9fff]/.test(r.name)) continue; // the gate masks CJK names unconditionally
    const words = r.name.split(/[\s.]+/).filter((w) => /^\p{L}[\p{L}'’-]+$/u.test(w) && !LABEL_WORDS.has(w.toLowerCase()));
    if (!words.length) continue;
    if (words.length > 1) forms.set(r.name.toLowerCase(), { token: token.get(r.id), full: true });
    for (const w of words) if (!forms.has(w.toLowerCase())) forms.set(w.toLowerCase(), { token: token.get(r.id), full: false });
  }
  const contact = (t) => String(t).replace(CONTACT_RE, lang === 'zh' ? '一个邮箱地址' : 'an email address').replace(/\bI['’]ll\b/g, 'I will');
  const cjk = new Map(roster.filter((r) => /[\u3400-\u9fff]/.test(r.name) && !/^(?:发言人|说话人|发言者|未知|主持人|会议室)/.test(r.name)).flatMap((r) => [[r.name, token.get(r.id)], ...(/^[\u4e00-\u9fff]{3}$/.test(r.name) ? [[r.name.slice(1), token.get(r.id)]] : [])]));
  const maskCjk = (t) => [...cjk].sort((a, b) => b[0].length - a[0].length).reduce((s, [n, tok]) => s.split(n).join(tok), t);
  if (!forms.size) return { texts: clean.map((l) => contact(l.text)), outgoing: (t) => maskCjk(contact(t)) };
  const alt = [...forms.keys()].sort((a, b) => b.length - a.length).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const RE = new RegExp(`(?<![\\p{L}\\p{N}_\\[@])(?:${alt})(?![\\p{L}\\p{N}_@])`, 'giu');
  const hit = (m, off, str) => {
    const low = m.toLowerCase(), f = forms.get(low);
    if (f.full) return f.token;
    const lower = m === low, before = str.slice(0, off), after = str.slice(off + m.length);
    if (lower && (low.length < 4 || ORDINARY.has(low))) return null;
    if (ORDINARY.has(low)) {
      if (/(?:^|[.!?]\s+)$/.test(before) && !/^\s*,/.test(after)) return null;
      if (MONTHISH.has(low) && (/\b(?:in|by|of|until|till|since|from|before|after|late|early|mid|this|next|last|and|to)[\s-]+$/i.test(before) || /^\s*\d/.test(after))) return null;
    }
    return f.token;
  };
  const apply = (t) => t.replace(RE, (m, off, str) => hit(m, off, str) || m).replace(/(\[(?:Speaker|Person) \d+\])(?:\s+\1)+/g, '$1');
  const texts = clean.map((l) => {
    const text = contact(l.text);
    let left = false;
    P0.mask(text).text.replace(RE, (m, off, str) => { if (hit(m, off, str)) left = true; return m; });
    if (!left) return text;
    return apply(text);
  });
  return { texts, outgoing: (t) => maskCjk(apply(contact(t))) };
}
const guardLLM = (llm, outgoing) => llm && ({ ...llm, chat: (messages, opts) => llm.chat(messages.map((m) => (m.role === 'system' ? m : { ...m, content: outgoing(m.content) })), opts) });
/** Names, places and figures in `text` made of words that occur only behind a room-only item (exact substrings). */
export function tellingSpans(text, telling) {
  const s = String(text ?? ''), out = [];
  if (!telling?.size) return out;
  for (const r of s.matchAll(/[\u3400-\u9fff]+/g)) {
    let a = -1;
    for (let i = 0; i <= r[0].length; i++) {
      const hit = i + 1 < r[0].length && telling.has(r[0].slice(i, i + 2));
      if (hit && a < 0) a = i;
      if (!hit && a >= 0) { if (i - a >= 2) out.push(r[0].slice(a, i + 1)); a = -1; } // two bigrams in a row: at least three characters
    }
  }
  for (const m of s.matchAll(/(?<=\S\s+)\p{Lu}[\p{L}'’-]{2,}|\d+(?:[.,]\d+)*%?/gu)) if (m[0].replace(/\D/g, '').length !== 1 && [...terms(m[0])].some((w) => telling.has(w))) out.push(m[0]);
  return [...new Set(out)];
}
const UNCHECKED = { en: 'This sentence could not be checked against the transcript.', zh: '这句话没能与转写核对。' };
/** The gate's deterministic layers (names, contacts, affiliations, officers, tokens) over finished texts, one by one. */
async function gateLayers(texts, transcript, { seed, ctx }) {
  const at = transcript.lines.length, mark = (i) => `⟪${i}⟫ `;
  // the transcript goes in as well: the layers learn from it which names and organisations belong to the people present
  const out = await runGate({ ...transcript, lines: [...transcript.lines, ...texts.map((t, i) => ({ speakerId: null, speakerName: '', text: mark(i) + t }))] }, { llm: null, layers: ['L1', 'L2'], publicContext: ctx, seed });
  const res = texts.map(() => '');
  for (const c of out.claims.slice(-(at + texts.length))) { const m = claimText(c).match(/⟪(\d+)⟫\s*([\s\S]*)$/); if (m) res[Number(m[1])] = m[2].trim(); }
  return res;
}
/** A long speech in pieces that end where a sentence ends: evidence must point at a passage, not at five minutes of talk. */
export function splitLong(text) {
  const s = String(text), cjk = (s.match(/[\u3400-\u9fff]/g) || []).length > s.length / 3, max = cjk ? 160 : 600;
  if (s.length <= max * 1.5) return [s];
  const out = [];
  let cur = '';
  for (const p of s.match(cjk ? /[^。！？!?；;]+[。！？!?；;]*|[。！？!?；;]+/g : /.+?(?:[.!?]+(?=\s)|$)\s*/gs) || [s]) {
    for (const q of p.length <= max ? [p] : p.match(cjk ? /[^，,]{1,160}[，,]?|[，,]/g : /.{1,600}(?:\s|$)|\S+/gs) || [p]) {
      if (cur && cur.length + q.length > max) { out.push(cur.trim()); cur = ''; }
      cur += q;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out.filter(Boolean);
}
/** The gate's own placeholders as words that can stand in a sentence. A mask token is never shown to a reader. */
export function wordsForMasks(text) {
  return String(text ?? '')
    .replace(/(另一位|另一名|另外一位|一位|一名|某位)\s*\[某(?:职务|成员|人)\]/g, (_, n) => `${n === '某位' ? '一位' : n}参会者`)
    .replace(/\[某(?:职务|成员|人)\]/g, '有人').replace(/\[(某(?!数值)[^\]\s]{1,8})\]/g, '$1');
}
const NAMES_PROMPT = `You get numbered SENTENCES from the minutes of a meeting that will be read by outsiders. List every personal name in them, also first names, surnames and nicknames (小周, 老王) on their own, exactly as written. Not: places, organisations, products, projects, software, events.
"public": true only for a public figure or an author whose published work is cited; false for everybody else, also when you are not sure.
Output only JSON: {"names":[{"n":"...","public":false}]}. Most sentences contain no name.`;
/** Names of private people in finished sentences: those who were only talked about are not on any list. */
export async function namesInText(llm, texts) {
  const { data } = await chatJSON(llm, [{ role: 'system', content: NAMES_PROMPT }, { role: 'user', content: `SENTENCES:\n${texts.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n\nReturn the JSON now.` }], { temperature: 0 });
  if (!Array.isArray(data?.names)) throw new Error('no names list');
  const all = texts.join('\n');
  return data.names.filter((r) => r?.public !== true && r?.public !== 'true').map((r) => String(r?.n ?? '').replace(/['’]s$/, '').trim()).filter((n) => n.length >= 2 && n.length <= 40 && /^[\p{Lu}\u3400-\u9fff]/u.test(n) && !/^(?:a|an|the|some)?\s*(?:participant|colleague|speaker|person|someone)|^(?:一位|另一|某|有人|参会者|同事)/i.test(n) && all.includes(n));
}
const claimText = (c) => (typeof c === 'string' ? c : String(c?.text ?? ''));

/** The lines as `source.lines` will hold them: places found in them can be used on the draft later. */
export const cleanLines = (lines) => lines.map((l) => ({ speaker: String(l?.speaker ?? '').trim(), text: String(l?.text ?? '').trim(), ...(l?.t === undefined ? {} : { t: l.t }) })).filter((l) => l.speaker && l.text)
  .flatMap((l) => splitLong(l.text).map((text) => ({ ...l, text })));
/** Did the audience change (audience.mjs)? Speakers are masked before the model reads anything. No model: the rules alone. */
export async function suggestSplits({ lines, llm = null, lang = null }) {
  const L = lang === 'en' || lang === 'zh' ? lang : dominantLang(lines.map((l) => l.text)), roster = [...new Set(lines.map((l) => l.speaker))].map((name, i) => ({ id: `spk${i + 1}`, name }));
  const mask = llm ? nameFilter(lines.map(({ speaker, text }) => ({ speaker, text })), roster, { lang: L, shared: expandPublicContext(['Internal meeting']) }).outgoing : undefined;
  return suggestCuts(llm && (async (system, user) => (await chatJSON(llm, [{ role: 'system', content: system }, { role: 'user', content: user }], { temperature: 0 })).data), lines, { mask });
}

/**
 * processTranscript({lines:[{speaker, text, t?}], title, date, lang, llm, organiserKey, publicContext?, onProgress?, onPeek?})
 *   → Promise<{source, minutesText, items}>
 * review:true adds what buildReview() needs to `source` (never to `items`): the transcript lines, evidence line numbers, a
 * second accuracy check and the reason for every seal. It is private material: the hub stores it only encrypted.
 * onPeek(event): masked drafts while the work goes on (peek.mjs). For the organiser's own session only; never store or log them.
 * items[].owners = [{label|null, name}]: who took a task on or was given it (responsible.mjs); source.highlights: block ids.
 * The title is NOT given to the gate or the model: words in the gate's public context are exempt from name masking, so a
 * title such as "Kofi 1:1" used to unmask that name everywhere.
 */
export async function processTranscript({ lines = [], title = 'Meeting', date = null, lang = null, llm = null, organiserKey = null, publicContext = null, onProgress = () => {}, onPeek = null, seed = 1, review = false, auditor = null, also = [] } = {}) { // also: people who were there and did not speak in these lines; their names are private too
  const step = (s) => { try { onProgress(s); } catch { /* */ } };
  const clean = lines.map((l) => ({ speaker: String(l?.speaker ?? '').trim(), text: String(l?.text ?? '').trim() })).filter((l) => l.speaker && l.text)
    .flatMap((l) => splitLong(l.text).map((text) => ({ speaker: l.speaker, text })));
  if (!clean.length) throw new Error('processTranscript: no lines');
  const hasPersonalCue = personalCueIn(clean);
  const labels = [...new Set(clean.map((l) => l.speaker))];
  const roster = labels.map((name, i) => ({ id: `spk${i + 1}`, name }));
  const idOf = new Map(roster.map((r) => [r.name, r.id]));
  const L = lang === 'en' || lang === 'zh' ? lang : dominantLang(clean.map((l) => l.text));
  const ctx = Array.isArray(publicContext) && publicContext.length ? publicContext : ['Internal meeting'];

  step('denaming');
  const { texts: fed, outgoing } = nameFilter(clean, roster, { seed, lang: L, shared: expandPublicContext(ctx) });
  llm = guardLLM(llm, outgoing);
  const checker = guardLLM(auditor, outgoing) || llm; // another model for the second look at accuracy, if the caller has one
  const ts = Date.parse(date || '') || Date.now();
  const shared = expandPublicContext(ctx);
  const transcript = { roster, lines: clean.map((l, i) => ({ speakerId: idOf.get(l.speaker), speakerName: l.speaker, text: fed[i] })), lang: L };
  const P = buildPseudonyms(transcript, { seed, lang: L, shared });
  const tokenOf = new Map(P.entries.filter((e) => e.token).map((e) => [e.token, e]));
  // the mask keeps a possessive after the token ("[Person 2]'s"), so the name itself is stored without it
  const realOf = (e) => String(e.display || e.names?.[0] || '').replace(/['’]s$/, '');
  const unmask = (t) => String(t).replace(TOKEN_RE, (m) => { const e = tokenOf.get(m); return e && realOf(e) ? realOf(e) : m; });
  // Room-layer text (sealed spans, withheld claims, omitted statements). Bug fixed here: the alignment pass labels
  // speakers S1…Sn while the in-text tokens are [Speaker N] / [Person N] from the pseudonymiser, two namespaces the model
  // conflated (S2 written back as "[Speaker 2]" → another person's real name after unmasking). So the room layer is
  // de-attributed structurally: every private-person token becomes "a participant" / "another participant", only public
  // figures are restored from the token map, and any S-label or real name the model wrote anyway is neutralised too.
  // The room still sees the matter itself; who said it lives only in the attribution seals (sealed to the speaker).
  const isPublic = (e) => !!e && (!!e.public || PUB.has(realOf(e)));
  const NEU = L === 'zh' ? ['一位参会者', '另一位参会者'] : ['a participant', 'another participant'];
  const OTHER = L === 'zh' ? '某人' : 'someone'; // a person who is talked about, not one of those present
  // The gate learns capitalised words as people ("LCD", "Oops", "Remember"). A word that is an acronym, a contraction or also
  // used in lower case is no person; the gate's finaliser would write "the a participant screen" for "the LCD screen".
  const lower = new Set(clean.flatMap((l) => l.text.match(/(?<![\p{L}])\p{Ll}[\p{Ll}'’-]+/gu) || []));
  const notPerson = (e) => e.kind !== 'speaker' && (e.names?.length ? e.names : [realOf(e)]).every((n) => /^[A-Z][A-Z\d-]+s?$/.test(n) || /^I['’]/.test(n) || /^\p{Lu}?\p{Ll}*-\p{Ll}+$/u.test(n) || (!/\s/.test(n) && lower.has(n.toLowerCase())));
  const plainWords = [...new Set(P.entries.filter(notPerson).flatMap((e) => [realOf(e), ...(e.names || [])]).filter(Boolean))].sort((a, b) => b.length - a.length);
  const PLAIN_RE = plainWords.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${plainWords.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}])`, 'gu') : null;
  const finalize = (t) => {
    const kept = [], s = PLAIN_RE ? String(t).replace(PLAIN_RE, (m) => `\u27e8${kept.push(m) - 1}\u27e9`) : String(t);
    return wordsForMasks(P.finalize(s).replace(/\u27e8(\d+)\u27e9/g, (m, i) => kept[Number(i)] ?? m));
  };
  const privateNames = [...new Set([...labels, ...P.entries.filter((e) => !isPublic(e) && !notPerson(e)).flatMap((e) => [realOf(e), ...(e.names || [])])]
    .map((n) => String(n || '').replace(/['’]s$/, '').trim()).filter((n) => n.length >= 2 && !PUB.has(n)))];
  const nameParts = new Set(privateNames);
  for (const n of privateNames) for (const w of n.split(/\s+/)) if (/^\p{Lu}[\p{L}'’-]{2,}$/u.test(w)) nameParts.add(w);
  for (const n of privateNames) if (/^[\u4e00-\u9fff]{3}$/.test(n)) nameParts.add(n.slice(1)); // 陈美雅 → 美雅
  for (const n of also.map((x) => String(x).trim()).filter((x) => x.length >= 2 && !PUB.has(x))) { nameParts.add(n); if (/^[\u4e00-\u9fff]{3}$/.test(n)) nameParts.add(n.slice(1)); }
  const publicWords = new Set(P.entries.filter(isPublic).flatMap((e) => realOf(e).split(/\s+/)));
  let partList, NAME_RE;
  const setNames = () => {
  partList = [...nameParts].filter((w) => !publicWords.has(w)).sort((a, b) => b.length - a.length);
  // Chinese has no spaces between words, so a Chinese name is found without looking at its neighbours
  const zh = partList.filter((w) => /[\u3400-\u9fff]/.test(w)).join('|');
  NAME_RE = partList.length ? new RegExp(`${zh ? `(?:${zh})|` : ''}(?<![\\p{L}])(?:${partList.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?:\\s+(?:${partList.filter((w) => /^\p{Lu}/u.test(w)).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') || '(?!)'}))*(?![\\p{L}])`, 'gu') : null;
  };
  setNames();
  const absent = new Set(); // private people who were only talked about (found in the finished text)
  const roomText = (t) => {
    const seen = new Map();
    const ref = (key) => { if (!seen.has(key)) seen.set(key, seen.size ? NEU[1] : NEU[0]); return seen.get(key); };
    // one pass in text order: masked token | S-label | a real name the model wrote anyway
    const ANY = new RegExp(`${TOKEN_RE.source}|(?<![\\p{L}\\p{N}])S\\d{1,2}(?![\\p{L}\\p{N}])${NAME_RE ? `|${NAME_RE.source}` : ''}`, 'gu');
    return String(t ?? '').replace(ANY, (m) => {
      if (m[0] === '[') { const e = tokenOf.get(m); return isPublic(e) && realOf(e) ? realOf(e) : /^\[(?:Person|人物)/.test(m) ? OTHER : ref(m); }
      return absent.has(m) || absent.has(m.split(/\s+/)[0]) ? OTHER : ref(/^S\d/.test(m) ? m : m.split(/\s+/)[0]);
    }).replace(/(^|[.!?]\s+)(a participant|another participant|someone)\b/g, (_, p, w) => `${p}${w[0].toUpperCase()}${w.slice(1)}`);
  };
  const doubled = [...publicWords].filter((w) => w.length > 2).map((w) => new RegExp(`(?<![\\p{L}])(${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?:['’]s)?\\s+\\1(?![\\p{L}])`, 'gu'));
  const once = (t) => doubled.reduce((x, re) => x.replace(re, '$1'), t).replace(/\b(a participant) and \1\b/gi, 'two participants') // "Daniel Kahneman Kahneman paper"
    .replace(/((?:\p{Lu}[\p{L}\d-]*, )*\p{Lu}[\p{L}\d-]*,?) and someone\b(?!['’])/gu, '$1 and others').replace(/\b(someone)(?:,? and \1|, \1)+\b/gi, 'some people');
  const own = selfFigures(clean.map((l) => l.text));
  const ownText = own.map((f) => `${f.value}${f.pct ? '%' : ''}`).join(' / ');

  const namesIn = (t) => [...new Set(String(t).match(TOKEN_RE) || [])].map((tok) => tokenOf.get(tok)).filter((e) => e && realOf(e))
    // the gate learns possessive forms ("Daniel Kahneman's") as names and then misses its own public-figure list: re-check the stem
    .map((e) => ({ token: e.token, realName: realOf(e), public: !!e.public || PUB.has(realOf(e)) }));
  const isLabelOnly = (n) => /^(?:speaker|participant|guest|user|unknown|发言人|说话人|发言者|参会者|未知)[\s_#-]*[\p{L}\d]{0,2}$/iu.test(n);
  const spoken = clean.map((l) => l.text).join('\n');
  const masked0 = new Set([...labels.filter((n) => !isLabelOnly(n)), ...P.entries.filter((e) => e.kind !== 'speaker' && !isPublic(e) && !notPerson(e) && [realOf(e), ...(e.names || [])].some((n) => n && spoken.includes(n))).map(realOf)]);
  const peeks = onPeek ? createPeeks(onPeek, { mask: maskDrafts }) : null;
  peeks?.say({ what: 'names', count: masked0.size });
  const maskedLines = clean.map((l, i) => ({ speaker: l.speaker, text: redactButDates(P.mask(fed[i]).text, roster) }));
  step('minutes');
  let telling = new Set(); // words that occur only in what is sealed for the room (set by fromEvidence)
  let items = [], seenLines = null, namesChecked = false, ownersFound = Promise.resolve(new Map());
  const roomLines = new Map(); // drafts for the room only → their lines (for maskDrafts)
  let unlisted = []; // names of absent people, from the scan (for maskDrafts)
  let parties = [], partiesFound = Promise.resolve(); // customers, suppliers, deals (parties.mjs)
  if (llm) { try { items = await fromEvidence(); } catch { items = []; } }
  const written = items.length > 0;
  if (!written) {
    items = await fromGate();
    if (llm && seenLines) ownersFound = findOwners(llm, seenLines, items.map((it) => Object.assign(it, { _from: { kind: it.kind, text: it.gateText } })._from), L).catch(() => new Map());
  }

  /**
   * Drafts for the organiser's screen: the steps of the public layer that need no further model call, in the same order, and
   * whole sentences rather than single words where a sealed matter is touched. null = do not show.
   */
  async function maskDrafts(drafts) {
    for (const x of drafts) if (x.room) roomLines.set(x.text, x);
    const figs = confidentialFigures(clean), secret = secretTopics(clean), sealed = '[sealed]', room = L === 'zh' ? '会内事项' : 'Room-only';
    const tells = wordsBehind([...roomLines.values()]), others = [...unlisted].sort((a, b) => b.length - a.length);
    const done = await layered(drafts.flatMap((x) => [x.text, x.topic]));
    const clear = (t) => {
      let s = maskSelfFigures(once(roomText(finalize(t))), selfFigures(clean.map((l) => l.text)), { lang: L }).replace(FIGURE_RE, sealed);
      for (const n of others) s = /[\u3400-\u9fff]/.test(n) ? s.split(n).join(OTHER) : s.replace(new RegExp(`(?<![\\p{L}])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}])`, 'gu'), OTHER);
      for (const p of partiesOf(s)) s = s.split(p.name).join(sealed);
      return s.replace(NICK_ZH, OTHER);
    };
    return drafts.map((x, i) => {
      if (x.room) return { topic: room, kind: x.kind, text: sealed };
      const text = clear(done[2 * i] || x.text), topic = clear(done[2 * i + 1] || x.topic || (L === 'zh' ? '讨论' : 'Discussion'));
      const phrases = [...personalSpans(text).filter(hasPersonalCue), ...secret.flatMap((re) => text.match(re)?.[0] || [])], points = [...figureSpans(text, figs), ...tellingSpans(text, tells)];
      const cut = readableSeals(text, points, phrases);
      const shown = cut.whole ? sealed : cut.spans.sort((a, b) => b.length - a.length).reduce((s, sp) => s.split(sp).join(sealed), text);
      return { topic: hasPersonalCue(topic) || figureSpans(topic, figs).length || tellingSpans(topic, tells).length || secret.some((re) => re.test(topic)) ? room : topic, kind: x.kind, text: shown };
    });
  }
  /** Texts through the gate's deterministic layers. Public names and technical words travel as marks: this second pass of the gate
   *  numbers its people differently, so its token for "Kahneman" could not be turned back. */
  async function layered(texts) {
    const stay = [...new Set([...publicWords, ...plainWords])].filter((w) => w.length > 1).sort((a, b) => b.length - a.length), hide = [];
    const stayRe = stay.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${stay.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}])`, 'gu') : null;
    const marked = texts.map((t) => (stayRe ? t.replace(stayRe, (m) => `\u27e8${hide.push(m) - 1}\u27e9`) : t));
    return (await gateLayers(marked, transcript, { seed, ctx })).map((t) => t.replace(/\u27e8(\d+)\u27e9/g, (m, i) => hide[Number(i)] ?? m));
  }
  /** Words that are said nowhere but in the lines behind room-only sentences, and that these sentences use. */
  function wordsBehind(kept) {
    const behind = new Set(kept.flatMap((x) => x.lines)), usual = new Set(clean.flatMap((l, i) => (behind.has(i) ? [] : [...terms(l.text)])));
    const hush = new Set([...behind].flatMap((i) => [...terms(clean[i].text)])); // said there, not only a word of the writer's
    return new Set(kept.flatMap((x) => [...terms(x.text)]).filter((w) => hush.has(w) && !usual.has(w)));
  }

  /** The outside organisations a sentence names: found by the model in the transcript, or by the rules in the sentence. */
  function partiesOf(text) { const known = partySpans(text, parties); return [...known, ...partiesByRule(text).filter((n) => !known.some((p) => p.name.includes(n) || n.includes(p.name))).map((name) => ({ name, role: 'partner', org: name, rule: true }))]; }

  async function fromEvidence() {
    const speakerToken = new Map(P.entries.filter((x) => x.kind === 'speaker').map((x) => [x.id, x.token]));
    // one namespace for people: the line label is the token that stands for that person in the text; public figures by name
    const seen = maskedLines.map((l) => ({ who: speakerToken.get(idOf.get(l.speaker)) || '[Speaker]', text: l.text.replace(TOKEN_RE, (m) => { const x = tokenOf.get(m); return x && (isPublic(x) || notPerson(x)) && realOf(x) ? realOf(x) : m; }) }));
    seenLines = seen;
    partiesFound = findParties((task) => askLines(llm, seen, task, '', L), seen.map((l) => l.text)).then((p) => { parties = p; }).catch(() => {}); // beside the writer; without an answer the rules look alone
    const audit = async (ls, xs) => [...await llmCheck(checker, xs, ls, L)].filter(([, c]) => !c.ok && c.issue).map(([i, c]) => [xs[i], c.issue]);
    if (peeks) scanMeeting(llm, seen, L).then(({ names, topics }) => { // beside the writer, which takes far longer
      unlisted = names.filter((n) => !PUB.has(n) && !n.split(/\s+/).every((w) => publicWords.has(w)));
      const more = unlisted.filter((n) => ![...masked0].some((m) => m.includes(n) || n.includes(m)));
      if (more.length) peeks.say({ what: 'names', count: masked0.size + more.length });
      return partiesFound.then(() => maskDrafts(topics.map((t) => ({ topic: '', kind: 'fact', text: t, room: '' })))).then((t) => peeks.topics(t.map((x) => x?.text))).catch(() => {}).then(() => peeks.open());
    }).catch(() => {}); // no list of names: no drafts are shown, the finished points come at the end
    const got = (await writeMinutes(llm, seen, { lang: L, audit, ...(peeks ? { watch: peeks } : {}) })).items;
    ownersFound = findOwners(llm, seen, got.map((x) => { x._as = { kind: x.kind, text: x.text, lines: [...x.lines] }; return x._as; }), L).catch(() => new Map()); // beside the privacy steps
    // Room-only as a whole: a personal matter, or something that somebody asked to keep inside. "Don't pass this number on"
    // covers the number (sealed below), not everything that is said about it.
    const cues = confidentialLines(clean), hidden = confidentialFigures(clean), topicsHidden = secretTopics(clean, cues);
    const covered = (x) => x.lines.some((i) => cues.get(i) === 'all' || [i - 1, i + 1].some((k) => cues.get(k) === 'all' && clean[k].speaker === clean[i].speaker)
      || ([i - 2, i - 1, i + 1, i + 2].some((k) => cues.get(k) === 'all') && (figureSpans(x.text, hidden).length > 0 || topicsHidden.some((re) => re.test(x.text)))));
    // a personal matter without any of the usual words ("tell me that in private" about mousetraps) needs the second reader's vote too
    const cued = (x) => hasPersonalCue(x.text) || x.lines.some((i) => hasPersonalCue(clean[i].text));
    const inRoom = (x) => (x.room === 'personal' && cued(x)) || (x.room === 'unpublished' && covered(x));
    // the gate's own checks, on the finished text: who could be recognised (L4), then every deterministic layer
    const open = got.filter((x) => !inRoom(x));
    const v = await verifyClaims(open.map((x) => x.text), roster, { llm, publicContext: ctx, lang: L });
    const changed = [];
    open.forEach((x, i) => { const r = v.items[i]; if (r === DROP) x.withheld = 'deleted-by-gate'; else if (r.risk) x.withheld = 'role-revealing'; else if (r.text !== x.text) { x.before = x.text; x.text = r.text; changed.push(x); } });
    if (changed.length) { // the gate reworded these: they must still be true, otherwise only the room gets the checked version
      const ok = await checkBatch(llm, seen, changed, L).catch(() => []);
      changed.forEach((x, i) => { if (!ok[i]?.ok) { x.text = x.before; x.withheld = 'deleted-by-gate'; } });
    }
    const topics = [...new Set(got.map((x) => x.topic || (L === 'zh' ? '讨论' : 'Discussion')))];
    const done = await layered([...got.map((x) => x.text), ...topics]);
    await partiesFound;
    try {
      const firm = (n) => partySpans(n, parties).length > 0 || parties.some((p) => p.name.includes(n)); // 蓝桥 is a firm here, not a person
      const known = new Set([...publicWords, ...PUBLIC_FIGURES.filter((n) => clean.some((l) => l.text.includes(n.split(/\s+/).at(-1)))).flatMap((n) => n.split(/\s+/))]);
      const found = (await namesInText(llm, done.map(finalize))).filter((n) => !PUB.has(n) && !firm(n) && !n.split(/\s+/).every((w) => known.has(w)));
      for (const n of found) { nameParts.add(n); absent.add(n); }
      setNames(); namesChecked = true;
    } catch { /* buildReview() still asks about unknown capitalised words */ }
    const topicOf = new Map(topics.map((t, i) => [t, done[got.length + i] || (L === 'zh' ? '讨论' : 'Discussion')]));
    const own = selfFigures(clean.map((l) => l.text));
    // words that occur nowhere but in the lines behind a room-only item must not come back in a public heading or sentence
    telling = wordsBehind(got.filter(inRoom));
    const neutral = (t) => ([...terms(t)].some((w) => telling.has(w)) ? (L === 'zh' ? '其他' : 'Other matters') : t);
    return got.map((x, i) => {
      const topic = neutral(roomText(finalize(topicOf.get(x.topic || (L === 'zh' ? '讨论' : 'Discussion'))))), safe = once(roomText(finalize(done[i] || x.text)));
      const by = verifiedOrder(x), base = { kind: x.kind, names: [], gateText: safe, lines: by, said: [...new Set(by.slice(0, Math.max(1, x.quotes.length)).map((n) => clean[n].speaker))], _fixed: x.fixes > 1, _unchecked: x.unchecked, _private: x.room === 'personal', _from: x._as, _draft: x };
      const sealed = (category, why, t = topic) => ({ topic: t, ...base, text: WITHHELD, sensitive: [{ placeholderText: WITHHELD, plaintext: safe, category, by: why === 'room-only' ? (hasPersonalCue(safe) || x.room === 'unpublished' ? 'both' : 'model') : 'gate' }], why });
      if (inRoom(x)) return sealed(x.room, 'room-only', L === 'zh' ? '会内事项' : 'Room-only');
      if (x.withheld) return sealed(x.withheld === 'role-revealing' ? 'role' : 'withheld', x.withheld);
      const text = roomText(maskSelfFigures(safe, own, { lang: L })), ph = L === 'zh' ? '[某数值]' : '[a figure]';
      return { topic, ...base, text, gateText: text, sensitive: text !== safe && text.includes(ph) ? [{ placeholderText: ph, plaintext: ownText, category: 'figure', by: 'gate' }] : [] };
    });
    function verifiedOrder(x) { // lines with a verified quote first
      const q = verifiedQuotes(x.quotes, seen).lines;
      return [...new Set([...q, ...x.lines])];
    }
  }

  async function fromGate() {
    const items = [], traces = {};
    const gate = { runGate: (t, opts) => runGate(t, { ...opts, seed, trace: (stage, sections) => { traces[stage] = JSON.parse(JSON.stringify(sections)); } }) };
    const s = createSession({ sid: randomUUID(), roster, policy: { k: 1, publicContext: ctx, pseudonym: true, lang: L }, llm, gate });
    for (const m of roster) s.join(m);
    clean.forEach((l, i) => s.ingest({ speakerId: idOf.get(l.speaker), text: fed[i], ts: ts + 1000 * (i + 1), final: true }));
    let d;
    try { d = await s.draft({}); } finally { s.end(); }
    for (const it of d.items) {
      const kind = KIND_MAP[it.kind] || 'idea';
      if (it.roleRisk) { // the gate would cut it from the public release: seal the whole claim for the room
        items.push({ topic: it.topic, kind, text: WITHHELD, gateText: it.text, sensitive: [{ placeholderText: WITHHELD, plaintext: roomText(it.text), category: 'role', by: 'gate' }], names: [], why: 'role-revealing' });
        continue;
      }
      const sensitive = own.length && FIGURE_RE.test(it.text) ? [{ placeholderText: L === 'zh' ? '[某数值]' : '[a figure]', plaintext: ownText, category: 'figure', by: 'gate' }] : [];
      FIGURE_RE.lastIndex = 0;
      items.push({ topic: it.topic, kind, text: it.text, gateText: it.text, sensitive, names: namesIn(it.text) });
    }
    // claims the rewrite (L3) produced that later layers (L4 verifier / verbatim guard) deleted → sealed for the room
    const finals = d.items.map((i) => terms(i.text));
    for (const sec of traces.L3 || []) for (const c of sec?.claims || []) {
      const t = claimText(c).trim();
      if (!t) continue;
      const tt = terms(t);
      if (tt.size < 3 || finals.some((f) => overlap(tt, f) >= 0.5 || overlap(f, tt) >= 0.5)) continue;
      const topic = P.finalize(String(sec.topic || (L === 'zh' ? '讨论' : 'Discussion')));
      items.push({ topic, kind: KIND_MAP[c?.kind] || 'idea', text: WITHHELD, gateText: P.finalize(t), sensitive: [{ placeholderText: WITHHELD, plaintext: roomText(t), category: 'withheld', by: 'gate' }], names: [], why: 'deleted-by-gate' });
    }
    return items;
  }

  // provenance
  const tokenLabel = new Map(P.entries.filter((e) => e.kind === 'speaker').map((e) => [e.token, realOf(e)]));
  const claimsForAlign = items.map((i) => unmask(i.gateText));
  let voted = false;
  let al = { prov: new Map(), spans: new Map(), whole: new Map(), omitted: [], fix: new Map() };
  if (llm) { try { al = written ? await llmPrivate(llm, items.map((i) => i.gateText), seenLines, tokenLabel, L) : await llmAlign(llm, items.map((i) => i.gateText), maskedLines); voted = true; } catch { /* lexical fallback */ } }
  // faithfulness repair: a claim the alignment pass found misstating the lines is replaced (or dropped). The repaired
  // text goes through the gate's own finaliser and is then de-attributed like the room layer (no private name can enter
  // the public layer this way); the deterministic backstops below still seal any confidential figure or personal clause.
  for (const [i, fixed] of written ? [] : al.fix || []) {
    const it = items[i];
    if (fixed == null) { it._drop = true; continue; }
    const safe = roomText(finalize(fixed));
    it._fixed = true;
    if (it.text === WITHHELD) { it.sensitive = [{ ...it.sensitive[0], plaintext: safe }]; continue; }
    it.text = safe; it.gateText = safe; it.names = []; it.sensitive = [];
    al.spans.delete(i); al.whole.delete(i);
    claimsForAlign[i] = safe;
  }
  // room-only material → sealed for the room (participants + organiser). Sources: the alignment pass (LLM) and the
  // deterministic backstop (personal / health / pay cues; numbers a speaker put under confidentiality), which applies
  // with or without an LLM. A block that is mostly room-only is sealed whole under the neutral "Room-only" topic.
  await partiesFound;
  const ROOM = L === 'zh' ? '会内事项' : 'Room-only';
  const figs = confidentialFigures(clean), topicsSecret = secretTopics(clean), matterHidden = [...confidentialLines(clean).values()].includes('all');
  const solid = (s) => String(s).replace(/\[room-only \d+\]/g, '').replace(/[\s\p{P}\p{S}]/gu, '').length;
  const sealWhole = (it, original, category, by) => { it.text = WITHHELD; it.sensitive = [{ placeholderText: WITHHELD, plaintext: roomText(original), category, by }]; it.names = []; it.topic = ROOM; };
  items.forEach((it, i) => {
    for (const p of partiesOf(it.topic)) it.topic = it.topic.split(p.name).join(inHeading(p.role, L)); // headings are public
    it.provenance = checkedProvenance(it.said?.length ? it.said : al.prov.get(i), claimsForAlign[i], clean);
    if (it.text === WITHHELD) { if (hasPersonalCue(it.topic) || hasPersonalCue(it.sensitive[0]?.plaintext)) it.topic = ROOM; return; }
    const original = it.text;
    if (it._private && (!voted || al.whole.has(i) || al.spans.has(i))) { sealWhole(it, original, 'personal', 'model'); return; }
    // the model over-seals: a whole-claim seal needs deterministic evidence (a personal cue or a confidential figure)
    // a figure alone is cut out below; it takes the sentence with it only where the whole matter was to stay inside
    if (al.whole.has(i) && (hasPersonalCue(original) || (matterHidden && figureSpans(original, figs).length))) { sealWhole(it, original, al.whole.get(i) || (hasPersonalCue(original) ? 'personal' : 'unpublished'), 'both'); return; }
    const model = (al.spans.get(i) || []).filter((x) => keepSpan(x.text, x.category, original, figs));
    const figHits = figureSpans(original, figs), cueHits = personalSpans(original).filter(hasPersonalCue);
    const tells = tellingSpans(original, telling);
    const secret = topicsSecret.flatMap((re) => original.match(re)?.[0] || []), firms = partiesOf(original);
    // figures and names are cut out where they stand, everything else as a clause or a sentence, so that the rest can be read
    const point = (x) => FIG_ONLY.test(x) || /^(?:\p{Lu}[\p{L}'’-]*\s?)+$/u.test(x);
    const all = [...new Set([...model.map((x) => x.text).filter((x) => !firms.some((p) => p.name.includes(x))), ...firms.map((p) => p.name), ...figHits, ...cueHits, ...tells, ...secret])].filter((x) => x.trim());
    const firm = (x) => firms.find((p) => p.name === x), cut = readableSeals(original, all.filter((x) => firm(x) || point(x)), all.filter((x) => !firm(x) && !point(x)));
    const spans = (cut.whole ? [original] : cut.spans).sort((a, b) => b.length - a.length);
    // who asked for this seal: the model, the deterministic backstop (keyword / confidential figure), or both
    const touches = (x, sp) => x.includes(sp) || sp.includes(x);
    const origin = (sp) => {
      if (firm(sp)) return { category: 'party', by: firm(sp).rule ? 'backstop' : 'model' };
      const m = model.find((x) => touches(x.text, sp)), f = figHits.some((x) => touches(x, sp)), c = cueHits.some((x) => touches(x, sp)), t = tells.some((x) => touches(x, sp)) || secret.some((x) => touches(x, sp));
      return { category: m?.category || (c ? 'personal' : f || t ? 'unpublished' : 'other'), by: m && (f || c || t) ? 'both' : m ? 'model' : 'backstop' };
    };
    const told = new Map(); // role → organisations already introduced in this sentence
    for (const sp of spans.sort((a, b) => (firm(a) && firm(b) ? original.indexOf(a) - original.indexOf(b) : 0))) {
      if (!sp.trim() || !it.text.includes(sp)) continue; // overlapped by a longer span already sealed
      const ph = `[room-only ${it.sensitive.length + 1}]`;
      // an outsider reads "一家客户（▇）的导出功能", the room reads the name in the same place
      const at = it.text.indexOf(sp), who = firm(sp), met = who && told.get(who.role), word = who && roleWord(it.text, at, at + sp.length, who.role, L, !met ? 'first' : met.has(who.org) ? 'same' : 'other');
      if (who) told.set(who.role, new Set([...(met || []), who.org]));
      if (word) it.text = `${it.text.slice(0, at)}${word}${L === 'zh' ? `（${ph}）` : ` (${ph})`}${it.text.slice(at + sp.length)}`;
      it.text = it.text.split(sp).join(ph);
      it.sensitive.push({ placeholderText: ph, plaintext: roomText(sp), ...origin(sp) });
    }
    if (it.text !== original && !spans.every(firm) && solid(it.text) < 0.5 * solid(original)) { const o = origin(spans[0] || ''); sealWhole(it, original, o.category, o.by); return; }
    if (hasPersonalCue(it.topic) || figureSpans(it.topic, figs).length || topicsSecret.some((re) => re.test(it.topic))) it.topic = ROOM;
    it.names = it.names.filter((n) => it.text.includes(n.token));
  });
  // room-only statements no public claim covers (e.g. a private matter the gate dropped) → sealed items
  for (const o of al.omitted) {
    if (written) { // the writer has already given this matter to the room: do not say it twice
      if (!hasPersonalCue(o.text) && !figureSpans(o.text, figs).length && !CONFIDENTIAL_CUES.test(o.text)) continue; // ordinary content is not a secret
      const t = terms(o.text);
      if (items.some((it) => it.text === WITHHELD && (overlap(t, terms(it.gateText)) >= 0.5 || (hasPersonalCue(o.text) && hasPersonalCue(it.gateText) && overlap(t, terms(it.gateText)) >= 0.2)
        || (L === 'zh' && !/[\u3400-\u9fff]/.test(o.text) && it.provenance.some((p) => o.provenance.includes(p)))))) continue;
    }
    const masked = finalize(o.text);
    items.push({ topic: L === 'zh' ? '会内事项' : 'Room-only', // never the model's topic: it would describe the sealed matter
       kind: 'fact', text: WITHHELD, gateText: masked, sensitive: [{ placeholderText: WITHHELD, plaintext: roomText(o.text), category: hasPersonalCue(o.text) ? 'personal' : 'omitted', by: 'model' }], names: [], provenance: checkedProvenance(o.provenance, roomText(o.text), clean), why: 'room-only' });
  }
  for (const l of clean) delete l._terms;
  for (const it of items) { // the gate's own path: the same rule, a mask token is not something to read
    const own = new Set([...it.sensitive.map((x) => x.placeholderText), ...it.names.map((n) => n.token)]);
    if (![...own].some((x) => /^\[某/.test(x))) it.text = wordsForMasks(it.text);
    it.topic = wordsForMasks(it.topic);
    for (const x of it.sensitive) x.plaintext = wordsForMasks(x.plaintext);
  }
  const kept = items.filter((it) => !it._drop);
  const outItems = kept.map(({ gateText, why, lines, said, _drop, _fixed, _unchecked, _private, _from, _draft, ...rest }) => rest); // eslint-disable-line no-unused-vars

  const meta = { meetingId: randomUUID(), title: String(title), date: date || new Date(ts + 1000 * clean.length).toISOString().slice(0, 10), lang: L, policy: POLICY, participants: labels.map((_, i) => `p${i + 1}`) };
  const source = { v: 1, meta, items: outItems, speakers: labels, organiserKey: organiserKey ?? null, showOwners: true, highlights: [] };
  const publicText = (it) => (it.sensitive || []).reduce((t, x) => t.split(x.placeholderText).join('[sealed]'), (it.names || []).reduce((t, n) => t.split(n.token).join(n.public ? n.realName : '[sealed]'), it.text));
  const canLead = outItems.map((it) => mostlyPublic(publicText(it).replace(/\[sealed\]/g, ' '), it.sensitive.filter((x) => it.text.includes(x.placeholderText)).map((x) => x.plaintext)));
  const leading = outItems.map((_, i) => i).filter((i) => canLead[i] && !kept[i]._unchecked);
  const best = llm ? pickHighlights(llm, leading.map((i) => ({ kind: outItems[i].kind, text: publicText(outItems[i]) }))).then((p) => p.map((k) => leading[k])).catch(() => []) : Promise.resolve([]);
  let chk = null;
  if (review) {
    const fill = (it) => it.sensitive.reduce((t, x) => t.split(x.placeholderText).join(x.plaintext), it.text);
    if (llm) { try { chk = await llmCheck(checker, outItems.map((it) => ({ kind: it.kind, text: fill(it) })), written ? seenLines : maskedLines, L); } catch { /* summary.checked = false tells the organiser */ } }
    source.v = 2;
    source.salt = b64u(randomBytes(16)); // makes the stored digest of a source useless for guessing its content
    source.checked = !!chk;
    source.method = written ? 'evidence' : 'gate'; // how the sentences were made (gate: no model, or the writer failed)
    source.lines = clean.map(({ speaker, text }) => ({ speaker, text }));
    source.privateNames = partList;
    source.namesChecked = namesChecked;
    source.parties = parties.map((p) => p.name);
    const said = clean.map((l) => l.text).join('\n');
    source.publicNames = [...new Set([...publicWords, ...PUBLIC_FIGURES.filter((n) => said.includes(n))])];
    source.items = outItems.map((it, i) => {
      const c = chk?.get(i);
      return { id: `b${i + 1}`, ...it, origin: kept[i].why || 'minutes', repaired: !!kept[i]._fixed, verified: !!kept[i].lines && !kept[i]._unchecked,
        evidence: kept[i].lines?.slice(0, 8) || c?.lines || [], check: kept[i]._unchecked ? { ok: false, issue: UNCHECKED[L] } : c ? { ok: c.ok, issue: roomText(c.issue) } : null };
    });
  }
  // The room learns the name behind a task, so a sentence about somebody's private life or role never gets one: it would say whose.
  const found = await ownersFound, PERSONAL_SEAL = new Set(['personal', 'identifying', 'money-person', 'role', 'withheld', 'omitted']);
  outItems.forEach((it, i) => {
    if (it.text === WITHHELD || it.sensitive.some((x) => PERSONAL_SEAL.has(x.category))) return;
    const owners = cleanOwners((found.get(kept[i]._from) || []).map((w) => (tokenLabel.has(w) ? { label: tokenLabel.get(w), name: tokenLabel.get(w) } : { label: null, name: tokenOf.has(w) ? realOf(tokenOf.get(w)) : w })), labels);
    if (!owners.length) return;
    it.owners = owners;
    if (review) source.items[i].owners = owners;
  });
  if (review) source.privateNames = [...new Set([...source.privateNames, ...outItems.flatMap((it) => (it.owners || []).map((o) => o.name))])];
  source.highlights = cleanHighlights((await best).filter((i) => chk?.get(i)?.ok !== false).map((i) => `b${i + 1}`), () => true); // a disputed point does not lead
  peeks?.finish(outItems.map((it, i) => { const text = publicText(it); return { from: kept[i]._draft, topic: it.topic, kind: it.kind, text, checked: !!kept[i].lines && !kept[i]._unchecked, seals: text.split('[sealed]').length - 1 }; }));
  step('done');
  return { source, minutesText: publicMinutesText(outItems, meta), items: outItems };
}

/** The public layer as text (what an outsider reads): sealed spans → [sealed], private name tokens → [sealed]. */
export function publicMinutesText(items, meta = {}) {
  const out = [`# ${meta.title || 'Minutes'}${meta.date ? ` (${meta.date})` : ''}`];
  let topic = null;
  for (const it of items) {
    if (it.topic !== topic) { topic = it.topic; out.push('', `## ${topic}`); }
    let s = String(it.text);
    for (const n of it.names || []) s = s.split(n.token).join(n.public ? n.realName : '[sealed]');
    for (const x of it.sensitive || []) s = s.split(x.placeholderText).join('[sealed]');
    out.push(`- [${it.kind}] ${s}`);
  }
  return out.join('\n') + '\n';
}