#!/usr/bin/env node
// ember-jitsi · 炉灵(Ember)在 Jitsi Meet 上的进程入口。显示名「炉灵」。
// Ember 本体(../ember)与平台无关;这里只做 Jitsi 那一半:无头 Chromium + lib-jitsi-meet 进会(bridge.mjs)、
// 会议聊天 = 房间通道(port.mjs + commands.mjs)、逐人音频 → ASR(本地 whisper.cpp 或 DashScope 实时 ASR)。
//
//   node ember-jitsi/index.mjs --room <name> [--url https://jitsi.example] [--k n] [--memory-dir d] [--asr whisper|dashscope|mock|none|off] [--whisper-lang auto|zh|en] [--convener-name 张伟]
// env:JITSI_URL(缺省 https://localhost:8443)  JITSI_INSECURE=1 或 EMBER_JITSI_INSECURE_TLS=1(接受自签证书;localhost 自动)
//      EMBER_JITSI_ASR=whisper|dashscope|mock|none|off(off = none:不做 ASR 的纯文字模式)
//      EMBER_WHISPER_URL(缺省 http://127.0.0.1:8178,本机 whisper-server)  EMBER_WHISPER_LANG=auto|zh|en(缺省 auto)
//      LARES_AI_LLM_BASE_URL / LARES_AI_LLM_API_KEY(或 LARES_AI_LLM_KEY)/ LARES_AI_LLM_MODEL(无 key → 确定性 mock 路径)
//      LARES_DASHSCOPE_API_KEY(--asr dashscope 时必需)  EMBER_MEMORY_DIR  EMBER_K  EMBER_SCOPE
// stdout:一行一个 JSON 元数据事件(ready / host / released / ended / error / exit),绝无会话文字。
// stdin:{"cmd":"stop"} 或 SIGINT → 散会、离会、退出。退出码:0 正常;1 崩溃 / 连接断;2 参数。
import path from 'node:path';
import readline from 'node:readline';
import { createHash } from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createEmber, createDeepSeekLLM, MockAsr, AGENT_NAME } from '../ember/index.mjs';
import { jitsiPort } from './port.mjs';
import { WhisperAsr, DEFAULT_WHISPER_URL, whisperLangOf } from './whisper.mjs';
import { BOT_NAME_EN } from './i18n.mjs';

export const EXIT = Object.freeze({ OK: 0, CRASH: 1, BAD_ARGS: 2 });
export const DEFAULT_URL = 'https://localhost:8443';
export class UsageError extends Error {}
const HERE = path.dirname(fileURLToPath(import.meta.url));

export function parseArgs(argv) {
  const o = {};
  const need = (i) => { if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw new UsageError(`missing value for ${argv[i]}`); return argv[i + 1]; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case '--room': o.room = need(i); i++; break;
      case '--url': o.url = need(i); i++; break;
      case '--k': o.k = Number(need(i)); i++; break;
      case '--memory-dir': o.memoryDir = need(i); i++; break;
      case '--asr': o.asr = need(i); i++; break;
      case '--whisper-lang': o.whisperLang = need(i); i++; break;
      case '--lang': o.lang = need(i); i++; break;
      case '--scope': o.scope = need(i); i++; break;
      case '--convener-name': o.convenerName = need(i); i++; break;
      case '--headful': o.headful = true; break;
      case '--help': case '-h': o.help = true; break;
      default: throw new UsageError(`unknown argument ${a}`);
    }
  }
  if (o.lang !== undefined) o.lang = meetingLangOf(o.lang, '--lang');
  if (o.k !== undefined && (!Number.isInteger(o.k) || o.k < 1 || o.k > 20)) throw new UsageError('--k must be an integer 1..20');
  if (o.room !== undefined && !/^[A-Za-z0-9_.-]{1,64}$/.test(o.room)) throw new UsageError('--room must match [A-Za-z0-9_.-]{1,64}');
  if (o.asr !== undefined) o.asr = asrKindOf(o.asr, '--asr');
  if (o.whisperLang !== undefined) { try { o.whisperLang = whisperLangOf(o.whisperLang, '--whisper-lang'); } catch (e) { throw new UsageError(e.message); } }
  if (o.url !== undefined) { try { const u = new URL(o.url); if (!/^https?:$/.test(u.protocol)) throw new Error(); } catch { throw new UsageError('--url must be an http(s) URL'); } }
  return o;
}

