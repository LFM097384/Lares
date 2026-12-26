// ember-hub · minutes another AI wrote: import, review, publish, links.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startHub, client, register, waitReady, seal } from './helpers.mjs';
import { MINUTES } from '../../ember/seal/eval/minutes/cases.mjs';

test('existing minutes: same review, same links; a remark about a person must be answered first; nothing in the clear on the disk', async () => {
  const h = await startHub({ flow: null }), C = MINUTES[0];
  try {
    const org = client(h.base), me = await register(org, 'Org');
    assert.deepEqual((await org.call('/api/parse', { method: 'POST', body: { transcript: C.text } })).data.minutes, { tool: 'tencent' });
    const { status, data } = await org.call('/api/meetings', { method: 'POST', body: { title: C.title, date: C.date, minutes: C.text, myLabel: '许婧' } }); assert.equal(status, 201);
    assert.deepEqual(data.steps.map((s) => s.name), ['names', 'privacy', 'recheck', 'seal']);
    const m = await waitReady(org, data.id); assert.deepEqual([m.status, m.input, m.speakers, m.splitOpen], ['review', 'minutes', 4, 0]);
    const { source } = await seal.openBox(me, (await org.call(`/api/meetings/${m.id}/draft`)).data.box, { context: `draft:${m.id}` }), r = seal.buildReview(source);
    assert.equal(source.organiserKey, '许婧'); const remarks = r.blocks.filter((b) => b.remark).map((b) => b.id); assert.equal(remarks.length, 3);
    const seed = seal.newLinkSeed(), wen = await seal.identityFromSeed(seed), go = (decisions) => org.call(`/api/meetings/${m.id}/publish`, { method: 'POST', body: { source, decisions, recipients: [{ label: '闻静', pub: seal.publicIdentity(wen) }] } });
    assert.deepEqual(await go([]), { status: 409, data: { error: 'remarks_open', blocks: remarks } });
    assert.equal((await go([...remarks.slice(1).map((blockId) => ({ type: 'drop', blockId })), { type: 'keep', blockId: remarks[0] }])).status, 200, 'keeping one on purpose is possible');
    assert.equal((await go(remarks.map((blockId) => ({ type: 'drop', blockId })))).status, 200);
    const { data: a } = await client(h.base).call(`/api/v/${m.id}`), v = await seal.openArtefact(a, wen), out = JSON.stringify(a.blocks);
    assert.ok(!/许婧|高远|卢明|闻静|心不在焉|偷换|住院|三百二十万/.test(out)); assert.match(out, /年货节从1月12日开始/);
    assert.equal(v.mine.length, 1); assert.match(v.blocks.find((b) => b.id === v.mine[0]).text, /客服话术/);
    assert.equal((await org.call(`/api/meetings/${m.id}/split`, { method: 'POST', body: { source, split: { cuts: [] } } })).data.error, 'not_in_review');
    assert.equal((await org.call('/api/meetings', { method: 'POST', body: { title: 'x', minutes: '待办' } })).status, 400);
  } finally { await h.close(); }
});
