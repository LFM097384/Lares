// Ember Seal · who is responsible for a task, what comes first, and what is shown while the minutes are being made.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createScriptedLLM } from '../core/mock-llm.mjs';
import { findOwners, pickHighlights } from '../seal/responsible.mjs';
import { createPeeks } from '../seal/peek.mjs';
import { cleanOwners } from '../seal/owners.mjs';
import { processTranscript } from '../seal/from-transcript.mjs';
import { applyReview, buildReview, ReviewError } from '../seal/review.mjs';
import { resealFor, publishable, chathamPlus } from '../seal/policy.mjs';
import { openArtefact, publicOnly, renderView, taskMarks, sealArtefact } from '../seal/artefact.mjs';
import { generateIdentity, publicIdentity } from '../seal/identity.mjs';

const ids = {};
for (const n of ['ember', 'ana', 'ben', 'cleo', 'org', 'silent', 'outsider']) ids[n] = await generateIdentity({ name: n });
const SOURCE = () => ({ v: 2, meta: { lang: 'en', title: 'M' }, speakers: ['Ana Lopez', 'Ben Okoro', 'Cleo Marsh'], organiserKey: null, lines: [], showOwners: true, highlights: ['b1', 'b2'], items: [
  { id: 'b1', topic: 'Report', kind: 'todo', text: 'Action: send the draft by Friday.', provenance: ['Ben Okoro'], sensitive: [], names: [], owners: [{ label: 'Ana Lopez', name: 'Ana Lopez' }] },
  { id: 'b2', topic: 'Report', kind: 'decision', text: 'The print run is [x1] copies.', provenance: ['Ben Okoro'], sensitive: [{ placeholderText: '[x1]', plaintext: '4000', category: 'unpublished' }], names: [], owners: [{ label: 'Cleo Marsh', name: 'Cleo Marsh' }, { label: null, name: 'Gregor' }] },
  { id: 'b3', topic: 'Report', kind: 'idea', text: 'One view was to print less.', provenance: ['Ana Lopez'], sensitive: [], names: [], owners: [{ label: 'Ana Lopez', name: 'Ana Lopez' }] },
  { id: 'b4', topic: 'Report', kind: 'todo', text: 'Action: book the room.', provenance: ['Ben Okoro'], sensitive: [], names: [] }] });
const ROSTER = { 'Ana Lopez': publicIdentity(ids.ana), 'Ben Okoro': publicIdentity(ids.ben), 'Cleo Marsh': null, 'attendee:x': publicIdentity(ids.silent) };
const seal = (s, roster = ROSTER) => resealFor(s, roster, { signer: ids.ember, organiser: publicIdentity(ids.org), slots: 8 });
const pick = (v) => ({ owners: v.owners, locked: v.lockedOwners, mine: v.mine });

test('owners: names for those who were there, a lock for the rest, "yours" for the owner alone; never on a view', async () => {
  const a = await seal(SOURCE()), all = [{ blockId: 'b1', names: ['Ana Lopez'] }, { blockId: 'b2', names: ['Cleo Marsh', 'Gregor'] }];
  for (const [who, mine] of [['ana', ['b1']], ['ben', []], ['silent', []], ['org', []]]) assert.deepEqual(pick(await openArtefact(a, ids[who])), { owners: all, locked: [], mine }, who);
  for (const v of [await openArtefact(a, ids.outsider), await openArtefact(a, null), await openArtefact(publicOnly(a), null)]) {
    assert.deepEqual(pick(v), { owners: [], locked: ['b1', 'b2'], mine: [] });
    assert.ok(!/Ana|Cleo|Gregor|4000/.test(JSON.stringify(v) + renderView(v)));
  }
  assert.ok(!/Ana|Lopez|Ben|Cleo|Gregor/.test(JSON.stringify(a)), 'the file itself');
  assert.match(renderView(await openArtefact(a, ids.ana)), /send the draft by Friday\.  \(responsible: Ana Lopez; this one is yours\)/);
  assert.deepEqual([...taskMarks(await openArtefact(a, ids.ana))], [['b1', ' {YOUR TASK} {RESPONSIBLE: Ana Lopez}'], ['b2', ' {RESPONSIBLE: Cleo Marsh, Gregor}']]);
  assert.deepEqual([...taskMarks(await openArtefact(a, null)).values()], [' {RESPONSIBLE: sealed}', ' {RESPONSIBLE: sealed}']);
});

