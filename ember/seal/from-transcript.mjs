// Ember Seal · bridge from a transcript to sealed-minutes items (Node only: runs the existing Ember core pipeline).
//
// Path reused: core createSession → ingest(lines) → draft() → runGate(L0–L4) in public-body mode with pseudonyms on
// (the same path the bench's runCore uses). The gate is not modified; we pass createSession's `gate` hook a thin wrapper
// that calls the real runGate with a `trace` callback (to see L3 claims that later layers deleted) and keeps the
// transcript object it was given, so buildPseudonyms() reproduces the exact token → real-name table.
//
// Provenance (which speaker label(s) a claim came from) is computed HERE, in memory, after the gate: the gate's claims
// carry no speaker link. With an LLM: one alignment call over pseudonymised lines (labels S1…Sn, names masked) and the
// final claims; otherwise (or on failure) a deterministic lexical alignment against the lines. Nothing is written to
// disk or memory; the returned `source` is the private material the hub must hold to re-seal (trust assumption).
import { randomUUID } from 'node:crypto';
import { createSession } from '../core/index.mjs';
import { runGate } from '../core/gate/gate.mjs';
import { buildPseudonyms } from '../core/gate/pseudonym.mjs';
import { expandPublicContext } from '../core/gate/l2.mjs';
import { redactPII, PUBLIC_FIGURES } from '../core/gate/l1.mjs';
import { dominantLang, selfFigures } from '../core/gate/guard.mjs';
import { chatJSON } from '../core/gate/llm.mjs';
import { POLICY } from './policy.mjs';
import { confidentialFigures, figureSpans, personalSpans, hasPersonalCue } from './sensitive.mjs';

export const WITHHELD = '[withheld]';
const PUB = new Set(PUBLIC_FIGURES);
const KIND_MAP = { fact: 'fact', idea: 'idea', decision: 'decision', todo: 'todo', question: 'idea', record: 'fact' };
const TOKEN_RE = /\[(?:Speaker|Person) \d+\]|\[(?:发言者|人物)\d+\]/g;
const FIGURE_RE = /\[a figure\]|\[某数值\]/g;
const STOP = new Set('the and that this with for was were are has have had from into about will would could should their there they them then than what when which while also been being our your its not but can may might just very more most some such only over under after before because said says noted argued suggested proposed agreed asked participant participants another meeting group discussed discussion point points'.split(' '));

