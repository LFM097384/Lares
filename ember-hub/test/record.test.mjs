// Recording without a browser: storage in small pieces, recovery, deletion, model download, voices, the transcript that comes out.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import * as fs from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { Recordings } from '../server/record/recordings.mjs';
import { download, installed, untar, manifestFor } from '../server/record/models.mjs';
import { proxyEnv } from '../server/record/engine.mjs';
import { wordsOf, join, cutLong, cutEcho, assign, buildLines, dropEcho, likeness } from '../server/record/lines.mjs';
import { npzFloats, prepareWindow, selectFrames } from '../server/record/diarizer.mjs';
import { loudness, gainFor, amplify } from '../server/record/pcm.mjs';
import * as V from '../web/voices.js';
import { parseTranscriptFile } from '../../ember/seal/transcript.mjs';
import { startHub, client, register, waitReady } from './helpers.mjs';
import { stubEngine, tone, tempDir, until, RATE } from './record.helpers.mjs';

const U = { id: 'me-user' }, other = { id: 'somebody-else' };
const files = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map(String) : []);
const everything = (dir) => files(dir).filter((f) => fs.statSync(path.join(dir, f)).isFile()).map((f) => fs.readFileSync(path.join(dir, f)));

test('audio: written as it arrives, in order; repeats are dropped, holes are refused', () => {
  const dir = tempDir(), recs = new Recordings({ dir, engine: stubEngine({ state: 'missing' }) }), v = recs.create(U, { mode: 'call' }), r = recs.get(v.id, U), f = path.join(dir, v.id, 'audio.pcm'), w = v.writer;
  const a = tone(1, 2), b = tone(1, 2, RATE);
  assert.equal(recs.append(r, { at: 0, writer: w }, a).samples, RATE);
  assert.equal(fs.statSync(f).size, a.length, 'on disk after every block');
  assert.equal(recs.append(r, { at: 0, writer: w }, a).samples, RATE, 'the same second again');
  assert.equal(recs.append(r, { at: RATE / 2, writer: w }, Buffer.concat([a.subarray(a.length / 2), b])).samples, 2 * RATE, 'half old, half new');
  assert.deepEqual(fs.readFileSync(f), Buffer.concat([a, b]));
  assert.throws(() => recs.append(r, { at: 5 * RATE, writer: w }, a), (e) => e.code === 'gap' && e.extra.samples === 2 * RATE);
  assert.throws(() => recs.append(r, { at: 2 * RATE, writer: 'old-tab' }, a), { code: 'taken_over' });
  assert.throws(() => recs.append(r, { at: 2 * RATE, writer: w }, a.subarray(1)), { code: 'bad_audio' });
  assert.throws(() => recs.get(v.id, other), { code: 'not_found' }, 'nobody else can reach it');
  assert.throws(() => recs.get('../users', U), { code: 'not_found' });
});

test('recovery: a new process finds the recording, repairs a torn write, goes on, and finishes', async () => {
  const dir = tempDir(), one = new Recordings({ dir, engine: stubEngine() }), v = one.create(U, { mode: 'call' });
  for (let s = 0; s < 50; s++) one.append(one.get(v.id, U), { at: s * RATE, writer: v.writer }, tone(1, 2, s * RATE));
  await until(() => one.get(v.id, U).words.at.sys > 0); await one.close();
  const heard = one.get(v.id, U).words.at.sys;
  fs.appendFileSync(path.join(dir, v.id, 'audio.pcm'), Buffer.from([1, 2, 3])); // power cut in the middle of a sample
  const engine = stubEngine(), two = new Recordings({ dir, engine }), r = two.get(v.id, U);
  assert.equal(r.samples, 50 * RATE); assert.equal(fs.statSync(path.join(dir, v.id, 'audio.pcm')).size, 50 * RATE * 4);
  assert.equal(two.view(r).state, 'recording');
  assert.equal(two.append(r, { at: 50 * RATE, writer: v.writer }, tone(1, 2)).samples, 51 * RATE, 'the page that is still open goes on without noticing');
  const again = two.resume(r); assert.notEqual(again.writer, v.writer);
  assert.throws(() => two.append(r, { at: 51 * RATE, writer: v.writer }, tone(1, 2)), { code: 'taken_over' });
  two.finish(r); await until(() => r.meta.state === 'naming');
  assert.ok(engine.calls.listen.filter((c) => c.ch === 1).every((c) => c.from >= heard), 'what was recognised before is not done again');
  const from = two.lines(r).map((l) => l.from); assert.deepEqual(from, [...from].sort((a, b) => a - b));
  assert.deepEqual([...new Set(two.lines(r).map((l) => l.voice))].sort(), ['me', 'v0', 'v1']);
  // a restart while the names are being written: nothing is lost
  two.saveEdits(r, { names: { v0: 'Ada' } }); await two.close();
  const three = new Recordings({ dir, engine: stubEngine() }); assert.equal(three.naming(three.get(v.id, U)).edits.names.v0, 'Ada');
});

