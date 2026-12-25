// ember-hub/record · the speech engine and its models: downloaded once, on first use, checked, kept in <data>/speech.
// Every file is pinned to a SHA-256 (models) or the registry's SHA-512 (engine). The same file is offered by several hosts, so a
// mirror can only be slower, never different. Interrupted downloads continue where they stopped (HTTP Range).
import path from 'node:path';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { mkdirSync, existsSync, statSync, rmSync, renameSync, writeFileSync, readFileSync, createReadStream, createWriteStream } from 'node:fs';
import { once } from 'node:events';

const HF = ['https://huggingface.co', 'https://hf-mirror.com'], NPM = ['https://registry.npmjs.org', 'https://registry.npmmirror.com'];
const hf = (repo, rev, file, to, size, sha256) => ({ to, size, sha256, urls: HF.map((h) => `${h}/${repo}/resolve/${rev}/${file}`) });
const npm = (name, version, size, sha512, keep) => ({ to: `engine/node_modules/${name}`, size, sha512, keep, urls: NPM.map((h) => `${h}/${name}/-/${name}-${version}.tgz`) });
const XASR = ['csukuangfj2/sherpa-onnx-x-asr-zipformer-transducer-zh-en-punct-int8-2026-06-03', 'ce812cc05d858539a68dd42e86f4fd7a9ce1acf0'];
const DIAR = ['joosthel/Nemotron-3-Diarization-ONNX', '4a911fc3ca821b76a99fffd5ce5135bd1efca540'];

/** What the recorder needs on this computer; null where there is no tested engine. */
export function manifestFor(platform = process.platform, arch = process.arch) {
  if (platform !== 'win32' || arch !== 'x64') return null;
  return { version: 1, files: [
    npm('sherpa-onnx-node', '2.0.4', 15399, 'VAwp1vsgjFH7k9OyLiAldKujzEGW7fUqXxBLgYfxIA4nQoJL5sHbpuMA+xfT0bo6XIIlOMPQUMTHaVR96++BhA=='),
    npm('sherpa-onnx-win-x64', '2.0.4', 9321134, 'Lf1A2KpglbuiGpGDZYmZmsCmo52VzpKJD/3UU2ZGbva1vx2SdrOy6regSTJEJ5+qLS+eyJTYZ6O78gwWNFPR3g=='),
    npm('onnxruntime-common', '1.24.3', 66044, 'GeuPZO6U/LBJXvwdaqHbuUmoXiEdeCjWi/EG7Y1HNnDwJYuk6WUbNXpF6luSUY8yASul3cmUlLGrCCL1ZgVXqA=='),
    npm('onnxruntime-node', '1.24.3', 85987774, 'JH7+czbc8ALA819vlTgcV+Q214/+VjGeBHDjX81+ZCD0PCVCIFGFNtT0V4sXG/1JXypKPgScQcB3ij/hk3YnTg==', '^(package\\.json|dist/|bin/napi-v6/win32/x64/)'),
    hf(...XASR, 'encoder-epoch-99-avg-1.int8.onnx', 'asr/encoder.onnx', 161744450, 'fe0198b52626f2a1012ebb6d6a7259c5137c4c964f3a524135e353f4687b5d14'),
    hf(...XASR, 'decoder-epoch-99-avg-1.onnx', 'asr/decoder.onnx', 11309084, 'a9fe7c320337e6f510809c028a8accf074d45f42aab852e2d29830babc41a3f9'),
    hf(...XASR, 'joiner-epoch-99-avg-1.int8.onnx', 'asr/joiner.onnx', 2581422, 'aedb7fa697b2ab43f20499826fff7c997eea7d67db77be97769aeeeb726e63b3'),
    hf(...XASR, 'tokens.txt', 'asr/tokens.txt', 58806, 'b818a60878b9aae978cbb8ad594acbd403d76d1af2e31ef4197c84e2dbdba27c'),
    hf('csukuangfj/vad', 'fba88cd2e921609e7675c3aaf51e0b9b295da4bc', 'silero_vad.onnx', 'vad/silero_vad.onnx', 1807522, 'a35ebf52fd3ce5f1469b2a36158dba761bc47b973ea3382b3186ca15b1f5af28'),
    hf(...DIAR, 'model.int8.onnx', 'voices/model.onnx', 103726888, '17fd04215d655d2feee413a44f96e57d4ebd96cdd9cdbdf8c26da266e08bc835'),
    hf(...DIAR, 'preprocessor_core.onnx', 'voices/frontend.onnx', 135897, '28e815a770a8cbe47c351cd36908dd129a0b36ab31461aa8f370a369419703e1'),
    hf(...DIAR, 'constants.npz', 'voices/constants.npz', 6244, 'fd49737a61e90e1990f4e90a3c0088f2f3ef649860ecdaa4abc76ad2428876df'),
    hf(...DIAR, 'LICENSE', 'voices/LICENSE', 2619, '2ab44b68365473c112f5092211a38f231cb23e50de68b75a13369adbd76a74df'),
    hf(...DIAR, 'NOTICE', 'voices/NOTICE', 3748, '29e938a6febe0878b9ab2c8983c342e7d6cae5530964f674dc04312d06d29d71'),
  ] };
}
export const totalSize = (m) => m.files.reduce((n, f) => n + f.size, 0);
const doneFile = (dir) => path.join(dir, 'installed.json');
const fingerprint = (m) => createHash('sha256').update(JSON.stringify(m.files.map((f) => [f.to, f.sha256 || f.sha512]))).digest('hex');
/** Everything downloaded and checked? The marker is written last; sizes are looked at again so a cleaned-up folder is noticed. */
export function installed(dir, manifest) {
  if (!manifest) return false;
  try { if (JSON.parse(readFileSync(doneFile(dir), 'utf8')).fingerprint !== fingerprint(manifest)) return false; } catch { return false; }
  return manifest.files.every((f) => { const p = path.join(dir, f.to); return existsSync(p) && (f.sha512 || statSync(p).size === f.size); });
}

