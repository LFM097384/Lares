// 测试工具:临时数据目录里起一个 hub(mock LLM),以及一个带 cookie 的 API 客户端(用 Node WebCrypto 签名登录)。
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHub } from '../server/app.mjs';
import { makeLLM } from '../server/llm.mjs';
import * as seal from '../server/seal-adapter.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.join(HERE, '..', '..');

export async function startHub({ demo = false, llm, slowMs = 0, log, engine, dataDir = mkdtempSync(path.join(os.tmpdir(), 'ember-hub-test-')), port: want = 0, flow = 'legacy' } = {}) { // flow:没指明 flow 的新会议走哪条;null = 产品的缺省值(links)
  const hub = await createHub({ dataDir, llm: llm || makeLLM({ mode: 'mock' }), demo, slowMs, log, ...(engine ? { engine } : {}), ...(flow ? { defaultFlow: flow } : {}) });
  const port = await hub.listen(want);
  return { hub, dataDir, base: `http://127.0.0.1:${port}`, close: async () => { await hub.close(); rmSync(dataDir, { recursive: true, force: true }); } };
}

export function client(base) {
  let cookie = '';
  async function call(p, { method = 'GET', body, raw = false } = {}) {
    const res = await fetch(base + p, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0].endsWith('=') ? '' : sc.split(';')[0];
    if (raw) return res;
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  }
  return { call, get cookie() { return cookie; } };
}

export async function signLogin(identity, text) {
  const key = await crypto.subtle.importKey('jwk', identity.sig.privateJwk, { name: 'Ed25519' }, false, ['sign']);
  return Buffer.from(await crypto.subtle.sign({ name: 'Ed25519' }, key, new TextEncoder().encode(text))).toString('base64url');
}

export async function register(c, name) {
  const identity = await seal.generateIdentity({ name });
  const { data: ch } = await c.call('/api/auth/challenge');
  const signature = await signLogin(identity, ch.prefix + ch.challenge);
  const r = await c.call('/api/auth/register', { method: 'POST', body: { identity: seal.publicIdentity(identity), challenge: ch.challenge, signature } });
  if (r.status !== 200) throw new Error(`register ${r.status} ${JSON.stringify(r.data)}`);
  return identity;
}

export async function waitReady(c, id, ms = 120_000) {
  const end = Date.now() + ms;
  for (;;) {
    const { data } = await c.call(`/api/meetings/${id}`);
    if (data.status !== 'processing') return data;
    if (Date.now() > end) throw new Error('timeout waiting for meeting');
    await new Promise((r) => setTimeout(r, 100));
  }
}

export function demoTranscript() {
  return readFileSync(path.join(REPO, 'ember', 'seal', 'demo', 'kl-weekly.txt'), 'utf8');
}
/** A model that turns every long line into a sentence of the minutes, and remembers what it was shown. */
export const spy = () => {
  const seen = [], answer = (u) => {
    const task = u.split('\n=== YOUR TASK ===\n')[1] || '', lines = [...u.split('\n=== YOUR TASK ===\n')[0].matchAll(/^(\d+)\. [^:]+: (.*)$/gm)].map((m) => ({ n: +m[1], t: m[2] }));
    if (task.startsWith('You write the minutes')) return { sections: [{ topic: '讨论', items: lines.filter((l) => l.t.length > 9).map((l) => ({ k: 'fact', t: l.t, l: [l.n], q: [l.t] })) }] };
    if (task.startsWith('You are the strictest')) return { checks: [...task.matchAll(/^(\d+)\. \[[^\]]*\] .*\(lines (\d+)/gm)].map((m) => ({ i: +m[1], ok: true, k: 'fact', l: [+m[2]], q: [lines[+m[2] - 1].t] })) };
    return {};
  };
  return { seen, llm: { mode: 'x', model: 'x', ask: null, gate: { chat: async (m) => { seen.push(m.map((x) => x.content).join('\n')); return { text: JSON.stringify(answer(m.at(-1).content)), usage: {} }; } } } };
};
export { seal };
