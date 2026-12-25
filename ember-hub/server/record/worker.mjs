// ember-hub/record · child process that does the listening. Two of them run: 'asr' (words) and 'voices' (who speaks when).
// Separate processes because both bring their own onnxruntime.dll, because a crash here must not take the hub down, and because
// their memory goes back to the system when they stop. They read audio from the recording's file and send text back; they write nothing.
//   node worker.mjs asr|voices <speech dir> <threads>
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { wordsOf, cutLong } from './lines.mjs';
import { Diarizer } from './diarizer.mjs';
import { readAudio, loudness, gainFor, amplify, RATE } from './pcm.mjs';


function asr(dir, threads) {
  const so = createRequire(path.join(dir, 'engine', 'x.js'))('sherpa-onnx-node'), m = (f) => path.join(dir, 'asr', f);
  const rec = new so.OfflineRecognizer({ featConfig: { sampleRate: RATE, featureDim: 80 }, modelConfig: { transducer: { encoder: m('encoder.onnx'), decoder: m('decoder.onnx'), joiner: m('joiner.onnx') }, tokens: m('tokens.txt'), numThreads: threads, provider: 'cpu', debug: 0 } });
  const vad = new so.Vad({ sileroVad: { model: path.join(dir, 'vad', 'silero_vad.onnx'), threshold: 0.2, minSpeechDuration: 0.2, minSilenceDuration: 0.45, maxSpeechDuration: 18, windowSize: 512 }, sampleRate: RATE, numThreads: 1, provider: 'cpu', debug: 0 }, 60);
  /** Words in [from, to). `next` = where to go on later: the start of the sentence still being spoken, or the end. */
  return ({ file, channels, ch, from, to, final, loud: before = 0, cap = 40 }) => {
    const pcm = readAudio(file, channels, ch, from, to), found = [], pad = Math.round(0.2 * RATE);
    if (final && pcm.length < to - from) to = from + pcm.length;
    const now = loudness(pcm), loud = Math.max(now, before * 0.9);
    if (now < 0.0003) return { segments: [], next: to, loud: before }; // digital silence: a muted or absent channel
    amplify(pcm, gainFor(loud, cap));
    vad.reset(); let open = null;
    const take = () => { while (!vad.isEmpty()) { const s = vad.front(false); found.push([s.start, s.start + s.samples.length]); vad.pop(); } };
    for (let i = 0; i + 512 <= pcm.length; i += 512) { vad.acceptWaveform(pcm.subarray(i, i + 512)); if (vad.isDetected()) open ??= Math.max(0, i - 512 * 8); take(); if (!vad.isDetected()) open = null; }
    const during = open; if (final) { vad.flush(); take(); }
    const segments = [];
    for (const [a, b, first, last] of found.flatMap(([a, b]) => cutLong(pcm, a, Math.min(b, pcm.length)).map(([x, y], i, l) => [x, y, i === 0, i === l.length - 1]))) {
      const s = first ? Math.max(0, a - pad) : a, e = last ? Math.min(pcm.length, b + pad) : b, st = rec.createStream(); st.acceptWaveform({ samples: pcm.slice(s, e), sampleRate: RATE }); rec.decode(st);
      const r = rec.getResult(st), words = wordsOf(r.tokens, r.timestamps, (from + s) / RATE);
      if (words.length) segments.push({ from: +((from + a) / RATE).toFixed(2), to: +((from + b) / RATE).toFixed(2), words });
    }
    const end = found.length ? found.at(-1)[1] : 0;
    return { segments, loud, next: final ? to : from + (during !== null ? Math.max(end, during) : Math.max(end, pcm.length - RATE)) };
  };
}
async function voices(dir, threads) {
  const ort = createRequire(path.join(dir, 'engine', 'x.js'))('onnxruntime-node'), v = (f) => path.join(dir, 'voices', f);
  const base = await Diarizer.open(ort, { model: v('model.onnx'), frontend: v('frontend.onnx'), constants: v('constants.npz') }, { threads });
  // a gentler level than for the words: at full level the model now and then hears one person as two
  let cur = null; // one recording at a time; a new process, or another recording, starts from the beginning (a minute per hour of audio)
  return async ({ rec, file, channels, ch, to, final, loud = 0, cap = 40 }) => {
    const key = `${rec}/${ch}`; if (cur?.key !== key || cur.pos > to) cur = { key, pos: 0, out: 0, d: base.fresh() };
    const from = cur.out, parts = [];
    while (cur.pos < to) { const end = Math.min(to, cur.pos + 30 * RATE), a = readAudio(file, channels, ch, cur.pos, end); if (!a.length) break; parts.push(await cur.d.push(loud ? amplify(a, gainFor(loud, cap, 0.15)) : a)); cur.pos += a.length; }
    if (final) parts.push(await cur.d.finish());
    const masks = Buffer.concat(parts); cur.out += masks.length; if (final) cur = null;
    return { from, masks };
  };
}

if (process.send && process.argv[2]) {
  const [, , kind, dir, threads] = process.argv;
  try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* */ } // the call itself comes first
  process.on('disconnect', () => process.exit(0));
  let run; try { run = await (kind === 'asr' ? asr : voices)(dir, Number(threads) || 2); process.send({ ready: true }); } catch (e) { process.send({ ready: false, error: String(e?.message || e).slice(0, 300) }); process.exit(1); }
  let line = Promise.resolve();
  process.on('message', ({ id, job }) => { line = line.then(async () => { try { process.send({ id, ok: await run(job) }); } catch (e) { process.send({ id, error: e?.code || 'engine_failed' }); } }); });
}