/** Files of a tar archive as [{name, data}] (ustar and pax long names are enough for npm packages). */
export function untar(buf) {
  const out = []; let long = null;
  for (let p = 0; p + 512 <= buf.length;) {
    const str = (a, n) => buf.toString('utf8', p + a, p + a + n).replace(/\0.*$/s, ''), size = parseInt(str(124, 12).trim() || '0', 8), type = str(156, 1);
    const name = long || (str(345, 155) ? `${str(345, 155)}/` : '') + str(0, 100), data = buf.subarray(p + 512, p + 512 + size);
    p += 512 + Math.ceil(size / 512) * 512; long = null;
    if (type === 'x') long = /\d+ path=([^\n]+)\n/.exec(data.toString('utf8'))?.[1] || null;
    else if ((type === '0' || type === '') && name) out.push({ name, data });
  }
  return out;
}
async function digest(file, algo, enc) { const h = createHash(algo); for await (const c of createReadStream(file)) h.update(c); return h.digest(enc); }

/** One file from one host, continuing `part` if it exists. Throws on any trouble; what arrived stays in `part`. */
async function pull(url, f, part, { fetch, signal, stallMs, onBytes }) {
  const have = existsSync(part) ? statSync(part).size : 0;
  if (have >= f.size) return;
  const ac = new AbortController(), stop = () => ac.abort(signal.reason);
  signal?.addEventListener('abort', stop, { once: true });
  let timer = setTimeout(() => ac.abort(new Error('stalled')), stallMs);
  try {
    const res = await fetch(url, { headers: have ? { Range: `bytes=${have}-` } : {}, signal: ac.signal, redirect: 'follow' });
    if (res.status !== 200 && res.status !== 206) throw new Error(`HTTP ${res.status}`);
    const resumed = res.status === 206; if (!resumed && have) onBytes(-have);
    const out = createWriteStream(part, { flags: resumed ? 'a' : 'w' }); let failed = null; out.on('error', (e) => { failed = e; });
    let got = resumed ? have : 0;
    try {
      for await (const c of res.body) {
        clearTimeout(timer); timer = setTimeout(() => ac.abort(new Error('stalled')), stallMs);
        if (failed) throw failed;
        got += c.length; if (got > f.size) throw Object.assign(new Error('too long'), { corrupt: true });
        if (!out.write(c)) await once(out, 'drain'); // rejects when the disk is full
        onBytes(c.length);
      }
    } finally { await new Promise((r) => { out.end(() => r()); if (failed) r(); }); }
    if (failed) throw failed;
    if (got < f.size) throw new Error('connection closed early');
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); }
}

