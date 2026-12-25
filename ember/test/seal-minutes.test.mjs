// Ember Seal · minutes written from evidence: each step with a mock model, including malformed answers and invented quotes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScriptedLLM, defaultMockHandler } from '../core/mock-llm.mjs';
import { findQuote, verifiedQuotes, readItem, checkBatch, settle, followUp, dedupe, laterLines, writeMinutes, ROUNDS } from '../seal/minutes.mjs';
import { processTranscript, tellingSpans, WITHHELD } from '../seal/from-transcript.mjs';
import { buildReview } from '../seal/review.mjs';

const L = [
  { who: '[Speaker 1]', text: 'The drift is fouling, I am fairly sure.' },
  { who: '[Speaker 2]', text: 'No, the housings were clean. It starts when the battery is low.' },
  { who: '[Speaker 1]', text: 'Okay, then it is the batteries. I take that back.' },
  { who: '[Speaker 2]', text: 'Maybe we spend the travel money first?' },
  { who: '[Speaker 1]', text: 'To sum up, the travel money comes first.' },
];
const lines = () => L.map((l) => ({ ...l }));
const item = (o) => ({ topic: 'T', kind: 'fact', text: 'x', lines: [0], quotes: [], room: '', fixes: 0, unchecked: false, ...o });
const stage = (m) => { const s = m.at(-1).content.split('=== YOUR TASK ===\n')[1] || ''; return /^You write the minutes/.test(s) ? 'write' : /^You check that the minutes/.test(s) ? 'complete' : /^You are the strictest/.test(s) ? 'check' : /^You get the numbered transcript LINES/.test(s) ? 'later' : /^A colleague missed/.test(s) ? 'notes' : /^You audit/.test(s) ? 'audit' : /^The minutes of this meeting/.test(s) ? 'private' : /^You get numbered SENTENCES/.test(m[0].content) ? 'names' : 'other'; };
const mock = (h) => { const calls = []; const llm = createScriptedLLM((m, o, i) => { const k = stage(m); calls.push([k, m.at(-1).content]); const r = h[k]?.(m.at(-1).content, m); return r === undefined ? (k === 'other' ? defaultMockHandler(m, o, i) : 'not json') : r; }); return { llm, calls }; };
const sentences = (u) => u.split('SENTENCES:\n')[1].split('\n\n')[0].split('\n');
const allOk = (u) => ({ checks: sentences(u).map((s, i) => ({ i: i + 1, q: ['then it is the batteries'], ok: true, k: 'fact', l: [3] })) });

test('quotes are verified in code: punctuation and case aside, invented or trivial ones count for nothing', () => {
  assert.equal(findQuote('THE housings were clean', lines()), 1);
  assert.equal(findQuote('the housings were dirty', lines()), -1);
  assert.equal(findQuote('the', lines()), -1);
  assert.equal(findQuote('先不承诺', [{ text: '我去问问，先不承诺。' }]), 0);
  assert.deepEqual(verifiedQuotes(['made up by the model', 'I take that back', null, 7], lines()), { quotes: ['I take that back'], lines: [2] });
  assert.deepEqual(verifiedQuotes(undefined, lines()), { quotes: [], lines: [] });
});

test('readItem: malformed items are refused, line numbers are bounded, no evidence means no item', () => {
  assert.equal(readItem(null, lines()), null);
  assert.equal(readItem({ t: 'A sentence without any evidence.' }, lines()), null);
  assert.equal(readItem({ t: 'A sentence with an invented quote.', q: ['nobody said this at all'] }, lines()), null);
  const x = readItem({ k: 'decided', t: 'Action: go.', l: ['L2', 99, -1, 'x'], q: 'I take that back', room: 'whatever' }, lines());
  assert.deepEqual([x.kind, x.lines, x.room], ['decision', [1, 2], '']);
  assert.equal(readItem({ k: 'task', t: 'Action: 五月发账单', l: [1] }, lines()).text, '五月发账单');
});

test('check: a verdict backed by an invented quote is no verdict; a repaired sentence is checked again', async () => {
  const bad = mock({ check: () => ({ checks: [{ i: 1, q: ['words nobody said here'], ok: true, k: 'fact' }, { i: 9, ok: true }] }) });
  assert.deepEqual(await checkBatch(bad.llm, lines(), [item({ text: 'The drift is fouling.' })], 'en'), [null]);

  const { llm, calls } = mock({ check: (u) => (/drift is fouling/.test(sentences(u)[0])
    ? { checks: [{ i: 1, q: ['I take that back'], why: 'withdrawn', ok: false, k: 'fact', t: 'The drift comes from the batteries.', l: [3] }] } : allOk(u)) });
  const x = item({ text: 'The drift is fouling.' });
  const r = await settle(llm, lines(), [x], 'en');
  assert.equal(x.text, 'The drift comes from the batteries.');
  assert.ok(r.passed.has(x) && x.fixes === 1 && x.lines.includes(2));
  assert.equal(calls.length, 2, 'the repaired sentence went through a second check');
});

