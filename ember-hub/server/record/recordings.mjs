// ember-hub/record · one folder per recording under <data>/recordings/<id>/, gone as soon as the names are confirmed:
//   rec.json    owner, mode, state, clock           audio.pcm   16 kHz 16-bit samples, channels interleaved, append-only
//   words.json  what was recognised, and up to where  who.<ch>  one byte per 10 ms: which voices speak   edits.json  names so far
// states: recording ⇄ paused → finishing → naming. Everything needed to go on is on disk, so a restart loses nothing.
import path from 'node:path';
import * as nodeFs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { buildLines } from './lines.mjs';
import { readAudio, RATE } from './pcm.mjs';
import { cleanEdits, emptyEdits, labelsOf, nameHints, rootOf, toTranscript, voicesOf } from '../../web/voices.js';

export const CHANNELS = { call: ['mic', 'sys'], room: ['mic'] };
// how much a channel may be amplified: a table microphone a lot, my own microphone in a call little (otherwise the leak from headphones becomes speech)
const CAP = { room: { mic: 40 }, call: { mic: 5, sys: 20 } };
const STEP = 12 * RATE, VOICE_STEP = 30 * RATE, LOW_DISK = 400 * 1024 * 1024;
const err = (status, code, extra) => Object.assign(new Error(code), { status, code, extra });

export class Recordings {
  constructor({ dir, engine, log = () => {}, fs = nodeFs }) {
    this.dir = dir; this.engine = engine; this.log = log; this.fs = fs; this.live = new Map(); this.closed = false;
    if (fs.existsSync(dir)) for (const id of fs.readdirSync(dir)) {
      const r = this.#json(id, 'rec.json', null);
      if (!r) { try { fs.rmSync(path.join(dir, id), { recursive: true, force: true }); } catch { /* */ } continue; } // a deletion a crash interrupted
      this.live.set(id, this.#open(r));
    }
    for (const r of this.live.values()) this.#pump(r);
  }
  #p(id, f = '') { return path.join(this.dir, id, f); }
  #json(id, f, fallback) { try { return JSON.parse(this.fs.readFileSync(this.#p(id, f), 'utf8')); } catch { return fallback; } }
  #save(id, f, v) { const p = this.#p(id, f), tmp = `${p}.tmp`; this.fs.writeFileSync(tmp, JSON.stringify(v)); this.fs.renameSync(tmp, p); }
  #open(meta) {
    const channels = CHANNELS[meta.mode], size = 2 * channels.length, file = this.#p(meta.id, 'audio.pcm');
    let bytes = 0; try { bytes = this.fs.statSync(file).size; } catch { /* nothing yet, or deleted by hand */ }
    if (bytes % size) { bytes -= bytes % size; this.fs.truncateSync(file, bytes); } // half a sample from a power cut
    const words = this.#json(meta.id, 'words.json', null) || { at: Object.fromEntries(channels.map((c) => [c, 0])), segments: [] };
    const r = { meta, channels, samples: Math.max(bytes / size, meta.audioGone ? meta.samples : 0), words, masks: {}, busy: null, trouble: null, gone: false };
    for (const c of this.#told(r)) { try { r.masks[c] = this.fs.readFileSync(this.#p(meta.id, `who.${c}`)); } catch { r.masks[c] = Buffer.alloc(0); } }
    return r;
  }
  /** Channels with several people on them. The microphone in a call is one person. */
  #told(r) { return r.meta.mode === 'call' ? ['sys'] : ['mic']; }
  #saveMeta(r) { this.#save(r.meta.id, 'rec.json', r.meta); }

  get(id, user) { const r = /^[\w-]+$/.test(id) ? this.live.get(id) : null; if (!r || r.meta.ownerId !== user.id) throw err(404, 'not_found'); return r; }
  list(user) { return [...this.live.values()].filter((r) => r.meta.ownerId === user.id).map((r) => this.view(r)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)); }
  freeBytes() { try { const s = this.fs.statfsSync(this.dir); return s.bavail * s.bsize; } catch { return null; } }