test('recovery: a restart during the last part, a crashing engine, and models that arrive late', async () => {
  const dir = tempDir(), engine = stubEngine({ state: 'missing' }), recs = new Recordings({ dir, engine }), v = recs.create(U, { mode: 'room' }), r = recs.get(v.id, U);
  recs.append(r, { at: 0, writer: v.writer }, tone(40)); recs.finish(r);
  assert.equal(r.meta.state, 'finishing'); assert.equal(engine.calls.listen.length, 0, 'waits for the models');
  engine.state = 'ready'; engine.failNext(1); recs.wake();
  await until(() => r.meta.state === 'naming'); // one crash is retried by itself
  const w = recs.create(U, { mode: 'room' }), q = recs.get(w.id, U); recs.append(q, { at: 0, writer: w.writer }, tone(22)); engine.failNext(99, true); recs.finish(q);
  await until(() => q.trouble === 'engine_failed'); assert.equal(q.samples, 22 * RATE, 'the audio is still there');
  await recs.close();
  const next = new Recordings({ dir, engine: stubEngine() }); await until(() => next.get(w.id, U).meta.state === 'naming');
});

test('a stretch of audio that always brings the engine down is left out, and said so; the rest of the meeting survives', async () => {
  const engine = stubEngine(), listen = engine.listen.bind(engine); engine.listen = (j) => (j.from < 30 * RATE && j.to > 20 * RATE ? Promise.reject(new Error('engine_stopped')) : listen(j));
  const recs = new Recordings({ dir: tempDir(), engine }), v = recs.create(U, { mode: 'room' }), r = recs.get(v.id, U); recs.append(r, { at: 0, writer: v.writer }, tone(70)); recs.finish(r);
  await until(() => r.meta.state === 'naming', 20_000); const at = recs.lines(r).map((l) => l.from);
  assert.ok(recs.view(r).skipped > 0 && recs.view(r).skipped <= 30); assert.ok(at.some((t) => t < 16) && at.some((t) => t > 50));
});

test('a full disk: the block is refused whole, the file stays intact, recording goes on afterwards', () => {
  let full = false;
  const disk = { ...fs, writeSync: (fd, b, o, n, at) => { if (!full) return fs.writeSync(fd, b, o, n, at); fs.writeSync(fd, b, o, 101, at); throw Object.assign(new Error('no space'), { code: 'ENOSPC' }); } };
  const dir = tempDir(), recs = new Recordings({ dir, engine: stubEngine({ state: 'missing' }), fs: disk }), v = recs.create(U, { mode: 'room' }), r = recs.get(v.id, U), f = path.join(dir, v.id, 'audio.pcm');
  recs.append(r, { at: 0, writer: v.writer }, tone(1)); full = true;
  assert.throws(() => recs.append(r, { at: RATE, writer: v.writer }, tone(1)), (e) => e.code === 'disk_full' && e.status === 507 && e.extra.samples === RATE);
  assert.equal(fs.statSync(f).size, 2 * RATE); full = false;
  assert.equal(recs.append(r, { at: RATE, writer: v.writer }, tone(1)).samples, 2 * RATE);
  const tight = new Recordings({ dir: tempDir(), engine: stubEngine(), fs: { ...fs, statfsSync: () => ({ bavail: 10, bsize: 4096 }) } });
  assert.throws(() => tight.create(U, { mode: 'room' }), { code: 'disk_full' });
});

