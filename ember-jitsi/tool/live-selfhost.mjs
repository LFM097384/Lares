#!/usr/bin/env node
// ember-jitsi · 对自建 Jitsi 的实况测试(纯文字,无 ASR):炉灵 bot(子进程 index.mjs --asr off)+ 一个模拟真人「测试用户」。
//
//   node ember-jitsi/tool/live-selfhost.mjs [--url https://107.173.80.39] [--room <name>] [--out <dir>] [--headful] [--question "…"]
//   (服务器上用 deploy/ember-test/jitsi-live.sh,它负责加载 DeepSeek env、xvfb-run)
//
// 检查:
//   (a) 炉灵出现在参会者列表   (b) 炉灵在公开聊天发入会公告   (c)「@炉灵 同意」→ 公开回执「已同意 n 人 …」
//   (d)「@炉灵 问 …」→ 私信【炉灵·回答】(有 LLM key 时由 DeepSeek 生成)   (e) 召集人「@炉灵 结束」→ 散会回执、bot 离会退出 0、测试用户离会
// 产出(<out>,缺省 <repo>/.data/jitsi-live/<时间戳>/):chat.log(完整聊天,含私信)、events.jsonl(bot stdout 元数据事件)、
//   bot.stderr.log、summary.txt(脱敏:形似密钥的串一律打码)。
// 绝不使用 DashScope:传给 bot 的环境里删掉所有 *DASHSCOPE* 变量,并强制 EMBER_JITSI_ASR=off。
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { simUser, until } from './sim-user.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.join(HERE, '..');
const REPO = path.join(PKG, '..');
const BOT = '炉灵';
const SIM = '测试用户';

function args(argv) {
  const o = { url: process.env.JITSI_URL || 'https://107.173.80.39', room: `ember-live-${randomBytes(4).toString('hex')}`, headful: false, question: '刚才大家讨论了什么?' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--url') o.url = argv[++i];
    else if (a === '--room') o.room = argv[++i];
    else if (a === '--out') o.out = argv[++i];
    else if (a === '--question') o.question = argv[++i];
    else if (a === '--headful') o.headful = true;
    else throw new Error(`unknown argument ${a}`);
  }
  o.out ??= path.join(REPO, '.data', 'jitsi-live', new Date().toISOString().replace(/[:.]/g, '-'));
  return o;
}

/// 脱敏:形似 API key / bearer token 的串打码(聊天里的测试名字保留)
export function redact(s) {
  return String(s)
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, 'sk-***')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._-]{8,}/gi, '$1***')
    .replace(/\b[A-Fa-f0-9]{32,}\b/g, (m) => `${m.slice(0, 6)}…(${m.length})`);
}

