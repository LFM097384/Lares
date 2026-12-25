// Ember Seal · the organiser's privacy review: buildReview / applyReview, and what an outsider sees after a decision.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReview, applyReview, resolveSource, reviewParts, numbersIn, ReviewError } from '../seal/review.mjs';
import { nameFilter, processTranscript } from '../seal/from-transcript.mjs';
import { createScriptedLLM, defaultMockHandler } from '../core/mock-llm.mjs';
import { generateIdentity, publicIdentity } from '../seal/identity.mjs';
import { resealFor } from '../seal/policy.mjs';
import { openArtefact } from '../seal/artefact.mjs';

const freeze = (o) => { if (o && typeof o === 'object') { Object.values(o).forEach(freeze); Object.freeze(o); } return o; };
const S = freeze({ v: 2, checked: true, salt: 'x', meta: { title: 'Weekly', lang: 'en', participants: ['p1', 'p2'] }, speakers: ['Kofi Okafor', 'Hana Sato'], organiserKey: null, privateNames: ['Kofi', 'Okafor', 'Hana', 'Sato'], publicNames: ['Kahneman'],
  lines: [
    { speaker: 'Kofi Okafor', text: "I'll be out for my dad's surgery next week, so I won't be at Tuesday's meeting." },
    { speaker: 'Hana Sato', text: 'This is unpublished, keep it inside the group: the model reaches 71.4 percent exact match.' },
    { speaker: 'Hana Sato', text: 'The venue quote came in at 6,800 dollars, which is more than we planned.' },
    { speaker: 'Kofi Okafor', text: 'Maybe we could run a blind subsample of two hundred items.' },
    { speaker: 'Hana Sato', text: 'Kahneman argues that noise is as big a problem as bias.' },
  ],
  items: [
    { topic: 'Scheduling', kind: 'fact', text: 'One participant will be away next week [room-only 1].', provenance: ['Kofi Okafor'], names: [], sensitive: [{ placeholderText: '[room-only 1]', plaintext: "because of a parent's surgery", category: 'personal', by: 'both' }], check: { ok: true }, evidence: [0] },
    { topic: 'Results', kind: 'fact', text: 'The model reaches [room-only 1] exact match.', provenance: ['Hana Sato'], names: [], sensitive: [{ placeholderText: '[room-only 1]', plaintext: '71.4 percent', category: 'unpublished', by: 'backstop' }], check: { ok: true }, evidence: [1] },
    { topic: 'Budget', kind: 'fact', text: 'The venue quote was 8,600 dollars, more than planned.', provenance: ['Hana Sato'], names: [], sensitive: [], check: { ok: true }, evidence: [2] },
    { topic: 'Protocol', kind: 'decision', text: '[Person 1] runs a blind subsample of 200 items; [Person 12] helps.', provenance: ['Kofi Okafor'], names: [{ token: '[Person 1]', realName: 'Hana Sato', public: false }, { token: '[Person 12]', realName: 'Kahneman', public: true }], sensitive: [], check: { ok: false, issue: 'proposed, not decided' }, evidence: [3] },
    { topic: 'Room-only', kind: 'fact', text: '[withheld]', provenance: [], names: [], sensitive: [{ placeholderText: '[withheld]', plaintext: 'A participant holds a personal grant of 900 dollars.', category: 'money-person', by: 'model' }], check: { ok: true }, evidence: [] },
  ] });
const get = (src, id) => buildReview(src).blocks.find((b) => b.id === id);
const codes = (b) => b.flags.map((f) => f.code);
const err = (code, index = 0) => (e) => e instanceof ReviewError && e.code === code && e.index === index;

