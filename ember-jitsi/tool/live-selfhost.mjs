#!/usr/bin/env node
// ember-jitsi · 对自建 Jitsi 的实况测试:炉灵 bot(子进程 index.mjs)+ 模拟真人。LLM = DeepSeek;绝不用 DashScope。
//
//   node ember-jitsi/tool/live-selfhost.mjs [--url https://107-173-80-39.sslip.io] [--room <name>] [--out <dir>] [--headful] [--question "…"]
//        [--asr off|whisper] [--wav a.wav] [--neg-wav b.wav] [--whisper-lang auto|zh|en] [--consent on|off] [--speak-sec 60]
//   (服务器上用 deploy/ember-test/jitsi-live.sh,它负责加载 DeepSeek env、xvfb-run、准备 WAV)
//
// --asr off(缺省,纯文字):
//   (a) 炉灵出现在参会者列表 (b) 入会公告 (c)「@炉灵 同意」→「已同意 n 人」 (d)「@炉灵 问 …」→ 私信回答 (e)「@炉灵 结束」→ 散会、离会、退出 0
// --asr whisper(本地 whisper.cpp,EMBER_WHISPER_URL 缺省 http://127.0.0.1:8178):
//   「测试用户」的假麦播放 --wav(中英文语音);第二个模拟用户「旁听者」播放 --neg-wav,从不同意。
//   --consent on(EMBER_CONSENT=on):测试用户先「@炉灵 同意」再开麦;另查
//     (f) 测试用户的语音被转写、文字合理 (g) 旁听者的音频到了 bot 但一句都没转写(在转写前丢掉)
//   --consent off(EMBER_CONSENT=off):不发「同意」;(g) 反过来要求旁听者也被转写
//   (m) 媒体真的走通(ICE、RTP 字节、选中的候选对,是否经 JVB UDP 10000) (d)「@炉灵 问 刚才说了什么」 (h)「纪要 → 批准 D1 → 已放行纪要」 (e) 散会
// 产出(<out>,缺省 <repo>/.data/jitsi-live/<时间戳>/):chat.log、events.jsonl(bot stdout 元数据)、bot.stderr.log、summary.txt(形似密钥的串打码)。
// whisper 模式给 bot 设 EMBER_JITSI_DEBUG_TRANSCRIPTS=1(只在测试里;把已转写原文写进 bot.stderr.log,这里全是合成测试语音)。
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { simUser, until } from './sim-user.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.join(HERE, '..');
const REPO = path.join(PKG, '..');
const BOT = '炉灵';
const SIM = '测试用户';
const NEG = '旁听者';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CONTENT = /Lantern|forty-two|42,000|42000|March|Friday|launch|budget|five thousand|5,000|周五|发布|预算|读书会|周三|星期三|三体|五百|500|星河|截止|十二月|12月|八万|80000|8万|三万五|35000/i;

function args(argv) {
  const o = { url: process.env.JITSI_URL || 'https://107-173-80-39.sslip.io', room: `ember-live-${randomBytes(4).toString('hex')}`, headful: false, question: null, asr: 'off', whisperLang: process.env.EMBER_WHISPER_LANG || 'auto', consent: null, speakSec: 60 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--url') o.url = argv[++i];
    else if (a === '--room') o.room = argv[++i];
    else if (a === '--out') o.out = argv[++i];
    else if (a === '--question') o.question = argv[++i];
    else if (a === '--headful') o.headful = true;
    else if (a === '--asr') o.asr = argv[++i];
    else if (a === '--wav') o.wav = argv[++i];
    else if (a === '--neg-wav') o.negWav = argv[++i];
    else if (a === '--whisper-lang') o.whisperLang = argv[++i];
    else if (a === '--consent') o.consent = argv[++i];
    else if (a === '--speak-sec') o.speakSec = Number(argv[++i]);
    else throw new Error(`unknown argument ${a}`);
  }
  if (!['off', 'none', 'whisper'].includes(o.asr)) throw new Error('--asr must be off|whisper (never DashScope here)');
  o.consent ??= /^(on|1|true|yes)$/i.test(process.env.EMBER_CONSENT ?? '') ? 'on' : 'off'; // 与 ember-jitsi 缺省一致:off
  if (!['on', 'off'].includes(o.consent)) throw new Error('--consent must be on|off');
  o.question ??= o.asr === 'whisper' ? '刚才说了什么' : '刚才大家讨论了什么?';
  o.out ??= path.join(REPO, '.data', 'jitsi-live', new Date().toISOString().replace(/[:.]/g, '-'));
  if (o.asr === 'whisper') {
    for (const k of ['wav', 'negWav']) if (!o[k] || !existsSync(o[k])) throw new Error(`--${k === 'wav' ? 'wav' : 'neg-wav'} <file.wav> required for --asr whisper`);
  }
  return o;
}