  create(user, { mode, title }) {
    if (!CHANNELS[mode]) throw err(400, 'bad_mode');
    this.fs.mkdirSync(this.dir, { recursive: true });
    const free = this.freeBytes(); if (free !== null && free < LOW_DISK) throw err(507, 'disk_full');
    const id = randomBytes(12).toString('base64url');
    this.fs.mkdirSync(this.#p(id), { recursive: true });
    const r = this.#open({ id, ownerId: user.id, mode, title: String(title || '').trim().slice(0, 120), state: 'recording', createdAt: new Date().toISOString(), lastAudioAt: Date.now(), writer: randomBytes(9).toString('base64url'), events: [] });
    this.#saveMeta(r); this.live.set(id, r);
    return { ...this.view(r), writer: r.meta.writer };
  }
  view(r) {
    const m = r.meta, at = Math.min(...Object.values(r.words.at));
    return { id: m.id, mode: m.mode, title: m.title, state: m.state, createdAt: m.createdAt, lastAudioAt: m.lastAudioAt, samples: r.samples, seconds: r.samples / RATE, heard: r.samples ? Math.min(1, at / r.samples) : 1,
      sorted: r.samples ? Math.min(1, Math.min(...this.#told(r).map((c) => r.masks[c].length * 160)) / r.samples) : 1, trouble: r.trouble, audio: !m.audioGone && r.samples > 0, skipped: m.skipped || 0, events: m.events.slice(-20) };
  }
  /** The last sentences, while recording. No names yet: only 'me' and the others can be told apart at this point. */
  tail(r, n = 3) { return r.words.segments.slice(-n).map((s) => ({ ch: s.ch, from: s.from, words: s.words.map((w) => w[1]) })).map((s) => ({ ch: s.ch, from: s.from, text: buildLines({ segments: [{ ch: s.ch, from: 0, to: 1, words: s.words.map((w) => [0, w]) }], mode: 'room' })[0]?.text || '' })).filter((s) => s.text); }

  /**
   * Append audio. `at` = the sample the block starts at; blocks may arrive twice (a retry) but never with a hole:
   * then the page is told where the file ends and sends from there. A new `writer` token means another tab took over.
   */
  append(r, { at, writer }, buf) {
    const size = 2 * r.channels.length, m = r.meta;
    if (writer !== m.writer) throw err(409, 'taken_over');
    if (!['recording', 'paused'].includes(m.state)) throw err(409, 'not_recording');
    if (!Number.isInteger(at) || at < 0 || !buf.length || buf.length % size) throw err(400, 'bad_audio');
    if (at > r.samples) throw err(409, 'gap', { samples: r.samples });
    const skip = r.samples - at, fresh = buf.subarray(Math.min(buf.length, skip * size));
    if (fresh.length) {
      // written at its place rather than appended: whatever a failed write left behind is overwritten, and can be cut off (Windows refuses that on an append handle)
      const file = this.#p(m.id, 'audio.pcm'), fd = this.fs.openSync(file, this.fs.existsSync(file) ? 'r+' : 'w'), place = r.samples * size;
      try {
        let n = 0; while (n < fresh.length) n += this.fs.writeSync(fd, fresh, n, fresh.length - n, place + n);
        this.fs.fsyncSync(fd);
      } catch (e) {
        try { this.fs.ftruncateSync(fd, place); } catch { /* the next start repairs it */ }
        throw e?.code === 'ENOSPC' || e?.code === 'EDQUOT' ? err(507, 'disk_full', { samples: r.samples }) : err(500, 'write_failed', { samples: r.samples });
      } finally { this.fs.closeSync(fd); }
      r.samples += fresh.length / size; m.lastAudioAt = Date.now();
      this.#pump(r);
    }
    return { samples: r.samples };
  }
  /** A page takes (or takes back) the recording: it gets the write token and learns where the audio ends. */
  resume(r) {
    if (!['recording', 'paused'].includes(r.meta.state)) throw err(409, 'not_recording');
    r.meta.writer = randomBytes(9).toString('base64url'); r.meta.state = 'recording';
    this.#event(r, 'resumed'); return { ...this.view(r), writer: r.meta.writer };
  }
  #event(r, what) { r.meta.events.push({ at: r.samples / RATE, what, time: Date.now() }); if (r.meta.events.length > 200) r.meta.events.shift(); this.#saveMeta(r); }
  pause(r, on) { if (!['recording', 'paused'].includes(r.meta.state)) throw err(409, 'not_recording'); r.meta.state = on ? 'paused' : 'recording'; this.#event(r, on ? 'paused' : 'resumed'); return this.view(r); }
  finish(r) {
    if (['recording', 'paused'].includes(r.meta.state)) { r.meta.state = 'finishing'; r.trouble = null; this.#event(r, 'finished'); }
    this.#pump(r); return this.view(r);
  }
  /** Something went wrong with the engine, or the models have just arrived: have another go. */
  retry(r) { r.trouble = null; r.fails = 0; this.#pump(r); return this.view(r); }
  wake() { for (const r of this.live.values()) this.#pump(r); }

  // ---------- listening, in the background, while the meeting is still going on ----------
  #pump(r) {
    if (r.busy) { r.again = true; return; }
    if (r.gone || this.closed || r.trouble || !['recording', 'paused', 'finishing'].includes(r.meta.state) || this.engine.status().state !== 'ready') return;
    r.busy = this.#work(r).catch((e) => {
      if (r.gone || this.closed) return;
      r.fails = (r.fails || 0) + 1; this.log(`recording ${r.meta.id}: ${e?.message === 'engine_stopped' ? 'the speech engine stopped' : `listening failed (${e?.code || e?.message})`} (${r.fails})`);
      if (r.fails >= (e?.start ? 3 : 8)) r.trouble = 'engine_failed'; else setTimeout(() => this.#pump(r), 500 * r.fails).unref?.();
    }).finally(() => { r.busy = null; if (r.again && !r.fails) { r.again = false; this.#pump(r); } }); // audio, or the end, arrived while the last round was closing
  }
  async #work(r) {
    const id = r.meta.id, file = this.#p(id, 'audio.pcm');
    for (;;) {
      if (r.gone || this.closed) return;
      const last = r.meta.state === 'finishing', end = r.samples; let moved = false;
      for (const [i, ch] of r.channels.entries()) {
        while (r.words.at[ch] < end && (last || end - r.words.at[ch] >= STEP)) {
          const from = r.words.at[ch], small = r.stuck?.at === from && r.stuck.ch === ch ? r.stuck.n : 0, to = Math.min(end, from + (small ? 15 : 60) * RATE), final = last && to === end;
          let heard;
          try { heard = await this.engine.listen({ file, channels: r.channels.length, ch: i, from, to, final, loud: r.words.loud?.[ch] || 0, cap: CAP[r.meta.mode][ch] }); }
          catch (e) {
            if (e.start || r.gone || this.closed) throw e;
            // the same place again: smaller pieces first; if even those bring the engine down, leave this bit out rather than lose the meeting
            r.stuck = { ch, at: from, n: small + 1 }; if (small < 2) throw e;
            heard = { segments: [], next: to }; r.meta.skipped = (r.meta.skipped || 0) + (to - from) / RATE; this.#saveMeta(r); this.log(`recording ${id}: ${(to - from) / RATE} s left out`);
          }
          const { segments, next } = heard; if (heard.loud) (r.words.loud ||= {})[ch] = heard.loud;
          if (r.gone || this.closed) return;
          for (const s of segments) r.words.segments.push({ ch, ...s });
          r.fails = 0; moved = moved || next > from; r.words.at[ch] = final ? end : Math.max(from, next);
          this.#save(id, 'words.json', r.words);
          if (r.words.at[ch] === from) { if (to === end) break; r.words.at[ch] = to; } // a minute without a pause: do not wait for one
        }
      }
      for (const ch of this.#told(r)) {
        const done = r.masks[ch].length * 160;
        if (r.whole?.[ch] || !(last || end - done >= VOICE_STEP + 4 * RATE)) continue;
        const { from, masks } = await this.engine.voices({ rec: id, file, channels: r.channels.length, ch: r.channels.indexOf(ch), to: end, final: last, loud: r.words.loud?.[ch] || 0, cap: CAP[r.meta.mode][ch] });
        if (r.gone || this.closed) return;
        r.masks[ch] = Buffer.concat([r.masks[ch].subarray(0, from), masks]); if (last) (r.whole ||= {})[ch] = true;
        this.fs.writeFileSync(this.#p(id, `who.${ch}`), r.masks[ch]);
        moved = moved || masks.length > 0;
      }
      if (last && r.samples === end) { r.meta.state = 'naming'; r.meta.samples = r.samples; this.#saveMeta(r); this.log(`recording ${id}: ready for names`); return; }
      if (!moved && r.samples - end < STEP && r.meta.state !== 'finishing') return;
    }
  }

  // ---------- naming ----------
  lines(r) { return r.lines ||= buildLines({ segments: r.words.segments, masks: r.masks, mode: r.meta.mode }); }
  naming(r) {
    if (r.meta.state !== 'naming') throw err(409, 'not_ready');
    const lines = this.lines(r), edits = cleanEdits(this.#json(r.meta.id, 'edits.json', emptyEdits()), lines);
    return { ...this.view(r), lines, edits, hints: Object.fromEntries(voicesOf(lines).map((v) => [v.id, nameHints(v.lines)]).filter(([, h]) => h.length)) };
  }
  saveEdits(r, edits) { if (r.meta.state !== 'naming') throw err(409, 'not_ready'); this.#save(r.meta.id, 'edits.json', cleanEdits(edits, this.lines(r))); return { ok: true }; }
  transcript(r, edits, lang) {
    if (r.meta.state !== 'naming') throw err(409, 'not_ready');
    const lines = this.lines(r); if (!lines.length) throw err(400, 'empty_transcript');
    const clean = cleanEdits(edits || this.#json(r.meta.id, 'edits.json', emptyEdits()), lines);
    const zh = lines.filter((l) => /[一-鿿]/.test(l.text)).length > lines.length / 2;
    const l = lang === 'zh' || (lang !== 'en' && zh) ? 'zh' : 'en';
    return { text: toTranscript(lines, clean, l), labels: labelsOf(lines, clean, l), edits: clean };
  }
  /** A short piece of one channel as WAV, to recognise a voice by. */
  clip(r, { ch, from, to }) {
    const i = r.channels.indexOf(ch); if (i < 0 || !(to > from) || from < 0) throw err(400, 'bad_clip');
    if (r.meta.audioGone) throw err(410, 'audio_deleted');
    const pcm = readAudio(this.#p(r.meta.id, 'audio.pcm'), r.channels.length, i, Math.round(Math.max(0, from - 0.15) * RATE), Math.min(r.samples, Math.round(Math.min(to + 0.15, from + 12) * RATE)));
    let peak = 0; for (const x of pcm) peak = Math.max(peak, Math.abs(x)); const gain = peak > 0.001 ? Math.min(8, 0.7 / peak) : 1; // far-away voices are made audible
    const b = Buffer.alloc(44 + pcm.length * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + pcm.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(pcm.length * 2, 40);
    pcm.forEach((x, k) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x * gain)) * 32767), 44 + k * 2));
    return b;
  }

  // ---------- deleting ----------
  /** Everything about a recording: audio, words, names. Throws if a file survives. rec.json goes first: a folder without it is swept at the next start. */
  async remove(r) {
    r.gone = true; const dir = this.#p(r.meta.id);
    try {
      this.fs.rmSync(path.join(dir, 'rec.json'), { force: true });
      await this.fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); // Windows: a reader may have the file open for a moment
    } catch { /* checked below */ }
    if (this.fs.existsSync(path.join(dir, 'audio.pcm'))) { r.gone = false; this.#saveMeta(r); throw err(500, 'delete_failed'); }
    this.live.delete(r.meta.id); this.log(`recording ${r.meta.id}: deleted`);
    return { ok: true };
  }
  /** Only the sound, once the words are there: names can still be given, without listening. */
  async removeAudio(r) {
    if (r.meta.state !== 'naming') throw err(409, 'not_ready');
    this.lines(r); const f = this.#p(r.meta.id, 'audio.pcm');
    try { await this.fs.promises.rm(f, { force: true, maxRetries: 20, retryDelay: 100 }); } catch { /* checked below */ }
    if (this.fs.existsSync(f)) throw err(500, 'delete_failed');
    r.meta.audioGone = true; this.#saveMeta(r); this.log(`recording ${r.meta.id}: audio deleted`);
    return this.view(r);
  }
  async close() { this.closed = true; await Promise.race([Promise.allSettled([...this.live.values()].map((r) => r.busy)), new Promise((ok) => setTimeout(ok, 500))]); }
}

/** /api/speech and /api/recordings…  Returns undefined when the path is not ours. `start` makes a meeting out of a transcript. */
export async function recordingRoutes({ recs, engine, req, res, url, user, send, body, start, look }) {
  const p = url.pathname, method = req.method, q = url.searchParams;
  if (p === '/api/speech') {
    if (method === 'GET') return send(res, 200, engine.status());
    if (method === 'POST') return send(res, 200, engine.download());
    if (method === 'DELETE') return send(res, 200, engine.cancel());
  }
  const mm = /^\/api\/recordings(?:\/([\w-]+))?(?:\/([a-z]+))?$/.exec(p); if (!mm) return undefined;
  const [, id, sub] = mm;
  try {
    if (!id) {
      if (method === 'GET') return send(res, 200, { recordings: recs.list(user) });
      if (method === 'POST') return send(res, 201, recs.create(user, await body(req)));
    } else {
      const r = recs.get(id, user);
      if (!sub && method === 'GET') return send(res, 200, { ...recs.view(r), tail: r.meta.state === 'naming' ? [] : recs.tail(r), speech: engine.status() });
      if (!sub && method === 'DELETE') return send(res, 200, await recs.remove(r));
      if (sub === 'audio' && method === 'POST') {
        const parts = []; let n = 0; for await (const c of req) { n += c.length; if (n > 8 * 1024 * 1024) throw err(413, 'too_large'); parts.push(c); }
        return send(res, 200, recs.append(r, { at: Number(q.get('at') ?? NaN), writer: q.get('w') }, Buffer.concat(parts)));
      }
      if (sub === 'audio' && method === 'DELETE') return send(res, 200, await recs.removeAudio(r));
      if (sub === 'resume' && method === 'POST') return send(res, 200, recs.resume(r));
      if (sub === 'pause' && method === 'POST') return send(res, 200, recs.pause(r, (await body(req)).on !== false));
      if (sub === 'finish' && method === 'POST') return send(res, 200, recs.finish(r));
      if (sub === 'retry' && method === 'POST') return send(res, 200, recs.retry(r));
      if (sub === 'naming' && method === 'GET') return send(res, 200, recs.naming(r));
      if (sub === 'edits' && method === 'PUT') return send(res, 200, recs.saveEdits(r, await body(req)));
      if (sub === 'clip' && method === 'GET') { const b = recs.clip(r, { ch: q.get('ch'), from: Number(q.get('from')), to: Number(q.get('to')) }); res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': b.length, 'Cache-Control': 'no-store' }); return res.end(b); }
      if (sub === 'splits' && method === 'POST') { const b = await body(req); return send(res, 200, await look(recs.transcript(r, b.edits, b.lang).text, b.lang)); }
      if (sub === 'confirm' && method === 'POST') {
        const b = await body(req), { text, labels, edits } = recs.transcript(r, b.edits, b.lang);
        if (r.taken) throw err(409, 'already_confirmed'); r.taken = true;
        let made; try { made = start({ title: b.title, date: b.date, lang: b.lang, transcript: text, myLabel: typeof b.me === 'string' ? labels[rootOf(edits, b.me)] : null, labels: Object.values(labels), split: b.split, parts: b.parts, audience: b.audience }); } catch (e) { r.taken = false; throw e; }
        // the meeting now has the words; the sound and everything else about the recording goes
        let deleted = true; try { await recs.remove(r); } catch { deleted = false; r.taken = false; }
        return send(res, 201, { ...made, audioDeleted: deleted });
      }
    }
    return send(res, 404, { error: 'not_found' });
  } catch (e) { if (!e.status) throw e; return send(res, e.status, { error: e.code, ...(e.extra || {}) }); }
}
