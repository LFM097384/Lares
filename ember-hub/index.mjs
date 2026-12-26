#!/usr/bin/env node
// Ember Hub · 封存纪要的本地网页。  node ember-hub/index.mjs  → http://localhost:4180
// env:EMBER_HUB_PORT(缺省 4180) EMBER_HUB_DATA(缺省 <repo>/.data/ember-hub) EMBER_HUB_LLM=mock(不调 DeepSeek)
//      EMBER_HUB_FLOW=legacy(新会议走旧的「认领座位」流程;缺省 links:审阅 + 个人链接)
//      EMBER_HUB_DEMO=1(允许「以演示用户登录」) EMBER_HUB_NO_OPEN=1(不自动打开浏览器)
//      EMBER_HUB_PUBLIC=1:放在公网服务器上给别人用(邀请码、限额、严格的响应头);变量见 deploy/ember-hub/README.md
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chmodSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHub } from './server/app.mjs';
import { loadDeepSeekEnv, makeLLM, makeKeyStore } from './server/llm.mjs';
import { Public, limitsFromEnv } from './server/public.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;
export const DATA_DIR = env.EMBER_HUB_DATA || path.join(HERE, '..', '.data', 'ember-hub');
const isPublic = env.EMBER_HUB_PUBLIC === '1';
const log = (s) => console.log(`[ember-hub] ${s}`);

let pub = null;
if (isPublic) {
  const stop = (why) => { console.error(`[ember-hub] public mode: ${why}`); process.exit(78); };
  if (env.EMBER_HUB_DEMO === '1') stop('demo logins hand out private keys; unset EMBER_HUB_DEMO');
  if (!/^https:\/\/[\w.-]+(?::\d+)?$/.test(env.EMBER_HUB_ORIGIN || '')) stop('set EMBER_HUB_ORIGIN, e.g. https://hub.example.org');
  if (!env.EMBER_HUB_CODES || !env.EMBER_HUB_DATA) stop('set EMBER_HUB_CODES and EMBER_HUB_DATA');
  let limits; try { limits = limitsFromEnv(env); } catch (e) { stop(e.message); }
  pub = new Public({ origin: env.EMBER_HUB_ORIGIN, codesFile: env.EMBER_HUB_CODES, limits });
  // a crash report quotes the error message, and that can quote a transcript: name and position only
  const died = (kind) => (e) => { log(`${kind}: ${e?.name || 'Error'} ${String(e?.stack || '').split('\n').filter((l) => /^\s+at /.test(l)).slice(0, 4).map((l) => l.trim()).join(' < ')}`); process.exit(1); };
  process.on('uncaughtException', died('crash')); process.on('unhandledRejection', died('crash (promise)'));
}

const cfg = loadDeepSeekEnv(isPublic ? null : path.join(DATA_DIR, 'deepseek.env'));
if (isPublic && !cfg.key && env.EMBER_HUB_LLM !== 'mock') { console.error('[ember-hub] public mode: no DeepSeek key (LARES_AI_LLM_KEY)'); process.exit(78); } // the rules alone mask names too poorly for real meetings
const llm = makeLLM({ mode: env.EMBER_HUB_LLM, cfg, fetchImpl: pub?.meter() });
const demo = env.EMBER_HUB_DEMO === '1';
const hub = await createHub({ dataDir: DATA_DIR, llm, keys: isPublic ? null : makeKeyStore({ file: path.join(DATA_DIR, 'deepseek.env'), mode: env.EMBER_HUB_LLM, cfg }), demo, pub, plainDir: isPublic ? env.EMBER_HUB_PLAIN : undefined, defaultFlow: env.EMBER_HUB_FLOW === 'legacy' ? 'legacy' : 'links', log });
if (isPublic && env.EMBER_HUB_SOCKET) {
  rmSync(env.EMBER_HUB_SOCKET, { force: true });
  await hub.listen(env.EMBER_HUB_SOCKET);
  chmodSync(env.EMBER_HUB_SOCKET, 0o660);
  log(`public, ${pub.origin} on a unix socket (llm: ${llm.mode} ${llm.model}, ${pub.list().filter((c) => !c.revoked).length} codes)`);
} else {
  const port = await hub.listen(Number(env.EMBER_HUB_PORT ?? 4180), isPublic ? '127.0.0.1' : env.EMBER_HUB_HOST || '127.0.0.1');
  const url = `http://localhost:${port}`;
  log(`${url}  (llm: ${llm.mode}${llm.mode === 'deepseek' ? ' ' + cfg.model : ''}${demo ? ', demo logins on' : ''}${pub ? ', public mode' : ''})`);
  if (!pub && env.EMBER_HUB_NO_OPEN !== '1' && process.stdout.isTTY) {
    const cmd = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
    try { spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true }).unref(); } catch { /* */ }
  }
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => hub.close().then(() => process.exit(0)));
