// Ember Seal · what real meetings taught: length, shared prompts, second readers, absent people, readable seals.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScriptedLLM } from '../core/mock-llm.mjs';
import { plan, wordsIn, writeMinutes, dropTwins } from '../seal/minutes.mjs';
import { processTranscript, splitLong, wordsForMasks, namesInText, WITHHELD } from '../seal/from-transcript.mjs';
import { readableSeals, confidentialLines, secretTopics, confidentialFigures, hasPersonalCue, personalCueIn, SECRET_TOPICS } from '../seal/sensitive.mjs';
import { buildReview } from '../seal/review.mjs';
import { tidy, fromTextGrid } from '../seal/eval/real.mjs';

const task = (m) => m.at(-1).content.split('=== YOUR TASK ===\n')[1] || '';
const stage = (m) => [['write', /^You write/], ['complete', /^You check that/], ['check', /^You are the strictest/], ['later', /^You get the numbered/], ['notes', /^A colleague missed/], ['audit', /^You audit/], ['private', /^The minutes of this/]].find(([, re]) => re.test(task(m)))?.[0] || (/^You get numbered SENTENCES/.test(m[0].content) ? 'names' : /red-team/i.test(m[0].content) ? 'attack' : 'other');
const mock = (h) => { const calls = []; return { calls, llm: createScriptedLLM((m) => { const k = stage(m); calls.push([k, m]); const r = h[k]?.(m.at(-1).content); return r ?? (k === 'attack' ? { results: [] } : {}); }) }; };
const sentences = (u) => u.split('SENTENCES:\n')[1].split('\n\n')[0].split('\n');

test('length follows what was said, not the number of turns', () => {
  const short = Array.from({ length: 56 }, () => ({ who: 'A', text: 'We take the second option because it is cheaper.' }));
  assert.deepEqual([plan(short).long, plan(short).items], [false, 20]);
  const hour = Array.from({ length: 1100 }, () => ({ who: 'A', text: 'so I think that we should look at it once more yeah' }));
  assert.ok(plan(hour).long && plan(hour).items >= 28 && plan(hour).items <= 40, String(plan(hour).items));
  const speeches = Array.from({ length: 12 }, () => ({ who: 'A', text: '我们要把安全工作落实到每一个人。'.repeat(60) }));
  assert.ok(plan(speeches).long && plan(speeches).items >= 20, 'few long turns are a long meeting too');
  assert.equal(wordsIn([{ text: '安全第一 OK' }]), 4 * 0.6 + 1);
});

test('every accuracy call starts with the same transcript, and the notes are written without sight of the draft', async () => {
  const L = [{ who: '[Speaker 1]', text: 'Shall we order three loggers?' }, { who: '[Speaker 2]', text: 'Fine, let us order three loggers.' }];
  const { llm, calls } = mock({
    write: () => ({ sections: [{ topic: 'Loggers', items: [{ k: 'open', t: 'It was asked whether three loggers should be ordered.', l: [1], q: ['order three loggers'] }] }] }),
    notes: () => ({ notes: [{ m: 'How many loggers?', end: 'Three will be ordered.', s: 'decided', l: [2] }] }),
    complete: (u) => { assert.match(u, /NOTES:\n- How many loggers\? → \[decided\] Three will be ordered\./); return { points: [], twice: [], doubt: [{ i: 1, why: 'it was agreed' }] }; },
    check: (u) => ({ checks: sentences(u).map((s, i) => (/OBJECTION: it was agreed/.test(s) ? { i: i + 1, q: ['Fine, let us order three loggers'], ok: false, why: 'accepted', k: 'decided', t: 'Three loggers will be ordered.', l: [2] } : { i: i + 1, q: ['order three loggers'], ok: true, k: /will be ordered/.test(s) ? 'decided' : 'open', l: [1] })) }),
  });
  const { items } = await writeMinutes(llm, L, { lang: 'en' });
  assert.deepEqual(items.map((x) => [x.kind, x.text]), [['decision', 'Three loggers will be ordered.']]);
  const heads = new Set(calls.map(([, m]) => m[0].content + m[1].content.split('=== YOUR TASK ===')[0]));
  assert.equal(heads.size, 1);
  assert.ok(!/ITEMS|It was asked/.test(calls.find(([k]) => k === 'notes')[1].at(-1).content));
});

