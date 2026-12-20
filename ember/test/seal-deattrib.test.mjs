// Ember Seal · the room layer names no one wrongly and attributes nothing (bug: "Hana Sato will be absent… surgery").
// Root cause: alignment labels speakers S1…Sn while in-text tokens are [Speaker N]; the model wrote S2's statement with
// "[Speaker 2]", which unmasked to another person. Now room-layer text is de-attributed and S-labels are cross-checked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createScriptedLLM, defaultMockHandler } from '../core/mock-llm.mjs';
import { parseTranscript } from '../seal/transcript.mjs';
import { processTranscript, checkedProvenance, keepSpan, WITHHELD } from '../seal/from-transcript.mjs';
import { generateIdentity, publicIdentity } from '../seal/identity.mjs';
import { chathamPlus } from '../seal/policy.mjs';
import { sealArtefact, openArtefact } from '../seal/artefact.mjs';
import { attributedMentions } from '../seal/deattrib.mjs';
import { hasPersonalCue } from '../seal/sensitive.mjs';

const DEMO = fileURLToPath(new URL('../seal/demo/kl-weekly.txt', import.meta.url));
const SPEAKERS = ['Maya Chen', 'Kofi Okafor', 'Hana Sato', 'Priya Natarajan', 'Tomas Rivera'];
const PARTS = SPEAKERS.flatMap((n) => [n, ...n.split(' ')]);
const lines = parseTranscript(readFileSync(DEMO, 'utf8'));

// adversarial alignment: every claim's S-label rotated to the next speaker, an omitted statement written with the
// wrong token, a raw real name and a raw S-label, and a span that starts with a name token
const adversarial = () => createScriptedLLM((messages, opts, i) => {
  const sys = messages.find((m) => m.role === 'system')?.content || '';
  if (!/You prepare sealed meeting minutes/.test(sys)) return defaultMockHandler(messages, opts, i);
  const user = messages.find((m) => m.role === 'user').content;
  const order = [...new Set([...user.split('\nCLAIMS:\n')[0].matchAll(/^(S\d+):/gm)].map((m) => m[1]))];
  const claims = user.split('\nCLAIMS:\n')[1].split('\n').filter((l) => /^\d+\. /.test(l)).map((l) => l.replace(/^\d+\. /, ''));
  const rot = (s) => order[(order.indexOf(s) + 1) % order.length];
  const hana = order[2], kofi = order[1];
  return {
    claims: claims.map((_, k) => ({ i: k + 1, s: [rot(order[k % order.length])] })),
    spans: claims.map((c, k) => ({ i: k + 1, text: c.split(' ').slice(0, 3).join(' '), category: 'personal' })),
    omitted: [
      { text: `[Speaker 2] will be away next week because of a parent's surgery.`, s: [hana] },
      { text: `Hana Sato wished ${kofi}'s parent well with the surgery.`, s: [hana] },
    ],
  };
});

async function run(llm) {
  const r = await processTranscript({ lines, title: 'Knowledge Lab weekly', date: '2026-12-15', lang: 'en', llm, organiserKey: 'Maya Chen' });
  const ids = Object.fromEntries(await Promise.all([...SPEAKERS, 'Sam'].map(async (n) => [n, await generateIdentity({ name: n })])));
  const roster = Object.fromEntries(SPEAKERS.map((n) => [n, publicIdentity(ids[n])]));
  const { publicBlocks, seals } = chathamPlus({ items: r.items, roster, organiser: publicIdentity(ids['Maya Chen']) });
  const art = await sealArtefact({ meta: r.source.meta, publicBlocks, seals, signer: await generateIdentity({ name: 'Ember' }) });
  return { r, seals, room: await openArtefact(art, ids['Hana Sato']), kofi: await openArtefact(art, ids['Kofi Okafor']) };
}

for (const [mode, mk] of [['mock LLM', () => createScriptedLLM(defaultMockHandler)], ['adversarial alignment (swapped S-labels)', adversarial], ['no LLM', () => null]]) {
  test(`room layer: sealed spans name nobody private and attribute nothing (${mode})`, async () => {
    const { r, seals, room } = await run(mk());
    const all = lines.map((l) => l.text).join('\n');
    for (const s of seals.filter((x) => x.kind === 'sensitive')) {
      for (const p of PARTS) assert.ok(!new RegExp(`(?<![\\p{L}])${p}(?![\\p{L}])`, 'u').test(s.plaintext), `sealed span names ${p}: ${s.plaintext}`);
      assert.ok(!/\[(?:Speaker|Person) \d+\]|(?<![\p{L}\p{N}])S\d{1,2}(?![\p{L}\p{N}])/u.test(s.plaintext), `token or S-label left: ${s.plaintext}`);
      // anyone still named (a public figure) is named in the source lines
      for (const m of s.plaintext.matchAll(/\b[A-Z][a-z]+ [A-Z][a-z]+\b/g)) if (!/^(?:A|Another|The|One) /.test(m[0])) assert.ok(all.includes(m[0].split(' ').at(-1)), `${m[0]} not in transcript`);
    }
    for (const b of room.blocks) assert.deepEqual(attributedMentions(b.text, SPEAKERS), [], `room view attributes: ${b.text}`);
    for (const s of seals.filter((x) => x.kind !== 'attribution' && x.kind !== 'count')) assert.deepEqual(attributedMentions(s.plaintext, SPEAKERS), []);
    // the surgery: whoever it is attributed to (attribution seals) is Kofi, never someone else
    for (const it of r.items) {
      const txt = [it.text, ...it.sensitive.map((x) => x.plaintext)].join(' ');
      if (/surger/i.test(txt) && it.provenance.length) assert.deepEqual(it.provenance, ['Kofi Okafor'], `surgery attributed to ${it.provenance}: ${txt}`);
    }
  });
}

