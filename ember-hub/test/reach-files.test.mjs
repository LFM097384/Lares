// Ember Hub · what people already have: transcripts exported by their meeting tools, and minutes pasted into other programs.
// Every fixture has the layout of a real export (or, where it says so, of a description); what is said in them is invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscriptFile as parse, renameSpeakers, serializeTranscript, isUnnamed } from '../../ember/seal/transcript.mjs';
import { FIXTURES } from './fixtures/transcripts.mjs';
import { doc, docx } from './reach.helpers.mjs';
import { zip, openZip, crc32 } from '../web/zip.js';
import { readTranscriptFile, decodeText, documentText, fromFileName } from '../web/filetext.js';

const bytes = (s, enc = 'utf8') => new Uint8Array(Buffer.from(s, enc));
const rejects = (p, code) => assert.rejects(async () => p, (e) => e.code === code, code);

for (const f of FIXTURES) test(`transcript: ${f.name} [${f.from}]`, async () => {
  const text = f.docx ? (await readTranscriptFile(docx(f.docx))).text : f.text, r = parse(text);
  assert.deepEqual(r.speakers, f.speakers);
  assert.deepEqual(r.lines.map((l) => [l.speaker, l.text]), f.lines);
  if (f.times) assert.deepEqual(r.lines.map((l) => l.t), f.times);
  assert.equal(r.tool, f.tool ?? null);
  assert.deepEqual(r.report.unnamed, f.speakers.filter(isUnnamed));
  for (const s of f.skipped || []) assert.ok(r.report.skipped.includes(s), `says that it left out “${s}”: ${JSON.stringify(r.report.skipped)}`);
  // the same text with Windows line endings, and pasted with the trailing spaces gone
  assert.deepEqual(parse(text.replace(/\n/g, '\r\n')).lines, r.lines);
  assert.deepEqual(parse(text.replace(/[ \t]+$/gm, '')).lines, r.lines);
  // and through the form the server receives
  assert.deepEqual(parse(serializeTranscript(r)).lines, r.lines);
});

test('one voice, or none: reported, never presented as a normal transcript', () => {
  const none = parse('The budget is approved.\nWe meet again on Friday.\nBring the figures.');
  assert.deepEqual([none.speakers, none.report.unnamed, none.report.unlabelled], [['Unknown'], ['Unknown'], 1]);
  assert.deepEqual(parse('Unknown Speaker  0:05\nHello all.\n\nUnknown Speaker  0:30\nLet us start.').report.unnamed, ['Unknown Speaker']);
  assert.equal(parse('').lines.length, 0);
});

test('a line that ends in a time is not a speaker; somebody who speaks once is', () => {
  const r = parse('说话人 1 00:02\n我们约在 10:30\n地点还没有定。\n何静怡 00:20\n我可以订房间。\n说话人 1 00:31\n好的，会议目标：把预算定下来。\n第二点：场地。');
  assert.deepEqual(r.lines.map((l) => [l.speaker, l.text]), [['说话人 1', '我们约在 10:30'], ['说话人 1', '地点还没有定。'], ['何静怡', '我可以订房间。'], ['说话人 1', '好的，会议目标：把预算定下来。'], ['说话人 1', '第二点：场地。']]);
  const e = parse("Maya Chen   0:03\nLet's meet at 10:30\nTotal runtime 1:45\n\nTom Okafor   0:20\nNote: bring the list.");
  assert.deepEqual(e.lines.map((l) => l.speaker), ['Maya Chen', 'Maya Chen', 'Tom Okafor']);
});

