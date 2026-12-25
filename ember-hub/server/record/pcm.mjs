// ember-hub/record · reading the audio of a recording: 16 kHz, 16-bit, channels interleaved.
import { openSync, readSync, closeSync } from 'node:fs';

export const RATE = 16000;
/** Samples [from, to) of one channel. */
export function readAudio(file, channels, ch, from, to) {
  const buf = Buffer.alloc(Math.max(0, to - from) * 2 * channels), fd = openSync(file, 'r'); let got = 0;
  try { while (got < buf.length) { const n = readSync(fd, buf, got, buf.length - got, from * 2 * channels + got); if (!n) break; got += n; } } finally { closeSync(fd); }
  const n = Math.floor(got / 2 / channels), out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = buf.readInt16LE((i * channels + ch) * 2) / 32768;
  return out;
}

/** How loud the loud moments are (99.5th percentile of the samples): speech counts, a single knock on the table does not. */
export function loudness(pcm) {
  const a = new Float32Array(Math.ceil(pcm.length / 40)); for (let i = 0; i < a.length; i++) a[i] = Math.abs(pcm[i * 40]);
  return a.sort()[Math.floor(a.length * 0.995)] || 0;
}
/**
 * Far-away voices reach a table microphone thirty times weaker than a headset, and the speech detector then misses nine words in ten
 * (measured on AliMeeting). So everything is brought to one level first. `loud` is the loudness heard so far, slowly forgotten.
 */
export const gainFor = (loud, cap, target = 0.5) => Math.max(0.5, Math.min(cap, target / Math.max(loud, 1e-6)));
export function amplify(pcm, gain) { for (let i = 0; i < pcm.length; i++) pcm[i] = Math.max(-1, Math.min(1, pcm[i] * gain)); return pcm; }
