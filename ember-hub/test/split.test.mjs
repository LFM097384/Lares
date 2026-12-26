// ember-hub · one recording, two meetings: nothing others can get (or the model that writes the first) knows of the second.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { startHub, client, register, waitReady, seal } from './helpers.mjs';
import { createHub } from '../server/app.mjs';
import { makeLLM } from '../server/llm.mjs';
import { SPLITS } from '../../ember/seal/eval/audience/cases.mjs';

const C = SPLITS.find((c) => c.id === 'zh-layoffs'), SECOND = /裁|补偿|N\+1|嘉兴|股东|沈泽|备用金|小范围|留一下/, FIRST = /展位|样册|投诉十一起|搭建商/;
const person = async (label) => { const seed = seal.newLinkSeed(), identity = await seal.identityFromSeed(seed); return { identity, recipient: { label, pub: seal.publicIdentity(identity) } }; };
const openDraft = async (c, me, id) => seal.openBox(me, (await c.call(`/api/meetings/${id}/draft`)).data.box, { context: `draft:${id}` });
/** A model that turns every long line into a sentence of the minutes, and remembers what it was shown. */
const spy = () => {
  const seen = [], answer = (u) => {
    const task = u.split('\n=== YOUR TASK ===\n')[1] || '', lines = [...u.split('\n=== YOUR TASK ===\n')[0].matchAll(/^(\d+)\. [^:]+: (.*)$/gm)].map((m) => ({ n: +m[1], t: m[2] }));
    if (task.startsWith('You write the minutes')) return { sections: [{ topic: '讨论', items: lines.filter((l) => l.t.length > 9).map((l) => ({ k: 'fact', t: l.t, l: [l.n], q: [l.t] })) }] };
    if (task.startsWith('You are the strictest')) return { checks: [...task.matchAll(/^(\d+)\. \[[^\]]*\] .*\(lines (\d+)/gm)].map((m) => ({ i: +m[1], ok: true, k: 'fact', l: [+m[2]], q: [lines[+m[2] - 1].t] })) };
    return {};
  };
  return { seen, llm: { mode: 'x', model: 'x', ask: null, gate: { chat: async (m) => { seen.push(m.map((x) => x.content).join('\n')); return { text: JSON.stringify(answer(m.at(-1).content)), usage: {} }; } } } };
};
const filesOf = (dir, id) => readdirSync(path.join(dir, 'meetings')).filter((f) => f.startsWith(id)).map((f) => readFileSync(path.join(dir, 'meetings', f), 'utf8')).join('\n');

