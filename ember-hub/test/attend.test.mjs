// Ember in a meeting, without a meeting: a room that does what the test says. Attendance, pause, a parting, removal, voices without names.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { startHub, client, register, seal } from './helpers.mjs';
import { stubEngine, until, tempDir } from './record.helpers.mjs';
import { Ear } from '../server/attend/ear.mjs';
import { openBox } from '../../ember/seal/box.mjs';

/** The stand-in engine, with voices that go on where they stopped, as the real process does. */
function engineWithMemory(o) { const e = stubEngine(o), v = e.voices, out = new Map(); e.voices = async (j) => { const from = out.get(j.rec) || 0, m = (await v(j)).masks; out.set(j.rec, Math.max(from, m.length)); return { from, masks: m.subarray(from) }; }; return e; }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
class Room extends EventEmitter {
  constructor(o, facts) { super(); this.o = o; this.facts = { chat: true, captions: true, audio: false, people: true, ...facts }; this.said = []; this.muted = false; this.left = 0; this.joins = 0; }
  async join() { this.joins++; this.emit('state', 'lobby'); await new Promise((ok, no) => { this.admit = ok; this.refuse = (code) => no(Object.assign(new Error(code), { code })); }); }
  quiet(on) { this.muted = on; }
  async say(t) { this.said.push(t); return true; }
  async leave() { this.left++; }
  here(...names) { this.emit('presence', names); }
  cap(name, text) { if (!this.muted) this.emit('said', { name, text, at: Date.now() }); }
  chat(name, text) { this.emit('chat', { name, text }); }
}
const LINK = 'https://meeting.tencent.com/dm/AbCdEfGh1234', INVITE = `Ana 邀请您参加腾讯会议\n会议主题：Budget round\n会议时间：2026/12/28 10:00-11:00 (GMT+08:00)\n${LINK}\n#腾讯会议：123-456-789`;
async function hub(t, { facts, waits = {}, engine = engineWithMemory(), llm, dataDir, platform = 'tencent' } = {}) {
  const rooms = [], logs = [];
  const { createHub } = await import('../server/app.mjs'), { makeLLM } = await import('../server/llm.mjs'), dir = dataDir || tempDir('ember-attend-');
  const make = async () => { const h = await createHub({ dataDir: dir, llm: llm || makeLLM({ mode: 'mock' }), engine, log: (s) => logs.push(s), attendOpts: { makeRoom: (o) => { const r = new Room(o, facts); rooms.push(r); return r; }, waits: { tick: 40, plan: 60, ...waits }, earStep: 16000 } }); return { h, base: `http://127.0.0.1:${await h.listen(0)}` }; };
  let { h, base } = await make(); t.after(async () => { await h.close(); rmSync(dir, { recursive: true, force: true }); });
  const c = client(base), who = await register(c, 'Ana');
  const go = async (body = {}) => { const r = await c.call('/api/attend', { method: 'POST', body: { text: INVITE, lang: 'en', me: 'Ana', ...body } }); assert.equal(r.status, 201, JSON.stringify(r.data)); await sleep(20); return r.data.id; };
  const see = async (id) => (await c.call(`/api/attend/${id}`)).data;
  return { h: () => h, c, who, rooms, logs, dir, go, see, restart: async (between) => { await h.close(); between?.(); ({ h, base } = await make()); return client(base); }, state: (id, s, ms) => until(async () => { const v = await see(id); return v.state === s && v; }, ms) };
}
const draft = async (x, id) => { await until(async () => (await x.c.call(`/api/meetings/${id}`)).data.status === 'review', 20_000); const { data } = await x.c.call(`/api/meetings/${id}/draft`); return openBox(x.who, data.box, { context: `draft:${id}` }); };
const all = (d) => JSON.stringify(d.source);

test('reading what was pasted: an invitation, a bare address, nothing', async (t) => {
  const x = await hub(t);
  assert.equal((await x.c.call('/api/config')).data.attend, true);
  const r = (await x.c.call('/api/attend/read', { method: 'POST', body: { text: INVITE } })).data.found;
  assert.deepEqual([r.platform, r.title, r.start, r.code, r.password], ['tencent', 'Budget round', '2026-12-28T02:00:00.000Z', '123456789', false]);
  assert.equal((await x.c.call('/api/attend/read', { method: 'POST', body: { text: 'see you tomorrow' } })).data.why, 'no_link');
  const bad = await x.c.call('/api/attend', { method: 'POST', body: { text: 'see you' } }); assert.equal(bad.status, 400);
  assert.equal((await client('http://127.0.0.1:' + x.h().server.address().port).call('/api/attend')).status, 401);
});