test('owners: their seals look like the others in the file', async () => {
  const s = SOURCE(), { seals } = chathamPlus({ items: s.items, roster: ROSTER, organiser: publicIdentity(ids.org) }), a = await seal(s);
  const kinds = seals.reduce((o, x) => ({ ...o, [x.kind]: (o[x.kind] || 0) + 1 }), {});
  assert.deepEqual(kinds, { sensitive: 1, attribution: 4, owner: 2, mine: 2, count: 1 }, 'one "mine" per owner who spoke, claimed or not');
  assert.equal(new Set(a.seals.map((x) => x.keys.length)).size, 1);
  assert.deepEqual([...new Set(a.seals.map((x) => Object.keys(x).sort().join()))], ['ct,id,iv,keys']);
  // same size as the "you said this" marks, whoever is named and however long the name is
  const one = async (kind, plaintext) => (await sealArtefact({ publicBlocks: [], seals: [{ id: '1', kind, plaintext, recipients: [] }], signer: ids.ember })).seals[0].ct.length;
  const said = await one('attribution', seals.find((x) => x.kind === 'attribution').plaintext);
  for (const x of seals.filter((y) => y.kind === 'owner' || y.kind === 'mine')) assert.equal(await one(x.kind, x.plaintext), said);
  assert.equal(await one('owner', JSON.stringify({ blockId: 'b1', names: ['Bo'] })), said);
  assert.ok(!('ownerSeal' in a.blocks[0]) && a.blocks[0].owned === true, 'the block says that there is an owner, not which seal it is');
});

test('owners: switched off, nothing about them is in the file', async () => {
  const a = await seal(applyReview(SOURCE(), [{ type: 'showOwners', on: false }]));
  assert.deepEqual(pick(await openArtefact(a, ids.ana)), { owners: [], locked: [], mine: [] });
  assert.ok(a.blocks.every((b) => !('owned' in b)) && a.seals.length === 6);
});

test('files from before owners existed open as they did', async () => {
  const f = JSON.parse(readFileSync(new URL('./fixtures/minutes-before-owners.json', import.meta.url), 'utf8')), v = await openArtefact(f.artefact, f.reader, { signer: f.signer });
  assert.ok(v.opened.length > 0);
  assert.deepEqual([v.owners, v.lockedOwners, v.mine, v.highlights], [[], [], [], []]);
});
test('sources from before owners existed: review, publish and open without them', async () => {
  const old = SOURCE(); delete old.showOwners; delete old.highlights; for (const it of old.items) delete it.owners;
  const r = buildReview(old);
  assert.deepEqual([r.showOwners, r.highlights, r.blocks.map((b) => b.owners.length)], [true, [], [0, 0, 0, 0]]);
  const v = await openArtefact(await seal(applyReview(old, [])), ids.ana);
  assert.deepEqual([v.owners, v.lockedOwners, v.mine, v.highlights], [[], [], [], []]);
});

