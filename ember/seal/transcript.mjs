// Ember Seal · transcript parser, the single source of truth (isomorphic; also served to / imported by ember-hub).
// Formats:
//   WebVTT (Zoom / Teams / Google Meet exports, with <v Name> voice tags or a "Name: text" prefix)
//   SRT (cue number + timing + "Name: text")
//   plain "Name: text" (also full-width "Name：text", "[00:01:02] Name: text", Teams copy-paste "Name  0:03" + body line)
// parseTranscriptFile(text) → { format, lines:[{speaker, text, t?}], speakers:[label] }
// parseTranscript(text)     → lines (the array form the seal CLI / bridge use)
// Subtitle formats merge consecutive cues of one speaker; a line without a speaker continues the previous one;
// blank lines and # comments are ignored.
const TIME_RE = /(\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?/;
const CUE_TIME_RE = /^\s*((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)\s*-->\s*((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)/;

export function toSeconds(ts) {
  if (!ts) return undefined;
  const parts = String(ts).replace(',', '.').split(':').map(Number);
  if (parts.some((n) => Number.isNaN(n))) return undefined;
  let s = 0;
  for (const p of parts) s = s * 60 + p;
  return Math.round(s * 1000) / 1000;
}

const decodeEntities = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const clean = (s) => decodeEntities(String(s).replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();

// "Name: text" / "Name：text" → {speaker, text};说话人名要像个名字(不太长、不是网址或时间)
const NAME_PREFIX_RE = /^\s*(?:\[?\(?((?:\d{1,2}:)?\d{1,2}:\d{2})\]?\)?\s*)?([^:：\[\]<>{}]{1,48}?)\s*(?:\(\s*((?:\d{1,2}:)?\d{1,2}:\d{2})\s*\))?\s*[:：]\s*(.*)$/;
export function looksLikeName(s) {
  const n = String(s || '').trim();
  if (!n || n.length > 48) return false;
  if (/^https?$/i.test(n) || /\/\//.test(n) || /^\d+$/.test(n)) return false;
  if (TIME_RE.test(n) && n.replace(TIME_RE, '').trim() === '') return false;
  if (/[.!?。！？,，;；]$/.test(n)) return false;
  if (/[,，"“”]/.test(n)) return false;
  const words = n.split(/\s+/);
  if (words.length > 5) return false;
  // 句子而非名字:两个以上小写开头的英文词("the plan is")
  if (words.filter((w) => /^[a-z]/.test(w) && !/^(de|van|von|der|da|di|du|la|le|bin|al)$/.test(w)).length > 1) return false;
  // 纯中文名:不超过 12 个字
  if (/^[\u4e00-\u9fff·\s]+$/.test(n) && n.replace(/\s/g, '').length > 12) return false;
  return true;
}

export function splitNamePrefix(line) {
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

// 按空行切 cue,返回 [{start, textLines}]
function cues(text) {
  const out = [];
  const blocks = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n\s*\n/);
  for (const b of blocks) {
    const ls = b.split('\n').filter((l) => l.trim() !== '');
    const ti = ls.findIndex((l) => CUE_TIME_RE.test(l));
    if (ti < 0) continue; // WEBVTT 头、NOTE、STYLE、REGION
    const m = CUE_TIME_RE.exec(ls[ti]);
    out.push({ start: toSeconds(m[1]), textLines: ls.slice(ti + 1) });
  }
  return out;
}

function fromCues(list) {
  const lines = [];
  let last = null; // 上一个说话人(VTT 里同一人的长句常被切成多个 cue,后续 cue 不再带名字)
  for (const c of list) {
    let carry = null;
    for (const raw of c.textLines) {
      let speaker = null, text = null;
      const v = /<v(?:\.[\w.-]+)?\s+([^>]+)>/.exec(raw);
      if (v) { speaker = clean(v[1]); text = clean(raw.replace(/<v[^>]*>/, '')); }
      else {
        const p = splitNamePrefix(clean(raw));
        if (p) { speaker = p.speaker; text = p.text; }
        else text = clean(raw);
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

function fromPlain(text) {
  const lines = [];
  let pendingT; // 单独一行的时间戳(Google Meet 文本导出)
  let pendingSpeaker = null; // Teams 复制粘贴:"Maya Chen   0:03" 下一行才是正文
  for (const raw of String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')) {
    const l = raw.trim();
    if (!l || l.startsWith('#')) continue; // 空行与 # 注释
    if (/^\[?((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)\]?$/.test(l)) { pendingT = toSeconds(l.replace(/[[\]]/g, '')); continue; }
    const teams = /^(.{1,48}?)\s{2,}((?:\d{1,2}:)?\d{1,2}:\d{2})$/.exec(l) || /^(.{1,48}?)\s+((?:\d{1,2}:)?\d{1,2}:\d{2})$/.exec(l);
    if (teams && looksLikeName(teams[1]) && !/[:：]/.test(teams[1])) { pendingSpeaker = teams[1].trim(); pendingT = toSeconds(teams[2]); continue; }
    const p = splitNamePrefix(l);
    if (p) {
      pendingSpeaker = null;
      if (p.text) lines.push({ speaker: p.speaker, text: p.text, t: p.t ?? pendingT });
      else pendingSpeaker = p.speaker; // "Name:" 单独一行,正文在下一行
      pendingT = undefined;
      continue;
    }
    if (pendingSpeaker) { lines.push({ speaker: pendingSpeaker, text: l, t: pendingT }); pendingSpeaker = null; pendingT = undefined; continue; }
    const prev = lines[lines.length - 1];
    if (prev) prev.text += ' ' + l; else lines.push({ speaker: null, text: l, t: pendingT });
  }
  return lines;
}

export function mergeConsecutive(lines) {
  const out = [];
  for (const l of lines) {
    const prev = out[out.length - 1];
    if (prev && prev.speaker === l.speaker) prev.text = `${prev.text} ${l.text}`.trim();
    else out.push({ ...l });
  }
  return out;
}

export function parseTranscriptFile(text, { format } = {}) {
  const fmt = format || detectFormat(text);
  let lines = fmt === 'plain' ? fromPlain(text) : fromCues(cues(text));
  lines = lines.filter((l) => l.text);
  if (fmt !== 'plain') lines = mergeConsecutive(lines); // subtitles split one sentence into many cues; in plain text every line is one utterance
  // lines with no speaker at all: labelled Unknown (the gate de-names it like any label)
  for (const l of lines) { if (!l.speaker) l.speaker = 'Unknown'; if (l.t === undefined) delete l.t; }
  const speakers = [...new Set(lines.map((l) => l.speaker))];
  return { format: fmt, lines, speakers };
}

/** Array form: [{speaker, text, t?}]. */
export const parseTranscript = (text, opts) => parseTranscriptFile(text, opts).lines;
