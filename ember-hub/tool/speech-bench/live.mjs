#!/usr/bin/env node
// Speech bench · one real meeting through the real product, in real time: a browser records it (fake microphone, generated computer sound),
// the real models listen, voices get names, DeepSeek writes the minutes, links are published. Then the same meeting from its reference text.
//   node ember-hub/tool/speech-bench/live.mjs --meeting R8001_M8004 --port 4194 --data .data/hub-record-bench/live --speech <dir> [--minutes 26]
// Nothing is played and no real microphone is opened: the devices are Chromium's fakes, fed from the corpus.
import path from 'node:path';
import { mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, createReadStream, statSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import * as R from './refs.mjs';
import { AUDIO, DATA } from './sets.mjs';
import { spreadWords } from './meeting.mjs';
import { createHub } from '../../server/app.mjs';
import { makeEngine } from '../../server/record/engine.mjs';
import { loadDeepSeekEnv, makeLLM } from '../../server/llm.mjs';
import { launchChromium } from '../../../ember-jitsi/deps.mjs';

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : process.argv[i + 1]; };
const id = arg('meeting', 'R8001_M8004'), dir = path.resolve(arg('data', path.join(DATA, 'hub-record-bench', 'live'))), speech = path.resolve(arg('speech', path.join(DATA, 'hub-record-bench', 'speech'))), port = Number(arg('port', 4194));
const NAMES = ['林晓雨', '高志远', '宋佳宁', '韩明轩', '田雅文'], wavOf = (pcm) => { const b = Buffer.alloc(44 + pcm.length * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + pcm.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(pcm.length * 2, 40); for (let i = 0; i < pcm.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm[i] * 32767))), 44 + i * 2); return b; };
mkdirSync(dir, { recursive: true });

// the first person of the meeting is "me" at the microphone; everybody else comes out of the computer
const near = path.join(AUDIO, 'Eval_Ali', 'Eval_Ali_near', 'audio_dir'), heads = readdirSync(near).filter((f) => f.startsWith(id)), people = heads.map((f) => /SPK\d+/.exec(f)[0]);
const pcm = heads.map((f) => R.readWav(path.join(near, f))), len = Math.min(...pcm.map((p) => p.length), Number(arg('minutes', 1e9)) * 960000), sys = new Float32Array(len);
// everybody sat in one room, so each headset also hears the others; on a call that does not happen. --bleed keeps it (like a loudspeaker next to the microphone)
const grid = R.textGrid(path.join(AUDIO, 'Eval_Ali', 'Eval_Ali_far', 'textgrid_dir', `${id}.TextGrid`)); if (!process.argv.includes('--bleed')) { const own = grid.filter((u) => u.who.includes(people[0])), keep = new Uint8Array(len); for (const u of own) keep.fill(1, Math.max(0, Math.round((u.from - 0.3) * 16000)), Math.round((u.to + 0.3) * 16000)); for (let i = 0; i < len; i++) if (!keep[i]) pcm[0][i] *= 0.02; }
for (const p of pcm.slice(1)) for (let i = 0; i < len; i++) sys[i] += p[i] * 0.8;
writeFileSync(path.join(dir, 'mic.wav'), wavOf(pcm[0].subarray(0, len))); writeFileSync(path.join(dir, 'sys.wav'), wavOf(sys));
const ref = grid.filter((u) => u.from < len / 16000), nameOf = (who) => NAMES[people.indexOf(/SPK\d+/.exec(who)[0])];

