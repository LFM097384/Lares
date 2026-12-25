#!/usr/bin/env node
// Ember Seal · evaluation runner (Node only, real DeepSeek calls, costs money). See README.md.
//   node ember/seal/eval/run.mjs --set dev|held|demo|real-dev|real-held|<name,name> [--runs 3] [--root <checkout>] [--out .tmp-win/eval/x] [--conc 4]
// Writes one JSON per run (never commit them) and one readable .txt for the human judge. It does not judge accuracy: it
// only counts blocks, flags, seconds, tokens, and searches the public layer for names and for the `secret` patterns.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { GOLD } from './gold.mjs';
import { DATA, REAL } from './real.mjs';
import { readDeepSeekEnv } from '../env.mjs';
import { createDeepSeekLLM } from '../../core/gate/llm.mjs';
import { parseTranscript } from '../transcript.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SETS = { dev: ['dev/research-group.en', 'dev/parents-association.zh', 'dev/policy-roundtable.zh', 'demo/kl-weekly'],
  held: ['held/startup-planning.en', 'held/user-interview.en', 'held/editorial-meeting.zh'], demo: ['demo/kl-weekly'],
  'real-dev': REAL.dev.map((n) => `real/${n}`), 'real-held': REAL.held.map((n) => `real/${n}`) };
export const linesOf = (name) => parseTranscript(readFileSync(name.startsWith('real/') ? join(DATA, 'prepared', `${name.slice(5)}.txt`) : name.startsWith('demo/') ? join(HERE, '..', `${name}.txt`) : join(HERE, `${name}.txt`), 'utf8'));

/** Names and secrets found in what an outsider can read. */
export function publicLeaks(name, blocks, speakers) {
  const pub = blocks.map((b) => `${b.topic}. ${b.pub}`).join('\n');
  const parts = [...new Set(speakers.flatMap((s) => (/[\u4e00-\u9fff]/.test(s) ? [s, s.slice(1)] : [s, ...s.split(' ')])))];
  return [...parts.filter((p) => (/[\u4e00-\u9fff]/.test(p) ? pub.includes(p) : new RegExp(`\\b${p}\\b`).test(pub))).map((p) => `name: ${p}`),
    ...(GOLD[name]?.secret || []).flatMap((re) => { const m = pub.match(re); return m ? [`secret: ${m[0]}`] : []; })];
}

async function main() {
  const o = {};
  for (let i = 2; i < process.argv.length; i += 2) o[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
  const names = SETS[o.set] || String(o.set || '').split(',').filter((n) => GOLD[n] || n.startsWith('real/'));
  if (!names.length) throw new Error('--set dev|held|demo|<name>');
  const root = o.root || join(HERE, '..', '..', '..'), out = o.out || join(HERE, '..', '..', '..', '.tmp-win', 'eval', 'run');
  mkdirSync(out, { recursive: true });
  const { processTranscript } = await import(pathToFileURL(join(root, 'ember/seal/from-transcript.mjs')));
  const { buildReview } = await import(pathToFileURL(join(root, 'ember/seal/review.mjs')));
  const env = readDeepSeekEnv();
  if (!env) throw new Error('no DeepSeek env');
  const balance = async () => { try { const r = await fetch(`${env.baseUrl.replace(/\/+$/, '')}/user/balance`, { headers: { Authorization: `Bearer ${env.key}` } }); return Number((await r.json()).balance_infos?.[0]?.total_balance); } catch { return NaN; } };
  const jobs = [];
  for (let r = 1; r <= Number(o.runs || 1); r++) for (const n of names) jobs.push({ n, r });
  const before = await balance();
  const rows = [];
  const work = async () => {
    for (let j; (j = jobs.shift());) {
      const base = createDeepSeekLLM({ ...env, retries: 2, timeoutMs: 180_000 });
      const use = { calls: 0, in: 0, hit: 0, out: 0 }, log = [];
      const speakers = [...new Set(linesOf(j.n).map((l) => l.speaker))];
      const llm = { ...base, async chat(m, x) {
        const t = Date.now();
        const sent = m.map((y) => y.content).join('\n');
        for (const s of speakers) if (sent.includes(s)) use.named = true;
        const res = await base.chat(m, x); use.calls++; use.in += res.usage?.prompt_tokens || 0; use.hit += res.usage?.prompt_cache_hit_tokens || 0; use.out += res.usage?.completion_tokens || 0;
        log.push({ ms: Date.now() - t, sys: m[0].content.slice(0, 60), user: m.at(-1).content, text: res.text }); return res; } };
      const t0 = Date.now();
      try {
        const { source } = await processTranscript({ lines: linesOf(j.n), title: 'Evaluation', date: '2026-12-15', llm, organiserKey: speakers[0], review: true });
        const sec = (Date.now() - t0) / 1000, rev = buildReview(source);
        const blocks = rev.blocks.map((b) => {
          const pub = b.text.replace(/⟦b\d+\.m?\d+⟧/g, '▇');
          return { id: b.id, topic: b.topic, kind: b.kind, pub, full: b.seals.reduce((t, s) => t.replace(`⟦${s.id}⟧`, `⟦${s.plaintext}⟧`), b.text), flags: b.flags, evidence: b.evidence.map((e) => e.text) };
        });
        const shown = blocks.filter((b) => b.pub.replace(/[\p{P}\s▇]/gu, ''));
        const leaks = publicLeaks(j.n, blocks, speakers);
        const row = { name: j.n, run: j.r, sec: Math.round(sec * 10) / 10, blocks: blocks.length, public: shown.length, flagged: shown.filter((b) => b.flags.some((f) => f.severity !== 'low')).length, leaks, ...use };
        rows.push(row);
        const f = join(out, `${basename(j.n)}.${j.r}`);
        writeFileSync(`${f}.json`, JSON.stringify({ row, blocks, source, log }, null, 1));
        writeFileSync(`${f}.txt`, blocks.map((b) => `${b.id} [${b.kind}] ${b.topic} | ${b.full}${b.flags.filter((x) => x.severity !== 'low').map((x) => ` {${x.code}}`).join('')}`).join('\n'));
        console.log(JSON.stringify(row));
      } catch (e) { console.log(`${j.n} run ${j.r} FAILED: ${e.message}`); }
    }
  };
  await Promise.all(Array.from({ length: Number(o.conc || 4) }, work));
  await new Promise((r) => setTimeout(r, 5000));
  console.log(`balance ${before} → ${await balance()} CNY`);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch((e) => { console.error(e.message); process.exitCode = 1; });