test('confirming the names makes a meeting and leaves no trace of the recording', async () => {
  const engine = stubEngine(), h = await startHub({ flow: null, engine });
  try {
    const c = client(h.base), id2 = await register(c, 'Mia Berg'), dir = path.join(h.dataDir, 'recordings'); assert.ok(id2);
    assert.equal((await client(h.base).call('/api/recordings')).status, 401);
    const { status, data: v } = await c.call('/api/recordings', { method: 'POST', body: { mode: 'call' } }); assert.equal(status, 201);
    const put = (at, b, w = v.writer) => fetch(`${h.base}/api/recordings/${v.id}/audio?at=${at}&w=${w}`, { method: 'POST', headers: { Cookie: c.cookie, 'Content-Type': 'application/octet-stream' }, body: b });
    const audio = tone(48, 2); assert.equal((await put(0, audio)).status, 200); assert.equal((await put(0, audio, 'x')).status, 409);
    const stranger = client(h.base); await register(stranger, 'Eve');
    for (const p of ['', '/naming', '/clip?ch=mic&from=0&to=2']) assert.equal((await stranger.call(`/api/recordings/${v.id}${p}`)).status, 404);
    assert.equal((await c.call(`/api/recordings/${v.id}/confirm`, { method: 'POST', body: {} })).status, 409, 'not before it is finished');
    await c.call(`/api/recordings/${v.id}/finish`, { method: 'POST' });
    const n = await until(async () => { const x = await c.call(`/api/recordings/${v.id}/naming`); return x.status === 200 && x.data; });
    assert.deepEqual(n.hints, { v0: undefined, v1: ['Laura'] }.v0 ? {} : { v1: ['Laura'] });
    const clip = await c.call(`/api/recordings/${v.id}/clip?ch=sys&from=1&to=3`, { raw: true }), wav = Buffer.from(await clip.arrayBuffer());
    assert.equal(wav.toString('latin1', 0, 4), 'RIFF'); assert.equal(wav.length, 44 + 2 * Math.round(2.3 * RATE));
    assert.equal((await c.call(`/api/recordings/${v.id}/edits`, { method: 'PUT', body: { names: { v0: 'Ada Brook', v1: 'Laura' } } })).status, 200);
    const sound = audio.subarray(5000, 5064), before = everything(h.dataDir); assert.ok(before.some((b) => b.includes(sound)), 'the audio is there before');
    const done = await c.call(`/api/recordings/${v.id}/confirm`, { method: 'POST', body: { title: 'Roof', date: '2026-12-25', lang: 'en', me: 'me', edits: { names: { me: 'Mia Berg', v0: 'Ada Brook', v1: 'Laura' } } } });
    assert.equal(done.status, 201); assert.equal(done.data.audioDeleted, true); assert.equal(done.data.speakers, 3);
    assert.deepEqual(files(dir), [], 'the folder is gone');
    assert.ok(!everything(h.dataDir).some((b) => b.includes(sound)), 'and no copy of the sound is left in the data directory');
    assert.equal((await c.call(`/api/recordings/${v.id}`)).status, 404); assert.deepEqual((await c.call('/api/recordings')).data.recordings, []);
    assert.equal((await waitReady(c, done.data.id)).status, 'review');
  } finally { await h.close(); }
});

