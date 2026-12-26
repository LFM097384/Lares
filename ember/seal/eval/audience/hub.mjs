// Every split case through a real hub with DeepSeek: import → question → two meetings → publish → everything others can fetch.
//   node ember/seal/eval/audience/hub.mjs [id …]     (EMBER_EVAL_ENV as in real.mjs)
import { startHub, client, register, waitReady, seal } from '../../../../ember-hub/test/helpers.mjs';
import { partsOf } from '../../audience.mjs';
import { SPLITS, HELD } from './cases.mjs';
import { realLLM } from './real.mjs';
const want = process.argv.slice(2), { llm, cost } = realLLM(), seen = [], chat = llm.gate.chat;
llm.gate.chat = (m, o) => { seen.push(m.map((x) => x.content).join('\n')); return chat(m, o); };
const h = await startHub({ llm, flow: null }), org = client(h.base), me = await register(org, 'Org');
for (const c of [...SPLITS, ...HELD].filter((x) => x.expect.cuts.length && (!want.length || want.includes(x.id)))) {
  const f = (await org.call('/api/splits', { method: 'POST', body: { transcript: c.text } })).data; seen.length = 0;
  const t0 = Date.now(), { data } = await org.call('/api/meetings', { method: 'POST', body: { title: c.title, date: '2026-12-21', transcript: c.text, split: { cuts: f.cuts, mentions: f.mentions } } });
  for (const p of data.parts) {
    const m = await waitReady(org, p.id, 400_000); if (m.status !== 'review') { console.log(c.id, 'FAILED', m.error); continue; }
    const { source } = await seal.openBox(me, (await org.call(`/api/meetings/${p.id}/draft`)).data.box, { context: `draft:${p.id}` });
    const r = await org.call(`/api/meetings/${p.id}/publish`, { method: 'POST', body: { source } }), a = r.status === 200 && (await client(h.base).call(`/api/v/${p.id}`)).data, mine = a && await seal.openArtefact(a, me);
    const text = JSON.stringify([source, a?.blocks, a?.meta, mine]), bad = p.level === 0 ? c.expect.private.filter((w) => text.includes(w) && !source.speakers.some((x) => x.includes(w))) : []; // somebody who spoke in both is no trace
    console.log(`\n## ${c.id} · ${p.title} (level ${p.level}) · ${source.method} · traces of the smaller meeting: ${bad.length ? bad.join(', ') : 'none'}`); for (const b of mine?.blocks || []) console.log(`  [${b.kind}] ${b.text}`);
  }
  // a prompt with a whole line of the large and a whole line of a smaller meeting would be a mix-up
  const parts = partsOf(f.sentences.map(([speaker, text, n]) => ({ speaker, text, n })), f.cuts, f), whole = (lv) => parts.filter((p) => (p.level > 0) === lv).flatMap((p) => p.lines.map((l) => l.text)).filter((t) => t.length > 9), has = (s, l) => l.some((t) => s.includes(t));
  const both = seen.filter((s) => has(s, whole(false)) && has(s, whole(true))).length;
  console.log(`   prompts: ${seen.length}, holding both meetings: ${both}, ${Math.round((Date.now() - t0) / 1000)} s`);
}
await h.close(); console.log(`this run $${cost.usd.toFixed(4)} in ${cost.calls} calls; all runs $${cost.save().toFixed(4)}`); process.exit(0);
