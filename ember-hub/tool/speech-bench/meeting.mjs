#!/usr/bin/env node
// Speech bench · whole meetings through the hub's own code (recordings.mjs + workers), scored against the published reference.
//   node ember-hub/tool/speech-bench/meeting.mjs --speech <dir with the models> [--only R8009_M8018] [--minutes 20] [--out dir]
// line error  = share of transcript lines whose voice is not the person who says most of the words in it
// word error  = share of reference words that ended up under the wrong person (after the best one-to-one matching of voices and people)
// said error  = the same question answered by content: of the lines with at least four words, the share whose words match somebody else's better
//               (Chinese references give times per utterance only, so counting words by the clock blames the wrong person when people overlap)
// text error  = reference and recognised words of the whole meeting, both in time order; people talking at once count against it
import path from 'node:path';
import os from 'node:os';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as R from './refs.mjs';
import { AUDIO, AMI, DATA } from './sets.mjs';
import { Recordings } from '../../server/record/recordings.mjs';
import { makeEngine } from '../../server/record/engine.mjs';
import { voicesOf } from '../../web/voices.js';
import { likeness } from '../../server/record/lines.mjs';

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : process.argv[i + 1]; };
const far = path.join(AUDIO, 'Eval_Ali', 'Eval_Ali_far'), near = path.join(AUDIO, 'Eval_Ali', 'Eval_Ali_near', 'audio_dir');

/** Every meeting on disk, close and far microphones as separate entries: {id, kind, lang, load(), ref()} */
export function meetings() {
  const out = [];
  const ami = [...new Set(readdirSync(AUDIO).map((f) => /^(\w+)\.(Mix-Headset|Array1-01)\.wav$/.exec(f)?.[1]).filter(Boolean))];
  for (const id of ami) for (const [kind, k] of [['close', 'Mix-Headset'], ['far', 'Array1-01']]) if (existsSync(path.join(AUDIO, `${id}.${k}.wav`))) out.push({ id, kind, lang: 'en', load: () => R.readWav(path.join(AUDIO, `${id}.${k}.wav`)), ref: () => R.amiWords(AMI, id) });
  if (existsSync(near)) for (const f of readdirSync(path.join(far, 'audio_dir'))) {
    const id = /R\d+_M\d+/.exec(f)[0], ref = () => R.textGrid(path.join(far, 'textgrid_dir', `${id}.TextGrid`));
    // "close": the headsets added up, which is what a call sounds like
    out.push({ id, kind: 'close', lang: 'zh', ref, load: () => { const all = readdirSync(near).filter((x) => x.startsWith(id)).map((x) => R.readWav(path.join(near, x))), s = new Float32Array(Math.min(...all.map((a) => a.length))); for (const a of all) for (let i = 0; i < s.length; i++) s[i] += a[i] * 0.8; return s; } });
    out.push({ id, kind: 'far', lang: 'zh', ref, load: () => R.readWav(path.join(far, 'audio_dir', f)) });
  }
  return out;
}
/** Utterance references carry one time for many characters: spread them evenly, one entry per character or word. */
export const spreadWords = (ref) => ref.flatMap((u) => { const t = u.words ? [u.text] : R.tokens(u.text); return t.map((text, i) => ({ who: u.who, text, from: u.from + (u.to - u.from) * i / t.length, to: u.from + (u.to - u.from) * (i + 1) / t.length })); });

export function scoreLines(lines, words) {
  const people = [...new Set(words.map((w) => w.who))], voices = voicesOf(lines).slice(0, 10).map((v) => v.id);
  const mid = words.map((w) => (w.from + w.to) / 2), order = words.map((_, i) => i).sort((a, b) => mid[a] - mid[b]), under = words.map(() => []);
  const first = (t) => { let a = 0, b = order.length; while (a < b) { const m = (a + b) >> 1; if (mid[order[m]] < t) a = m + 1; else b = m; } return a; };
  const inLine = lines.map((l) => { const out = []; for (let i = first(l.from - 0.1); i < order.length && mid[order[i]] <= l.to + 0.1; i++) { out.push(words[order[i]]); under[order[i]].push(l); } return out; });
  const S = voices.map((v) => people.map((p) => lines.reduce((n, l, i) => n + (l.voice === v ? inLine[i].filter((w) => w.who === p).length : 0), 0)));
  const map = R.bestMap(S), who = Object.fromEntries(voices.map((v, i) => [v, people[map[i]]]));
  let bad = 0, scored = 0;
  lines.forEach((l, i) => { if (!inLine[i].length) return; const n = {}; for (const w of inLine[i]) n[w.who] = (n[w.who] || 0) + 1; const top = Math.max(...Object.values(n)); scored++; if ((n[who[l.voice]] || 0) < top) bad++; });
  let wrong = 0, covered = 0; words.forEach((w, i) => { const at = under[i]; if (!at.length) return; covered++; if (!at.some((l) => who[l.voice] === w.who)) wrong++; });
  return { people: people.length, voices: voicesOf(lines).filter((v) => v.seconds > 5).length, lines: scored, lineError: +(100 * bad / scored).toFixed(1), wordError: +(100 * wrong / covered).toFixed(1), who };
}