test('buildReview: placeholders, seals with reasons, evidence, flags, summary; stable over resolveSource and JSON', () => {
  const r = buildReview(S);
  assert.deepEqual(r.summary, { lines: 5, blocks: 5, sealed: 4, needsAttention: 5, checked: true });
  const [b1, b2, b3, b4, b5] = r.blocks;
  assert.equal(b1.text, 'One participant will be away next week ⟦b1.1⟧.');
  assert.deepEqual(b1.seals[0], { id: 'b1.1', kind: 'sensitive', plaintext: "because of a parent's surgery", reason: b1.seals[0].reason, category: 'personal', confidence: 'high' });
  assert.deepEqual(b1.evidence, [S.lines[0]]);
  assert.ok(codes(b1).includes('identifiable'));
  assert.ok(codes(b2).includes('keyword-seal') && b2.seals[0].confidence === 'low' && b2.flags.find((f) => f.code === 'keyword-seal').sealId === 'b2.1');
  assert.ok(codes(b3).includes('number-mismatch'));
  assert.equal(b4.text, '⟦b4.1⟧ runs a blind subsample of 200 items; Kahneman helps.'); // a public figure is already public text
  assert.ok(['disputed', 'kind-unsure'].every((c) => codes(b4).includes(c)));
  assert.ok(!codes(b4).includes('number-mismatch'), 'two hundred = 200');
  assert.ok(!codes(b4).includes('possible-name') && !codes(b4).includes('name-in-public'));
  assert.equal(b5.text, '⟦b5.1⟧');
  assert.ok(codes(b5).includes('weak-evidence'));
  assert.deepEqual(buildReview(resolveSource(S)), r);
  assert.deepEqual(buildReview(JSON.parse(JSON.stringify(S))), r);
});

test('buildReview: names, confidential figures and personal matters left in public are flagged, also in the title', () => {
  const src = { ...S, meta: { ...S.meta, title: 'Kofi 1:1' }, items: [
    { topic: 'A', kind: 'idea', text: 'The plan was sent to Hana last week.', provenance: [], sensitive: [], names: [] },
    { topic: 'A', kind: 'idea', text: 'The model reaches 71.4 percent.', provenance: [], sensitive: [], names: [] },
    { topic: 'A', kind: 'idea', text: 'Someone mentioned a surgery.', provenance: [], sensitive: [], names: [] },
    { topic: 'A', kind: 'idea', text: 'A visit to Renske is planned.', provenance: [], sensitive: [], names: [] }] };
  const r = buildReview(src);
  assert.equal(r.flags[0].code, 'name-in-title');
  assert.deepEqual(r.blocks.map((b) => ['name-in-public', 'confidential-figure', 'personal-in-public', 'possible-name'].filter((c) => codes(b).includes(c))), [['name-in-public'], ['confidential-figure'], ['personal-in-public'], ['possible-name']]);
});

test('buildReview copes with an old source: no lines, no reasons', () => {
  const src = { v: 1, meta: S.meta, speakers: S.speakers, items: S.items.map(({ topic, kind, text, provenance, names, sensitive }) => ({ topic, kind, text, provenance, names, sensitive: sensitive.map(({ placeholderText, plaintext }) => ({ placeholderText, plaintext })) })) };
  const r = buildReview(src);
  assert.equal(r.summary.lines, 0);
  assert.ok(r.blocks.every((b) => !b.evidence.length && !codes(b).includes('weak-evidence')));
});

test('numbersIn: digits, words, and the gate\'s split numbers', () => {
  assert.deepEqual([...numbersIn('18,500 dollars, two hundred items, twelve and a half points, 0.81')].sort((a, b) => a - b), [0.81, 12.5, 200, 18500]);
  assert.ok(numbersIn('came in at 6; 800; which').has(6800));
});

test('buildReview: a statement taken back two lines later, and two speakers presented as one view', () => {
  const src = { ...S, checked: false, lines: [{ speaker: 'A', text: 'The baseline also gets to propose candidates.' }, { speaker: 'B', text: 'Only the retrieval candidates were shown.' }, { speaker: 'A', text: "Okay, that I didn't know." }, { speaker: 'B', text: 'We should cut the second workshop trip.' }],
    items: [{ topic: 'T', kind: 'fact', text: 'The baseline also proposes candidates.', evidence: [0] }, { topic: 'T', kind: 'idea', text: 'One view was that the baseline can propose candidates and the workshop trip should be cut.', evidence: [0, 3] }] };
  const [a, b] = buildReview(src).blocks;
  assert.ok(codes(a).includes('contested'));
  assert.equal(b.flags.find((f) => f.code === 'several-speakers').severity, 'medium');
});