test('check: never confirmed → dropped after the last round; model unreachable → kept but marked', async () => {
  const no = mock({ check: () => ({ checks: 'nonsense' }) });
  const r = await settle(no.llm, lines(), [item({ text: 'Something doubtful.' })], 'en');
  assert.equal(r.passed.size, 0); assert.equal(r.dropped.length, 1); assert.equal(no.calls.length, ROUNDS);
  const nothing = mock({ check: () => ({ checks: [{ i: 1, q: ['I take that back'], ok: false, t: '' }] }) });
  assert.equal((await settle(nothing.llm, lines(), [item({ text: 'Not worth repairing.' })], 'en')).dropped.length, 1);
  const x = item({ text: 'Could not be checked.' });
  const down = await settle({ chat: async () => { throw new Error('HTTP 500'); } }, lines(), [x], 'en');
  assert.ok(down.passed.has(x) && x.unchecked);
});

test('followUp: a view settled later becomes a decision only with a real quote from a later line', async () => {
  const mk = () => item({ kind: 'idea', text: 'One view was to spend the travel money first.', lines: [3] });
  assert.deepEqual(laterLines(mk(), lines()), [4]);
  const run = async (row) => { const x = mk(); await followUp(mock({ later: () => ({ views: [row] }) }).llm, lines(), [x], 'en'); return x; };
  const good = await run({ i: 1, state: 'settled', q: ['the travel money comes first'], t: 'It was decided that the travel money comes first.' });
  assert.deepEqual([good.kind, good.lines], ['decision', [3, 4]]);
  for (const row of [{ i: 1, state: 'settled', q: ['everybody agreed on travel'], t: 'It was decided.' }, { i: 1, state: 'settled', q: ['Maybe we spend the travel money first'], t: 'It was decided so.' }, { i: 1, state: 'same' }, { i: 5, state: 'settled' }, null])
    assert.equal((await run(row)).kind, 'idea');
  const x = mk(); await followUp(mock({}).llm, lines(), [x], 'en'); assert.equal(x.kind, 'idea'); // not JSON
});

test('dedupe drops a sentence that another one contains, but not when a number or the lines differ', () => {
  const a = item({ kind: 'decision', text: 'A blind annotation of 200 items will be run.', lines: [1] });
  const b = item({ kind: 'decision', text: 'A blind annotation of 200 items will be run before publication, due January 15.', lines: [1, 2] });
  assert.deepEqual(dedupe([a, b]), [b]);
  assert.equal(dedupe([item({ ...a, text: 'A blind annotation of 300 items will be run.' }), b]).length, 2);
  assert.equal(dedupe([item({ ...a, lines: [4] }), b]).length, 2);
});

test('writeMinutes: missing points are added and checked, unusable output throws (the caller falls back to the gate)', async () => {
  const { llm } = mock({
    write: () => ({ sections: [{ topic: 'Drift', items: [{ k: 'fact', t: 'The drift comes from the batteries.', l: [3], q: ['then it is the batteries'] }, { t: 'No evidence here.' }, 'junk'] }] }),
    complete: () => ({ points: [{ p: 'x', l: [1], item: 1 }, { p: 'money', l: [5], item: 0, topic: 'Budget', k: 'decided', t: 'The travel money comes first.', q: ['the travel money comes first'] }, { item: 0, t: 'Invented point.', l: [2], q: ['never said by anyone'] }] }),
    check: allOk,
  });
  const r = await writeMinutes(llm, lines(), { lang: 'en' });
  assert.deepEqual(r.items.map((x) => x.text), ['The drift comes from the batteries.', 'The travel money comes first.']);
  await assert.rejects(writeMinutes(mock({}).llm, lines()));
  await assert.rejects(writeMinutes(mock({ write: () => ({ sections: [{ items: [{ t: 'Nothing real.', q: ['nothing real'] }] }] }) }).llm, lines()));
});