/// 脱敏:形似 API key / bearer token 的串打码(聊天里的测试名字保留)
export function redact(s) {
  return String(s)
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, 'sk-***')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._-]{8,}/gi, '$1***')
    .replace(/\b[A-Fa-f0-9]{32,}\b/g, (m) => `${m.slice(0, 6)}…(${m.length})`);
}

/// 页面里所有 RTCPeerConnection 的状态:ICE、音频 RTP 字节、选中的候选对(远端地址:端口/协议/类型)
async function mediaStats(bridge) {
  return bridge.page.evaluate(async () => {
    const out = [];
    for (const pc of window.__pcs ?? []) {
      const st = await pc.getStats();
      const byId = new Map();
      st.forEach((s) => byId.set(s.id, s));
      const r = { ice: pc.iceConnectionState, conn: pc.connectionState, outAudioBytes: 0, inAudioBytes: 0, pair: null };
      st.forEach((s) => {
        if (s.type === 'outbound-rtp' && s.kind === 'audio') r.outAudioBytes += s.bytesSent ?? 0;
        if (s.type === 'inbound-rtp' && s.kind === 'audio') r.inAudioBytes += s.bytesReceived ?? 0;
        if (s.type === 'transport' && s.selectedCandidatePairId) {
          const p = byId.get(s.selectedCandidatePairId);
          const rc = p && byId.get(p.remoteCandidateId);
          const lc = p && byId.get(p.localCandidateId);
          if (rc) r.pair = { remote: `${rc.address ?? rc.ip}:${rc.port}`, protocol: rc.protocol, remoteType: rc.candidateType, localType: lc?.candidateType, bytesSent: p.bytesSent, bytesReceived: p.bytesReceived };
        }
      });
      out.push(r);
    }
    return out;
  });
}