/** Share of lines (four words or more) whose text is closer to what another person said around that moment than to the person it was given to. */
export function saidError(lines, words, who) {
  const people = [...new Set(words.map((w) => w.who))]; let n = 0, bad = 0;
  for (const l of lines) {
    const t = R.tokens(l.text); if (t.length < 4) continue;
    const near = words.filter((w) => w.to > l.from - 1.5 && w.from < l.to + 1.5), like = Object.fromEntries(people.map((p) => [p, likeness(t.join(''), near.filter((w) => w.who === p).map((w) => w.text).join(''))])), best = Math.max(...Object.values(like));
    if (best < 0.35) continue; n++; if ((like[who[l.voice]] || 0) < best - 0.05) bad++;
  }
  return { lines: n, error: +(100 * bad / n).toFixed(1) };
}

export async function runMeeting(m, { speech, minutes = Infinity, threads }) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'hub-meeting-')), engine = makeEngine({ dir: speech, ...(threads ? { threads } : {}), log: (s) => console.error(s) });
  if (engine.status().state !== 'ready') throw new Error('the models are not in ' + speech);
  const recs = new Recordings({ dir, engine, log: (s) => console.error(s) }), pcm = m.load().subarray(0, minutes * 60 * 16000), user = { id: 'bench' };
  const b = Buffer.alloc(pcm.length * 2); for (let i = 0; i < pcm.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm[i] * 32767))), i * 2);
  const made = recs.create(user, { mode: 'room' }), r = recs.get(made.id, user); let rss = 0;
  const watch = setInterval(() => { try { rss = Math.max(rss, execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${engine.pids().join(',')} -ErrorAction SilentlyContinue | Measure-Object WorkingSet64 -Sum).Sum`], { encoding: 'utf8' }) / 2 ** 20); } catch { /* */ } }, 5000);
  for (let at = 0; at < b.length; at += 4 * 1024 * 1024) recs.append(r, { at: at / 2, writer: made.writer }, b.subarray(at, at + 4 * 1024 * 1024));
  const t0 = Date.now(); recs.finish(r);
  while (r.meta.state !== 'naming' && !r.trouble) await new Promise((ok) => setTimeout(ok, 200));
  const seconds = (Date.now() - t0) / 1000; clearInterval(watch);
  if (r.trouble) throw new Error(r.trouble);
  const lines = recs.lines(r), audio = pcm.length / 16000; await recs.remove(r); await recs.close(); engine.close(); rmSync(dir, { recursive: true, force: true });
  return { lines, audio, seconds, rss: Math.round(rss) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const only = arg('only')?.split(','), kind = arg('kind'), minutes = Number(arg('minutes', 1e9)), out = arg('out', path.join(DATA, 'hub-record-bench', 'out'));
  mkdirSync(out, { recursive: true });
  for (const m of meetings()) {
    if ((only && !only.includes(m.id)) || (kind && kind !== m.kind)) continue;
    const r = await runMeeting(m, { speech: arg('speech', path.join(DATA, 'hub-record-bench', 'speech')), minutes }), ref = m.ref().filter((u) => u.from < r.audio), words = spreadWords(ref), s = scoreLines(r.lines, words);
    const a = R.count(R.tokens(words.map((w) => w.text).join(' ')), R.tokens(r.lines.map((l) => l.text).join(' ')));
    writeFileSync(path.join(out, `${m.id}.${m.kind}.json`), JSON.stringify({ ...m, ...r, score: s }, null, 1));
    console.log(`${m.id} ${m.kind.padEnd(5)} ${m.lang} ${(r.audio / 60).toFixed(0)} min  people ${s.people} voices ${s.voices}  line error ${s.lineError}% of ${s.lines}  said error ${saidError(r.lines, words, s.who).error}%  word-speaker error ${s.wordError}%  text error ${(100 * a.errors / a.n).toFixed(1)}% (del ${(100 * a.del / a.n).toFixed(1)})  ${r.seconds.toFixed(0)} s = ${(r.seconds / r.audio).toFixed(3)}×  workers ${r.rss} MB`);
  }
  process.exit(0);
}
