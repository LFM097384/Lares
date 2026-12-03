// 本地 whisper ASR(whisper.mjs):WAV 编码、能量 VAD 分句、幻觉过滤、有界队列、whisper-server 客户端(假 HTTP 服务)、
// 以及「未同意的人的音频永远到不了 whisper」(FakeBridge → jitsiPort → createEmber → WhisperAsr → 假 whisper-server)。
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { audio } from '../../ember/index.mjs';
import { runEmberJitsi, parseArgs, asrKindOf, asrFromEnv, UsageError } from '../index.mjs';
import {
  encodeWav, Segmenter, isHallucination, acceptSegment, cleanText, toSimplified, BoundedQueue, WhisperClient, WhisperAsr,
  whisperLangOf, ZH_PROMPT, DEFAULT_WHISPER_URL, audioCtxFor,
} from '../whisper.mjs';
import { FakeBridge, until, tick } from './_util.mjs';

const RATE = 16000;
const FRAME = 1600; // 100 ms
const voice = (ms, amp = 8000) => audio.tone(RATE, ms, { amp });
const silence = (ms) => new Int16Array(Math.round((RATE * ms) / 1000));
const frames = (pcm) => { const out = []; for (let i = 0; i + FRAME <= pcm.length; i += FRAME) out.push(pcm.subarray(i, i + FRAME)); return out; };
const feed = (seg, pcm) => frames(pcm).flatMap((f) => seg.push(f));

// ── WAV ──
test('encodeWav: 44-byte RIFF header, PCM16 mono 16 kHz, data intact', () => {
  const pcm = Int16Array.from([0, 1, -1, 32767, -32768]);
  const w = encodeWav(pcm);
  assert.equal(w.length, 44 + 10);
  assert.equal(w.toString('ascii', 0, 4), 'RIFF');
  assert.equal(w.readUInt32LE(4), 36 + 10);
  assert.equal(w.toString('ascii', 8, 16), 'WAVEfmt ');
  assert.equal(w.readUInt16LE(20), 1); // PCM
  assert.equal(w.readUInt16LE(22), 1); // mono
  assert.equal(w.readUInt32LE(24), 16000);
  assert.equal(w.readUInt32LE(28), 32000);
  assert.equal(w.readUInt16LE(32), 2);
  assert.equal(w.readUInt16LE(34), 16);
  assert.equal(w.toString('ascii', 36, 40), 'data');
  assert.equal(w.readUInt32LE(40), 10);
  assert.deepEqual([...new Int16Array(w.buffer.slice(w.byteOffset + 44, w.byteOffset + 54))], [...pcm]);
});

// ── 分句 ──
test('Segmenter: silence alone yields nothing; speech + 700 ms silence ends one utterance', () => {
  const s = new Segmenter();
  assert.deepEqual(feed(s, silence(3000)), []);
  assert.equal(s.inUtterance, false);
  assert.deepEqual(feed(s, voice(1500)), []);
  assert.equal(s.inUtterance, true);
  const out = feed(s, silence(800));
  assert.equal(out.length, 1);
  const u = out[0];
  assert.equal(u.cut, 'silence');
  assert.ok(u.voicedMs >= 1400 && u.voicedMs <= 1600, `voicedMs ${u.voicedMs}`);
  // pre-roll 200 ms + 1.5 s speech + 200 ms tail (trailing silence trimmed)
  assert.ok(u.ms >= 1600 && u.ms <= 1950, `ms ${u.ms}`);
  assert.ok(u.db > -30);
  assert.equal(s.inUtterance, false);
});

test('Segmenter: short pauses (< 700 ms) do not split; 15 s cap forces a cut', () => {
  const s = new Segmenter();
  let out = [...feed(s, voice(1000)), ...feed(s, silence(400)), ...feed(s, voice(1000)), ...feed(s, silence(800))];
  assert.equal(out.length, 1, 'one utterance across a 400 ms pause');
  assert.ok(out[0].ms > 2300);
  const s2 = new Segmenter({ maxMs: 15_000 });
  out = feed(s2, voice(32_000));
  assert.equal(out.length, 2);
  for (const u of out) { assert.equal(u.cut, 'max'); assert.ok(u.ms >= 15_000 && u.ms <= 15_300, `ms ${u.ms}`); }
  const rest = s2.flush();
  assert.ok(rest && rest.cut === 'flush' && rest.ms > 1000);
  assert.equal(s2.flush(), null);
});