const MEETING = [
  ['Kofi Okafor', 'I will be out next week because of my dad\'s surgery.'], ['Maya Chen', 'Take the time you need.'],
  ['Hana Sato', 'This is unpublished, please keep it inside the group: the model reaches 71.4 percent at the Willowbank site.'],
  ['Maya Chen', 'We submit on the third of March.'], ['Hana Sato', 'Could we say the seventeenth?'], ['Maya Chen', 'Fine, the seventeenth of March then.'],
].map(([speaker, text]) => ({ speaker, text }));
const pipeline = (over = {}) => mock({
  write: () => ({ sections: [
    { topic: 'Absence', items: [{ k: 'fact', t: "[Speaker 1] will be out next week because of a father's surgery.", l: [1], q: ['I will be out next week'], room: 'personal' }] },
    { topic: 'Result at Willowbank', items: [{ k: 'fact', t: 'The model reaches 71.4 percent at the Willowbank site.', l: [3], q: ['the model reaches 71.4 percent'], room: 'unpublished' }, { k: 'view', t: 'One view was to visit the Willowbank site and to double-check the 71.4 percent.', l: [3], q: ['keep it inside the group'] }] },
    { topic: 'Submission', items: [{ k: 'decided', t: 'The submission date is 3 March.', l: [4], q: ['We submit on the third of March'] }] }] }),
  complete: () => ({ points: [], twice: [] }),
  // the repaired text carries a real name on purpose: every privacy step has to run after the last rewrite
  check: (u) => ({ checks: sentences(u).map((s, i) => (/3 March/.test(s) ? { i: i + 1, q: ['the seventeenth of March then'], ok: false, k: 'decided', t: 'Hana Sato moved the submission to the seventeenth of March.', l: [6] } : { i: i + 1, q: ['seventeenth of March'], ok: true, k: 'decided', l: [6] })) }),
  ...over,
});
const run = (llm) => processTranscript({ lines: MEETING, title: 'x', date: '2026-12-15', lang: 'en', llm, review: true });

test('processTranscript: repaired text is de-named and sealed after the last rewrite; the final position wins', async () => {
  const { llm, calls } = pipeline();
  const { items, minutesText, source } = await run(llm);
  for (const [, u] of calls) assert.ok(!/Kofi|Okafor|Hana|Sato|Maya|Chen/.test(u), 'no speaker name reaches the model');
  assert.ok(!/Hana|Sato|Kofi|surgery|71|Willowbank|\[Speaker/.test(minutesText), minutesText);
  assert.match(minutesText, /\[decision\] A participant moved the submission to the seventeenth of March/);
  assert.deepEqual(items.filter((i) => i.text === WITHHELD).map((i) => i.topic), ['Room-only', 'Room-only']);
  assert.ok(items.every((i) => !('lines' in i) && !('gateText' in i)), 'items keep their public shape');
  const block = buildReview(source).blocks.find((b) => /seventeenth/.test(b.text));
  assert.ok(block.evidence.some((e) => /seventeenth of March then/.test(e.text)));
  assert.equal(source.method, 'evidence');
});

test('processTranscript: malformed writer output falls back to the gate; still no name in public', async () => {
  for (const write of [() => 'no json', () => ({ sections: 5 }), () => ({ sections: [{ topic: 'x', items: [{ k: 'fact', t: 'An invented claim.', q: ['nobody ever said this'] }] }] })]) {
    const { source, items, minutesText } = await run(pipeline({ write }).llm);
    assert.equal(source.method, 'gate');
    assert.ok(items.length && !/invented claim|Hana|Kofi|71\.4|surgery/.test(minutesText), minutesText);
  }
});

test('tellingSpans: places and figures known only from sealed lines, not ordinary words', () => {
  assert.deepEqual(tellingSpans('如果要关闭柳荫路点，请提前通知', new Set(['柳荫', '荫路'])), ['柳荫路']);
  assert.deepEqual(tellingSpans('We visit Willowbank on day 3', new Set(['willowbank', 'visit', '3'])), ['Willowbank']);
  assert.deepEqual(tellingSpans('anything', new Set()), []);
});

test('review: a Chinese nickname in public text is flagged as a possible name', () => {
  const src = { meta: { lang: 'zh', title: '会' }, speakers: ['谢安然'], lines: [{ speaker: '谢安然', text: '我倾向留小周。' }], items: [{ topic: '实习生', kind: 'idea', text: '一种意见倾向留小周。', sensitive: [], names: [] }, { topic: '周会', kind: 'fact', text: '小组周会改到周五，从小学开始。', sensitive: [], names: [] }] };
  const b = buildReview(src).blocks;
  assert.ok(b[0].flags.some((f) => f.code === 'possible-name' && /小周/.test(f.detail)));
  assert.ok(!b[1].flags.some((f) => f.code === 'possible-name'));
});
