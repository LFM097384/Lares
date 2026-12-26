// Ember Hub · 新流程在真浏览器里走一遍(mock LLM):导入 → 过目(每个动作、撤销、刷新)→ 发布 → 三个人各开各的链接 + 外人
// → 去掉一个人再发布 → 坏链接、缺钥匙、已删除。全程记下每一个请求,钥匙一次也不能出现。
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync, readdirSync } from 'node:fs';
import { startHub } from './helpers.mjs';
import { STAGE_PROMPTS } from './stages.mjs';
import { stageOf, STEPS } from '../server/app.mjs';

let launchChromium = null;
try { ({ launchChromium } = await import('../../ember-jitsi/deps.mjs')); } catch { /* */ }
const skip = !launchChromium && 'playwright not available';

const T = `Dana Wolfe: The library stays open on Sundays from March.
Ada Brook: The roof repair costs 9,200 euros and must be finished by June.
Bram Vos: The reading group needs a bigger room on Tuesdays.
Chitra Rao: The coffee machine contract with Zephyr ends in April.
Ada Brook: I will be away next week because of my mother's surgery.
Bram Vos: The Zephyr invoice for February is still unpaid.
Dana Wolfe: We agreed that the summer party moves to the garden.`;
// mock 的输出是确定的:下面就是它为这份记录写的七条
const LIB = 'The library stays open on Sundays from March.', ROOF = 'The roof repair costs 9; 200 euros and must be finished by June.', ROOM = 'The reading group needs a bigger room on Tuesdays.',
  AWAY = "A participant will be away next week because of their mother's surgery.", INVOICE = 'The Zephyr invoice for February is still unpaid.', COFFEE = 'The coffee machine contract with Zephyr ends in April.', PARTY = 'participants agreed that the summer party moves to the garden.';
const LIB2 = 'The library stays open on Sundays from March until noon.';
const SECRETS = ['Zephyr', '9; 200', 'surgery', 'Ada Brook', 'Bram Vos', 'Chitra Rao', 'Dana Wolfe'];

const en = (c) => c.addInitScript(() => { try { if (!localStorage.getItem('eh.lang')) localStorage.setItem('eh.lang', 'en'); } catch { /* about:blank */ } });
/** 页面上读得到的东西:每条的文字(封着的写成 ▮)、有「你说的」的那几条。 */
const readPage = (p) => p.evaluate(() => {
  const text = (b) => { const c = b.querySelector('.txt').cloneNode(true); c.querySelectorAll('.locked').forEach((x) => x.replaceWith('▮')); c.querySelectorAll('.sr').forEach((x) => x.remove()); return c.textContent; };
  const blocks = [...document.querySelectorAll('#minutes .block')];
  return { points: blocks.map(text), mine: blocks.filter((b) => b.querySelector('[data-mine]')).map(text), heads: document.querySelectorAll('[data-count]').length };
});
const row = (p, text) => p.locator('.rblock', { hasText: text });
const reviewText = (p) => p.evaluate(() => [...document.querySelectorAll('.rtext')].map((x) => { const c = x.cloneNode(true); c.querySelectorAll('.sr').forEach((y) => y.remove()); c.querySelectorAll('.rseal').forEach((s) => s.replaceWith(`{${s.textContent}}`)); return c.textContent; }));
async function openRow(p, text) { const r = row(p, text); if (await r.locator('.src-btn').getAttribute('aria-expanded') !== 'true') await r.locator('.src-btn').click(); return r; }
/** 真的用鼠标拖选一段字。 */
async function dragSelect(p, blockText, words) {
  const at = await row(p, blockText).evaluate((b, w) => { const n = [...b.querySelectorAll('.rtext [data-s]')].map((x) => x.firstChild).find((x) => x.nodeType === 3 && x.data.includes(w)); n.parentElement.scrollIntoView({ block: 'center' }); const r = document.createRange(), i = n.data.indexOf(w); r.setStart(n, i); r.setEnd(n, i + w.length); const q = r.getBoundingClientRect(); return { x1: q.left + 1, x2: q.right - 1, y: q.top + q.height / 2 }; }, words);
  await p.mouse.move(at.x1, at.y); await p.mouse.down(); await p.mouse.move((at.x1 + at.x2) / 2, at.y, { steps: 3 }); await p.mouse.move(at.x2, at.y, { steps: 3 }); await p.mouse.up();
  await p.waitForSelector('#selbar:not([hidden])');
}
const saved = (p) => p.waitForFunction(() => /saved/i.test(document.querySelector('#saved')?.textContent || ''));