function terms(s) {
  const t = String(s ?? '').replace(TOKEN_RE, ' ').normalize('NFKC').toLowerCase();
  const out = new Set();
  for (const w of t.match(/[a-z][a-z'-]{2,}|\d+(?:\.\d+)?%?/g) || []) if (!STOP.has(w)) out.add(w.replace(/(?:ing|ed|es|s)$/, '') || w);
  for (const r of t.match(/[\u3400-\u9fff]+/g) || []) for (let i = 0; i + 1 < r.length; i++) out.add(r.slice(i, i + 2));
  return out;
}
const overlap = (a, b) => { if (!a.size) return 0; let n = 0; for (const x of a) if (b.has(x)) n++; return n / a.size; };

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
  if (FIG_ONLY.test(s)) return figureSpans(s, figs).length > 0 || (category === 'money-person' && hasPersonalCue(claim));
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

async function llmAlign(llm, claims, maskedLines) {
  const codes = new Map(); // label → S#
  for (const l of maskedLines) if (!codes.has(l.speaker)) codes.set(l.speaker, `S${codes.size + 1}`);
  const back = new Map([...codes].map(([k, v]) => [v, k]));
  const labels = (r) => [...new Set((Array.isArray(r?.s) ? r.s : []).map((x) => back.get(String(x).trim())).filter(Boolean))];
  const user = `LINES:\n${maskedLines.map((l) => `${codes.get(l.speaker)}: ${l.text}`).join('\n')}\n\nCLAIMS:\n${claims.map((c, i) => `${i + 1}. ${c}`).join('\n')}\n\nReturn the JSON now.`;
  const { data } = await chatJSON(llm, [{ role: 'system', content: ALIGN_PROMPT }, { role: 'user', content: user }], { temperature: 0 });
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
const claimText = (c) => (typeof c === 'string' ? c : String(c?.text ?? ''));

/**
 * processTranscript({lines:[{speaker, text, t?}], title, date, lang, llm, organiserKey, publicContext?, onProgress?})
 *   → Promise<{source, minutesText, items}>
 */
export async function processTranscript({ lines = [], title = 'Meeting', date = null, lang = null, llm = null, organiserKey = null, publicContext = null, onProgress = () => {}, seed = 1 } = {}) {
  const step = (s) => { try { onProgress(s); } catch { /* */ } };
  const clean = lines.map((l) => ({ speaker: String(l?.speaker ?? '').trim(), text: String(l?.text ?? '').trim() })).filter((l) => l.speaker && l.text);
  if (!clean.length) throw new Error('processTranscript: no lines');
  const labels = [...new Set(clean.map((l) => l.speaker))];
  const roster = labels.map((name, i) => ({ id: `spk${i + 1}`, name }));
  const idOf = new Map(roster.map((r) => [r.name, r.id]));
  const L = lang === 'en' || lang === 'zh' ? lang : dominantLang(clean.map((l) => l.text));
  const ctx = Array.isArray(publicContext) && publicContext.length ? publicContext : [String(title)];

  step('denaming');
  let cap = null;
  const traces = {};
  const gate = {
    async runGate(transcript, opts) {
      cap = { transcript, opts };
      const out = await runGate(transcript, { ...opts, seed, trace: (stage, sections) => { traces[stage] = JSON.parse(JSON.stringify(sections)); } });
      cap.out = out;
      return out;
    },
  };
  const s = createSession({ sid: randomUUID(), roster, policy: { k: 1, publicContext: ctx, pseudonym: true, lang: L }, llm, gate });
  for (const m of roster) s.join(m);
  let ts = Date.parse(date || '') || Date.now();
  for (const l of clean) s.ingest({ speakerId: idOf.get(l.speaker), text: l.text, ts: ts += 1000, final: true });
  let d;
  try { d = await s.draft({}); } finally { s.end(); }

  step('minutes');
  const shared = expandPublicContext(cap.opts.publicContext || ctx);
  const P = buildPseudonyms(cap.transcript, { seed, lang: cap.transcript.lang || L, shared });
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
  const privateNames = [...new Set([...labels, ...P.entries.filter((e) => !isPublic(e)).flatMap((e) => [realOf(e), ...(e.names || [])])]
    .map((n) => String(n || '').replace(/['’]s$/, '').trim()).filter((n) => n.length >= 2 && !PUB.has(n)))];
  const nameParts = new Set(privateNames);
  for (const n of privateNames) for (const w of n.split(/\s+/)) if (/^\p{Lu}[\p{L}'’-]{2,}$/u.test(w)) nameParts.add(w);
  for (const n of privateNames) if (/^[\u4e00-\u9fff]{3}$/.test(n)) nameParts.add(n.slice(1)); // 陈美雅 → 美雅
  const publicWords = new Set(P.entries.filter(isPublic).flatMap((e) => realOf(e).split(/\s+/)));
  const partList = [...nameParts].filter((w) => !publicWords.has(w)).sort((a, b) => b.length - a.length);
  const NAME_RE = partList.length ? new RegExp(`(?<![\\p{L}])(?:${partList.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?:\\s+(?:${partList.filter((w) => /^\p{Lu}/u.test(w)).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') || '(?!)'}))*(?![\\p{L}])`, 'gu') : null;
  const roomText = (t) => {
    const seen = new Map();
    const ref = (key) => { if (!seen.has(key)) seen.set(key, seen.size ? NEU[1] : NEU[0]); return seen.get(key); };
    // one pass in text order: masked token | S-label | a real name the model wrote anyway
    const ANY = new RegExp(`${TOKEN_RE.source}|(?<![\\p{L}\\p{N}])S\\d{1,2}(?![\\p{L}\\p{N}])${NAME_RE ? `|${NAME_RE.source}` : ''}`, 'gu');
    return String(t ?? '').replace(ANY, (m) => {
      if (m[0] === '[') { const e = tokenOf.get(m); return isPublic(e) && realOf(e) ? realOf(e) : ref(m); }
      return ref(/^S\d/.test(m) ? m : m.split(/\s+/)[0]);
    }).replace(/(^|[.!?]\s+)(a|another) participant/g, (_, p, w) => `${p}${w[0].toUpperCase()}${w.slice(1)} participant`);
  };
  const own = selfFigures(clean.map((l) => l.text));
  const ownText = own.map((f) => `${f.value}${f.pct ? '%' : ''}`).join(' / ');

  const namesIn = (t) => [...new Set(String(t).match(TOKEN_RE) || [])].map((tok) => tokenOf.get(tok)).filter((e) => e && realOf(e))
    // the gate learns possessive forms ("Daniel Kahneman's") as names and then misses its own public-figure list: re-check the stem
    .map((e) => ({ token: e.token, realName: realOf(e), public: !!e.public || PUB.has(realOf(e)) }));
  const items = [];
  for (const it of d.items) {
    const kind = KIND_MAP[it.kind] || 'idea';
    if (it.roleRisk) { // the gate would cut it from the public release: seal the whole claim for the room
      items.push({ topic: it.topic, kind, text: WITHHELD, gateText: it.text, sensitive: [{ placeholderText: WITHHELD, plaintext: roomText(it.text) }], names: [], why: 'role-revealing' });
      continue;
    }
    const sensitive = own.length && FIGURE_RE.test(it.text) ? [{ placeholderText: L === 'zh' ? '[某数值]' : '[a figure]', plaintext: ownText }] : [];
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
    items.push({ topic, kind: KIND_MAP[c?.kind] || 'idea', text: WITHHELD, gateText: P.finalize(t), sensitive: [{ placeholderText: WITHHELD, plaintext: roomText(t) }], names: [], why: 'deleted-by-gate' });
  }

  // provenance
  const maskedLines = clean.map((l) => ({ speaker: l.speaker, text: redactPII(P.mask(l.text).text, cap.transcript.roster || []) }));
  const claimsForAlign = items.map((i) => unmask(i.gateText));
  let al = { prov: new Map(), spans: new Map(), whole: new Map(), omitted: [], fix: new Map() };
  if (llm) { try { al = await llmAlign(llm, items.map((i) => i.gateText), maskedLines); } catch { /* lexical fallback */ } }
  // faithfulness repair: a claim the alignment pass found misstating the lines is replaced (or dropped). The repaired
  // text goes through the gate's own finaliser and is then de-attributed like the room layer (no private name can enter
  // the public layer this way); the deterministic backstops below still seal any confidential figure or personal clause.
  for (const [i, fixed] of al.fix || []) {
    const it = items[i];
    if (fixed == null) { it._drop = true; continue; }
    const safe = roomText(P.finalize(fixed));
    if (it.text === WITHHELD) { it.sensitive = [{ placeholderText: WITHHELD, plaintext: safe }]; continue; }
    it.text = safe; it.gateText = safe; it.names = []; it.sensitive = [];
    al.spans.delete(i); al.whole.delete(i);
    claimsForAlign[i] = safe;
  }
  // room-only material → sealed for the room (participants + organiser). Sources: the alignment pass (LLM) and the
  // deterministic backstop (personal / health / pay cues; numbers a speaker put under confidentiality), which applies
  // with or without an LLM. A block that is mostly room-only is sealed whole under the neutral "Room-only" topic.
  const ROOM = L === 'zh' ? '会内事项' : 'Room-only';
  const figs = confidentialFigures(clean);
  const solid = (s) => String(s).replace(/\[room-only \d+\]/g, '').replace(/[\s\p{P}\p{S}]/gu, '').length;
  const sealWhole = (it, original) => { it.text = WITHHELD; it.sensitive = [{ placeholderText: WITHHELD, plaintext: roomText(original) }]; it.names = []; it.topic = ROOM; };
  items.forEach((it, i) => {
    it.provenance = checkedProvenance(al.prov.get(i), claimsForAlign[i], clean);
    if (it.text === WITHHELD) { if (hasPersonalCue(it.topic) || hasPersonalCue(it.sensitive[0]?.plaintext)) it.topic = ROOM; return; }
    const original = it.text;
    // the model over-seals: a whole-claim seal needs deterministic evidence (a personal cue or a confidential figure)
    if (al.whole.has(i) && (hasPersonalCue(original) || figureSpans(original, figs).length)) { sealWhole(it, original); return; }
    const spans = [...new Set([...(al.spans.get(i) || []).filter((x) => keepSpan(x.text, x.category, original, figs)).map((x) => x.text), ...figureSpans(original, figs), ...personalSpans(original)])].sort((a, b) => b.length - a.length);
    for (const sp of spans) {
      if (!sp.trim() || !it.text.includes(sp)) continue; // overlapped by a longer span already sealed
      const ph = `[room-only ${it.sensitive.length + 1}]`;
      it.text = it.text.split(sp).join(ph);
      it.sensitive.push({ placeholderText: ph, plaintext: roomText(sp) });
    }
    if (it.text !== original && solid(it.text) < 0.5 * solid(original)) { sealWhole(it, original); return; }
    if (hasPersonalCue(it.topic) || figureSpans(it.topic, figs).length) it.topic = ROOM;
    it.names = it.names.filter((n) => it.text.includes(n.token));
  });
  // room-only statements no public claim covers (e.g. a private matter the gate dropped) → sealed items
  for (const o of al.omitted) {
    const masked = P.finalize(o.text);
    items.push({ topic: L === 'zh' ? '会内事项' : 'Room-only', // never the model's topic: it would describe the sealed matter
       kind: 'fact', text: WITHHELD, gateText: masked, sensitive: [{ placeholderText: WITHHELD, plaintext: roomText(o.text) }], names: [], provenance: checkedProvenance(o.provenance, roomText(o.text), clean), why: 'room-only' });
  }
  for (const l of clean) delete l._terms;
  const outItems = items.filter((it) => !it._drop).map(({ gateText, why, _drop, ...rest }) => rest); // eslint-disable-line no-unused-vars

  const meta = { meetingId: randomUUID(), title: String(title), date: date || new Date(ts).toISOString().slice(0, 10), lang: L, policy: POLICY, participants: labels.map((_, i) => `p${i + 1}`) };
  const source = { v: 1, meta, items: outItems, speakers: labels, organiserKey: organiserKey ?? null };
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