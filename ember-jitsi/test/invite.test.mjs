// 邀请服务(invite/):邀请码校验、错码限流、房间 / 主机校验、并发上限、bot 进程生命周期、HTTP API。
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { checkCode, FailLimiter, parseRoom, langOf, BotManager, botEnv } from '../invite/lib.mjs';
import { createInviteApp } from '../invite/server.mjs';
import { tick, until } from './_util.mjs';

const J = 'https://107.173.80.39';
const CODE = 'correct-horse-battery-staple';

test('checkCode: exact match only, constant-time via equal-length digests, unset/short code rejects all', () => {
  assert.equal(checkCode(CODE, CODE), true);
  assert.equal(checkCode(`${CODE} `, CODE), false);
  assert.equal(checkCode('correct-horse', CODE), false);
  assert.equal(checkCode('', CODE), false);
  assert.equal(checkCode(undefined, CODE), false);
  assert.equal(checkCode('', ''), false, 'unset code never matches');
  assert.equal(checkCode('short', 'short'), false, 'codes < 8 chars are refused');
});

test('FailLimiter: 5 wrong codes per source per window, global cap, window expiry', () => {
  let now = 0;
  const l = new FailLimiter({ maxFails: 5, windowMs: 1000, globalMaxFails: 8, clock: () => now });
  for (let i = 0; i < 5; i++) { assert.equal(l.check('a').ok, true); l.fail('a'); }
  const c = l.check('a');
  assert.equal(c.ok, false);
  assert.ok(c.retryAfterSec >= 1);
  assert.equal(l.check('b').ok, true, 'other sources unaffected');
  for (let i = 0; i < 3; i++) l.fail(`x${i}`);
  assert.equal(l.check('fresh').ok, false, 'global cap (8) reached');
  now = 1001;
  assert.equal(l.check('a').ok, true, 'window expired');
  assert.equal(l.check('fresh').ok, true);
});

test('parseRoom: bare names and links on this Jitsi host only', () => {
  assert.equal(parseRoom('my-room', J), 'my-room');
  assert.equal(parseRoom('  Team.Sync_2 ', J), 'Team.Sync_2');
  assert.equal(parseRoom('https://107.173.80.39/my-room', J), 'my-room');
  assert.equal(parseRoom('https://107.173.80.39/my-room?jwt=x#config.startWithAudioMuted=true', J), 'my-room');
  assert.equal(parseRoom('https://107.173.80.39:443/abc/', J), 'abc');
  assert.equal(parseRoom('107.173.80.39/abc', J), 'abc');
  const bad = (s, code) => assert.throws(() => parseRoom(s, J), (e) => e.code === code, `${s} → ${code}`);
  bad('https://meet.jit.si/my-room', 'other_host');
  bad('https://107.173.80.39.evil.com/my-room', 'other_host');
  bad('https://evil.com/107.173.80.39/x', 'other_host');
  bad('https://107.173.80.39:8443/my-room', 'other_host');
  bad('meet.jit.si/my-room', 'other_host');
  bad('https://user:pw@107.173.80.39/r', 'bad_url');
  bad('javascript:alert(1)', 'bad_url');
  bad('file:///etc/passwd', 'bad_url');
  bad('https://107.173.80.39/', 'bad_room');
  bad('https://107.173.80.39/a/b', 'bad_room');
  bad('', 'bad_room');
  bad('房间', 'bad_room');
  bad('a b', 'bad_room');
  bad('../etc', 'bad_room');
  bad('x'.repeat(65), 'bad_room');
  bad('ember', 'bad_room');
  bad('--asr', 'bad_room');
  assert.equal(langOf(undefined), 'auto');
  assert.equal(langOf('ZH'), 'zh');
  assert.throws(() => langOf('fr'));
});

// ── 假 bot 子进程 ──
class FakeChild extends EventEmitter {
  constructor(room, { autoReady = true, exitOnStop = true } = {}) {
    super();
    this.room = room;
    this.stdout = new PassThrough();
    this.stdin = { lines: [], write: (l) => { this.stdin.lines.push(l); if (exitOnStop && /"stop"/.test(l)) setTimeout(() => this.exit(0), 5); return true; } };
    this.killed = [];
    if (autoReady) setTimeout(() => this.ev({ ev: 'ready', room }), 5);
  }
  ev(o) { this.stdout.write(`${JSON.stringify(o)}\n`); }
  kill(sig) { this.killed.push(sig); if (sig === 'SIGKILL' || sig === 'SIGTERM') setTimeout(() => this.exit(null, sig), 1); }
  exit(code, sig = null) { if (this.exited) return; this.exited = true; this.emit('exit', code, sig); }
}

