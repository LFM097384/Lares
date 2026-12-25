// Speech bench · reference transcripts of openly licensed meeting corpora, as [{who, from, to, text}] (seconds).
//   AMI (CC BY 4.0): words/<meeting>.<A..E>.words.xml      AISHELL-4, AliMeeting (CC BY-SA 4.0): Praat TextGrid, one tier per speaker
// Nothing here is shipped with the hub; the audio and the references stay under .data/.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const unxml = (s) => s.replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** AMI words of one meeting: [{who, from, to, text}], one entry per word, in time order. Punctuation is dropped. */
export function amiWords(amiDir, meeting) {
  const out = [];
  for (const f of readdirSync(path.join(amiDir, 'words')).filter((x) => x.startsWith(`${meeting}.`))) {
    const who = f.split('.')[1], xml = readFileSync(path.join(amiDir, 'words', f), 'latin1');
    for (const m of xml.matchAll(/<w ([^>]*)>([^<]*)<\/w>/g)) {
      if (/punc="true"/.test(m[1])) continue;
      const from = Number(/starttime="([\d.]+)"/.exec(m[1])?.[1]), to = Number(/endtime="([\d.]+)"/.exec(m[1])?.[1]);
      if (Number.isFinite(from) && Number.isFinite(to)) out.push({ who, from, to, text: unxml(m[2]) });
    }
  }
  return out.sort((a, b) => a.from - b.from);
}
/** Words → utterances: one speaker, no pause longer than `gap`. */
export function utterances(words, gap = 0.6) {
  const out = [], open = new Map();
  for (const w of words) {
    const u = open.get(w.who);
    if (u && w.from - u.to <= gap) { u.text += ` ${w.text}`; u.to = Math.max(u.to, w.to); u.words.push(w); } else { const n = { ...w, words: [w] }; open.set(w.who, n); out.push(n); }
  }
  return out.sort((a, b) => a.from - b.from);
}
/** Praat TextGrid → utterances. */
export function textGrid(file) {
  let raw = readFileSync(file); raw = raw[0] === 0xff ? raw.toString('utf16le') : raw.toString('utf8');
  const out = [];
  for (const tier of raw.split(/item \[\d+\]:/).slice(1)) {
    const who = /name = "([^"]*)"/.exec(tier)?.[1] || String(out.length);
    for (const m of tier.matchAll(/xmin = ([\d.]+)\s+xmax = ([\d.]+)\s+text = "([^"]*)"/g)) {
      const text = m[3].replace(/<[^>]*>|\{[^}]*\}/g, '').trim();
      if (text) out.push({ who, from: +m[1], to: +m[2], text });
    }
  }
  return out.sort((a, b) => a.from - b.from);
}
/** Only the utterances nobody else talks over (for comparing recognisers rather than overlaps). */
export const alone = (us, pad = 0.05) => us.filter((u) => !us.some((o) => o !== u && o.who !== u.who && o.from < u.to + pad && o.to > u.from - pad));

