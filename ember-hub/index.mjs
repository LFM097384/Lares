#!/usr/bin/env node
// Ember Hub · 封存纪要的本地网页。  node ember-hub/index.mjs  → http://localhost:4180
// env:EMBER_HUB_PORT(缺省 4180) EMBER_HUB_DATA(缺省 <repo>/.data/ember-hub) EMBER_HUB_LLM=mock(不调 DeepSeek)
//      EMBER_HUB_FLOW=links(没指明 flow 的新会议走「审阅 + 个人链接」;缺省 legacy,等新界面上线再切)
//      EMBER_HUB_DEMO=1(允许「以演示用户登录」) EMBER_HUB_NO_OPEN=1(不自动打开浏览器)
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHub } from './server/app.mjs';
import { loadDeepSeekEnv, makeLLM } from './server/llm.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = process.env.EMBER_HUB_DATA || path.join(HERE, '..', '.data', 'ember-hub');

const cfg = loadDeepSeekEnv(path.join(DATA_DIR, 'deepseek.env'));
const llm = makeLLM({ mode: process.env.EMBER_HUB_LLM, cfg });
const demo = process.env.EMBER_HUB_DEMO === '1';
const hub = await createHub({ dataDir: DATA_DIR, llm, demo, defaultFlow: process.env.EMBER_HUB_FLOW === 'links' ? 'links' : 'legacy', log: (s) => console.log(`[ember-hub] ${s}`) });
const port = await hub.listen(Number(process.env.EMBER_HUB_PORT ?? 4180), process.env.EMBER_HUB_HOST || '127.0.0.1');
const url = `http://localhost:${port}`;
console.log(`[ember-hub] ${url}  (llm: ${llm.mode}${llm.mode === 'deepseek' ? ' ' + cfg.model : ''}${demo ? ', demo logins on' : ''})`);
if (process.env.EMBER_HUB_NO_OPEN !== '1' && process.stdout.isTTY) {
  const cmd = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try { spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true }).unref(); } catch { /* */ }
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => hub.close().then(() => process.exit(0)));