test('lobby → in → pause → resume → asked to leave: minutes in review, silent people present, nothing from the pause', async (t) => {
  const asked = [], x = await hub(t), id = await x.go(), r = x.rooms[0];
  await until(async () => (await x.see(id)).detail === 'lobby');
  r.admit(); await x.state(id, 'in');
  assert.match(r.said[0], /Ember Notes.*keep no audio.*Ember leave/); assert.equal(r.o.name, 'Ember Notes');
  r.here('Ana', 'Bo', 'Cleo'); await sleep(30);
  r.cap('Ana', 'We agreed to repair the roof before the end of June.'); r.cap('Bo', 'I will ask the printer for a new offer by Friday.');
  r.chat('Bo', 'nice weather today'); await sleep(30); assert.equal(r.said.length, 1, 'silent when not addressed');
  r.chat('Bo', 'Ember pause'); await x.state(id, 'paused'); assert.equal(r.muted, true); assert.match(r.said[1], /not listening/);
  r.emit('said', { name: 'Bo', text: 'The secret merger with Zephyrine is off the record.', at: Date.now() }); // even if the page delivers it
  await sleep(60); r.chat('Cleo', 'Ember resume'); await x.state(id, 'in');
  await sleep(700); r.cap('Ana', 'The next meeting is on Monday at ten.');
  const v = await x.see(id); assert.equal(v.tail.length, 3); assert.deepEqual(v.people.map((p) => [p.name, p.here]), [['Ana', true], ['Bo', true], ['Cleo', true]]);
  r.chat('Cleo', '@Ember leave'); const d = await x.state(id, 'done'); assert.equal(r.left, 1); assert.match(r.said.at(-1), /leaving/);
  assert.equal(d.meetings.length, 1); assert.equal(existsSync(path.join(x.dir, 'attend', id)), false, 'its own notes are gone');
  const s = await draft(x, d.meetings[0].id); assert.deepEqual([...s.source.present].sort(), ['Ana', 'Bo', 'Cleo']); assert.ok(!all(s).includes('Zephyrine')); assert.equal(s.source.attended.length, 3);
  assert.equal(x.rooms.length, 1); assert.ok(!x.logs.join('\n').match(/roof|Zephyrine|Bo\b/), 'the log quotes nobody'); void asked;
});

test('several leave and two go on: it stops by itself, asks, and what follows is another meeting', async (t) => {
  const x = await hub(t), id = await x.go(), r = x.rooms[0]; r.admit(); await x.state(id, 'in');
  r.here('Ana', 'Bo', 'Cleo', 'Dan'); await sleep(30);
  r.cap('Cleo', 'The roof repair must be finished by the end of June.'); r.cap('Dan', 'I will ask the printer for a new offer by Friday.');
  await sleep(1100); r.here('Ana', 'Bo', 'Cleo', 'Dan'); r.here('Ana', 'Bo'); r.here('Ana', 'Bo'); await x.state(id, 'parted');
  assert.equal(r.muted, true); assert.match(r.said.at(-1), /Several people have left/);
  r.emit('said', { name: 'Ana', text: 'Between us, nobody should hear about Quillon.', at: Date.now() });
  await sleep(1100); r.chat('Bo', 'Ember resume'); await x.state(id, 'in'); assert.match(r.said.at(-1), /separate notes/);
  r.cap('Ana', 'We should lower the salary budget by two percent in March.'); r.cap('Bo', 'I will write the letter about the salary budget on Monday.');
  await sleep(50); r.emit('gone', 'ended'); const d = await x.state(id, 'done'); assert.equal(d.meetings.length, 2, x.logs.join('\n'));
  const [a, b] = [await draft(x, d.meetings[0].id), await draft(x, d.meetings[1].id)];
  assert.deepEqual([...a.source.present].sort(), ['Ana', 'Bo', 'Cleo', 'Dan']); assert.deepEqual([...b.source.present].sort(), ['Ana', 'Bo']);
  assert.ok(/roof/.test(all(a)) && !/salary|Quillon/.test(all(a))); assert.ok(/salary/.test(all(b)) && !/roof|printer|Quillon|Cleo|Dan/.test(all(b)));
});

