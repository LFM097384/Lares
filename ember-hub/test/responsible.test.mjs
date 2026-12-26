// Ember Hub · 谁负责、最要紧的几条、边写边看,以及从页面上填 key。全用假模型,不出网。
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { createHub } from '../server/app.mjs';
import { formatContext, citedRefs, citedBlocks, mockAsk, ASK_SYSTEM, makeKeyStore, loadDeepSeekEnv, makeLLM } from '../server/llm.mjs';
import { startHub, client, register, waitReady, seal } from './helpers.mjs';

const T = 'Ada Brook: The roof must be repaired by June.\nBram Vos: I will call the roofer on Monday.\nAda Brook: Good, the summer party moves to the garden.\nBram Vos: Fine, the garden it is.\nAda Brook: The library closes at six on Sundays.\nBram Vos: And the coffee costs two euros.';
const taskOf = (m) => m.at(-1).content.split('=== YOUR TASK ===\n')[1] || m[0].content;
/** A model that writes four points, corrects one, and waits at the checks until it is let go. */
function fakeLLM() {
  let go; const gate = new Promise((r) => { go = r; });
  const chat = async (m) => {
    const s = taskOf(m), u = m.at(-1).content, out = (o) => ({ text: JSON.stringify(o), usage: {}, finish: 'stop' });
    if (/^Do two things with/.test(s)) return out({ names: [], topics: ['Roof', 'Party'] });
    if (/^You write/.test(s)) {
      await new Promise((r) => setTimeout(r, 20));
      return out({ sections: [{ topic: 'Roof', items: [{ k: 'task', t: 'Action: call the roofer on Friday.', l: [2], q: ['I will call the roofer on Monday'] }, { k: 'decided', t: 'The summer party moves to the garden.', l: [3], q: ['the summer party moves to the garden'] },
        { k: 'fact', t: 'The library closes at six on Sundays.', l: [5], q: ['The library closes at six'] }, { k: 'fact', t: 'The coffee costs two euros.', l: [6], q: ['the coffee costs two euros'] }] }] });
    }
    if (/^You are the strictest/.test(s)) {
      await gate;
      return out({ checks: u.split('SENTENCES:\n')[1].split('\n\n')[0].split('\n').map((x, i) => (/Friday/.test(x) ? { i: i + 1, ok: false, q: ['I will call the roofer on Monday'], k: 'task', t: 'Action: call the roofer on Monday.', l: [2] }
        : { i: i + 1, ok: true, q: ['the garden it is'], k: /roofer/.test(x) ? 'task' : /party/.test(x) ? 'decided' : 'fact', l: [4] })) });
    }
    if (/^The minutes of this meeting list/.test(s)) return out({ tasks: [{ i: 1, l: [2], q: ['I will call the roofer on Monday'], who: [u.match(/(\[Speaker \d\]): I will call/)[1]] }] });
    if (/^Somebody claims/.test(s)) return out({ claims: [{ i: 1, ok: true, q: ['I will call the roofer on Monday'] }] });
    if (/^You get the numbered POINTS/.test(s)) return out({ points: [1, 2] });
    if (/^You get numbered SENTENCES/.test(s)) return out({ names: [] });
    return out({ results: [] });
  };
  return { go, llm: { mode: 'deepseek', model: 'fake', gate: { chat, model: 'fake' }, ask: mockAsk } };
}
/** Reads an event stream in the background. */
async function listen(c, id) {
  const events = [], res = await c.call(`/api/meetings/${id}/events`, { raw: true });
  (async () => { let buf = ''; const d = new TextDecoder(); try { for await (const x of res.body) { buf += d.decode(x, { stream: true }); let i; while ((i = buf.indexOf('\n\n')) >= 0) { events.push(JSON.parse(buf.slice(6, i))); buf = buf.slice(i + 2); } } } catch { /* closed */ } })();
  return events;
}
const until = async (f, ms = 5000) => { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 10)); } };
const files = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => readFileSync(path.join(f.parentPath, f.name), 'utf8')).join('\n');
const peeks = (l) => l.filter((e) => e.type === 'peek');