async function main() {
  const o = args(process.argv.slice(2));
  const whisper = o.asr === 'whisper';
  const consentOn = o.consent === 'on';
  mkdirSync(o.out, { recursive: true });
  const t0 = Date.now();
  const lines = [];
  const say = (s) => { const l = `[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s] ${s}`; lines.push(l); process.stdout.write(`${redact(l)}\n`); };
  const results = [];
  const check = (n, ok, what, detail = '') => { results.push({ n, ok, what, detail }); say(`${ok ? 'PASS' : 'FAIL'} (${n}) ${what}${detail ? ` — ${detail}` : ''}`); return ok; };
  const chatLog = path.join(o.out, 'chat.log');
  const evLog = path.join(o.out, 'events.jsonl');
  writeFileSync(chatLog, '');
  writeFileSync(evLog, '');
  const fmt = (m) => `${new Date(m.at).toISOString()} ${m.private ? (m.self ? `[私信→${m.to}] ` : '[私信] ') : ''}${m.from}: ${m.text.replace(/\n/g, '\n    ')}`;

  say(`url=${o.url} room=${o.room} asr=${o.asr} consent=${o.consent}${whisper ? ` lang=${o.whisperLang} wav=${o.wav} neg=${o.negWav}` : ''} out=${o.out}`);
  const sim = simUser({ url: o.url, room: o.room, name: SIM, headless: !o.headful, fakeAudioWav: whisper ? o.wav : null, log: (m) => say(`sim bridge: ${m}`), onChat: (m) => appendFileSync(chatLog, `${fmt(m)}\n`) });
  const neg = whisper ? simUser({ url: o.url, room: o.room, name: NEG, headless: !o.headful, fakeAudioWav: o.negWav, log: (m) => say(`neg bridge: ${m}`), onChat: (m) => appendFileSync(chatLog, `[${NEG} 视角] ${fmt(m)}\n`) }) : null;

  // 测试用户先进会:这样能收到炉灵的入会公告,也是召集人(另加 --convener-name 双保险)
  await sim.join();
  say(`${SIM} joined (${sim.bridge.myId})`);
  if (neg) {
    await neg.join();
    await neg.addMic(); // 旁听者一进来就开始说话(循环播放),从不同意
    say(`${NEG} joined (${neg.bridge.myId}) and is speaking (never consents)`);
  }

  const env = { ...process.env, EMBER_JITSI_ASR: whisper ? 'whisper' : 'off', ...(process.env.EMBER_JITSI_INSECURE_TLS === '1' ? { EMBER_JITSI_INSECURE_TLS: '1' } : {}), EMBER_MEMORY_DIR: path.join(o.out, 'memory'), EMBER_CONSENT: o.consent };
  if (whisper) Object.assign(env, { EMBER_JITSI_DEBUG_TRANSCRIPTS: '1', EMBER_WHISPER_LANG: o.whisperLang });
  for (const k of Object.keys(env)) if (/DASHSCOPE/i.test(k)) delete env[k];
  const botArgs = [path.join(PKG, 'index.mjs'), '--room', o.room, '--url', o.url, '--asr', whisper ? 'whisper' : 'off', '--convener-name', SIM];
  if (whisper) botArgs.push('--k', '1', '--whisper-lang', o.whisperLang);
  if (o.headful) botArgs.push('--headful');
  const bot = spawn(process.execPath, botArgs, { env, stdio: ['pipe', 'pipe', 'pipe'] });
  const events = [];
  let buf = '';
  bot.stdout.on('data', (d) => {
    buf += String(d);
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i); buf = buf.slice(i + 1);
      try { const e = { ...JSON.parse(l), at: Date.now() }; events.push(e); appendFileSync(evLog, `${JSON.stringify(e)}\n`); } catch { /* */ }
    }
  });
  const stderrFile = path.join(o.out, 'bot.stderr.log');
  writeFileSync(stderrFile, '');
  const errLines = [];
  let ebuf = '';
  bot.stderr.on('data', (d) => {
    appendFileSync(stderrFile, redact(String(d)));
    ebuf += String(d);
    let i;
    while ((i = ebuf.indexOf('\n')) >= 0) { errLines.push({ at: Date.now(), l: ebuf.slice(0, i) }); ebuf = ebuf.slice(i + 1); }
  });
  const exited = new Promise((r) => bot.on('exit', (code) => r(code)));
  let botCode = null;
  exited.then((c) => { botCode = c; });
  const asrText = (id) => errLines.map((x) => /asr_text (\S+): (.*)$/.exec(x.l)).filter((m) => m && m[1] === id).map((m) => m[2]);
  const whisperLines = (id) => errLines.filter((x) => x.l.includes(`whisper ${id}:`)).map((x) => x.l.replace(/^.*whisper /, 'whisper '));
  const finals = (id) => events.filter((e) => e.ev === 'asr_final' && e.endpoint === id);
  const extra = {};

  let fatal = null;
  try {
    const ready = await until(() => events.find((e) => e.ev === 'ready' || e.ev === 'exit'), 120000, 'bot ready');
    if (ready.ev !== 'ready') throw new Error(`bot exited before ready: ${JSON.stringify(events)}`);
    say(`bot ready: llm=${ready.llm} asr=${ready.asr} memory=${ready.memory} k=${ready.k}`);

    // (a)
    const botId = await until(() => sim.idOf(BOT), 30000, 'bot visible').catch(() => null);
    check('a', Boolean(botId), `${BOT} appears as a participant`, botId ? `endpoint ${botId}, roster: ${JSON.stringify([...sim.peers.values()])}` : 'not seen');

    // (b)
    const ann = await sim.waitPub(/我是炉灵/, 30000).catch(() => null);
    check('b', Boolean(ann), `${BOT} posts its announcement in public chat`, ann ? JSON.stringify(ann.text.split('\n')[0]) : 'no announcement');

    // (c) 同意(consent on 时;whisper 模式下在开麦之前)
    let since = Date.now();
    if (consentOn) {
      await sim.say(`@${BOT} 同意`);
      const ackR = await sim.waitPub(/已同意 \d+ 人/, 30000, since).catch(() => null);
      check('c', Boolean(ackR) && (!whisper || /已同意 1 人/.test(ackR.text)), `"@${BOT} 同意" gets the consent receipt${whisper ? ` (only ${SIM}; ${NEG} never consents)` : ''}`, ackR ? JSON.stringify(ackR.text) : 'no reply');
    } else say(`(c) skipped: EMBER_CONSENT=off, nobody sends "@${BOT} 同意"`);

    if (whisper) {
      const me = sim.bridge.myId;
      const other = neg.bridge.myId;
      await sim.addMic();
      const tSpeak = Date.now();
      say(`${SIM} mic on (fake capture plays ${path.basename(o.wav)} in a loop)`);
      await until(() => Date.now() - tSpeak > o.speakSec * 1000 || (asrText(me).filter((t) => CONTENT.test(t)).length >= 2 && Date.now() - tSpeak > 30000), o.speakSec * 1000 + 5000, 'speech window').catch(() => {});
      const mine = asrText(me);
      check('f', finals(me).length > 0 && mine.some((t) => CONTENT.test(t)), `${SIM}'s speech is transcribed by local whisper with sensible text`,
        `${finals(me).length} asr_final events for ${me}; transcripts: ${JSON.stringify(mine)}; whisper timings: ${JSON.stringify(whisperLines(me).slice(0, 6))}`);
      // (m) 媒体
      const mA = await mediaStats(sim.bridge).catch((e) => [{ error: e.message }]);
      const mB = await mediaStats(neg.bridge).catch((e) => [{ error: e.message }]);
      extra.media = { [SIM]: mA, [NEG]: mB };
      const viaJvb = [...mA, ...mB].some((p) => p.pair && /:10000$/.test(p.pair.remote) && p.pair.protocol === 'udp');
      const flowing = mA.some((p) => p.outAudioBytes > 0) && finals(me).length > 0;
      check('m', flowing, 'media flows (ICE connected, RTP audio bytes, bot receives and transcribes)', `${SIM}: ${JSON.stringify(mA)}; ${NEG}: ${JSON.stringify(mB)}; via JVB UDP 10000: ${viaJvb}`);
      extra.viaJvb = viaJvb;
      extra.negId = other;
      extra.meId = me;
      extra.negFinalsBefore = finals(other).length;
    }

    // (d)
    since = Date.now();
    await sim.say(`@${BOT} 问 ${o.question}`);
    // consent on:回答只私信给已同意者;consent off(缺省):回答发公开聊天
    const ans = await (consentOn ? sim.waitPriv : sim.waitPub).call(sim, /【炉灵·回答】|未完成/, 120000, since).catch(() => null);
    const isAnswer = Boolean(ans && /【炉灵·回答】/.test(ans.text));
    const answerOk = isAnswer && ready.llm === true && (!whisper || (CONTENT.test(ans.text) && !/测试用户|旁听者/.test(ans.text.replace(/^[\s\S]*?答:/, ''))));
    check('d', answerOk, `"@${BOT} 问 ${o.question}" gets a ${ready.llm ? 'DeepSeek-backed' : 'MOCK (no LLM key!)'} answer ${consentOn ? 'by private message' : 'in public chat'}${whisper ? ' that reflects the speech, without names' : ''}`, ans ? JSON.stringify(ans.text) : 'no reply');

    if (whisper) {
      // (h) 纪要 → 批准 → 放行
      since = Date.now();
      await sim.say(`@${BOT} 纪要`);
      const draft = await sim.waitPriv(/纪要草稿 D\d+|未完成/, 180000, since).catch(() => null);
      extra.draft = draft?.text ?? null;
      const d = /纪要草稿 (D\d+)/.exec(draft?.text ?? '')?.[1];
      let rel = null;
      let appr = null;
      if (d) {
        since = Date.now();
        await sim.say(`@${BOT} 批准 ${d}`);
        appr = await sim.waitPub(/已获 \d+\/\d+ 人批准/, 30000, since).catch(() => null);
        rel = await sim.waitPub(/已放行纪要/, 60000, since).catch(() => null);
      }
      extra.approval = appr?.text ?? null;
      extra.released = rel?.text ?? null;
      check('h', Boolean(rel), `"@${BOT} 纪要" → private draft → "@${BOT} 批准 ${d ?? 'D?'}" → released minutes in public chat`, `draft: ${JSON.stringify(draft?.text ?? null)}; approvals: ${JSON.stringify(appr?.text ?? null)}; released: ${JSON.stringify(rel?.text ?? null)}`);
    }

    // (e)
    since = Date.now();
    await sim.say(`@${BOT} 结束`);
    const endR = await sim.waitPub(/散会/, 30000, since).catch(() => null);
    const botLeft = await until(() => sim.leftIds.has(botId), 20000, 'bot left').then(() => true, () => false);
    const code = await Promise.race([exited, new Promise((r) => setTimeout(() => r('timeout'), 20000))]);
    let simLeft = true;
    try { await sim.leave(); } catch { simLeft = false; }
    const exitEv = events.find((e) => e.ev === 'exit');
    extra.endReceipt = endR?.text ?? null;
    check('e', botLeft && code === 0 && simLeft && exitEv?.code === 0, 'both leave cleanly',
      `end receipt: ${endR ? JSON.stringify(endR.text) : 'none'}; ${SIM} saw ${BOT} leave: ${botLeft}; bot exit code: ${code}; bot {ev:exit}: ${JSON.stringify(exitEv ?? null)}; ${SIM} left: ${simLeft}`);

    if (whisper) {
      // (g) 旁听者:音频到了 bot(audio_stats.framesBy),但 consent on 时一句都没转写
      const st = events.find((e) => e.ev === 'audio_stats') ?? {};
      const other = extra.negId;
      const negFrames = st.framesBy?.[other] ?? 0;
      const negT = asrText(other);
      const negW = whisperLines(other);
      if (consentOn) {
        check('g', negFrames > 0 && finals(other).length === 0 && negT.length === 0 && negW.length === 0 && st.droppedUnackedFrames > 0,
          `negative: ${NEG} (never consented) spoke, audio reached the bot, but nothing was transcribed`,
          `frames from ${NEG} (${other}) at bot: ${negFrames}; droppedUnackedFrames: ${st.droppedUnackedFrames}; asr_final for ${other}: ${finals(other).length}; whisper requests for ${other}: ${negW.length}; audio_stats: ${JSON.stringify(st)}`);
      } else {
        check('g', finals(other).length > 0, `consent off: ${NEG} is transcribed too`, `asr_final for ${other}: ${finals(other).length}; transcripts: ${JSON.stringify(negT)}; audio_stats: ${JSON.stringify(st)}`);
      }
      extra.audioStats = st;
    }
  } catch (e) {
    fatal = e;
    say(`FATAL: ${e.message}`);
  } finally {
    if (botCode === null) { try { bot.stdin.write('{"cmd":"stop"}\n'); } catch { /* */ } await Promise.race([exited, new Promise((r) => setTimeout(r, 8000))]); if (botCode === null) bot.kill('SIGKILL'); }
    await sim.leave().catch(() => {});
    await neg?.leave().catch(() => {});
  }

  await sleep(200);
  const evNames = [...new Set(events.map((e) => e.ev))];
  say(`bot stdout events: ${evNames.join(', ')}`);
  const passed = results.filter((r) => r.ok).length;
  const total = results.length;
  say(`ember-jitsi live-selfhost: ${passed}/${total} checks passed${fatal ? ' (aborted)' : ''} · ${new Date().toISOString()}`);
  const chat = sim.chat.map(fmt);
  const transcripts = errLines.filter((x) => /asr_text |whisper \S+:/.test(x.l)).map((x) => x.l);
  const summary = [
    `ember-jitsi live-selfhost · ${new Date().toISOString()}`,
    `url: ${o.url}  room: ${o.room}  asr: ${o.asr}  consent: ${o.consent}${whisper ? `  whisper-lang: ${o.whisperLang}` : ''}`,
    '', '## checks', ...results.map((r) => `${r.ok ? 'PASS' : 'FAIL'} (${r.n}) ${r.what}${r.detail ? ` — ${r.detail}` : ''}`),
    `${passed}/${total} passed${fatal ? ` · aborted: ${fatal.message}` : ''}`,
    ...(whisper ? ['', '## transcripts / whisper timings (bot stderr)', ...transcripts, '', '## media', JSON.stringify(extra.media ?? null, null, 1), `via JVB UDP 10000: ${extra.viaJvb}`,
      '', '## minutes', `draft: ${extra.draft}`, `approvals: ${extra.approval}`, `released: ${extra.released}`, `end receipt: ${extra.endReceipt}`] : []),
    '', '## bot metadata events', ...events.map((e) => JSON.stringify(e)),
    '', `## chat (as seen by ${SIM}, incl. private messages)`, ...chat,
    '', '## run log', ...lines,
  ].join('\n');
  writeFileSync(path.join(o.out, 'summary.txt'), `${redact(summary)}\n`);
  process.stdout.write(`summary: ${path.join(o.out, 'summary.txt')}\n`);
  process.exitCode = passed === total && total > 0 && !fatal ? 0 : 1;
}

main().catch((e) => { process.stderr.write(`${e.stack ?? e}\n`); process.exitCode = 1; });
