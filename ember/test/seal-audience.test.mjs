// Ember Seal · one recording, two audiences: where it changes, and what each side may know.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sentencesOf, findCuts, suggestCuts, partsOf, cleanCuts, splitByAudience, titleTells } from '../seal/audience.mjs';
import { suggestSplits } from '../seal/from-transcript.mjs';
import { parseTranscriptFile } from '../seal/transcript.mjs';
import { SPLITS } from '../seal/eval/audience/cases.mjs';
import { judge, traces } from '../seal/eval/audience/check.mjs';

const linesOf = (id) => parseTranscriptFile(SPLITS.find((c) => c.id === id).text).lines;
test('audience: the eight meetings, by the rules alone; the larger meeting keeps its own matters and none of the smaller one', () => {
  for (const c of SPLITS) {
    const S = sentencesOf(parseTranscriptFile(c.text).lines), r = findCuts(S), j = judge(c, S, r.cuts);
    assert.deepEqual([j.misses, j.falseAlarms], [0, 0], `${c.id} ${j.notes}`);
    if (!r.cuts.length) continue;
    const t = traces(c, S, r.cuts, r.mentions); assert.deepEqual([t.traces, t.lost], [[], []], c.id);
    const small = partsOf(S, r.cuts, r).find((p) => p.level > 0);
    assert.deepEqual(small.speakers.filter((x) => !c.expect.small.includes(x) && x !== 'Dana Fox'), [], `${c.id}: who said goodbye is not in the smaller meeting`);
  }
});
test('audience: a cut inside a turn keeps the first half; the request, the goodbyes and the announcement are in neither', () => {
  const lines = [['Ann', 'The fence is painted. We order more paint.'], ['Bob', 'I will order it on Friday.'], ['Cleo', 'Good. You two stay on afterwards, please.'], ['Ann', 'The gate is still broken.'],
    ['Cleo', 'Ann, please repair it. That is all for the garden, everyone else can go now. Bob, about the money.'], ['Ann', 'Bye!'], ['Bob', 'We are short of nine hundred.'], ['Cleo', 'Then we sell the mower.'], ['Bob', 'I will put it online tonight.']].map(([speaker, text]) => ({ speaker, text }));
  const S = sentencesOf(lines), { cuts, mentions } = findCuts(S), [a, b] = partsOf(S, cuts, { mentions });
  assert.equal(cuts.length, 1);
  assert.equal(a.lines.at(-1).text, 'Ann, please repair it.');
  assert.ok(!/stay on|money|mower|nine hundred|everyone else/.test(JSON.stringify(a.lines)), JSON.stringify(a.lines)); assert.equal(a.left, 1);
  assert.ok(!/Bye|fence|everyone/.test(JSON.stringify(b.lines))); assert.ok(!b.speakers.includes('Ann')); assert.deepEqual([a.level, b.level], [0, 1]);
});
test('audience: a participant list is exact; bad input is refused', () => {
  const [a, b] = splitByAudience(linesOf('zh-silent-gap'), [{ present: ['孟晓', '祁阳', '白露', '冯丽', '许静'] }, { time: 300, present: ['孟晓', '白露'] }]);
  assert.ok(!/涨价|学费/.test(JSON.stringify(a.lines))); assert.match(b.lines[0].text, /^涨价/); assert.deepEqual([a.present.length, b.present], [5, ['孟晓', '白露']]);
  const [s, l] = splitByAudience(linesOf('en-start-small'), [{ present: ['Helen Voss', 'Amir Tehrani'] }, { at: 6, present: ['Helen Voss', 'Amir Tehrani', 'Gwen Parry', 'Tom Leary'] }]);
  assert.deepEqual([s.level, l.level], [1, 0]); assert.ok(!/before you joined|let everyone in/.test(JSON.stringify(l.lines)));
  for (const bad of [[], 'x', [{ present: 'Ann' }], [{ present: [] }, { at: 0, present: [] }], [{ present: [] }, { time: 1e6, present: [] }], [{ present: [] }, { present: [] }]]) assert.throws(() => splitByAudience(linesOf('zh-silent-gap'), bad), { code: 'bad_audience' });
  for (const bad of ['x', [{ at: 0, to: 2 }], [{ at: 5, to: 3 }], [{ at: 5, to: 99 }], [{ at: 5, to: 8 }, { at: 7, to: 9 }], [{ at: 1.5 }]]) assert.throws(() => cleanCuts(20, bad), { code: 'bad_cut' });
});
test('audience: the model reads masked names, must quote, and cannot overrule what was said and seen; without it the rules stand', async () => {
  const lines = linesOf('zh-indirect'), S = sentencesOf(lines), from = S.findIndex((s) => s.text.startsWith('没别的事') || s.text.includes('先忙去吧'));
  const llm = (answer, seen = []) => ({ chat: async (m) => { seen.push(m[1].content); return { text: JSON.stringify(answer), usage: {} }; } });
  const seen = [], r = await suggestSplits({ lines, llm: llm({ changes: [], about: [] }, seen) });
  assert.ok(!/曹雪|梁伟/.test(seen[0]), 'names are masked'); assert.equal(r.by, 'model'); assert.equal(r.cuts.length, 1, 'said, and people went silent: asked anyway');
  assert.equal((await suggestSplits({ lines: linesOf('en-break'), llm: llm({ changes: [{ from: 3, to: 6, who: 'leave', q: 'these words are nowhere' }] }) })).cuts.length, 0, 'an invented quote counts for nothing');
  assert.equal((await suggestCuts(async () => { throw new Error('down'); }, lines)).by, 'rules');
  assert.equal(r.cuts[0].at, from);
});
test('audience: a title that gives the other meeting away', () => {
  assert.deepEqual(titleTells('Garden and mower sale', [{ text: 'The garden fence' }], [{ text: 'We sell the mower' }]), ['mower']);
  assert.ok(titleTells('月会与裁撤方案', [{ text: '十一月月会回款' }], [{ text: '裁撤的方案' }]).includes('裁撤'));
});