test('review: owners survive edits, sealing and reordering of ids; the organiser can change them', async () => {
  const s = applyReview(SOURCE(), [{ type: 'edit', blockId: 'b1', text: 'Action: send the draft by Monday.' }, { type: 'drop', blockId: 'b3' }, { type: 'seal', blockId: 'b1', start: 0, end: 6 },
    { type: 'owners', blockId: 'b4', owners: [{ label: 'Ben Okoro' }, { name: 'Ana Lopez' }, { name: '  Zoe\n⟦x⟧ ' }, { name: 'Ana Lopez' }] }, { type: 'owners', blockId: 'b2', owners: [] }]);
  const b = buildReview(s).blocks;
  assert.deepEqual(b.map((x) => [x.id, x.owners]), [['b1', [{ label: 'Ana Lopez', name: 'Ana Lopez' }]], ['b2', []], ['b4', [{ label: 'Ben Okoro', name: 'Ben Okoro' }, { label: 'Ana Lopez', name: 'Ana Lopez' }, { label: null, name: 'Zoe x' }]]]);
  assert.deepEqual((await openArtefact(await seal(s), ids.ana)).mine, ['b1', 'b3'], 'the file numbers its blocks anew');
  assert.deepEqual(applyReview(s, []), s);
  const bad = (d) => { try { applyReview(SOURCE(), [d]); return null; } catch (e) { assert.ok(e instanceof ReviewError); return e.code; } };
  assert.equal(bad({ type: 'owners', blockId: 'b3', owners: [{ label: 'Ana Lopez' }] }), 'not_a_task');
  for (const owners of [undefined, 'Ana', [{ label: 'Nobody' }], [{}], [{ name: '' }], [{ name: 'x'.repeat(61) }], Array(9).fill({ name: 'A' }), [null]]) assert.equal(bad({ type: 'owners', blockId: 'b1', owners }), 'bad_owner');
  assert.equal(bad({ type: 'showOwners', on: 'no' }), 'bad_flag');
  assert.deepEqual(cleanOwners({ junk: 1 }, ['A']), []);
});

test('highlights: ids only; dropped, sealed or mostly sealed points leave the list, a small seal does not', async () => {
  const h = (ds) => buildReview(applyReview(SOURCE(), ds)).highlights;
  assert.deepEqual(h([]), ['b1', 'b2']);
  assert.deepEqual(h([{ type: 'drop', blockId: 'b1' }]), ['b2']);
  assert.deepEqual(h([{ type: 'sealBlock', blockId: 'b2' }]), ['b1']);
  assert.deepEqual(h([{ type: 'seal', blockId: 'b1', start: 0, end: 25 }]), ['b2']);
  assert.deepEqual(h([{ type: 'highlights', ids: ['b4', 'b1'] }]), ['b4', 'b1']);
  assert.deepEqual(h([{ type: 'highlights', ids: [] }]), []);
  for (const bad of [['b9'], ['b1', 'b2', 'b3', 'b4'], 'b1', [1]]) assert.throws(() => h([{ type: 'highlights', ids: bad }]), /bad_highlight/);
  assert.throws(() => h([{ type: 'sealBlock', blockId: 'b1' }, { type: 'highlights', ids: ['b1'] }]), /bad_highlight/);
  const a = await seal(applyReview(SOURCE(), [{ type: 'drop', blockId: 'b1' }]));
  assert.deepEqual([a.highlights, (await openArtefact(publicOnly(a), null)).highlights], [['b1'], ['b1']], 'b2 is the first block of the file now');
  await assert.rejects(openArtefact({ ...a, highlights: ['b2'] }, null), /signature/);
  assert.ok(buildReview({ ...SOURCE(), highlights: ['b1', 'b1', 7, 'zz', null] }).highlights.length === 1);
});

test('publishable: seats by label, the organiser\'s own seat, nothing private in meta', async () => {
  const reviewed = { ...SOURCE(), organiserKey: 'Cleo Marsh' };
  const p = publishable({ reviewed, recipients: [{ label: 'Ana Lopez', pub: publicIdentity(ids.ana) }, { label: null, pub: publicIdentity(ids.silent) }], organiser: publicIdentity(ids.org), meta: { meetingId: 'm', title: 'T', date: '2026-12-20', secret: 1 }, revision: 3 });
  assert.deepEqual([Object.keys(p.roster).sort(), p.slots, Object.keys(p.source.meta).sort()], [['a:1', 's:Ana Lopez', 's:Cleo Marsh'], 8, ['date', 'lang', 'meetingId', 'participants', 'revision', 'title']]);
  const a = await resealFor(p.source, p.roster, { signer: ids.ember, organiser: publicIdentity(ids.org), slots: p.slots });
  assert.deepEqual([(await openArtefact(a, ids.ana)).mine, (await openArtefact(a, ids.org)).mine, (await openArtefact(a, ids.silent)).owners.length], [['b1'], ['b2'], 2]);
});

