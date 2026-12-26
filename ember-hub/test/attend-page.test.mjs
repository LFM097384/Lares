// The whole path with a platform page: the Teams stand-in in a real Chromium without a window → the hub → minutes. Joining, lobby, captions, the list of
// people that shares its place with the chat, the page's sound, pause, a parting, being removed.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { readFileSync, rmSync, existsSync } from 'node:fs';
import { client, register, waitReady, seal, REPO } from './helpers.mjs';
import { stubEngine, tempDir, until } from './record.helpers.mjs';
import { createHub } from '../server/app.mjs';
import { makeLLM } from '../server/llm.mjs';
import { available } from '../../ember-meet/browser.mjs';
import { createWebRoom } from '../../ember-meet/webroom.mjs';

const can = (await available()).ok, FX = path.join(REPO, 'ember-meet', 'test', 'fixtures');
async function start(t, query = '') {
  const web = http.createServer((q, r) => { const f = path.join(FX, path.basename(new URL(q.url, 'http://x').pathname)); if (!existsSync(f) || !f.endsWith('.html')) return r.writeHead(404).end(); r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'self' 'unsafe-inline'" }).end(readFileSync(f)); }); await new Promise((r) => web.listen(0, '127.0.0.1', r));
  const dir = tempDir('ember-page-'), rooms = [], logs = [], link = `http://localhost:${web.address().port}/teams-prejoin.html?nolauncher=1${query}`;
  const hub = await createHub({ dataDir: dir, llm: makeLLM({ mode: 'mock' }), engine: stubEngine(), log: (s) => logs.push(s), attendOpts: { makeRoom: (o) => { const r = createWebRoom({ ...o, meeting: { ...o.meeting, link }, pollMs: 80, late: 300, tracker: { stableMs: 300, supersededMs: 120 }, joinOpts: { stepMs: 60 } }); rooms.push(r); return r; }, waits: { tick: 50 } } });
  t.after(async () => { await hub.close(); web.close(); rmSync(dir, { recursive: true, force: true }); });
  const c = client(`http://127.0.0.1:${await hub.listen(0)}`), me = await register(c, 'me'), r = await c.call('/api/attend', { method: 'POST', body: { text: 'Topic: Roof\nhttps://teams.live.com/meet/9312345678901', lang: 'en', me: 'Ana' } }); assert.equal(r.status, 201, JSON.stringify(r.data));
  const see = async () => (await c.call(`/api/attend/${r.data.id}`)).data, state = (s, ms = 25_000) => until(async () => { const v = await see(); if (v.state !== s && v.state === 'failed') throw new Error(`${v.why}\n${logs.join('\n')}`); return v.state === s && v; }, ms), fx = (f, ...a) => rooms[0].page.evaluate(([n, x]) => window.fx[n](...x), [f, a]);
  const lobby = () => until(async () => (await see()).detail === 'lobby', 25_000); return { c, me, see, state, fx, rooms, logs, lobby };
}
const sourceOf = async (x, id) => { assert.equal((await waitReady(x.c, id)).status, 'review'); return (await seal.openBox(x.me, (await x.c.call(`/api/meetings/${id}/draft`)).data.box, { context: `draft:${id}` })).source; };

test('a platform page from the link to two drafts', { skip: !can && 'no Chromium', timeout: 120_000 }, async (t) => {
  const x = await start(t); await x.lobby(); assert.equal(await x.rooms[0].page.evaluate(() => navigator.webdriver), true, 'it does not hide that it is automated');
  await x.fx('admit'); await x.state('in'); assert.match((await x.fx('sent'))[0] ?? await until(async () => (await x.fx('sent'))[0]), /Ember Notes/); assert.equal(x.rooms[0].facts.audio, true);
  await x.fx('people', ['Ana (Organizer)', 'Bo', 'Cleo (Guest)', 'Dan', 'Ember Notes (Guest)']); await until(async () => (await x.see()).people.length === 4); assert.deepEqual((await x.see()).people.map((p) => p.name).sort(), ['Ana', 'Bo', 'Cleo', 'Dan']);
  let peak = 0; x.rooms[0].on('audio', (p) => { for (const v of p) peak = Math.max(peak, v); }); await x.fx('tone', true); await until(() => peak > 1000, 10_000); await x.fx('tone', false);
  const i = await x.fx('caption', 'Cleo (Guest)', 'The roof repair'); await x.fx('setCaption', i, 'The roof repair must be finished by the end of June.'); await x.fx('caption', 'Dan', 'I will ask the printer for a new offer by Friday.'); await until(async () => (await x.see()).tail.length === 2);
  await x.fx('chat', 'Bo', 'Ember pause'); await x.state('paused'); const s = await x.fx('caption', 'Bo', 'Between us, Zephyrine will be sold.'); await new Promise((r) => setTimeout(r, 500)); await x.fx('chat', 'Cleo', 'Ember resume'); await x.state('in'); await x.fx('setCaption', s, 'Between us, Zephyrine will be sold.'); await new Promise((r) => setTimeout(r, 900)); assert.equal((await x.see()).tail.length, 2, 'the pause left nothing');
  await x.fx('people', ['Ana', 'Bo', 'Ember Notes']); await x.state('parted'); await new Promise((r) => setTimeout(r, 1100)); await x.fx('chat', 'Ana', 'Ember resume'); await x.state('in'); await new Promise((r) => setTimeout(r, 500));
  await x.fx('caption', 'Ana', 'We lower the salary budget by two percent in March.'); await x.fx('caption', 'Bo', 'I will write the letter about the salary budget on Monday.'); await until(async () => (await x.see()).tail.some((l) => /letter/.test(l.text))); await x.fx('removed'); const v = await x.state('done'); assert.equal(v.meetings.length, 2, x.logs.join('\n')); assert.ok(x.logs.some((l) => /ended: removed/.test(l))); assert.equal(x.rooms.length, 1);
  const [a, b] = [await sourceOf(x, v.meetings[0].id), await sourceOf(x, v.meetings[1].id)]; assert.equal(a.present.length, 4); assert.deepEqual([...b.present].sort(), ['Ana', 'Bo']); assert.ok(!/Zephyrine|salary/.test(JSON.stringify(a))); assert.ok(!/roof|Cleo|Dan|Zephyrine/.test(JSON.stringify(b)));
});
test('the host says no: one attempt', { skip: !can && 'no Chromium', timeout: 60_000 }, async (t) => { const x = await start(t); await x.lobby(); await x.fx('deny'); assert.equal((await until(async () => { const v = await x.see(); return v.state === 'failed' && v; }, 20_000)).why, 'denied'); assert.equal(x.rooms.length, 1); });