// ── 过滤 ──
test('isHallucination: typical whisper silence/noise outputs are dropped, real speech kept', () => {
  for (const t of ['', '   ', '谢谢观看', '謝謝觀看!', '谢谢大家观看。', 'Thank you.', 'Thanks for watching!', ' you ', '[BLANK_AUDIO]', '[Music]', '(音乐)', '♪♪♪',
    '字幕由Amara.org社区提供', 'Subtitles by the Amara.org community', '请不吝点赞 订阅 转发 打赏支持明镜与点点栏目', '中文字幕志愿者 李宗盛', '哈哈哈哈哈哈哈哈']) {
    assert.equal(isHallucination(t), true, JSON.stringify(t));
  }
  for (const t of ['我建议读书会改到每周三晚上。', 'Hello everyone, I think we should move the launch to Friday.', '预算控制在五百元以内', 'Thank you for the report, Maria.']) {
    assert.equal(isHallucination(t), false, JSON.stringify(t));
  }
});

test('acceptSegment: minimum voiced duration, total duration and energy', () => {
  assert.equal(acceptSegment({ ms: 1500, voicedMs: 1200, db: -20 }), true);
  assert.equal(acceptSegment({ ms: 400, voicedMs: 300, db: -20 }), false, 'too short');
  assert.equal(acceptSegment({ ms: 1500, voicedMs: 200, db: -20 }), false, 'too little voice');
  assert.equal(acceptSegment({ ms: 1500, voicedMs: 1200, db: -55 }), false, 'too quiet');
  assert.equal(acceptSegment(null), false);
});

test('cleanText / toSimplified / whisperLangOf', () => {
  assert.equal(cleanText(' [BLANK_AUDIO] 你好  世界 (music) '), '你好 世界');
  assert.equal(toSimplified('我們說這個會議的預算報告'), '我们说这个会议的预算报告');
  assert.equal(toSimplified('Hello 123'), 'Hello 123');
  assert.equal(toSimplified('項目的截止日期,測試環境'), '项目的截止日期,测试环境');
  assert.equal(whisperLangOf(undefined), 'auto');
  assert.equal(whisperLangOf('ZH'), 'zh');
  assert.equal(whisperLangOf('en'), 'en');
  assert.throws(() => whisperLangOf('fr'), /auto\|zh\|en/);
});

// ── 队列 ──
test('BoundedQueue: serial, bounded, drops with a warning when whisper falls behind', async () => {
  const logs = [];
  const q = new BoundedQueue({ max: 2, log: (m) => logs.push(m) });
  let release;
  const gate = new Promise((r) => { release = r; });
  const ran = [];
  let concurrent = 0;
  let peak = 0;
  const job = (n) => async () => { concurrent += 1; peak = Math.max(peak, concurrent); ran.push(n); if (n === 1) await gate; await tick(1); concurrent -= 1; };
  assert.equal(q.push(job(1)), true); // running
  await tick(0);
  assert.equal(q.push(job(2)), true);
  assert.equal(q.push(job(3)), true);
  assert.equal(q.push(job(4)), false, 'queue full → dropped');
  assert.equal(q.dropped, 1);
  assert.match(logs.join('\n'), /队列已满/);
  release();
  await q.idle();
  assert.deepEqual(ran, [1, 2, 3]);
  assert.equal(peak, 1, 'one inference at a time');
});

// ── 假 whisper-server ──
function parseMultipart(buf, contentType) {
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(contentType);
  const b = `--${boundary[1] ?? boundary[2]}`;
  const fields = {};
  let i = buf.indexOf(b);
  while (i >= 0) {
    const start = i + b.length;
    if (buf.slice(start, start + 2).toString() === '--') break;
    const headEnd = buf.indexOf('\r\n\r\n', start);
    const head = buf.slice(start, headEnd).toString();
    const next = buf.indexOf(b, headEnd);
    const body = buf.slice(headEnd + 4, next - 2);
    const name = /name="([^"]+)"/.exec(head)?.[1];
    if (name) fields[name] = /filename=/.test(head) ? body : body.toString();
    i = next;
  }
  return fields;
}