function mgr(opts = {}, childOpts = {}) {
  const spawned = [];
  const m = new BotManager({ max: 2, readyTimeoutMs: 300, stopGraceMs: 50, ...opts, spawnBot: (room, lang) => { const c = new FakeChild(room, childOpts); c.lang = lang; spawned.push(c); return c; } });
  return { m, spawned };
}

test('BotManager: joins on {ev:ready}, one bot per room (case-insensitive), at most 2 at once', async () => {
  const { m, spawned } = mgr();
  assert.deepEqual(await m.start('r1', 'zh'), { status: 'joined', room: 'r1' });
  assert.equal(spawned[0].lang, 'zh');
  assert.equal(m.status('R1').state, 'joined');
  assert.equal((await m.start('R1')).status, 'already');
  assert.equal(spawned.length, 1);
  assert.equal((await m.start('r2')).status, 'joined');
  const busy = await m.start('r3');
  assert.equal(busy.status, 'busy');
  assert.equal(busy.max, 2);
  assert.equal(spawned.length, 2, 'no third process spawned');
  // 并发同房间:第二个请求等第一个 ready,得到 already
  await m.stop('r2');
  const [a, b] = await Promise.all([m.start('r4'), m.start('r4')]);
  assert.deepEqual([a.status, b.status].sort(), ['already', 'joined']);
  assert.equal(spawned.length, 3);
  assert.deepEqual(m.list().map((x) => x.room).sort(), ['r1', 'r4']);
});

test('BotManager lifecycle: leave sends {"cmd":"stop"} and frees the slot; crash before ready → error; hang → timeout kill', async () => {
  const { m, spawned } = mgr();
  await m.start('r1');
  const r = await m.stop('r1');
  assert.equal(r.status, 'left');
  assert.deepEqual(spawned[0].stdin.lines, ['{"cmd":"stop"}\n']);
  assert.equal(m.status('r1').state, 'none');
  assert.equal(m.count, 0);
  assert.equal((await m.stop('nope')).status, 'none');

  // bot 自己退出(会议空了 / 超时长)→ 名额释放
  await m.start('r2');
  spawned[1].exit(0);
  await until(() => m.count === 0, 1000, 'slot freed');

  // 进会前崩溃
  const { m: m2, spawned: s2 } = mgr({}, { autoReady: false });
  const p = m2.start('bad');
  await tick(5);
  s2[0].ev({ ev: 'error', message: 'start_failed: boom' });
  s2[0].exit(1);
  const res = await p;
  assert.equal(res.status, 'error');
  assert.match(res.error, /boom/);
  assert.equal(m2.count, 0);

  // 一直不 ready → 超时,SIGTERM
  const { m: m3, spawned: s3 } = mgr({}, { autoReady: false });
  const t = await m3.start('hang');
  assert.deepEqual(t, { status: 'error', error: 'ready_timeout' });
  await until(() => m3.count === 0, 1000, 'hung bot reaped');
  assert.deepEqual(s3[0].killed, ['SIGTERM']);

  // stop 时不理 stdin → 宽限期后 SIGTERM
  const { m: m4, spawned: s4 } = mgr({}, { exitOnStop: false });
  await m4.start('stubborn');
  await m4.stop('stubborn');
  assert.deepEqual(s4[0].killed, ['SIGTERM']);
  assert.equal(m4.count, 0);
});

test('botEnv: drops the invite code and any DASHSCOPE variable, keeps DeepSeek vars', () => {
  const e = botEnv({ EMBER_INVITE_CODE: 'x', LARES_DASHSCOPE_API_KEY: 'y', DASHSCOPE_API_KEY: 'z', LARES_AI_LLM_KEY: 'k', EMBER_JITSI_DEBUG_TRANSCRIPTS: '1', PATH: '/bin' }, { EMBER_JITSI_ASR: 'whisper' });
  assert.deepEqual(Object.keys(e).sort(), ['EMBER_JITSI_ASR', 'LARES_AI_LLM_KEY', 'PATH']);
});

