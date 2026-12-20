#!/usr/bin/env node
// Ember Hub · 演示数据:一场虚构的研究组周会(ember/seal/demo/kl-weekly.txt),5 个演示身份,认领好座位。
//   node ember-hub/tool/demo.mjs [--zh] [--start]      然后  EMBER_HUB_DEMO=1 node ember-hub/index.mjs
//   --start:灌完数据直接以演示模式启动 hub(一条命令)
// 身份:组织者 Ana Ruiz(没发言)、发言人 Tomas Rivera / Hana Sato、在场未发言的 Sam Lee、组外的 Jordan Blake。
// 每次运行新建一场会;身份文件 .data/ember-hub/demo/identities.json 复用(含私钥,仅供本地演示,不进 git)。
// LLM:有 .data/ember-hub/deepseek.env 就用 DeepSeek;EMBER_HUB_LLM=mock 强制走确定性 mock。
import path from 'node:path';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createHub } from '../server/app.mjs';
import { loadDeepSeekEnv, makeLLM } from '../server/llm.mjs';
import { parseTranscriptFile as parseTranscript } from '../../ember/seal/transcript.mjs';
import { generateIdentity, publicIdentity } from '../server/seal-adapter.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(HERE, '..', '..');
const DATA = process.env.EMBER_HUB_DATA || path.join(REPO, '.data', 'ember-hub');
const PORT = Number(process.env.EMBER_HUB_PORT || 4180);
const zh = process.argv.includes('--zh');
const start = process.argv.includes('--start');
const FILE = path.join(REPO, 'ember', 'seal', 'demo', zh ? 'kl-weekly.zh.txt' : 'kl-weekly.txt');

const transcript = readFileSync(FILE, 'utf8');
const labels = parseTranscript(transcript).speakers; // [Maya, Kofi, Hana, Priya, Tomas] / 中文同序
const tomas = labels.find((l) => /Tomas|罗托马/.test(l)) || labels[labels.length - 1];
const hana = labels.find((l) => /Hana|佐藤花/.test(l)) || labels[1];

const PEOPLE = [
  { slug: 'ana', role: 'organiser', name: zh ? '安娜' : 'Ana Ruiz' },
  { slug: 'tomas', role: 'speaker', name: tomas, label: tomas },
  { slug: 'hana', role: 'speaker', name: hana, label: hana },
  { slug: 'sam', role: 'participant', name: zh ? '沈默' : 'Sam Lee' },
  { slug: 'jordan', role: 'outsider', name: zh ? '乔丹' : 'Jordan Blake' },
];

const idFile = path.join(DATA, 'demo', 'identities.json');
mkdirSync(path.dirname(idFile), { recursive: true });
const saved = existsSync(idFile) ? JSON.parse(readFileSync(idFile, 'utf8')).identities || [] : [];
const identities = [];
for (const p of PEOPLE) {
  const old = saved.find((x) => x.slug === p.slug && x.identity.name === p.name);
  identities.push({ slug: p.slug, role: p.role, identity: old?.identity || (await generateIdentity({ name: p.name })) });
}
writeFileSync(idFile, JSON.stringify({ note: 'Local demo identities with PRIVATE keys. Never commit.', identities }, null, 1));

const cfg = loadDeepSeekEnv(path.join(DATA, 'deepseek.env'));
const llm = makeLLM({ mode: process.env.EMBER_HUB_LLM, cfg });
const hub = await createHub({ dataDir: DATA, llm, demo: true });
const base = `http://127.0.0.1:${await hub.listen(0)}`;

function client() {
  let cookie = '';
  return async (p, { method = 'GET', body } = {}) => {
    const res = await fetch(base + p, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${method} ${p} → ${res.status} ${data.error || ''}`);
    return data;
  };
}
async function signIn(c, identity) {
  const { challenge, prefix } = await c('/api/auth/challenge');
  const key = await crypto.subtle.importKey('jwk', identity.sig.privateJwk, { name: 'Ed25519' }, false, ['sign']);
  const signature = Buffer.from(await crypto.subtle.sign({ name: 'Ed25519' }, key, new TextEncoder().encode(prefix + challenge))).toString('base64url');
  return c('/api/auth/register', { method: 'POST', body: { identity: publicIdentity(identity), challenge, signature } });
}

try {
  const C = {};
  for (const d of identities) { C[d.slug] = client(); await signIn(C[d.slug], d.identity); }
  console.log(`[demo] processing ${path.basename(FILE)} with ${llm.mode === 'deepseek' ? `DeepSeek (${cfg.model})` : 'the mock gate'} …`);
  const m = await C.ana('/api/meetings', { method: 'POST', body: { title: zh ? '知识实验室周会' : 'Knowledge Lab weekly', date: '2026-12-15', lang: zh ? 'zh' : 'en', transcript } });
  let d, last = '';
  for (;;) {
    d = await C.ana(`/api/meetings/${m.id}`);
    const s = d.steps.map((x) => `${x.name}:${x.state}`).join(' ');
    if (s !== last) { console.log(`[demo]   ${s}`); last = s; }
    if (d.status !== 'processing') break;
    await new Promise((r) => setTimeout(r, 400));
  }
  if (d.status !== 'ready') throw new Error(`processing failed: ${d.error}`);
  const link = (label) => d.claims.find((c) => c.label === label).url.split('/claim/')[1];
  const seat = d.seatUrl.split('/seat/')[1];
  await C.tomas(`/api/claim/${link(tomas)}`, { method: 'POST' });
  await C.hana(`/api/seat/${seat}`, { method: 'POST', body: { label: hana } });
  await C.sam(`/api/seat/${seat}`, { method: 'POST', body: { attendee: true } });
  const share = await C.ana(`/api/meetings/${m.id}/share`, { method: 'POST' });
  await C.jordan(`/api/public/${share.token}`);
  const url = `http://localhost:${PORT}`;
  console.log(`\n[demo] meeting ${m.id} sealed; ${tomas} and ${hana} claimed, Sam attended silently, public link created.\n`);
  if (start) console.log('Starting the hub with demo logins enabled. Open one link per browser profile (or sign out between them):');
  else console.log(`Start the hub with demo logins enabled:\n  $env:EMBER_HUB_DEMO='1'; node ember-hub/index.mjs\n\nThen open one link per browser profile (or sign out between them):`);
  for (const p of PEOPLE) console.log(`  ${p.role.padEnd(12)} ${p.name.padEnd(14)} ${url}/demo/${p.slug}`);
  console.log(`  public share (no login)     ${url}/p/${share.token}`);
  console.log(`  unclaimed seats             ${labels.filter((l) => l !== tomas && l !== hana).join(', ')} — try ${url}/seat/${seat}`);
} finally { await hub.close(); }
if (start) { // 同一条命令里接着起服务(演示登录打开);Ctrl+C 一起退出
  const child = spawn(process.execPath, [path.join(HERE, '..', 'index.mjs')], { stdio: 'inherit', env: { ...process.env, EMBER_HUB_DEMO: '1', EMBER_HUB_DATA: DATA } });
  child.on('exit', (code) => process.exit(code ?? 0));
}
