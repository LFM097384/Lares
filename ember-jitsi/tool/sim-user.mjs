#!/usr/bin/env node
// ember-jitsi · 模拟真人参会者(纯文字,无麦克风):一个 Playwright Chromium 进房间、设显示名、收发会议聊天。
// 和炉灵 bot 共用 JitsiBrowserBridge(同样从目标服务器加载 lib-jitsi-meet),所以不依赖 Jitsi 网页 UI 的 DOM。
//
// 作为模块:live-selfhost.mjs 用 simUser({...})。
// 作为 CLI(手动调试):
//   node ember-jitsi/tool/sim-user.mjs --url https://107-173-80-39.sslip.io --room my-room [--name 测试用户] [--say "@炉灵 同意"]... [--stay 30] [--headful]
// 测试服务器现在用 Let's Encrypt 证书;只有自签证书时才要 EMBER_JITSI_INSECURE_TLS=1(或 JITSI_INSECURE=1)。
import { pathToFileURL } from 'node:url';
import { JitsiBrowserBridge } from '../bridge.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function until(fn, ms, what) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timeout: ${what}`);
    await sleep(200);
  }
}

/**
 * @returns {{name, bridge, pub: Array, priv: Array, peers: Map, leftIds: Set, chat: Array,
 *   join(): Promise<string>, say(text), sayPrivate(id, text), idOf(name), waitPub(re, ms, since), waitPriv(re, ms, since), leave()}}
 */
export function simUser({ url, room, name = '测试用户', headless = true, insecure, fakeAudioWav = null, log = () => {}, onChat = () => {} }) {
  const bridge = new JitsiBrowserBridge({ url, room, name, headless, insecure, fakeAudioWav, log });
  const u = { name, bridge, pub: [], priv: [], chat: [], peers: new Map(), leftIds: new Set() };
  bridge.on('chat', (id, text, isPrivate) => {
    const m = { id, from: u.peers.get(id) ?? id, text, private: isPrivate, at: Date.now() };
    (isPrivate ? u.priv : u.pub).push(m);
    u.chat.push(m);
    onChat(m);
  });
  bridge.on('participant', (id, n) => u.peers.set(id, n));
  bridge.on('name', (id, n) => u.peers.set(id, n));
  bridge.on('left', (id) => u.leftIds.add(id));
  u.join = async () => { const id = await bridge.join(); for (const p of await bridge.participants().catch(() => [])) if (p?.id) u.peers.set(String(p.id), String(p.name ?? '')); return id; };
  const mine = (text, isPrivate, to = null) => { const m = { id: bridge.myId, from: name, to, text, private: isPrivate, at: Date.now(), self: true }; u.chat.push(m); onChat(m); };
  u.say = async (text) => { mine(text, false); await bridge.sendPublic(text); };
  u.sayPrivate = async (id, text) => { mine(text, true, id); await bridge.sendPrivate(id, text); };
  u.idOf = (n) => [...u.peers].find(([, v]) => v === n)?.[0] ?? null;
  u.waitPub = (re, ms = 60000, since = 0) => until(() => u.pub.find((m) => m.at >= since && re.test(m.text)), ms, `${name} public ${re}`);
  u.waitPriv = (re, ms = 60000, since = 0) => until(() => u.priv.find((m) => m.at >= since && re.test(m.text)), ms, `${name} private ${re}`);
  u.addMic = () => bridge.addMic(); // 有 fakeAudioWav 时:开始「说话」(Chromium 假麦从头播放 WAV,循环)
  u.leave = () => bridge.leave();
  return u;
}

async function cli(argv) {
  const o = { name: '测试用户', say: [], stay: 30, headful: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--url') o.url = argv[++i];
    else if (a === '--room') o.room = argv[++i];
    else if (a === '--name') o.name = argv[++i];
    else if (a === '--say') o.say.push(argv[++i]);
    else if (a === '--stay') o.stay = Number(argv[++i]);
    else if (a === '--headful') o.headful = true;
    else throw new Error(`unknown argument ${a}`);
  }
  if (!o.url || !o.room) throw new Error('usage: sim-user.mjs --url https://host --room name [--name n] [--say text]... [--stay s] [--headful]');
  const u = simUser({ url: o.url, room: o.room, name: o.name, headless: !o.headful, log: (m) => process.stderr.write(`[sim] ${m}\n`),
    onChat: (m) => process.stdout.write(`${m.private ? '[私信] ' : ''}${m.from}: ${m.text}\n`) });
  await u.join();
  process.stdout.write(`joined as ${o.name} (${u.bridge.myId})\n`);
  for (const t of o.say) { await sleep(2000); await u.say(t); }
  await sleep(o.stay * 1000);
  await u.leave();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  cli(process.argv.slice(2)).then(() => process.exit(0), (e) => { process.stderr.write(`${e.message}\n`); process.exit(1); });
}
