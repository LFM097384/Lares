// ember-hub/record · who speaks when: NVIDIA Nemotron-3-Diarization (up to eight voices, no clustering), run chunk by chunk.
// The driver (window plan, speaker cache, frame selection) is a JavaScript port of sherpa-onnx/csrc/nemotron-diarization.cc
// (k2-fsa/sherpa-onnx, Apache-2.0), 30.4 s profile only; no released sherpa-onnx package for Node contains it yet.
// Audio in, one byte per 10 ms out: bit i set = voice i is speaking. Several bits = people talking over each other.
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
const SPEAKERS = 8, HIDDEN = 512, FACTOR = 8, HOP = 160, FFT = 512, WIN = 400;
const CHUNK = 340, LOOKAHEAD = 40, CACHE = 264, FIFO = 40, UPDATE = 300; // in 80 ms frames
const HISTORY = (Math.floor(FFT / 2 / HOP) + 1) * HOP;
const WINDOW_FRAMES = (CHUNK + LOOKAHEAD) * FACTOR, COMMIT_FRAMES = CHUNK * FACTOR;
const WINDOW_SAMPLES = (WINDOW_FRAMES - 1) * HOP + WIN / 2;
export const FRAME = HOP; // samples per output byte (10 ms at 16 kHz)
export const VOICES = SPEAKERS;

/** One float32 array out of a NumPy .npz (a zip of .npy files). */
export function npzFloats(zip, name) {
  const end = zip.lastIndexOf('PK\x05\x06', undefined, 'latin1');
  for (let at = zip.readUInt32LE(end + 16), left = zip.readUInt16LE(end + 10); left--;) {
    const n = zip.readUInt16LE(at + 28), entry = zip.toString('latin1', at + 46, at + 46 + n), local = zip.readUInt32LE(at + 42);
    if (entry === name) {
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28), raw = zip.subarray(start, start + zip.readUInt32LE(at + 20));
      const npy = zip.readUInt16LE(at + 10) ? inflateRawSync(raw) : raw, head = npy[6] >= 2 ? 12 + npy.readUInt32LE(8) : 10 + npy.readUInt16LE(8);
      if (!npy.toString('latin1', 10, head).includes("'<f4'")) throw new Error('unexpected number format');
      return new Float32Array(Uint8Array.prototype.slice.call(npy, head).buffer);
    }
    at += 46 + n + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  throw new Error(`${name} not found`);
}

/** Pre-emphasised, zero-padded samples the model's own frontend expects. */
export function prepareWindow(samples, firstFrame, frames) {
  const start = firstFrame * HOP - FFT / 2, out = new Float32Array((frames - 1) * HOP + FFT), end = Math.min(samples.length, start + out.length);
  for (let i = Math.max(0, start); i < end; i++) out[i - start] = samples[i] - Math.fround(Math.fround(0.97) * (i ? samples[i - 1] : 0));
  return out;
}

/** Which frames stay in the speaker cache: the clearest ones of each voice, plus one silent anchor per voice. probs: [Float32Array(8)] */
export function selectFrames(probs) {
  const count = probs.length, stride = count + 1, scores = new Float32Array(SPEAKERS * stride).fill(-Infinity), boost = Math.fround(Math.log(2)), budget = Math.floor(CACHE / SPEAKERS) - 1;
  for (let f = 0; f < count; f++) {
    const c = new Float32Array(SPEAKERS); let sum = 0;
    for (let s = 0; s < SPEAKERS; s++) { c[s] = Math.log(Math.max(0.25, 1 - probs[f][s])); sum = Math.fround(sum + c[s]); }
    for (let s = 0; s < SPEAKERS; s++) if (probs[f][s] > 0.5) scores[s * stride + f] = Math.log(probs[f][s]) - c[s] + sum + boost;
  }
  const higher = (a, b) => (scores[a] === scores[b] ? a - b : scores[b] > scores[a] ? 1 : -1);
  for (let s = 0; s < SPEAKERS; s++) {
    const base = s * stride; let positive = 0;
    for (let f = 0; f < count; f++) if (scores[base + f] > 0) positive++;
    for (let f = 0; f < count; f++) {
      if (positive >= Math.floor(budget / 2) && scores[base + f] <= 0) scores[base + f] = -Infinity;
      else if (f >= CACHE) scores[base + f] += 0.05;
    }
    const order = Array.from({ length: count }, (_, i) => base + i).sort(higher), weak = Math.min(count, Math.floor(budget * 3 / 2));
    for (let r = 0; r < weak; r++) scores[order[r]] += (r < Math.floor(budget * 3 / 4) ? 3 : 1) * boost;
    scores[base + count] = Infinity;
  }
  const none = scores.length, keep = Array.from({ length: none }, (_, i) => i).sort(higher).slice(0, CACHE).map((i) => (scores[i] === -Infinity ? none : i));
  while (keep.length < CACHE) keep.push(none);
  return keep.sort((a, b) => a - b).map((i) => (i === none ? count : i % stride));
}