test('applyReview: every decision type; the input is not modified; ids stay stable', () => {
  let s = applyReview(S, [{ type: 'unseal', sealId: 'b1.1' }]); // S is deep-frozen: a mutation would throw
  assert.equal(get(s, 'b1').text, "One participant will be away next week because of a parent's surgery.");
  assert.equal(get(s, 'b1').seals.length, 0);

  const t3 = get(S, 'b3').text, at = t3.indexOf('8,600 dollars');
  s = applyReview(S, [{ type: 'seal', blockId: 'b3', start: at, end: at + 13 }]);
  assert.equal(get(s, 'b3').text, 'The venue quote was ⟦b3.m1⟧, more than planned.');
  assert.deepEqual({ p: get(s, 'b3').seals[0].plaintext, c: get(s, 'b3').seals[0].category }, { p: '8,600 dollars', c: 'organiser' });

  // a range that contains a whole seal merges it; the block-level seal does the same
  const t4 = get(S, 'b4').text;
  s = applyReview(S, [{ type: 'seal', blockId: 'b4', start: 0, end: t4.indexOf(';') }]);
  assert.equal(get(s, 'b4').text, '⟦b4.m1⟧; Kahneman helps.');
  assert.deepEqual(get(s, 'b4').seals.map((x) => x.plaintext), ['Hana Sato runs a blind subsample of 200 items']);
  s = applyReview(S, [{ type: 'sealBlock', blockId: 'b4' }, { type: 'sealBlock', blockId: 'b4' }]);
  assert.deepEqual([get(s, 'b4').topic, get(s, 'b4').text, get(s, 'b4').seals.length], ['Room-only', '⟦b4.m1⟧', 1]);

  s = applyReview(S, [{ type: 'edit', blockId: 'b3', text: 'The venue quote was 6,800 dollars.', topic: 'Venue' }]);
  assert.deepEqual([get(s, 'b3').topic, get(s, 'b3').text, get(s, 'b3').edited], ['Venue', 'The venue quote was 6,800 dollars.', true]);
  assert.ok(!codes(get(s, 'b3')).includes('number-mismatch'));

  s = applyReview(S, [{ type: 'drop', blockId: 'b1' }, { type: 'unseal', sealId: 'b2.1' }]);
  assert.deepEqual(buildReview(s).blocks.map((b) => b.id), ['b2', 'b3', 'b4', 'b5']);

  // a list is the same as applying its decisions one by one (offsets refer to the current text)
  const ds = [{ type: 'unseal', sealId: 'b1.1' }, { type: 'seal', blockId: 'b1', start: 4, end: 15 }, { type: 'drop', blockId: 'b5' }];
  assert.deepEqual(applyReview(S, ds), ds.reduce((x, d) => applyReview(x, [d]), S));
});

test('applyReview: edits and placeholders', () => {
  // kept and moved
  let s = applyReview(S, [{ type: 'edit', blockId: 'b1', text: 'Next week ⟦b1.1⟧ one participant is away.' }]);
  assert.equal(get(s, 'b1').seals.length, 1);
  // left out: the seal is gone and its text is nowhere in the source's block
  s = applyReview(S, [{ type: 'edit', blockId: 'b1', text: 'One participant will be away next week.' }]);
  assert.equal(get(s, 'b1').seals.length, 0);
  assert.ok(!JSON.stringify(s.items).includes('surgery'));
  // foreign or invented placeholders
  for (const text of ['x ⟦b2.1⟧ y', 'x ⟦s1⟧ y', 'x ⟦b1.9⟧', 'broken ⟦b1.1', '⟧']) assert.throws(() => applyReview(S, [{ type: 'edit', blockId: 'b1', text }]), err('unknown_placeholder'), text);
  // sealed content typed in the clear, in any block or in the topic
  for (const d of [
    { blockId: 'b1', text: "One participant is away because of a parent's surgery." },
    { blockId: 'b3', text: 'Someone is away Because of a  parent’s surgery next week.' },
    { blockId: 'b2', text: 'The model reaches 71.4% exact match.' },
    { blockId: 'b3', text: 'The venue is chosen by Sato.' },
    { blockId: 'b3', topic: 'Hana Sato' },
    { blockId: 'b3', text: 'Somebody holds a personal grant.' },
  ]) assert.throws(() => applyReview(S, [{ type: 'edit', ...d }]), err('exposes_sealed'), JSON.stringify(d));
  // ordinary words that also occur in sealed text are fine; so is content that has been unsealed on purpose
  applyReview(S, [{ type: 'edit', blockId: 'b3', text: 'A participant expects a higher price in dollars.' }]);
  applyReview(S, [{ type: 'unseal', sealId: 'b2.1' }, { type: 'edit', blockId: 'b3', text: 'About 71.4 percent was mentioned.' }]);
  // a paraphrase gets past the check; the flags still catch the cue
  s = applyReview(S, [{ type: 'edit', blockId: 'b1', text: "One participant is away: an operation, his father's." }]);
  assert.ok(codes(get(s, 'b1')).includes('personal-in-public'));
});

