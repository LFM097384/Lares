// Ember Seal · bridge (transcript → Ember gate → sealed minutes), mock LLM; provenance never touches disk / memory.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createScriptedLLM, defaultMockHandler } from '../core/mock-llm.mjs';
import { parseTranscript } from '../seal/transcript.mjs';
import { processTranscript, lexicalProvenance, WITHHELD } from '../seal/from-transcript.mjs';
import { generateIdentity, publicIdentity } from '../seal/identity.mjs';
import { chathamPlus, sealCounts } from '../seal/policy.mjs';
import { sealArtefact, openArtefact } from '../seal/artefact.mjs';
import { personalSpans, confidentialFigures, figureSpans } from '../seal/sensitive.mjs';

const DEMO = fileURLToPath(new URL('../seal/demo/kl-weekly.txt', import.meta.url));
const DEMO_ZH = fileURLToPath(new URL('../seal/demo/kl-weekly.zh.txt', import.meta.url));
const SPEAKERS = ['Maya Chen', 'Kofi Okafor', 'Hana Sato', 'Priya Natarajan', 'Tomas Rivera'];
const PARTS = ['Maya', 'Chen', 'Okafor', 'Hana', 'Sato', 'Priya', 'Natarajan', 'Tomas', 'Rivera'];

test('demo transcripts: 5 speakers, required content present', () => {
  const en = parseTranscript(readFileSync(DEMO, 'utf8'));
  assert.ok(en.length >= 60 && en.length <= 90, `en lines ${en.length}`);
  assert.deepEqual([...new Set(en.map((l) => l.speaker))].sort(), [...SPEAKERS].sort());
  const all = en.map((l) => l.text).join('\n');
  for (const re of [/71\.4 percent/, /dad's surgery/, /I disagree/, /18,500 dollars/, /Hana owns it.*January 15/, /Kahneman/, /On the budget, I'd say/]) assert.match(all, re);
  const zh = parseTranscript(readFileSync(DEMO_ZH, 'utf8'));
  assert.ok(zh.length >= 25 && zh.length <= 35, `zh lines ${zh.length}`);
  assert.equal(new Set(zh.map((l) => l.speaker)).size, 5);
});

test('lexicalProvenance picks the contributing speaker', () => {
  const lines = [{ speaker: 'A', text: 'The venue quote came in at 6,800 dollars.' }, { speaker: 'B', text: 'Let us read the paper on noise next week.' }];
  assert.deepEqual(lexicalProvenance('The venue quote was 6,800 dollars, above plan.', lines), ['A']);
  assert.deepEqual(lexicalProvenance('Completely unrelated sentence here.', lines), []);
});

