#!/usr/bin/env node
// ember-meet · one live attempt that teaches everything: a hub of its own, Ember into the real meeting, and a dump of what the page looked like.
//
//   Teams, Jitsi   node ember-meet/tool/live.mjs --url "<link or whole invitation>" [--lang zh|en] [--me "your name there"]
//   飞书           the same, with EMBER_FEISHU_APP_ID and EMBER_FEISHU_APP_SECRET set
//   腾讯会议       TENCENT_MEETING_TOKEN set:  node ember-meet/tool/live.mjs --tencent        prints the shape of the answers, never their content
//   options        --port 4196  --data <dir>  --speech <dir>  --key <deepseek.env>  --minutes 60  --write (hand the words to DeepSeek at the end)
//
// While it runs: p + Enter pauses, r goes on, q makes Ember leave. In the meeting the chat commands work too.
// Everything lands in --data (default .data/attend-live/<time>): dump/ (screenshots, controls, captions: names and words of the meeting, delete
// it afterwards), log.txt (states only), summary.json (what worked). Without --write the words are only counted and then thrown away.
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, appendFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tencentClient, READ, dig } from '../../ember-hub/server/attend/tencent.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), has = (k) => process.argv.includes(`--${k}`), arg = (k, d) => (has(k) ? process.argv[process.argv.indexOf(`--${k}`) + 1] : d), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const data = path.resolve(arg('data', path.join(REPO, '.data', 'attend-live', new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')))); mkdirSync(path.join(data, 'dump'), { recursive: true });
const say = (s) => { const l = `${new Date().toTimeString().slice(0, 8)}  ${s}`; console.log(l); appendFileSync(path.join(data, 'log.txt'), `${l}\n`); };

/** The keys and kinds of an answer, with no value from the meeting in it. */
export function shape(x, depth = 7) {
  if (Array.isArray(x)) return x.length ? [`${x.length} ×`, shape(x[0], depth - 1)] : [];
  if (x && typeof x === 'object') return depth ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, shape(v, depth - 1)])) : '{…}';
  if (typeof x === 'string') return /^\d{13}$/.test(x) ? 'text: 13 digits' : /^\d{10}$/.test(x) ? 'text: 10 digits' : /^\d{4}-\d\d-\d\d/.test(x) ? 'text: a date' : /^\d+$/.test(x) ? 'text: digits' : /^[A-Za-z0-9+/]+={1,2}$/.test(x) ? 'text: base64' : `text (${x.length})`;
  return typeof x === 'number' ? (x > 1e12 ? 'number: ms' : x > 1e9 ? 'number: s' : 'number') : String(x === null ? null : typeof x);
}
async function tencent() {
  const token = process.env.TENCENT_MEETING_TOKEN; if (!token) { console.error('set TENCENT_MEETING_TOKEN'); process.exit(2); }
  const out = {}; const spy = async (url, o) => { const r = await fetch(url, o), name = JSON.parse(o.body).params.name, text = await r.clone().text(); let v; try { const j = JSON.parse(text), t = j.result?.content?.find((c) => c.type === 'text')?.text; v = { envelope: shape(j), data: shape(JSON.parse(/[[{][\s\S]*[\]}]/.exec(t ?? '')?.[0] ?? 'null')) }; } catch { v = `not JSON, ${text.length} characters`; } (out[name] ||= []).push({ status: r.status, type: r.headers.get('content-type'), version: !!o.headers['X-Skill-Version'], answer: v }); return r; };
  const c = tencentClient({ token, fetchImpl: spy }), did = {}, step = async (n, f) => { try { did[n] = await f(); say(`${n}: ${did[n]}`); } catch (e) { did[n] = `failed: ${e.code || e.name}`; say(`${n}: ${did[n]}`); } };
  let m = null; await step('recorded meetings', async () => { const l = await c.recent(); m = l.find((x) => x.ready) || null; return `${l.length}, ready ${l.filter((x) => x.ready).length}`; });
  if (m) { await step('words', async () => { const w = await c.words(m.files[0].id); return `${w.length} turns, ${new Set(w.map((x) => x.name)).size} names, ${w.filter((x) => !x.name).length} without a name, last at ${Math.round((w.at(-1)?.to || 0) / 1000)} s`; }); await step('people', async () => { const p = await c.people(m.id, m.sub); return `${p.length}, with times ${p.filter((x) => x.in.length).length}`; }); }
  writeFileSync(path.join(data, 'tencent-shape.json'), JSON.stringify({ did, tools: READ, out }, null, 1)); say(`the shape of the answers: ${path.join(data, 'tencent-shape.json')}`); void dig;
}

