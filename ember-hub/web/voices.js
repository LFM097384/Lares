// Ember Hub · the voices of a recording: names, merging, splitting, and the transcript that comes out.
// Pure functions, used by the naming page and by the server (server/record/recordings.mjs), so both always agree.
// edits: {names:{voice:name}, merge:{voice:into}, moved:{lineId:voice}, extra:['x1',…]}   extra = people split off by hand
export const emptyEdits = () => ({ names: {}, merge: {}, moved: {}, extra: [] });

/** Where a voice ends up after merging (never loops). */
export function rootOf(edits, voice) {
  const seen = new Set(); let v = voice;
  while (edits.merge[v] && !seen.has(v)) { seen.add(v); v = edits.merge[v]; }
  return v;
}
export const voiceOf = (line, edits) => rootOf(edits, edits.moved[line.id] || line.voice);
/** Merge two voices. The name already given is kept; the one merged into wins when both have one. */
export function merge(edits, from, into) {
  const a = rootOf(edits, from), b = rootOf(edits, into);
  if (a === b) return edits;
  const names = { ...edits.names }; if (!names[b] && names[a]) names[b] = names[a]; delete names[a];
  return { ...edits, names, merge: { ...edits.merge, [a]: b } };
}
/** Give lines to another voice; `to` null = somebody new. */
export function move(edits, lineIds, to) {
  const extra = [...edits.extra], moved = { ...edits.moved };
  if (!to) { to = `x${extra.length + 1}`; extra.push(to); }
  for (const id of lineIds) moved[id] = to;
  return { ...edits, moved, extra };
}
export const rename = (edits, voice, name) => { const names = { ...edits.names }; if (name) names[voice] = name; else delete names[voice]; return { ...edits, names }; };

/** The voices that still have lines, the most talkative first: [{id, lines, seconds}]. */
export function voicesOf(lines, edits = emptyEdits()) {
  const by = new Map();
  for (const l of lines) { const v = voiceOf(l, edits); if (!by.has(v)) by.set(v, { id: v, lines: [], seconds: 0 }); const o = by.get(v); o.lines.push(l); o.seconds += l.to - l.from; }
  return [...by.values()].sort((a, b) => (b.id === 'me') - (a.id === 'me') || b.seconds - a.seconds);
}
/** Two or three moments that show a voice best: long enough to recognise, spread over the meeting, nobody else in between. */
export function clipsOf(voice, n = 3) {
  const good = voice.lines.map((l) => ({ line: l, score: Math.min(l.to - l.from, 7) })).sort((a, b) => b.score - a.score || a.line.from - b.line.from), out = [];
  for (const g of good) if (out.length < n && g.score > 0.8 && !out.some((o) => Math.abs(o.from - g.line.from) < 40 && good.length > 6)) out.push(g.line);
  return (out.length ? out : voice.lines.slice(0, 1)).sort((a, b) => a.from - b.from);
}
/** Names people give themselves ("I'm Laura", "我叫何静怡"): suggestions only. */
export function nameHints(lines) {
  const out = new Set();
  for (const { text } of lines) {
    for (const m of text.matchAll(/(?:^|[.,!?]\s*|\b(?:and|so|hi|hello|okay|um)\b,?\s+)(?:my name(?:'s| is)|i'm|i am|this is)\s+([A-Z][a-zà-ÿ]{2,15})(?=\s*[.,!?]|\s+(?:and|from|here|speaking)\b|$)/gi)) if (/^[A-Z]/.test(m[1]) && !/^(?:The|Just|Not|Going|Sorry|Sure|Fine|Good|Okay|Here|Really|Also|Actually|Done|Glad|Happy|Afraid|Thinking|Very)$/.test(m[1])) out.add(m[1]);
    for (const m of text.matchAll(/(?:我叫|我的名字(?:叫|是))([一-鿿]{2,4}?)(?=[，。！？,.\s]|$)/g)) out.add(m[1]);
  }
  return [...out].slice(0, 3);
}

/** A name that survives the transcript format: no colons, brackets or line breaks. */
export const cleanName = (s) => String(s || '').replace(/[:：[\]<>{}()（）"“”,，;；\r\n\t]+/g, ' ').replace(/\s+/g, ' ').replace(/[.!?。！？\s]+$/, '').trim().slice(0, 40).trim();
/** The label each voice gets in the transcript. Unnamed voices become "Speaker 2"; two people with one name are kept apart. */
export function labelsOf(lines, edits, lang = 'en') {
  const labels = {}, used = new Set(); let n = 0;
  for (const v of voicesOf(lines, edits)) {
    n++;
    let name = cleanName(edits.names[v.id]) || (lang === 'zh' ? `说话人${n}` : `Speaker ${n}`);
    for (let k = 2, base = name; used.has(name.toLowerCase()); k++) name = `${base} ${k}`;
    used.add(name.toLowerCase()); labels[v.id] = name;
  }
  return labels;
}
const stamp = (s) => { const t = Math.floor(s), p = (x) => String(x).padStart(2, '0'); return `${p(Math.floor(t / 3600))}:${p(Math.floor(t / 60) % 60)}:${p(t % 60)}`; };
/** "[00:01:02] Name: text", the plain format of ember/seal/transcript.mjs. */
export function toTranscript(lines, edits, lang) {
  const labels = labelsOf(lines, edits, lang);
  return lines.map((l) => `[${stamp(l.from)}] ${labels[voiceOf(l, edits)]}: ${l.text.replace(/\s+/g, ' ').trim()}`).join('\n') + '\n';
}
/** Only what the page may send: known lines, known voices, sane sizes. */
export function cleanEdits(e, lines) {
  const known = new Set(lines.map((l) => l.voice)), ids = new Set(lines.map((l) => String(l.id))), out = emptyEdits();
  out.extra = (Array.isArray(e?.extra) ? e.extra : []).filter((x) => /^x\d{1,2}$/.test(x)).slice(0, 40);
  for (const x of out.extra) known.add(x);
  for (const [k, v] of Object.entries(e?.names || {})) if (known.has(k) && cleanName(v)) out.names[k] = cleanName(v);
  for (const [k, v] of Object.entries(e?.merge || {})) if (known.has(k) && known.has(v) && k !== v) out.merge[k] = v;
  for (const [k, v] of Object.entries(e?.moved || {})) if (ids.has(k) && known.has(v)) out.moved[k] = v;
  return out;
}