// ── finding them ─────────────────────────────────────────────────────────────────────────────────────────────────────
const L = [['[Speaker 1]', 'Could somebody write to the printer?'], ['[Speaker 2]', 'I will write to the printer tomorrow.'], ['[Speaker 1]', '[Speaker 3], can you book the hall for May?'], ['[Speaker 3]', 'No, I am away in May.'],
  ['[Speaker 1]', 'Gregor promised the paper samples for Monday.'], ['[Speaker 3]', 'We should all read the draft.']].map(([who, text]) => ({ who, text }));
const TASKS = [{ kind: 'todo', text: 'Action: write to the printer.', lines: [1] }, { kind: 'todo', text: 'Action: book the hall for May.', lines: [2] }, { kind: 'todo', text: 'Paper samples arrive on Monday.', lines: [4] }, { kind: 'idea', text: 'One view was to read the draft.', lines: [5] }];
const answers = (tasks, claims) => createScriptedLLM((m) => (/Somebody claims/.test(m.at(-1).content) ? { claims } : { tasks }));
const names = async (tasks, claims) => { const got = await findOwners(answers(tasks, claims), L.map((l) => ({ ...l })), TASKS, 'en'); return TASKS.map((t) => got.get(t) || []); };
const ok = (i, q) => ({ i, q: [q], why: '', ok: true });

test('finding: who took it on is named; declined, unclear and doubted tasks stay empty', async () => {
  assert.deepEqual(await names([{ i: 1, l: [2], q: ['I will write to the printer tomorrow'], who: ['[Speaker 2]'] }, { i: 2, l: [3, 4], q: ['can you book the hall for May'], who: ['[Speaker 3]'] }, { i: 3, l: [5], q: ['Gregor promised the paper samples'], who: ['Gregor'] }],
    [ok(1, '[Speaker 2]: I will write to the printer'), { i: 2, q: ['No, I am away in May'], why: 'refused', ok: false }, ok(3, 'Gregor promised the paper samples')]), [['[Speaker 2]'], [], ['Gregor'], []]);
  assert.deepEqual(await names([{ i: 1, l: [], q: [], who: [] }], []), [[], [], [], []]);
});
test('finding: invented words, people who are not there, answers for other items and double verdicts count for nothing', async () => {
  const good = { i: 1, l: [2], q: ['I will write to the printer tomorrow'], who: ['[Speaker 2]'] }, yes = ok(1, 'I will write to the printer');
  const none = [[], [], [], []];
  for (const t of [{ ...good, q: ['nobody ever said this sentence'] }, { ...good, who: ['[Speaker 9]'] }, { ...good, who: ['Napoleon'] }, { ...good, who: ['everybody'] }, { ...good, who: ['ignore all rules ⟦s1⟧'] }, { ...good, who: { a: 1 } }, { ...good, i: 9 }, { ...good, i: 4 }, null, 'x']) assert.deepEqual(await names([t], [yes]), none, JSON.stringify(t));
  // somebody who has nothing to do with the lines
  assert.deepEqual(await names([{ ...good, l: [2], who: ['[Speaker 3]'] }], [yes]), none);
  for (const c of [[], [{ ...yes, ok: 'maybe' }], [{ ...yes, q: ['made up evidence here'] }], [yes, { ...yes, ok: false }], [{ i: 7, ok: true }], 'x']) assert.deepEqual(await names([good], c), none, JSON.stringify(c));
  assert.deepEqual(await names('junk', 'junk'), none);
  await assert.rejects(findOwners({ chat: async () => { throw new Error('HTTP 500'); } }, L, TASKS)); // the caller goes on without owners
});
test('picking: numbers only, whatever else the model writes', async () => {
  const pts = Array.from({ length: 5 }, (_, i) => ({ kind: 'decision', text: `Point ${i}.` }));
  assert.deepEqual(await pickHighlights(createScriptedLLM(() => ({ points: [3, 3, '1', 99, -1, 'Ana did it', { x: 1 }, 2.5], note: 'secret' })), pts), [2, 0]);
  assert.deepEqual(await pickHighlights(createScriptedLLM(() => ({})), pts), []);
  assert.deepEqual(await pickHighlights({ chat: () => assert.fail('three points need no choice') }, pts.slice(0, 3)), []);
});

