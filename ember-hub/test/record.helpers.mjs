// A stand-in for the speech engine: a "sentence" every four seconds, two voices taking turns on the computer's channel. It reads nothing.
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

export const RATE = 16000;
export const tempDir = (n = 'ember-rec-') => mkdtempSync(path.join(os.tmpdir(), n));
export const SAID = ['The roof repair must be finished by June.', "Hi, I'm Laura, and I will ask the printer for a new offer.", 'We agreed to move the party to the garden.', 'The coffee contract with Zephyr ends in April.'];

export function stubEngine({ state = 'ready', delay = 0, fail = 0 } = {}) {
  const calls = { listen: [], voices: [] }; let now = state, left = fail, broken = false, done = 0;
  return {
    calls, onReady: null, set state(s) { now = s; }, failNext(n, start = false) { left = n; broken = start; },
    status: () => (now === 'downloading' ? { state: now, done: 120e6, total: 377e6, perSecond: 4.2e6 } : now === 'missing' ? { state: now, total: 377e6, done } : { state: now }),
    download() { now = 'downloading'; return this.status(); }, cancel() { now = 'missing'; done = 120e6; return this.status(); },
    async listen(job) {
      calls.listen.push(job); if (delay) await sleep(delay);
      if (left > 0) { left--; throw Object.assign(new Error('engine_stopped'), { start: broken }); }
      const S = 4 * RATE, segments = []; let next = job.from;
      for (let k = Math.ceil(job.from / S); (k + 1) * S <= job.to || (job.final && k * S < job.to); k++) {
        const text = job.channels === 2 && job.ch === 0 ? (k % 3 === 0 ? `My point number ${k} is about the budget.` : null) : SAID[k % SAID.length];
        const from = k * 4 + 0.3, to = Math.min(k * 4 + 3.6, job.to / RATE);
        if (text && to > from) segments.push({ from, to, words: text.split(' ').map((w, i) => [Math.round((from + i * 0.3) * 100) / 100, w]) });
        next = Math.min(job.to, (k + 1) * S);
      }
      return { segments, next: job.final ? job.to : next };
    },
    async voices(job) {
      calls.voices.push(job); if (delay) await sleep(delay);
      const n = Math.floor(job.to / 160) - (job.final ? 0 : 3000), masks = Buffer.alloc(Math.max(0, n));
      for (let i = 0; i < masks.length; i++) masks[i] = i % 400 < 25 || i % 400 > 370 ? 0 : 1 << (Math.floor(i / 400) % 2);
      return { from: 0, masks };
    },
    pids: () => [], close() {},
  };
}
/** `seconds` of a quiet tone, `channels` interleaved. */
export function tone(seconds, channels = 1, at = 0) {
  const n = Math.round(seconds * RATE), b = Buffer.alloc(n * 2 * channels);
  for (let i = 0; i < n; i++) for (let c = 0; c < channels; c++) b.writeInt16LE(Math.round(3000 * Math.sin((at + i) * (0.05 + c * 0.03))), (i * channels + c) * 2);
  return b;
}
export async function until(fn, ms = 8000) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('timeout waiting'); await sleep(25); } }