test('nobody answers after the parting: it goes, and only the first part is written', async (t) => {
  const x = await hub(t, { waits: { parted: 0.3 } }), id = await x.go(), r = x.rooms[0]; r.admit(); await x.state(id, 'in');
  r.here('Ana', 'Bo', 'Cleo', 'Dan'); r.cap('Cleo', 'The roof repair must be finished by the end of June.'); await sleep(50); r.here('Ana', 'Bo', 'Cleo', 'Dan'); r.here('Ana', 'Bo'); r.here('Ana', 'Bo');
  const d = await x.state(id, 'done'); assert.equal(d.meetings.length, 1); assert.equal(r.left, 1);
});

test('everybody back after a dropped connection: the same meeting goes on', async (t) => {
  const x = await hub(t), id = await x.go(), r = x.rooms[0]; r.admit(); await x.state(id, 'in');
  r.here('Ana', 'Bo', 'Cleo', 'Dan'); r.cap('Cleo', 'The roof repair must be finished by the end of June.'); await sleep(50); r.here('Ana', 'Bo'); r.here('Ana', 'Bo'); await x.state(id, 'parted');
  r.here('Ana', 'Bo', 'Cleo', 'Dan'); await x.c.call(`/api/attend/${id}/resume`, { method: 'POST', body: {} }); await x.state(id, 'in'); assert.doesNotMatch(r.said.at(-1), /separate/);
  await sleep(700); r.cap('Dan', 'I will ask the printer for a new offer by Friday.'); await sleep(30); r.emit('gone', 'ended'); assert.equal((await x.state(id, 'done')).meetings.length, 1);
});

test('refused: said so, not tried again; removed: what was heard is written, not tried again; alone: it goes', async (t) => {
  const x = await hub(t, { waits: { alone: 0.2 } }); let id = await x.go(); x.rooms[0].refuse('denied'); assert.equal((await x.state(id, 'failed')).why, 'denied');
  id = await x.go(); x.rooms[1].admit(); await x.state(id, 'in'); x.rooms[1].here('Ana', 'Bo'); x.rooms[1].cap('Bo', 'We agreed to repair the roof before the end of June.'); await sleep(20); x.rooms[1].emit('gone', 'removed'); await x.state(id, 'done');
  id = await x.go(); x.rooms[2].admit(); await x.state(id, 'in'); x.rooms[2].here('Ana', 'Bo'); x.rooms[2].cap('Bo', 'We agreed to repair the roof before the end of June.'); x.rooms[2].here(); x.rooms[2].here(); await x.state(id, 'done'); assert.equal(x.rooms[2].left, 1);
  await sleep(200); assert.equal(x.rooms.length, 3); assert.ok(x.rooms.every((r) => r.joins === 1));
});