test('split at import: two meetings, each written from its own lines only; the first holds no trace of the second', async () => {
  const { seen, llm } = spy(), log = [], h = await startHub({ llm, flow: null, log: (x) => log.push(x) });
  try {
    const org = client(h.base), other = client(h.base), me = await register(org, 'Org'), eve = await register(other, 'Eve');
    const found = await org.call('/api/splits', { method: 'POST', body: { transcript: C.text } });
    assert.equal(found.status, 200); assert.equal(found.data.cuts.length, 1);
    const [cut] = found.data.cuts; assert.match(found.data.sentences[cut.at][1], /其他人可以先下了/); assert.match(found.data.sentences[cut.to][1], /^裁撤的方案/);
    seen.length = 0;
    const { status, data } = await org.call('/api/meetings', { method: 'POST', body: { title: C.title, date: '2026-12-01', transcript: C.text, myLabel: '顾振邦', split: { cuts: found.data.cuts, mentions: found.data.mentions, parts: [{}, { title: '另谈', present: ['顾振邦', '罗敏', '沈泽', '李律师'] }] } } });
    assert.equal(status, 201); assert.equal(data.parts.length, 2);
    const [a, b] = [await waitReady(org, data.parts[0].id), await waitReady(org, data.parts[1].id)];
    assert.deepEqual([a.status, b.status, a.title, b.title], ['review', 'review', C.title, '另谈']);
    assert.ok(seen.length > 2); for (const s of seen) assert.ok(!(SECOND.test(s) && FIRST.test(s)), 'one prompt never holds both');
    assert.ok(seen.some((s) => FIRST.test(s)) && seen.some((s) => SECOND.test(s)));
    // the organiser sees them as a pair; nobody else sees anything
    assert.deepEqual(a.pair.meetings.map((m) => m.id), [a.id, b.id]); assert.deepEqual([a.pair.part, b.pair.part, b.pair.level], [1, 2, 1]);
    assert.equal((await other.call(`/api/meetings/${a.id}`)).status, 404);
    const da = await openDraft(org, me, a.id), db = await openDraft(org, me, b.id);
    assert.ok(!SECOND.test(JSON.stringify(da)), 'also the organiser\'s own draft of the first'); assert.ok(!FIRST.test(JSON.stringify(db)));
    assert.deepEqual([da.source.speakers, db.source.speakers, db.source.present], [['顾振邦', '罗敏', '田小雨', '马俊'], ['顾振邦', '沈泽', '罗敏'], ['顾振邦', '罗敏', '沈泽', '李律师']]);
    assert.equal(da.source.splits, undefined);
    // publish the first; everything a reader or an outsider can fetch
    const tian = await person('田小雨');
    const pub = await org.call(`/api/meetings/${a.id}/publish`, { method: 'POST', body: { source: da.source, recipients: [tian.recipient] } }); assert.equal(pub.status, 200, JSON.stringify(pub.data));
    const share = (await org.call(`/api/meetings/${a.id}/share`, { method: 'POST' })).data, got = [];
    for (const p of [`/api/v/${a.id}`, `/api/public/${share.token}`]) { const r = await client(h.base).call(p, { raw: true }); got.push(await r.text(), JSON.stringify([...r.headers])); }
    const view = await seal.openArtefact(JSON.parse(got[0]), tian.identity); got.push(JSON.stringify(view));
    for (const g of got) { assert.ok(!SECOND.test(g)); for (const x of [b.id, b.title, 'pair', 'group', 'part']) assert.ok(!g.replace(/[A-Za-z0-9_-]{40,}/g, '').includes(`"${x}"`) && !g.includes(b.id), x); }
    assert.equal((await client(h.base).call(`/api/v/${b.id}`)).status, 404, 'the second is not published');
    assert.equal((await other.call(`/api/meetings/${b.id}`)).status, 404); void eve;
    assert.ok(!SECOND.test(filesOf(h.dataDir, a.id)), 'nor any file of the first');
    assert.ok(log.every((l) => !SECOND.test(l) && !FIRST.test(l)));
    // the second one goes to its own people
    const luo = await person('罗敏'); assert.equal((await org.call(`/api/meetings/${b.id}/publish`, { method: 'POST', body: { source: db.source, recipients: [luo.recipient, tian.recipient].slice(0, 1) } })).status, 200);
    assert.equal((await seal.openArtefact((await client(h.base).call(`/api/v/${b.id}`)).data, tian.identity)).opened.length, 0, 'somebody of the first opens nothing in the second');
    // delete one: the other stays and no longer points to it
    await org.call(`/api/meetings/${b.id}`, { method: 'DELETE' }); assert.deepEqual((await org.call(`/api/meetings/${a.id}`)).data.pair.meetings.map((m) => m.id), [a.id]);
  } finally { await h.close(); }
});

