// Ember Seal · ONE real DeepSeek smoke run on the demo transcript.
// Runs only when .data/ember-hub/deepseek.env exists AND EMBER_SEAL_SMOKE=1 (so `node --test ember/` stays offline/cheap):
//   $env:EMBER_SEAL_SMOKE='1'; node --test ember/test/seal-deepseek.test.mjs
// Prints the public minutes and seal counts per kind; writes the artefact to .tmp-win/ (git-ignored scratch).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { deepseekFromEnv, readDeepSeekEnv } from '../seal/env.mjs';
import { parseTranscript } from '../seal/transcript.mjs';
import { processTranscript } from '../seal/from-transcript.mjs';
import { generateIdentity, publicIdentity } from '../seal/identity.mjs';
import { chathamPlus, sealCounts } from '../seal/policy.mjs';
import { sealArtefact, openArtefact, renderView } from '../seal/artefact.mjs';
import { attributedMentions } from '../seal/deattrib.mjs';

const on = process.env.EMBER_SEAL_SMOKE === '1' && !!readDeepSeekEnv();
const SPEAKERS = ['Maya Chen', 'Tomas Rivera', 'Priya Natarajan', 'Kofi Okafor', 'Hana Sato'];

test('DeepSeek smoke: demo transcript → sealed minutes', { skip: !on && 'set EMBER_SEAL_SMOKE=1 with .data/ember-hub/deepseek.env present', timeout: 900_000 }, async () => {
  const { llm, model } = deepseekFromEnv();
  const lines = parseTranscript(readFileSync(fileURLToPath(new URL('../seal/demo/kl-weekly.txt', import.meta.url)), 'utf8'));
  const t0 = Date.now();
  const r = await processTranscript({ lines, title: 'Knowledge Lab weekly meeting', date: '2026-12-15', lang: 'en', llm, organiserKey: 'Maya Chen' });
  const ids = Object.fromEntries(await Promise.all(SPEAKERS.map(async (n) => [n, await generateIdentity({ name: n })])));
  const ember = await generateIdentity({ name: 'Ember' });
  const roster = Object.fromEntries(SPEAKERS.map((n) => [n, publicIdentity(ids[n])]));
  const { publicBlocks, seals } = chathamPlus({ items: r.items, roster, organiser: publicIdentity(ids['Maya Chen']) });
  const art = await sealArtefact({ meta: r.source.meta, publicBlocks, seals, signer: ember });
  const outsider = await openArtefact(art, null);
  const tomas = await openArtefact(art, ids['Tomas Rivera']);
  const text = renderView(outsider);
  const counts = sealCounts(seals);
  console.log(`model ${model}, ${Math.round((Date.now() - t0) / 1000)} s, ${publicBlocks.length} blocks`);
  console.log(text.split('\n').slice(0, 24).join('\n'));
  console.log('seal counts', JSON.stringify(counts));
  console.log('Tomas attributions', tomas.attributions.length, '| organiser counts', (await openArtefact(art, ids['Maya Chen'])).counts.length);
  mkdirSync(fileURLToPath(new URL('../../.tmp-win/', import.meta.url)), { recursive: true });
  writeFileSync(fileURLToPath(new URL('../../.tmp-win/seal-smoke.json', import.meta.url)), JSON.stringify({ outsider: text, counts, artefact: art }, null, 2));
  // bug 1/2 on the real model: the surgery names nobody (or only Kofi, the person it concerns); the room layer attributes nothing
  const room = await openArtefact(art, ids['Hana Sato']);
  for (const s of seals.filter((x) => x.kind === 'sensitive' && /surger|parent|dad|absent|away|leave/i.test(x.plaintext))) {
    const named = SPEAKERS.flatMap((n) => [n, ...n.split(' ')]).filter((p) => new RegExp(`\\b${p}\\b`).test(s.plaintext));
    assert.ok(named.every((p) => /Kofi|Okafor/.test(p)), `sealed span names ${named}: ${s.plaintext}`);
  }
  for (const b of room.blocks) assert.deepEqual(attributedMentions(b.text, SPEAKERS), [], `room view attributes: ${b.text}`);
  // the statement of the absence / its reason is Kofi's (a well-wish about it may be the organiser's)
  for (const it of r.items) if (/surger/i.test([it.text, ...it.sensitive.map((x) => x.plaintext)].join(' ')) && /absen|away|out next|reason|leave/i.test(it.sensitive.map((x) => x.plaintext).join(' ')) && it.provenance.length) assert.ok(it.provenance.includes('Kofi Okafor'), `surgery attributed to ${it.provenance}`);
  console.log('room view\n' + renderView(room).split('\n').slice(0, 30).join('\n'));
  const blob = JSON.stringify(art);
  for (const n of SPEAKERS) assert.ok(!blob.includes(n), `artefact leaks ${n}`);
  assert.ok(publicBlocks.length > 3);
});
