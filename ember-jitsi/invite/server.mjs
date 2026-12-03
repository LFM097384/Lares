#!/usr/bin/env node
// ember-jitsi/invite · 「邀请炉灵进 Jitsi 会议」的小网页 + API。只监听本机(127.0.0.1 TCP 和 / 或 unix socket),
// 由 Jitsi web 容器里的 nginx 以 https://<jitsi>/ember/ 反代过来(见 deploy/ember-test/invite/)。不开新的公网端口。
//
//   node ember-jitsi/invite/server.mjs
// env:
//   EMBER_INVITE_CODE        邀请码(必需;放在 /etc/ember/invite.env,不进 git)
//   EMBER_INVITE_JITSI_URL   只允许这个 Jitsi 上的房间(缺省 JITSI_URL 或 https://107.173.80.39)
//   EMBER_INVITE_HOST/PORT   TCP 监听(缺省 127.0.0.1:8190;PORT=0 关掉 TCP)
//   EMBER_INVITE_SOCKET      unix socket 路径(可选,如 /run/ember-invite/invite.sock,给容器里的 nginx 用)
//   EMBER_INVITE_MAX_BOTS    同时最多几个 bot(缺省 2)
//   EMBER_INVITE_MAX_MINUTES bot 最长在会时间(缺省 180)  EMBER_INVITE_EMPTY_EXIT_SEC 房间没人多久后离开(缺省 120)
//   EMBER_INVITE_XVFB        1(缺省)= 用 xvfb-run 起有头 Chromium;0 = 无头
//   EMBER_INVITE_DATA        日志 / 记忆目录(缺省 <repo>/.data/ember-invite)
// bot = node ember-jitsi/index.mjs --asr whisper,继承本进程环境里的 DeepSeek 变量(LARES_AI_LLM_*),
// 删掉邀请码和任何 *DASHSCOPE* 变量,加 EMBER_JITSI_INSECURE_TLS=1(自签证书)。
import http from 'node:http';
import path from 'node:path';
import { mkdirSync, appendFileSync, existsSync, unlinkSync, chmodSync, createWriteStream, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkCode, FailLimiter, parseRoom, langOf, BotManager, botEnv, defaultSpawn } from './lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.join(HERE, '..');
const REPO = path.join(PKG, '..');
const PAGE = () => readFileSync(path.join(HERE, 'page.html'), 'utf8');
const APP_JS = () => readFileSync(path.join(HERE, 'app.js'), 'utf8');

const ERR_ZH = {
  bad_code: '邀请码不对。', rate_limited: '错误次数太多,请稍后再试。', bad_room: '房间名只能用字母、数字和 - _ .(最长 64 个字符)。',
  other_host: '只能邀请炉灵进本服务器上的会议。', bad_url: '会议链接看不懂,请直接填房间名。', bad_lang: '语言选项不对。',
  busy: '同时在用炉灵的会议已达上限,请稍后再试。', bad_request: '请求格式不对。', not_configured: '服务器没有配置邀请码。',
};