const cfg = loadDeepSeekEnv(path.join(DATA, 'ember-hub', 'deepseek.env')), llm = makeLLM({ cfg }), log = (s) => console.log(`  [hub] ${s}`);
const engine = makeEngine({ dir: speech, log }), hub = await createHub({ dataDir: path.join(dir, 'data'), llm, engine, log }); await hub.listen(port);
const files = http.createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'audio/wav', 'Access-Control-Allow-Origin': '*', 'Content-Length': statSync(path.join(dir, 'sys.wav')).size }); createReadStream(path.join(dir, 'sys.wav')).pipe(r); }); await new Promise((ok) => files.listen(0, '127.0.0.1', ok));
console.log(`${id}: ${people.length} people, ${(len / 960000).toFixed(1)} min, hub on ${port}, llm ${llm.mode}`);
const browser = await launchChromium({ headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${path.join(dir, 'mic.wav')}%noloop`, '--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['microphone'] }); await ctx.addInitScript(() => { localStorage.setItem('eh.lang', 'zh'); });
await ctx.addInitScript((url) => { navigator.mediaDevices.getDisplayMedia = async () => { const c = new AudioContext({ sampleRate: 16000 }), b = await c.decodeAudioData(await (await fetch(url)).arrayBuffer()), s = c.createBufferSource(), d = c.createMediaStreamDestination(); s.buffer = b; s.connect(d); s.start(); window.__keep = [c, s, d]; return d.stream; }; }, `http://127.0.0.1:${files.address().port}/`);
const p = await ctx.newPage(); p.on('dialog', (d) => d.accept()); p.on('pageerror', (e) => console.log('  [page]', String(e)));
const shot = (n) => p.screenshot({ path: path.join(dir, `${n}.png`), fullPage: true }), wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const out = arg('shots') ? path.resolve(arg('shots')) : null; if (out) mkdirSync(out, { recursive: true });

await p.goto(`http://127.0.0.1:${port}/new`); await p.click('#rec-start'); await p.waitForSelector('#recording', { timeout: 60_000 });
const t0 = Date.now(), rid = p.url().split('/').at(-1), rec = () => hub.recs.live.get(rid); let rss = 0, cpu0 = null, lag = [];
const memory = () => { try { const pids = engine.pids(); if (!pids.length) return; const [m, c] = execFileSync('powershell', ['-NoProfile', '-Command', `$p = Get-Process -Id ${pids.join(',')} -ErrorAction SilentlyContinue; "$(($p | Measure-Object WorkingSet64 -Sum).Sum) $(($p | Measure-Object CPU -Sum).Sum)"`], { encoding: 'utf8' }).trim().split(' ').map(Number); rss = Math.max(rss, m / 2 ** 20); cpu0 ??= c; cpu0 = Math.max(cpu0, c); } catch { /* */ } };
while ((Date.now() - t0) / 1000 < len / 16000 + 1) { await wait(20_000); memory(); const v = hub.recs.view(rec()); lag.push(v.seconds * (1 - v.heard)); if (lag.length % 9 === 0) { console.log(`  ${Math.round(v.seconds)} s recorded, text ${Math.round(lag.at(-1))} s behind, workers ${Math.round(rss)} MB, ${Math.round(cpu0 || 0)} CPU s`); await shot('recording'); } }
const recorded = rec().samples / 16000, t1 = Date.now(); await p.click('#rec-finish'); await p.waitForSelector('#naming', { timeout: 600_000 });
console.log(`finished: ${recorded.toFixed(0)} s recorded; names page ${((Date.now() - t1) / 1000).toFixed(1)} s after the click; text at most ${Math.max(...lag).toFixed(0)} s behind; workers ${Math.round(rss)} MB, ${(cpu0 / recorded).toFixed(3)} CPU s per second`);
const lines = hub.recs.lines(rec()); writeFileSync(path.join(dir, 'lines.json'), JSON.stringify(lines, null, 1)); await shot('names');
// who is who: what a person would hear, taken from the reference
const words = spreadWords(ref), tally = {}; for (const l of lines) for (const w of words) { const m = (w.from + w.to) / 2; if (m >= l.from && m <= l.to) { const n = nameOf(w.who); (tally[l.voice] ||= {})[n] = (tally[l.voice][n] || 0) + 1; } }
for (const i of await p.locator('.v-name').all()) { const v = await i.getAttribute('data-voice'), best = v === 'me' ? NAMES[0] : Object.entries(tally[v] || {}).filter(([n]) => n !== NAMES[0]).sort((a, b) => b[1] - a[1])[0]?.[0]; console.log(`  voice ${v}: ${JSON.stringify(tally[v] || {})} → ${best}`); if (best && await i.isVisible()) await i.fill(best); }
await wait(800); await p.fill('#nm-title', '会议（录音）'); await shot('named'); const pcmFile = path.join(dir, 'data', 'recordings', rid, 'audio.pcm'); console.log('  audio on disk before:', existsSync(pcmFile) && statSync(pcmFile).size);
writeFileSync(path.join(dir, 'transcript.txt'), hub.recs.transcript(rec(), JSON.parse(readFileSync(path.join(dir, 'data', 'recordings', rid, 'edits.json'), 'utf8')), 'zh').text);
const t2 = Date.now(); await p.click('#nm-go'); await p.waitForURL(/\/m\//); console.log('  audio on disk after:', existsSync(pcmFile), readdirSync(path.join(dir, 'data', 'recordings')));
async function review(file) { await p.waitForSelector('.rblock', { timeout: 900_000 }); await wait(500); const text = await p.evaluate(() => [...document.querySelectorAll('.rblock')].map((b) => `${b.querySelector('.kind-h')?.textContent || ''}\t${b.querySelector('.rtext').textContent}`).join('\n')); writeFileSync(path.join(dir, file), text); return text.split('\n').length; }
console.log(`  minutes: ${await review('minutes-recorded.txt')} points, ${((Date.now() - t2) / 1000).toFixed(0)} s after confirming`); await shot('review');
await p.goto(`${p.url()}/share`); await p.click('#publish'); await p.waitForFunction(() => /\/v\/[\w-]+#k=/.test(document.body.innerHTML), null, { timeout: 60_000 }); const link = await p.evaluate(() => /https?:\/\/[^"<\s]*\/v\/[\w-]+#k=[\w-]+/.exec(document.body.innerHTML)[0]);
const guest = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage(); await guest.goto(link); await guest.waitForSelector('#minutes .block', { timeout: 30_000 }); console.log(`  published; a personal link opens with ${await guest.locator('#minutes .block').count()} points`); await guest.screenshot({ path: path.join(dir, 'personal.png') });
// the same meeting from its reference text
const turns = []; for (const u of ref) { const n = nameOf(u.who), last = turns.at(-1); if (last?.n === n) last.t += u.text; else turns.push({ n, t: u.text }); } const reference = turns.map((x) => `${x.n}：${x.t}`).join('\n'); writeFileSync(path.join(dir, 'reference.txt'), reference);
await p.goto(`http://127.0.0.1:${port}/new`); await p.fill('#transcript', reference); await p.waitForSelector('#new-rest:not([hidden])'); await p.selectOption('#me-seat', NAMES[0]); await p.fill('#title', '会议（参考文本）'); await p.click('#process'); await p.waitForURL(/\/m\//); console.log(`  from the reference: ${await review('minutes-reference.txt')} points`);
const a = R.count(R.tokens(ref.map((u) => u.text).join('')), R.tokens(lines.map((l) => l.text).join(''))); console.log(`  text error over the whole meeting, overlaps included: ${(100 * a.errors / a.n).toFixed(1)}%`);
await browser.close(); files.close(); await hub.close(); rmSync(path.join(dir, 'mic.wav')); rmSync(path.join(dir, 'sys.wav')); process.exit(0);