const FILL = new Set(['um', 'uh', 'mm', 'hmm', 'mhm', 'mmhmm', 'erm', 'er', 'eh', 'ah', 'uhhuh', 'hm', 'mmhm']);
const NUM = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, twenty: 20, thirty: 30, fifty: 50 };
const ZH = '零一二三四五六七八九';
/** 12 → 十二, 350 → 三百五十, 2026 → 二零二六 (years and codes are read digit by digit). */
function zhNumber(s) {
  if (s.length > 1 && s[0] === '0') return [...s].map((c) => ZH[c]).join('');
  const n = Number(s);
  if (n > 9999 || (n >= 1900 && n < 2100)) return [...s].map((c) => ZH[c]).join('');
  let out = '', zero = false;
  for (const [v, u] of [[1000, '千'], [100, '百'], [10, '十'], [1, '']]) { const d = Math.floor(n / v) % 10; if (d) { out += (zero ? '零' : '') + (v === 10 && d === 1 && !out ? '' : ZH[d]) + u; zero = false; } else if (out) zero = true; }
  return out || '零';
}
/** Tokens to score: a Chinese character or an English word each. Case, punctuation, fillers and the way numbers are written do not count. */
export function tokens(text) {
  const s = String(text).toLowerCase().replace(/[’`]/g, "'").replace(/(\d+)%/g, (_, n) => (/[一-鿿]/.test(text) ? `百分之${n}` : `${n} percent`));
  const zh = /[一-鿿]/.test(s);
  const t = (zh ? s.replace(/\d+/g, (n) => zhNumber(n)) : s).replace(/(\w)[-_](?=\w)/g, '$1 ').replace(/\b(\w)\.(?=\w\b)/g, '$1').match(/[一-鿿]|[a-z0-9]+(?:'[a-z]+)*/g) || [];
  return t.map((w) => (w in NUM ? String(NUM[w]) : w === 'ok' ? 'okay' : w)).filter((w) => !FILL.has(w) && !/^[嗯呃啊哦噢唉诶欸呢吧嘛呀哎]$/.test(w));
}
/** Edit distance with counts. */
export function align(ref, hyp) {
  const n = ref.length, m = hyp.length, W = m + 1, d = new Int32Array((n + 1) * W);
  for (let j = 0; j <= m; j++) d[j] = j;
  for (let i = 1; i <= n; i++) { d[i * W] = i; for (let j = 1; j <= m; j++) d[i * W + j] = Math.min(d[(i - 1) * W + j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1), d[(i - 1) * W + j] + 1, d[i * W + j - 1] + 1); }
  let i = n, j = m, sub = 0, del = 0, ins = 0; const wrong = [];
  while (i || j) {
    if (i && j && d[i * W + j] === d[(i - 1) * W + j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1)) { if (ref[i - 1] !== hyp[j - 1]) { sub++; wrong.push([ref[i - 1], hyp[j - 1]]); } i--; j--; } else if (i && d[i * W + j] === d[(i - 1) * W + j] + 1) { del++; wrong.push([ref[i - 1], '']); i--; } else { ins++; wrong.push(['', hyp[j - 1]]); j--; }
  }
  return { n, sub, del, ins, errors: sub + del + ins, wrong };
}
/** The same counts without the list of errors, in little memory: whole meetings. */
export function count(ref, hyp) {
  let prev = Array.from({ length: hyp.length + 1 }, (_, j) => j), ds = new Int32Array(hyp.length + 1); prev = Int32Array.from(prev); let cur = new Int32Array(prev.length), dc = new Int32Array(prev.length);
  for (let i = 1; i <= ref.length; i++) {
    cur[0] = i; dc[0] = i; const a = ref[i - 1];
    for (let j = 1; j <= hyp.length; j++) { const x = prev[j - 1] + (a === hyp[j - 1] ? 0 : 1), y = prev[j] + 1, z = cur[j - 1] + 1; if (x <= y && x <= z) { cur[j] = x; dc[j] = ds[j - 1]; } else if (y <= z) { cur[j] = y; dc[j] = ds[j] + 1; } else { cur[j] = z; dc[j] = dc[j - 1]; } }
    [prev, cur] = [cur, prev]; [ds, dc] = [dc, ds];
  }
  return { n: ref.length, errors: prev[hyp.length], del: ds[hyp.length] };
}
/** Best one-to-one mapping of voices to people: score[h][r] = seconds or words in common. Exhaustive up to 8 × 8. */
export function bestMap(score) {
  const H = score.length, R = score[0]?.length || 0, memo = new Map();
  const go = (h, used) => {
    if (h === H) return [0, []];
    const k = h * 4096 + used; if (memo.has(k)) return memo.get(k);
    let best = go(h + 1, used); best = [best[0], [-1, ...best[1]]];
    for (let r = 0; r < R; r++) if (!(used & (1 << r))) { const x = go(h + 1, used | (1 << r)); if (x[0] + score[h][r] > best[0]) best = [x[0] + score[h][r], [r, ...x[1]]]; }
    memo.set(k, best); return best;
  };
  return go(0, 0)[1];
}
/** 16-bit PCM WAV (any channel count, 16 kHz) → Float32Array of one channel. */
export function readWav(file, ch = 0) {
  const b = readFileSync(file); let p = 12, channels = 1, rate = 16000, bits = 16;
  while (p < b.length - 8) {
    const id = b.toString('latin1', p, p + 4), size = b.readUInt32LE(p + 4);
    if (id === 'fmt ') { channels = b.readUInt16LE(p + 10); rate = b.readUInt32LE(p + 12); bits = b.readUInt16LE(p + 22); }
    if (id === 'data') {
      if (bits !== 16 || rate !== 16000) throw new Error(`${file}: need 16-bit 16 kHz, got ${bits}/${rate}`);
      const n = Math.floor(Math.min(size || Infinity, b.length - p - 8) / 2 / channels), out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = b.readInt16LE(p + 8 + (i * channels + ch) * 2) / 32768;
      return out;
    }
    p += 8 + size + (size & 1);
  }
  throw new Error(`${file}: no audio data`);
}