test('an objection the checker rejects changes nothing; a second reader can object too', async () => {
  const L = [{ who: 'A', text: 'The survey closes on Friday the ninth.' }];
  const { llm } = mock({ write: () => ({ sections: [{ topic: 'Survey', items: [{ k: 'fact', t: 'The survey closes on Friday the ninth.', l: [1], q: ['closes on Friday'] }] }] }), check: (u) => ({ checks: sentences(u).map((_, i) => ({ i: i + 1, q: ['closes on Friday the ninth'], ok: true, k: 'fact', l: [1] })) }) });
  let seen = 0;
  const { items } = await writeMinutes(llm, L, { audit: async (ls, xs) => { seen = xs.length; return [[xs[0], 'it closes on Monday']]; } });
  assert.equal(seen, 1);
  assert.deepEqual(items.map((x) => [x.text, x.fixes, 'objection' in x]), [['The survey closes on Friday the ninth.', 0, false]]);
});

test('said twice: a pair goes only when the words and the numbers agree, and never a task for a fact', async () => {
  const it = (kind, text) => ({ kind, text, room: '', topic: 'T', lines: [0] });
  const xs = [it('decision', 'The curve is kept and the wheel is dropped from the design.'), it('decision', 'The curve is kept in the design.'), it('todo', 'Action: print the curve design.'), it('fact', 'The wheel costs 4 points.'), it('fact', 'The wheel costs 6 points.'), it('fact', 'Lunch is at noon.')];
  const run = (pairs) => dropTwins(createScriptedLLM(() => ({ pairs })), xs);
  assert.deepEqual((await run([{ keep: 1, drop: 2 }, { keep: 1, drop: 3 }, { keep: 4, drop: 5 }, { keep: 6, drop: 1 }, { keep: 9, drop: 1 }, null])).map((x) => xs.indexOf(x) + 1), [1, 3, 4, 5, 6]);
  assert.equal((await run('junk')).length, 6);
});

test('a long speech is split at sentence ends; nothing is lost', () => {
  const zh = '第一条是登记。'.repeat(60), en = 'We keep the old plan. '.repeat(80);
  for (const [t, max] of [[zh, 160], [en, 600], ['没有标点'.repeat(100) + '，' + '后面'.repeat(80), 200], ['word '.repeat(400), 601]]) {
    const p = splitLong(t);
    assert.ok(p.length > 1 && p.every((x) => x.length <= max), p.map((x) => x.length).join());
    assert.equal(p.join('').replace(/\s/g, ''), t.replace(/\s/g, ''));
  }
  assert.deepEqual(splitLong('Short line.'), ['Short line.']);
});

test('mask tokens become words', () => {
  assert.equal(wordsForMasks('海报由一位[某职务]画，横幅由另一位[某职务]找人画'), '海报由一位参会者画，横幅由另一位参会者找人画');
  assert.equal(wordsForMasks('[某职务]会联系[某机构]，费用[某数值]'), '有人会联系某机构，费用[某数值]');
});

test('seals leave readable sentences: figures in place, clauses whole, otherwise the sentence', () => {
  const cut = (t, points, phrases) => { const r = readableSeals(t, points, phrases); return r.whole ? '▇' : r.spans.reduce((s, x) => s.replace(x, '▇'), t); };
  assert.equal(cut('The rate fell to 41 percent in May.', ['41 percent'], []), 'The rate fell to ▇ in May.');
  assert.equal(cut('One participant will be away next week because of a knee operation.', [], ['knee operation']), 'One participant will be away next week ▇.');
  assert.equal(cut('Another view disagrees that long shifts cause accidents.', [], ['accidents']), '▇');
  assert.equal(cut('有人不认为加班导致离职。', [], ['离职']), '▇');
  assert.equal(cut('周五交初稿，有人要陪家人看病，周一再合并。', [], ['看病']), '周五交初稿，▇，周一再合并。');
  assert.equal(cut('会议改到周四。有人担心加班导致离职。', [], ['离职']), '会议改到周四。▇');
  assert.equal(cut('The date stands. It was said that the reason is a divorce.', [], ['divorce']), 'The date stands. ▇');
});

test('"this number stays here" covers the number; "this stays here" covers the matter', () => {
  const fig = [{ speaker: 'A', text: '这个数字先不要外传：退货率是百分之十二。' }, { speaker: 'A', text: '原因等仓库的数据再说。' }];
  assert.deepEqual([...confidentialLines(fig).values()], ['figure']);
  assert.deepEqual(secretTopics(fig), []);
  const all = [{ speaker: 'A', text: 'This is confidential, it does not leave this call: we talk to two investors.' }, { speaker: 'B', text: 'Understood.' }];
  assert.deepEqual([...confidentialLines(all).values()], ['all']);
  assert.ok(secretTopics(all).some((re) => re.test('If an investor signs, the post can be filled.')));
  assert.deepEqual(confidentialLines([{ speaker: 'A', text: 'We close at six.' }]).size, 0);
});

