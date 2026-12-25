// Ember Seal · lexical overlap helpers shared by the bridge and the privacy review (isomorphic, no imports).
export const TOKEN_RE = /\[(?:Speaker|Person) \d+\]|\[(?:发言者|人物)\d+\]/g;
const STOP = new Set('the and that this with for was were are has have had from into about will would could should their there they them then than what when which while also been being our your its not but can may might just very more most some such only over under after before because said says noted argued suggested proposed agreed asked participant participants another meeting group discussed discussion point points'.split(' '));

export function terms(s) {
  const t = String(s ?? '').replace(TOKEN_RE, ' ').normalize('NFKC').toLowerCase();
  const out = new Set();
  for (const w of t.match(/[a-z][a-z'-]{2,}|\d+(?:\.\d+)?%?/g) || []) if (!STOP.has(w)) out.add(w.replace(/(?:ing|ed|es|s)$/, '') || w);
  for (const r of t.match(/[\u3400-\u9fff]+/g) || []) for (let i = 0; i + 1 < r.length; i++) out.add(r.slice(i, i + 2));
  return out;
}
export const overlap = (a, b) => { if (!a.size) return 0; let n = 0; for (const x of a) if (b.has(x)) n++; return n / a.size; };