async function fakeWhisper(t, reply = () => ({ text: '你好' })) {
  const reqs = [];
  const srv = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      if (req.url !== '/inference') { res.writeHead(200); res.end('ok'); return; }
      const f = parseMultipart(Buffer.concat(chunks), req.headers['content-type']);
      reqs.push(f);
      const r = await reply(f, reqs.length);
      if (r?.status) { res.writeHead(r.status); res.end('err'); return; }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(r));
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => srv.close(r)));
  return { url: `http://127.0.0.1:${srv.address().port}`, reqs };
}

test('WhisperClient: multipart POST /inference with WAV, language, prompt; HTTP errors throw', async (t) => {
  const srv = await fakeWhisper(t, (f, n) => (n === 2 ? { status: 500 } : { text: ' 你好 ' }));
  const c = new WhisperClient({ url: `${srv.url}/` });
  assert.equal(await c.ping(), true);
  const wav = encodeWav(voice(500));
  const r = await c.transcribe(wav, { lang: 'zh', prompt: ZH_PROMPT });
  assert.equal(r.text, ' 你好 ');
  assert.ok(r.ms >= 0);
  const f = srv.reqs[0];
  assert.equal(f.file.toString('ascii', 0, 4), 'RIFF');
  assert.equal(f.file.length, wav.length);
  assert.equal(f.language, 'zh');
  assert.equal(f.prompt, ZH_PROMPT);
  assert.equal(f.response_format, 'json');
  await assert.rejects(c.transcribe(wav), /HTTP 500/);
  assert.equal(await new WhisperClient({ url: 'http://127.0.0.1:9' }).ping(), false);
  assert.equal(DEFAULT_WHISPER_URL, 'http://127.0.0.1:8178');
});

test('WhisperAsr session: segments speech, emits simplified finals, filters hallucinations and noise', async (t) => {
  const replies = ['我們說好了,週三開會', '谢谢观看'];
  const srv = await fakeWhisper(t, (f, n) => ({ text: replies[(n - 1) % replies.length] }));
  const asr = new WhisperAsr({ url: srv.url, lang: 'auto' });
  const finals = [];
  let opened = 0;
  const s = asr.open({ identity: 'a', onOpen: () => { opened += 1; }, onFinal: (x) => finals.push(x) });
  await tick(0);
  assert.equal(opened, 1);
  for (const f of frames(voice(1500))) s.send(f);
  for (const f of frames(silence(800))) s.send(f);
  await until(() => finals.length === 1, 3000, 'final 1');
  assert.equal(finals[0], '我们说好了,周三开会');
  for (const f of frames(voice(1200))) s.send(f);
  for (const f of frames(silence(800))) s.send(f);
  await until(() => srv.reqs.length === 2, 3000, 'req 2');
  await asr.queue.idle();
  assert.equal(finals.length, 1, '"谢谢观看" filtered');
  assert.equal(asr.stats.filtered, 1);
  // 太短 / 太轻:根本不送 whisper
  for (const f of frames(voice(200))) s.send(f);
  for (const f of frames(silence(800))) s.send(f);
  for (const f of frames(voice(1500, 60))) s.send(f); // ≈ -55 dBFS
  for (const f of frames(silence(800))) s.send(f);
  await tick(50);
  assert.equal(srv.reqs.length, 2);
  assert.equal(srv.reqs[0].prompt, ZH_PROMPT);
  assert.equal(srv.reqs[0].language, 'auto');
  const ac = Number(srv.reqs[0].audio_ctx);
  assert.ok(ac > 64 && ac < 200, `adaptive audio_ctx ${ac}`);
  assert.equal(audioCtxFor(30_000), 1500);
  assert.equal(audioCtxFor(2000), 164);
  // 上游不再送帧时(句尾静音没到),idle 计时器自己收句;finish 等它转写完
  for (const f of frames(voice(1000))) s.send(f);
  await s.finish();
  assert.equal(srv.reqs.length, 3);
  s.close();
});

