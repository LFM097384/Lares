#!/usr/bin/env node
// ember-jitsi/invite · 「邀请炉灵进 Jitsi 会议」的小网页 + API。只监听本机(127.0.0.1 TCP 和 / 或 unix socket),
// 由 Jitsi web 容器里的 nginx 以 https://<jitsi>/ember/ 反代过来(见 deploy/ember-test/invite/)。不开新的公网端口。
//
//   node ember-jitsi/invite/server.mjs
// env:
//   EMBER_INVITE_CODE        邀请码(必需;放在 /etc/ember/invite.env,不进 git)
//   EMBER_INVITE_JITSI_URL   只允许这个 Jitsi 上的房间(缺省 JITSI_URL 或 https://107-173-80-39.sslip.io)
//   EMBER_INVITE_HOST_ALIASES 同一台服务器的其它主机名(逗号分隔;a-b-c-d.sslip.io ↔ a.b.c.d 自动互认)
//   EMBER_INVITE_HOST/PORT   TCP 监听(缺省 127.0.0.1:8190;PORT=0 关掉 TCP)
//   EMBER_INVITE_SOCKET      unix socket 路径(可选,如 /run/ember-invite/invite.sock,给容器里的 nginx 用)
//   EMBER_INVITE_MAX_BOTS    同时最多几个 bot(缺省 2)  EMBER_INVITE_MAX_PROCS bot + 演示说话人进程总数上限(缺省 3)
//   EMBER_INVITE_DEMO_WAV    演示说话人念的英文 WAV(缺省 <repo>/.data/ember-meet/demo-en.wav;中文会议用 EMBER_INVITE_DEMO_WAV_ZH,缺省 speaker.wav)
//   EMBER_INVITE_INSECURE_TLS=1 才给 bot 加 EMBER_JITSI_INSECURE_TLS(自签证书时;现在是 Let's Encrypt,缺省不加)
//   EMBER_INVITE_MAX_MINUTES bot 最长在会时间(缺省 180)  EMBER_INVITE_EMPTY_EXIT_SEC 房间没人多久后离开(缺省 120)
//   EMBER_INVITE_XVFB        1(缺省)= 用 xvfb-run 起有头 Chromium;0 = 无头
//   EMBER_INVITE_DATA        日志 / 记忆目录(缺省 <repo>/.data/ember-invite)
// bot = node ember-jitsi/index.mjs --asr whisper,继承本进程环境里的 DeepSeek 变量(LARES_AI_LLM_*),
// 删掉邀请码和任何 *DASHSCOPE* 变量。会议语言 lang=en|zh|auto → bot 的 EMBER_LANG(auto 按 en)和 --whisper-lang。
import http from 'node:http';
import path from 'node:path';
import { mkdirSync, appendFileSync, existsSync, unlinkSync, chmodSync, createWriteStream, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkCode, FailLimiter, parseRoom, langOf, BotManager, botEnv, defaultSpawn, hostAliases, randomRoom } from './lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.join(HERE, '..');
const REPO = path.join(PKG, '..');
const PAGE = () => readFileSync(path.join(HERE, 'page.html'), 'utf8');
const APP_JS = () => readFileSync(path.join(HERE, 'app.js'), 'utf8');

export const DEFAULT_JITSI_URL = 'https://107-173-80-39.sslip.io';
// API 的 message 是英文(新落地页缺省英文);error 码不变
const ERR = {
  bad_code: 'Wrong invite code.', rate_limited: 'Too many wrong codes; please try again later.', bad_room: 'Room names may only use letters, digits and - _ . (up to 64 characters).',
  other_host: 'Ember can only join meetings on this server.', bad_url: 'Could not read that meeting link; please enter just the room name.', bad_lang: 'Unknown language option.',
  busy: 'Ember is already in as many meetings as this test server allows; please try again later.', bad_request: 'Bad request.', not_configured: 'The server has no invite code configured.',
};
const jitsiUrlOf = (env) => String(env.EMBER_INVITE_JITSI_URL || env.JITSI_URL || DEFAULT_JITSI_URL).replace(/\/+$/, '');