test('delete now: at any moment, also while the engine is reading; audio alone; an interrupted deletion is completed at the next start', async () => {
  const dir = tempDir(), recs = new Recordings({ dir, engine: stubEngine({ delay: 60 }) }), v = recs.create(U, { mode: 'room' }), r = recs.get(v.id, U);
  recs.append(r, { at: 0, writer: v.writer }, tone(30)); await until(() => !!r.busy);
  await recs.remove(r); assert.deepEqual(files(dir), []); await new Promise((ok) => setTimeout(ok, 200)); assert.deepEqual(files(dir), [], 'nothing is written after the deletion');
  assert.throws(() => recs.get(v.id, U), { code: 'not_found' });
  const w = recs.create(U, { mode: 'room' }), q = recs.get(w.id, U); recs.append(q, { at: 0, writer: w.writer }, tone(20)); recs.finish(q); await until(() => q.meta.state === 'naming');
  await recs.removeAudio(q); assert.ok(!files(dir).some((f) => f.endsWith('.pcm'))); assert.throws(() => recs.clip(q, { ch: 'mic', from: 0, to: 2 }), { code: 'audio_deleted' });
  assert.ok(recs.transcript(q).text.includes('roof')); await recs.close();
  const again = new Recordings({ dir, engine: stubEngine() }); assert.equal(again.view(again.get(w.id, U)).audio, false); assert.equal(again.naming(again.get(w.id, U)).seconds, 20);
  fs.mkdirSync(path.join(dir, 'half-deleted')); fs.writeFileSync(path.join(dir, 'half-deleted', 'audio.pcm'), 'x');
  new Recordings({ dir, engine: stubEngine() }); assert.ok(!fs.existsSync(path.join(dir, 'half-deleted')));
});

// ---------- models ----------
const sha = (b, a = 'sha256', e = 'hex') => createHash(a).update(b).digest(e);
function tar(entries) {
  return Buffer.concat([...entries.flatMap(([name, data]) => { const b = Buffer.from(data), head = Buffer.alloc(512); head.write(name, 0); head.write('0000644\0', 100); head.write(b.length.toString(8).padStart(11, '0'), 124); head.write('0', 156); head.write('ustar\0', 257); return [head, b, Buffer.alloc((512 - (b.length % 512)) % 512)]; }), Buffer.alloc(1024)]);
}
async function fakeHosts(serve) { const s = http.createServer(serve); await new Promise((ok) => s.listen(0, ok)); return { url: `http://127.0.0.1:${s.address().port}`, close: () => { s.closeAllConnections(); s.close(); } }; }