test('applyReview: Chinese text', () => {
  const zh = { meta: { lang: 'zh' }, speakers: ['陈美雅'], lines: [], items: [{ topic: '日程', kind: 'fact', text: '一位参会者下周请假，[room-only 1]。', provenance: [], names: [], sensitive: [{ placeholderText: '[room-only 1]', plaintext: '家里的事需要去医院' }] }, { topic: '预算', kind: 'idea', text: '[Person 1]负责报价。', provenance: [], sensitive: [], names: [{ token: '[Person 1]', realName: '陈美雅' }] }] };
  assert.throws(() => applyReview(zh, [{ type: 'edit', blockId: 'b2', text: '他家里的事需要去医院处理。' }]), err('exposes_sealed'));
  assert.throws(() => applyReview(zh, [{ type: 'edit', blockId: 'b1', text: '美雅下周请假。' }]), err('exposes_sealed'));
  assert.equal(get(applyReview(zh, [{ type: 'sealBlock', blockId: 'b2' }]), 'b2').topic, '会内事项');
});

test('applyReview: invalid input is refused with a code and the index, never with meeting text', () => {
  const cut = get(S, 'b1').text.indexOf('⟦') + 2;
  for (const [d, code] of [[null, 'bad_decision'], [{ type: 'x' }, 'unknown_type'], [{ type: 'unseal', sealId: 'b9.1' }, 'unknown_seal'], [{ type: 'drop', blockId: 'b9' }, 'unknown_block'], [{ type: 'seal', blockId: 'b1', start: 3, end: 3 }, 'bad_range'], [{ type: 'seal', blockId: 'b1', start: 0, end: 9999 }, 'bad_range'], [{ type: 'seal', blockId: 'b1', start: '0', end: 3 }, 'bad_range'], [{ type: 'seal', blockId: 'b1', start: 0, end: cut }, 'range_cuts_seal'], [{ type: 'seal', blockId: 'b1', start: 3, end: 4 }, 'nothing_to_seal'], [{ type: 'edit', blockId: 'b1', text: ' ' }, 'bad_text'], [{ type: 'edit', blockId: 'b1' }, 'bad_text'], [{ type: 'edit', blockId: 'b1', topic: 5 }, 'bad_topic']]) {
    assert.throws(() => applyReview(S, [{ type: 'drop', blockId: 'b3' }, d]), err(code, 1), code);
  }
  assert.throws(() => applyReview(S, 'x'), (e) => e.code === 'bad_decisions');
  assert.throws(() => applyReview({}, []), (e) => e.code === 'bad_source');
  try { applyReview(S, [{ type: 'edit', blockId: 'b3', text: 'surgery 71.4' }]); assert.fail(); } catch (e) { assert.ok(!/surgery|71/.test(e.message)); }
});

test('reviewParts gives the offsets a seal decision needs', () => {
  const t = get(S, 'b1').text;
  const parts = reviewParts(t);
  assert.deepEqual(parts.map((p) => p.sealId || p.text), ['One participant will be away next week ', 'b1.1', '.']);
  assert.ok(parts.every((p) => t.slice(p.start, p.end) === (p.sealId ? `⟦${p.sealId}⟧` : p.text)));
});

test('outsider and room views after decisions: only what was unsealed becomes public', async () => {
  const ember = await generateIdentity({ name: 'Ember' }), kofi = await generateIdentity({ name: 'k' }), org = await generateIdentity({ name: 'o' });
  const reviewed = applyReview(S, [{ type: 'unseal', sealId: 'b1.1' }, { type: 'sealBlock', blockId: 'b3' }]);
  const a = await resealFor(reviewed, { 'Kofi Okafor': publicIdentity(kofi) }, { signer: ember, organiser: publicIdentity(org) });
  const out = await openArtefact(a, null), room = await openArtefact(a, kofi);
  assert.equal(out.blocks[0].text, "One participant will be away next week because of a parent's surgery.");
  const pub = JSON.stringify(a);
  for (const x of ['71.4', 'Hana', 'personal grant', '8,600']) assert.ok(!pub.includes(x), x);
  assert.deepEqual(out.blocks.slice(1).map((b) => b.text), ['The model reaches [sealed] exact match.', '[sealed]', '[sealed] runs a blind subsample of 200 items; Kahneman helps.', '[sealed]']);
  assert.match(room.blocks.map((b) => b.text).join('\n'), /71\.4 percent[\s\S]*8,600[\s\S]*Hana Sato runs[\s\S]*900 dollars/);
  assert.deepEqual(room.attributions.map((x) => x.blockId), ['b1', 'b4']);
});