export function createInviteApp({ env = process.env, manager, limiter = new FailLimiter(), log = (m) => process.stderr.write(`[ember-invite] ${m}\n`) } = {}) {
  const code = String(env.EMBER_INVITE_CODE ?? '');
  const jitsiUrl = jitsiUrlOf(env);
  const aliases = hostAliases(jitsiUrl, env.EMBER_INVITE_HOST_ALIASES);
  const json = (res, status, obj, extra = {}) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra });
    res.end(JSON.stringify(obj));
  };
  const clientKey = (req) => String(req.headers['x-real-ip'] ?? '').trim() || req.socket.remoteAddress || 'unix';

  async function body(req) {
    const chunks = [];
    let n = 0;
    for await (const c of req) { n += c.length; if (n > 4096) throw new Error('too_large'); chunks.push(c); }
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  }

  /// 邀请码 + 限流;通过返回 true,否则已经写好响应
  function authed(req, res, given) {
    const key = clientKey(req);
    const lim = limiter.check(key);
    if (!lim.ok) { json(res, 429, { ok: false, error: 'rate_limited', message: `${ERR.rate_limited} (about ${Math.ceil(lim.retryAfterSec / 60)} min)`, retryAfterSec: lim.retryAfterSec }, { 'retry-after': String(lim.retryAfterSec) }); return false; }
    if (!code) { json(res, 503, { ok: false, error: 'not_configured', message: ERR.not_configured }); return false; }
    if (!checkCode(given, code)) { limiter.fail(key); log(`wrong invite code from ${key}`); json(res, 403, { ok: false, error: 'bad_code', message: ERR.bad_code }); return false; }
    return true;
  }

  const roomOr400 = (res, input) => {
    try { return parseRoom(input, jitsiUrl, aliases); } catch (e) { json(res, 400, { ok: false, error: e.code ?? 'bad_room', message: ERR[e.code] ?? ERR.bad_room }); return null; }
  };

  async function handle(req, res) {
    const u = new URL(req.url, 'http://x');
    const p = u.pathname.replace(/^\/ember(?=\/|$)/, '') || '/';
    const sec = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY' };
    if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'", ...sec });
      return res.end(PAGE().replaceAll('{{JITSI_URL}}', jitsiUrl));
    }
    if (req.method === 'GET' && p === '/app.js') { res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store', ...sec }); return res.end(APP_JS()); }
    if (req.method === 'GET' && p === '/healthz') return json(res, 200, { ok: true, bots: manager.count, max: manager.max, procs: manager.procs ?? manager.count, maxProcs: manager.maxProcs ?? manager.max });
    if (req.method === 'GET' && p === '/api/status') {
      const room = roomOr400(res, u.searchParams.get('room'));
      if (!room) return undefined;
      return json(res, 200, { ok: true, room, meetingUrl: `${jitsiUrl}/${encodeURIComponent(room)}`, ...manager.status(room), now: Date.now(), bots: manager.count, max: manager.max });
    }
    if (req.method === 'POST' && (p === '/api/invite' || p === '/api/leave' || p === '/api/start')) {
      if (!/^application\/json\b/i.test(String(req.headers['content-type'] ?? ''))) return json(res, 415, { ok: false, error: 'bad_request', message: ERR.bad_request });
      let b;
      try { b = await body(req); } catch { return json(res, 400, { ok: false, error: 'bad_request', message: ERR.bad_request }); }
      if (!authed(req, res, b.code)) return undefined;
      // /api/start:服务器起一个随机房间名,不等 bot 进会就返回(页面马上把人带进会,bot 已经在进)
      const room = p === '/api/start' ? randomRoom() : roomOr400(res, b.room);
      if (!room) return undefined;
      if (p === '/api/leave') {
        const r = await manager.stop(room);
        log(`leave ${room}: ${r.status}`);
        return json(res, 200, { ok: true, room, status: r.status });
      }
      let lang;
      try { lang = langOf(b.lang); } catch { return json(res, 400, { ok: false, error: 'bad_lang', message: ERR.bad_lang }); }
      const demo = b.demo === true;
      log(`${p === '/api/start' ? 'start' : 'invite'} ${room} lang=${lang} demo=${demo}`);
      const r = await manager.start(room, lang, { demo, wait: p !== '/api/start' });
      log(`invite ${room}: ${r.status}${r.error ? ` ${r.error}` : ''}`);
      if (r.status === 'busy') return json(res, 429, { ok: false, error: 'busy', message: `${ERR.busy} (limit: ${r.max} meetings)`, max: r.max });
      if (r.status === 'error') return json(res, 502, { ok: false, error: 'bot_failed', message: `Ember could not join: ${r.error}`, detail: r.error });
      return json(res, 200, { ok: true, room, status: r.status, meetingUrl: `${jitsiUrl}/${encodeURIComponent(room)}` });
    }
    return json(res, 404, { ok: false, error: 'not_found' });
  }

  return (req, res) => { handle(req, res).catch((e) => { log(`handler error: ${e.message}`); if (!res.headersSent) json(res, 500, { ok: false, error: 'internal' }); else res.end(); }); };
}

