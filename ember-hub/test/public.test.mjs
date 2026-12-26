// ember-hub · 公开模式:邀请码、限额、花费上限、跨站、别人的会议、过期、日志、删除后不复活、畸形输入,以及在真浏览器里带着严格 CSP 走一遍。
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { createHub } from '../server/app.mjs';
import { makeLLM } from '../server/llm.mjs';
import { Public, limitsFromEnv, routeOf, tokensOf } from '../server/public.mjs';
import { signLogin, waitReady, seal, REPO } from './helpers.mjs';

let launchChromium = null;
try { ({ launchChromium } = await import('../../ember-jitsi/deps.mjs')); } catch { /* */ }

const CODE = 'ABCD-EFGH-JKLM-NPQR', OTHER = 'ZZZZ-YYYY-XXXX-WWWW', OLD = 'OLDC-ODEO-LDCO-DEOL';
const T = 'Dana Wolfe: The library stays open on Sundays from March.\nAda Brook: The roof repair costs 9200 euros.\nBram Vos: I will be away next week because of my surgery.';

async function start({ limits = {}, llm, codes } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ember-hub-pub-')), dataDir = path.join(dir, 'data'), plainDir = path.join(dir, 'plain'), codesFile = path.join(dir, 'codes.json'), log = [];
  const setCodes = (list) => writeFileSync(codesFile, JSON.stringify({ codes: list }));
  setCodes(codes || [{ id: 'c1', name: 'First tester', code: CODE, daily: 50 }, { id: 'c2', name: 'Second', code: OTHER, daily: 2, asks: 1 }, { id: 'c3', name: 'Gone', code: OLD, revoked: true }]);
  const pub = new Public({ codesFile, limits }), hub = await createHub({ dataDir, plainDir, demo: true, defaultFlow: 'legacy', pub, llm: (typeof llm === 'function' ? llm(pub) : llm) || makeLLM({ mode: 'mock' }), log: (s) => log.push(s) });
  const base = pub.origin = `http://127.0.0.1:${await hub.listen(0)}`;
  return { dir, dataDir, plainDir, pub, hub, base, log, setCodes, close: async () => { await hub.close(); rmSync(dir, { recursive: true, force: true }); } };
}
function client(base, headers = {}) {
  let cookie = ''; const c = { lastCookie: '' };
  c.call = async (p, { method = 'GET', body, raw, h = {} } = {}) => {
    const res = await fetch(base + p, { method, headers: { ...(method !== 'GET' ? { Origin: base } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers, ...h }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
    const sc = res.headers.get('set-cookie'); if (sc) { c.lastCookie = sc; cookie = sc.split(';')[0].endsWith('=') ? '' : sc.split(';')[0]; }
    return raw ? res : { status: res.status, data: await res.json().catch(() => ({})) };
  };
  c.join = async (code, id) => {
    c.me = id || await seal.generateIdentity({ name: 'me' });
    const { data: ch } = await c.call('/api/auth/challenge');
    return c.call('/api/auth/register', { method: 'POST', body: { identity: seal.publicIdentity(c.me), challenge: ch.challenge, signature: await signLogin(c.me, ch.prefix + ch.challenge), code } });
  };
  c.make = (body = {}) => c.call('/api/meetings', { method: 'POST', body: { title: 'Board', transcript: T, myLabel: 'Dana Wolfe', ...body } });
  return c;
}
async function publish(c, id, extra = {}) {
  const { data } = await c.call(`/api/meetings/${id}/draft`), draft = await seal.openBox(c.me, data.box, { context: `draft:${id}` });
  return { draft, r: await c.call(`/api/meetings/${id}/publish`, { method: 'POST', body: { source: draft.source, decisions: [], recipients: [], ...extra } }) };
}
const filesOf = (dir) => readdirSync(dir, { recursive: true }).map(String).filter((f) => statSync(path.join(dir, f)).isFile());

test('public: a key is registered with an invite code only; wrong, revoked and guessed codes', async () => {
  const s = await start();
  try {
    const c = client(s.base);
    assert.deepEqual((await c.call('/api/config')).data.public, { days: 90, failedHours: 24, chars: 200000 });
    assert.equal((await c.call('/api/config')).data.recording, false);
    assert.equal((await c.call('/api/config')).data.demo, false);
    assert.equal((await c.join()).data.error, 'code_required');
    assert.equal((await c.join('WRON-GWRO-NGWR-ONGW')).data.error, 'code_wrong');
    assert.equal((await c.join(OLD)).data.error, 'code_revoked');
    assert.equal(Object.keys(s.hub.store.users).length, 0, 'nothing is stored for a refused key');
    const ok = await c.join('abcd efgh jklm npqr'); // typed by hand
    assert.equal(ok.status, 200); assert.equal(ok.data.user.invite, true);
    assert.match(c.lastCookie, /^__Host-eh_sid=[\w-]+; Path=\/; HttpOnly; Secure; SameSite=Strict/);
    // the code is not shown to anyone, and not stored with the user
    assert.ok(!JSON.stringify(s.hub.store.users).includes('ABCD'));
    // revoked while signed in: at once, for everything that costs money
    s.setCodes([{ id: 'c1', name: 'First tester', code: CODE, revoked: true }]);
    assert.equal((await c.make()).data.error, 'code_revoked');
    assert.equal((await c.call('/api/meetings/sample', { method: 'POST', body: {} })).data.error, 'code_revoked');
    assert.equal((await c.call('/api/ask', { method: 'POST', body: { question: 'x' } })).data.error, 'code_revoked');
    assert.equal((await c.call('/api/me')).data.user.invite, false);
    s.setCodes([{ id: 'c9', name: 'New', code: OTHER }]);
    assert.equal((await c.call('/api/code', { method: 'POST', body: { code: OTHER } })).data.user.invite, true);
    // guessing: locked after a few, also for the right code
    const g = client(s.base);
    await g.join(CODE + 'x'); let last;
    for (let i = 0; i < 10; i++) last = await g.join(`GUESS-GUESS-${i}`);
    assert.equal(last.status, 429); assert.equal((await g.join(OTHER)).data.error, 'code_locked');
    // a broken codes file lets nobody in
    writeFileSync(path.join(s.dir, 'codes.json'), '{oops');
    assert.equal((await c.make()).status, 403);
  } finally { await s.close(); }
});

test('public: no demo logins, no seat flow, no recording; proxy headers over TCP are ignored', async () => {
  const s = await start();
  try {
    const c = client(s.base, { 'X-Real-IP': '9.9.9.9', 'X-Forwarded-Host': 'evil.example' }); await c.join(CODE);
    for (const p of ['/api/demo/identities', '/api/demo/identity/ana', '/api/claim/x', '/api/seat/x', '/api/record', '/api/speech', '/api/speech/download', '/api/recordings', '/api/record/start', '/api/recordings/1', '/api/asr', '/api/voices', '/api/models/x']) for (const method of ['GET', 'POST']) assert.equal((await c.call(p, { method, ...(method === 'POST' ? { body: {} } : {}) })).status, 404, p);
    const { data: m } = await c.make({ flow: 'legacy' });
    assert.equal(m.flow, 'links'); assert.equal(m.seatUrl, null);
    assert.equal((await c.call(`/api/meetings/${m.id}/convert`, { method: 'POST', body: {} })).status, 404);
    await waitReady(c, m.id); await publish(c, m.id);
    assert.ok((await c.call(`/api/meetings/${m.id}/share`, { method: 'POST' })).data.url.startsWith(`${s.base}/p/`), 'links come from the setting, never from the request');
    assert.ok(![...s.pub.hits.keys()].some((k) => k.includes('9.9.9.9')));
    const r = await c.call('/', { raw: true });
    assert.match(r.headers.get('content-security-policy'), /default-src 'none'; script-src 'self'; style-src 'self';/);
    for (const [k, v] of [['referrer-policy', 'no-referrer'], ['x-frame-options', 'DENY'], ['x-robots-tag', 'noindex, nofollow, noarchive'], ['x-content-type-options', 'nosniff']]) { assert.equal(r.headers.get(k), v); assert.equal((await c.call(`/api/v/${m.id}`, { raw: true })).headers.get(k), v); }
    assert.doesNotMatch(await r.text(), /<script>|style="|https?:\/\//);
  } finally { await s.close(); }
});

test('public: writes from another site are refused, with and without an Origin', async () => {
  const s = await start();
  try {
    const c = client(s.base); await c.join(CODE);
    for (const h of [{ Origin: 'https://evil.example' }, { Origin: 'null' }, { Origin: 'null', 'Sec-Fetch-Site': 'cross-site' }, { Origin: s.base.replace('127.0.0.1', 'localhost') }, { Origin: '' }]) assert.equal((await c.call('/api/meetings', { method: 'POST', body: { transcript: T }, h })).data.error, 'bad_origin', JSON.stringify(h));
    assert.equal((await c.call('/api/auth/logout', { method: 'POST', h: { Origin: 'null', 'Sec-Fetch-Site': 'same-origin' } })).status, 200);
  } finally { await s.close(); }
});

test('public: one user cannot reach another one\'s meeting in any way', async () => {
  const s = await start();
  try {
    const a = client(s.base), b = client(s.base); await a.join(CODE); await b.join(OTHER);
    const { data: m } = await a.make(); await waitReady(a, m.id);
    const { data: mine } = await b.make(); await waitReady(b, mine.id);
    assert.equal((await b.call(`/api/v/${m.id}`)).status, 404, 'a draft has no public address');
    const own = await publish(b, mine.id);
    for (const [method, p, body] of [['GET', ''], ['GET', '/draft'], ['PUT', '/notes', { box: {} }], ['PATCH', '', { title: 'x' }], ['DELETE', ''], ['POST', '/publish', { source: own.draft.source }], ['POST', '/share'], ['DELETE', '/share'], ['POST', '/retry'], ['GET', '/events'], ['GET', '/artefact'], ['GET', '/public']])
      assert.equal((await b.call(`/api/meetings/${m.id}${p}`, { method, body })).status, 404, `${method} ${p}`);
    assert.ok(!(await b.call('/api/meetings')).data.meetings.some((x) => x.id === m.id));
    // publishing a source that belongs to another meeting, or was edited
    assert.equal((await b.call(`/api/meetings/${mine.id}/publish`, { method: 'POST', body: { source: { ...own.draft.source, items: [] } } })).data.error, 'source_mismatch');
    const { data: d } = await a.call(`/api/meetings/${m.id}/draft`);
    await assert.rejects(seal.openBox(b.me, d.box, { context: `draft:${m.id}` }));
    // ids that are paths, prototypes or very long
    for (const id of ['..%2f..%2fusers', '%2e%2e/users', `${m.id}.draft`, `${m.id}.draft.json`, '__proto__', 'constructor', 'x'.repeat(3000)]) for (const p of [`/api/v/${id}`, `/api/meetings/${id}`, `/api/public/${id}`]) { const r = await b.call(p); assert.ok(r.status === 404 || r.status === 414, `${p.slice(0, 60)} ${r.status}`); }
    assert.equal((await b.call('/lib/seal/../../server/app.mjs', { raw: true })).status, 404);
    assert.equal((await b.call('/lib/seal/env.mjs', { raw: true })).status, 404);
    // a login as somebody else
    for (const id of [a.me.id, '__proto__', 'constructor']) { const { data: ch } = await b.call('/api/auth/challenge'); const r = await b.call('/api/auth/login', { method: 'POST', body: { id, challenge: ch.challenge, signature: await signLogin(b.me, ch.prefix + ch.challenge) } }); assert.ok([401, 404].includes(r.status), `${id} ${r.status}`); }
    // somebody else's id with one's own keys
    const { data: ch } = await b.call('/api/auth/challenge');
    assert.equal((await b.call('/api/auth/register', { method: 'POST', body: { identity: { ...seal.publicIdentity(b.me), id: a.me.id }, challenge: ch.challenge, signature: await signLogin(b.me, ch.prefix + ch.challenge), code: CODE } })).data.error, 'bad_identity');
  } finally { await s.close(); }
});

test('public: limits per code, per day, at once, and on size; each says what happened', async () => {
  const s = await start({ limits: { meetingsPerDay: 3, chars: 5000, lineChars: 1000, speakers: 5, lines: 40 } });
  try {
    const a = client(s.base), b = client(s.base); await a.join(CODE); await b.join(OTHER);
    assert.equal((await a.make({ transcript: 'A: ' + 'word '.repeat(1100) })).data.error, 'transcript_too_long');
    assert.equal((await a.call('/api/parse', { method: 'POST', body: { transcript: 'A: ' + '<'.repeat(2000) } })).data.error, 'line_too_long');
    assert.equal((await a.make({ transcript: 'ABCDEF'.split('').map((x) => `Name${x}: hello`).join('\n') })).data.error, 'transcript_too_long');
    const big = await a.call('/api/meetings', { method: 'POST', body: JSON.stringify({ transcript: 'x'.repeat(2e6) }) }); assert.equal(big.status, 413);
    assert.equal((await client(s.base).call('/api/auth/login', { method: 'POST', body: JSON.stringify({ id: 'x'.repeat(50_000) }) })).status, 413);
    assert.equal((await a.call('/api/meetings', { method: 'POST', body: '{"transcript":' })).data.error, 'bad_json');
    // nothing refused so far was counted
    assert.equal(s.pub.usage().meetings, 0);
    // twenty at once against a daily limit of two: two get in, whatever the timing
    const burst = await Promise.all(Array.from({ length: 20 }, () => b.make()));
    assert.equal(burst.filter((r) => r.status === 201).length, 2);
    assert.ok(burst.every((r) => r.status === 201 || (r.status === 429 && ['code_used_up', 'busy'].includes(r.data.error))));
    for (const r of burst) if (r.status === 201) await waitReady(b, r.data.id);
    assert.equal((await b.make()).data.error, 'code_used_up');
    assert.equal((await a.make()).status, 201);
    assert.equal((await a.make()).data.error, 'day_full');
    assert.equal((await b.call('/api/ask', { method: 'POST', body: { question: 'budget?' }, raw: true })).status, 200);
    assert.equal((await b.call('/api/ask', { method: 'POST', body: { question: 'budget?' } })).data.error, 'asks_used_up');
    // the counters survive a restart
    assert.equal(JSON.parse(readFileSync(path.join(s.dataDir, 'usage.json'), 'utf8')).meetings, 3);
    assert.throws(() => limitsFromEnv({ EMBER_HUB_USD_PER_DAY: '1,5' }), /number/);
  } finally { await s.close(); }
});

test('public: the spending cap counts every attempt, holds under parallel use, and never yields half-made minutes', async () => {
  let calls = 0, usage = { prompt_tokens: 4000, prompt_cache_hit_tokens: 0, completion_tokens: 500 }, status = 200;
  const fake = async () => { calls++; return new Response(JSON.stringify({ choices: [{ message: { content: '{}' }, finish_reason: 'stop' }], usage }), { status }); };
  const s = await start({ limits: { usdPerDay: 0.2 }, llm: (pub) => makeLLM({ cfg: { key: 'k', baseUrl: 'http://x', model: 'deepseek-flash' }, fetchImpl: pub.meter(fake) }) });
  try {
    const a = client(s.base); await a.join(CODE);
    const { data: m } = await a.make(); await waitReady(a, m.id);
    const u = s.pub.usage();
    assert.ok(calls > 3 && u.calls === calls); assert.ok(Math.abs(u.usd - calls * (4000 * 0.3 + 500 * 1.2) / 1e6) < 1e-9);
    // a meeting that costs far more than its reservation is stopped, and says so
    usage = { prompt_tokens: 400_000, completion_tokens: 0 };
    const { data: m2 } = await a.make(), done = await waitReady(a, m2.id);
    assert.equal(done.status, 'error'); assert.equal(done.error, 'budget');
    assert.equal((await a.call(`/api/meetings/${m2.id}/draft`)).status, 409);
    u.usd = 0.19; assert.equal((await a.make()).data.error, 'budget');
    assert.equal((await a.call(`/api/meetings/${m2.id}/retry`, { method: 'POST' })).data.error, 'budget');
    u.usd = 0.2; assert.equal((await a.call('/api/ask', { method: 'POST', body: { question: 'q' } })).data.error, 'budget');
    assert.equal(s.pub.jobs.size, 0); assert.equal(s.pub.asking, 0);
    assert.ok(tokensOf('你好世界') >= 3);
    // what is already there stays open without a budget
    assert.equal((await a.call(`/api/meetings/${m.id}/draft`)).status, 200);
  } finally { await s.close(); }
});

test('public: delete leaves nothing, a late request does not bring it back, and old meetings expire', async () => {
  const s = await start();
  try {
    const a = client(s.base), b = client(s.base); await a.join(CODE); await b.join(OTHER);
    const { data: m } = await a.make({ title: 'Secret title' }); await waitReady(a, m.id);
    assert.ok(filesOf(s.plainDir).length === 0, 'the transcript is gone after processing');
    const { draft } = await publish(a, m.id);
    const token = (await a.call(`/api/meetings/${m.id}/share`, { method: 'POST' })).data.token;
    await b.call(`/api/public/${token}`);
    assert.ok(s.hub.store.users[b.me.id].shares.includes(token));
    // delete, with writes in flight
    const box = await seal.sealBox(a.me, { x: 1 }, { context: `notes:${m.id}` });
    const late = [a.call(`/api/meetings/${m.id}`, { method: 'DELETE' }), a.call(`/api/meetings/${m.id}/publish`, { method: 'POST', body: { source: draft.source, recipients: [] } }), a.call(`/api/meetings/${m.id}/notes`, { method: 'PUT', body: { box } }), a.call(`/api/meetings/${m.id}`, { method: 'PATCH', body: { title: 'back' } }), a.call(`/api/meetings/${m.id}/publish`, { method: 'POST', body: { source: draft.source } })];
    await Promise.all(late); await a.call(`/api/meetings/${m.id}`, { method: 'DELETE' });
    assert.deepEqual(filesOf(s.dir).filter((f) => f.includes(m.id)), []);
    for (const f of filesOf(s.dir)) { const x = readFileSync(path.join(s.dir, f), 'utf8'); assert.ok(!x.includes(m.id) && !x.includes(token) && !x.includes('Secret title'), f); }
    assert.equal((await a.call(`/api/v/${m.id}`)).status, 404);
    // expiry: unreadable at once, removed by the sweep
    const { data: n } = await a.make(); await waitReady(a, n.id); await publish(a, n.id);
    assert.ok(Date.parse(n.expiresAt) - Date.now() > 89 * 86_400_000);
    const rec = s.hub.store.meeting(n.id); rec.createdAt = new Date(Date.now() - 91 * 86_400_000).toISOString(); s.hub.store.saveMeeting(rec);
    assert.equal((await b.call(`/api/v/${n.id}`)).status, 404); assert.equal((await a.call(`/api/meetings/${n.id}`)).status, 404);
    await s.hub.sweep();
    assert.deepEqual(filesOf(s.dir).filter((f) => f.includes(n.id)), []);
    // a failed run keeps its transcript for a day, not longer
    const { data: f } = await a.make(); await waitReady(a, f.id);
    const fr = s.hub.store.meeting(f.id); Object.assign(fr, { status: 'error', failedAt: new Date(Date.now() - 25 * 3600_000).toISOString() }); s.hub.store.saveMeeting(fr); s.hub.store.saveTranscript(f.id, { lines: [{ speaker: 'x', text: 'y' }] });
    assert.ok(existsSync(path.join(s.plainDir, 'meetings', `${f.id}.transcript.json`)));
    await s.hub.sweep();
    assert.equal((await a.call(`/api/meetings/${f.id}/retry`, { method: 'POST' })).data.error, 'no_transcript');
  } finally { await s.close(); }
});

test('public: the log names no meeting, person, title or key; odd requests do not stop the server', async () => {
  const s = await start();
  try {
    const a = client(s.base); await a.join(CODE);
    const { data: m } = await a.make({ title: 'Merger \u202egnp.exe with Zephyr' }); assert.equal(m.title, 'Merger gnp.exe with Zephyr');
    await waitReady(a, m.id); await publish(a, m.id);
    await a.call(`/api/v/${m.id}`); await a.call(`/api/v/${m.id}/x`); await a.call('/api/Zephyr'); await a.call(`/api/meetings/${m.id}/${'Zephyr'}`);
    const text = s.log.join('\n');
    for (const x of [m.id, 'Zephyr', 'Merger', 'Dana', 'Wolfe', 'roof', a.me.id, CODE, '127.0.0.1']) assert.ok(!text.includes(x), x);
    assert.match(text, /GET \/api\/v\/:id 200 \d+ms/);
    assert.equal(routeOf('/api/v/abc/def'), '/api/v/:id'); assert.equal(routeOf('/api/me/Zephyr'), '/api/me/zephyr'.length ? '/api/?' : ''); assert.equal(routeOf('/m/abc'), 'page');
    const raw = (p, headers = {}, method = 'GET') => new Promise((r) => { const q = http.request({ port: new URL(s.base).port, host: '127.0.0.1', path: p, method, headers }, (x) => { x.resume(); x.on('end', () => r(x.statusCode)); }); q.on('error', () => r('error')); q.end(); });
    assert.equal(await raw('//'), 400); // used to end the process
    assert.equal(await raw('/%E0%A4%A'), 404); assert.equal(await raw('/..%2f..%2fserver/app.mjs'), 404);
    for (const p of ['/../../server/public.mjs', '/%2e%2e/%2e%2e/index.mjs', '/fonts/..%5c..%5cindex.mjs']) assert.equal(await raw(p), 404, p);
    await raw('/api/me', { cookie: '__Host-eh_sid=__proto__' }); await raw('/api/me', { cookie: '__Host-eh_sid=constructor' });
    for (const body of ['[]', 'null', '1', '"x"', '{"transcript":{"a":1}}', '{"transcript":["a"],"title":{"x":1},"date":{"y":2}}', '['.repeat(100_000)]) for (const p of ['/api/meetings', '/api/parse', '/api/ask', '/api/code', '/api/auth/register', '/api/auth/login', `/api/meetings/${m.id}/publish`, `/api/meetings/${m.id}`]) { const r = await a.call(p, { method: p.endsWith(m.id) ? 'PATCH' : 'POST', body }); assert.ok(r.status >= 200 && r.status <= 500, `${p} ${body.slice(0, 20)}`); }
    assert.equal((await a.call('/api/me')).status, 200);
  } finally { await s.close(); }
});

test('public: text made to be slow is parsed quickly', async () => {
  const s = await start();
  try {
    const a = client(s.base); await a.join(CODE);
    const L = 7990, rows = Math.floor(199_000 / L), fill = (line) => Array.from({ length: rows }, () => line.slice(0, L)).join('\n');
    const nasty = { open: fill('<'.repeat(L)), v: `WEBVTT\n\n00:01.000 --> 00:02.000\n${fill('<v ' + '<v '.repeat(L / 3))}`, spaces: fill(`A${' '.repeat(L - 2)}b`), digits: fill('1:'.repeat(L / 2)), colon: fill(`${'a '.repeat(L / 2)}`), short: 'a\n'.repeat(99_000), stamps: '00:01 --> \n'.repeat(18_000) };
    for (const [k, transcript] of Object.entries(nasty)) { const t0 = Date.now(); const r = await a.call('/api/parse', { method: 'POST', body: { transcript } }); const ms = Date.now() - t0; assert.equal(r.status, 200, k); assert.ok(ms < 3000, `${k}: ${ms}ms`);
      const t1 = Date.now(), m = await a.make({ transcript }); if (m.status === 201) await waitReady(a, m.data.id); if (process.env.TIMES) console.log(k, ms, Date.now() - t1, m.status); }
  } finally { await s.close(); }
});

test('public: index.mjs refuses unsafe settings', () => {
  const run = (env) => spawnSync(process.execPath, [path.join(REPO, 'ember-hub', 'index.mjs')], { env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, EMBER_HUB_NO_OPEN: '1', EMBER_HUB_PUBLIC: '1', ...env }, encoding: 'utf8', timeout: 20_000 });
  const ok = { EMBER_HUB_ORIGIN: 'https://hub.example.org', EMBER_HUB_CODES: '/x/codes.json', EMBER_HUB_DATA: path.join(os.tmpdir(), 'ember-hub-never') };
  for (const [env, why] of [[{}, /ORIGIN/], [{ ...ok, EMBER_HUB_ORIGIN: 'http://hub.example.org' }, /ORIGIN/], [{ ...ok, EMBER_HUB_DEMO: '1' }, /demo/], [{ ...ok, EMBER_HUB_DAYS: 'x' }, /DAYS/], [ok, /DeepSeek key/]]) { const r = run(env); assert.equal(r.status, 78); assert.match(r.stderr, why); }
});

test('public: in a browser with the strict policy: code, import, publish, a personal link; hostile names stay text', { skip: !launchChromium && 'playwright not available', timeout: 120_000 }, async () => {
  const s = await start(), browser = await launchChromium({ headless: true });
  const bad = [];
  const page = async (opts) => { const c = await browser.newContext({ ...opts, locale: 'en-GB' }), p = await c.newPage(); p.setDefaultTimeout(15_000); p.on('pageerror', (e) => bad.push(e.message)); p.on('console', (m) => { if (/Content Security Policy|Refused to/.test(m.text())) bad.push(m.text()); }); p.on('request', (r) => { if (!r.url().startsWith(s.base) && !/^(data|blob):/.test(r.url())) bad.push(r.url()); }); p.on('dialog', (d) => { if (d.message().includes('pwned')) bad.push('script ran'); d.accept(); }); return p; };
  try {
    const org = await page({ viewport: { width: 1280, height: 900 } });
    await org.goto(s.base + '/');
    await org.waitForSelector('#l-note'); await org.waitForSelector('#l-slot[data-ready]');
    assert.match(await org.textContent('body'), /Whoever runs the server could read it then/);
    assert.doesNotMatch(await org.textContent('body'), /local development|only work on this computer/i);
    await org.click('#bring');
    await org.fill('#code', 'WRONG-CODE'); await org.click('#code-go');
    await org.waitForFunction(() => /no such invite code/.test(document.querySelector('#code-err').textContent));
    await org.fill('#code', CODE); await org.click('#code-go');
    await org.waitForSelector('#transcript');
    assert.doesNotMatch(await org.textContent('#view'), /record it|recording|microphone/i); assert.equal(await org.locator('#import').count(), 0);
    const X = '<img src=x onerror=alert(`pwned`)>', N = "Eve <script>alert('pwned')<\/script>"; // names cannot hold brackets in "Name: text"; the VTT voice tag and the name box can
    await org.fill('#transcript', `${T}\nEve Mallory: The ${X} budget is approved "><svg onload=alert('pwned')>.`);
    await org.waitForSelector('#speakers');
    await org.fill('#title', `Plan ${X}`); await org.selectOption('#me-seat', 'Dana Wolfe');
    assert.match(await org.textContent('#new-privacy'), /whoever runs the server could read it/);
    await org.click('#process'); await org.waitForSelector('#review');
    const id = org.url().split('/m/')[1];
    await org.goto(`${s.base}/m/${id}/share`); await org.waitForSelector('#publish');
    await org.locator('.p-name').nth(1).fill(N); await org.fill('#add-name', X); await org.click('#add');
    await org.click('#publish'); await org.waitForSelector('#sh-expires');
    const url = await org.locator('[data-copy=link]').first().getAttribute('data-url');
    assert.ok(url.startsWith(`${s.base}/v/${id}#k=`)); assert.equal(await org.locator('#no-link, #only-here').count(), 0, 'a public address: the messages keep their link');
    await org.click('#copy-group'); await org.waitForFunction(() => /\/p\/[\w-]+/.test(document.querySelector('#group-msg').textContent)); await org.click('#unshare');
    await org.click('#share'); const pubUrl = await org.locator('#copy-public').getAttribute('data-url');
    for (const [u, opts] of [[url, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }], [pubUrl, {}]]) {
      const p = await page(opts); await p.goto(u); await p.waitForSelector('.sheet');
      assert.ok((await p.textContent('.sheet')).includes('<img src=x'), 'shown as text'); assert.equal(await p.locator('.sheet img, .sheet script').count(), 0);
      assert.ok(!p.url().includes('#k=')); assert.equal(await p.locator('#signin').count(), 0);
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no sideways scrolling');
    }
    await org.goto(`${s.base}/ask`); await org.fill('#question', 'What about the budget?'); await org.click('#ask-send');
    await org.waitForSelector('[data-answer] .src-m'); assert.equal(await org.locator('[data-answer] img').count(), 0);
    assert.deepEqual(bad, []);
  } finally { await browser.close(); await s.close(); }
});