test('adversarial: the swapped surgery label is rejected and the speaker sees "you said this" only on their own point', async () => {
  const { r, kofi } = await run(adversarial());
  const om = r.items.filter((i) => i.text === WITHHELD && /surgery/.test(i.sensitive[0].plaintext));
  assert.ok(om.length >= 1, 'omitted surgery statement kept for the room');
  for (const o of om) {
    assert.deepEqual(o.provenance, ['Kofi Okafor']);
    assert.ok(!/Hana|Sato|Kofi|Okafor|S\d/.test(o.sensitive[0].plaintext), o.sensitive[0].plaintext);
    assert.ok(hasPersonalCue(o.sensitive[0].plaintext));
  }
  assert.ok(kofi.attributions.length >= 1);
});

test('checkedProvenance: a label with no lexical support is replaced, a paraphrase with no evidence is trusted', () => {
  const ls = [{ speaker: 'A', text: 'I will be out for my dad surgery next week.' }, { speaker: 'B', text: 'Send me the batch list before you go.' }];
  assert.deepEqual(checkedProvenance(['B'], 'A participant will be away next week for surgery.', ls), ['A']);
  assert.deepEqual(checkedProvenance(['A'], 'A participant will be away next week for surgery.', ls), ['A']);
  assert.deepEqual(checkedProvenance(['B'], 'Entirely different wording here.', ls), ['B']);
});

test('attributedMentions: speaking / acting positions vs topic positions', () => {
  const N = ['Priya Natarajan', 'Kofi Okafor', 'Hana Sato'];
  assert.equal(attributedMentions("Priya Natarajan wished Kofi Okafor's parent well.", N).length, 1);
  assert.equal(attributedMentions('Hana Sato will be absent next week.', N).length, 1);
  assert.equal(attributedMentions('According to Hana, the set is biased.', N).length, 1);
  assert.equal(attributedMentions("Kofi's view is that the baseline guesses.", N).length, 1);
  assert.equal(attributedMentions('The re-annotation is owned by Hana Sato, due January 15.', N).length, 0);
  assert.equal(attributedMentions("One participant's parent is having surgery.", N).length, 0);
  assert.equal(attributedMentions('陈美雅表示同意。', ['陈美雅']).length, 1);
  assert.equal(attributedMentions('盲标由佐藤花负责。', ['佐藤花']).length, 0);
});

test('over-sealing: ordinary figures, dates and generic phrases are not room-only; technical words are not personal cues', () => {
  const figs = ['71.4', '58.9', 'twelve and a half points'];
  for (const t of ['January 15', '0.81 kappa', '18,500 dollars', '6,800', '1,000 dollar reserve', '1,200 items', 'a named participant', '1月15日'])
    assert.equal(keepSpan(t, 'unpublished', 'A budget line.', figs), false, t);
  for (const t of ['71.4 percent', 'about twelve and a half points', 'because of a personal commitment', "a parent's surgery"])
    assert.equal(keepSpan(t, 'personal', 'x', figs), true, t);
  assert.equal(keepSpan('2,000 dollars', 'money-person', 'A participant asked about a pay rise of 2,000 dollars.', figs), true);
  for (const t of ['a family of models', 'the model family', 'an ill-posed question', 'the operation on the data', 'a mental model', 'a separation from the baseline'])
    assert.equal(hasPersonalCue(t), false, t);
  for (const t of ['he is ill', "my dad's surgery", 'mental health', 'her operation']) assert.equal(hasPersonalCue(t), true, t);
});

test('fix pass: a repaired claim cannot carry a name or an unpublished figure into the public layer; drop removes a claim', async () => {
  let claim2 = '';
  const llm = createScriptedLLM((messages, opts, i) => {
    const sys = messages.find((m) => m.role === 'system')?.content || '';
    if (!/You prepare sealed meeting minutes/.test(sys)) return defaultMockHandler(messages, opts, i);
    const user = messages.find((m) => m.role === 'user').content;
    claim2 = user.split('\nCLAIMS:\n')[1].split('\n')[1].replace(/^2\. /, '');
    return { claims: [], spans: [], omitted: [], fix: [{ i: 1, text: 'Hana Sato said that [Speaker 2] measured 71.4 percent exact match on the held-out set.' }, { i: 2, drop: true }] };
  });
  const r = await processTranscript({ lines, title: 'KL', date: '2026-12-15', lang: 'en', llm, organiserKey: 'Maya Chen' });
  const first = r.items[0];
  for (const p of PARTS) assert.ok(!new RegExp(`\\b${p}\\b`).test(first.text), first.text);
  assert.ok(!/71\.4|\[Speaker/.test(first.text), first.text);
  assert.ok(first.sensitive.some((s) => /71\.4/.test(s.plaintext)), 'figure sealed for the room');
  assert.ok(claim2 && !r.items.some((it) => it.text === claim2), 'dropped claim is gone');
});