test('models: resume after a broken connection, fall back to the mirror, refuse a wrong file, unpack the engine', async () => {
  const big = randomBytes(300_000), tgz = gzipSync(tar([['package/index.js', 'module.exports = 1'], ['package/bin/linux/x.so', 'no'], ['package/bin/win/x.dll', 'yes'], ['package/../../evil.txt', 'no']])), seen = []; let cuts = 2;
  const range = (req, res, b) => { const at = Number(/bytes=(\d+)-/.exec(req.headers.range || '')?.[1] || 0), probe = req.headers.range === 'bytes=0-0', part = probe ? b.subarray(0, 1) : b.subarray(at); res.writeHead(req.headers.range ? 206 : 200, { 'Content-Length': part.length }); return { part, probe, at }; };
  const main = await fakeHosts((req, res) => {
    seen.push(['main', req.url, req.headers.range]);
    if (req.url === '/bad.bin') { const { part } = range(req, res, Buffer.alloc(1000, 7)); return res.end(part); }
    const { part, probe } = range(req, res, req.url === '/big.bin' ? big : tgz);
    if (req.url === '/big.bin' && !probe && cuts-- > 0) { res.write(part.subarray(0, 100_000)); return setTimeout(() => res.destroy(), 30); }
    return res.end(part);
  });
  const mirror = await fakeHosts((req, res) => { seen.push(['mirror', req.url, req.headers.range]); if (req.url !== '/bad.bin') { res.writeHead(503); return res.end(); } const { part } = range(req, res, Buffer.alloc(1000, 1)); return setTimeout(() => res.end(part), 40); });
  try {
    const dir = tempDir('ember-models-'), urls = (f) => [`${main.url}/${f}`, `${mirror.url}/${f}`];
    const manifest = { files: [{ to: 'asr/big.onnx', size: big.length, sha256: sha(big), urls: urls('big.bin') }, { to: 'engine/node_modules/x', size: tgz.length, sha512: sha(tgz, 'sha512', 'base64'), keep: '^(index\\.js|bin/win/)', urls: urls('x.tgz') }, { to: 'vad/bad.onnx', size: 1000, sha256: sha(Buffer.alloc(1000, 1)), urls: urls('bad.bin') }] };
    const progress = []; assert.equal(installed(dir, manifest), false);
    await download({ dir, manifest, onProgress: (p) => progress.push(p.done), waitMs: 5, stallMs: 2000 });
    assert.ok(installed(dir, manifest)); assert.deepEqual(fs.readFileSync(path.join(dir, 'asr/big.onnx')), big);
    assert.ok(seen.some(([h, u, r]) => h === 'main' && u === '/big.bin' && /^bytes=1\d{5}-$/.test(r || '')), 'went on where it stopped');
    assert.deepEqual(files(path.join(dir, 'engine/node_modules/x')).map((f) => f.replaceAll('\\', '/')).sort(), ['.ok', 'bin', 'bin/win', 'bin/win/x.dll', 'index.js']);
    assert.ok(!files(dir).some((f) => /evil|\.part$/.test(f))); assert.equal(fs.readFileSync(path.join(dir, 'vad/bad.onnx'))[0], 1, 'the wrong file from the first host was thrown away');
    const total = manifest.files.reduce((n, f) => n + f.size, 0); assert.equal(progress.at(-1), total); assert.ok(progress.every((n) => n >= 0 && n <= total));
    const n = seen.length; assert.equal(await download({ dir, manifest }), 0); assert.equal(seen.length, n, 'nothing is downloaded twice');
    fs.rmSync(path.join(dir, 'vad/bad.onnx')); assert.equal(installed(dir, manifest), false, 'a missing file is noticed');
    await assert.rejects(download({ dir: tempDir(), manifest: { files: [{ ...manifest.files[2], sha256: '0'.repeat(64) }] }, rounds: 2, waitMs: 1 }), { code: 'bad_checksum' });
    await assert.rejects(download({ dir: tempDir(), manifest: { files: [{ ...manifest.files[2], urls: ['http://127.0.0.1:1/x'] }] }, rounds: 2, waitMs: 1 }), { code: 'download_failed' });
    const ac = new AbortController(); ac.abort(new Error('stopped')); await assert.rejects(download({ dir: tempDir(), manifest, signal: ac.signal }));
  } finally { main.close(); mirror.close(); }
});

test('models: every file is pinned and offered by a second host; proxies are passed on', () => {
  const m = manifestFor('win32', 'x64'); assert.equal(manifestFor('linux', 'x64'), null);
  for (const f of m.files) { assert.ok(f.size > 0); assert.ok(/^[0-9a-f]{64}$/.test(f.sha256 || '') || /^[A-Za-z0-9+/]{86}==$/.test(f.sha512 || ''), f.to); assert.equal(new Set(f.urls.map((u) => new URL(u).host)).size, 2); assert.ok(f.urls.every((u) => u.startsWith('https://') && !u.includes('/main/'))); }
  assert.deepEqual(untar(tar([['package/a', 'x']])).map((e) => e.name), ['package/a']);
  assert.equal(proxyEnv({ HTTPS_PROXY: 'http://p:1' }).HTTPS_PROXY, undefined, 'already in the environment');
  if (process.platform === 'win32') { assert.equal(proxyEnv({}, () => 'ProxyEnable    REG_DWORD    0x1\r\n ProxyServer    REG_SZ    127.0.0.1:7890\r\n').HTTPS_PROXY, 'http://127.0.0.1:7890'); assert.equal(proxyEnv({}, () => 'ProxyEnable    REG_DWORD    0x0\r\n ProxyServer    REG_SZ    127.0.0.1:7890').HTTPS_PROXY, undefined); }
});