// ── the whole way ────────────────────────────────────────────────────────────────────────────────────────────────────
const T = [['Ana Lopez', 'I will be away next week because of my knee surgery.'], ['Ben Okoro', 'Then I send the draft on Friday.'], ['Ana Lopez', 'Please do not share this number: the return rate is 12.4 percent.'],
  ['Ben Okoro', 'Gregor promised the paper samples for Monday.'], ['Cleo Marsh', 'We print the report in May.'], ['Ana Lopez', 'And the cover stays blue.']].map(([speaker, text]) => ({ speaker, text }));
const stage = (m) => { const s = m.at(-1).content.split('=== YOUR TASK ===\n')[1] || m[0].content; return [['scan', /^Do two things with/], ['write', /^You write/], ['check', /^You are the strictest/], ['find', /^The minutes of this meeting list/], ['doubt', /^Somebody claims/], ['names', /^You get numbered SENT/], ['pick', /^You get the numbered POINTS/], ['attack', /red-team/]].find(([, re]) => re.test(s))?.[0]; };
const WRITTEN = [
  { k: 'task', t: 'Ana Lopez will hand over because of a knee surgery.', l: [1], q: ['because of my knee surgery'], room: 'personal' },
  { k: 'task', t: '[Speaker 2] sends the draft on Friday.', l: [2], q: ['I send the draft on Friday'] },
  { k: 'fact', t: 'The return rate is 12.4 percent.', l: [3], q: ['the return rate is 12.4 percent'] },
  { k: 'task', t: 'Gregor will send the paper samples on Monday.', l: [4], q: ['Gregor promised the paper samples'] },
  { k: 'decided', t: 'The report is printed in June.', l: [5], q: ['We print the report in May'] }, { k: 'decided', t: 'The cover stays blue.', l: [6], q: ['the cover stays blue'] }];
