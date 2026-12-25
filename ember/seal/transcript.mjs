// Ember Seal · transcript parser, the single source of truth (isomorphic; also imported by ember-hub, on both sides).
//
// What it reads (which tools write which layout, with sources: ember-hub/README.md 「能导入哪些文字记录」):
//   subtitles   WebVTT and SRT, with <v Name> tags, "Name: text", "【Name】text", or a "Speaker 1" line above the text
//   headers     a line with who and when, the words below it until the next such line:
//               "说话人 1 00:12" · "Name   0:04" · "说话人1  00:00:01 --> 00:00:04" · "[Name] 14:02:11" · name and time on two lines
//   one line    "Name: text" · "Name(00:00:42): text" · "[00:00:03] Name：text" · "**Name:** text", continued by lines without a name
// parseTranscriptFile(text) → { format:'vtt'|'srt'|'plain', layout, tool, lines:[{speaker, text, t?}], speakers:[label], report }
//   report: { skipped:[line], unnamed:[label], unlabelled:n } — lines left out (titles, keyword lists, footers), labels that
//   are only numbers ("说话人 1"), and turns nobody could be found for (label "Unknown")
// parseTranscript(text) → lines (the array form the seal CLI / bridge use)
// Subtitle formats merge consecutive cues of one speaker; blank lines and # comments are ignored.
const T = String.raw`(?:\d{1,2}:)?\d{1,3}:\d{2}(?:[.,]\d{1,3})?`;
const TIME_RE = /(\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?/;
const CUE_TIME_RE = /^\s*-?((?:\d{1,2}:)?\d{1,2}:\d{1,2}(?:[.,]\d{1,3})?)\s*-->\s*-?((?:\d{1,2}:)?\d{1,2}:\d{1,2}(?:[.,]\d{1,3})?)/; // Teams writes "0:0:5.320" too

export function toSeconds(ts) {
  if (!ts) return undefined;
  const parts = String(ts).replace(',', '.').split(':').map(Number);
  if (parts.some((n) => Number.isNaN(n))) return undefined;
  let s = 0;
  for (const p of parts) s = s * 60 + p;
  return Math.round(s * 1000) / 1000;
}

const decodeEntities = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const clean = (s) => decodeEntities(String(s).replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
/** Line breaks, invisible characters, and full-width colons inside a time ("00：01：23"). Runs of spaces are kept: they mean something. */
const tidy = (text) => String(text ?? '').replace(/\r\n?|[\u2028\u2029\u000b\u000c]/g, '\n').replace(/[\ufeff\u200b-\u200f\u202a-\u202e\u2060]/g, '').replace(/[\u00a0\u3000\u2007\u202f]/g, ' ').replace(/(\d)：(?=\d\d(?:\D|$))/g, '$1:');

/** A label the tool made up because it does not know who is speaking. */
const GENERIC = /^(?:说话人|說話人|发言人|發言人|讲话人|讲者|講者|未知(?:说话人|发言人)?|未命名(?:说话人|发言人)|speaker|unknown(?: speaker)?|spk|participant)[\s_-]*[0-9A-Za-z]{0,3}$/i;
export const isUnnamed = (label) => GENERIC.test(String(label).trim());

// "Name: text" / "Name：text" → {speaker, text};说话人名要像个名字(不太长、不是网址或时间)
const NAME_PREFIX_RE = new RegExp(String.raw`^\s*(?:[\[(（【]?(${T})(?:\s*(?:-->|[-–~～])\s*${T})?[\])）】]?\s*)?([^:：\[\]<>{}【】]{1,48}?)\s*(?:[(（\[]\s*(${T})(?:\s*(?:-->|[-–~～])\s*${T})?\s*[)）\]])?\s*[:：]\s*(.*)$`);
const NAME_TIME_TEXT_RE = new RegExp(String.raw`^\s*([^:：\[\]<>{}【】\t]{1,48}?)(?:\s+|\t)(${T})(?:\s*[:：]\s*|\s{2,}|\t\s*)(\S.*)$`);
export function looksLikeName(s) {
  const n = String(s || '').trim();
  if (!n || n.length > 48 || /^[-*•·>|]/.test(n)) return false;
  if (/^https?$/i.test(n) || /\/\//.test(n) || /^\d+$/.test(n)) return false;
  if (TIME_RE.test(n) && n.replace(TIME_RE, '').trim() === '') return false;
  if (/[.!?。！？,，;；、]$/.test(n)) return false;
  if (/[,，"“”]/.test(n)) return false;
  const words = n.split(/\s+/);
  if (words.length > 5) return false;
  // 句子而非名字:两个以上小写开头的英文词("the plan is")
  if (words.filter((w) => /^[a-z]/.test(w) && !/^(de|van|von|der|da|di|du|la|le|bin|al)$/.test(w)).length > 1) return false;
  // 纯中文名:不超过 12 个字
  if (/^[\u4e00-\u9fff·\s]+$/.test(n) && n.replace(/\s/g, '').length > 12) return false;
  return true;
}

export function splitNamePrefix(raw) {
  const line = String(raw).replace(/^(\s*)\*\*([^*]+?)\*\*\s*([:：]?)/, (_, a, n, c) => a + n + c); // Markdown bold around the name
  const b = /^\s*【([^【】]{1,48})】\s*[:：]?\s*(\S.*)$/.exec(line);
  if (b && looksLikeName(b[1])) return { speaker: b[1].trim(), text: b[2].trim(), t: undefined };
  const row = /^\s*([^\t]+)\t\s*([^\t]+)\t\s*(\S.*)$/.exec(line); // a table: time, who, what (or who, time, what)
  if (row) for (const [when, who] of [[1, 2], [2, 1]]) if (ONLY_TIME.test(row[when].trim()) && looksLikeName(row[who])) return { speaker: row[who].trim(), text: row[3].trim(), t: toSeconds(ONLY_TIME.exec(row[when].trim())[1]) };
  const w = NAME_TIME_TEXT_RE.exec(line);
  if (w && looksLikeName(w[1]) && !/^\/\//.test(w[3])) return { speaker: w[1].trim(), text: w[3].trim(), t: toSeconds(w[2]) };
  const m = NAME_PREFIX_RE.exec(line);
  if (!m || /^\/\//.test(m[4])) return null; // "See https://…"
  const speaker = m[2].trim();
  if (!looksLikeName(speaker)) return null;
  return { speaker, text: m[4].trim(), t: toSeconds(m[1] || m[3]) };
}

export function detectFormat(text) {
  const s = String(text || '').replace(/^\uFEFF/, '').trimStart();
  if (/^WEBVTT/.test(s)) return 'vtt';
  const lines = s.split(/\r?\n/).slice(0, 40);
  for (let i = 0; i < lines.length - 1; i++) {
    if (/^\d+\s*$/.test(lines[i]) && CUE_TIME_RE.test(lines[i + 1]) && lines[i + 1].includes(',')) return 'srt';
  }
  if (lines.some((l) => CUE_TIME_RE.test(l))) return lines.some((l) => /<v[\s.]/.test(l)) ? 'vtt' : 'srt';
  return 'plain';
}

// ---------- subtitles ----------
// 按空行切 cue,返回 [{start, textLines}];有的工具在 cue 之间不空行,所以一块里也可能有好几个时间
function cues(text) {
  const out = [], ls = text.split('\n');
  let cur = null;
  for (let i = 0; i < ls.length; i++) {
    const m = CUE_TIME_RE.exec(ls[i]);
    if (m) { cur = { start: toSeconds(m[1]), textLines: [] }; out.push(cur); continue; }
    if (!cur) continue; // WEBVTT 头
    if (!ls[i].trim()) { cur = null; continue; } // NOTE、STYLE、REGION 前面都有空行,后面没有时间行
    if (/^\s*[\w-]+\s*$/.test(ls[i]) && CUE_TIME_RE.test(ls[i + 1] || '')) continue; // 下一条的编号
    cur.textLines.push(ls[i]);
  }
  return out;
}

function fromCues(list) {
  const lines = [];
  let last = null; // 上一个说话人(VTT 里同一人的长句常被切成多个 cue,后续 cue 不再带名字)
  const bracket = new Map(); // "[Name] text" only counts when the name comes back: "[Music]", "[inaudible]" are not people
  const BR = /^\s*\[([^\]]{1,48})\]\s*(\S.*)$/;
  for (const c of list) { const m = BR.exec(clean(c.textLines[0] || '')); if (m && looksLikeName(m[1])) bracket.set(m[1], (bracket.get(m[1]) || 0) + 1); }
  for (const c of list) {
    let carry = null;
    const own = c.textLines.length > 1 && isUnnamed(clean(c.textLines[0]).replace(/[:：]$/, '')); // "说话人 1" 单独一行,下面是内容
    if (own) carry = clean(c.textLines[0]).replace(/[:：]$/, '');
    for (const raw of own ? c.textLines.slice(1) : c.textLines) {
      let speaker = null, text = null;
      const v = /<v(?:\.[\w.-]+)?\s+([^>]+)>/.exec(raw);
      if (v) { speaker = clean(v[1]); text = clean(raw.replace(/<v[^>]*>/, '')); }
      else {
        const l = clean(raw), p = splitNamePrefix(l), m = BR.exec(l);
        if (p) { speaker = p.speaker; text = p.text; }
        else if (m && bracket.get(m[1]) > 1) { speaker = m[1].trim(); text = m[2].trim(); }
        else text = l;
      }
      if (speaker) carry = speaker;
      const who = speaker || carry || last;
      if (!text) continue;
      lines.push({ speaker: who, text, t: c.start });
      if (who) last = who;
    }
  }
  return lines;
}

// ---------- text with a header line above every turn ----------
const DATE = String.raw`(?:\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?\s+)?`;
const RANGE = String.raw`(?:\s*(?:-->|[-–~～])\s*${T})?`;
const HEAD = new RegExp(String.raw`^(.{1,60}?)(\s*[(（\[【]\s*|\s+)${DATE}(${T})${RANGE}(\s*[)）\]】])?\s*[:：]?$`);
const HEAD_TIME_FIRST = new RegExp(String.raw`^[(（\[【]?(${T})${RANGE}[)）\]】]?\s+([^\s].{0,59})$`);
const ONLY_TIME = new RegExp(String.raw`^[(（\[【]?(${T})${RANGE}[)）\]】]?$`);
const PRONOUN = /^(?:我|你|他|她|它|这|那|在|从|到|就|是|约|大概|大约|时间|时长|总|共|截至|今天|明天|昨天|上午|下午|晚上)/;

function headCandidate(raw, next) {
  const l = raw.trim().replace(/^#{1,6}\s+/, '').replace(/\*\*/g, '');
  if (/\S\t+[^\t]+\t+\S/.test(l)) return null; // a table row
  let m = HEAD.exec(l), name, time, firm = false;
  if (m) {
    name = m[1].trim(); time = m[3];
    const open = /[(（\[【]/.test(m[2]);
    if (open !== !!m[4]) return null; // "(see 10:30" is a sentence
    firm = open || /\s{2,}|\t/.test(m[2]) || l.includes('-->');
  } else if ((m = HEAD_TIME_FIRST.exec(l))) { name = m[2].replace(/[:：]$/, '').trim(); time = m[1]; }
  else if (next !== undefined && ONLY_TIME.test(next.trim()) && l.length <= 40) { name = l; time = ONLY_TIME.exec(next.trim())[1]; m = 'two'; }
  else return null;
  let zoom = false;
  const br = /^\[([^\]]+)\]$/.exec(name); if (br) { name = br[1].trim(); firm = zoom = true; }
  if (!looksLikeName(name) && !(firm && looksLikeName(name.replace(/^([^,，]{1,30})[,，]\s*(?=\S)/, '$1 ')))) return null; // "Okafor, Tom   0:12"
  return { speaker: name, t: toSeconds(time), firm, two: m === 'two', zoom };
}

function findHeads(ls) {
  const cand = [];
  const nextFull = (i) => { let j = i + 1; while (j < ls.length && !ls[j].trim()) j++; return j < ls.length ? j : -1; };
  for (let i = 0; i < ls.length; i++) {
    if (!ls[i].trim() || ls[i].trim().length > 90) continue;
    const j = nextFull(i), h = headCandidate(ls[i], j > 0 ? ls[j] : undefined);
    if (h) { cand.push({ ...h, i, end: h.two ? j : i }); if (h.two) i = j; }
  }
  const n = new Map(); for (const h of cand) n.set(h.speaker, (n.get(h.speaker) || 0) + 1);
  const sure = (h) => isUnnamed(h.speaker) || h.firm || n.get(h.speaker) > 1;
  const good = cand.filter(sure), spaced = good.length > 2 && good.filter((h) => h.i > 0 && !ls[h.i - 1].trim()).length > good.length * 0.7;
  return cand.filter((h, k) => {
    const j = nextFull(h.end), empty = j < 0 || cand.some((x) => x.i === j);
    if (sure(h)) return !(empty && !isUnnamed(h.speaker) && n.get(h.speaker) < 2);
    // 只出现一次、中间只有一个空格:可能是只说过一次话的人,也可能是以时间结尾的一句话
    if (good.length < 2 || empty || h.two || PRONOUN.test(h.speaker) || (spaced && h.i > 0 && ls[h.i - 1].trim())) return false;
    const before = cand.slice(0, k).reverse().find(sure), after = cand.slice(k + 1).find(sure);
    return (!before || before.t <= h.t) && (!after || h.t <= after.t);
  });
}

// lines the tools add around a transcript
const EDGE = /^(?:Transcribed by https?:\/\/otter\.ai.*|.{1,60} (?:started|stopped) transcription|This editable transcript was computer generated.*|(?:Meeting|Transcription) ended after .*|以上(?:内容)?由\s*AI.{0,40}|.{1,24}(?:开始|停止|结束)了?(?:转录|转写|听录))$/i;
const MEET = /^(?:[📝📖]|This editable transcript was computer generated|(?:Meeting|Transcription) ended after \d)/mu;
/** Cuts off footers from the end and returns them. */
function footers(ls) {
  const out = [];
  for (let i = ls.length - 1, seen = 0; i >= 0 && seen < 5; i--) { const l = ls[i].trim(); if (!l) continue; seen++; if (EDGE.test(l)) { out.unshift(l); ls.length = i; seen = 0; } }
  return out;
}

function fromHeads(ls, heads, skipped) {
  const lines = [];
  skipped.push(...ls.slice(0, heads[0].i).map((l) => l.trim()).filter(Boolean));
  const names = new Set(heads.map((h) => h.speaker)), t0 = heads.every((h) => h.zoom) ? heads[0].t : 0; // Zoom writes the time of day
  heads.forEach((h, k) => {
    const body = ls.slice(h.end + 1, heads[k + 1]?.i ?? ls.length).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
    for (const text of body) {
      const s = /^(.{1,60}) (?:started|stopped) transcription$/.exec(text);
      if (s && names.has(s[1])) { skipped.push(text); continue; }
      lines.push({ speaker: h.speaker, text, t: Math.max(0, Math.round((h.t - t0) * 1000) / 1000) });
    }
  });
  return heads.every((h) => h.zoom) ? mergeConsecutive(lines, LONG) : lines; // live captions come in fragments
}

// ---------- one line per turn ----------
function fromPlain(ls, skipped) {
  const has = (l) => splitNamePrefix(l.trim());
  let first = 0;
  // Google Meet and 飞书妙记 put a summary, the attendees or keywords above the transcript
  const stamp = ls.findIndex((l, i) => ONLY_TIME.test(l.trim()) && has(ls.slice(i + 1).find((x) => x.trim()) || ''));
  const sign = MEET.test(ls.join('\n')), head = ls.findIndex((l) => /^(?:#{1,6}\s+)?(?:📖\s*|\*\*)?(?:Transcript|文字记录|转写内容|文字稿)(?:\*\*)?\s*[:：]?$/i.test(l.trim()));
  if (stamp > 0 && (sign || !ls.slice(0, stamp).some(has))) first = stamp;
  else if (head >= 0 && (sign || ls.slice(0, head).some((l) => /^(?:关键词|Keywords|Attendees|参会人|与会者)\s*[:：]?/i.test(l.trim())))) first = head + 1;
  skipped.push(...ls.slice(0, first).map((l) => l.trim()).filter(Boolean));

  const src = ls.slice(first), found = src.map((l) => has(l));
  // where most turns carry a time, "第一点：…" without one is part of what somebody said
  const timed = found.filter((p) => p && p.t !== undefined), all = found.filter(Boolean), byTime = timed.length >= 3 && timed.length >= all.length * 0.6 && !src.some((l) => ONLY_TIME.test(l.trim()));
  const known = new Set(timed.map((p) => p.speaker));
  const lines = [];
  let pendingT, pendingSpeaker = null; // 单独一行的时间戳;"Name:" 单独一行,下一行才是正文
  src.forEach((raw, i) => {
    const l = raw.replace(/\s+/g, ' ').trim();
    if (!l || l.startsWith('#')) return; // 空行与 # 注释
    if (ONLY_TIME.test(l)) { pendingT = toSeconds(ONLY_TIME.exec(l)[1]); return; }
    let p = found[i];
    if (p && byTime && p.t === undefined && !known.has(p.speaker)) p = null;
    if (p) {
      pendingSpeaker = null;
      if (p.text) lines.push({ speaker: p.speaker, text: p.text, t: p.t ?? pendingT });
      else { pendingSpeaker = p.speaker; if (p.t !== undefined) pendingT = p.t; if (p.t !== undefined) return; }
      if (p.text) pendingT = undefined;
      return;
    }
    if (pendingSpeaker) { lines.push({ speaker: pendingSpeaker, text: l, t: pendingT }); pendingSpeaker = null; pendingT = undefined; return; }
    const prev = lines[lines.length - 1];
    if (prev) prev.text += ' ' + l; else if (all.length > 1) skipped.push(l); // a title or a date above the first turn: nobody said it
    else lines.push({ speaker: null, text: l, t: pendingT });
  });
  return lines;
}

/** Joins the pieces of one speaker; a piece that already ends a sentence is not made longer than `max` characters. */
export function mergeConsecutive(lines, max = Infinity) {
  const out = [];
  for (const l of lines) {
    const prev = out[out.length - 1];
    if (prev && prev.speaker === l.speaker && !(prev.text.length > max && (/[.!?。！？…]$/.test(prev.text) || prev.text.length > 2 * max))) prev.text = `${prev.text} ${l.text}`.trim();
    else out.push({ ...l });
  }
  return out;
}

const LONG = 600; // characters: half an hour of one person talking should not become a single line

/** Which tool most likely wrote it; null when the layout is shared by several. Only used to tell the user what was recognised. */
function guessTool(text, fmt, layout, lines) {
  if (/Transcribed by https?:\/\/otter\.ai/i.test(text)) return 'otter';
  if (MEET.test(text)) return 'meet';
  if (/^.{1,60} started transcription$/m.test(text) || (fmt === 'vtt' && /<v[\s.]/.test(text))) return 'teams';
  if (/^(?:关键词|Keywords)\s*[:：]/m.test(text) && /^(?:文字记录|Transcript)\s*[:：]/m.test(text)) return 'lark';
  if (layout === 'zoom' || (fmt === 'vtt' && /^WEBVTT\s+1\n/.test(text) && lines.some((l) => l.speaker))) return 'zoom';
  if (/^(?:说话人|发言人)\d+\s+\d\d:\d\d:\d\d\s*-->/m.test(text)) return 'iflytek';
  if (fmt === 'plain' && (text.match(/^[^\s:：(（][^:：\n]{0,40}\(\d\d:\d\d:\d\d\): /gm) || []).length > 1) return 'tencent';
  return null;
}

// ---------- the hub's own form: exactly the lines the user checked, names included ----------
const OWN = 'ember.transcript';
/**
 * serializeTranscript({format, lines}) → text that parseTranscriptFile reads back unchanged, whatever the names contain.
 * JSON with one turn on each line, as [name, seconds|null, words]: the hosted hub refuses very long lines, so a turn of
 * more than 4,000 characters goes as several.
 */
export function serializeTranscript({ format = 'plain', lines }) {
  const rows = lines.flatMap(({ speaker, text, t }) => (text.match(/[\s\S]{1,4000}(?=[\s.!?。！？，,]|$)|[\s\S]{1,4000}/g) || []).map((part) => JSON.stringify([speaker, t ?? null, part.trim()])));
  return `{"type":"${OWN}","v":1,"format":${JSON.stringify(format)},"lines":[\n${rows.join(',\n')}\n]}`;
}
function fromOwn(text) {
  if (!/^\s*\{\s*"type"\s*:\s*"ember\.transcript"/.test(text)) return null;
  let d; try { d = JSON.parse(text); } catch { return null; }
  if (d.v !== 1 || !Array.isArray(d.lines)) return null;
  const one = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
  const lines = d.lines.filter(Array.isArray).map(([who, t, text]) => ({ speaker: one(who).slice(0, 80) || 'Unknown', text: one(text), ...(Number.isFinite(t) ? { t } : {}) })).filter((l) => l.text);
  return { format: ['vtt', 'srt'].includes(d.format) ? d.format : 'plain', layout: 'own', lines };
}
const finish = (r, tool, skipped) => {
  const speakers = [...new Set(r.lines.map((l) => l.speaker))];
  return { format: r.format, layout: r.layout, tool, lines: r.lines, speakers, report: { skipped, unnamed: speakers.filter((s) => isUnnamed(s)), unlabelled: r.lines.filter((l) => l.speaker === 'Unknown').length } };
};
/** Gives people their names: {'说话人 1': '何静怡'}. Two labels with one name become one person; an empty name changes nothing. */
export function renameSpeakers(parsed, names) {
  const lines = parsed.lines.map((l) => ({ ...l, speaker: String(names[l.speaker] ?? '').replace(/\s+/g, ' ').trim().slice(0, 60) || l.speaker }));
  return finish({ ...parsed, lines }, parsed.tool, parsed.report?.skipped || []);
}

export function parseTranscriptFile(text, { format } = {}) {
  const own = !format && fromOwn(String(text ?? ''));
  if (own) return finish(own, null, []);
  const src = tidy(text), fmt = format || detectFormat(src), skipped = [];
  let lines, layout = 'subtitles';
  if (fmt === 'plain') {
    const ls = src.split('\n'), foot = footers(ls), heads = findHeads(ls);
    const inline = ls.filter((l) => splitNamePrefix(l.trim())?.text).length;
    if (heads.length >= 2 || (heads.length === 1 && inline <= 1)) { layout = heads.every((h) => h.zoom) ? 'zoom' : 'headers'; lines = fromHeads(ls, heads, skipped); }
    else { layout = 'inline'; lines = fromPlain(ls, skipped); }
    skipped.push(...foot);
  } else lines = mergeConsecutive(fromCues(cues(src)).filter((l) => l.text), LONG); // subtitles split one sentence into many cues; in plain text every line is one utterance
  lines = lines.filter((l) => l.text);
  const tool = guessTool(src, fmt, layout, lines);
  // lines with no speaker at all: labelled Unknown (the gate de-names it like any label)
  for (const l of lines) { if (!l.speaker) l.speaker = 'Unknown'; if (l.t === undefined) delete l.t; }
  return finish({ format: fmt, layout, lines }, tool, skipped);
}

/** Array form: [{speaker, text, t?}]. */
export const parseTranscript = (text, opts) => parseTranscriptFile(text, opts).lines;