/// lang(邀请页的会议语言 auto|zh|en)→ bot 的聊天语言:zh → zh;其余 → en
export const chatLangForInvite = (lang) => (lang === 'zh' ? 'zh' : 'en');

/// 真进程版 spawnBot:node ember-jitsi/index.mjs(缺省套 xvfb-run 用有头 Chromium);自成进程组,方便整组结束
export function makeSpawnBot({ env = process.env, dataDir, jitsiUrl, log = () => {} }) {
  return (room, lang) => {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dir = path.join(dataDir, 'logs', `${stamp}-${room}`);
    mkdirSync(dir, { recursive: true });
    const childEnv = botEnv(env, {
      EMBER_JITSI_ASR: 'whisper', EMBER_WHISPER_LANG: lang, EMBER_LANG: chatLangForInvite(lang), JITSI_URL: jitsiUrl,
      ...(env.EMBER_INVITE_INSECURE_TLS === '1' ? { EMBER_JITSI_INSECURE_TLS: '1' } : {}),
      EMBER_JITSI_MAX_MINUTES: String(env.EMBER_INVITE_MAX_MINUTES || 180), EMBER_JITSI_EMPTY_EXIT_SEC: String(env.EMBER_INVITE_EMPTY_EXIT_SEC || 120),
      EMBER_MEMORY_DIR: path.join(dataDir, 'memory'),
    });
    const botArgs = [path.join(PKG, 'index.mjs'), '--room', room, '--url', jitsiUrl, '--asr', 'whisper', '--whisper-lang', lang, '--lang', chatLangForInvite(lang)];
    const xvfb = env.EMBER_INVITE_XVFB !== '0';
    const [cmd, args] = xvfb ? ['xvfb-run', ['-a', '-s', '-screen 0 1280x720x24', process.execPath, ...botArgs, '--headful']] : [process.execPath, botArgs];
    const child = defaultSpawn(cmd, args, { env: childEnv, stdio: ['pipe', 'pipe', 'pipe'], detached: true, cwd: REPO });
    child.killGroup = (sig) => process.kill(-child.pid, sig);
    const ev = createWriteStream(path.join(dir, 'events.jsonl'), { flags: 'a' });
    const er = createWriteStream(path.join(dir, 'bot.stderr.log'), { flags: 'a' });
    child.stdout.on('data', (d) => ev.write(d));
    child.stderr.on('data', (d) => er.write(d));
    child.on('exit', () => { ev.end(); er.end(); });
    log(`spawned bot ${room} pid=${child.pid} logs=${dir}`);
    return child;
  };
}