test('progress steps follow the prompts the pipeline really sends', () => {
  for (const [file, opening, step] of STAGE_PROMPTS) {
    assert.ok(readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8').includes(opening), `${file} no longer contains "${opening}"`);
    assert.equal(stageOf(opening), step, opening);
    assert.ok(STEPS.includes(step));
  }
  assert.equal(stageOf('Something else'), null);
});

test('links flow in the browser: review, publish, three people and an outsider, publish again', { skip, timeout: 240_000 }, async () => {
  const log = [];
  const h = await startHub({ flow: null, log: (s) => log.push(s) }); // null:产品的缺省流程
  const browser = await launchChromium({ headless: true });
  const errors = [], sent = [];
  const context = async (opts = {}) => {
    const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...opts });
    await en(c);
    c.on('request', (r) => sent.push([r.url(), r.postData() || '', JSON.stringify(r.headers())].join('\n')));
    c.on('page', (p) => { p.setDefaultTimeout(15_000); p.on('pageerror', (e) => errors.push(`${e.message} ${e.stack}`)); });
    return c;
  };
  try {
    // ---------- 导入:从落地页开始,没有人问名字 ----------
    const orgC = await context(), org = await orgC.newPage();
    await org.goto(h.base + '/');
    await org.click('#bring');
    await org.fill('#transcript', T);
    await org.waitForSelector('#speakers');
    assert.equal(await org.locator('#name').count(), 0);
    await org.click('#process');
    assert.match(await org.textContent('#view'), /Give the meeting a title/);
    await org.fill('#title', 'Library board with Ada');
    await org.click('#process');
    assert.match(await org.textContent('#view'), /Choose which one is you/);
    await org.selectOption('#me-seat', 'Dana Wolfe');
    await org.click('#process');
    await org.waitForSelector('#review');
    const id = org.url().split('/m/')[1];

    // ---------- 过目 ----------
    assert.deepEqual((await reviewText(org)).sort(), [LIB, ROOF, ROOM, `A participant will be away next week {because of their mother's surgery}.`, INVOICE, COFFEE, PARTY].sort());
    assert.match(await org.textContent('#rv-warn'), /about one in 37/);
    assert.match(await org.textContent('#rv-warn'), /points without a hint can also be wrong/);
    assert.doesNotMatch(await org.textContent('#view'), /\b(?:0|no) (?:problems|issues)|all good|verified|looks correct/i);
    // 原话:点开就有;键盘也走得到
    await openRow(org, 'reading group');
    assert.match(await org.textContent('#quotes'), /Bram Vos.*The reading group needs a bigger room/s);
    await org.focus(`.rblock:has-text("reading group") .src-btn`);
    await org.keyboard.press('ArrowDown');
    assert.equal(await org.locator('.rblock.on').count(), 1);
    assert.doesNotMatch(await org.textContent('.rblock.on .rtext'), /reading group/);
    await org.keyboard.press('Escape');
    assert.equal(await org.locator('.rv-side').count(), 0);

    // 改文字
    let r = await openRow(org, LIB);
    await r.locator('[data-act=edit]').click();
    await org.fill('#edit-text', LIB2);
    await openRowNoWait(org, ROOM); // 改到一半去点别处:不丢字,提醒先保存
    assert.equal(await org.inputValue('#edit-text'), LIB2);
    await org.click('#edit-save');
    assert.ok((await reviewText(org)).includes(LIB2));
    // 改的时候把封着的内容写出来:拦下来,说清楚,并给出办法
    r = await openRow(org, ROOM);
    await r.locator('[data-act=edit]').click();
    await org.fill('#edit-text', "Nobody books the room because of their mother's surgery.");
    await org.click('#edit-save');
    const why = await org.textContent('#exposes');
    assert.match(why, /Not saved yet/); assert.match(why, /because of their mother's surgery/);
    await org.click('.rv-edit .btn.ghost');
    assert.ok((await reviewText(org)).includes(ROOM));

    // 鼠标选中 → 封起来;别处还有同样的字 → 一起封
    await dragSelect(org, 'coffee machine', 'Zephyr');
    await org.click('#seal-selection');
    assert.match(await org.textContent('#elsewhere'), /“Zephyr” appears 1 more/);
    await org.click('#seal-elsewhere');
    let now = await reviewText(org);
    assert.ok(now.includes('The coffee machine contract with {Zephyr} ends in April.') && now.includes('The {Zephyr} invoice for February is still unpaid.'), now.join('\n'));
    // 只用键盘:打开这一条 → 封起一段 → Shift+方向键 → 封
    await org.focus(`.rblock:has-text("roof repair") .src-btn`);
    await org.keyboard.press('Enter');
    await org.focus('[data-act=pick]'); await org.keyboard.press('Enter');
    assert.equal(await org.evaluate(() => document.activeElement.id), 'edit-text');
    await org.keyboard.press('Control+Home');
    for (let i = 0; i < 'The roof repair costs '.length; i++) await org.keyboard.press('ArrowRight');
    for (let i = 0; i < '9; 200 euros'.length; i++) await org.keyboard.press('Shift+ArrowRight');
    await org.keyboard.press('Tab'); await org.keyboard.press('Enter');
    assert.ok((await reviewText(org)).includes('The roof repair costs {9; 200 euros} and must be finished by June.'));
    // 公开一处 → 撤销(按钮)
    r = await openRow(org, 'A participant will be away');
    await r.locator('[data-unseal]').click();
    assert.ok((await reviewText(org)).includes(AWAY));
    await org.click('#undo');
    assert.ok(!(await reviewText(org)).includes(AWAY));
    // 整条封起 → 封着的也能改(改完还是封着)→ 公开以后能放回别的议题 → 一步步撤销
    r = await openRow(org, ROOM);
    await r.locator('[data-act=sealBlock]').click();
    assert.ok((await reviewText(org)).includes(`{${ROOM}}`));
    r = await openRow(org, ROOM); await r.locator('[data-act=edit]').click();
    assert.equal(await org.inputValue('#edit-text'), ROOM);
    await org.fill('#edit-text', 'The reading group wants the attic.'); await org.click('#edit-save');
    assert.ok((await reviewText(org)).includes('{The reading group wants the attic.}'));
    await (await openRow(org, 'wants the attic')).locator('[data-unseal]').click();
    await org.selectOption('#move-to', { index: 1 });
    assert.equal(await org.evaluate(() => [...document.querySelectorAll('.topic h2')].some((h) => /Room-only/.test(h.textContent))), false);
    for (let i = 0; i < 3; i++) await org.click('#undo');
    await org.locator('.rblock.on .src-btn, .src-btn').first().focus();
    await org.keyboard.press('Control+z');
    assert.ok((await reviewText(org)).includes(ROOM));
    // 删掉 → 撤销 → 重做
    r = await openRow(org, PARTY);
    await r.locator('[data-act=drop]').click();
    assert.equal((await reviewText(org)).length, 6);
    await org.click('#undo'); assert.equal((await reviewText(org)).length, 7);
    await org.click('#redo'); assert.equal((await reviewText(org)).length, 6);
    // 标题里有人名:提示,改掉
    assert.match(await org.textContent('#look'), /private name: Ada/);
    await org.click('#edit-title'); await org.fill('#title-input', 'Library board'); await org.click('#dlg-save');
    await org.waitForFunction(() => document.querySelector('#mtitle').textContent === 'Library board');

    // 刷新:没发布的改动都在,而且还能接着撤销
    const before = await reviewText(org);
    await saved(org);
    await org.reload(); await org.waitForSelector('#review');
    assert.deepEqual(await reviewText(org), before);
    assert.equal(await org.textContent('#mtitle'), 'Library board');
    await org.click('#undo'); assert.ok((await reviewText(org)).includes(PARTY), 'undo still works after a reload');
    await org.click('#redo'); assert.deepEqual(await reviewText(org), before);
    await saved(org);

    // 外人会读到的
    await org.click('[data-mode=read]');
    await org.waitForSelector('.ra-sheet[data-reader=out]');
    const preview = await readPage(org), dom = await org.evaluate(() => document.querySelector('.ra-sheet').innerHTML);
    for (const s of SECRETS) assert.ok(!dom.includes(s), `preview contains ${s}`);
    const OUT = ['The roof repair costs ▮ and must be finished by June.', ROOM, 'A participant will be away next week ▮.', LIB2, 'The ▮ invoice for February is still unpaid.', 'The coffee machine contract with ▮ ends in April.'];
    assert.deepEqual([...preview.points].sort(), [...OUT].sort());
    await org.click('[data-mode=review]');

    // 触屏:换成手机屏幕,同一把钥匙;选中以后按钮在底栏上面,点一下就封,再撤销
    const phoneC = await context({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, storageState: await orgC.storageState({ indexedDB: true }) }), phone = await phoneC.newPage();
    await phone.goto(`${h.base}/m/${id}`); await phone.waitForSelector('#review');
    await row(phone, ROOM).locator('.src-btn').tap();
    assert.ok(await phone.locator('#quotes').isVisible());
    await row(phone, ROOM).evaluate((b) => { const n = b.querySelector('[data-s]').firstChild, g = document.createRange(); g.setStart(n, 4); g.setEnd(n, 9); getSelection().removeAllRanges(); getSelection().addRange(g); }); // 长按选字由系统完成,这里直接给选区
    await phone.waitForSelector('#selbar:not([hidden])');
    await phone.tap('#seal-selection');
    assert.ok((await reviewText(phone)).includes('The {reading} group needs a bigger room on Tuesdays.'), 'half a word is completed');
    await phone.tap('#undo'); await saved(phone);
    assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scrolling');
    // 电脑上那个窗口现在是旧的:它的改动不能盖掉新的
    r = await openRow(org, ROOM); await r.locator('[data-act=sealBlock]').click();
    await org.waitForFunction(() => /another window/.test(document.querySelector('#saved').textContent));
    await phoneC.close();
    await org.reload(); await org.waitForSelector('#review');
    assert.deepEqual(await reviewText(org), before);

    // ---------- 发给谁 ----------
    await org.click('#to-share'); await org.waitForSelector('#people');
    assert.deepEqual(await org.$$eval('.p-name', (l) => l.map((x) => x.value)), ['Dana Wolfe', 'Ada Brook', 'Bram Vos', 'Chitra Rao']);
    assert.equal(await org.locator('[data-copy]').count(), 0, 'no link before publishing');
    assert.match(await org.textContent('#only-here'), /only work on this computer/);
    await org.locator('[data-person="Ada Brook"] .p-name').fill('Ada'); await org.keyboard.press('Enter');
    await org.fill('#add-name', 'Eve'); await org.click('#add'); await org.waitForSelector('[data-person=Eve]');
    await org.locator('[data-person="Chitra Rao"] [data-toggle]').click();
    await org.waitForSelector('[data-person="Chitra Rao"].off');
    await org.click('#publish');
    await org.waitForSelector('[data-copy]');
    const linkOf = (who) => org.locator(`[data-person="${who}"] [data-copy=link]`).getAttribute('data-url');
    const ada = await linkOf('Ada Brook'), bram = await linkOf('Bram Vos'), eve = await linkOf('Eve');
    assert.equal(await org.locator('[data-person="Chitra Rao"] [data-copy], [data-person="Dana Wolfe"] [data-copy]').count(), 0);
    assert.equal(new Set([ada, bram, eve]).size, 3);
    // 消息:叫得出名字、说得出会议、讲明只给本人
    await orgC.grantPermissions(['clipboard-read', 'clipboard-write']);
    await org.locator('[data-person="Ada Brook"] [data-copy=message]').click();
    const msg = await org.evaluate(() => navigator.clipboard.readText());
    assert.match(msg, /^Hi Ada,/); assert.match(msg, /“Library board”/); assert.ok(!/https?:|for you alone/.test(msg), 'nobody else could open a link of this computer'); assert.match(msg, /Public points\r?\n/); assert.match(await org.textContent('#no-link'), /contain no link/);
    // 公开链接和个人链接分开
    await org.click('#share'); await org.waitForSelector('#copy-public');
    const pub = await org.getAttribute('#copy-public', 'data-url');
    assert.match(pub, /\/p\//); assert.ok(!pub.includes('#'));
    assert.ok(await org.locator('#sh-backup').isVisible(), 'the backup is mentioned once losing the key would matter');

    // ---------- 三个人,三个干净的浏览器 ----------
    const FULL = [ROOF, ROOM, AWAY, LIB2, INVOICE, COFFEE];
    const visit = async (url, c) => { const ctx = c || await context(), p = await ctx.newPage(); await p.goto(url); return { ctx, p }; };
    const expectCopy = async (url, mine) => {
      const v = await visit(url); await v.p.waitForSelector('#minutes');
      assert.equal(await v.p.locator('.crack').count() > 0, true, 'the wax opens on the first visit');
      const got = await readPage(v.p);
      assert.deepEqual([...got.points].sort(), [...FULL].sort()); assert.deepEqual([...got.mine].sort(), [...mine].sort()); assert.equal(got.heads, 0);
      assert.ok(!v.p.url().includes('#'), 'the key left the address bar');
      const whole = await v.p.evaluate(() => document.documentElement.outerHTML);
      for (const n of ['Ada Brook', 'Bram Vos', 'Chitra Rao', 'Dana Wolfe']) assert.ok(!whole.includes(n), `${n} is named on a personal page`);
      await v.p.reload(); await v.p.waitForSelector('#minutes');
      assert.deepEqual((await readPage(v.p)).mine.sort(), [...mine].sort());
      assert.equal(await v.p.locator('.crack').count(), 0, 'and only once');
      return v;
    };
    const A = await expectCopy(ada, [ROOF, AWAY]);
    const B = await expectCopy(bram, [ROOM, INVOICE]);
    const E = await expectCopy(eve, []);
    assert.match(await E.p.textContent('#who-note'), /do not say who said what/);
    // 看看外人读到什么;同一条链接再开一次也行
    await A.p.click('[data-viewas=outsider]');
    assert.deepEqual([...(await readPage(A.p)).points].sort(), [...OUT].sort());
    const twice = await visit(ada, A.ctx); await twice.p.waitForSelector('#minutes'); await twice.p.close();
    // 外人:公开链接,和没有钥匙的个人地址
    const O = await visit(pub); await O.p.waitForSelector('#minutes');
    const o = await readPage(O.p);
    assert.deepEqual([...o.points].sort(), [...OUT].sort()); assert.deepEqual([o.mine, o.heads], [[], 0]);
    const oDom = await O.p.evaluate(() => document.documentElement.outerHTML), oRaw = JSON.stringify(await (await O.p.request.get(`${h.base}/api/v/${id}`)).json());
    for (const s of SECRETS) { assert.ok(!oDom.includes(s), `outsider DOM contains ${s}`); assert.ok(!oRaw.includes(s), `the file contains ${s}`); }

    // 收在这个浏览器里 → 书架(没有钥匙也看得到)→ 问答要先有钥匙,然后用得上这一份
    await A.p.goto(`${h.base}/v/${id}`); await A.p.waitForSelector('#save-link');
    await A.p.click('#save-link'); await A.p.click('#to-library');
    await A.p.waitForSelector('#saved-links'); assert.match(await A.p.textContent('#saved-links'), /Library board/);
    assert.equal((await A.p.request.post(`${h.base}/api/ask`, { data: { question: 'roof?', context: [] } })).status(), 401, 'Ask stays closed to anonymous visitors');
    await A.p.goto(`${h.base}/ask`); await A.p.click('#ask-key');
    await A.p.waitForFunction(() => /meetings: 1/.test(document.querySelector('#ask-count')?.textContent || ''));
    await A.p.fill('#question', 'What did I say about the roof?'); await A.p.click('#ask-send');
    await A.p.waitForFunction(() => document.querySelector('[data-answer] .sources')?.children.length > 0);
    assert.match(await A.p.textContent('[data-answer]'), /you said.*roof repair/is);
    // 新开的标签页,只有地址没有钥匙:收过的照样打开,没收过的说明白
    const A2 = await visit(`${h.base}/v/${id}`, A.ctx); await A2.p.waitForSelector('#minutes');
    const M = await visit(`${h.base}/v/${id}`); await M.p.waitForSelector('#v-missing');
    await M.p.fill('#paste-link', ada.slice(0, -4)); await M.p.click('#paste-go'); assert.match(await M.p.textContent('#v-missing'), /still incomplete/);
    await M.p.fill('#paste-link', ada); await M.p.click('#paste-go'); await M.p.waitForSelector('#minutes'); assert.ok(!M.p.url().includes('#'));

    // 坏链接:少了几个字;字数对但错了一个
    for (const bad of [ada.slice(0, -4), ada.slice(0, -6) + (ada.at(-6) === 'x' ? 'y' : 'x') + ada.slice(-5)]) {
      const D = await visit(bad); await D.p.waitForSelector('#v-damaged'); assert.ok(!D.p.url().includes('#'));
      await D.p.click('#see-public'); await D.p.waitForSelector('#minutes');
      assert.deepEqual([...(await readPage(D.p)).points].sort(), [...OUT].sort());
      await D.ctx.close();
    }

    // ---------- 回来改,再发布:去掉 Bram ----------
    await org.goto(`${h.base}/m/${id}`); await org.waitForSelector('#minutes');
    const own = await readPage(org); assert.deepEqual(own.mine, [LIB2]); assert.ok(own.heads > 0);
    await org.click('#to-edit'); await org.waitForSelector('#review');
    assert.deepEqual(await reviewText(org), before);
    r = await openRow(org, ROOM); await r.locator('[data-act=edit]').click();
    await org.fill('#edit-text', 'The reading group moves to the attic on Tuesdays.'); await org.click('#edit-save'); await saved(org);
    await org.goto(`${h.base}/m/${id}`); await org.waitForSelector('#pending'); // 会议页提醒:还没发布
    await org.click('#pending a'); await org.waitForSelector('#people');
    assert.equal(await linkOf('Ada Brook'), ada, 'the links are still there, unchanged');
    await org.locator('[data-person="Bram Vos"] [data-toggle]').click();
    assert.match(await org.textContent('#sh-revoke'), /already read or saved cannot be taken back/);
    assert.match(await org.textContent('#sh-publish'), /the text.*who gets it/s);
    await org.click('#publish'); await org.waitForFunction(() => !document.querySelector('#publish'));
    assert.equal(await org.locator('[data-person="Bram Vos"] [data-copy]').count(), 0);
    const FULL2 = FULL.map((x) => (x === ROOM ? 'The reading group moves to the attic on Tuesdays.' : x));
    await E.p.reload(); await E.p.waitForSelector('#minutes'); assert.deepEqual([...(await readPage(E.p)).points].sort(), [...FULL2].sort());
    const B2 = await visit(bram, B.ctx); await B2.p.waitForSelector('#v-removed');
    const B3 = await visit(bram); await B3.p.waitForSelector('#v-damaged'); assert.match(await B3.p.textContent('#v-damaged'), /replaced your link/);
    await B2.p.click('#see-public'); await B2.p.waitForSelector('#minutes');
    const bDom = await B2.p.evaluate(() => document.documentElement.outerHTML); for (const s of SECRETS) assert.ok(!bDom.includes(s));

    // ---------- 连不上 / 删掉以后 ----------
    await E.ctx.setOffline(true); await E.p.evaluate((k) => { location.hash = k; }, eve.split('#')[1]); // 同一个标签页里再贴一次链接
    await E.p.waitForSelector('#v-offline'); await E.ctx.setOffline(false);
    await E.p.click('#v-offline .btn'); await E.p.waitForSelector('#minutes'); assert.ok(!E.p.url().includes('#'));
    org.on('dialog', (d) => d.accept());
    await org.goto(`${h.base}/m/${id}`); await org.click('#delete-meeting'); await org.waitForSelector('#try-sample');
    const G = await visit(ada); await G.p.waitForSelector('#v-gone'); assert.ok(!G.p.url().includes('#'));

    // ---------- 钥匙从来没有离开过浏览器 ----------
    const seeds = [ada, bram, eve].map((u) => u.split('#k=')[1]);
    assert.ok(sent.length > 100);
    for (const s of seeds) { assert.ok(!sent.some((x) => x.includes(s)), 'a key was sent to the server'); assert.ok(!log.join('\n').includes(s), 'a key is in the log'); }
    for (const f of readdirSync(h.dataDir, { recursive: true, withFileTypes: true }).filter((x) => x.isFile())) { const raw = readFileSync(path.join(f.parentPath, f.name), 'utf8'); for (const s of seeds) assert.ok(!raw.includes(s), `${f.name} contains a key`); }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await h.close(); }
});
async function openRowNoWait(p, text) { await row(p, text).locator('.src-btn').click(); }

test('an old meeting: still opens, offers the switch, and gets links after it', { skip, timeout: 120_000 }, async () => {
  const h = await startHub({ flow: 'legacy' });
  const browser = await launchChromium({ headless: true });
  try {
    const c = await browser.newContext({ viewport: { width: 1280, height: 860 } }); await en(c);
    const p = await c.newPage(); p.setDefaultTimeout(15_000); p.on('dialog', (d) => d.accept());
    await p.goto(h.base + '/new'); await p.fill('#transcript', T); await p.waitForSelector('#speakers'); await p.fill('#title', 'Old meeting'); await p.selectOption('#me-seat', 'Dana Wolfe'); await p.click('#process');
    await p.waitForSelector('#minutes');
    assert.equal(await p.locator('#seats .seat').count(), 4);
    assert.match(await p.textContent('#convert'), /can stay that way/);
    await p.click('#do-convert'); await p.waitForSelector('#people');
    assert.match(await p.textContent('#sh-publish'), /links are made when you publish/);
    await p.click('#publish'); await p.waitForSelector('[data-copy]');
    const url = await p.locator('[data-person="Ada Brook"] [data-copy=link]').getAttribute('data-url');
    const q = await (await browser.newContext()).newPage(); await q.goto(url); await q.waitForSelector('#minutes');
    assert.deepEqual((await readPage(q)).mine.sort(), [ROOF, AWAY].sort());
    await p.click('#to-edit'); await p.waitForSelector('#review'); assert.match(await p.textContent('#view'), /original lines were not kept/);
  } finally { await browser.close(); await h.close(); }
});