test('names for numbered speakers: two numbers can be one person, odd names survive the way to the server', () => {
  const p = parse('说话人 1 00:01\n早上好。\n说话人 2 00:05\n大家好。\n说话人 3 00:09\n我补充一点。');
  const r = renameSpeakers(p, { '说话人 1': ' 何静怡 ', '说话人 3': '何静怡', '说话人 2': '' });
  assert.deepEqual([r.speakers, r.report.unnamed], [['何静怡', '说话人 2'], ['说话人 2']]);
  const odd = renameSpeakers(p, { '说话人 1': 'Okafor, Tom: "TJ" [guest] <x>', '说话人 2': '12:30\n李' });
  assert.deepEqual(parse(serializeTranscript(odd)).speakers, ['Okafor, Tom: "TJ" [guest] <x>', '12:30 李', '说话人 3']);
  // the hosted hub refuses lines of more than 8,000 characters (server/public.mjs)
  const long = { lines: [{ speaker: 'A', text: 'word '.repeat(4000).trim() }, { speaker: 'B', text: '字'.repeat(9000), t: 3 }, ...Array.from({ length: 900 }, (_, i) => ({ speaker: 'A', text: `point ${i}`, t: i }))] }, sent = serializeTranscript(long);
  assert.ok(sent.split('\n').every((l) => l.length < 5000)); const back = parse(sent).lines;
  for (const who of ['A', 'B']) assert.equal(back.filter((l) => l.speaker === who).map((l) => l.text).join('').replace(/\s/g, ''), long.lines.filter((l) => l.speaker === who).map((l) => l.text).join('').replace(/\s/g, ''));
  for (const bad of ['{"type":"ember.transcript","v":1,"lines":[["a"],[],[1,2,3]]}', '{"type":"ember.transcript","v":1,"lines":"x"}', '{"type":"ember.transcript"', '{"type":"ember.transcript","v":1,"lines":[null,{"speaker":{},"text":5}]}']) assert.doesNotThrow(() => parse(bad));
});

test('text files: UTF-8, UTF-16 with and without a mark, GBK, Windows-1252', () => {
  const s = '说话人 1 00:01:23\r\n预算批了，下周一开始。\r\n张伟 00:01:30\r\n收到。\r\n';
  const le = bytes(s, 'utf16le'), be = le.slice(); for (let i = 0; i < be.length; i += 2) [be[i], be[i + 1]] = [be[i + 1], be[i]];
  const join = (...x) => new Uint8Array(x.flatMap((y) => [...y]));
  const gbk = join([0xcb, 0xb5, 0xbb, 0xb0, 0xc8, 0xcb], bytes(' 1 00:01\r\n'), [0xd4, 0xa4, 0xcb, 0xe3, 0xc5, 0xfa, 0xc1, 0xcb, 0xa1, 0xa3]); // 说话人 1 00:01 / 预算批了。
  for (const [b, enc] of [[bytes(s), 'utf-8'], [join([0xef, 0xbb, 0xbf], bytes(s)), 'utf-8'], [join([0xff, 0xfe], le), 'utf-16le'], [join([0xfe, 0xff], be), 'utf-16be'], [le, 'utf-16le'], [be, 'utf-16be']]) assert.deepEqual(decodeText(b), { text: s, encoding: enc });
  assert.deepEqual(decodeText(gbk), { text: '说话人 1 00:01\r\n预算批了。', encoding: 'gb18030' });
  assert.deepEqual(decodeText(bytes('René: Voilà, déjà fini.', 'latin1')), { text: 'René: Voilà, déjà fini.', encoding: 'windows-1252' });
});