async function meeting() {
  const url = arg('url'); if (!url) { console.error('--url "<meeting link>" is needed (or --tencent)'); process.exit(2); }
  const { client, register } = await import('../../ember-hub/test/helpers.mjs'), { loadDeepSeekEnv } = await import('../../ember-hub/server/llm.mjs'), port = Number(arg('port', 4196));
  const cfg = loadDeepSeekEnv(arg('key', path.join(REPO, '.data', 'ember-hub', 'deepseek.env'))), speech = arg('speech', [path.join(REPO, '.data', 'ember-hub', 'speech'), path.join(REPO, '.data', 'hub-record-bench', 'speech')].find(existsSync));
  const hub = spawn(process.execPath, [path.join(REPO, 'ember-hub', 'index.mjs')], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, EMBER_HUB_PORT: String(port), EMBER_HUB_DATA: path.join(data, 'hub'), EMBER_HUB_NO_OPEN: '1', EMBER_MEET_DUMP: path.join(data, 'dump'), ...(speech ? { EMBER_HUB_SPEECH: speech } : {}), LARES_AI_LLM_KEY: cfg.key, LARES_AI_LLM_BASE_URL: cfg.baseUrl, LARES_AI_LLM_MODEL: cfg.model } });
  for (const s of [hub.stdout, hub.stderr]) s.on('data', (d) => { for (const l of String(d).split('\n')) if (l.trim()) say(`  ${l.trim()}`); });
  const c = client(`http://127.0.0.1:${port}`); for (let i = 0; i < 80 && !(await fetch(`http://127.0.0.1:${port}/api/config`).then((r) => r.ok, () => false)); i++) await sleep(250); await register(c, 'live');
  const call = async (p, method = 'POST', body = {}) => { const r = await c.call(`/api/attend${p}`, { method, ...(method === 'GET' ? {} : { body }) }); if (r.status >= 400) say(`${p}: ${r.data.error}`); return r; };
  if (process.env.EMBER_FEISHU_APP_ID) await call('/accounts/feishu', 'PUT', { appId: process.env.EMBER_FEISHU_APP_ID, appSecret: process.env.EMBER_FEISHU_APP_SECRET });
  const r = await call('', 'POST', { text: url, lang: arg('lang', 'zh'), me: arg('me', '') }), end = async (code, sum = {}) => { writeFileSync(path.join(data, 'summary.json'), JSON.stringify(sum, null, 1)); say(`summary: ${path.join(data, 'summary.json')}  dumps: ${readdirSync(path.join(data, 'dump')).length} files`); hub.kill(); await sleep(500); process.exit(code); };
  if (r.status !== 201) return end(1, { refused: r.data.error }); const id = r.data.id, seen = { states: [], details: [], most: 0, words: 0, named: 0, chat: null, list: null, trouble: [] }; let v = null, last = '', shown = 0;
  const rl = readline.createInterface({ input: process.stdin }); rl.on('line', (l) => { const k = { p: 'pause', r: 'resume', q: 'leave' }[l.trim()]; if (k) void call(`/${id}/${k}`); }); process.on('SIGINT', () => void call(`/${id}/leave`)); setTimeout(() => void call(`/${id}/leave`), Number(arg('minutes', 60)) * 60_000).unref();
  say('Ember is on its way. Let it in from the lobby. p pauses, r goes on, q makes it leave.'); let lastLine = null;
  for (;;) {
    v = (await c.call(`/api/attend/${id}`)).data; const now = `${v.state}${v.detail && v.state === 'joining' ? ` (${v.detail})` : ''}`; if (now !== last) { last = now; seen.states.push(now); say(now); }
    if (v.people) { seen.most = Math.max(seen.most, v.people.length); if (v.people.length !== shown) { shown = v.people.length; say(`people in the list: ${shown}`); } } if (v.trouble && !seen.trouble.includes(v.trouble)) { seen.trouble.push(v.trouble); say(`trouble: ${v.trouble}`); } if (v.chat !== undefined) { seen.chat = v.chat; seen.list = v.knows; }
    const t = v.tail?.at(-1), key = t && `${t.at}${t.text.length}`; if (key && key !== lastLine) { lastLine = key; seen.words++; if (t.name) seen.named++; if (seen.words % 5 === 1) say(`words arrive: ${seen.words} so far, ${seen.named} with a name`); }
    if (['done', 'failed', 'naming', 'held'].includes(v.state)) break; if (v.state === 'writing' && !has('write')) { /* wait for the text, then stop */ } await sleep(700);
  }
  if (v.state === 'done' && has('write')) { for (const m of v.meetings) { let d; do { await sleep(1000); d = (await c.call(`/api/meetings/${m.id}`)).data; } while (d.status === 'processing'); say(`minutes "${m.level ? 'smaller group' : 'everyone'}": ${d.status}`); } say(`open http://localhost:${port} only shows them to the key made here; the drafts stay in ${path.join(data, 'hub')}`); }
  await end(v.state === 'failed' ? 1 : 0, { ...seen, end: v.state, why: v.why, voicesWithoutName: v.voices?.length ?? 0, meetings: v.meetings?.length ?? 0, missedSeconds: v.missed });
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) await (has('tencent') ? tencent() : meeting());
