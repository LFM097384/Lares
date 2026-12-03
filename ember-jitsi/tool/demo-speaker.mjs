#!/usr/bin/env node
// ember-jitsi · 演示用模拟参会者「Demo Speaker」:进房间,等到有一个真人(不是 Ember / 炉灵,也不是自己)在场,
// 再等几秒,用 Chromium 假麦把 WAV 念一遍(念完静音,不循环),然后留在会里;Ember 离会、房间里没别人超过 --idle-sec、
// 或到 --max-min 就自己走。邀请页的「Add a demo speaker」和 deploy/ember-test/demo-check.sh 用它。
//
//   node ember-jitsi/tool/demo-speaker.mjs --url https://107-173-80-39.sslip.io --room r --wav .data/ember-meet/demo-en.wav
//        [--name "Demo Speaker"] [--wait-human-sec 600] [--lead-sec 4] [--idle-sec 90] [--max-min 60] [--headful]
// stdout:一行一个 JSON 事件 {ev:'speaker', state: joined|waiting|speaking|done|left, …}(没有会话文字)。
// stdin {"cmd":"stop"} / SIGTERM → 离会。
import { readFileSync } from 'node:fs';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import { simUser } from './sim-user.mjs';

const BOT_NAMES = new Set(['ember', '炉灵']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/// PCM WAV 时长(秒):找 fmt 的 byteRate 和 data 块长度
export function wavSeconds(buf) {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new Error('not a WAV file');
  let off = 12;
  let byteRate = 0;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === 'fmt ') byteRate = buf.readUInt32LE(off + 16);
    if (id === 'data') { if (!byteRate) throw new Error('WAV without fmt chunk'); return Math.min(size, buf.length - off - 8) / byteRate; }
    off += 8 + size + (size % 2);
  }
  throw new Error('WAV without data chunk');
}

export function parseArgs(argv) {
  const o = { name: 'Demo Speaker', waitHumanSec: 600, leadSec: 4, idleSec: 90, maxMin: 60, headful: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = () => { if (i + 1 >= argv.length) throw new Error(`missing value for ${a}`); return argv[++i]; };
    if (a === '--url') o.url = v();
    else if (a === '--room') o.room = v();
    else if (a === '--wav') o.wav = v();
    else if (a === '--name') o.name = v();
    else if (a === '--wait-human-sec') o.waitHumanSec = Number(v());
    else if (a === '--lead-sec') o.leadSec = Number(v());
    else if (a === '--idle-sec') o.idleSec = Number(v());
    else if (a === '--max-min') o.maxMin = Number(v());
    else if (a === '--headful') o.headful = true;
    else throw new Error(`unknown argument ${a}`);
  }
  if (!o.url || !o.room || !o.wav) throw new Error('usage: demo-speaker.mjs --url https://host --room name --wav file.wav [--name n] [--wait-human-sec s] [--lead-sec s] [--idle-sec s] [--max-min m] [--headful]');
  return o;
}

async function main(argv) {
  const o = parseArgs(argv);
  const out = (ev) => process.stdout.write(`${JSON.stringify({ ev: 'speaker', ...ev })}\n`);
  const secs = wavSeconds(readFileSync(o.wav));
  const u = simUser({ url: o.url, room: o.room, name: o.name, headless: !o.headful, fakeAudioWav: o.wav, log: (m) => process.stderr.write(`[demo-speaker] ${m}\n`) });
  let stopping = false;
  const stop = async (why) => { if (stopping) return; stopping = true; out({ state: 'left', why }); try { await u.leave(); } catch { /* */ } process.exit(0); };
  process.once('SIGTERM', () => stop('sigterm'));
  process.once('SIGINT', () => stop('sigint'));
  readline.createInterface({ input: process.stdin }).on('line', (l) => { try { if (JSON.parse(l)?.cmd === 'stop') stop('stop'); } catch { /* */ } });
  setTimeout(() => stop('max_duration'), o.maxMin * 60_000).unref();
  await u.join();
  out({ state: 'joined', wavSec: Math.round(secs) });
  const others = () => [...u.peers].filter(([id]) => !u.leftIds.has(id) && id !== u.bridge.myId).map(([, n]) => String(n ?? ''));
  const humans = () => others().filter((n) => !BOT_NAMES.has(n.trim().toLowerCase()));
  const botHere = () => others().some((n) => BOT_NAMES.has(n.trim().toLowerCase()));
  out({ state: 'waiting' });
  const deadline = Date.now() + o.waitHumanSec * 1000;
  while (!(humans().length && botHere())) {
    if (Date.now() > deadline) return stop('no_human');
    await sleep(500);
  }
  await sleep(o.leadSec * 1000);
  out({ state: 'speaking', sec: Math.round(secs) });
  await u.addMic();
  await sleep(secs * 1000 + 500);
  try { await u.bridge.muteMic(); } catch { /* */ }
  out({ state: 'done' });
  // 留在会里,直到 Ember 走了 / 房间里没别的真人超过 idleSec
  let idleSince = null;
  for (;;) {
    await sleep(1000);
    if (!botHere()) return stop('ember_left');
    if (humans().length) idleSince = null;
    else if ((idleSince ??= Date.now()) && Date.now() - idleSince > o.idleSec * 1000) return stop('room_empty');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((e) => { process.stdout.write(`${JSON.stringify({ ev: 'speaker', state: 'error', message: String(e.message).slice(0, 200) })}\n`); process.exit(1); });
}