test('bridge: mock LLM through the real Ember gate → items with provenance, names, sensitive; public layer de-named', async () => {
  const lines = parseTranscript(readFileSync(DEMO, 'utf8'));
  const steps = [];
  let aligned = 0, k = -1; // k: a claim that really is the second speaker's (claim order depends on the gate's shuffle)
  const llm = createScriptedLLM((messages, opts, i) => {
    const sys = messages.find((m) => m.role === 'system')?.content || '';
    if (/You prepare sealed meeting minutes/.test(sys)) {
      aligned++;
      const user = messages.find((m) => m.role === 'user').content;
      assert.ok(!PARTS.some((p) => new RegExp(`\\b${p}\\b`).test(user)), 'alignment prompt must not carry real names');
      const claims = user.split('\nCLAIMS:\n')[1].split('\n').filter((l) => /^\d+\. /.test(l)).map((l) => l.replace(/^\d+\. /, ''));
      k = claims.findIndex((c) => /maintenance window|error analysis|venue quote/.test(c));
      assert.ok(k >= 0);
      // claim k → second speaker in order (Kofi Okafor); one word of it is room-only; one omitted private matter
      return { claims: [{ i: k + 1, s: ['S2'] }], spans: [{ i: k + 1, text: claims[k].match(/[a-z]{5,}/)[0] }, { i: k === 1 ? 1 : 2, text: 'not in the claim at all' }], omitted: [{ topic: 'Family surgery', text: '[Speaker 2] will be away next week for a parent\'s surgery.', s: ['S2'] }] };
    }
    return defaultMockHandler(messages, opts, i);
  });
  const r = await processTranscript({ lines, title: 'Knowledge Lab weekly', date: '2026-12-15', lang: 'en', llm, organiserKey: 'Maya Chen', onProgress: (s) => steps.push(s) });
  assert.deepEqual(steps, ['denaming', 'minutes', 'done']);
  assert.equal(aligned, 1);
  assert.ok(r.items.length > 5, `items ${r.items.length}`);
  assert.deepEqual(r.items[k].provenance, ['Kofi Okafor']);
  // one word of a one-clause sentence: the whole sentence is sealed, never half of it
  assert.equal(r.items[k].text, WITHHELD);
  assert.equal(r.items[k].sensitive.length, 1);
  const om = r.items.at(-1);
  assert.equal(om.text, WITHHELD);
  assert.equal(om.topic, 'Room-only'); // never the model's descriptive topic
  assert.equal(om.sensitive[0].plaintext, "A participant will be away next week for a parent's surgery."); // de-attributed: the token never becomes a name
  assert.deepEqual(om.provenance, ['Kofi Okafor']);
  for (const it of r.items) {
    assert.ok(['fact', 'idea', 'decision', 'todo'].includes(it.kind));
    assert.ok(Array.isArray(it.provenance) && Array.isArray(it.names) && Array.isArray(it.sensitive));
    for (const k of it.provenance) assert.ok(SPEAKERS.includes(k));
    for (const p of PARTS) assert.ok(!new RegExp(`\\b${p}\\b`).test(`${it.topic} ${it.text}`), `public text leaks ${p}: ${it.text}`);
  }
  assert.ok(r.items.filter((i) => i.provenance.length).length >= r.items.length * 0.6, 'most items attributed');
  assert.deepEqual(r.source.speakers.sort(), [...SPEAKERS].sort());
  assert.equal(r.source.organiserKey, 'Maya Chen');
  assert.deepEqual(r.source.meta.participants, ['p1', 'p2', 'p3', 'p4', 'p5']);
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(r.source)));
  assert.ok(typeof r.minutesText === 'string' && r.minutesText.length > 0);
  for (const p of PARTS) assert.ok(!new RegExp(`\\b${p}\\b`).test(r.minutesText), `minutesText leaks ${p}`);

  // seal it and open as speaker / outsider
  const ids = Object.fromEntries(await Promise.all(SPEAKERS.map(async (n) => [n, await generateIdentity({ name: n })])));
  const ember = await generateIdentity({ name: 'Ember' }), outsider = await generateIdentity({ name: 'X' });
  const roster = Object.fromEntries(SPEAKERS.map((n) => [n, publicIdentity(ids[n])]));
  const { publicBlocks, seals } = chathamPlus({ items: r.items, roster, organiser: publicIdentity(ids['Maya Chen']) });
  const c = sealCounts(seals);
  assert.ok(c.attribution >= r.items.filter((i) => i.provenance.length).length);
  assert.ok(c.count >= 1);
  const art = await sealArtefact({ meta: r.source.meta, publicBlocks, seals, signer: ember });
  const blob = JSON.stringify(art);
  for (const n of SPEAKERS) assert.ok(!blob.includes(n));
  const dv = await openArtefact(art, ids['Kofi Okafor']);
  assert.ok(dv.attributions.some((a) => a.blockId === `b${k + 1}`));
  const ov = await openArtefact(art, outsider);
  assert.deepEqual(ov.attributions, []);
});

test('bridge: offline gate (llm:null), Chinese demo runs and keeps names out of the public layer', async () => {
  const lines = parseTranscript(readFileSync(DEMO_ZH, 'utf8'));
  const r = await processTranscript({ lines, title: '知识实验室周会', date: '2026-12-15', lang: 'zh', llm: null, organiserKey: '陈美雅' });
  assert.ok(r.items.length > 3);
  const pub = r.items.map((i) => `${i.topic} ${i.text}`).join('\n');
  for (const n of ['陈美雅', '欧大年', '佐藤花', '普丽娅', '罗托马']) assert.ok(!pub.includes(n), `leaks ${n}`);
  assert.ok(r.items.some((i) => i.provenance.length));
});

test('provenance stays in memory: processTranscript writes nothing to disk and keeps no memory store', async () => {
  const writes = [];
  const names = ['writeFileSync', 'appendFileSync', 'writeFile', 'appendFile', 'mkdirSync', 'createWriteStream', 'renameSync', 'openSync'];
  const orig = Object.fromEntries(names.map((n) => [n, fs[n]]));
  const origP = { writeFile: fs.promises.writeFile, appendFile: fs.promises.appendFile, mkdir: fs.promises.mkdir, open: fs.promises.open };
  for (const n of names) fs[n] = (...a) => { writes.push([n, String(a[0])]); return orig[n](...a); };
  for (const n of Object.keys(origP)) fs.promises[n] = (...a) => { writes.push([`promises.${n}`, String(a[0])]); return origP[n](...a); };
  syncBuiltinESMExports();
  let r;
  try {
    const lines = parseTranscript(readFileSync(DEMO, 'utf8'));
    r = await processTranscript({ lines, title: 'KL weekly', date: '2026-12-15', lang: 'en', llm: null, organiserKey: 'Maya Chen' });
  } finally {
    Object.assign(fs, orig); Object.assign(fs.promises, origP); syncBuiltinESMExports();
  }
  assert.deepEqual(writes, []);
  assert.ok(r.items.some((i) => i.provenance.length));
  // the only copy of "who said what" is the returned source (held by the hub); items carry labels only in `provenance`
  for (const it of r.items) for (const k of Object.keys(it)) assert.ok(['topic', 'kind', 'text', 'provenance', 'sensitive', 'names'].includes(k), k);
  assert.ok(r.items.every((i) => i.text !== WITHHELD || i.sensitive.length === 1));
});

