// ember-hub/record · the hub's side of the speech engine: download state, and the two worker processes (worker.mjs).
// Tests replace the whole object: {status(), download(), cancel(), listen(job), voices(job), rest(), close()}.
import path from 'node:path';
import os from 'node:os';
import { fork, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { manifestFor, installed, totalSize } from './models.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), IDLE_MS = 90_000;

/** Node's fetch does not look at proxy settings by itself; people behind one (common in mainland China) would only see a timeout. */
export function proxyEnv(env = process.env, query = () => execFileSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'], { encoding: 'utf8', windowsHide: true })) {
  const out = { NODE_USE_ENV_PROXY: '1' };
  if (env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy || env.ALL_PROXY) return out;
  if (process.platform !== 'win32') return out;
  try {
    const s = query(); if (!/ProxyEnable\s+REG_DWORD\s+0x1/.test(s)) return out;
    const v = /ProxyServer\s+REG_SZ\s+(\S+)/.exec(s)?.[1] || '', one = /https=([^;]+)/.exec(v)?.[1] || (v.includes('=') ? '' : v);
    if (/^[\w.-]+:\d+$/.test(one)) Object.assign(out, { HTTPS_PROXY: `http://${one}`, HTTP_PROXY: `http://${one}`, NO_PROXY: 'localhost,127.0.0.1' });
  } catch { /* no registry, no proxy */ }
  return out;
}

export function makeEngine({ dir, log = () => {}, threads = Math.max(2, Math.min(4, Math.floor(os.cpus().length / 4))) } = {}) {
  const manifest = manifestFor(), workers = {};
  let onReady = () => {}, have = installed(dir, manifest), dl = null, last = { done: 0, total: manifest ? totalSize(manifest) : 0, error: null }, speed = [];

  function status() {
    if (!manifest) return { state: 'unsupported' };
    if (have) return { state: 'ready' };
    if (dl) { const a = speed[0], b = speed.at(-1); return { state: 'downloading', done: last.done, total: last.total, perSecond: a && b.t > a.t ? Math.max(0, Math.round((b.n - a.n) / (b.t - a.t) * 1000)) : 0 }; }
    return { state: 'missing', total: last.total, done: last.done, error: last.error };
  }
  function download() {
    if (!manifest || have || dl) return status();
    last.error = null; speed = [];
    dl = fork(path.join(HERE, 'fetch-child.mjs'), [dir], { env: { ...process.env, ...proxyEnv() }, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], execArgv: [] });
    const mine = dl;
    mine.on('message', (m) => { if (dl !== mine) return; if (m.done !== undefined) { last.done = m.done; last.total = m.total; speed.push({ t: Date.now(), n: m.done }); if (speed.length > 20) speed.shift(); } if (m.error) { last.error = m.error; log(`speech download failed: ${m.error} ${m.detail || ''}`); } });
    mine.on('exit', () => { if (dl !== mine) return; dl = null; have = installed(dir, manifest); if (have) { log('speech models ready'); onReady(); } else last.error ||= 'download_failed'; });
    return status();
  }
  function cancel() { const p = dl; dl = null; p?.kill(); return status(); }

  function worker(kind) {
    const old = workers[kind]; if (old && !old.dead) return old;
    const w = workers[kind] = { jobs: new Map(), seq: 0, dead: false };
    w.p = fork(path.join(HERE, 'worker.mjs'), [kind, dir, String(threads)], { serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'], execArgv: [] });
    w.ready = new Promise((ok, no) => {
      w.p.on('message', (m) => {
        if ('ready' in m) return m.ready ? ok() : no(Object.assign(new Error('engine_failed'), { start: true, detail: m.error }));
        const j = w.jobs.get(m.id); w.jobs.delete(m.id); if (m.error) j?.no(new Error(m.error)); else j?.ok(m.ok);
      });
      const gone = (why, signal) => { if (!w.dead) log(`speech ${kind} process ended: ${why?.code || why}${signal ? ` ${signal}` : ''}`); w.dead = true; no(new Error('engine_stopped')); for (const j of w.jobs.values()) j.no(new Error('engine_stopped')); w.jobs.clear(); };
      w.p.on('exit', gone); w.p.on('error', gone);
    });
    w.ready.catch((e) => { if (e.detail) log(`speech ${kind} could not start: ${e.detail}`); });
    return w;
  }
  async function run(kind, job) {
    const w = worker(kind); clearTimeout(w.idle); await w.ready;
    try { return await new Promise((ok, no) => { const id = ++w.seq; w.jobs.set(id, { ok, no }); w.p.send({ id, job }); }); }
    finally { clearTimeout(w.idle); w.idle = setTimeout(() => { if (!w.jobs.size) { w.dead = true; w.p.kill(); } }, IDLE_MS); w.idle.unref(); }
  }
  const stop = () => { for (const w of Object.values(workers)) { clearTimeout(w.idle); w.dead = true; w.p.kill(); } };
  return { status, download, cancel, set onReady(f) { onReady = f; }, listen: (job) => run('asr', job), voices: (job) => run('voices', job), pids: () => Object.values(workers).filter((w) => !w.dead).map((w) => w.p.pid), close() { cancel(); stop(); } };
}