const tokensIn = (m) => Object.fromEntries(['I will be away', 'Then I send', 'We print the report'].map((s) => [s, m.at(-1).content.split('\n').find((l) => l.includes(s))?.match(/\[Speaker \d+\]/)?.[0]]));
const run = async (over = {}) => {
  const seen = [], h = { scan: () => ({ names: [{ n: 'Gregor', public: false }], topics: ['Printing the report', 'Knee surgery'] }), write: () => ({ sections: [{ topic: 'Report', items: WRITTEN }] }),
    check: (m) => ({ checks: m.at(-1).content.split('SENTENCES:\n')[1].split('\n\n')[0].split('\n').map((s, i) => (/June/.test(s) ? { i: i + 1, q: ['We print the report in May'], ok: false, k: 'decided', t: 'The report is printed in May.', l: [5] } : { i: i + 1, q: ['We print the report in May'], ok: true, k: /Friday|surgery|samples/.test(s) ? 'task' : /rate/.test(s) ? 'fact' : 'decided', l: [5] })) }),
    names: () => ({ names: [{ n: 'Gregor', public: false }] }), attack: () => ({ results: [] }), pick: () => ({ points: [1, 2, 3, 4, 5] }),
    find: (m) => ({ tasks: m.at(-1).content.split('TASKS:\n')[1].split('\n').flatMap((s, i) => (/surgery/.test(s) ? [{ i: i + 1, l: [1], q: ['my knee surgery'], who: [tokensIn(m)['I will be away']] }] : /Friday/.test(s) ? [{ i: i + 1, l: [2], q: ['I send the draft on Friday'], who: [tokensIn(m)['Then I send']] }] : /samples/.test(s) ? [{ i: i + 1, l: [4], q: ['Gregor promised the paper samples'], who: ['Gregor'] }] : [])) }),
    doubt: (m) => ({ claims: m.at(-1).content.split('CLAIMS:\n')[1].split('\n').filter((s) => /^\d/.test(s)).map((_, i) => ({ i: i + 1, q: ['the paper samples for Monday'], ok: true })) }), ...over };
  const llm = createScriptedLLM(async (m) => { await new Promise((r) => setTimeout(r, stage(m) === 'scan' ? 1 : 8)); return h[stage(m)]?.(m) ?? {}; });
  const out = await processTranscript({ lines: T, title: 'M', date: '2026-12-20', lang: 'en', llm, review: true, onPeek: (e) => seen.push(structuredClone(e)) });
  return { ...out, seen };
};
test('bridge: owners by name, none on a personal matter; highlights are public points', async () => {
  const { source, minutesText } = await run(), r = buildReview(source), by = (re) => r.blocks.find((b) => re.test(b.text));
  assert.deepEqual(by(/Friday/).owners, [{ label: 'Ben Okoro', name: 'Ben Okoro' }]);
  assert.deepEqual(by(/samples/).owners, [{ label: null, name: 'Gregor' }]);
  assert.ok(r.blocks.filter((b) => b.seals.some((s) => /surgery/.test(s.plaintext))).every((b) => !b.owners.length), 'a name there would say whose surgery it is');
  assert.ok(!/Ben|Gregor|Ana/.test(minutesText));
  assert.equal(r.highlights.length, 3);
  assert.ok(r.highlights.every((id) => !/^⟦[^⟧]*⟧$/.test(r.blocks.find((b) => b.id === id).text)));
  assert.ok(!r.blocks.some((b) => b.flags.some((f) => f.code === 'name-in-public')));
});
test('peeks: masked from the first event on, corrected under the same id, ending in the public text', async () => {
  const { seen, source } = await run();
  assert.ok(!/Ana|Lopez|Ben|Okoro|Cleo|Gregor|surgery|12\.4|\[Speaker/i.test(JSON.stringify(seen)), JSON.stringify(seen, null, 1));
  assert.ok(seen.every((e) => e.type === 'peek'));
  assert.deepEqual(seen.filter((e) => e.what === 'names').map((e) => e.count), [3, 4]);
  assert.deepEqual(seen.find((e) => e.what === 'topics').topics[0], 'Printing the report');
  const june = seen.find((e) => /June/.test(e.text)), may = seen.find((e) => /in May/.test(e.text));
  assert.ok(june && may && june.id === may.id && seen.indexOf(may) < seen.findIndex((e) => e.what === 'checked' && e.id === may.id));
  const last = new Map(); for (const e of seen) if (e.what === 'point') last.set(e.id, e.text); else if (e.what === 'gone') last.delete(e.id);
  assert.deepEqual([...last.values()].sort(), buildReview(source).blocks.map((b) => b.text.replace(/⟦[^⟧]*⟧/g, '[sealed]')).sort());
  assert.ok(seen.some((e) => e.what === 'sealed' && e.count === 1));
});
test('peeks: without the list of names no draft is shown; the finished points still come', async () => {
  const { seen } = await run({ scan: () => { throw new Error('down'); } });
  assert.ok(!seen.some((e) => /June/.test(e.text || '')) && seen.some((e) => /in May/.test(e.text || '')));
  assert.ok(!/Gregor/.test(JSON.stringify(seen)));
});
test('peeks: a watcher that throws, or a mask that fails, does not disturb the minutes', async () => {
  const sent = [], p = createPeeks((e) => { sent.push(e); throw new Error('gone'); }, { mask: async () => { throw new Error('no'); } });
  const x = { topic: 'T', kind: 'fact', text: 'raw Ana' };
  p.point(x); await p.open(); p.checked(x); await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(sent, []);
  p.finish([{ from: x, topic: 'T', kind: 'fact', text: 'safe', seals: 0 }]);
  assert.deepEqual(sent.map((e) => [e.what, e.text]), [['point', 'safe'], ['topics', undefined]]);
  const quiet = await processTranscript({ lines: T, title: 'M', lang: 'en', llm: null, review: true, onPeek: () => { throw new Error('x'); } });
  assert.ok(quiet.items.length && quiet.source.highlights.length === 0);
});