const T = [
  ['Ana Lopez', 'Please do not share this number: the return rate is 12.4 percent.'], ['Ana Lopez', 'We do not know the reason yet, we wait for the warehouse data.'],
  ['Ben Okoro', 'Gregor promised the warehouse data for Monday, and the LCD touch panel arrives then.'], ['Ana Lopez', 'Oops. Good.'],
].map(([speaker, text]) => ({ speaker, text }));
test('bridge: only the figure is sealed, absent people are not named, technical words stay', async () => {
  const { llm } = mock({
    write: () => ({ sections: [{ topic: 'Returns', items: [
      { k: 'fact', t: 'The return rate is 12.4 percent.', l: [1], q: ['the return rate is 12.4 percent'], room: '' },
      { k: 'open', t: 'The reason for the return rate is not known; the group waits for the warehouse data.', l: [2], q: ['we wait for the warehouse data'], room: 'unpublished' },
      { k: 'task', t: 'Gregor will send the warehouse data on Monday, and the LCD touch panel arrives then.', l: [3], q: ['Gregor promised the warehouse data'], room: '' }] }] }),
    check: (u) => ({ checks: sentences(u).map((_, i) => ({ i: i + 1, q: ['the warehouse data'], ok: true, k: 'fact', l: [3] })) }),
    names: (u) => { assert.match(u, /Gregor/); return { names: [{ n: 'Gregor', public: false }, { n: 'Nobody Mentioned', public: false }] }; },
  });
  const { minutesText, source, items } = await processTranscript({ lines: T, title: 'x', date: '2026-12-15', lang: 'en', llm, review: true });
  assert.match(minutesText, /The return rate is \[sealed\]\./);
  assert.match(minutesText, /the group waits for the warehouse data/);
  assert.match(minutesText, /Someone will send the warehouse data on Monday, and the LCD touch panel arrives then/);
  assert.ok(!/Gregor|12\.4|a participant touch/.test(minutesText), minutesText);
  assert.ok(items.every((i) => i.text !== WITHHELD));
  assert.ok(!buildReview(source).blocks.some((b) => b.flags.some((f) => f.code === 'name-in-public')));
  assert.deepEqual(confidentialFigures(T), ['12.4']);
});

test('bridge: a Chinese name inside a sentence is replaced although nothing separates it from its neighbours', async () => {
  const text = '分级管理的负责人是贺一鸣，资料在他那里。';
  const { llm } = mock({ write: () => ({ sections: [{ topic: '管理', items: [{ k: 'fact', t: '分级管理的负责人是贺一鸣。', l: [1], q: ['负责人是贺一鸣'] }] }] }), check: (u) => ({ checks: sentences(u).map((_, i) => ({ i: i + 1, q: ['负责人是贺一鸣'], ok: true, k: 'fact', l: [1] })) }), names: () => ({ names: [{ n: '贺一鸣', public: false }] }) });
  const { minutesText } = await processTranscript({ lines: [{ speaker: '周远', text }, { speaker: '林岚', text: '好的。' }], title: '会', date: '2026-12-15', lang: 'zh', llm });
  assert.match(minutesText, /负责人是某人。/);
});

test('names: public figures and invented answers are ignored; no list is an error, not an empty one', async () => {
  const ask = (r) => namesInText(mock({ names: () => r }).llm, ['小周 will plot the Kahneman data; the Chair agrees.']);
  assert.deepEqual(await ask({ names: [{ n: '小周', public: false }, { n: 'Kahneman', public: true }, { n: 'Not There' }, { n: 'a participant' }, null] }), ['小周']);
  await assert.rejects(ask({}));
});

test('cues: a hospital as a customer is not a health matter; a round that closes is about investors', () => {
  assert.ok(!hasPersonalCue('The hospital group wants a report; three hospitals joined.') && hasPersonalCue('She is in hospital until Friday.'));
  assert.ok(!hasPersonalCue('要教育儿童不玩火') && hasPersonalCue('他下周休育儿假'));
  assert.ok(SECRET_TOPICS.some((re) => re.test('The post is filled once the round closes.')) && !SECRET_TOPICS.some((re) => re.test('The door closes at six after the last round.')));
});

