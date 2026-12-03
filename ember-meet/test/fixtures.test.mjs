// 夹具测试(Playwright 无头 Chromium + test/fixtures/*.html,离线):
// Teams adapter 的入会流程(启动页 → 预加入 → 大厅 → 放行 / 拒绝)、开字幕、读字幕(逐词变长 / 多人 / 重渲染)、
// 聊天读写,以及 driver 把这些串起来交给 port。找不到 Playwright 时整组 skip(不算失败)。
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launchChromium } from '../../ember-jitsi/deps.mjs';
import { teamsAdapter } from '../adapters/teams.mjs';
import { createDriver } from '../driver.mjs';
import { PROBE_SOURCE } from '../adapters/util.mjs';
import { dumpPage, listControls } from '../dump.mjs';
import * as TS from '../adapters/teams-selectors.mjs';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';

const FX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const fx = (name, q = '') => `${pathToFileURL(path.join(FX, name)).href}${q ? `?${q}` : ''}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 5000, what = 'condition') {
  const t0 = Date.now();
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error(`timeout: ${what}`); await sleep(25); }
}

let browser = null;
let skip = false;
try { browser = await launchChromium({ headless: true }); } catch (e) { skip = `Playwright/Chromium unavailable: ${e.message.split('\n')[0]}`; }
test.after(async () => { await browser?.close(); });

async function newPage(t) {
  const ctx = await browser.newContext({ locale: 'en-US' });
  await ctx.addInitScript(PROBE_SOURCE);
  t.after(() => ctx.close());
  return ctx.newPage();
}

const quiet = { stepMs: 60 };

test('teams join: launcher → name → camera/mic off → join → lobby → admitted', { skip }, async (t) => {
  const page = await newPage(t);
  const states = [];
  const joining = teamsAdapter.join(page, { url: fx('teams-prejoin.html'), displayName: '炉灵', onState: (s) => states.push(s), timeoutMs: 15_000, ...quiet });
  await until(() => states.includes('lobby'), 10_000, 'lobby');
  assert.match(page.url(), /teams-lobby\.html/);
  const q = new URL(page.url()).searchParams;
  assert.equal(q.get('name'), '炉灵', 'display name typed');
  assert.equal(q.get('cam'), 'false', 'camera off');
  assert.equal(q.get('mic'), 'false', 'mic off');
  await page.evaluate(() => window.fx.admit());
  await joining;
  assert.deepEqual(states.filter((s, i, a) => a.indexOf(s) === i), ['opening', 'launcher', 'prejoin', 'joining', 'lobby', 'in-meeting']);
  assert.equal(await teamsAdapter.inMeeting(page), 'in');
});

test('teams join (Chinese UI, media modal, direct admit)', { skip }, async (t) => {
  const page = await newPage(t);
  await teamsAdapter.join(page, { url: fx('teams-prejoin.html', 'lang=zh&mediaModal=1&next=meeting'), displayName: '炉灵', timeoutMs: 15_000, ...quiet });
  const q = new URL(page.url()).searchParams;
  assert.deepEqual([q.get('name'), q.get('cam'), q.get('mic')], ['炉灵', 'false', 'false']);
});

test('teams join: lobby denial and lobby timeout raise AdapterError', { skip }, async (t) => {
  const page = await newPage(t);
  const p = teamsAdapter.join(page, { url: fx('teams-prejoin.html', 'nolauncher=1'), displayName: '炉灵', timeoutMs: 15_000, ...quiet });
  await until(() => /teams-lobby/.test(page.url()), 10_000, 'lobby');
  await sleep(200);
  await page.evaluate(() => window.fx.deny());
  await assert.rejects(p, (e) => e.code === 'denied');

  const page2 = await newPage(t);
  await assert.rejects(teamsAdapter.join(page2, { url: fx('teams-prejoin.html', 'nolauncher=1'), displayName: '炉灵', lobbyTimeoutMs: 400, ...quiet }), (e) => e.code === 'lobby_timeout');
});

test('teams join: meeting not found (live Teams wording) → not_found', { skip }, async (t) => {
  const page = await newPage(t);
  await assert.rejects(teamsAdapter.join(page, { url: fx('teams-prejoin.html', 'nolauncher=1&notFound=1'), displayName: '炉灵', timeoutMs: 10_000, ...quiet }), (e) => e.code === 'not_found');
});

test('teams join: page without a pre-join screen times out clearly', { skip }, async (t) => {
  const page = await newPage(t);
  await assert.rejects(teamsAdapter.join(page, { url: 'data:text/html,<h1>Sign in</h1>', displayName: '炉灵', timeoutMs: 600, ...quiet }), (e) => e.code === 'join_timeout');
});

test('teams captions: enable via More → Language and speech; read partial/final, multiple speakers', { skip }, async (t) => {
  const page = await newPage(t);
  await page.goto(fx('teams-meeting.html'));
  assert.equal((await teamsAdapter.readCaptions(page)).present, false);
  assert.equal(await teamsAdapter.enableCaptions(page, quiet), true);
  assert.equal((await teamsAdapter.readCaptions(page)).present, true);
  const i = await page.evaluate(() => window.fx.caption('Alice (Guest)', 'Hello'));
  await page.evaluate(() => window.fx.caption('Bob', 'Hi'));
  await page.evaluate((idx) => window.fx.setCaption(idx, 'Hello everyone'), i);
  const snap = await teamsAdapter.readCaptions(page);
  assert.deepEqual(snap.items.map((x) => [x.speaker, x.text]), [['Alice (Guest)', 'Hello everyone'], ['Bob', 'Hi']]);
  const again = await teamsAdapter.readCaptions(page);
  assert.equal(again.items[0].key, snap.items[0].key, 'in-place edits keep the same key');
});

test('teams captions disabled by organiser → enableCaptions false', { skip }, async (t) => {
  const page = await newPage(t);
  await page.goto(fx('teams-meeting.html', 'captionsDisabled=1'));
  assert.equal(await teamsAdapter.enableCaptions(page, quiet), false);
});

test('teams chat: open, read with grouped authors, send multi-line, leave picks Leave not End', { skip }, async (t) => {
  const page = await newPage(t);
  await page.goto(fx('teams-meeting.html', 'history=1'));
  assert.equal(await teamsAdapter.openChat(page), true);
  await page.evaluate(() => { window.fx.chat('Carol', 'first'); window.fx.chat('', 'second from Carol'); });
  const c = await teamsAdapter.readChat(page);
  assert.deepEqual(c.items.slice(-2).map((x) => [x.author, x.text]), [['Carol', 'first'], ['Carol', 'second from Carol']]);
  await teamsAdapter.sendChat(page, '【炉灵】line one\nline two');
  assert.deepEqual(await page.evaluate(() => window.fx.sent()), ['【炉灵】line one\nline two']);
  const mine = (await teamsAdapter.readChat(page)).items.at(-1);
  assert.equal(mine.mine, true);
  await teamsAdapter.leave(page);
  const log = await page.evaluate(() => window.__fxLog);
  assert.deepEqual(log, { endedForAll: false, left: true });
  assert.equal(await teamsAdapter.inMeeting(page), 'ended');
});

test('driver over fixtures: join → captions → dedup → caption/chat events → sendChat echo filtered', { skip }, async (t) => {
  const page = await newPage(t);
  const d = createDriver({ adapter: teamsAdapter, url: fx('teams-prejoin.html', 'nolauncher=1&next=meeting&history=1'), displayName: '炉灵', page, pollMs: 60, tracker: { stableMs: 400, supersededMs: 150 }, joinOpts: quiet });
  const caps = []; const chats = []; const states = [];
  d.on('caption', (s, x) => caps.push([s, x])).on('chat', (a, x) => chats.push([a, x])).on('state', (s) => states.push(s));
  await d.join();
  t.after(() => d.leave());
  assert.ok(states.includes('captions-on') && states.includes('chat-open'), states.join(','));
  const a = await page.evaluate(() => window.fx.caption('Alice (Guest)', 'We'));
  await sleep(80);
  await page.evaluate((i) => window.fx.setCaption(i, 'We ship'), a);
  await sleep(80);
  await page.evaluate((i) => window.fx.setCaption(i, 'We ship on Friday.'), a);
  await page.evaluate(() => window.fx.caption('测试用户', '我们下周开会'));
  await page.evaluate((i) => window.fx.rerender(i), a);
  await page.evaluate(() => window.fx.caption('炉灵', 'bot words'));
  await until(() => caps.length >= 2, 4000, 'captions');
  await sleep(600);
  // 每句恰好一次(重渲染后的定稿时机可能让顺序互换)
  assert.deepEqual([...caps].sort(), [['Alice', 'We ship on Friday.'], ['测试用户', '我们下周开会']].sort());
  await page.evaluate(() => window.fx.chat('Dave', '@炉灵 同意'));
  await until(() => chats.length >= 1, 3000, 'chat');
  await d.sendChat('【炉灵】ok');
  await sleep(300);
  assert.deepEqual(chats, [['Dave', '@炉灵 同意']], 'history (@炉灵 帮助) and own echo not re-emitted');
});

test('teams chat hidden in the More menu (Chinese 聊天 menu item) → openChat finds it', { skip }, async (t) => {
  const page = await newPage(t);
  await page.goto(fx('teams-meeting.html', 'chatInMore=1'));
  const logs = [];
  assert.equal(await teamsAdapter.openChat(page, { log: (m) => logs.push(m) }), true, logs.join('\n'));
  assert.ok(logs.some((m) => m.includes('更多菜单')));
  await teamsAdapter.sendChat(page, 'hi');
  assert.deepEqual(await page.evaluate(() => window.fx.sent()), ['hi']);
});

test('teams light-meetings style: 显示对话 / toolbar-item-chat button, textarea 键入消息, Enter does not send → 发送 button', { skip }, async (t) => {
  const page = await newPage(t);
  await page.goto(fx('teams-meeting.html', 'light=1'));
  assert.equal(await teamsAdapter.openChat(page), true);
  await teamsAdapter.sendChat(page, '【炉灵·回答】\n问:x\n答:y');
  assert.deepEqual(await page.evaluate(() => window.fx.sent()), ['【炉灵·回答】\n问:x\n答:y']);
});

test('teams chat unavailable (?nochat=1) → openChat false, sendChat throws no_chat', { skip }, async (t) => {
  const page = await newPage(t);
  await page.goto(fx('teams-meeting.html', 'nochat=1'));
  assert.equal(await teamsAdapter.openChat(page, { stepMs: 30 }), false);
  await assert.rejects(teamsAdapter.sendChat(page, 'x'), (e) => e.code === 'no_chat');
});

test('selectors: chat / compose / send lists cover the zh + en variants seen live', () => {
  const all = [...TS.CHAT_BUTTON, ...TS.CHAT_IN_OVERFLOW, ...TS.COMPOSE, ...TS.SEND_BUTTON, ...TS.MORE_BUTTON].join('\n');
  for (const w of ['聊天', '显示对话', 'Chat', 'Show conversation', 'data-tid="chat-button"', 'data-tid="toolbar-item-chat"', '[role="tab"]', '更多', 'More', 'data-tid="ckeditor"', 'div[contenteditable="true"][role="textbox"]', '键入消息', 'Type a message', 'placeholder*="键入"', '发送', 'Send', 'newMessageCommands-send']) assert.ok(all.includes(w), w);
});

test('teams caption language: settings → 更改口语 → 中文(简体) → 更新; already set → no-op; locked → clear Chinese log', { skip }, async (t) => {
  const page = await newPage(t);
  await page.goto(fx('teams-meeting.html'));
  assert.equal(await teamsAdapter.enableCaptions(page, quiet), true);
  assert.deepEqual(await teamsAdapter.setCaptionLanguage(page, { lang: 'zh-CN', ...quiet }), { ok: true });
  assert.equal(await page.evaluate(() => window.__fxLang), 'zh-CN');
  assert.deepEqual(await teamsAdapter.setCaptionLanguage(page, { lang: 'zh-CN', ...quiet }), { ok: true, already: true });

  const p2 = await newPage(t);
  await p2.goto(fx('teams-meeting.html', 'langLocked=1'));
  await teamsAdapter.enableCaptions(p2, quiet);
  const logs = [];
  const r = await teamsAdapter.setCaptionLanguage(p2, { lang: 'zh-CN', log: (m) => logs.push(m), ...quiet });
  assert.equal(r.ok, false);
  assert.match(r.reason, /组织者/);
  assert.ok(logs.some((m) => /会议口语语言/.test(m) && /手动/.test(m) && /中文\(简体\)/.test(m)), logs.join('\n'));
  assert.equal(await p2.evaluate(() => window.__fxLang), 'en-US');
});

test('dump mode: screenshot + visible controls JSON + caption outerHTML (≤ 20 KB)', { skip }, async (t) => {
  const page = await newPage(t);
  await page.goto(fx('teams-meeting.html', 'light=1'));
  await teamsAdapter.enableCaptions(page, quiet);
  await page.evaluate(() => window.fx.caption('Alice', 'x'.repeat(30000)));
  const ctl = await listControls(page);
  assert.ok(ctl.some((c) => c.ariaLabel === '显示对话' && c.dataTid === 'toolbar-item-chat' && c.tag === 'button'));
  assert.ok(ctl.every((c) => c.text.length <= 40));
  assert.ok(!ctl.some((c) => c.id === 'leave-only'), 'hidden menu items are not listed');
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ember-meet-dump-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const base = await dumpPage(page, dir, { reason: 'chat-unavailable', captionWrapper: TS.CAPTION.wrapper });
  assert.ok(base.endsWith('chat-unavailable'));
  assert.deepEqual(readdirSync(dir).sort(), [`${base}.captions.html`, `${base}.controls.json`, `${base}.png`].sort());
  const html = readFileSync(path.join(dir, `${base}.captions.html`), 'utf8');
  assert.ok(html.startsWith('<div data-tid="closed-caption-renderer-wrapper"') && html.length <= 20 * 1024);
  assert.ok(Array.isArray(JSON.parse(readFileSync(path.join(dir, `${base}.controls.json`), 'utf8'))));
});