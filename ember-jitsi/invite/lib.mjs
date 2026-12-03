// ember-jitsi/invite · 邀请服务的纯逻辑(可单测):邀请码校验(常数时间)、错码限流、房间 / 主机校验、bot 进程管理(并发上限、生命周期)。
import { createHash, timingSafeEqual, randomInt } from 'node:crypto';
import { spawn as nodeSpawn } from 'node:child_process';

export const ROOM_RE = /^[A-Za-z0-9_.-]{1,64}$/;
export const LANGS = Object.freeze(['auto', 'zh', 'en']);

/// 常数时间比较:两边先 sha256 成等长摘要再 timingSafeEqual(长度不同也不提前返回)
export function checkCode(given, expected) {
  const e = String(expected ?? '');
  if (e.length < 8) return false; // 没配置 / 太短 → 一律拒绝
  const a = createHash('sha256').update(String(given ?? ''), 'utf8').digest();
  const b = createHash('sha256').update(e, 'utf8').digest();
  return timingSafeEqual(a, b);
}

/// 错码限流:每个来源 windowMs 内最多 maxFails 次错码,超过就锁到窗口过期;另有全局上限防轮换来源暴力试。
export class FailLimiter {
  constructor({ maxFails = 5, windowMs = 10 * 60_000, globalMaxFails = 30, clock = () => Date.now() } = {}) {
    Object.assign(this, { maxFails, windowMs, globalMaxFails, clock });
    this.fails = new Map(); // key → [ts]
    this.global = [];
  }

  _prune(arr) { const cut = this.clock() - this.windowMs; while (arr.length && arr[0] <= cut) arr.shift(); return arr; }

  /// 还能不能试(不改状态)。返回 {ok, retryAfterSec}
  check(key) {
    const g = this._prune(this.global);
    const a = this._prune(this.fails.get(key) ?? []);
    if (a.length >= this.maxFails) return { ok: false, retryAfterSec: Math.ceil((a[0] + this.windowMs - this.clock()) / 1000) };
    if (g.length >= this.globalMaxFails) return { ok: false, retryAfterSec: Math.ceil((g[0] + this.windowMs - this.clock()) / 1000) };
    return { ok: true, retryAfterSec: 0 };
  }

  fail(key) {
    const now = this.clock();
    const a = this._prune(this.fails.get(key) ?? []);
    a.push(now);
    this.fails.set(key, a);
    this.global.push(now);
    if (this.fails.size > 10_000) for (const [k, v] of this.fails) if (!this._prune(v).length) this.fails.delete(k);
  }
}

/**
 * 房间名或完整会议链接 → 房间名。只接受本 Jitsi 主机(jitsiUrl 的 host,含端口)上的房间。
 * 抛 Error(code) :bad_room | other_host | bad_url
 */
export function parseRoom(input, jitsiUrl, aliases = hostAliases(jitsiUrl)) {
  const s = String(input ?? '').trim();
  if (!s) throw codeErr('bad_room');
  const own = new URL(jitsiUrl);
  const hosts = new Set([own.hostname.toLowerCase(), ...aliases.map((h) => String(h).toLowerCase())]);
  let room = s;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) || s.startsWith('//') || /^[^/]+\.[^/]+\//.test(s) || /^\d+\.\d+\.\d+\.\d+/.test(s)) {
    let u;
    try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s.replace(/^\/\//, '')}`); } catch { throw codeErr('bad_url'); }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw codeErr('bad_url');
    if (u.username || u.password) throw codeErr('bad_url');
    const port = (x) => x.port || (x.protocol === 'https:' ? '443' : '80');
    if (!hosts.has(u.hostname.toLowerCase()) || (u.protocol === own.protocol && port(u) !== port(own))) throw codeErr('other_host');
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts.length !== 1) throw codeErr('bad_room');
    try { room = decodeURIComponent(parts[0]); } catch { throw codeErr('bad_room'); }
  }
  if (!ROOM_RE.test(room) || room.toLowerCase() === 'ember' || /^[.-]/.test(room)) throw codeErr('bad_room');
  return room;
}

/// 同一台服务器的别名主机:a-b-c-d.sslip.io ↔ a.b.c.d(两种链接都算本服务器)。extra = 逗号分隔的额外主机名。
export function hostAliases(jitsiUrl, extra = '') {
  const h = new URL(jitsiUrl).hostname.toLowerCase();
  const out = new Set(String(extra ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean));
  const m = /^(\d{1,3})-(\d{1,3})-(\d{1,3})-(\d{1,3})\.sslip\.io$/.exec(h);
  if (m) out.add(m.slice(1).join('.'));
  const ip = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (ip) out.add(`${ip.slice(1).join('-')}.sslip.io`);
  out.delete(h);
  return [...out];
}

/// 演示用随机房间名:ember-demo-<形容词>-<名词>-<4 位>
const ADJ = ['amber', 'quiet', 'bright', 'cedar', 'copper', 'misty', 'golden', 'silver', 'calm', 'brisk'];
const NOUN = ['harbor', 'lantern', 'meadow', 'atlas', 'orchard', 'beacon', 'falcon', 'river', 'summit', 'garden'];
export function randomRoom(rand = () => randomInt(0, 2 ** 30) / 2 ** 30) {
  const pick = (xs) => xs[Math.floor(rand() * xs.length) % xs.length];
  return `ember-demo-${pick(ADJ)}-${pick(NOUN)}-${String(Math.floor(rand() * 10000)).padStart(4, '0')}`;
}

