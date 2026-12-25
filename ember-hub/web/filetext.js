// Ember Hub · a file from a meeting tool → its text. .docx, and text in UTF-8, UTF-16 or GBK. Nothing leaves the browser here.
import { openZip } from './zip.js';

const fail = (code) => { throw Object.assign(new Error(code), { code }); };
export const MAX_FILE = 30e6, MAX_XML = 40e6, MAX_TEXT = 4e6;
const starts = (b, ...x) => x.every((v, i) => v === null || b[i] === v);

/** decodeText(bytes) → {text, encoding}. Chinese tools on Windows still write GBK; Notepad writes UTF-16. */
export function decodeText(b) {
  const as = (enc, from = 0) => ({ text: new TextDecoder(enc).decode(b.subarray(from)), encoding: enc });
  if (starts(b, 0xef, 0xbb, 0xbf)) return as('utf-8', 3);
  if (starts(b, 0xff, 0xfe)) return as('utf-16le', 2);
  if (starts(b, 0xfe, 0xff)) return as('utf-16be', 2);
  // UTF-16 without a mark: digits, spaces and line breaks leave a zero in every second byte
  let even = 0, odd = 0; const n = Math.min(b.length, 4000);
  for (let i = 0; i < n; i++) if (b[i] === 0) { if (i % 2) odd++; else even++; }
  if (odd + even > n * 0.02) { if (odd > even * 10) return as('utf-16le'); if (even > odd * 10) return as('utf-16be'); fail('binary'); }
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(b), encoding: 'utf-8' }; } catch { /* not UTF-8 */ }
  // GBK puts most of its bytes in high pairs; an accented letter in a Western file stands alone
  let high = 0, paired = 0;
  for (let i = 0; i < b.length; i++) if (b[i] >= 0x80) { high++; if (i + 1 < b.length && b[i + 1] >= 0xa1) { high++; paired += 2; i++; } }
  return as(paired >= high * 0.6 ? 'gb18030' : 'windows-1252');
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (s) => s.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(\w+));/gi, (all, x, d, n) => { if (n) return ENT[n] ?? all; const c = parseInt(x || d, x ? 16 : 10); return c <= 0x10ffff ? String.fromCodePoint(c) : ''; });
/** The text of word/document.xml: one line per paragraph and per line break (Teams puts a whole turn in one paragraph), table cells separated by tabs. */
export function documentText(xml) {
  const TOKEN = /<(\/?)(?:w:(pPr|p|t|tab|br|cr|tc|tr)|mc:(Fallback))(?=[\s/>])[^>]*?(\/?)>|<[^>]*>|([^<]+)/g;
  let out = '', inT = false, props = 0, dup = 0, cell = 0, m;
  while ((m = TOKEN.exec(xml))) {
    const [, close, w, mc, self, text] = m;
    if (text !== undefined) { if (inT && !dup) out += unescape(text); continue; }
    if (mc) { if (!self) dup += close ? -1 : 1; continue; } // the same text box again, for old programs
    if (dup || !w) continue;
    if (w === 'pPr') { if (!self) props += close ? -1 : 1; } // <w:tab/> in here is a tab stop, not a character
    else if (w === 't') inT = !close && !self;
    else if (w === 'tc') { if (close) { cell--; out = `${out.replace(/ +$/, '')}\t`; } else if (!self) cell++; }
    else if (w === 'tr') { if (close) out = `${out.replace(/\t+$/, '')}\n`; }
    else if (w === 'p') { if (close || self) out += cell > 0 ? ' ' : '\n'; }
    else if (!props && !close) out += w === 'tab' ? '\t' : cell > 0 ? ' ' : '\n';
  }
  return out;
}

/** readTranscriptFile(bytes) → Promise<{text, kind:'docx'|'text', encoding?}>; throws {code}, each with its own explanation in the import page. */
export async function readTranscriptFile(b) {
  if (!b.length) fail('empty');
  if (b.length > MAX_FILE) fail(isMedia(b) ? 'media' : 'too-big');
  let r;
  if (starts(b, 0x50, 0x4b, 3, 4)) {
    const z = openZip(b);
    if (!z.names.includes('word/document.xml')) fail(z.names.some((n) => n.startsWith('xl/')) ? 'xlsx' : 'zip');
    r = { text: documentText(new TextDecoder().decode(await z.read('word/document.xml', { max: MAX_XML }))), kind: 'docx' };
  } else if (starts(b, 0x25, 0x50, 0x44, 0x46)) fail('pdf');
  else if (starts(b, 0xd0, 0xcf, 0x11, 0xe0)) fail('doc');
  else if (starts(b, 0x7b, 0x5c, 0x72, 0x74, 0x66)) fail('doc'); // RTF: 讯飞听见 and others name it .doc
  else if (isMedia(b)) fail('media');
  else r = { kind: 'text', ...decodeText(b) };
  if (r.text.length > MAX_TEXT) fail('too-big');
  if (!r.text.trim()) fail('empty');
  return r;
}
const isMedia = (b) => starts(b, 0x49, 0x44, 0x33) || starts(b, 0xff, 0xfb) || starts(b, 0xff, 0xf3) || starts(b, null, null, null, null, 0x66, 0x74, 0x79, 0x70) || starts(b, 0x52, 0x49, 0x46, 0x46) || starts(b, 0x4f, 0x67, 0x67, 0x53) || starts(b, 0x1a, 0x45, 0xdf, 0xa3) || starts(b, 0x66, 0x4c, 0x61, 0x43);

/** What a file name says: '20261208220124-周会-转写智能优化版-1.txt' → {title:'周会', date:'2026-12-08'} */
export function fromFileName(name) {
  let s = String(name).replace(/\.(?:transcript|cc)?\.?(?:vtt|srt|txt|md|docx)$/i, '').replace(/\.(?:zh|en)$/i, ''), date = null;
  const valid = (y, m, d) => (+y > 2000 && +y < 2100 && +m >= 1 && +m <= 12 && +d >= 1 && +d <= 31 ? `${y}-${m}-${d}` : null);
  s = s.replace(/(20\d\d)[-_./年]?(\d\d)[-_./月]?(\d\d)日?(?:[-_T ]*\d{2}[-_:时]?\d{2}(?:[-_:分]?\d{2})?)?(?!\d)(?:\s*GMT[+-]\d+)?/, (all, y, m, d) => { date = valid(y, m, d); return date ? ' ' : all; });
  s = s.replace(/^\s*GMT\b/, '').replace(/[-_ ]*(?:转写智能优化版|逐字稿文本|逐字稿|转写文本|文字记录|语音转文字|原文)(?:[-_ ]*\d+)?\s*$/, '').replace(/[-_ ]+(?:Transcript|Meeting Recording|Recording|Notes by Gemini|otter[_ .]ai|\(\d+\))\s*$/gi, '').replace(/\((?:\s*GMT[+-]\d+\s*)?\)/, '');
  s = s.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(?:transcript|recording|meeting saved closed caption|audio transcript)$/i.test(s)) s = '';
  return { title: s.replace(/^[a-z]/, (c) => c.toUpperCase()), date };
}