test('peeks reach the organiser only, a late page catches up, nothing is stored or logged; then owners, highlights and counts', async () => {
  const { go, llm } = fakeLLM(), log = [], h = await startHub({ llm, flow: null, log: (s) => log.push(s) });
  try {
    const org = client(h.base), other = client(h.base), me = await register(org, 'me'), bram = await register(other, 'Bram');
    const { data: m } = await org.call('/api/meetings', { method: 'POST', body: { title: 'House', transcript: T, lang: 'en', date: '2026-12-20' } });
    assert.deepEqual([m.decisions, m.todos], [null, null]);
    assert.equal((await other.call(`/api/meetings/${m.id}/events`)).status, 404);
    // somebody who may see the meeting but does not own it: steps, no drafts
    h.hub.store.meeting(m.id).readers = [bram.id];
    const theirs = await listen(other, m.id), first = await listen(org, m.id);
    await until(() => peeks(first).filter((e) => e.what === 'point').length === 4);
    const late = await listen(org, m.id);
    await until(() => peeks(late).filter((e) => e.what === 'point').length === 4);
    assert.ok(!late[0].type && late[0].steps, 'progress first');
    assert.deepEqual(peeks(late).map((e) => e.what), ['names', 'topics', 'point', 'point', 'point', 'point']);
    const t = await org.call(`/api/meetings/${m.id}/transcript`);
    assert.deepEqual([t.data.lines[1], (await other.call(`/api/meetings/${m.id}/transcript`)).status], [['Bram Vos', 'I will call the roofer on Monday.'], 404]);
    assert.ok(!/roofer on Friday/.test(files(h.dataDir)), 'drafts are not on the disk');
    go(); await waitReady(org, m.id); await until(() => first.at(-1).status === 'review');
    const roof = peeks(first).filter((e) => /roofer/.test(e.text || ''));
    assert.deepEqual(roof.map((e) => e.text), ['Action: call the roofer on Friday.', 'Action: call the roofer on Monday.']);
    assert.equal(new Set(roof.map((e) => e.id)).size, 1);
    assert.ok(peeks(first).some((e) => e.what === 'checked' && e.id === roof[0].id));
    assert.ok(theirs.length && !peeks(theirs).length);
    assert.ok(!/Ada|Bram/.test(JSON.stringify(peeks(first)))); assert.ok(!/roofer|garden|Roof/.test(log.join('\n')));
    // the steps follow the calls, also where the transcript comes first in the prompt
    const active = [...new Set(first.filter((e) => e.steps).map((e) => e.steps.find((s) => s.state === 'active')?.name).filter(Boolean))];
    for (const s of ['check', 'privacy', 'recheck', 'seal']) assert.ok(active.includes(s), `${s} in ${active}`);
    const again = await listen(org, m.id); await until(() => again.length); assert.equal(peeks(again).length, 0, 'the memory is empty when the work is done');
    assert.equal((await org.call(`/api/meetings/${m.id}/transcript`)).status, 404);
    assert.deepEqual(await org.call(`/api/meetings/${m.id}`).then(({ data }) => [data.decisions, data.todos]), [1, 1]);

    const { source } = await seal.openBox(me, (await org.call(`/api/meetings/${m.id}/draft`)).data.box, { context: `draft:${m.id}` });
    const rev = seal.buildReview(source), task = rev.blocks.find((b) => /roofer/.test(b.text));
    assert.deepEqual([task.owners, rev.highlights.length > 0], [[{ label: 'Bram Vos', name: 'Bram Vos' }], true]);
    assert.equal((await org.call(`/api/meetings/${m.id}/publish`, { method: 'POST', body: { source, decisions: [{ type: 'owners', blockId: task.id, owners: [{ label: 'Eve' }] }] } })).data.code, 'bad_owner');
    const pub = await org.call(`/api/meetings/${m.id}/publish`, { method: 'POST', body: { source, decisions: [{ type: 'drop', blockId: rev.blocks.find((b) => /coffee/.test(b.text)).id }], recipients: [{ label: 'Bram Vos', pub: seal.publicIdentity(bram) }] } });
    assert.equal(pub.status, 200);
    const { data: a } = await other.call(`/api/v/${m.id}`), id = a.blocks.find((b) => /roofer/.test(b.text)).id;
    const v = await seal.openArtefact(a, bram), o = await seal.openArtefact(a, me), out = await seal.openArtefact(a, null);
    assert.deepEqual([v.owners, v.mine, o.owners, o.mine, out.owners, out.lockedOwners], [[{ blockId: id, names: ['Bram Vos'] }], [id], [{ blockId: id, names: ['Bram Vos'] }], [], [], [id]]);
    assert.ok(!/Bram|Vos/.test((JSON.stringify(a) + JSON.stringify(out)).replace(/[A-Za-z0-9_-]{40,}/g, ''))); // three letters turn up in ciphertext by chance
    assert.deepEqual([(await org.call('/api/meetings')).data.meetings[0].todos, (await other.call('/api/meetings')).data.meetings[0].decisions], [1, 1]);
  } finally { go(); await h.close(); }
});