test('nobody answered: publishing asks once more with the place; "it was one meeting" goes through, a late split writes both again', async () => {
  const { seen, llm } = spy(), h = await startHub({ llm, flow: null });
  try {
    const org = client(h.base), me = await register(org, 'Org'), make = async (more = {}) => { const { data } = await org.call('/api/meetings', { method: 'POST', body: { title: C.title, transcript: C.text, ...more } }); return waitReady(org, data.id); };
    const m = await make(); assert.equal(m.splitOpen, 1);
    const d = await openDraft(org, me, m.id), S = seal.sentencesOf(d.source.lines), cut = d.source.splits.cuts[0];
    assert.match(S[cut.at].text, /其他人可以先下了/);
    const go = (more) => org.call(`/api/meetings/${m.id}/publish`, { method: 'POST', body: { source: d.source, ...more } });
    assert.deepEqual(await go(), { status: 409, data: { error: 'split_open', count: 1 } });
    seen.length = 0;
    const r = await org.call(`/api/meetings/${m.id}/split`, { method: 'POST', body: { source: d.source, split: { cuts: d.source.splits.cuts, mentions: d.source.splits.mentions } } });
    assert.equal(r.status, 201, JSON.stringify(r.data)); assert.equal((await org.call(`/api/meetings/${m.id}`)).status, 404, 'the minutes that knew both are gone');
    const [a, b] = [await waitReady(org, r.data.parts[0].id), await waitReady(org, r.data.parts[1].id)];
    assert.deepEqual([a.title, b.title, a.splitOpen], ['华东区月会', '华东区月会（小范围）', 0]);
    for (const s of seen) assert.ok(!(SECOND.test(s) && FIRST.test(s)));
    assert.ok(!SECOND.test(filesOf(h.dataDir, a.id)));
    // the other answers
    const n = await make(), dn = await openDraft(org, me, n.id);
    assert.equal((await org.call(`/api/meetings/${n.id}/publish`, { method: 'POST', body: { source: dn.source, split: 'one' } })).status, 200);
    assert.equal((await org.call(`/api/meetings/${n.id}/publish`, { method: 'POST', body: { source: dn.source } })).status, 200, 'asked once');
    const k = await make({ split: 'one' }); assert.equal(k.splitOpen, 0);
    // after publishing it can still be split: the link of the whole stops working
    assert.equal((await org.call(`/api/meetings/${n.id}/split`, { method: 'POST', body: { source: dn.source, split: { cuts: dn.source.splits.cuts } } })).status, 201);
    assert.equal((await client(h.base).call(`/api/v/${n.id}`)).status, 404);
    for (const [body, error] of [[{ source: { ...d.source, x: 1 }, split: { cuts: [] } }, 'source_mismatch'], [{ split: { cuts: [] } }, 'bad_source']]) assert.equal((await org.call(`/api/meetings/${k.id}/split`, { method: 'POST', body })).data.error, error);
    const dk = await openDraft(org, me, k.id);
    for (const split of [{ cuts: [] }, { cuts: [{ at: 0, to: 3 }] }, { cuts: [{ at: 5, to: 999 }] }, undefined]) assert.deepEqual((await org.call(`/api/meetings/${k.id}/split`, { method: 'POST', body: { source: dk.source, split } })).data, { error: 'bad_cut' });
  } finally { await h.close(); }
});

test('a participant list splits exactly, also in a restart; the smaller part may come first', async () => {
  const h = await startHub({ flow: null });
  try {
    const org = client(h.base), me = await register(org, 'Org'), S = SPLITS.find((c) => c.id === 'en-start-small');
    const { data, status } = await org.call('/api/meetings', { method: 'POST', body: { title: 'Rollout', lang: 'en', transcript: S.text, audience: [{ present: ['Helen Voss', 'Amir Tehrani'] }, { at: 6, present: ['Helen Voss', 'Amir Tehrani', 'Gwen Parry', 'Tom Leary', 'Quiet Person'] }] } });
    assert.equal(status, 201); const [a, b] = await Promise.all(data.parts.map((p) => waitReady(org, p.id)));
    assert.deepEqual([a.title, b.title, a.pair.level, b.pair.level], ['Rollout (smaller group)', 'Rollout', 1, 0]);
    const db = await openDraft(org, me, b.id); assert.ok(!/discount|percent|competitor|before you joined/i.test(JSON.stringify(db.source))); assert.equal(db.source.present.at(-1), 'Quiet Person');
    assert.equal((await org.call('/api/meetings', { method: 'POST', body: { title: 'x', transcript: S.text, audience: [{ present: [] }, { time: 9e9, present: [] }] } })).data.error, 'bad_audience');
    // a crash while the pair is being written: each part comes back from its own file
    await h.hub.close(); const file = path.join(h.dataDir, 'meetings', `${b.id}.json`), rec = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify({ ...rec, status: 'processing' })); writeFileSync(path.join(h.dataDir, 'meetings', `${b.id}.transcript.json`), JSON.stringify({ lines: db.source.lines, organiserLabel: null, present: ['Quiet Person'] }));
    const hub = await createHub({ dataDir: h.dataDir, llm: makeLLM({ mode: 'mock' }) }); await hub.listen(0);
    const end = Date.now() + 30_000; while (JSON.parse(readFileSync(file, 'utf8')).status === 'processing') { assert.ok(Date.now() < end); await new Promise((r) => setTimeout(r, 50)); }
    const again = JSON.parse(readFileSync(file, 'utf8')); assert.deepEqual([again.status, again.pair.part], ['review', 2]); await hub.close();
  } finally { await h.close().catch(() => {}); }
});
