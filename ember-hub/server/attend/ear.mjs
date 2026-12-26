// ember-hub/attend · hears one stream of a meeting and turns it into words while the meeting goes on, with the speech engine of the recorder.
// The engine reads files, so the sound passes through one: every stretch is overwritten with zeros as soon as it has been read, and the file
// is deleted at the end. Nothing of the sound is left when the meeting is over.
//   push(pcm, t)   t = the meeting's clock in seconds when this piece ended        close() → waits for the last words
//   lines()        [{ voice, from, to, text }]    voice: null, or the voice's own mark when `voices` is on
import path from 'node:path';
import { openSync, writeSync, closeSync, rmSync } from 'node:fs';
import { buildLines } from '../record/lines.mjs';
import { RATE } from '../record/pcm.mjs';

const STEP = 8 * RATE, LONG = 60 * RATE, VOICES = 34 * RATE, CAP = 20;

export class Ear {
  constructor({ engine, dir, key, voices = false, onWords = () => {}, log = () => {}, step = STEP }) {
    Object.assign(this, { engine, dir, key, voices, onWords, log, step });
    this.marks = []; this.epochs = []; this.n = 0; this.missed = 0; this.fails = 0; this.busy = null; this.closing = false; this.dead = false;
    this.#open();
  }
  // an epoch: a stretch in which one run of the diariser knows the voices. If its process ends, the voices have to be learnt again.
  #open() { const e = { k: this.epochs.length, base: this.n, at: this.n, wiped: this.n, segments: [], masks: Buffer.alloc(0), loud: 0, peaks: [], tried: this.n, stuck: 0 }; e.file = path.join(this.dir, `${this.key}-${e.k}.pcm`); e.fd = openSync(e.file, 'w+'); this.epochs.push(e); return e; }
  get e() { return this.epochs.at(-1); }
  /** The meeting's clock at a sample. */
  timeOf(s) { let m = this.marks[0]; for (const x of this.marks) if (x.s <= s) m = x; else break; return m ? m.t + (s - m.s) / RATE : 0; }

