// The pages of "paste the meeting link" in a real browser, with a room that does what the test says and accounts that answer from here.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdirSync, rmSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { stubEngine, tempDir, until } from './record.helpers.mjs';
import { makeLLM } from '../server/llm.mjs';
import { createHub } from '../server/app.mjs';
import { launchChromium } from '../../ember-jitsi/deps.mjs';

let browser = null; try { browser = await launchChromium({ headless: true }); } catch { /* skipped */ }
const SHOTS = process.env.EMBER_HUB_SHOTS; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
test.after(() => browser?.close());
class Room extends EventEmitter { facts = { chat: true, captions: true, audio: false, people: true, exact: true }; said = []; async join() { this.emit('state', 'lobby'); await new Promise((ok, no) => { this.admit = ok; this.refuse = (c) => no(Object.assign(new Error(c), { code: c })); }); } quiet() {} async say(t) { this.said.push(t); return true; } async leave() {} here(...n) { this.emit('presence', n); } cap(name, text) { this.emit('said', { name, text, at: Date.now(), to: Date.now() }); } }

async function open(t, { lang = 'zh', width = 1440, height = 900 } = {}) {
  const dir = tempDir('ember-atb-'), rooms = [], T0 = Date.now() - 7200_000, tm = { good: 'tm-token-0123456789abcdef' };
  const tencent = (token) => ({ recent: async () => { if (token !== tm.good) throw Object.assign(new Error('tm_token'), { code: 'tm_token', status: 400 }); return [{ id: '1', sub: null, title: '图书馆例会', start: T0, ready: true, files: [{ id: 'f', start: T0, end: T0 + 1800_000 }] }, { id: '2', sub: null, title: '产品周会', start: T0 - 86400_000, ready: false, files: [] }]; }, words: async () => [{ name: '王强', from: 0, to: 5000, text: '屋顶的维修必须在六月底之前完成。' }, { name: '李娜', from: 9000, to: 15000, text: '我来联系印刷厂，请他们周五之前给报价。' }], people: async () => [{ name: '王强', in: [[T0, T0 + 16000]] }, { name: '李娜', in: [[T0, T0 + 16000]] }, { name: '陈静', in: [[T0 + 10000, T0 + 16000]] }] });
  const hub = await createHub({ dataDir: dir, llm: makeLLM({ mode: 'mock' }), engine: stubEngine(), attendOpts: { makeRoom: (o) => { const r = new Room(); r.o = o; rooms.push(r); return r; }, tencent, larkCheck: async (a) => { if (a.appSecret.startsWith('wrong')) throw Object.assign(new Error('lark_app'), { code: 'lark_app', status: 400 }); }, waits: { tick: 50, plan: 100 } } });
  const base = `http://127.0.0.1:${await hub.listen(0)}`, ctx = await browser.newContext({ locale: lang === 'zh' ? 'zh-CN' : 'en-GB', viewport: { width, height } }), p = await ctx.newPage(), errors = []; p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => d.accept());
  await p.addInitScript((l) => { if (!localStorage.getItem('eh.lang')) localStorage.setItem('eh.lang', l); }, lang);
  t.after(async () => { await ctx.close(); await hub.close(); rmSync(dir, { recursive: true, force: true }); assert.deepEqual(errors, []); });
  const shot = async (n) => { const wide = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); assert.ok(wide <= 0, `${n}: wider than the window by ${wide}`); if (SHOTS) { await p.waitForTimeout(400); await p.screenshot({ path: path.join(SHOTS, `${n}-${lang}-${width}.png`), fullPage: true }); } };
  const paste = async (s) => { await p.goto(`${base}/new`); await p.fill('#at-link', s); await p.click('#at-go'); };
  return { hub, base, p, rooms, shot, paste, tm };
}
const skip = !browser && 'no Chromium', TEAMS = 'Topic: 图书馆例会\nhttps://teams.live.com/meet/9312345678901?p=Ab12';

