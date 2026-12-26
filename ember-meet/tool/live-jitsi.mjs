#!/usr/bin/env node
// ember-meet · the whole path against a real Jitsi server, with people made of synthetic speech:
//   link → Ember joins → words, attendance, pause, a question, a parting, a second meeting → minutes (DeepSeek) → published → every personal link opened.
//   node ember-meet/tool/live-jitsi.mjs --server https://…|local [--data <dir>] [--speech <dir>] [--key <deepseek.env>] [--port 4196]
// 'local' = test/fake-jitsi.mjs: a stand-in for the server, with real WebRTC sound between the browsers (a network without UDP cannot reach a real one).
// Windows only (System.Speech). Creates a room with a random name, changes nothing on the server. Writes report.json and the clips under --data.
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JitsiBrowserBridge } from '../../ember-jitsi/bridge.mjs';
import { launchChromium } from '../../ember-jitsi/deps.mjs';
import { client, register, waitReady, seal } from '../../ember-hub/test/helpers.mjs';
import { loadDeepSeekEnv } from '../../ember-hub/server/llm.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const local = arg('server', 'local') === 'local' ? await (await import('../test/fake-jitsi.mjs')).fakeJitsi() : null, server = local?.url ?? arg('server');
const data = path.resolve(arg('data', path.join(REPO, '.data', 'attend-live'))), port = Number(arg('port', 4196)), room = `ember-${randomBytes(5).toString('hex')}`, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), T0 = Date.now();
const say = (s) => console.log(`${((Date.now() - T0) / 1000).toFixed(1).padStart(6)}  ${s}`), results = [], check = (what, ok, detail = '') => { if (detail === undefined) detail = ''; results.push({ what, ok: !!ok, detail: String(detail).slice(0, 300) }); say(`${ok ? 'PASS' : 'FAIL'}  ${what}${detail ? `  (${String(detail).slice(0, 200)})` : ''}`); };
mkdirSync(path.join(data, 'clips'), { recursive: true });

// ---------- what is said ----------
const SAID = {
  a1: ['王强', '大家早上好，我们先过一下社区图书馆的改造。屋顶的维修必须在六月底之前完成，这个时间不能再往后推了。'],
  a2: ['李娜', '好的，那屋顶的维修就定在六月底之前完成。我来联系印刷厂，请他们在周五之前给一份新的海报报价。'],
  a3: ['张伟', '同意。另外，开放日的活动我们改到花园里办，预算是五千元。'],
  off: ['王强', '这一段不要记，供应商下个月可能会换成蓝鲸公司。'],
  a4: ['张伟', '好，继续。下一次例会定在下周二上午十点。'],
  gap: ['李娜', '他们都走了吧，刚才那个火星计划先别提。'],
  b1: ['张伟', '那我们两个单独说一下工资的事。明年的工资预算我建议上调百分之二。'],
  b2: ['李娜', '可以，工资预算上调百分之二。我下周一把工资调整的方案写好发给你。'],
};
const clip = (k) => path.join(data, 'clips', `${k}.wav`);
for (const [k, [, text]] of Object.entries(SAID)) if (!existsSync(clip(k))) execFileSync('pwsh', ['-NoProfile', '-File', path.join(REPO, 'ember-meet', 'sim', 'make-wav.ps1'), '-Lang', 'zh', '-Text', text, '-Out', clip(k), '-RepeatGapSec', '0.3'], { stdio: 'ignore' });