test('cues follow the meeting: where clinics are customers, only a stay in one is personal', () => {
  const cue = personalCueIn([{ text: 'Three clinics asked for it, and one hospital group.' }]);
  assert.deepEqual(['Each case is an angry clinic.', 'The first contract is for one hospital.', 'She is in hospital.', 'He goes to the clinic on Friday.', 'She had surgery.'].map(cue), [false, false, true, true, true]);
  assert.ok(personalCueIn([{ text: 'I have to go.' }])('An angry clinic.'));
});

test('bridge: a famous surname on its own stays; a neutral word of the writer does not become a secret', async () => {
  const lines = [['Ana Lopez', 'I will be away in June for my knee surgery.'], ['Ben Okoro', 'We read Kahneman next week.'], ['Ana Lopez', 'I can write the June column anyway.']].map(([speaker, text]) => ({ speaker, text }));
  const { llm } = mock({ write: () => ({ sections: [{ topic: 'Plans', items: [
    { k: 'fact', t: 'One member will be away in June for knee surgery.', l: [1], q: ['away in June for my knee surgery'], room: 'personal' },
    { k: 'decided', t: 'The reading for next week is the Kahneman paper.', l: [2], q: ['We read Kahneman next week'] },
    { k: 'task', t: 'The June column will be written by one member of the group.', l: [3], q: ['I can write the June column'] }] }] }),
  check: (u) => ({ checks: sentences(u).map((_, i) => ({ i: i + 1, q: ['We read Kahneman next week'], ok: true, k: 'fact', l: [2] })) }), names: () => ({ names: [{ n: 'Kahneman', public: false }] }) });
  const { minutesText } = await processTranscript({ lines, title: 'm', date: '2026-12-15', lang: 'en', llm });
  assert.match(minutesText, /the Kahneman paper/);
  assert.match(minutesText, /The June column will be written by one member of the group/);
  assert.ok(!/surgery|away/.test(minutesText));
});

test('bridge: "personal" without a personal word needs two votes', async () => {
  const lines = [['Ana Lopez', 'We need mousetraps in the store, can I ask for that here?'], ['Ben Okoro', 'Tell me after the meeting, in private.']].map(([speaker, text]) => ({ speaker, text }));
  const run = async (priv) => (await processTranscript({ lines, title: 'm', date: '2026-12-15', lang: 'en', llm: mock({ write: () => ({ sections: [{ topic: 'Store', items: [{ k: 'task', t: 'Mousetraps are needed in the store.', l: [1], q: ['We need mousetraps'], room: 'personal' }] }] }), check: (u) => ({ checks: sentences(u).map((_, i) => ({ i: i + 1, q: ['We need mousetraps'], ok: true, k: 'task', l: [1] })) }), private: priv }).llm })).minutesText;
  assert.match(await run(() => ({ spans: [], omitted: [] })), /Mousetraps are needed/);
  assert.ok(!/Mousetraps/.test(await run(() => ({ spans: [{ i: 1, whole: true, category: 'personal' }], omitted: [] }))));
  assert.ok(!/Mousetraps/.test(await run(() => { throw new Error('down'); })), 'no second reader: sealed');
});

test('review: money from investors, dismissals and the like are pointed out when they are public', () => {
  const src = (text) => ({ meta: { lang: 'en', title: 'm' }, speakers: ['A'], lines: [{ speaker: 'A', text }], items: [{ topic: 'Plans', kind: 'fact', text, sensitive: [], names: [] }] });
  const has = (t) => buildReview(src(t)).blocks[0].flags.some((f) => f.code === 'sensitive-topic');
  assert.ok(has('The post can be filled if one of the investors signs.'));
  assert.ok(!has('The survey can be sent if one of the schools agrees.'));
});

test('corpus text: markers go, fillers and broken words stay', () => {
  assert.equal(tidy("So uh {disfmarker} it 's fifty - nine , the P_D_A . {vocalsound}"), "So uh it's fifty-nine, the PDA.");
  const grid = (n, x) => `item [${n}]:\n name = "${n}"\n intervals [1]:\n xmin = ${x}\n xmax = 9\n text = "句子${n}<sil>"\n intervals [2]:\n xmin = 9\n xmax = 10\n text = ""`;
  assert.deepEqual(fromTextGrid(`${grid(1, 5)}\n${grid(2, 3)}`).map((l) => [l.speaker, l.text, l.t]), [['2', '句子2', 3], ['1', '句子1', 5]]);
});
