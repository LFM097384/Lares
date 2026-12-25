#!/usr/bin/env node
// Speech bench · error rate and speed of offline recognisers on real speech (sets.mjs). One process per model, so memory is its own.
//   node ember-hub/tool/speech-bench/asr.mjs [--per 150] [--threads 4] [--only sense-voice,parakeet] [--wrong en-far]
// Everything it needs is under .data/hub-record-bench: engine/ (npm i sherpa-onnx-node), models/, audio/.
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as R from './refs.mjs';
import { BENCH, utteranceSets, samplesOf } from './sets.mjs';

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : process.argv[i + 1]; };
const threads = Number(arg('threads', 4)), per = Number(arg('per', 150));
export const MODELS = {
  'sense-voice': ['sense-voice-zh-en-ja-ko-yue-int8-2024-07-17', (d) => ({ senseVoice: { model: d('model.int8.onnx'), useInverseTextNormalization: 1, language: 'auto' }, tokens: d('tokens.txt') })],
  'sense-voice-nano': ['sense-voice-funasr-nano-int8-2025-12-17', (d) => ({ senseVoice: { model: d('model.int8.onnx'), useInverseTextNormalization: 1, language: 'auto' }, tokens: d('tokens.txt') })],
  paraformer: ['paraformer-zh-int8-2025-10-07', (d) => ({ paraformer: { model: d('model.int8.onnx') }, tokens: d('tokens.txt') })],
  'x-asr': ['x-asr-zipformer-transducer-zh-en-punct-int8-2026-06-03', (d) => ({ transducer: { encoder: d('encoder-epoch-99-avg-1.int8.onnx'), decoder: d('decoder-epoch-99-avg-1.onnx'), joiner: d('joiner-epoch-99-avg-1.int8.onnx') }, tokens: d('tokens.txt') })],
  // the files the hub downloads (Hugging Face; same model, exported again)
  'x-asr-hub': ['../../speech/asr', (d) => ({ transducer: { encoder: d('encoder.onnx'), decoder: d('decoder.onnx'), joiner: d('joiner.onnx') }, tokens: d('tokens.txt') })],
  'firered2-ctc': ['fire-red-asr2-ctc-zh_en-int8-2026-02-25', (d) => ({ fireRedAsrCtc: { model: d('model.int8.onnx') }, tokens: d('tokens.txt') })],
  firered2: ['fire-red-asr2-zh_en-int8-2026-02-26', (d) => ({ fireRedAsr: { encoder: d('encoder.int8.onnx'), decoder: d('decoder.int8.onnx') }, tokens: d('tokens.txt') })],
  'funasr-nano': ['funasr-nano-int8-2025-12-30', (d) => ({ funasrNano: { encoderAdaptor: d('encoder_adaptor.int8.onnx'), llm: d('llm.int8.onnx'), embedding: d('embedding.int8.onnx'), tokenizer: d('Qwen3-0.6B') }, tokens: '' })],
  parakeet: ['nemo-parakeet-tdt-0.6b-v3-int8', (d) => ({ transducer: { encoder: d('encoder.int8.onnx'), decoder: d('decoder.int8.onnx'), joiner: d('joiner.int8.onnx') }, tokens: d('tokens.txt'), modelType: 'nemo_transducer' })],
  'parakeet-ultra': ['nemo-parakeet-tdt-0.6b-ultra-int8', (d) => ({ transducer: { encoder: d('encoder.int8.onnx'), decoder: d('decoder.int8.onnx'), joiner: d('joiner.int8.onnx') }, tokens: d('tokens.txt'), modelType: 'nemo_transducer' })],
  'cohere-nano': ['cohere-transcribe-2.0-nano-int8', (d, lang) => ({ cohereTranscribe: { encoder: d('cohere-encoder.int8.onnx'), decoder: d('cohere-decoder.int8.onnx'), language: lang, usePunct: 1, useItn: 1 }, tokens: d('tokens.txt') })],
  'whisper-turbo': ['whisper-turbo', (d, lang) => ({ whisper: { encoder: d('turbo-encoder.int8.onnx'), decoder: d('turbo-decoder.int8.onnx'), language: lang, task: 'transcribe', tailPaddings: -1 }, tokens: d('turbo-tokens.txt') })],
};
const dirOf = (k) => (MODELS[k][0].startsWith('..') ? path.join(BENCH, 'speech', 'asr') : path.join(BENCH, 'models', `sherpa-onnx-${MODELS[k][0]}`));
export const ready = (k) => existsSync(path.join(dirOf(k), '.ok'));
export function recognizer(k, lang = '', n = threads) {
  const so = createRequire(path.join(BENCH, 'engine', 'x.js'))('sherpa-onnx-node'), dir = dirOf(k);
  const cfg = MODELS[k][1]((f) => path.join(dir, f), lang);
  return new so.OfflineRecognizer({ featConfig: { sampleRate: 16000, featureDim: 80 }, modelConfig: { numThreads: n, provider: 'cpu', debug: 0, ...cfg } });
}
export function recognise(rec, samples) { const s = rec.createStream(); s.acceptWaveform({ samples, sampleRate: 16000 }); rec.decode(s); return rec.getResult(s); }

if (process.argv.includes('--child')) {
  const k = arg('child'), sets = utteranceSets({ perSet: per }), out = {};
  let rec = null, had = null, seconds = 0, spent = 0;
  for (const [name, us] of Object.entries(sets)) {
    const needs = /cohere|whisper/.test(k) ? (name.startsWith('en') ? 'en' : 'zh') : '';
    if (!rec || had !== needs) { rec = recognizer(k, needs); had = needs; recognise(rec, new Float32Array(16000)); }
    let n = 0, e = 0, d = 0, ins = 0; const samples = [];
    for (const u of us) {
      const s = samplesOf(u), t0 = performance.now(), r = recognise(rec, s); spent += (performance.now() - t0) / 1000; seconds += s.length / 16000;
      const a = R.align(R.tokens(u.text), R.tokens(r.text)); n += a.n; e += a.errors; d += a.del; ins += a.ins;
      if (arg('wrong') === name && a.errors && samples.length < 25) samples.push(`REF ${u.text}\nHYP ${r.text}`);
    }
    out[name] = { utts: us.length, rate: +(100 * e / n).toFixed(1), del: +(100 * d / n).toFixed(1), ins: +(100 * ins / n).toFixed(1) };
    if (samples.length) console.error(samples.join('\n'));
  }
  console.log(JSON.stringify({ sets: out, rtf: +(spent / seconds).toFixed(4), rssMB: Math.round(process.memoryUsage().rss / 2 ** 20) }));
} else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const only = arg('only')?.split(',');
  for (const k of Object.keys(MODELS)) {
    if (only && !only.includes(k)) continue;
    if (!ready(k)) { console.log(k.padEnd(18), 'not downloaded'); continue; }
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--child', k, '--per', String(per), '--threads', String(threads), ...(arg('wrong') ? ['--wrong', arg('wrong')] : [])], { encoding: 'utf8', maxBuffer: 1e8 });
    if (arg('wrong')) console.log(r.stderr);
    let o; try { o = JSON.parse(r.stdout.trim().split('\n').at(-1)); } catch { console.log(k, 'FAILED', r.stderr.slice(-600), readdirSync(dirOf(k)).join(' ')); continue; }
    console.log(k.padEnd(18), Object.entries(o.sets).map(([n, s]) => `${n} ${s.rate}% (del ${s.del} ins ${s.ins}, n=${s.utts})`).join('  '), ` rtf ${o.rtf}  rss ${o.rssMB} MB`);
  }
}