/// ASR 种类:whisper(本地 whisper.cpp)| dashscope | mock | none;`off` 是 `none` 的别名 —— 无 ASR 的纯文字模式:
/// 进会、聊天命令、参会者、Ember 输出照常,只是没有转写(不需要任何 ASR key)
export const ASR_KINDS = Object.freeze(['whisper', 'dashscope', 'mock', 'none']);
export function asrKindOf(v, where = 'EMBER_JITSI_ASR') {
  const s = String(v ?? '').trim().toLowerCase();
  const k = s === 'off' ? 'none' : s;
  if (!ASR_KINDS.includes(k)) throw new UsageError(`${where} must be whisper|dashscope|mock|none|off`);
  return k;
}

/// 同意开关 EMBER_CONSENT:on|1|true|yes = 只转写已同意者(原行为);其余(缺省)= 人人视为已同意。与 ../ember 的 consentFromEnv 同义。
/// 会议语言 EMBER_LANG / --lang:en | zh。英文模式:显示名「Ember」、聊天全英文、answer / minutes 用英文写、whisper 缺省 en。未设 = 中文(老行为)。
export function meetingLangOf(v, where = 'EMBER_LANG') {
  const s = String(v ?? '').trim().toLowerCase();
  if (!s) return null;
  if (s !== 'en' && s !== 'zh') throw new UsageError(`${where} must be en|zh`);
  return s;
}

export function consentOf(env = process.env) { return /^(on|1|true|yes)$/i.test(String(env.EMBER_CONSENT ?? '').trim()); }

/// 记忆作用域:hash(服务器 host + 房间名) —— 同一个房间名 = 同一个「圈」
export function scopeOf(url, room) { return createHash('sha256').update(`${new URL(url).host}/${String(room).toLowerCase()}`).digest('hex').slice(0, 24); }

export async function llmFromEnv(env = process.env) {
  const key = String(env.LARES_AI_LLM_API_KEY ?? '').trim() || String(env.LARES_AI_LLM_KEY ?? '').trim();
  if (!key) return null;
  return createDeepSeekLLM({
    baseUrl: String(env.LARES_AI_LLM_BASE_URL ?? '').trim() || 'https://api.deepseek.com',
    key, model: String(env.LARES_AI_LLM_MODEL ?? '').trim() || 'deepseek-flash', retries: 2, timeoutMs: 60_000,
  });
}

export async function asrFromEnv(kind, env = process.env, log = () => {}, opts = {}) {
  if (kind === 'none') return null;
  if (kind === 'mock') return new MockAsr();
  if (kind === 'whisper') {
    let lang;
    try { lang = whisperLangOf(opts.whisperLang ?? env.EMBER_WHISPER_LANG); } catch (e) { throw new UsageError(e.message); }
    const url = String(env.EMBER_WHISPER_URL ?? '').trim() || DEFAULT_WHISPER_URL;
    const asr = new WhisperAsr({ url, lang, log });
    if (!(await asr.warmup())) log(`whisper-server 不可达: ${url}`);
    else log(`whisper-server ${url} lang=${lang}`);
    return asr;
  }
  const key = String(env.LARES_DASHSCOPE_API_KEY ?? '').trim();
  if (!key) throw new UsageError('LARES_DASHSCOPE_API_KEY missing (--asr dashscope)');
  const { loadWs } = await import('./deps.mjs');
  const { DashscopeAsr } = await import('../hearthvoice/providers/dashscope.mjs');
  return new DashscopeAsr({ apiKey: key, host: env.LARES_DASHSCOPE_HOST, log, WebSocket: await loadWs() });
}

/// 包一层 ASR provider:每句定稿发一个元数据事件 {ev:'asr_final', endpoint, chars} —— 只有长度,绝无文字
/// 只供测试机实况测试:debugLog 给定时(EMBER_JITSI_DEBUG_TRANSCRIPTS=1)把已同意者的定稿原文写到 stderr。缺省关;邀请服务从不打开。
export function meteredAsr(asr, emit, debugLog = null) {
  if (!asr) return null;
  return {
    warmup: asr.warmup?.bind(asr),
    open(o) {
      return asr.open({ ...o, onFinal: (text) => { try { emit({ ev: 'asr_final', endpoint: o.identity, chars: String(text ?? '').length }); } catch { /* */ } try { debugLog?.(`asr_text ${o.identity}: ${String(text ?? '')}`); } catch { /* */ } o.onFinal?.(text); } });
    },
  };
}

