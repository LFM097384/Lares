// 腾讯会议 through the user's token: read-only, names and times, the parting in a recording, automatic drafts. Answers in the shapes of their REST docs.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync, existsSync, rmSync } from 'node:fs';
import { client, register, waitReady, seal } from './helpers.mjs';
import { stubEngine, tempDir } from './record.helpers.mjs';
import { tencentClient, plainName, when, READ } from '../server/attend/tencent.mjs';
import { partsFrom } from '../server/attend/attend.mjs';

const TOKEN = 'tm-secret-token-1234567890', T0 = Date.parse('2026-12-20T02:00:00Z'), b64 = (s) => Buffer.from(s).toString('base64');
const SAY = [['王强', 5, '屋顶的维修必须在六月底之前完成。'], ['李娜', 20, '我来联系印刷厂，周五之前给新的海报报价。'], ['王强', 300, '好，那今天先到这里。'], ['李娜', 400, '工资预算我建议上调百分之二。'], ['张伟', 430, '可以，工资预算上调百分之二。'], ['李娜', 500, '我下周一把工资方案发给你。']];
function server({ token = TOKEN, format = (x) => ({ content: [{ type: 'text', text: `X-Tc-Trace: abc\n${JSON.stringify(x)}` }] }) } = {}) {
  const calls = []; const s = { calls, token, more: [], f: async (url, o) => {
    assert.equal(new URL(url).hostname, 'mcp.meeting.tencent.com'); const { params: { name, arguments: a } } = JSON.parse(o.body); calls.push([name, a]);
    if (o.headers['X-Tencent-Meeting-Token'] !== s.token) return new Response(null, { status: 401 });
    const ok = (x) => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: format(x) }), { headers: { 'Content-Type': 'application/json' } });
    if (name === 'get_records_list') return ok({ total_page: 1, record_meetings: [{ meeting_id: '144', meeting_code: '904854736', subject: '图书馆例会', state: 3, media_start_time: T0, record_files: [{ record_file_id: 'f1', record_start_time: T0, record_end_time: T0 + 600_000 }] }, { meeting_id: '145', subject: '还在转码', state: 2, media_start_time: T0 + 1, record_files: [] }, ...s.more] });
    if (name === 'get_transcripts_details') { const all = SAY.map(([n, at, t], i) => ({ pid: String(i), start_time: at * 1000, end_time: at * 1000 + 6000, speaker_info: { userid: 'u', username: n }, sentences: [{ sid: '1', words: [{ text: t.slice(0, 4) }, { text: t.slice(4) }] }] })), from = Number(a.pid || 0); return ok({ has_more: from + 4 < all.length, minutes: { paragraphs: all.slice(from, from + 4) } }); }
    if (name === 'get_meeting_participants') { const P = (n, x, y) => ({ user_name: b64(n), join_time: String((T0 / 1000) + x), left_time: String((T0 / 1000) + y) }), all = [P('王强', 0, 320), P('李娜', 0, 600), P('张伟', 0, 600), P('陈静', 10, 322)], from = a.pos || 0; return ok({ has_remaining: from === 0, next_pos: 2, participants: all.slice(from, from + 2) }); }
    throw new Error(name);
  } }; return s;
}
test('reads names and times in every form, and can call nothing that changes something', async () => {
  assert.equal(plainName(b64('王强')), '王强'); for (const n of ['Anna', 'test', 'Zhang San', 'Bob1', '王强']) assert.equal(plainName(n), n); assert.equal(when('1572085800'), 1572085800000); assert.equal(when(1572085800000), 1572085800000); assert.equal(when('2026-12-20 10:00:00'), T0);
  assert.ok(READ.every((x) => x.startsWith('get_'))); const src = readFileSync(new URL('../server/attend/tencent.mjs', import.meta.url), 'utf8'); assert.doesNotMatch(src, /schedule_meeting|update_meeting|cancel_meeting/);
  const S = server(), c = tencentClient({ token: TOKEN, fetchImpl: S.f }); assert.equal((await c.words('f1')).length, 6, 'all pages, nothing twice'); assert.equal((await c.words('f1'))[0].text, SAY[0][2]); assert.equal((await c.people('144')).length, 4);
  await assert.rejects(tencentClient({ token: 'wrong', fetchImpl: S.f }).recent(), (e) => e.code === 'tm_token' && !/wrong/.test(e.message)); assert.ok(S.calls.every(([n]) => READ.includes(n)));
});
test('parts of a recording: only where people went on, and not when somebody comes straight back', () => {
  const P = (name, ...x) => ({ name, in: x }), L = (...x) => x.map((from) => ({ from, to: from + 10 })), four = [P('A', [0, 900]), P('B', [0, 900]), P('C', [0, 300]), P('D', [0, 310])];
  assert.equal(partsFrom(four, L(5, 100, 400, 500, 800), 900).length, 2); assert.equal(partsFrom(four, L(5, 100, 400), 900).length, 1); assert.equal(partsFrom([P('A', [0, 900]), P('B', [0, 899.5]), P('C', [0, 899]), P('D', [0, 898])], L(5, 100, 800), 900).length, 1); assert.equal(partsFrom([P('A', [0, 900]), P('B', [0, 900]), P('C', [0, 300], [340, 900]), P('D', [0, 310], [330, 900])], L(5, 400, 500, 800), 900).length, 1);
});
test('connect, choose a meeting, two minutes for two groups; automatic drafts; disconnect; the token is nowhere else', async (t) => {
  const { createHub } = await import('../server/app.mjs'), { makeLLM } = await import('../server/llm.mjs'), dir = tempDir('ember-tm-'), logs = [], S = server();
  const hub = await createHub({ dataDir: dir, llm: makeLLM({ mode: 'mock' }), engine: stubEngine(), log: (s) => logs.push(s), attendOpts: { makeRoom: () => null, tencent: (token) => tencentClient({ token, fetchImpl: S.f }) } }); t.after(async () => { await hub.close(); rmSync(dir, { recursive: true, force: true }); });
  const c = client(`http://127.0.0.1:${await hub.listen(0)}`), me = await register(c, 'me'), call = async (p, method = 'GET', body) => c.call(`/api/attend/${p}`, { method, body });
  assert.equal((await call('tencent')).status, 409); assert.equal((await call('accounts/tencent', 'PUT', { token: 'not-the-right-one-0000' })).data.error, 'tm_token'); assert.equal(existsSync(path.join(dir, 'accounts.json')), false, 'a token that does not work is not kept');
  const on = await call('accounts/tencent', 'PUT', { token: ` ${TOKEN}\n` }); assert.deepEqual(on.data.tencent, { on: true, auto: false, trouble: null }); assert.ok(!JSON.stringify(on.data).includes('secret'));
  assert.equal((await fetch(`http://127.0.0.1:${hub.server.address().port}/api/attend/accounts/tencent`, { method: 'PUT', headers: { Origin: 'http://evil.example', Cookie: c.cookie }, body: '{}' })).status, 403);
  const list = (await call('tencent')).data.meetings; assert.deepEqual(list.map((m) => [m.title, m.ready, m.minutes, m.used]), [['还在转码', false, 0, false], ['图书馆例会', true, 10, false]]);
  const r = await call('tencent/bring', 'POST', { id: '144', lang: 'zh', me: '李娜' }); assert.equal(r.status, 201, JSON.stringify(r.data)); assert.equal(r.data.state, 'done', logs.join('\n')); assert.equal(r.data.meetings.length, 2);
  const [a, b] = await Promise.all(r.data.meetings.map(async (m) => { assert.equal((await waitReady(c, m.id)).status, 'review'); const { data } = await c.call(`/api/meetings/${m.id}/draft`); return (await seal.openBox(me, data.box, { context: `draft:${m.id}` })).source; }));
  assert.deepEqual([...a.present].sort(), ['张伟', '李娜', '王强', '陈静'].sort()); assert.deepEqual([...b.present].sort(), ['张伟', '李娜'].sort()); assert.ok(!/工资/.test(JSON.stringify(a)) && !/屋顶|王强|陈静/.test(JSON.stringify(b)));
  assert.equal((await call('tencent')).data.meetings.find((m) => m.id === '144').used, true);
  // automatic: only what was recorded after it was switched on, once each
  await call('tencent/auto', 'POST', { on: true, lang: 'zh' }); await hub.attend.lookForNew(); assert.equal((await c.call('/api/meetings')).data.meetings.length, 2); const now = Date.now() + 1000;
  S.more = [{ meeting_id: '200', subject: '新的会', state: 3, media_start_time: now, record_files: [{ record_file_id: 'f2', record_start_time: now, record_end_time: now + 600_000 }] }]; await hub.attend.lookForNew(); const n = (await c.call('/api/meetings')).data.meetings.length; assert.ok(n > 2); await hub.attend.lookForNew(); assert.equal((await c.call('/api/meetings')).data.meetings.length, n);
  S.token = 'reset'; await hub.attend.lookForNew(); assert.equal((await call('accounts')).data.tencent.trouble, 'tm_token');
  assert.ok(!logs.join('\n').includes(TOKEN)); assert.deepEqual((await call('accounts/tencent', 'DELETE')).data.tencent, { on: false }); assert.equal(existsSync(path.join(dir, 'accounts.json')), false);
});
