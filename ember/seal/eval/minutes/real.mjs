// The six invented sets of AI minutes through processMinutes: what stayed public, what was offered for leaving out, whose is what.
//   node ember/seal/eval/minutes/real.mjs [--rules] [--show] [id …]      with a model: EMBER_EVAL_ENV as in ../audience/real.mjs
import { MINUTES, HELD } from './cases.mjs';
import { processMinutes } from '../../from-minutes.mjs';
import { resealFor, publishable } from '../../policy.mjs';
import { applyReview, buildReview } from '../../review.mjs';
import { generateIdentity } from '../../identity.mjs';
import { openArtefact } from '../../artefact.mjs';
import { looksLikeMinutes, parseMinutes } from '../../minutes-text.mjs';

const near = (t, w) => t.replace(/\s+/g, ' ').includes(w);
export async function measure(c, llm) {
  const { source } = await processMinutes({ text: c.text, title: c.title, date: c.date, llm });
  const review = buildReview(source), remarks = review.blocks.filter((b) => b.remark), clean = applyReview(source, remarks.map((b) => ({ type: 'drop', blockId: b.id })));
  // as published: what an outsider reads, and what the room reads
  const me = await generateIdentity({ name: 'x' }), signer = await generateIdentity({ name: 'Ember' }), guest = await generateIdentity({ name: 'g' });
  const p = publishable({ reviewed: clean, organiser: me, recipients: [{ label: null, pub: guest }], meta: { meetingId: 'm', title: c.title, date: '2026-12-01' } }), a = await resealFor(p.source, p.roster, { signer, organiser: me, slots: p.slots });
  const out = await openArtefact(a, null), room = await openArtefact(a, guest), text = (v) => v.blocks.map((b) => `${b.topic}: ${b.text}`).join('\n'), pub = text(out), inside = text(room);
  const items = clean.items, words = (it) => it.sensitive.reduce((t, x) => t.split(x.placeholderText).join(x.plaintext), it.text);
  const kept = c.keep.map((w) => pub.indexOf(w)), P = parseMinutes(c.text);
  return { id: c.id, detected: looksLikeMinutes(c.text).is, tool: looksLikeMinutes(c.text).tool === c.tool, date: P.date === c.date,
    leaks: c.secret.filter((w) => near(pub, w)), remarksMissed: c.remarks.filter((w) => !remarks.some((b) => near(source.lines[source.items.find((x) => x.id === b.id).evidence[0]].text, w) && near(b.seals.reduce((t, q) => t.split(`⟦${q.id}⟧`).join(q.plaintext), b.text), w.slice(-4)))), remarksPublic: c.remarks.filter((w) => near(pub, w)),
    falseRemarks: remarks.filter((b) => !c.remarks.some((w) => near(source.lines[source.items.find((x) => x.id === b.id).evidence[0]].text, w))).map((b) => b.text),
    lostWording: c.keep.filter((_, i) => kept[i] < 0), order: kept.filter((x) => x >= 0).every((x, i, l) => !i || x > l[i - 1]),
    byWrong: c.by.filter(([w, who]) => !items.some((it) => words(it).includes(w) && it.provenance.some((p) => p.includes(who)) && !words(it).includes(who))).map((x) => x.join(' ← ')),
    ownersWrong: c.owners.filter(([w, who]) => !items.some((it) => words(it).includes(w) && it.owners.some((o) => o.name.includes(who)))).map((x) => x.join(' ← ')),
    roomLearnsWho: c.by.filter(([w, who]) => room.blocks.some((b) => b.text.includes(w) && b.text.includes(who))).map((x) => x.join(' ← ')),
    sealed: out.blocks.length ? pub.split('[sealed]').length - 1 : 0, blocks: out.blocks.length, pub, inside, remarks: remarks.map((b) => b.text), highlights: source.highlights };
}
if (process.argv[1]?.replace(/\\/g, '/').endsWith('minutes/real.mjs')) {
  const args = process.argv.slice(2), want = args.filter((x) => !x.startsWith('--')), rules = args.includes('--rules');
  const real = rules ? null : (await import('../audience/real.mjs')).realLLM();
  for (const r of await Promise.all([...MINUTES, ...HELD].filter((c) => !want.length || want.includes(c.id)).map((c) => measure(c, real?.llm.gate || null)))) {
    const { pub, inside, remarks, ...rest } = r; console.log(rest); // eslint-disable-line no-unused-vars
    if (args.includes('--show')) console.log(`${pub}\n--- remarks: ${remarks.join(' | ')}\n`);
  }
  if (real) console.log(`this run $${real.cost.usd.toFixed(4)} in ${real.cost.calls} calls; all runs $${real.cost.save().toFixed(4)}`);
}