/**
 * Download what is missing. onProgress({done, total, file}); done counts bytes. The host that answers first goes first; the others are fallbacks.
 * @returns the number of bytes downloaded in this run
 */
export async function download({ dir, manifest, onProgress = () => {}, signal, fetch = globalThis.fetch, stallMs = 20_000, rounds = 4, waitMs = 1500 }) {
  mkdirSync(dir, { recursive: true });
  const total = totalSize(manifest); let done = 0, fresh = 0;
  const partOf = (f) => path.join(dir, `${f.to.replace(/[^\w.-]+/g, '_')}.part`), ready = (f) => { const p = path.join(dir, f.to); return f.sha512 ? existsSync(path.join(p, '.ok')) && readFileSync(path.join(p, '.ok'), 'utf8') === f.sha512 : existsSync(p) && statSync(p).size === f.size; };
  const recount = (file = null) => { done = 0; for (const f of manifest.files) done += ready(f) ? f.size : existsSync(partOf(f)) ? Math.min(f.size, statSync(partOf(f)).size) : 0; onProgress({ done, total, file }); }; // the truth is on the disk
  recount();
  const best = new Map(); // group of hosts → preferred index
  const order = async (f) => {
    const key = f.urls.map((u) => new URL(u).host).join();
    if (!best.has(key)) best.set(key, await Promise.any(f.urls.map(async (u, i) => { const r = await fetch(u, { headers: { Range: 'bytes=0-0' }, signal: AbortSignal.any([AbortSignal.timeout(Math.min(stallMs, 12_000)), ...(signal ? [signal] : [])]) }); await r.body?.cancel(); if (!r.ok) throw new Error(`HTTP ${r.status}`); return i; })).catch(() => 0));
    const b = best.get(key); return [f.urls[b], ...f.urls.filter((_, i) => i !== b)];
  };
  for (const f of manifest.files) {
    if (ready(f)) continue;
    const part = partOf(f), target = path.join(dir, f.to), urls = await order(f); let last;
    attempts: for (let round = 0; ; round++) {
      if (round === rounds) throw Object.assign(new Error('download_failed'), { code: last?.code === 'ENOSPC' ? 'disk_full' : last?.corrupt ? 'bad_checksum' : 'download_failed', detail: `${f.to}: ${last?.message}` });
      for (const url of urls) {
        signal?.throwIfAborted();
        try {
          await pull(url, f, part, { fetch, signal, stallMs, onBytes: (n) => { done += n; if (n > 0) fresh += n; onProgress({ done, total, file: f.to }); } });
          const ok = f.sha512 ? await digest(part, 'sha512', 'base64') === f.sha512 : await digest(part, 'sha256', 'hex') === f.sha256;
          if (!ok) throw Object.assign(new Error('checksum mismatch'), { corrupt: true });
          break attempts;
        } catch (e) {
          signal?.throwIfAborted();
          last = e; if (e.code === 'ENOSPC') { round = rounds - 1; break; }
          if (e.corrupt) rmSync(part, { force: true });
          recount(f.to);
        }
      }
      if (round + 1 < rounds) await new Promise((r) => setTimeout(r, waitMs * 2 ** round));
    }
    if (f.sha512) {
      rmSync(target, { recursive: true, force: true });
      const keep = f.keep && new RegExp(f.keep);
      for (const { name, data } of untar(gunzipSync(readFileSync(part)))) {
        const rel = name.replace(/^[^/]+\//, ''); // npm packs everything under package/
        if (!rel || rel.split('/').includes('..') || (keep && !keep.test(rel))) continue;
        const p = path.join(target, rel); mkdirSync(path.dirname(p), { recursive: true }); writeFileSync(p, data);
      }
      writeFileSync(path.join(target, '.ok'), f.sha512); rmSync(part, { force: true });
    } else { mkdirSync(path.dirname(target), { recursive: true }); rmSync(target, { force: true }); renameSync(part, target); }
    recount(f.to);
  }
  writeFileSync(doneFile(dir), JSON.stringify({ fingerprint: fingerprint(manifest), at: new Date().toISOString() }));
  onProgress({ done: total, total, file: null });
  return fresh;
}