class SpeakerCache {
  constructor() { this.cached = 0; this.saved = []; this.context = new Float32Array(0); }
  get size() { return this.context.length / HIDDEN; }
  update(embeds, logits, silence) {
    const end = this.size + CHUNK, fifo = end - this.cached;
    if (fifo <= FIFO) { this.context = embeds.slice(0, end * HIDDEN); return; }
    const candidates = this.cached + Math.min(fifo, Math.max(UPDATE, fifo - FIFO));
    if (candidates <= CACHE) { this.context = embeds.slice(0, end * HIDDEN); this.cached = candidates; return; }
    const probs = this.saved.map((p) => p.slice());
    for (let f = probs.length; f < candidates; f++) {
      const p = new Float32Array(SPEAKERS);
      for (let sub = 0; sub < FACTOR; sub++) for (let s = 0; s < SPEAKERS; s++) p[s] += 1 / (1 + Math.exp(-logits[(f * FACTOR + sub) * SPEAKERS + s])) / FACTOR;
      probs.push(p);
    }
    const picked = selectFrames(probs), rest = end - candidates, next = new Float32Array((CACHE + rest) * HIDDEN);
    this.saved = picked.map((f) => (f === candidates ? new Float32Array(SPEAKERS) : probs[f]));
    picked.forEach((f, slot) => next.set(f === candidates ? silence : embeds.subarray(f * HIDDEN, (f + 1) * HIDDEN), slot * HIDDEN));
    next.set(embeds.subarray(candidates * HIDDEN, end * HIDDEN), CACHE * HIDDEN);
    this.cached = CACHE; this.context = next;
  }
}

/** One recording. push(samples) and finish() return the masks that became final (they trail the audio by at most ~30 s). */
export class Diarizer {
  /** nets: {frontend, model, silence}. The frontend turns pre-emphasised samples into log-mel frames. */
  constructor(ort, nets, { threshold = 0.5 } = {}) { this.ort = ort; this.nets = nets; this.cut = Math.log(threshold / (1 - threshold)); this.cache = new SpeakerCache(); this.audio = new Float32Array(0); this.offset = 0; this.done = false; }
  /** files: {model, frontend, constants} (paths) of joosthel/Nemotron-3-Diarization-ONNX. */
  static async open(ort, files, { threads = 2 } = {}) {
    const load = (f, n) => ort.InferenceSession.create(f, { intraOpNumThreads: n, interOpNumThreads: 1, graphOptimizationLevel: 'all', logSeverityLevel: 3 });
    const silence = npzFloats(readFileSync(files.constants), 'silence_embeds.npy');
    if (silence.length !== HIDDEN) throw new Error('unexpected diarisation constants');
    return new Diarizer(ort, { model: await load(files.model, threads), frontend: await load(files.frontend, 1), silence });
  }
  fresh() { return new Diarizer(this.ort, this.nets); }
  async push(samples) {
    const a = new Float32Array(this.audio.length + samples.length); a.set(this.audio); a.set(samples, this.audio.length); this.audio = a;
    return this.#drain();
  }
  async finish() { this.done = true; return this.#drain(); }
  async #drain() {
    const out = [];
    while (this.audio.length - this.offset >= (this.done ? 1 : WINDOW_SAMPLES)) {
      const available = Math.min(this.audio.length - this.offset, WINDOW_SAMPLES), valid = Math.floor(available / HOP);
      const commit = Math.min(COMMIT_FRAMES, valid);
      if (commit > 0) {
        const history = Math.min(this.offset, HISTORY), frames = Math.min(WINDOW_FRAMES, valid + 1);
        const window = prepareWindow(this.audio.subarray(this.offset - history, this.offset + available), history / HOP, frames);
        out.push(await this.#run(window, frames, valid, commit));
        this.offset += commit * HOP;
      }
      if (this.done && this.audio.length - this.offset < HOP) { if (this.audio.length > this.offset) out.push(Buffer.alloc(1)); this.offset = this.audio.length; break; }
      if (this.offset > HISTORY) { this.audio = this.audio.slice(this.offset - HISTORY); this.offset = HISTORY; }
    }
    return Buffer.concat(out);
  }
  async #run(window, frames, valid, commit) {
    const { Tensor } = this.ort, context = this.cache.size, int = (n) => new Tensor('int64', BigInt64Array.of(BigInt(n)), []);
    const mel = Object.values(await this.nets.frontend.run({ preemphasized: new Tensor('float32', window, [1, window.length]) }))[0];
    if (mel.dims[1] !== frames) throw new Error('unexpected diarisation frontend');
    if (frames > valid) mel.data.fill(0, valid * mel.dims[2]); // the frame past the end of the recording is masked
    const r = await this.nets.model.run({ chunk_mel: mel, chunk_mel_length: int(valid), context_embeds: new Tensor('float32', this.cache.context, [1, context, HIDDEN]), context_length: int(context) });
    const logits = r.logits.data, embeds = r.embeds.data, masks = Buffer.alloc(commit), base = context * FACTOR * SPEAKERS;
    if (logits.length !== (context + Math.ceil(frames / FACTOR)) * FACTOR * SPEAKERS) throw new Error('unexpected diarisation output');
    for (let f = 0; f < commit; f++) for (let s = 0; s < SPEAKERS; s++) if (logits[base + f * SPEAKERS + s] > this.cut) masks[f] |= 1 << s;
    if (valid > commit) this.cache.update(embeds, logits, this.nets.silence);
    return masks;
  }
}