export function langOf(v) { const s = String(v ?? 'auto').trim().toLowerCase() || 'auto'; if (!LANGS.includes(s)) throw codeErr('bad_lang'); return s; }

function codeErr(code) { const e = new Error(code); e.code = code; return e; }

/**
 * bot 进程管理。一个房间最多一个 bot;bot 总数最多 max 个;bot + 演示说话人(demo speaker)进程总数最多 maxProcs 个。
 * spawnBot(room, lang) → child(有 stdout / stderr / stdin、on('exit'));缺省用 node 起 ember-jitsi/index.mjs(见 server.mjs)。
 * spawnSpeaker(room, lang) → child(可选;ember-jitsi/tool/demo-speaker.mjs),bot 进会后起,bot 退出时一起结束。
 * bot stdout 是一行一个 JSON 元数据事件(ready / presence / asr_final / error / exit …),这里据此判定 joined / error、记转写次数和时间(不含文字)。
 */
export class BotManager {
  constructor({ max = 2, maxProcs = null, spawnBot, spawnSpeaker = null, readyTimeoutMs = 120_000, stopGraceMs = 15_000, log = () => {}, onEvent = () => {}, clock = () => Date.now() } = {}) {
    Object.assign(this, { max, maxProcs: maxProcs ?? max, spawnBot, spawnSpeaker, readyTimeoutMs, stopGraceMs, log, onEvent, clock });
    this.bots = new Map(); // key(小写房间名)→ bot
    this.recent = new Map(); // key → 最近退出的 bot 的摘要(状态面板用;最多 50 个)
  }

  key(room) { return String(room).toLowerCase(); }
  get count() { return this.bots.size; }
  /// 在跑的进程数:bot + 活着的演示说话人
  get procs() { let n = this.bots.size; for (const b of this.bots.values()) if (b.speaker && b.speaker.state !== 'exited') n += 1; return n; }

  _view(b) {
    return {
      state: b.state, room: b.room, lang: b.lang, since: b.startedAt, error: b.error ?? null,
      transcripts: b.asrCount, lastTranscriptAt: b.lastAsrAt, joinedAt: b.joinedAt ?? null, endedAt: b.endedAt ?? null,
      demoSpeaker: b.speaker ? b.speaker.state : (b.demo ?? 'off'),
    };
  }

  status(room) {
    const b = this.bots.get(this.key(room));
    if (b) return this._view(b);
    const r = this.recent.get(this.key(room));
    return r ? { ...r, state: 'exited' } : { state: 'none' };
  }

  list() { return [...this.bots.values()].map((b) => ({ room: b.room, state: b.state, lang: b.lang, since: b.startedAt })); }