  push(pcm, t) {
    if (this.closing || !pcm.length) return;
    const began = t - pcm.length / RATE;
    if (!this.marks.length || Math.abs(began - this.timeOf(this.n)) > 1.5) this.marks.push({ s: this.n, t: began }); // the start, a pause, or somebody back after a while
    const e = this.e, b = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    let done = 0; while (done < b.length) done += writeSync(e.fd, b, done, b.length - done, (this.n - e.base) * 2 + done);
    let peak = 0; for (let i = 0; i < pcm.length; i += 8) peak = Math.max(peak, Math.abs(pcm[i]));
    for (let s = Math.floor((this.n - e.base) / RATE); s <= Math.floor((this.n - e.base + pcm.length - 1) / RATE); s++) e.peaks[s] = Math.max(e.peaks[s] || 0, peak);
    this.n += pcm.length;
    if (this.#due(e)) this.#pump();
  }
  /** Enough new sound since the last look? (A long sentence can make a look come back with nothing.) */
  #due(e) { return this.n - e.at >= this.step && (e.tried <= e.at || this.n - e.tried >= this.step / 2); }
  #pump() {
    if (this.busy || this.dead || (!this.closing && this.engine.status().state !== 'ready')) return;
    this.busy = this.#work().catch((err) => { this.fails++; this.log(`listening failed (${err?.code || err?.message}), ${this.fails}`); if (!this.closing) setTimeout(() => this.#pump(), 700 * this.fails).unref?.(); }).finally(() => { this.busy = null; });
  }
  async #words(e, end, last) {
    while (e.at < end && (last || end - e.at >= this.step)) {
      e.tried = end;
      const from = e.at, to = Math.min(end, from + LONG);
      if (!e.peaks.slice(Math.floor((from - e.base) / RATE), Math.ceil((to - e.base) / RATE)).some((x) => x >= 12)) { e.at = to; continue; } // a muted person: nothing to recognise
      let r;
      try { r = await this.engine.listen({ file: e.file, channels: 1, ch: 0, from: from - e.base, to: to - e.base, final: last && to === end, loud: e.loud, cap: CAP }); }
      catch (err) { if (++e.stuck > 2) { e.stuck = 0; e.at = to; this.missed += (to - from) / RATE; this.log(`${(to - from) / RATE} s could not be read`); continue; } throw err; }
      e.stuck = 0; this.fails = 0; e.loud = r.loud ?? e.loud;
      e.segments.push(...r.segments);
      if (r.segments.length) this.onWords(this.#lines(e, r.segments, {}));
      e.at = last && to === end ? end : Math.max(from, r.next + e.base);
      if (e.at === from) { if (to - from < LONG) break; e.at = to; }
    }
  }
  async #work() {
    for (;;) {
      const e = this.e, last = this.closing, end = this.n;
      await this.#words(e, end, last);
      let heard = end;
      if (this.voices) {
        const done = e.masks.length * 160; heard = e.base + (e.read ?? 0);
        if (last ? !e.whole : end - e.base - done >= VOICES && end - heard >= RATE * 20) {
          let r = null;
          try { r = await this.engine.voices({ rec: `${this.dir}/${this.key}-${e.k}`, file: e.file, channels: 1, ch: 0, to: end - e.base, final: last, loud: e.loud, cap: CAP }); } catch (err) { this.log(`telling voices apart failed (${err?.message})`); }
          if (!r || r.from !== e.masks.length) { // the process that knew the voices is gone, and what it had read is wiped: begin again from here
            await this.#words(e, end, true); this.#wipe(e); if (!last) this.#open(); else e.whole = true; continue;
          }
          e.masks = Buffer.concat([e.masks, r.masks]); e.read = end - e.base; heard = end; if (last) e.whole = true;
        }
      }
      this.#zero(e, Math.min(e.at, heard));
      if (this.closing ? last && this.n === end : !this.#due(this.e)) return;
    }
  }
  #zero(e, to) { while (e.fd !== null && e.wiped < to) { const n = Math.min(to - e.wiped, RATE * 60); writeSync(e.fd, Buffer.alloc(n * 2), 0, n * 2, (e.wiped - e.base) * 2); e.wiped += n; } }
  #wipe(e) { if (e.fd === null) return; try { this.#zero(e, this.n); } catch { /* deleted next */ } closeSync(e.fd); e.fd = null; try { rmSync(e.file, { force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* zeros only */ } }
  /** While nobody is being listened to: the diariser would be put away after a while, and with it what it knows about the voices. */
  async stayAwake() { if (this.voices && this.e.read && !this.busy) await this.engine.voices({ rec: `${this.dir}/${this.key}-${this.e.k}`, file: this.e.file, channels: 1, ch: 0, to: this.e.read, final: false, loud: this.e.loud, cap: CAP }).catch(() => {}); }
  async close() {
    this.closing = true;
    if (this.n && this.engine.status().state === 'ready') for (let i = 0; i < 6; i++) { if (this.busy) await this.busy; const before = this.fails; this.#pump(); if (this.busy) await this.busy; if (this.fails === before && this.e.at >= this.n) break; }
    this.missed += Math.max(0, this.n - this.e.at) / RATE;
    this.stop();
  }
  stop() { this.closing = this.dead = true; for (const e of this.epochs) this.#wipe(e); }
  #lines(e, segments, masks) {
    // each stretch without a gap on its own: words before and after a pause are never one line
    const out = [];
    this.marks.forEach((m, i) => {
      const a = (m.s - e.base) / RATE, b = i + 1 < this.marks.length ? (this.marks[i + 1].s - e.base) / RATE : Infinity;
      const here = segments.filter((s) => s.from >= a - 0.01 && s.from < b).map((s) => ({ ch: 'mic', ...s })); if (!here.length) return;
      for (const l of buildLines({ segments: here, masks, mode: 'room' })) { const t = this.timeOf(Math.round(l.from * RATE) + e.base); out.push({ voice: /^v\d/.test(l.voice) ? `${this.key}.${e.k}.${l.voice}` : null, from: t, to: t + l.to - l.from, text: l.text }); }
    });
    return out;
  }
  lines() { return this.epochs.flatMap((e) => this.#lines(e, e.segments, this.voices && e.masks.length ? { mic: e.masks } : {})); }
}