async function main() {
  const o = args(process.argv.slice(2));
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

  say(`url=${o.url} room=${o.room} out=${o.out}`);
  const sim = simUser({ url: o.url, room: o.room, name: SIM, headless: !o.headful, log: (m) => say(`sim bridge: ${m}`), onChat: (m) => appendFileSync(chatLog, `${fmt(m)}\n`) });

  // 测试用户先进会:这样能收到炉灵的入会公告,也是召集人(另加 --convener-name 双保险)
  await sim.join();
  say(`${SIM} joined (${sim.bridge.myId})`);

  const env = { ...process.env, EMBER_JITSI_ASR: 'off', EMBER_JITSI_INSECURE_TLS: process.env.EMBER_JITSI_INSECURE_TLS ?? '1', EMBER_MEMORY_DIR: path.join(o.out, 'memory') };
  for (const k of Object.keys(env)) if (/DASHSCOPE/i.test(k)) delete env[k];
  const botArgs = [path.join(PKG, 'index.mjs'), '--room', o.room, '--url', o.url, '--asr', 'off', '--convener-name', SIM];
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
  bot.stderr.on('data', (d) => appendFileSync(stderrFile, redact(String(d))));
  const exited = new Promise((r) => bot.on('exit', (code) => r(code)));
  let botCode = null;
  exited.then((c) => { botCode = c; });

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

    // (c)
    let since = Date.now();
    await sim.say(`@${BOT} 同意`);
    const ackR = await sim.waitPub(/已同意 \d+ 人/, 30000, since).catch(() => null);
    check('c', Boolean(ackR), `"@${BOT} 同意" gets the consent receipt`, ackR ? JSON.stringify(ackR.text) : 'no reply');

    // (d)
    since = Date.now();
    await sim.say(`@${BOT} 问 ${o.question}`);
    const ans = await sim.waitPriv(/【炉灵·回答】|未完成/, 120000, since).catch(() => null);
    const isAnswer = Boolean(ans && /【炉灵·回答】/.test(ans.text));
    check('d', isAnswer && ready.llm === true, `"@${BOT} 问 …" gets a ${ready.llm ? 'DeepSeek-backed' : 'MOCK (no LLM key!)'} answer by private message`, ans ? JSON.stringify(ans.text) : 'no reply');

    // (e)
    since = Date.now();
    await sim.say(`@${BOT} 结束`);
    const endR = await sim.waitPub(/散会/, 30000, since).catch(() => null);
    const botLeft = await until(() => sim.leftIds.has(botId), 20000, 'bot left').then(() => true, () => false);
    const code = await Promise.race([exited, new Promise((r) => setTimeout(() => r('timeout'), 20000))]);
    let simLeft = true;
    try { await sim.leave(); } catch { simLeft = false; }
    const exitEv = events.find((e) => e.ev === 'exit');
    check('e', botLeft && code === 0 && simLeft && exitEv?.code === 0, 'both leave cleanly',
      `end receipt: ${endR ? JSON.stringify(endR.text) : 'none'}; ${SIM} saw ${BOT} leave: ${botLeft}; bot exit code: ${code}; bot {ev:exit}: ${JSON.stringify(exitEv ?? null)}; ${SIM} left: ${simLeft}`);
  } catch (e) {
    fatal = e;
    say(`FATAL: ${e.message}`);
  } finally {
    if (botCode === null) { try { bot.stdin.write('{"cmd":"stop"}\n'); } catch { /* */ } await Promise.race([exited, new Promise((r) => setTimeout(r, 8000))]); if (botCode === null) bot.kill('SIGKILL'); }
    await sim.leave().catch(() => {});
  }

  const evNames = [...new Set(events.map((e) => e.ev))];
  say(`bot stdout events: ${evNames.join(', ')}`);
  const passed = results.filter((r) => r.ok).length;
  say(`ember-jitsi live-selfhost: ${passed}/5 checks passed${fatal ? ' (aborted)' : ''} · ${new Date().toISOString()}`);
  const chat = sim.chat.map(fmt);
  const summary = [
    `ember-jitsi live-selfhost · ${new Date().toISOString()}`,
    `url: ${o.url}  room: ${o.room}`,
    '', '## checks', ...results.map((r) => `${r.ok ? 'PASS' : 'FAIL'} (${r.n}) ${r.what}${r.detail ? ` — ${r.detail}` : ''}`),
    `${passed}/5 passed${fatal ? ` · aborted: ${fatal.message}` : ''}`,
    '', '## bot metadata events', ...events.map((e) => JSON.stringify(e)),
    '', '## chat (as seen by 测试用户, incl. private messages)', ...chat,
    '', '## run log', ...lines,
  ].join('\n');
  writeFileSync(path.join(o.out, 'summary.txt'), `${redact(summary)}\n`);
  process.stdout.write(`summary: ${path.join(o.out, 'summary.txt')}\n`);
  process.exitCode = passed === 5 && !fatal ? 0 : 1;
}

main().catch((e) => { process.stderr.write(`${e.stack ?? e}\n`); process.exitCode = 1; });
