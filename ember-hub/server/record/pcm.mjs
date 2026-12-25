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