for (const [lang, width] of [['zh', 1440], ['en', 390]]) test(`link → let in → live → pause → people leave → two minutes (${lang}, ${width})`, { skip, timeout: 90_000 }, async (t) => {
  const x = await open(t, { lang, width, height: width === 390 ? 844 : 900 }), { p } = x;
  await x.paste('hello there'); await p.waitForFunction(() => document.querySelector('#at-door .err-text').textContent); await x.shot('at-1-door');
  await p.fill('#at-link', TEAMS); await p.press('#at-link', 'Enter'); await p.waitForSelector('#at-step'); assert.equal(await p.inputValue('#at-title'), '图书馆例会'); await p.fill('#at-me', '李娜'); await x.shot('at-2-step');
  await p.click('#at-now'); await p.waitForSelector('#attend[data-state=joining]'); await p.waitForFunction(() => /Ember/.test(document.querySelector('.lead')?.textContent || '')); assert.match(await p.textContent('#at-state'), lang === 'zh' ? /请在会议里让 Ember 进来/ : /Please let Ember in/); await x.shot('at-3-lobby');
  const r = x.rooms[0]; assert.equal(r.o.name, lang === 'zh' ? 'Ember 纪要' : 'Ember Notes'); r.admit(); await p.waitForSelector('#attend[data-state=in]'); r.here('李娜', '王强', '陈静', '张伟');
  r.cap('王强', '屋顶的维修必须在六月底之前完成。'); r.cap('李娜', '我来联系印刷厂，请他们周五之前给报价。'); await p.waitForFunction(() => document.querySelectorAll('#at-heard p').length === 2 && document.querySelectorAll('[data-here="1"]').length === 4); await x.shot('at-4-live');
  await p.click('#at-pause'); await p.waitForSelector('#attend[data-state=paused]'); await p.waitForSelector('[data-note$=pausedNote]'); await p.click('#at-pause'); await p.waitForSelector('#attend[data-state=in]');
  r.here('李娜', '张伟'); await p.waitForSelector('#attend[data-state=parted]'); await x.shot('at-5-parted'); await p.waitForTimeout(1100); await p.click('#at-pause'); await p.waitForSelector('#attend[data-state=in]'); r.cap('李娜', '工资预算上调百分之二，三月开始。'); r.cap('张伟', '好的，我下周一把方案写好。'); await p.waitForTimeout(1100);
  await p.click('#at-leave'); await p.waitForSelector('#at-done'); assert.equal(await p.locator('#at-done a').count(), 2); await x.shot('at-6-done');
});
test('refused, and meetings it does not go into: a reason and another way', { skip, timeout: 60_000 }, async (t) => {
  const x = await open(t), { p } = x; await x.paste(TEAMS); await p.waitForSelector('#at-now'); await p.click('#at-now'); await until(() => x.rooms.length); await p.waitForSelector('#attend'); x.rooms[0].refuse('bots_refused'); await p.waitForSelector('#attend[data-state=failed]'); assert.match(await p.textContent('#at-why'), /不让机器人进/); assert.equal(await p.locator('#at-again').count(), 0); await x.shot('at-7-refused');
  await x.paste('#腾讯会议：123-456-789'); await p.waitForSelector('#at-why'); assert.match(await p.textContent('#at-why'), /不允许自动进会/); await x.shot('at-8-tencent'); await p.click('#at-way-bring'); await p.waitForSelector('#drop'); assert.equal(await p.evaluate(() => document.activeElement.id), 'pick');
  for (const [s, w] of [['https://zoom.us/j/83112345678', /Zoom/], ['钉钉会议 入会号码：123 456 789', /钉钉/], ['https://meet.google.com/abc-defg-hij', /Google Meet/]]) { await x.paste(s); await p.waitForSelector('#at-why'); assert.match(await p.textContent('#at-why'), w); assert.equal(await p.locator('#at-way-tm').count(), 0); }
  assert.equal(x.rooms.length, 1);
});
test('腾讯会议: wrong token, right token, the list, one click to minutes, switch, disconnect', { skip, timeout: 60_000 }, async (t) => {
  const x = await open(t), { p } = x; await p.goto(`${x.base}/new`); await p.click('#at-tencent'); await p.waitForSelector('#tm-token'); assert.match(await p.textContent('#tm-can'), /预约、修改和取消.*只读取/); await x.shot('at-9-tm-connect');
  await p.fill('#tm-token', 'tm-token-not-this-one'); await p.click('#tm-go'); await p.waitForFunction(() => /不认这个口令/.test(document.querySelector('#tm-step .err-text')?.textContent || '')); await p.fill('#tm-token', x.tm.good); await p.click('#tm-go'); await p.waitForSelector('#tm-list'); assert.equal(await p.locator('#tm-list li').count(), 2); await p.check('#tm-auto'); await until(() => Object.values(x.hub.attend.accounts.all)[0]?.tencent.auto); await x.shot('at-10-tm-list');
  await p.click('[data-bring="1"]'); await p.waitForURL(/\/m\//); await p.goto(`${x.base}/new`); await p.waitForSelector('#at-tencent'); assert.match(await p.textContent('#at-tencent'), /最近的腾讯会议/); await p.click('#at-tencent'); await p.waitForSelector('#tm-off'); await p.click('#tm-off'); await until(() => !Object.values(x.hub.attend.accounts.all)[0]?.tencent);
  const id = (await p.evaluate(() => fetch('/api/meetings').then((r) => r.json()))).meetings[0].id; await p.goto(`${x.base}/m/${id}/share`); await p.waitForSelector('#people'); assert.match(await p.textContent('[data-person="陈静"]'), /在场/, 'the late one is marked with the time'); assert.doesNotMatch(await p.textContent('[data-person="王强"]'), /\d在场|–/); await x.shot('at-12-share');
});
test('飞书: the setup page, a wrong secret, connected, then the pasted link goes on', { skip, timeout: 60_000 }, async (t) => {
  const x = await open(t), { p } = x; await x.paste('https://vc.feishu.cn/j/123456789'); await p.waitForSelector('#fs-id'); await x.shot('at-11-fs'); await p.fill('#fs-id', 'cli_a1b2c3d4e5f6'); await p.fill('#fs-secret', 'wrongwrongwrongwrong'); await p.click('#fs-go'); await p.waitForFunction(() => /不认这两项/.test(document.querySelector('#fs-step .err-text')?.textContent || ''));
  await p.fill('#fs-secret', 'abcdefghijklmnopqrstuvwx'); await p.click('#fs-go'); await p.waitForSelector('#at-step[data-platform=lark]'); await p.click('#at-now'); await until(() => x.rooms.length); assert.equal(x.rooms[0].o.account.appId, 'cli_a1b2c3d4e5f6'); assert.equal(x.rooms[0].o.meeting.code, '123456789');
});
