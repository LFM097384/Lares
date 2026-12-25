#!/usr/bin/env node
// Ember Hub · 演示数据:一场虚构的研究组周会(ember/seal/demo/kl-weekly.txt),按现在的流程走一遍:处理 → 发布 → 每人一条链接。
//   node ember-hub/tool/demo.mjs [--zh] [--start]      然后  EMBER_HUB_DEMO=1 node ember-hub/index.mjs
//   --start:灌完数据直接以演示模式启动 hub(一条命令)
// 打印每个角色一条链接:组织者(没发言,用演示钥匙登录)、两位发言人、一位在场没发言的人(个人链接)、外人(公开链接)。
// 注意:这里跳过了「过目」,草稿原样发布,只为演示。组织者打开「改内容」可以补上这一步。
// 每次运行新建一场会;组织者的钥匙在 .data/ember-hub/demo/identities.json 里复用(含私钥,仅供本地演示,不进 git)。
// LLM:有 .data/ember-hub/deepseek.env 就用 DeepSeek;EMBER_HUB_LLM=mock 强制走确定性 mock。
import path from 'node:path';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createHub } from '../server/app.mjs';
import { loadDeepSeekEnv, makeLLM } from '../server/llm.mjs';
import { parseTranscriptFile as parseTranscript } from '../../ember/seal/transcript.mjs';
import { generateIdentity, publicIdentity, identityFromSeed, linkFor, newLinkSeed, openBox, sealBox } from '../server/seal-adapter.mjs';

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

const idFile = path.join(DATA, 'demo', 'identities.json');
mkdirSync(path.dirname(idFile), { recursive: true });
const saved = existsSync(idFile) ? JSON.parse(readFileSync(idFile, 'utf8')).identities || [] : [];
const name = zh ? '安娜' : 'Ana Ruiz';
const ana = saved.find((x) => x.slug === 'ana' && x.identity.name === name)?.identity || (await generateIdentity({ name }));
writeFileSync(idFile, JSON.stringify({ note: 'Local demo identity with PRIVATE keys. Never commit.', identities: [{ slug: 'ana', role: 'organiser', identity: ana }] }, null, 1));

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
  const C = client();
  await signIn(C, ana);
  console.log(`[demo] processing ${path.basename(FILE)} with ${llm.mode === 'deepseek' ? `DeepSeek (${cfg.model})` : 'the mock gate'} …`);
  const m = await C('/api/meetings', { method: 'POST', body: { flow: 'links', title: zh ? '知识实验室周会' : 'Knowledge Lab weekly', date: '2026-12-15', lang: zh ? 'zh' : 'en', transcript } });
  let d, last = '';
  for (;;) {
    d = await C(`/api/meetings/${m.id}`);
    const s = d.steps.map((x) => `${x.name}:${x.state}`).join(' ');
    if (s !== last) { console.log(`[demo]   ${s}`); last = s; }
    if (d.status !== 'processing') break;
    await new Promise((r) => setTimeout(r, 400));
  }
  if (d.status !== 'review') throw new Error(`processing failed: ${d.error}`);
  const draft = await C(`/api/meetings/${m.id}/draft`);
  const { source } = await openBox(ana, draft.box, { context: `draft:${m.id}` });
  // 和网页里一样的笔记:每个人的名字和链接种子,加密给组织者
  const people = [...source.speakers.map((label) => ({ label, name: label, seed: newLinkSeed(), pub: null, on: true })), { label: null, name: zh ? '沈默' : 'Sam Lee', seed: newLinkSeed(), pub: null, on: true }];
  await C(`/api/meetings/${m.id}/notes`, { method: 'PUT', body: { box: await sealBox(ana, { v: 1, decisions: [], steps: [], people, pubTitle: m.title }, { context: `notes:${m.id}` }) } });
  const recipients = await Promise.all(people.map(async (p) => ({ label: p.label, pub: publicIdentity(await identityFromSeed(p.seed)) })));
  await C(`/api/meetings/${m.id}/publish`, { method: 'POST', body: { source, decisions: [], recipients } });
  const share = await C(`/api/meetings/${m.id}/share`, { method: 'POST' });
  const origin = `http://localhost:${PORT}`, of = (label) => linkFor({ origin, meetingId: m.id, seed: people.find((p) => p.label === label).seed });
  console.log(`\n[demo] meeting ${m.id} published. Nobody read it over first: this is a demo, not how to use it.\n`);
  if (!start) console.log(`Start the hub with demo logins enabled:\n  $env:EMBER_HUB_DEMO='1'; node ember-hub/index.mjs\n`);
  console.log('Open each link in a private window, or on its own:');
  const row = (role, who, url) => console.log(`  ${role.padEnd(26)} ${who.padEnd(14)} ${url}`);
  row('organiser', name, `${origin}/demo/ana`);
  row('spoke', tomas, of(tomas));
  row('spoke', hana, of(hana));
  row('was there, did not speak', people.at(-1).name, of(null));
  row('was not there', '-', `${origin}/p/${share.token}`);
} finally { await hub.close(); }
if (start) { // 同一条命令里接着起服务(演示登录打开);Ctrl+C 一起退出
  const child = spawn(process.execPath, [path.join(HERE, '..', 'index.mjs')], { stdio: 'inherit', env: { ...process.env, EMBER_HUB_DEMO: '1', EMBER_HUB_DATA: DATA } });
  child.on('exit', (code) => process.exit(code ?? 0));
}