// ---------- words, voices, transcript ----------
const masks = (...spans) => { const b = Buffer.alloc(100 * 60); for (const [v, a, z] of spans) for (let i = a * 100; i < z * 100; i++) b[i] |= 1 << v; return b; };
const seg = (from, text, step = 0.4, ch = 'sys') => { const w = text.split(' ').map((x, i) => [from + i * step, x]); return { ch, from, to: from + w.length * step, words: w }; };

test('words: pieces are joined, Chinese and English are spaced properly', () => {
  assert.deepEqual(wordsOf([' com', 'f', 'or', 't', ' .', ' Um'], [0, 0.1, 0.2, 0.3, 0.4, 0.5], 10), [[10, 'comfort.'], [10.5, 'Um']]);
  assert.equal(join(wordsOf([' 我', ' 们', ' 用', ' py', 'thon', ' 写', ' ，', ' 好', ' 。'], [0, 1, 2, 3, 4, 5, 6, 7, 8]).map((w) => w[1])), '我们用python写，好。');
});
test('speech without a pause is cut at the quietest moment, never longer than the recogniser can take', () => {
  const pcm = new Float32Array(16000 * 50).fill(0.3); pcm.fill(0, 16000 * 15, 16000 * 15 + 1600);
  const cuts = cutLong(pcm, 0, pcm.length); assert.ok(Math.abs(cuts[0][1] - 16000 * 15) < 1700); assert.ok(cuts.every(([a, b]) => b - a <= 20 * 16000)); assert.equal(cuts.at(-1)[1], pcm.length); assert.ok(cuts.every((c, i) => !i || c[0] === cuts[i - 1][1]));
  assert.deepEqual(cutLong(pcm, 100, 5000), [[100, 5000]]);
});
test('quiet microphones are brought to one level; a knock does not count, and there is a limit', () => {
  const quiet = Float32Array.from({ length: 16000 }, (_, i) => 0.01 * Math.sin(i / 5)); quiet[800] = 0.9; const l = loudness(quiet);
  assert.ok(l > 0.009 && l < 0.011); assert.ok(Math.abs(gainFor(l, 60) - 50) < 5); assert.equal(gainFor(l, 5), 5); assert.equal(gainFor(0, 40), 40); assert.equal(gainFor(1, 40), 0.5);
  assert.ok(Math.max(...amplify(quiet, 40)) <= 1); assert.equal(loudness(new Float32Array(0)), 0);
});
test('a sentence that two people share is cut where the voice changes; flickers are ignored', () => {
  const s = seg(0, 'Shall we start with the roof. Yes the offer came in yesterday.'), m = masks([0, 0, 2.4], [1, 2.45, 10]);
  assert.deepEqual(buildLines({ segments: [s], masks: { sys: m }, mode: 'room' }).map((l) => [l.voice, l.text]), [['v0', 'Shall we start with the roof.'], ['v1', 'Yes the offer came in yesterday.']]);
  const flick = masks([0, 0, 1.2], [2, 1.2, 1.5], [0, 1.5, 8]); assert.deepEqual([...new Set(assign(seg(0, 'one two three four five six seven eight nine').words, flick))], [0]);
  assert.deepEqual(assign([[0, 'a'], [1, 'b']], Buffer.alloc(0)), [-1, -1]);
});
test('in a call the microphone is me, and what it picked up from the loudspeaker is dropped', () => {
  const sys = seg(1, 'We should move the summer party to the garden'), echo = { ...seg(1.2, 'we should move a summer party to the garden', 0.4, 'mic') }, own = seg(8, 'I agree with that', 0.4, 'mic');
  const lines = buildLines({ segments: [sys, echo, own], masks: { sys: masks([3, 0, 7]) }, mode: 'call' });
  assert.deepEqual(lines.map((l) => [l.id, l.voice]), [[1, 'v3'], [2, 'me']]); assert.ok(likeness('garden party', 'something else') < 0.3);
  const mixed = seg(1, 'we should move the summer party to the garden but not before June please', 0.4, 'mic').words; assert.equal(join(cutEcho(mixed, sys.words).map((w) => w[1])), 'but not before June please', 'my own words after the echo stay');
  assert.equal(cutEcho(own.words, sys.words).length, 4);
  assert.equal(dropEcho([{ from: 1, to: 2, text: 'Yes.' }], [{ from: 1, to: 3, text: 'So we move the party.' }]).length, 1, 'a short answer of my own stays');
});
test('names: rename, merge, split off, undo by keeping the old edits; the transcript is one the import understands', () => {
  const lines = [['v0', 'Shall we start?'], ['v1', "I'm Laura. The roof first."], ['v2', 'Fine.'], ['v0', 'Note: 9:30 is too early.'], ['v1', 'Then ten.']].map(([voice, text], i) => ({ id: i + 1, voice, ch: 'mic', from: i * 5, to: i * 5 + 4 - i / 2, text }));
  let e = V.emptyEdits(); e = V.rename(e, 'v0', 'Dana: Wolfe'); e = V.merge(e, 'v2', 'v1'); const kept = e; e = V.rename(e, 'v1', 'Laura');
  assert.deepEqual(V.voicesOf(lines, e).map((v) => [v.id, v.lines.length]), [['v1', 3], ['v0', 2]]);
  e = V.move(e, [5], null); assert.deepEqual(e.extra, ['x1']); assert.equal(V.voiceOf(lines[4], e), 'x1');
  const text = V.toTranscript(lines, V.cleanEdits(e, lines), 'en'), p = parseTranscriptFile(text);
  assert.deepEqual(p.speakers, ['Dana Wolfe', 'Laura', 'Speaker 3']); assert.equal(p.lines.length, 5); assert.equal(p.lines[3].text, 'Note: 9:30 is too early.'); assert.equal(p.lines[3].t, 15);
  assert.equal(kept.names.v1, undefined, 'edits are never changed in place'); assert.deepEqual(V.merge(e, 'v1', 'v2'), e, 'merging back is no loop');
  let m = V.merge(V.merge(V.emptyEdits(), 'v0', 'v1'), 'v1', 'v0'); assert.ok(['v0', 'v1'].includes(V.rootOf(m, 'v0')));
  assert.deepEqual(V.labelsOf(lines, V.rename(V.rename(V.emptyEdits(), 'v0', 'Li'), 'v1', 'Li'), 'zh'), { v0: 'Li', v1: 'Li', v2: '说话人3' });
  assert.deepEqual(V.nameHints([{ text: "Hi, I'm Laura, and I'm the project manager. I'm sorry." }, { text: '大家好，我叫何静怡，做产品的。' }]), ['Laura', '何静怡']);
  assert.deepEqual(V.cleanEdits({ names: { v9: 'x', v0: '  A\nB ' }, merge: { v0: 'zz' }, moved: { 99: 'v0', 1: 'v1' }, extra: ['x1', '<b>'] }, lines), { names: { v0: 'A B' }, merge: {}, moved: { 1: 'v1' }, extra: ['x1'] });
  assert.ok(V.clipsOf(V.voicesOf(lines, e)[0]).length <= 3); m = V.cleanName('（主持）王芳：'); assert.equal(m, '主持 王芳');
});
test('voices: the driver around the model keeps its shape', () => {
  assert.equal(prepareWindow(new Float32Array(16000).fill(1), 0, 11).length, 10 * 160 + 512);
  const probs = Array.from({ length: 300 }, (_, i) => { const p = new Float32Array(8).fill(0.01); p[i % 2] = 0.95; return p; }), keep = selectFrames(probs);
  assert.equal(keep.length, 264); assert.ok(keep.some((f) => f === 300), 'silent anchors'); assert.ok(keep.every((f) => f >= 0 && f <= 300));
  assert.throws(() => npzFloats(Buffer.concat([Buffer.from('PK\x05\x06', 'latin1'), Buffer.alloc(18)]), 'x.npy'), /not found/);
});