// ── HTTP ──
async function app(t, { manager } = {}) {
  const calls = [];
  const fake = manager ?? {
    max: 2, count: 0,
    status: (room) => ({ state: room === 'busyroom' ? 'joined' : 'none' }),
    start: async (room, lang) => { calls.push(['start', room, lang]); return { status: 'joined', room }; },
    stop: async (room) => { calls.push(['stop', room]); return { status: 'left', room }; },
  };
  const srv = http.createServer(createInviteApp({ env: { EMBER_INVITE_CODE: CODE, EMBER_INVITE_JITSI_URL: J }, manager: fake, log: () => {} }));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => srv.close(r)));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = async (p, body, headers = {}) => { const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }); return { status: r.status, j: await r.json() }; };
  return { base, post, calls };
}

test('HTTP: page under /ember/ (Chinese UI, CSP), invite/leave need the code, other hosts rejected, wrong codes rate-limited', async (t) => {
  const { base, post, calls } = await app(t);
  const page = await fetch(`${base}/ember/?room=abc`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
  const html = await page.text();
  assert.match(html, /邀请炉灵/);
  assert.match(html, /让炉灵离开/);
  assert.match(html, /自动[\s\S]*中文[\s\S]*English/);
  assert.match(html, /https:\/\/107\.173\.80\.39/);
  assert.match(await (await fetch(`${base}/ember/app.js`)).text(), /searchParams|URLSearchParams/);

  let r = await post('/ember/api/invite', { room: 'https://107.173.80.39/team-a', code: CODE, lang: 'zh' });
  assert.equal(r.status, 200);
  assert.equal(r.j.status, 'joined');
  assert.equal(r.j.meetingUrl, `${J}/team-a`);
  assert.deepEqual(calls[0], ['start', 'team-a', 'zh']);

  r = await post('/ember/api/invite', { room: 'https://meet.jit.si/x', code: CODE });
  assert.equal(r.status, 400);
  assert.equal(r.j.error, 'other_host');
  r = await post('/ember/api/leave', { room: 'team-a', code: CODE });
  assert.equal(r.j.status, 'left');

  const s = await (await fetch(`${base}/ember/api/status?room=busyroom`)).json();
  assert.equal(s.state, 'joined');

  // 错码:每个来源 5 次后 429,对的码也不行(直到窗口过期)
  for (let i = 0; i < 5; i++) { r = await post('/ember/api/invite', { room: 'team-b', code: `wrong${i}` }, { 'x-real-ip': '203.0.113.9' }); assert.equal(r.status, 403); assert.equal(r.j.error, 'bad_code'); }
  r = await post('/ember/api/invite', { room: 'team-b', code: CODE }, { 'x-real-ip': '203.0.113.9' });
  assert.equal(r.status, 429);
  assert.equal(r.j.error, 'rate_limited');
  r = await post('/ember/api/invite', { room: 'team-b', code: CODE }, { 'x-real-ip': '203.0.113.10' });
  assert.equal(r.status, 200, 'other source still works');
  assert.equal(calls.filter((c) => c[1] === 'team-b').length, 1, 'no bot started for wrong codes');

  // 非 JSON(表单 CSRF)拒绝
  const f = await fetch(`${base}/ember/api/invite`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `room=x&code=${CODE}` });
  assert.equal(f.status, 415);
});

test('HTTP + BotManager: concurrency limit surfaces as 429 busy', async (t) => {
  const { m } = mgr();
  const { post } = await app(t, { manager: m });
  assert.equal((await post('/api/invite', { room: 'a', code: CODE })).j.status, 'joined');
  assert.equal((await post('/api/invite', { room: 'b', code: CODE })).j.status, 'joined');
  const r = await post('/api/invite', { room: 'c', code: CODE });
  assert.equal(r.status, 429);
  assert.equal(r.j.error, 'busy');
  assert.equal((await post('/api/invite', { room: 'A', code: CODE })).j.status, 'already');
  await m.stopAll();
  assert.equal(m.count, 0);
});