test('a question gets a short answer without names, from what the person asking has heard', async (t) => {
  const seen = [], llm = { mode: 'mock', model: 'm', ask: null, gate: { chat: async (m) => { seen.push(m); return { text: 'Bo said Friday. See https://x.y' }; } } };
  const x = await hub(t, { llm }), id = await x.go(), r = x.rooms[0]; r.admit(); await x.state(id, 'in');
  r.here('Ana', 'Bo'); r.cap('Bo', 'We ship on Friday.'); await sleep(5600); r.here('Ana', 'Bo', 'Late Larry'); await sleep(20);
  r.chat('Ana', 'Ember, which day did we settle on?'); await until(() => r.said.length > 1); assert.equal(r.said[1], 'someone said Friday. See'); assert.ok(seen[0][1].content.includes('We ship on Friday') && !/\bBo\b/.test(seen[0][1].content));
  r.chat('Late Larry', 'Ember, what was decided?'); await until(() => r.said.length > 2); assert.match(r.said[2], /haven't noted/); assert.equal(seen.length, 1);
});

test('no captions, one sound for all: words from the recogniser, names from who the page shows speaking, the rest is asked', async (t) => {
  const x = await hub(t, { facts: { captions: false, audio: true, chat: false } }), id = await x.go(), r = x.rooms[0]; r.admit(); await x.state(id, 'in'); r.here('Ana', 'Bo');
  const pcm = new Int16Array(1600).map((_, i) => 4000 * Math.sin(i / 5)), real = Date.now; let fake = real(); t.after(() => { Date.now = real; });
  Date.now = () => fake; // 60 seconds of sound in a moment; the first voice (0-4 s, 8-12 s, …) is shown as Ana, the second is never shown
  for (let k = 0; k < 600; k++) { fake += 100; const s = k / 10; if (k % 7 === 0) r.emit('speaking', Math.floor(s / 4) % 2 ? [] : ['Ana']); r.emit('audio', pcm); if (k % 50 === 0) await new Promise((ok) => setImmediate(ok)); }
  const files = () => readdirSync(path.join(x.dir, 'attend', id)).filter((f) => f.endsWith('.pcm')); assert.equal(files().length, 1);
  await sleep(200); const bytes = readFileSync(path.join(x.dir, 'attend', id, files()[0])); assert.ok(bytes.subarray(0, 32000).every((b) => b === 0), 'sound that has been read is wiped');
  r.emit('gone', 'ended'); const v = await x.state(id, 'naming'); assert.equal(files().length, 0, 'no sound left'); assert.equal(v.voices.length, 1); assert.deepEqual(v.known.sort(), ['Ana', 'Bo']); assert.ok(v.voices[0].said.length);
  Date.now = real; const w = await x.c.call(`/api/attend/${id}/write`, { method: 'POST', body: { names: { [v.voices[0].id]: 'Bo' }, title: 'Roof' } }); assert.equal(w.status, 200); assert.equal(w.data.state, 'done', x.logs.join('\n'));
  const s = await draft(x, w.data.meetings[0].id); assert.deepEqual([...s.source.speakers].sort(), ['Ana', 'Bo']);
});

test('planned for later: waits, joins at the time; a crash in the meeting keeps what was heard', async (t) => {
  const x = await hub(t), d = new Date(Date.now() + 86_400_000), day = d.toISOString().slice(0, 10).replace(/-/g, '/');
  const id = await x.go({ text: `会议时间：${day} 10:00-11:00 (GMT+08:00)\n${LINK}`, later: true }); assert.equal((await x.see(id)).state, 'planned'); assert.equal(x.rooms.length, 0);
  await x.restart(); assert.deepEqual(readdirSync(path.join(x.dir, 'attend')), [id], 'the plan survives a restart');
  const f = path.join(x.dir, 'attend', id, 'visit.json'), { writeFileSync } = await import('node:fs'), m = JSON.parse(readFileSync(f, 'utf8'));
  await x.restart(() => writeFileSync(f, JSON.stringify({ ...m, startsAt: new Date(Date.now() - 1000).toISOString() }))); await until(() => x.rooms.length === 1);
  x.rooms[0].admit(); await sleep(60); x.rooms[0].here('Ana', 'Bo'); x.rooms[0].cap('Bo', 'We agreed to repair the roof before the end of June.'); await sleep(30);
  await x.restart(); const v = JSON.parse(readFileSync(f, 'utf8')); assert.equal(v.state, 'held'); assert.equal(v.text.lines.length, 1); assert.equal(x.rooms.length, 1, 'it does not go back in by itself');
});

test('ear: a crash of the voices process and an engine that fails lose little, and the file always goes', async () => {
  const dir = tempDir('ember-ear-'), engine = engineWithMemory({ fail: 1 }), e = new Ear({ engine, dir, key: 'k', voices: true, step: 16000 });
  const pcm = new Int16Array(16000).fill(2000); for (let i = 1; i <= 90; i++) { e.push(pcm, i); if (i === 60) { await sleep(30); const v = engine.voices; let once = true; engine.voices = async (j) => { if (once) { once = false; return { from: 0, masks: Buffer.alloc(5) }; } return v(j); }; } if (i % 10 === 0) await sleep(20); }
  await sleep(900); await e.close(); const l = e.lines(); assert.ok(l.length > 10); assert.ok(l.every((x, i) => !i || x.from >= l[i - 1].from - 4)); assert.ok(l.at(-1).to > 85); assert.equal(e.missed, 0); assert.deepEqual(readdirSync(dir), []); rmSync(dir, { recursive: true });
});
void seal; void startHub;
