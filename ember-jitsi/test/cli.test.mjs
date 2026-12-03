import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, scopeOf, meteredAsr, main, UsageError, EXIT, asrFromEnv, llmFromEnv, asrKindOf, runEmberJitsi } from '../index.mjs';
import { insecureFromEnv } from '../bridge.mjs';
import { MockAsr } from '../../ember/index.mjs';
import { playwrightCandidates, chromiumFallbacks } from '../deps.mjs';
import { FakeBridge, until } from './_util.mjs';

test('parseArgs: values and validation', () => {
  assert.deepEqual(parseArgs(['--room', 'abc', '--k', '3', '--url', 'https://meet.example', '--asr', 'mock', '--memory-dir', 'd', '--scope', 's', '--convener-name', '张伟', '--headful']),
    { room: 'abc', k: 3, url: 'https://meet.example', asr: 'mock', memoryDir: 'd', scope: 's', convenerName: '张伟', headful: true });
  assert.deepEqual(parseArgs(['-h']), { help: true });
  assert.deepEqual(parseArgs([]), {});
  for (const bad of [
    ['--room'], ['--room', '--k', '2'], ['--k', '0'], ['--k', '21'], ['--k', '1.5'], ['--k', 'x'],
    ['--room', 'bad room'], ['--room', '房间'], ['--room', 'x'.repeat(65)], ['--asr', 'vosk'],
    ['--url', 'ftp://x'], ['--url', 'not a url'], ['--bogus'],
  ]) assert.throws(() => parseArgs(bad), UsageError, JSON.stringify(bad));
});

test('scopeOf: stable, host-scoped, case-insensitive on room', () => {
  const s = scopeOf('https://meet.example', 'Team.Room');
  assert.match(s, /^[0-9a-f]{24}$/);
  assert.equal(s, scopeOf('https://meet.example', 'Team.Room'));
  assert.equal(s, scopeOf('https://meet.example/other/path', 'team.room'));
  assert.notEqual(s, scopeOf('https://other.example', 'team.room'));
  assert.notEqual(s, scopeOf('https://meet.example', 'team.room2'));
});

test('meteredAsr: emits asr_final {ev, endpoint, chars} without text; passes text on', async () => {
  assert.equal(meteredAsr(null, () => {}), null);
  const evs = [];
  const finals = [];
  const fake = { warmed: 0, warmup() { this.warmed += 1; }, open(o) { setTimeout(() => o.onFinal('秘密的原话'), 0); return { send() {}, close() {} }; } };
  const m = meteredAsr(fake, (e) => evs.push(e));
  m.warmup();
  assert.equal(fake.warmed, 1);
  m.open({ identity: 'ep1', onFinal: (t) => finals.push(t) });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(evs, [{ ev: 'asr_final', endpoint: 'ep1', chars: 5 }]);
  assert.deepEqual(finals, ['秘密的原话']);
  // emit throwing does not break transcription
  const m2 = meteredAsr(fake, () => { throw new Error('x'); });
  const f2 = [];
  m2.open({ identity: 'ep2', onFinal: (t) => f2.push(t) });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(f2, ['秘密的原话']);
});

test('asrFromEnv / llmFromEnv: no key → no network objects', async () => {
  assert.equal(await asrFromEnv('none', {}), null);
  assert.ok(await asrFromEnv('mock', {}) instanceof MockAsr);
  await assert.rejects(asrFromEnv('dashscope', {}), UsageError);
  assert.equal(await llmFromEnv({}), null);
});

test('main: missing --room → 2 with {ev:exit,code:2}', async () => {
  const out = [];
  const code = await main([], {}, { out: (e) => out.push(e), run: () => { throw new Error('should not run'); } });
  assert.equal(code, EXIT.BAD_ARGS);
  assert.ok(out.some((e) => e.ev === 'error' && /--room/.test(e.message)));
  assert.deepEqual(out.at(-1), { ev: 'exit', code: 2 });
  const out2 = [];
  assert.equal(await main(['--k', 'zz'], {}, { out: (e) => out2.push(e) }), 2);
  assert.deepEqual(out2.at(-1), { ev: 'exit', code: 2 });
});

test('main: run() UsageError → 2, other error → 1', async () => {
  const out = [];
  assert.equal(await main(['--room', 'r'], {}, { out: (e) => out.push(e), run: async () => { throw new UsageError('LARES_DASHSCOPE_API_KEY missing'); } }), 2);
  assert.deepEqual(out.at(-1), { ev: 'exit', code: 2 });
  assert.equal(await main(['--room', 'r'], {}, { out: (e) => out.push(e), run: async () => { throw new Error('no chromium'); } }), 1);
  assert.ok(out.some((e) => e.ev === 'error' && /start_failed/.test(e.message)));
  assert.deepEqual(out.at(-1), { ev: 'exit', code: 1 });
});

test('main: stdin {"cmd":"stop"} → bot.stop → exit 0', async () => {
  const stdin = new PassThrough();
  const out = [];
  let opts = null;
  let stops = 0;
  const run = async (o) => {
    opts = o;
    let resolve;
    const done = new Promise((r) => { resolve = r; });
    o.emit({ ev: 'ready' });
    return { done, stop: (code) => { stops += 1; resolve(code); return done; } };
  };
  const p = main(['--room', 'r1', '--k', '2', '--asr', 'mock'], { EMBER_JITSI_ASR: 'dashscope' }, { stdin, out: (e) => out.push(e), run });
  await new Promise((r) => setTimeout(r, 10));
  stdin.write('not json\n');
  stdin.write('{"cmd":"other"}\n');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(stops, 0);
  stdin.write('{"cmd":"stop"}\n');
  assert.equal(await p, 0);
  assert.equal(stops, 1);
  assert.equal(opts.room, 'r1');
  assert.equal(opts.k, 2);
  assert.equal(opts.asrKind, 'mock', '--asr wins over env');
  assert.deepEqual(out, [{ ev: 'ready' }, { ev: 'exit', code: 0 }]);
  stdin.destroy();
});