export function createInviteApp({ env = process.env, manager, limiter = new FailLimiter(), log = (m) => process.stderr.write(`[ember-invite] ${m}\n`) } = {}) {
  const code = String(env.EMBER_INVITE_CODE ?? '');
  const jitsiUrl = String(env.EMBER_INVITE_JITSI_URL || env.JITSI_URL || 'https://107.173.80.39').replace(/\/+$/, '');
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
    if (!lim.ok) { json(res, 429, { ok: false, error: 'rate_limited', message: `${ERR_ZH.rate_limited}(约 ${Math.ceil(lim.retryAfterSec / 60)} 分钟后)`, retryAfterSec: lim.retryAfterSec }, { 'retry-after': String(lim.retryAfterSec) }); return false; }
    if (!code) { json(res, 503, { ok: false, error: 'not_configured', message: ERR_ZH.not_configured }); return false; }
    if (!checkCode(given, code)) { limiter.fail(key); log(`wrong invite code from ${key}`); json(res, 403, { ok: false, error: 'bad_code', message: ERR_ZH.bad_code }); return false; }
    return true;
  }

  const roomOr400 = (res, input) => {
    try { return parseRoom(input, jitsiUrl); } catch (e) { json(res, 400, { ok: false, error: e.code ?? 'bad_room', message: ERR_ZH[e.code] ?? ERR_ZH.bad_room }); return null; }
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
    if (req.method === 'GET' && p === '/healthz') return json(res, 200, { ok: true, bots: manager.count, max: manager.max });
    if (req.method === 'GET' && p === '/api/status') {
      const room = roomOr400(res, u.searchParams.get('room'));
      if (!room) return undefined;
      return json(res, 200, { ok: true, room, ...manager.status(room), bots: manager.count, max: manager.max });
    }
    if (req.method === 'POST' && (p === '/api/invite' || p === '/api/leave')) {
      if (!/^application\/json\b/i.test(String(req.headers['content-type'] ?? ''))) return json(res, 415, { ok: false, error: 'bad_request', message: ERR_ZH.bad_request });
      let b;
      try { b = await body(req); } catch { return json(res, 400, { ok: false, error: 'bad_request', message: ERR_ZH.bad_request }); }
      if (!authed(req, res, b.code)) return undefined;
      const room = roomOr400(res, b.room);
      if (!room) return undefined;
      if (p === '/api/leave') {
        const r = await manager.stop(room);
        log(`leave ${room}: ${r.status}`);
        return json(res, 200, { ok: true, room, status: r.status });
      }
      let lang;
      try { lang = langOf(b.lang); } catch { return json(res, 400, { ok: false, error: 'bad_lang', message: ERR_ZH.bad_lang }); }
      log(`invite ${room} lang=${lang}`);
      const r = await manager.start(room, lang);
      log(`invite ${room}: ${r.status}${r.error ? ` ${r.error}` : ''}`);
      if (r.status === 'busy') return json(res, 429, { ok: false, error: 'busy', message: `${ERR_ZH.busy}(上限 ${r.max} 个)`, max: r.max });
      if (r.status === 'error') return json(res, 502, { ok: false, error: 'bot_failed', message: `炉灵没能进会:${r.error}`, detail: r.error });
      return json(res, 200, { ok: true, room, status: r.status, meetingUrl: `${jitsiUrl}/${encodeURIComponent(room)}` });
    }
    return json(res, 404, { ok: false, error: 'not_found' });
  }

  return (req, res) => { handle(req, res).catch((e) => { log(`handler error: ${e.message}`); if (!res.headersSent) json(res, 500, { ok: false, error: 'internal' }); else res.end(); }); };
}

/// 真进程版 spawnBot:node ember-jitsi/index.mjs(缺省套 xvfb-run 用有头 Chromium);自成进程组,方便整组结束
export function makeSpawnBot({ env = process.env, dataDir, jitsiUrl, log = () => {} }) {
  return (room, lang) => {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dir = path.join(dataDir, 'logs', `${stamp}-${room}`);
    mkdirSync(dir, { recursive: true });
    const childEnv = botEnv(env, {
      EMBER_JITSI_ASR: 'whisper', EMBER_WHISPER_LANG: lang, EMBER_JITSI_INSECURE_TLS: '1', JITSI_URL: jitsiUrl,
      EMBER_JITSI_MAX_MINUTES: String(env.EMBER_INVITE_MAX_MINUTES || 180), EMBER_JITSI_EMPTY_EXIT_SEC: String(env.EMBER_INVITE_EMPTY_EXIT_SEC || 120),
      EMBER_MEMORY_DIR: path.join(dataDir, 'memory'),
    });
    const botArgs = [path.join(PKG, 'index.mjs'), '--room', room, '--url', jitsiUrl, '--asr', 'whisper', '--whisper-lang', lang];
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

export async function main(env = process.env) {
  const log = (m) => process.stderr.write(`[ember-invite] ${m}\n`);
  if (String(env.EMBER_INVITE_CODE ?? '').length < 8) log('警告:EMBER_INVITE_CODE 没配置或太短,所有邀请都会被拒绝');
  const jitsiUrl = String(env.EMBER_INVITE_JITSI_URL || env.JITSI_URL || 'https://107.173.80.39').replace(/\/+$/, '');
  const dataDir = env.EMBER_INVITE_DATA || path.join(REPO, '.data', 'ember-invite');
  mkdirSync(dataDir, { recursive: true });
  const evLog = path.join(dataDir, 'events.jsonl');
  const manager = new BotManager({
    max: Number(env.EMBER_INVITE_MAX_BOTS || 2), log,
    spawnBot: makeSpawnBot({ env, dataDir, jitsiUrl, log }),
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