// ---------- people ----------
/** The microphone of a page is whatever __play() puts into it. */
function fakeMic() {
  let c, d; const open = () => { c ??= new AudioContext(); d ??= c.createMediaStreamDestination(); return d.stream; };
  navigator.mediaDevices.getUserMedia = async () => open();
  window.__play = async (b64) => { open(); await c.resume(); const u = Uint8Array.from(atob(b64), (x) => x.charCodeAt(0)), b = await c.decodeAudioData(u.buffer), s = c.createBufferSource(); s.buffer = b; s.connect(d); s.start(); await new Promise((r) => { s.onended = r; }); };
}
const chrome = await launchChromium({ headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--disable-features=LocalNetworkAccessChecks', ...(local ? ['--allow-loopback-in-peer-connection'] : [])] });
const chat = [];
async function person(name, mic) {
  const b = new JitsiBrowserBridge({ url: server, room, name, tapAudio: true, browser: { newContext: async (o) => { const c = await chrome.newContext(o); await c.addInitScript(fakeMic); return c; } } }); // they listen too, as people do
  b.on('chat', (id, text) => { if (name === '张伟') { chat.push(text); say(`chat: ${text}`); } });
  await b.join(); if (mic) await b.addMic(); say(`${name} is in`); return b;
}
const P = {}, speak = async (k) => { const [who, text] = SAID[k]; say(`${who}: ${text}`); await P[who].page.evaluate((x) => window.__play(x), readFileSync(clip(k)).toString('base64')); await sleep(900); };

// ---------- the hub ----------
const cfg = loadDeepSeekEnv(arg('key', path.join(REPO, '.data', 'ember-hub', 'deepseek.env')));
const hub = spawn(process.execPath, [path.join(REPO, 'ember-hub', 'index.mjs')], { env: { ...process.env, EMBER_HUB_PORT: String(port), EMBER_HUB_DATA: path.join(data, 'hub'), EMBER_HUB_NO_OPEN: '1', ...(arg('speech') ? { EMBER_HUB_SPEECH: arg('speech') } : {}), EMBER_JITSI_HOSTS: new URL(server).host, ...(local ? { EMBER_CHROMIUM_ARGS: '--allow-loopback-in-peer-connection' } : {}), LARES_AI_LLM_KEY: cfg.key, LARES_AI_LLM_BASE_URL: cfg.baseUrl, LARES_AI_LLM_MODEL: cfg.model }, stdio: ['ignore', 'pipe', 'pipe'] });
const hubLog = []; for (const s of [hub.stdout, hub.stderr]) s.on('data', (d) => { hubLog.push(String(d)); process.stdout.write(String(d).replace(/^/gm, '        | ').replace(/ {8}\| $/, '')); });
const done = async (code) => { for (const b of Object.values(P)) await b.leave().catch(() => {}); await chrome.close(); hub.kill(); writeFileSync(path.join(data, 'report.json'), JSON.stringify({ server, room, results, chat }, null, 1)); say(`${results.filter((r) => r.ok).length}/${results.length} checks passed`); process.exit(code); };
process.on('unhandledRejection', (e) => { console.error(e); void done(1); });
for (let i = 0; i < 60; i++) { if (await fetch(`http://127.0.0.1:${port}/api/config`).then((r) => r.ok, () => false)) break; await sleep(250); }
const c = client(`http://127.0.0.1:${port}`), me = await register(c, 'me');
const until = async (what, fn, ms = 60_000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) { check(what, false, 'timed out'); await done(1); } await sleep(300); } };
let id = null; const visit = async () => (await c.call(`/api/attend/${id}`)).data;

setInterval(async () => { const v = id && await visit().catch(() => null); if (v?.people) say(`     [${v.state}] ${v.people.map((p) => `${p.name}${p.here ? '' : '(gone)'}`).join(' ')}; last: ${v.tail.at(-1)?.text ?? '-'}`); }, 10_000).unref();
P['张伟'] = await person('张伟', true); P['李娜'] = await person('李娜', true); P['王强'] = await person('王强', true);
const r = await c.call('/api/attend', { method: 'POST', body: { text: `会议主题：图书馆例会\n${server}/${room}`, lang: 'zh', me: '张伟' } }); if (r.status !== 201) { check('the link is accepted', false, JSON.stringify(r)); await done(1); }
id = r.data.id; await until('Ember joins', async () => (await visit()).state === 'in'); check('Ember joins from the pasted link', true);
await until('it introduces itself', () => chat.some((x) => /Ember 纪要.*不保留录音.*Ember 离开/.test(x))); check('it says what it does and how to send it away', true);
P['陈静'] = await person('陈静', false); await sleep(1500);
await speak('a1'); await speak('a2'); await speak('a3'); await sleep(9000);
await until('the words are there', async () => (await visit()).tail.length >= 3, 40_000); const n0 = chat.length; await P['李娜'].sendPublic('Ember 刚才屋顶定的什么时候完成？'); await P['李娜'].sendPublic('今天天气不错'); const ans = await until('it answers', () => chat.slice(n0).find((x) => !/^(?:Ember 刚才|今天)/.test(x)), 40_000);
check('it answers from the meeting, without a name', /六月/.test(ans) && !/张伟|李娜|王强/.test(ans), ans);
await P['王强'].sendPublic('Ember 暂停'); await until('pause', async () => (await visit()).state === 'paused'); await sleep(1000); await speak('off'); await P['王强'].sendPublic('Ember 继续'); await until('resume', async () => (await visit()).state === 'in'); await sleep(500);
await speak('a4'); await sleep(2500);
await P['王强'].leave(); await P['陈静'].leave(); say('王强 and 陈静 leave'); await until('it stops when the group falls apart', async () => (await visit()).state === 'parted'); check('several leave: it stops listening and asks', true, chat.at(-1));
await speak('gap'); await P['李娜'].sendPublic('Ember 继续'); await until('goes on apart', async () => (await visit()).state === 'in'); await sleep(700);
await speak('b1'); await speak('b2'); await sleep(2500); const live = await visit(); say(`live page: ${JSON.stringify(live.people)} ${live.tail.length} sentences`);
await P['张伟'].leave(); await P['李娜'].leave(); say('everybody leaves'); await until('it leaves when alone', async () => !['in', 'paused', 'parted'].includes((await visit()).state), 90_000); check('it leaves when it is alone', true);
const end = await until('handed over', async () => { const v = await visit(); return ['done', 'naming', 'held', 'failed'].includes(v.state) && v; }, 120_000);
check('nobody has to be named by hand', end.state === 'done', `${end.state} ${end.why || ''}`); check('two meetings', end.meetings?.length === 2, JSON.stringify(end.meetings));
check('nothing of its own is left on the disk', !existsSync(path.join(data, 'hub', 'attend', id)) && !readdirSync(path.join(data, 'hub'), { recursive: true }).some((f) => /\.(?:pcm|wav)$/.test(f)));

