// ember-hub/record · recognised words + who speaks when → lines of a transcript. Pure functions, no files.
// segment: {ch, from, to, words:[[t, text]]}   t in seconds from the start of the recording; text keeps a leading space where a word starts
// masks:   Buffer, one byte per 10 ms, bit i = voice i speaks (see diarizer.mjs)
// line:    {id, voice, ch, from, to, text}      voice: 'me' (the microphone in a call), 'v0'…'v7', 'mic'/'sys' when nobody was told apart
const CJK = /[　-〿㐀-鿿＀-￯]/;
const PUNCT = /^\s*[,.?!;:%，。？！；：、…'’)\]]/;

/** Pieces of words as the recogniser returns them → whole words with the time the first piece was heard. */
export function wordsOf(tokens, times, offset = 0) {
  const out = [];
  tokens.forEach((raw, i) => {
    const text = raw.replace(/▁/g, ' '), prev = out.at(-1), bare = text.trim();
    if (!bare || /^<.*>$/.test(bare)) return;
    if (prev && (PUNCT.test(text) || (!/^\s/.test(text) && !CJK.test(bare[0]) && !CJK.test(prev[1].at(-1))))) { prev[1] += bare; return; }
    out.push([Math.round((offset + times[i]) * 100) / 100, bare]);
  });
  return out;
}
/**
 * Cut a stretch of speech that is too long for the recogniser (it fails outright beyond about 40 s) at its quietest moments.
 * @returns [[from, to]] in samples, each at most `max` long
 */
export function cutLong(pcm, from, to, { max = 20 * 16000, min = 10 * 16000, hop = 800 } = {}) {
  const out = [];
  while (to - from > max) {
    let at = from + max, low = Infinity;
    for (let i = from + min; i + hop <= from + max; i += hop / 2) { let e = 0; for (let k = i; k < i + hop; k++) e += pcm[k] * pcm[k]; if (e < low) { low = e; at = i + hop / 2; } }
    out.push([from, at]); from = at;
  }
  out.push([from, to]); return out;
}
/** Words → text: spaces between Latin words only. */
export function join(words) {
  let s = '';
  for (const w of words) s += (s && !CJK.test(s.at(-1)) && !CJK.test(w[0]) && !PUNCT.test(w) ? ' ' : '') + w;
  return s.replace(/([一-鿿])([,?!])/g, (_, a, b) => a + { ',': '，', '?': '？', '!': '！' }[b]);
}

/** The voice speaking around a moment: the one with the most speech within ±0.3 s; `last` wins a tie. */
function voiceAt(masks, t, last) {
  const at = Math.round((t + 0.12) * 100), n = new Array(8).fill(0);
  for (let i = Math.max(0, at - 30); i <= at + 30 && i < masks.length; i++) for (let s = 0; s < 8; s++) if (masks[i] >> s & 1) n[s] += Math.abs(i - at) < 12 ? 3 : 1;
  let best = -1;
  for (let s = 0; s < 8; s++) if (n[s] && (best < 0 || n[s] > n[best] || (n[s] === n[best] && s === last))) best = s;
  return best;
}
/** One voice per word; words nobody seems to say, and flickers of a word or two inside somebody else's sentence, join their neighbours. */
export function assign(words, masks) {
  const who = []; let last = -1;
  for (const [t] of words) { const v = voiceAt(masks, t, last); who.push(v); if (v >= 0) last = v; }
  for (let i = 0; i < who.length; i++) if (who[i] < 0) who[i] = who[i - 1] >= 0 ? who[i - 1] : who.slice(i).find((v) => v >= 0) ?? -1;
  for (let a = 0; a < who.length;) {
    let b = a; while (b < who.length && who[b] === who[a]) b++;
    const span = (words[b]?.[0] ?? words[b - 1][0] + 0.4) - words[a][0], alone = /[.?!。？！]$/.test(words[b - 1][1]) && (a === 0 || /[.?!。？！]$/.test(words[a - 1][1]));
    if (a > 0 && b < who.length && who[a - 1] === who[b] && span < 0.7 && !alone) { for (let i = a; i < b; i++) who[i] = who[b]; a = b; continue; }
    if (a > 0 && b === who.length && b - a === 1 && span < 0.5 && !alone) who[a] = who[a - 1];
    a = b;
  }
  // a change of voice one word before or after a full stop belongs at the full stop
  for (let i = 1; i < who.length; i++) if (who[i] !== who[i - 1]) {
    if (i + 1 < who.length && who[i + 1] === who[i] && !/[.?!。？！，,]$/.test(words[i - 1][1]) && /[.?!。？！]$/.test(words[i][1])) who[i] = who[i - 1];
    else if (i >= 2 && /[.?!。？！]$/.test(words[i - 2][1]) && !/[.?!。？！，,]$/.test(words[i - 1][1]) && who[i - 2] === who[i - 1]) who[i - 1] = who[i];
  }
  return who;
}

const units = (s) => (CJK.test(s) ? s.length : s.split(' ').length * 2);
const plain = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** Share of the shorter text's letter pairs that also occur in the other text. */
export function likeness(a, b) {
  const x = plain(a), y = plain(b); if (Math.min(x.length, y.length) < 2) return x === y ? 1 : 0;
  const pairs = (s) => { const m = new Map(); for (let i = 0; i < s.length - 1; i++) m.set(s.slice(i, i + 2), (m.get(s.slice(i, i + 2)) || 0) + 1); return m; };
  const p = pairs(x), q = pairs(y); let same = 0;
  for (const [k, n] of p) same += Math.min(n, q.get(k) || 0);
  return same / (x.length - 1);
}
/** The microphone also picks up the loudspeaker: drop what it heard when the computer said the same thing at the same moment. */
export function dropEcho(mic, sys) {
  return mic.filter((m) => {
    const near = sys.filter((s) => s.from < m.to + 1.5 && s.to > m.from - 1.5);
    return !near.length || likeness(m.text, near.map((s) => s.text).join(' ')) < (plain(m.text).length < 8 ? 0.99 : 0.7);
  });
}

/**
 * The same, word by word: a stretch of the microphone can hold my sentence and the loudspeaker's. Runs of words the computer said within
 * a second or so are taken out; scraps left between two such runs go with them.
 */
export function cutEcho(words, sys) {
  const mine = words.map((w) => plain(w[1])), theirs = sys.map(([t, w]) => [t, plain(w)]).filter((w) => w[1]).sort((a, b) => a[0] - b[0]), gone = words.map(() => false);
  const n = mine.filter((w) => CJK.test(w)).length > mine.length / 2 ? 4 : 3;
  for (let i = 0; i + n <= words.length; i++) {
    const run = mine.slice(i, i + n).join('\0'), t = words[i][0];
    for (let k = 0; k + n <= theirs.length; k++) if (Math.abs(theirs[k][0] - t) < 1.2 && theirs.slice(k, k + n).map((w) => w[1]).join('\0') === run) { gone.fill(true, i, i + n); break; }
  }
  for (let a = 0; a < gone.length;) { if (gone[a]) { a++; continue; } let b = a; while (b < gone.length && !gone[b]) b++; if (b - a < n && (a > 0 || b < gone.length) && (a === 0 || gone[a - 1]) && (b === gone.length || gone[b])) gone.fill(true, a, b); a = b; }
  return words.filter((_, i) => !gone[i]);
}

/** segments + masks per channel → lines in time order. mode 'call': the microphone is 'me'. */
export function buildLines({ segments, masks = {}, mode }) {
  const pieces = [], sysWords = mode === 'call' ? segments.filter((s) => s.ch === 'sys').flatMap((s) => s.words) : [];
  if (sysWords.length) segments = segments.map((s) => { if (s.ch !== 'mic') return s; const words = cutEcho(s.words, sysWords.filter(([t]) => t > s.from - 2 && t < s.to + 2)); return words.length === s.words.length ? s : { ...s, words, from: words[0]?.[0] ?? s.from }; });
  for (const s of [...segments].sort((a, b) => a.from - b.from)) {
    if (!s.words.length) continue;
    const m = masks[s.ch], fixed = mode === 'call' && s.ch === 'mic' ? 'me' : null, who = !fixed && m?.length ? assign(s.words, m) : null;
    for (let a = 0; a < s.words.length;) {
      let b = a + 1; while (b < s.words.length && (!who || who[b] === who[a])) b++;
      const from = a ? s.words[a][0] : s.from, to = b < s.words.length ? s.words[b][0] : s.to;
      pieces.push({ voice: fixed || (who && who[a] >= 0 ? `v${who[a]}` : s.ch), ch: s.ch, from: +from.toFixed(2), to: +Math.max(to, from + 0.1).toFixed(2), text: join(s.words.slice(a, b).map((w) => w[1])) });
      a = b;
    }
  }
  const mic = pieces.filter((p) => p.ch === 'mic'), sys = pieces.filter((p) => p.ch !== 'mic');
  const all = (mode === 'call' ? [...dropEcho(mic, sys), ...sys] : pieces).filter((p) => plain(p.text)).sort((a, b) => a.from - b.from);
  // sentences of one person that follow each other are one line, up to a comfortable length
  const out = [];
  for (const p of all) {
    const last = out.at(-1);
    if (last && last.voice === p.voice && last.ch === p.ch && p.from - last.to < 1.6 && (units(last.text) + units(p.text) < 110 || !/[.?!。？！]$/.test(last.text)) && units(last.text) < 220) { last.text = join([last.text, p.text]); last.to = p.to; } else out.push({ ...p });
  }
  return out.map((l, i) => ({ id: i + 1, ...l }));
}