test('name filter: names the gate would miss (lower case, an e-mail address, a name that is a word), and whole prompts', () => {
  const lines = [{ speaker: 'Maya Chen', text: 'Kofi, will you ask her, Will?' }, { speaker: 'Kofi Okafor', text: 'Mail me at kofi@lab.org. thanks maya. I may be late in May.' }, { speaker: 'Will May', text: 'Will do. The will to finish is there.' }, { speaker: '陈美雅', text: '好。' }];
  const roster = lines.map((l, i) => ({ id: `spk${i + 1}`, name: l.speaker }));
  const { texts, outgoing } = nameFilter(lines, roster, { shared: ['Internal meeting'] });
  assert.match(texts[0], /^\[Speaker \d\], will you ask her, \[Speaker \d\]\?$/);
  assert.match(texts[1], /^Mail me at an email address\. thanks \[Speaker \d\]\. I may be late in May\.$/);
  assert.equal(texts[2], lines[2].text);
  assert.doesNotMatch(outgoing(`ATTENDEES: ${JSON.stringify(roster)} 美雅`), /Maya|Chen|Kofi|Okafor|Will May|美雅/);
});

test('alignment and accuracy passes see day-and-month dates; a rounded confidential gain is sealed; "I\'ll" is no name', async () => {
  const lines = [{ speaker: 'Maya Chen', text: "I'll send the report, it is due by January 15." }, { speaker: 'Kofi Okafor', text: 'This is unpublished: a gain of about twelve and a half points.' }, { speaker: 'Maya Chen', text: "A bias explains a little, but not twelve points, I'll check." }];
  const sent = [];
  const llm = createScriptedLLM((m, o, i) => { sent.push(m.map((x) => x.content)); return defaultMockHandler(m, o, i); });
  const { source, items } = await processTranscript({ lines, title: 'x', date: '2026-12-15', lang: 'en', llm, review: true });
  const passes = sent.filter(([s]) => /You audit meeting minutes|You prepare sealed/.test(s));
  assert.deepEqual([/You prepare sealed/, /You audit/].map((re) => passes.some(([s]) => re.test(s))), [true, true]);
  for (const [, u] of passes) assert.match(u, /S1: I will send the report, it is due by January 15\./);
  assert.doesNotMatch(items.map((it) => it.text).join('\n'), /twelve/);
  assert.ok(!source.privateNames.some((n) => /^I/.test(n)));
});

test('no message to the model carries a speaker name, whatever the title says', async () => {
  const lines = [{ speaker: 'Maya Chen', text: 'Kofi, can you send the venue quote to kofi@lab.org by Friday?' }, { speaker: 'Kofi Okafor', text: 'Yes Maya, the quote came in at 6,800 dollars and I will send it on Friday.' }, { speaker: 'Maya Chen', text: 'Good, then we decide on the venue next week.' }];
  const sent = [];
  const llm = createScriptedLLM((m, o, i) => { sent.push(m.map((x) => x.content).join('\n')); return defaultMockHandler(m, o, i); });
  const { source } = await processTranscript({ lines, title: 'Kofi and Maya 1:1', date: '2026-12-15', lang: 'en', llm, review: true });
  assert.ok(sent.length >= 4 && sent.some((s) => /ATTENDEES:/.test(s)) && sent.some((s) => /You audit meeting minutes/.test(s)));
  for (const s of sent) assert.doesNotMatch(s, /\b(?:kofi|maya|okafor|chen)\b/i);
  for (const it of source.items) assert.doesNotMatch(`${it.topic} ${it.text}`, /\b(?:kofi|maya|okafor|chen)\b/i);
});