  /**
   * → {status: 'joined'|'starting'|'already'|'busy'|'error', ...}
   * o.demo:bot 进会后再起一个演示说话人(进程总数到上限时 demoSpeaker = 'unavailable',bot 照常)
   * o.wait = false:进程起来就返回 {status:'starting'}(邀请页「Start a meeting」用:用户进会时 bot 已在进)
   */
  async start(room, lang = 'auto', { demo = false, wait = true } = {}) {
    const k = this.key(room);
    const cur = this.bots.get(k);
    if (cur) {
      if (cur.state === 'starting' && wait) { const r = await cur.ready; return r.status === 'joined' ? { status: 'already', room: cur.room } : r; }
      return { status: 'already', room: cur.room };
    }
    if (this.bots.size >= this.max || this.procs >= this.maxProcs) return { status: 'busy', max: this.max, maxProcs: this.maxProcs, rooms: this.bots.size };
    let child;
    try { child = this.spawnBot(room, lang); } catch (e) { return { status: 'error', error: `spawn_failed: ${e.message}` }; }
    const b = { room, lang, child, state: 'starting', startedAt: this.clock(), error: null, events: [], asrCount: 0, lastAsrAt: null, demo: demo ? 'pending' : 'off', speaker: null };
    this.bots.set(k, b);
    this.recent.delete(k);
    let settle;
    b.ready = new Promise((r) => { settle = r; });
    const done = (res) => { if (settle) { const s = settle; settle = null; s(res); } };
    const timer = setTimeout(() => { b.error = 'ready_timeout'; done({ status: 'error', error: 'ready_timeout' }); this._kill(b); }, this.readyTimeoutMs);
    timer.unref?.();
    let buf = '';
    child.stdout?.on('data', (d) => {
      buf += String(d);
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let ev; try { ev = JSON.parse(line); } catch { continue; }
        if (ev.ev === 'asr_final') { b.asrCount += 1; b.lastAsrAt = this.clock(); }
        else { b.events.push(ev); if (b.events.length > 200) b.events.shift(); }
        try { this.onEvent(room, ev); } catch { /* */ }
        if (ev.ev === 'ready' && b.state === 'starting') { b.state = 'joined'; b.joinedAt = this.clock(); clearTimeout(timer); done({ status: 'joined', room }); }
        // 演示说话人等第一个真人进来后才起(第一个进来的真人 = 召集人,能 @Ember end;说话人不能抢先)
        if (ev.ev === 'presence') b.humans = Number(ev.humans) || 0;
        if (b.humans >= 1 && b.demo === 'pending' && !b.speaker && b.state === 'joined') this._startSpeaker(b); // 真人可能比 ready 先到
        if (ev.ev === 'error' && b.state === 'starting') b.error = String(ev.message ?? 'error').slice(0, 200);
      }
    });
    child.on('exit', (code, sig) => {
      clearTimeout(timer);
      clearTimeout(b.killTimer);
      if (this.bots.get(k) === b) this.bots.delete(k);
      b.state = 'exited';
      b.endedAt = this.clock();
      this.recent.set(k, this._view(b));
      if (this.recent.size > 50) this.recent.delete(this.recent.keys().next().value);
      if (b.speaker && b.speaker.state !== 'exited') this._stopSpeaker(b);
      this.log(`bot ${room} exited code=${code} sig=${sig ?? ''}`);
      done({ status: 'error', error: b.error ?? `exited_before_ready (code ${code})` });
    });
    child.on('error', (e) => { b.error = `spawn_error: ${e.message}`; });
    if (!wait) return { status: 'starting', room };
    return b.ready;
  }

  _startSpeaker(b) {
    if (!this.spawnSpeaker) { b.demo = 'unavailable'; return; }
    if (this.procs >= this.maxProcs) { b.demo = 'unavailable'; this.log(`demo speaker for ${b.room}: process limit ${this.maxProcs}`); return; }
    let c;
    try { c = this.spawnSpeaker(b.room, b.lang); } catch (e) { b.demo = 'unavailable'; this.log(`demo speaker spawn failed: ${e.message}`); return; }
    const s = { child: c, state: 'starting' };
    b.speaker = s;
    let buf = '';
    c.stdout?.on('data', (d) => {
      buf += String(d);
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let ev; try { ev = JSON.parse(line); } catch { continue; }
        if (ev.ev === 'speaker' && typeof ev.state === 'string' && s.state !== 'exited') s.state = ev.state;
        try { this.onEvent(b.room, ev); } catch { /* */ }
      }
    });
    c.on('exit', () => { s.state = 'exited'; clearTimeout(s.killTimer); });
    c.on('error', () => { s.state = 'exited'; });
  }

  _stopSpeaker(b) {
    const s = b.speaker;
    if (!s || s.state === 'exited' || s.stopping) return;
    s.stopping = true;
    try { s.child.stdin?.write('{"cmd":"stop"}\n'); } catch { /* */ }
    const kill = (sig) => { try { if (s.child.killGroup) s.child.killGroup(sig); else s.child.kill(sig); } catch { /* */ } };
    s.killTimer = setTimeout(() => { if (s.state !== 'exited') { kill('SIGTERM'); setTimeout(() => { if (s.state !== 'exited') kill('SIGKILL'); }, 5000).unref?.(); } }, 5000);
    s.killTimer.unref?.();
  }

  /// 让 bot 散会离开:stdin {"cmd":"stop"};宽限期后 SIGTERM,再不走 SIGKILL。演示说话人一起走。
  async stop(room) {
    const b = this.bots.get(this.key(room));
    if (!b) return { status: 'none' };
    if (b.state === 'stopping') return { status: 'stopping' };
    b.state = 'stopping';
    const exited = new Promise((r) => b.child.once('exit', r));
    try { b.child.stdin?.write('{"cmd":"stop"}\n'); } catch { /* */ }
    b.killTimer = setTimeout(() => this._kill(b), this.stopGraceMs);
    b.killTimer.unref?.();
    await Promise.race([exited, new Promise((r) => { const t = setTimeout(r, this.stopGraceMs + 10_000); t.unref?.(); })]);
    this._stopSpeaker(b);
    return { status: 'left', room: b.room };
  }

  _kill(b) {
    // spawnBot 可提供 killGroup(sig):杀整个进程组(xvfb-run + node + Chromium)
    const kill = (sig) => { try { if (b.child.killGroup) b.child.killGroup(sig); else b.child.kill(sig); } catch { /* */ } };
    if (b.state === 'exited') return;
    kill('SIGTERM');
    const t = setTimeout(() => { if (b.state !== 'exited') kill('SIGKILL'); }, 5000);
    t.unref?.();
  }

  async stopAll() { await Promise.all([...this.bots.values()].map((b) => this.stop(b.room))); }
}

/// 子进程环境:只给 bot 需要的;丢掉邀请码和任何 DASHSCOPE 变量
export function botEnv(base, extra = {}) {
  const env = { ...base, ...extra };
  for (const k of Object.keys(env)) if (/DASHSCOPE|^EMBER_INVITE_|^EMBER_JITSI_DEBUG/i.test(k)) delete env[k];
  return env;
}

export const defaultSpawn = (cmd, args, opts) => nodeSpawn(cmd, args, opts);