test('WhisperAsr: bounded queue drops utterances (with a warning) when whisper is slow', async (t) => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const srv = await fakeWhisper(t, async () => { await gate; return { text: '好的,下一项' }; });
  const logs = [];
  const asr = new WhisperAsr({ url: srv.url, maxQueue: 1, log: (m) => logs.push(m) });
  const finals = [];
  const sessions = ['a', 'b', 'c', 'd'].map((id) => asr.open({ identity: id, onFinal: (x) => finals.push([id, x]) }));
  for (const s of sessions) { for (const f of frames(voice(1000))) s.send(f); for (const f of frames(silence(800))) s.send(f); }
  assert.equal(asr.dropped, 2, '1 running + 1 queued, 2 dropped');
  assert.match(logs.join('\n'), /跟不上/);
  release();
  await asr.queue.idle();
  assert.equal(finals.length, 2);
});

test('index: --asr whisper / EMBER_JITSI_ASR=whisper, --whisper-lang, EMBER_WHISPER_URL / EMBER_WHISPER_LANG', async (t) => {
  assert.equal(asrKindOf('whisper'), 'whisper');
  assert.equal(asrKindOf('WHISPER'), 'whisper');
  assert.equal(parseArgs(['--room', 'r', '--asr', 'whisper', '--whisper-lang', 'zh']).whisperLang, 'zh');
  assert.throws(() => parseArgs(['--room', 'r', '--whisper-lang', 'de']), UsageError);
  const srv = await fakeWhisper(t);
  const asr = await asrFromEnv('whisper', { EMBER_WHISPER_URL: srv.url, EMBER_WHISPER_LANG: 'en' });
  assert.ok(asr instanceof WhisperAsr);
  assert.equal(asr.lang, 'en');
  assert.equal(asr.client.url, srv.url);
  assert.equal(asr.prompt, '');
  const asr2 = await asrFromEnv('whisper', {}, () => {}, { whisperLang: 'zh' });
  assert.equal(asr2.client.url, DEFAULT_WHISPER_URL);
  assert.equal(asr2.lang, 'zh');
  await assert.rejects(asrFromEnv('whisper', { EMBER_WHISPER_LANG: 'xx' }), UsageError);
});

// ── 同意闸门:未同意者的音频永远到不了 whisper ──
test('consent gate: unconsented audio never reaches whisper-server; consented audio does and lands as a transcript', async (t) => {
  const srv = await fakeWhisper(t, () => ({ text: '我建议预算控制在五百元以内' }));
  const memoryDir = mkdtempSync(path.join(os.tmpdir(), 'ember-jitsi-whisper-'));
  const bridge = new FakeBridge();
  const asr = new WhisperAsr({ url: srv.url });
  const events = [];
  const bot = await runEmberJitsi({ room: 't', bridge, llm: null, asr, memoryDir, k: 1, env: { EMBER_CONSENT: 'on' }, log: () => {}, emit: (e) => events.push(e), sessionOpts: { ingestOpts: { batchMs: 20 } } });
  t.after(async () => { await bot.stop(0); rmSync(memoryDir, { recursive: true, force: true }); });
  const session = bot.ember.session;
  bridge.participant('a', '张伟');
  bridge.participant('b', '李秀梅');
  await until(() => session.present.size === 2, 2000, 'present');
  const speak = (id) => { for (const f of frames(voice(1500))) bridge.audio(id, f, 16000); for (const f of frames(silence(1500))) bridge.audio(id, f, 16000); };

  speak('b'); speak('a');
  await tick(1200); // 足够 idle 计时器收句
  assert.equal(srv.reqs.length, 0, 'nobody consented → no HTTP request at all');
  assert.ok(session.counts.droppedUnackedFrames > 0);
  assert.equal(session.speakers.size, 0);

  bridge.chat('a', '@炉灵 同意');
  await until(() => session.acked.has('a'), 2000, 'a acked');
  speak('b'); // 李秀梅仍未同意
  speak('a');
  await until(() => srv.reqs.length >= 1, 4000, 'whisper request for a');
  await tick(1200);
  await asr.queue.idle();
  assert.equal(srv.reqs.length, 1, 'only the consented speaker reached whisper');
  assert.equal(session.speakers.has('b'), false);
  await until(() => session.counts.utterances >= 1, 3000, 'utterance ingested');
  const fin = events.filter((e) => e.ev === 'asr_final');
  assert.equal(fin.length, 1);
  assert.equal(fin[0].endpoint, 'a');
  assert.ok(!JSON.stringify(events).includes('五百'), 'metadata events carry no transcript text');
});
