// ember-hub · 公开模式(EMBER_HUB_PUBLIC=1):把 hub 放到公网上时才有的东西。本地运行不经过这个文件。
//   邀请码   codes.json(管理员写,服务只读):{codes:[{id, name, code, daily, asks, created, revoked}]},改了立刻生效
//   用量     usage.json:当天的会议数、问答数、DeepSeek 花费(按北京时间换日);只有数字和邀请码的编号
//   花费上限 在 fetch 这一层计量,连重试也算;按高峰价算,宁可多算。会议先预留再开工,所以上限不会被半路冲破
//   限流     内存里的计数器,按来源 IP 或用户
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';

const MB = 1024 * 1024;
export const LIMITS = {
  meetingsPerDay: 20, // 全站
  asksPerDay: 200, // 全站
  codeMeetings: 5, // 每个邀请码每天(建码时可以另设)
  codeAsks: 40,
  jobs: 2, // 同时处理的会议
  asksAtOnce: 3,
  chars: 200_000, // 一份文字记录
  lines: 6000,
  speakers: 60,
  lineChars: 8000, // 单行;再长多半不是文字记录,而且会拖慢解析
  recipients: 60,
  decisions: 1500,
  body: 1.5 * MB, // 导入、问答
  publishBody: 8 * MB, // 发布、草稿笔记
  authBody: 16 * 1024, // 登录、邀请码
  usdPerDay: 1.5,
  days: 90, // 会议保留多久
  failedHours: 24, // 处理失败后,文字记录最多留多久
};
const ENV = { EMBER_HUB_MEETINGS_PER_DAY: 'meetingsPerDay', EMBER_HUB_ASKS_PER_DAY: 'asksPerDay', EMBER_HUB_CODE_MEETINGS: 'codeMeetings', EMBER_HUB_CODE_ASKS: 'codeAsks', EMBER_HUB_JOBS: 'jobs', EMBER_HUB_MAX_CHARS: 'chars', EMBER_HUB_USD_PER_DAY: 'usdPerDay', EMBER_HUB_DAYS: 'days' };
export function limitsFromEnv(env = process.env) {
  const out = {};
  for (const [k, name] of Object.entries(ENV)) {
    if (env[k] === undefined || env[k] === '') continue;
    const n = Number(env[k]);
    if (!Number.isFinite(n) || n < 0) throw new Error(`${k} must be a number`); // a typo must not switch a limit off
    out[name] = n;
  }
  return out;
}

// USD per million tokens, peak hours (https://api-docs.deepseek.com/quick_start/pricing, 2026-12-25). Off-peak is half.
const PRICES = { 'deepseek-flash': { hit: 0.006, miss: 0.3, out: 1.2 }, other: { hit: 0.044, miss: 1.32, out: 3.96 } };
export const priceOf = (model) => (/flash/.test(model || '') ? PRICES['deepseek-flash'] : PRICES.other);
export const tokensOf = (s) => { const cjk = (String(s).match(/[\u2e80-\uffef]/g) || []).length; return Math.ceil(cjk * 0.75 + (String(s).length - cjk) * 0.35); };
const costOf = (p, u) => { const hit = Number(u.prompt_cache_hit_tokens) || 0, all = Number(u.prompt_tokens) || 0; return (hit * p.hit + Math.max(0, all - hit) * p.miss + (Number(u.completion_tokens) || 0) * p.out) / 1e6; };

const normal = (code) => String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const digest = (s) => createHash('sha256').update(s).digest();
const today = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

export class Public {
  constructor({ origin = '', codesFile, limits = {} } = {}) {
    this.origin = origin; this.codesFile = codesFile; this.limits = { ...LIMITS, ...limits };
    this.hits = new Map(); this.job = new AsyncLocalStorage(); this.jobs = new Set(); this.asking = 0; this.codes = []; this.codesAt = -1;
  }
  attach(store) { this.store = store; }
  /** What the browser may know. */
  config() { const { days, failedHours, chars } = this.limits; return { days, failedHours, chars }; }

  // ---------- invite codes ----------
  list() {
    let at = 0;
    try { const s = statSync(this.codesFile); at = s.mtimeMs + s.size; if (at !== this.codesAt) this.codes = JSON.parse(readFileSync(this.codesFile, 'utf8')).codes || []; }
    catch { this.codes = []; } // unreadable: nobody gets in, rather than everybody
    this.codesAt = at;
    return this.codes;
  }
  /** The code a person typed → its record; revoked and unknown codes are told apart only by someone who has the code. */
  find(typed) {
    const want = normal(typed);
    if (want.length < 8) return null;
    const d = digest(want); let found = null;
    for (const c of this.list()) if (timingSafeEqual(digest(normal(c.code)), d)) found = c;
    return found;
  }
  codeOf(user) { const c = user?.invite && this.list().find((x) => x.id === user.invite); return c || null; }
  invited(user) { const c = this.codeOf(user); return !!c && !c.revoked; }

  // ---------- today's numbers ----------
  usage() {
    const u = this.store.read('usage.json', null), day = today();
    if (u?.day === day) return u;
    const history = [...(u?.history || []), ...(u ? [{ day: u.day, usd: u.usd, calls: u.calls, meetings: u.meetings, asks: u.asks }] : [])].slice(-60);
    return this.store.write('usage.json', { day, usd: 0, calls: 0, meetings: 0, asks: 0, codes: {}, history });
  }
  saveUsage() { this.store.write('usage.json', this.usage()); }
  reserved() { let n = 0; for (const j of this.jobs) n += Math.max(0, j.max - j.usd); return n; }
  room(usd) { return this.usage().usd + this.reserved() + usd <= this.limits.usdPerDay; }