/**
 * 进会并开始会话。返回 { ember, port, bridge, stop(code), done: Promise<code> }。
 * 测试注入 o.bridge(假 bridge)/ o.asr / o.llm / o.memory。
 */
export async function runEmberJitsi(o) {
  const env = o.env ?? process.env;
  const emit = o.emit ?? (() => {});
  const log = o.log ?? ((m) => process.stderr.write(`[ember-jitsi] ${m}\n`));
  const url = o.url ?? env.JITSI_URL ?? DEFAULT_URL;
  const room = o.room;
  const lang = o.lang !== undefined ? meetingLangOf(o.lang, '--lang') : meetingLangOf(env.EMBER_LANG); // null = 未指定(中文界面,skill 按内容语言)
  const kEnv = Number(String(env.EMBER_K ?? '').trim() || NaN);
  const k = o.k ?? (Number.isInteger(kEnv) && kEnv >= 1 ? kEnv : null);
  const scopeId = o.scope ?? env.EMBER_SCOPE ?? scopeOf(url, room);
  const memoryDir = o.memoryDir ?? path.join(env.EMBER_MEMORY_DIR || path.join(HERE, '..', 'server', 'data', 'ember_jitsi_memory'), scopeId);
  let bridge = o.bridge;
  if (!bridge) {
    const { JitsiBrowserBridge } = await import('./bridge.mjs');
    bridge = new JitsiBrowserBridge({ url, room, name: lang === 'en' ? BOT_NAME_EN : AGENT_NAME, tapAudio: true, headless: !o.headful, log });
  }
  const port = jitsiPort(bridge, { log, lang: lang ?? 'zh', convenerName: o.convenerName ?? env.EMBER_CONVENER_NAME ?? null, onHost: (ev) => emit({ ev: 'host', ...ev }) });
  // 元数据:在场真人数(没有名字);邀请服务据此在第一个真人进来后才起演示说话人
  const presence = () => { try { emit({ ev: 'presence', humans: port.participants().length }); } catch { /* */ } };
  port.on('joined', presence).on('left', presence);
  const llm = o.llm !== undefined ? o.llm : await llmFromEnv(env);
  const rawAsr = o.asr !== undefined ? o.asr : await asrFromEnv(o.asrKind ?? 'dashscope', env, (m) => log(`asr: ${m}`), { whisperLang: o.whisperLang ?? (env.EMBER_WHISPER_LANG ? undefined : (lang === 'en' ? 'en' : undefined)) });
  const asr = meteredAsr(rawAsr, emit, env.EMBER_JITSI_DEBUG_TRANSCRIPTS === '1' ? log : null);

  let resolveDone;
  const done = new Promise((r) => { resolveDone = r; });
  let stopping = null;
  let ember = null;
  const stop = (code = EXIT.OK) => {
    stopping ??= (async () => {
      const hard = setTimeout(() => resolveDone(code), 5000);
      hard.unref?.();
      try { await ember?.session.end('stop'); } catch { /* */ }
      // 媒体诊断(只有计数):bot 收到的逐 endpoint 音频帧数、因未同意在转写前丢掉的帧数
      try { emit({ ev: 'audio_stats', framesBy: Object.fromEntries(bridge.stats?.audioBy ?? []), droppedUnackedFrames: ember?.session.counts.droppedUnackedFrames ?? 0, utterances: ember?.session.counts.utterances ?? 0, asrDropped: rawAsr?.dropped ?? null }); } catch { /* */ }
      await new Promise((r) => setTimeout(r, 300)); // 让 ended 回执发到聊天
      try { await port.leave(); } catch { /* */ }
      clearTimeout(hard);
      resolveDone(code);
    })();
    return stopping.then(() => done);
  };

  ember = await createEmber({
    port, llm, asr, memoryDir, memory: o.memory, skills: o.skills, log, emit,
    policy: { k, convenerId: null, scopeId, consent: o.consent ?? consentOf(env), lang },
    onEnded: () => { setTimeout(() => stop(EXIT.OK), 300).unref?.(); },
    sessionOpts: o.sessionOpts ?? {}, autoLeave: false,
  });
  port.on('disconnected', (why) => {
    log(`连接断开(${why})`);
    emit({ ev: 'error', where: 'jitsi', message: String(why) });
    stop(ember.session.ended ? EXIT.OK : EXIT.CRASH);
  });
  await ember.start();
  presence(); // 进会时已在场的人不走 'joined' 事件(port 在 join 期间压住,由 start() 按召集人顺序补),这里补一次计数
  // 自动离会:EMBER_JITSI_MAX_MINUTES(会长上限)、EMBER_JITSI_EMPTY_EXIT_SEC(房间里没有真人持续这么久)。缺省都不启用。
  const maxMin = Number(o.maxMinutes ?? env.EMBER_JITSI_MAX_MINUTES ?? 0);
  const emptySec = Number(o.emptyExitSec ?? env.EMBER_JITSI_EMPTY_EXIT_SEC ?? 0);
  if (maxMin > 0) {
    const t = setTimeout(() => { log(`到达会长上限 ${maxMin} 分钟,离会`); emit({ ev: 'auto_exit', why: 'max_duration' }); stop(EXIT.OK); }, maxMin * 60_000);
    t.unref?.();
    done.then(() => clearTimeout(t));
  }
  if (emptySec > 0) {
    let emptySince = Date.now();
    const iv = setInterval(() => {
      if (port.participants().length > 0) { emptySince = Date.now(); return; }
      if (Date.now() - emptySince >= emptySec * 1000) { clearInterval(iv); log(`房间空了 ${emptySec}s,离会`); emit({ ev: 'auto_exit', why: 'empty' }); stop(EXIT.OK); }
    }, Math.min(5000, emptySec * 250));
    iv.unref?.();
    done.then(() => clearInterval(iv));
  }
  emit({ ev: 'ready', room, selfId: port.selfId, endpoint: bridge.myId ?? null, llm: Boolean(llm), asr: asr ? (o.asrKind ?? 'dashscope') : 'none', memory: ember.memory.kind, k: k ?? 'auto', lang: lang ?? 'zh' });
  return { ember, port, bridge, memoryDir, scopeId, stop, done };
}

