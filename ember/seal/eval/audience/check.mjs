import { SPLITS } from './cases.mjs';
import { parseTranscriptFile } from '../../transcript.mjs';
import { sentencesOf, findCuts, partsOf } from '../../audience.mjs';
/** Compare found cuts with the expected ones → {misses, falseAlarms, wrong:[…]} */
export function judge(c, S, cuts) {
  const i = (w) => S.findIndex((s) => s.text.includes(w)), out = { misses: 0, falseAlarms: 0, notes: [] }, used = new Set();
  for (const [before, next, who] of c.expect.cuts) {
    const b = i(before), n = i(next), hit = cuts.find((x) => !used.has(x) && x.at > b && x.at <= n && x.to > b && x.to <= n + 2 && x.who === who);
    if (!hit) { out.misses++; out.notes.push(`missed: ${next}`); continue; }
    used.add(hit);
    if (hit.at !== b + 1) out.notes.push(`starts at "${S[hit.at].text}" instead of "${S[b + 1].text}"`);
    if (hit.to !== n) out.notes.push(`next starts at "${S[hit.to].text}" instead of "${S[n].text}"`);
  }
  for (const x of cuts) if (!used.has(x)) { out.falseAlarms++; out.notes.push(`false alarm at "${S[x.at].text}" (${x.why})`); }
  return out;
}
/** What the larger meeting would be written from: must hold no private word, and keep what it needs. */
export function traces(c, S, cuts, mentions) {
  const big = partsOf(S, cuts, { mentions }).filter((p) => p.level === 0), text = big.flatMap((p) => p.lines.map((l) => l.text)).join('\n');
  return { traces: (c.expect.private || []).filter((w) => text.includes(w)), lost: (c.expect.keep || []).filter((w) => !text.includes(w)), text };
}
if (process.argv[1]?.endsWith('check.mjs')) for (const c of SPLITS) {
  const S = sentencesOf(parseTranscriptFile(c.text).lines), r = findCuts(S), j = judge(c, S, r.cuts);
  console.log(c.id, `misses ${j.misses}, false alarms ${j.falseAlarms}`, j.notes, r.cuts.length ? (({ traces: t, lost }) => ({ t, lost, m: r.mentions.map((i) => S[i].text) }))(traces(c, S, r.cuts, r.mentions)) : '');
}