test('main: EMBER_JITSI_ASR env used when --asr absent', async () => {
  const stdin = new PassThrough();
  let kind = null;
  const code = await main(['--room', 'r1'], { EMBER_JITSI_ASR: 'none' }, {
    stdin, out: () => {}, run: async (o) => { kind = o.asrKind; return { done: Promise.resolve(0), stop: async () => 0 }; },
  });
  assert.equal(code, 0);
  assert.equal(kind, 'none');
  stdin.destroy();
});

test('ASR off: `off` is an alias of `none` (flag and env), no ASR object, no DashScope key needed', async () => {
  assert.equal(asrKindOf('off'), 'none');
  assert.equal(asrKindOf(' OFF '), 'none');
  assert.equal(asrKindOf('none'), 'none');
  assert.equal(asrKindOf('dashscope'), 'dashscope');
  assert.throws(() => asrKindOf('vosk'), UsageError);
  assert.equal(asrKindOf('whisper'), 'whisper');
  assert.equal(parseArgs(['--room', 'r', '--asr', 'off']).asr, 'none');
  assert.throws(() => parseArgs(['--room', 'r', '--asr', 'qwen']), UsageError);
  assert.equal(await asrFromEnv(asrKindOf('off'), {}), null, 'no DashScope key and still no error');
  // env EMBER_JITSI_ASR=off reaches run() as 'none'; bad env value → exit 2 without running
  const stdin = new PassThrough();
  let kind = null;
  const code = await main(['--room', 'r1'], { EMBER_JITSI_ASR: 'off' }, {
    stdin, out: () => {}, run: async (o) => { kind = o.asrKind; return { done: Promise.resolve(0), stop: async () => 0 }; },
  });
  assert.equal(code, 0);
  assert.equal(kind, 'none');
  stdin.destroy();
  const out = [];
  assert.equal(await main(['--room', 'r1'], { EMBER_JITSI_ASR: 'bogus' }, { out: (e) => out.push(e), run: () => { throw new Error('should not run'); } }), EXIT.BAD_ARGS);
  assert.deepEqual(out.at(-1), { ev: 'exit', code: 2 });
});

test('ASR off end-to-end (FakeBridge): join, announcement, consent, ask, participants and end all work with no ASR and no DashScope key', async () => {
  const memoryDir = mkdtempSync(path.join(os.tmpdir(), 'ember-jitsi-asr-off-'));
  const bridge = new FakeBridge();
  const events = [];
  const bot = await runEmberJitsi({ room: 't', bridge, llm: null, memoryDir, env: { EMBER_CONSENT: 'on' }, asrKind: asrKindOf('off'), log: () => {}, emit: (e) => events.push(e) });
  try {
    assert.equal(bridge.joins, 1);
    assert.ok(events.some((e) => e.ev === 'ready' && e.asr === 'none'), 'ready reports asr none');
    assert.match(bridge.public[0], /我是炉灵/, 'announcement posted');
    bridge.participant('a', '测试用户');
    const session = bot.ember.session;
    await until(() => session.present.size === 1, 2000, 'present');
    bridge.chat('a', '@炉灵 同意');
    await until(() => bridge.public.some((p) => /已同意 1 人/.test(p)), 2000, 'consent receipt');
    bridge.audio('a', new Int16Array(1600), 16000); // audio arrives but there is no ASR: must not throw
    bridge.chat('a', '@炉灵 问 刚才讨论了什么');
    await until(() => bridge.privTo('a').some((x) => x.includes('【炉灵·回答】')), 3000, 'answer');
    assert.ok(!events.some((e) => e.ev === 'asr_final'), 'no transcription happened');
    bridge.chat('a', '@炉灵 结束');
    assert.equal(await bot.done, 0);
    assert.ok(bridge.public.some((p) => /散会/.test(p)), 'end receipt');
    assert.ok(bridge.leaves >= 1, 'bot left');
  } finally {
    await bot.stop(0);
    rmSync(memoryDir, { recursive: true, force: true });
  }
});

test('insecureFromEnv: off by default; JITSI_INSECURE=1 or EMBER_JITSI_INSECURE_TLS=1 turns it on', () => {
  assert.equal(insecureFromEnv({}), false);
  assert.equal(insecureFromEnv({ EMBER_JITSI_INSECURE_TLS: '0' }), false);
  assert.equal(insecureFromEnv({ EMBER_JITSI_INSECURE_TLS: '1' }), true);
  assert.equal(insecureFromEnv({ JITSI_INSECURE: '1' }), true);
});

test('deps: candidate lists are arrays and honour overrides (no launching)', () => {
  const env = { EMBER_PLAYWRIGHT_DIR: 'X:/pw', EMBER_CHROMIUM_PATH: 'X:/chrome.exe', LOCALAPPDATA: 'X:/nonexistent-local', HOME: 'X:/nonexistent-home', PLAYWRIGHT_BROWSERS_PATH: 'X:/nonexistent-browsers' };
  assert.deepEqual(playwrightCandidates(env), ['X:/pw']);
  assert.deepEqual(chromiumFallbacks(env), ['X:/chrome.exe']);
});
