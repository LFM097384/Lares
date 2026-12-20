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
  const blob = JSON.stringify(art);
  for (const n of SPEAKERS) assert.ok(!blob.includes(n), `artefact leaks ${n}`);
  assert.ok(publicBlocks.length > 3);
});
