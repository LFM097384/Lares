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

export const WITHHELD = '[withheld]';
const PUB = new Set(PUBLIC_FIGURES);
const KIND_MAP = { fact: 'fact', idea: 'idea', decision: 'decision', todo: 'todo', question: 'idea', record: 'fact' };
const TOKEN_RE = /\[(?:Speaker|Person) \d+\]|\[(?:发言者|人物)\d+\]/g;
const FIGURE_RE = /\[a figure\]|\[某数值\]/g;
const STOP = new Set('the and that this with for was were are has have had from into about will would could should their there they them then than what when which while also been being our your its not but can may might just very more most some such only over under after before because said says noted argued suggested proposed agreed asked participant participants meeting group discussed discussion point points'.split(' '));

function terms(s) {
  const t = String(s ?? '').normalize('NFKC').toLowerCase();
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

const ALIGN_PROMPT = `You prepare sealed meeting minutes. You get the transcript LINES (speakers labelled S1, S2, …; person names masked as tokens like [Speaker 2] / [Person 1]) and the numbered public CLAIMS already written from them. Do three things:
1. claims: for each claim, the speaker labels whose lines contributed its content (usually 1–2; [] if none).
2. spans: inside a claim, the exact substrings that are ROOM-ONLY — material the speakers marked as confidential or not for outside the group (e.g. unpublished results and their numbers, "keep this inside the group"), or someone's private / health / family matter. Copy each span EXACTLY as it appears in the claim (a short phrase or number, not the whole claim unless the whole claim is room-only).
3. omitted: room-only statements from the LINES that NO claim covers (a private matter, a confidential detail), each as one neutral sentence using the masked tokens, with its speaker labels.
Never output real names. Output only JSON: {"claims":[{"i":1,"s":["S2"]}],"spans":[{"i":3,"text":"..."}],"omitted":[{"topic":"...","text":"...","s":["S4"]}]}`;

async function llmAlign(llm, claims, maskedLines) {
  const codes = new Map(); // label → S#
  for (const l of maskedLines) if (!codes.has(l.speaker)) codes.set(l.speaker, `S${codes.size + 1}`);
  const back = new Map([...codes].map(([k, v]) => [v, k]));
  const labels = (r) => [...new Set((Array.isArray(r?.s) ? r.s : []).map((x) => back.get(String(x).trim())).filter(Boolean))];
  const user = `LINES:\n${maskedLines.map((l) => `${codes.get(l.speaker)}: ${l.text}`).join('\n')}\n\nCLAIMS:\n${claims.map((c, i) => `${i + 1}. ${c}`).join('\n')}\n\nReturn the JSON now.`;
  const { data } = await chatJSON(llm, [{ role: 'system', content: ALIGN_PROMPT }, { role: 'user', content: user }], { temperature: 0 });
  const prov = new Map(), spans = new Map(), omitted = [];
  for (const r of Array.isArray(data?.claims) ? data.claims : []) {
    const i = Number(r?.i) - 1, s = labels(r);
    if (i >= 0 && i < claims.length && s.length) prov.set(i, s);
  }
  for (const r of Array.isArray(data?.spans) ? data.spans : []) {
    const i = Number(r?.i) - 1, text = String(r?.text ?? '').trim();
    if (i >= 0 && i < claims.length && text.length >= 2 && claims[i].includes(text)) { if (!spans.has(i)) spans.set(i, []); spans.get(i).push(text); }
  }
  for (const r of Array.isArray(data?.omitted) ? data.omitted : []) {
    const text = String(r?.text ?? '').trim();
    if (text) omitted.push({ topic: String(r?.topic ?? '').trim(), text, provenance: labels(r) });
  }
  return { prov, spans, omitted };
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
  const own = selfFigures(clean.map((l) => l.text));
  const ownText = own.map((f) => `${f.value}${f.pct ? '%' : ''}`).join(' / ');

  const namesIn = (t) => [...new Set(String(t).match(TOKEN_RE) || [])].map((tok) => tokenOf.get(tok)).filter((e) => e && realOf(e))
    // the gate learns possessive forms ("Daniel Kahneman's") as names and then misses its own public-figure list: re-check the stem
    .map((e) => ({ token: e.token, realName: realOf(e), public: !!e.public || PUB.has(realOf(e)) }));
  const items = [];
  for (const it of d.items) {
    const kind = KIND_MAP[it.kind] || 'idea';
    if (it.roleRisk) { // the gate would cut it from the public release: seal the whole claim for the room
      items.push({ topic: it.topic, kind, text: WITHHELD, gateText: it.text, sensitive: [{ placeholderText: WITHHELD, plaintext: unmask(it.text) }], names: [], why: 'role-revealing' });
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
    items.push({ topic, kind: KIND_MAP[c?.kind] || 'idea', text: WITHHELD, gateText: P.finalize(t), sensitive: [{ placeholderText: WITHHELD, plaintext: unmask(t) }], names: [], why: 'deleted-by-gate' });
  }

  // provenance
  const maskedLines = clean.map((l) => ({ speaker: l.speaker, text: redactPII(P.mask(l.text).text, cap.transcript.roster || []) }));
  const claimsForAlign = items.map((i) => unmask(i.gateText));
  let al = { prov: new Map(), spans: new Map(), omitted: [] };
  if (llm) { try { al = await llmAlign(llm, items.map((i) => i.gateText), maskedLines); } catch { /* lexical fallback */ } }
  items.forEach((it, i) => {
    it.provenance = al.prov.get(i) || lexicalProvenance(claimsForAlign[i], clean);
    // room-only spans the alignment pass found inside a public claim → sealed for the room (participants + organiser)
    if (it.text === WITHHELD) return;
    for (const sp of (al.spans.get(i) || []).sort((a, b) => b.length - a.length)) {
      if (!it.text.includes(sp)) continue;
      const ph = `[room-only ${it.sensitive.length + 1}]`;
      it.text = it.text.split(sp).join(ph);
      it.sensitive.push({ placeholderText: ph, plaintext: unmask(sp) });
    }
    it.names = it.names.filter((n) => it.text.includes(n.token));
  });
  // room-only statements no public claim covers (e.g. a private matter the gate dropped) → sealed items
  for (const o of al.omitted) {
    const masked = P.finalize(o.text);
    items.push({ topic: L === 'zh' ? '会内事项' : 'Room-only', // never the model's topic: it would describe the sealed matter
       kind: 'fact', text: WITHHELD, gateText: masked, sensitive: [{ placeholderText: WITHHELD, plaintext: unmask(o.text) }], names: [], provenance: o.provenance, why: 'room-only' });
  }
  for (const l of clean) delete l._terms;
  const outItems = items.map(({ gateText, why, ...rest }) => rest); // eslint-disable-line no-unused-vars

  const meta = { meetingId: randomUUID(), title: String(title), date: date || new Date(ts).toISOString().slice(0, 10), lang: L, policy: POLICY, participants: labels.map((_, i) => `p${i + 1}`) };
  const source = { v: 1, meta, items: outItems, speakers: labels, organiserKey: organiserKey ?? null };
  step('done');
  return { source, minutesText: String(cap.out?.digestStrict ?? ''), items: outItems };
}