const USAGE = 'usage: node ember-jitsi/index.mjs --room <name> [--url https://…] [--k n] [--memory-dir dir] [--asr whisper|dashscope|mock|none|off] [--whisper-lang auto|zh|en] [--lang en|zh] [--convener-name name] [--scope id] [--headful]';

export async function main(argv = process.argv.slice(2), env = process.env, { stdin = process.stdin, out = (ev) => process.stdout.write(`${JSON.stringify(ev)}\n`), run = runEmberJitsi } = {}) {
  const fatal = (code, message) => { out({ ev: 'error', message }); out({ ev: 'exit', code }); return code; };
  let args;
  let asrKind;
  try {
    args = parseArgs(argv);
    if (args.help) { process.stderr.write(`${USAGE}\n`); return EXIT.OK; }
    if (!args.room) throw new UsageError('--room is required');
    asrKind = args.asr ?? (String(env.EMBER_JITSI_ASR ?? '').trim() ? asrKindOf(env.EMBER_JITSI_ASR) : 'dashscope');
  } catch (e) {
    process.stderr.write(`${USAGE}\n`);
    return fatal(EXIT.BAD_ARGS, `bad_args: ${e.message}`);
  }
  let bot;
  try {
    bot = await run({ room: args.room, url: args.url, k: args.k, memoryDir: args.memoryDir, scope: args.scope, convenerName: args.convenerName, headful: args.headful, whisperLang: args.whisperLang, lang: args.lang, asrKind, env, emit: out });
  } catch (e) {
    if (e instanceof UsageError) return fatal(EXIT.BAD_ARGS, e.message);
    return fatal(EXIT.CRASH, `start_failed: ${e.message}`);
  }
  const onSig = () => bot.stop(EXIT.OK);
  process.once('SIGINT', onSig);
  process.once('SIGTERM', onSig);
  const rl = readline.createInterface({ input: stdin });
  rl.on('line', (line) => { let m; try { m = JSON.parse(line); } catch { return; } if (m?.cmd === 'stop') bot.stop(EXIT.OK); });
  const code = await bot.done;
  rl.close();
  stdin.unref?.();
  process.off('SIGINT', onSig);
  process.off('SIGTERM', onSig);
  out({ ev: 'exit', code });
  return code;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main().then((code) => { process.exitCode = code; }, (e) => {
    process.stdout.write(`${JSON.stringify({ ev: 'error', message: String(e?.message ?? e) })}\n`);
    process.exitCode = EXIT.CRASH;
  });
}