test('ask: tasks and responsible people come only from the marks in what the reader can open', async () => {
  const ctx = (line) => [{ ref: 'M1', title: 'House', date: '2026-12-20', text: `## Roof\n${line}\n- (idea) [b2] One view was to wait.` }];
  const own = ctx('- (todo) [b1] Call the roofer on Monday. {YOUR TASK} {RESPONSIBLE: Bram Vos}'), room = ctx('- (todo) [b1] Call the roofer on Monday. {RESPONSIBLE: Bram Vos}'), out = ctx('- (todo) [b1] Call the roofer on Monday. {RESPONSIBLE: sealed}');
  assert.match(formatContext(own), /OWN TASKS in this meeting, complete list \(1\):\)\n- \(todo\) \[b1\] Call the roofer on Monday\. \{RESPONSIBLE: Bram Vos\}\n/);
  assert.match(formatContext(room), /No task in this meeting is recorded as the user's/);
  assert.match(ASK_SYSTEM, /RESPONSIBLE: sealed\} means/);
  const ask = (q, c) => mockAsk(q, c, () => {});
  assert.match(await ask('我要做什么？', own), /你要做的：\n- Call the roofer on Monday\. \[M1:b1\]/);
  assert.match(await ask('What do I have to do?', room), /no task as yours/);
  assert.match(await ask('这周谁要交什么？', room), /Bram Vos/);
  for (const q of ['这周谁要交什么？', 'Who has to call the roofer?', 'roofer Monday?']) assert.ok(!/Bram|RESPONSIBLE|YOUR/.test(await ask(q, out)));
  assert.match(await ask('Who has to call the roofer?', out), /sealed for you/);
  const said = 'Call [M1:b1] and wait [M1:b2] [M1:b1], see [M2] and [M7:b1].', refs = [{ ref: 'M1' }, { ref: 'M2' }];
  assert.deepEqual([citedRefs(said, refs), citedBlocks(said, 'M1'), citedBlocks(said, 'M2')], [['M1', 'M2'], ['b1', 'b2'], []]);
});

test('a key from the page: tried, stored, used at once; never shown, never replaced, only from this computer', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ember-key-')), file = path.join(dir, 'deepseek.env'), log = [], tried = [];
  writeFileSync(file, 'LARES_AI_LLM_MODEL=deepseek-flash\nLARES_AI_LLM_KEY=\n');
  let answer = 401; const KEY = 'sk-0123456789abcdef0123';
  const cfg = { ...loadDeepSeekEnv(file, {}), key: '' };
  const keys = makeKeyStore({ file, cfg, checkKey: async (k) => { tried.push(k); if (!answer) throw new Error(`network ${k}`); return answer; } });
  const hub = await createHub({ dataDir: dir, llm: makeLLM({ cfg }), keys, log: (s) => log.push(s) }), port = await hub.listen(0), base = `http://127.0.0.1:${port}`;
  const put = (key, headers = { Origin: base }) => fetch(`${base}/api/key`, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ key }) }).then(async (r) => [r.status, await r.json()]);
  try {
    const c = client(base); await register(c, 'me');
    assert.equal((await c.call('/api/config')).data.key, 'missing');
    for (const p of ['/api/meetings', '/api/meetings/sample', '/api/ask']) { const r = await c.call(p, { method: 'POST', body: { transcript: T, question: 'x' } }); assert.deepEqual([r.status, r.data.error], [409, 'key_missing'], p); }
    assert.deepEqual(await put(KEY, {}), [403, { error: 'bad_origin' }]);
    assert.deepEqual(await put(KEY, { Origin: 'https://evil.example' }), [403, { error: 'bad_origin' }]);
    const rebound = await new Promise((ok, no) => { const r = http.request({ host: '127.0.0.1', port, path: '/api/key', method: 'PUT', headers: { Host: `evil.example:${port}`, Origin: `http://evil.example:${port}`, 'Content-Type': 'application/json' } }, (x) => { x.resume(); ok(x.statusCode); }); r.on('error', no); r.end(JSON.stringify({ key: KEY })); });
    assert.equal(rebound, 403, 'a name that points at this computer is not this computer');
    for (const bad of ['', 'short', 'sk-0123456789abc def', `${KEY}\nLARES_AI_LLM_BASE_URL=http://evil`, 7, null]) assert.deepEqual(await put(bad), [400, { error: 'bad_key' }]);
    assert.equal(tried.length, 0);
    assert.deepEqual(await put(KEY), [400, { error: 'key_refused' }]);
    answer = 0; assert.deepEqual(await put(KEY), [502, { error: 'key_unreachable' }]);
    assert.ok(!readFileSync(file, 'utf8').includes(KEY));
    answer = 200; assert.deepEqual(await put(` ${KEY} `), [200, { ok: true, model: 'deepseek-flash' }]);
    assert.deepEqual([loadDeepSeekEnv(file, {}).key, loadDeepSeekEnv(file, {}).model], [KEY, 'deepseek-flash']);
    const conf = (await c.call('/api/config')).data;
    assert.deepEqual([conf.key, conf.llm], ['ok', 'deepseek']);
    assert.deepEqual(await put('sk-another-key-0123456789'), [409, { error: 'key_present' }]);
    assert.equal((await fetch(`${base}/api/key`)).status, 401, 'nothing to read');
    assert.ok(!JSON.stringify([conf, log]).includes(KEY));
  } finally { await hub.close(); rmSync(dir, { recursive: true, force: true }); }
});