test('.docx: line breaks, tabs, tables, entities, repeated text boxes, compressed entries', async () => {
  const xml = '<w:document><w:body><w:p><w:pPr><w:tabs><w:tab w:val="x"/></w:tabs></w:pPr><w:r><w:t>Ana</w:t><w:tab/><w:t xml:space="preserve">0:04 </w:t></w:r><w:r><w:br/><w:t>R&amp;D &lt;ok&gt; &#x4F60;</w:t></w:r></w:p><w:p/>'
    + '<mc:AlternateContent><mc:Choice><w:p><w:r><w:t>box</w:t></w:r></w:p></mc:Choice><mc:Fallback><w:p><w:r><w:t>box</w:t></w:r></w:p></mc:Fallback></mc:AlternateContent>'
    + '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>00:01</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>李伟</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p><w:r><w:instrText>PAGE</w:instrText><w:delText>gone</w:delText></w:r></w:p></w:body></w:document>';
  assert.equal(documentText(xml), 'Ana\t0:04 \nR&D <ok> 你\n\nbox\n00:01\t李伟\n\n');
  const { deflateRawSync } = await import('node:zlib');
  const pack = (raw, { full = raw.length, method = 8, flags = 0, name = 'word/document.xml', crc = crc32(raw) } = {}) => { // one deflated entry, with room to lie
    const d = method ? deflateRawSync(raw) : Buffer.from(raw), n = Buffer.from(name), l = Buffer.alloc(30), c = Buffer.alloc(46), e = Buffer.alloc(22);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(flags, 8); c.writeUInt16LE(method, 10); c.writeUInt32LE(crc, 16); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(full, 24); c.writeUInt16LE(n.length, 28);
    e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(1, 8); e.writeUInt16LE(1, 10); e.writeUInt32LE(46 + n.length, 12); e.writeUInt32LE(30 + n.length + d.length, 16);
    return new Uint8Array(Buffer.concat([l, n, d, c, n, e]));
  };
  const body = bytes(doc(['Maya Chen   0:03\nHello.']));
  assert.equal((await readTranscriptFile(pack(body))).text, 'Maya Chen   0:03\nHello.\n');
  // a bomb: 60 MB of the same letter in 60 KB, honest about its size or not
  const bomb = new Uint8Array(60e6).fill(97);
  await rejects(readTranscriptFile(pack(bomb)), 'too-big');
  await rejects(openZip(pack(bomb, { full: 1000 })).read('word/document.xml', { max: 40e6 }), 'too-big');
  await rejects(openZip(pack(new Uint8Array(3e6).fill(97), { full: 500 })).read('word/document.xml', { max: 1e6 }), 'too-big');
  await rejects(readTranscriptFile(pack(body, { flags: 1 })), 'locked');
  await rejects(readTranscriptFile(pack(body, { crc: 1 })), 'damaged');
  await rejects(readTranscriptFile(pack(body).subarray(0, 60)), 'damaged');
});

test('other files are named for what they are', async () => {
  for (const [b, code] of [[bytes('%PDF-1.7'), 'pdf'], [new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1]), 'doc'], [bytes('{\\rtf1 x}'), 'doc'], [zip([['xl/workbook.xml', '']]), 'xlsx'], [zip([['a.txt', 'x']]), 'zip'], [bytes('ID3xxxxxxxx'), 'media'], [bytes('\0\0\0 ftypM4A '), 'media'], [new Uint8Array(0), 'empty'], [bytes('  \n'), 'empty'], [new Uint8Array(500).map((_, i) => (i * 7) % 5), 'binary']]) await rejects(readTranscriptFile(b), code);
});

test('titles and dates from file names', () => {
  for (const [name, title, date] of [
    ['20261208220124-产品周会-转写智能优化版-1.txt', '产品周会', '2026-12-08'], ['20260917071859-网络安全第2次课-逐字稿文本-2.txt', '网络安全第2次课', '2026-09-17'],
    ['GMT20261203-095900_Recording.transcript.vtt', '', '2026-12-03'], ['weekly_sync.en.vtt', 'Weekly sync', null], ['meeting_saved_closed_caption.txt', '', null], ['预算讨论.docx', '预算讨论', null],
    ['Budget review - 2026_12_01 15_30 GMT+1 - Notes by Gemini.docx', 'Budget review', '2026-12-01'], ['kl-weekly.zh.txt', 'Kl weekly', null], ['第12周组会.srt', '第12周组会', null],
  ]) assert.deepEqual(fromFileName(name), { title, date }, name);
});