/// 演示说话人「Demo Speaker」:ember-jitsi/tool/demo-speaker.mjs(有头 Chromium + 假麦念 WAV 一遍)。没有 WAV → null(页面显示 unavailable)
export function makeSpawnSpeaker({ env = process.env, dataDir, jitsiUrl, log = () => {} }) {
  const wavEn = env.EMBER_INVITE_DEMO_WAV || path.join(REPO, '.data', 'ember-meet', 'demo-en.wav');
  const wavZh = env.EMBER_INVITE_DEMO_WAV_ZH || path.join(REPO, '.data', 'ember-meet', 'speaker.wav');
  return (room, lang) => {
    const wav = lang === 'zh' && existsSync(wavZh) ? wavZh : wavEn;
    if (!existsSync(wav)) throw new Error(`demo WAV missing: ${wav}`);
    const dir = path.join(dataDir, 'logs', `${new Date().toISOString().replace(/[:.]/g, '-')}-${room}-speaker`);
    mkdirSync(dir, { recursive: true });
    const childEnv = botEnv(env, { ...(env.EMBER_INVITE_INSECURE_TLS === '1' ? { EMBER_JITSI_INSECURE_TLS: '1' } : {}) });
    for (const k of Object.keys(childEnv)) if (/^LARES_AI_LLM_/.test(k)) delete childEnv[k]; // 说话人用不着 LLM key
    const spArgs = [path.join(PKG, 'tool', 'demo-speaker.mjs'), '--url', jitsiUrl, '--room', room, '--wav', wav, '--name', lang === 'zh' ? '演示发言人' : 'Demo Speaker',
      '--max-min', String(env.EMBER_INVITE_MAX_MINUTES || 180)];
    const xvfb = env.EMBER_INVITE_XVFB !== '0';
    const [cmd, args] = xvfb ? ['xvfb-run', ['-a', '-s', '-screen 0 1280x720x24', process.execPath, ...spArgs, '--headful']] : [process.execPath, spArgs];
    const child = defaultSpawn(cmd, args, { env: childEnv, stdio: ['pipe', 'pipe', 'pipe'], detached: true, cwd: REPO });
    child.killGroup = (sig) => process.kill(-child.pid, sig);
    const ev = createWriteStream(path.join(dir, 'events.jsonl'), { flags: 'a' });
    const er = createWriteStream(path.join(dir, 'speaker.stderr.log'), { flags: 'a' });
    child.stdout.on('data', (d) => ev.write(d));
    child.stderr.on('data', (d) => er.write(d));
    child.on('exit', () => { ev.end(); er.end(); });
    log(`spawned demo speaker ${room} pid=${child.pid}`);
    return child;
  };
}

export async function main(env = process.env) {
  const log = (m) => process.stderr.write(`[ember-invite] ${m}\n`);
  if (String(env.EMBER_INVITE_CODE ?? '').length < 8) log('警告:EMBER_INVITE_CODE 没配置或太短,所有邀请都会被拒绝');
  const jitsiUrl = jitsiUrlOf(env);
  const dataDir = env.EMBER_INVITE_DATA || path.join(REPO, '.data', 'ember-invite');
  mkdirSync(dataDir, { recursive: true });
  const evLog = path.join(dataDir, 'events.jsonl');
  const manager = new BotManager({
    max: Number(env.EMBER_INVITE_MAX_BOTS || 2), maxProcs: Number(env.EMBER_INVITE_MAX_PROCS || 3), log,
    spawnBot: makeSpawnBot({ env, dataDir, jitsiUrl, log }),
    spawnSpeaker: makeSpawnSpeaker({ env, dataDir, jitsiUrl, log }),
    onEvent: (room, e) => { try { appendFileSync(evLog, `${JSON.stringify({ at: new Date().toISOString(), room, ...e })}\n`); } catch { /* */ } },
  });
  const app = createInviteApp({ env, manager, log });
  const servers = [];
  const port = Number(env.EMBER_INVITE_PORT ?? 8190);
  if (port > 0) {
    const s = http.createServer(app);
    await new Promise((r, j) => { s.once('error', j); s.listen(port, env.EMBER_INVITE_HOST || '127.0.0.1', r); });
    log(`listening on http://${env.EMBER_INVITE_HOST || '127.0.0.1'}:${s.address().port}`);
    servers.push(s);
  }
  if (env.EMBER_INVITE_SOCKET) {
    const sock = env.EMBER_INVITE_SOCKET;
    if (existsSync(sock)) unlinkSync(sock);
    const s = http.createServer(app);
    await new Promise((r, j) => { s.once('error', j); s.listen(sock, r); });
    chmodSync(sock, 0o660);
    log(`listening on unix:${sock}`);
    servers.push(s);
  }
  for (const s of servers) { s.requestTimeout = 180_000; s.headersTimeout = 10_000; }
  const shutdown = async () => { log('shutting down: stopping bots'); await manager.stopAll(); for (const s of servers) s.close(); process.exit(0); };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  return { servers, manager };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { process.stderr.write(`[ember-invite] fatal: ${e.stack ?? e}\n`); process.exit(1); });
}