// ---------- minutes, published, opened ----------
const out = [];
for (const m of end.meetings || []) {
  const d = await waitReady(c, m.id, 300_000); check(`minutes ready for review: ${m.title}`, d.status === 'review', d.error || d.status); if (d.status !== 'review') continue;
  const box = (await c.call(`/api/meetings/${m.id}/draft`)).data.box, { source } = await seal.openBox(me, box, { context: `draft:${m.id}` });
  const people = [...new Set([...source.speakers, ...(source.present || [])])].filter((n) => n !== '张伟'), ids = []; for (const name of people) ids.push({ name, spoke: source.speakers.includes(name), id: await seal.generateIdentity({ name: '' }) });
  const p = await c.call(`/api/meetings/${m.id}/publish`, { method: 'POST', body: { source, decisions: [], recipients: ids.map((x) => ({ label: x.spoke ? x.name : null, pub: seal.publicIdentity(x.id) })) } }); check(`published: ${m.title}`, p.status === 200, JSON.stringify(p.data));
  const a = (await fetch(`http://127.0.0.1:${port}/api/v/${m.id}`).then((x) => x.json())), views = []; for (const x of ids) { const v = await seal.openArtefact(a, x.id); views.push(JSON.stringify(v)); }
  check(`every personal link opens: ${people.join('、')}`, views.length === people.length && views.every((v) => v.length > 100));
  out.push({ title: m.title, level: m.level, speakers: source.speakers, present: source.present, attended: source.attended, items: source.items.map((i) => i.text ?? i.public ?? i.orig), all: JSON.stringify(source) + JSON.stringify(a) + views.join('') });
}
if (out.length === 2) {
  const [a, b] = out;
  check('first meeting: roof, poster, garden', /屋顶|维修/.test(a.all) && /海报|报价/.test(a.all) && /花园/.test(a.all)); check('first meeting: everybody present, also the one who said nothing', ['张伟', '李娜', '王强', '陈静'].every((n) => a.present.includes(n)), a.present.join('、'));
  check('second meeting: only the two', b.present.length === 2 && ['张伟', '李娜'].every((n) => b.present.includes(n)), b.present.join('、')); check('second meeting: the salary budget', /工资/.test(b.all));
  check('the first says nothing of the second', !/工资|百分之二|2%/.test(a.all)); check('the second says nothing of the first', !/屋顶|海报|花园/.test(b.all) && !/王强|陈静/.test(b.all));
  check('nothing from the pause, nothing from between', !/蓝鲸|供应商|火星/.test(a.all + b.all));
}
for (const o of out) { delete o.all; say(JSON.stringify(o)); } results.push({ what: 'minutes', ok: true, detail: JSON.stringify(out) });
check('the hub log quotes nobody', !/屋顶|工资|张伟|李娜/.test(hubLog.join('')));
await done(results.every((x) => x.ok) ? 0 : 1);