  /** May this user start (or retry) a meeting now? → {error} or {job}. Counts it at once, so parallel requests cannot slip through. */
  admit(user, text, price, parts = 1) { // parts: one recording that becomes several meetings counts once and may cost as much as they do together
    const L = this.limits, code = this.codeOf(user), u = this.usage();
    if (!code || code.revoked) return { status: 403, error: code ? 'code_revoked' : 'code_required' };
    const mine = (u.codes[code.id] ||= { meetings: 0, asks: 0 });
    if (mine.meetings >= (code.daily ?? L.codeMeetings)) return { status: 429, error: 'code_used_up' };
    if (u.meetings >= L.meetingsPerDay) return { status: 429, error: 'day_full' };
    if (this.jobs.size >= L.jobs) return { status: 429, error: 'busy' };
    // about 30 model calls read the transcript; most of it comes from the provider's cache, a burst of parallel calls does not
    const t = tokensOf(text) + 3000, max = parts * (t * 13 * price.miss + t * 30 * price.hit + 64_000 * price.out) / 1e6;
    if (!this.room(max)) return { status: 429, error: 'budget' };
    mine.meetings++; u.meetings++; this.saveUsage();
    const job = { max, usd: 0, over: false }; this.jobs.add(job);
    return { job };
  }
  /** Run fn as this job; its model calls are charged to it. */
  run(job, fn) { return this.job.run(job, fn).finally(() => this.jobs.delete(job)); }
  /** For work resumed after a restart: it was counted when it was first admitted. */
  resume(text, price) { const t = tokensOf(text) + 3000, job = { max: (t * 13 * price.miss + t * 30 * price.hit + 64_000 * price.out) / 1e6, usd: 0, over: false }; this.jobs.add(job); return job; }

  admitAsk(user, chars, price) {
    const L = this.limits, code = this.codeOf(user), u = this.usage();
    if (!code || code.revoked) return { status: 403, error: code ? 'code_revoked' : 'code_required' };
    const mine = (u.codes[code.id] ||= { meetings: 0, asks: 0 });
    if (mine.asks >= (code.asks ?? L.codeAsks) || u.asks >= L.asksPerDay) return { status: 429, error: 'asks_used_up' };
    if (this.asking >= L.asksAtOnce) return { status: 429, error: 'busy_ask' };
    if (!this.room((Math.min(chars, 125_000) * 0.75 * price.miss + 1500 * price.out) / 1e6)) return { status: 429, error: 'budget' };
    mine.asks++; u.asks++; this.saveUsage(); this.asking++;
    return { done: () => { this.asking--; } };
  }

  /** fetch for the model client: every attempt is priced, the retries and the failures too. */
  meter(fetchImpl = globalThis.fetch) {
    const charge = (job, usd) => { const u = this.usage(); u.usd += usd; u.calls++; if (job) job.usd += usd; this.saveUsage(); };
    return async (url, opts) => {
      const job = this.job.getStore() || null, body = JSON.parse(opts.body), p = priceOf(body.model);
      if (job && job.usd >= job.max) { job.over = true; throw new Error('budget'); }
      if (!job && this.usage().usd >= this.limits.usdPerDay) throw new Error('budget');
      const guess = (tokensOf(body.messages.map((m) => m.content).join('\n')) * p.miss + (body.stream ? body.max_tokens * p.out : 0)) / 1e6;
      let res;
      try { res = await fetchImpl(url, opts); } catch (e) { charge(job, guess); throw e; } // a timeout may still be billed
      if (!res.ok) return res;
      if (body.stream) { charge(job, guess); return res; }
      const text = await res.text().catch((e) => { charge(job, guess); throw e; });
      let usage = null; try { usage = JSON.parse(text).usage; } catch { /* the client reports it */ }
      charge(job, usage?.prompt_tokens ? costOf(p, usage) : guess);
      return new Response(text, { status: res.status, headers: { 'Content-Type': 'application/json' } });
    };
  }

  // ---------- requests ----------
  /** nginx is the only one that can reach the unix socket, and it overwrites X-Real-IP. Over TCP the header is ignored. */
  ip(req) { return req.socket.remoteAddress === undefined ? String(req.headers['x-real-ip'] || 'unknown').slice(0, 64) : req.socket.remoteAddress; }
  count(key, windowMs) {
    const now = Date.now();
    if (this.hits.size > 20_000) for (const [k, h] of this.hits) if (h.end < now) this.hits.delete(k);
    let h = this.hits.get(key);
    if (!h || h.end < now) this.hits.set(key, h = { n: 0, end: now + windowMs });
    return h;
  }
  /** true = over the limit */
  tooMany(key, max, windowMs) { return ++this.count(key, windowMs).n > max; }
  /** A write must come from our own page. Browsers always send Origin with fetch(); Sec-Fetch-Site covers the ones that send "null". */
  sameOrigin(req) { const o = req.headers.origin; return o && o !== 'null' ? o === this.origin : req.headers['sec-fetch-site'] === 'same-origin'; }
}

export const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), display-capture=(), payment=(), usb=()',
  'Strict-Transport-Security': 'max-age=31536000',
};
/** A request path with everything personal taken out, for the log. */
export const routeOf = (p) => (/^\/api\//.test(p) ? (/^\/api\/[a-z]+(?:\/[a-z]+)?$/.test(p) ? p : (/^\/api\/(?:v|public|claim|seat|meetings)\/[^/]+(\/(?:draft|transcript|notes|publish|split|convert|events|artefact|public|share|retry|speakers))?/.exec(p) || []).slice(0, 1).map((x) => x.replace(/^(\/api\/[a-z]+\/)[^/]+/, '$1:id'))[0] || '/api/?') : 'page');