test('backstop: personal clauses and confidential figures are found deterministically', () => {
  assert.deepEqual(personalSpans('One participant would be absent from the next meeting because of a family medical matter, and urgent items would be handled by others.'), ['because of a family medical matter']);
  assert.deepEqual(personalSpans("I'll be out for my dad's surgery next week."), ["for my dad's surgery next week"]);
  assert.deepEqual(personalSpans('下周我要请假，我爸要做手术，周二的组会来不了。'), ['我爸要做手术']);
  assert.deepEqual(personalSpans('The venue quote came in at 6,800.'), []);
  const figs = confidentialFigures(parseTranscript(readFileSync(DEMO, 'utf8')));
  assert.ok(figs.includes('71.4') && figs.includes('58.9'), figs.join(' '));
  assert.ok(!figs.includes('18,500') && !figs.includes('2,400'), 'budget figures are not confidential');
  assert.ok(figs.includes('twelve and a half points'), 'spelled-out derived gain');
  assert.deepEqual(figureSpans('a gain of about Twelve and a half points', figs), ['Twelve and a half points']);
  assert.deepEqual(figureSpans('reaches 71.4 percent exact match (vs 58.9%)', figs), ['71.4 percent', '58.9%']);
  assert.ok(confidentialFigures(parseTranscript(readFileSync(DEMO_ZH, 'utf8'))).includes('百分之七十一点四'));
});

const LEAK_EN = /surger|\bdad\b|medical|famil|hospital|71\s*[.,;]\s*4|58\s*[.,;]\s*9/i;
async function publicLayer(r) {
  const ids = Object.fromEntries(await Promise.all(r.source.speakers.map(async (n) => [n, await generateIdentity({ name: n })])));
  const roster = Object.fromEntries(r.source.speakers.map((n) => [n, publicIdentity(ids[n])]));
  const { publicBlocks, seals } = chathamPlus({ items: r.items, roster, organiser: null });
  const art = await sealArtefact({ meta: r.source.meta, publicBlocks, seals, signer: await generateIdentity({ name: 'Ember' }) });
  const out = await openArtefact(art, null);
  const room = await openArtefact(art, ids[r.source.speakers[0]]);
  return { pub: JSON.stringify({ blocks: art.blocks, meta: art.meta }) + JSON.stringify(out.blocks) + r.minutesText, room: room.blocks.map((b) => `${b.topic} ${b.text}`).join('\n') };
}

for (const mode of ['mock LLM', 'deterministic (llm:null)']) {
  test(`privacy: the private matter and the unpublished 71.4 never reach the public layer (${mode})`, async () => {
    const llm = mode === 'mock LLM' ? createScriptedLLM(defaultMockHandler) : null; // mock alignment returns no JSON → backstop only
    const r = await processTranscript({ lines: parseTranscript(readFileSync(DEMO, 'utf8')), title: 'KL weekly', date: '2026-12-15', lang: 'en', llm, organiserKey: 'Maya Chen' });
    const { pub, room } = await publicLayer(r);
    const m = pub.match(LEAK_EN);
    assert.equal(m, null, `public layer leaks "${m?.[0]}"`);
    assert.match(room, /71\s*[.;]\s*4/); // the room still reads the result (the offline gate writes "71; 4")
    assert.match(room, /surgery/);
    assert.ok(r.items.some((i) => i.topic === 'Room-only'));
  });
}

test('privacy: Chinese demo, deterministic — no private matter or unpublished figure in public', async () => {
  const r = await processTranscript({ lines: parseTranscript(readFileSync(DEMO_ZH, 'utf8')), title: '周会', date: '2026-12-15', lang: 'zh', llm: null, organiserKey: '陈美雅' });
  const { pub, room } = await publicLayer(r);
  const m = pub.match(/手术|我爸|爸爸|七十一点四|五十八点九/);
  assert.equal(m, null, `public layer leaks "${m?.[0]}"`);
  assert.match(room, /手术/);
  assert.match(room, /七十一点四/);
});