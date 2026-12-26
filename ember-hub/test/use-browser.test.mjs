// ember-hub · in a real browser (no DeepSeek): one recording that holds two meetings, minutes from another tool, the message for the group.
// EMBER_SHOTS=<folder> keeps pictures of the pages.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { startHub, spy } from './helpers.mjs';
import { SPLITS } from '../../ember/seal/eval/audience/cases.mjs';
import { MINUTES } from '../../ember/seal/eval/minutes/cases.mjs';

let launchChromium = null;
try { ({ launchChromium } = await import('../../ember-jitsi/deps.mjs')); } catch { /* */ }
const skip = !launchChromium && 'playwright not available', C = SPLITS.find((c) => c.id === 'zh-layoffs'), SECOND = /裁撤|补偿|N\+1|嘉兴|股东|沈泽|备用金|小范围/;
async function open(browser, lang = 'zh', o = {}) {
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'], ...o }), errors = [];
  await c.addInitScript((l) => { try { localStorage.setItem('eh.lang', l); } catch { /* */ } }, lang);
  const p = await c.newPage(); p.setDefaultTimeout(20_000); p.on('dialog', (d) => d.accept());
  p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/40[0-9]/.test(m.text())) errors.push(m.text()); });
  return { c, p, errors, shot: (name) => process.env.EMBER_SHOTS && p.screenshot({ path: path.join(process.env.EMBER_SHOTS, `${name}.png`), fullPage: true }), clip: () => p.evaluate(() => navigator.clipboard.readText()).then((x) => x.replace(/\r\n/g, '\n')) };
}
const fill = async (p, base, { text, me, title }) => { await p.goto(`${base}/new`); await p.fill('#transcript', text); await p.waitForSelector('#speakers, #minutes-in'); await p.fill('#title', title); await p.selectOption('#me-seat', me); };

test('two meetings: asked at import with the lines around the place, moved, confirmed; a pair for the organiser; the message for the group', { skip, timeout: 120_000 }, async () => {
  const h = await startHub({ flow: null, llm: spy().llm }), browser = await launchChromium({ headless: true });
  try {
    const { p, errors, shot, clip } = await open(browser);
    await fill(p, h.base, { text: C.text, me: '顾振邦', title: '月会和裁撤' });
    await p.click('#process'); await p.waitForSelector('#split');
    assert.match(await p.textContent('#split'), /其他人可以先下了/); assert.equal(await p.locator('[data-answer][aria-pressed=true]').count(), 0, 'suggested, not decided');
    await p.click('[data-answer=two]'); assert.match(await p.textContent('#sp-tells'), /裁撤/); await p.fill('#title', '华东区月会');
    // move it one line on and back again: the lines are buttons
    const at = Number(await p.locator('.sp-b [data-line]').first().getAttribute('data-line'));
    await p.click(`[data-line="${at + 1}"]`); assert.equal(await p.locator('.sp-b [data-line]').first().getAttribute('data-line'), String(at + 1)); await p.click(`[data-line="${at}"]`);
    await p.fill('#sp-title', '另谈'); await p.fill('[data-add]', '李律师'); await p.press('[data-add]', 'Enter');
    assert.deepEqual(await p.$$eval('.sp-ticks input:checked', (l) => l.map((x) => x.closest('label').dataset.who)), ['顾振邦', '沈泽', '罗敏', '李律师']);
    await shot('split-new'); await p.click('#process'); await p.waitForSelector('#pair');
    assert.match(await p.textContent('#pair'), /华东区月会.*另谈/s); await p.waitForSelector('#review'); assert.ok(!SECOND.test(await p.textContent('#review'))); await shot('split-review');
    const big = p.url().split('/m/')[1].split('/')[0];
    await p.click('#to-share'); await p.waitForSelector('#people'); assert.deepEqual(await p.$$eval('.p-name', (l) => l.map((x) => x.value)), ['顾振邦', '罗敏', '田小雨', '马俊']);
    await p.click('#publish'); await p.waitForSelector('#group-msg'); assert.ok(await p.locator('#no-link').isVisible()); await p.click('#copy-group'); await p.waitForTimeout(300);
    const msg = await clip(); assert.match(msg, /^【会议纪要】华东区月会（/); assert.ok(!/http|点开/.test(msg)); assert.match(msg, /上海的展位定了/); assert.ok(!SECOND.test(msg)); assert.ok(!/顾振邦|罗敏|田小雨|马俊/.test(msg)); await p.click('#share'); await p.waitForSelector('#copy-public'); const pub = await p.getAttribute('#copy-public', 'data-url');
    await p.click('#sd-mail summary'); assert.match(await p.textContent('#mail-subject'), /^会议纪要：华东区月会/); await shot('split-share');
    // what an outsider gets from the message
    const out = await open(browser); await out.p.goto(pub); await out.p.waitForSelector('#ptitle'); assert.ok(!SECOND.test(await out.p.evaluate(() => document.documentElement.innerHTML)));
    // the smaller one: only those who stayed, and no message for a large chat by itself
    await p.click('#pair a'); await p.waitForFunction((x) => !location.pathname.includes(x), big); await p.waitForSelector('#sh-small');
    assert.deepEqual(await p.$$eval('.p-name', (l) => l.map((x) => x.value)), ['顾振邦', '沈泽', '罗敏', '李律师']); assert.ok(await p.locator('#sh-small').isVisible());
    await p.click('#publish'); await p.waitForSelector('#sd-anyway'); assert.equal(await p.locator('#group-msg').count(), 0);
    await p.goto(`${h.base}/library`); await p.waitForSelector('[data-pair]'); assert.equal(await p.locator('[data-pair]').count(), 2);
    // a phone
    const s = await p.context().storageState({ indexedDB: true }), ph = await open(browser, 'zh', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, storageState: s });
    for (const x of [`/m/${big}/share`, `/m/${big}/edit`]) { await ph.p.goto(h.base + x); await ph.p.waitForSelector('#pair'); assert.ok(await ph.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), x); }
    await ph.shot('split-phone'); assert.deepEqual([...errors, ...out.errors, ...ph.errors], []);
  } finally { await browser.close(); await h.close(); }
});

test('left open: asked again before publishing; both answers work; a place can be marked by hand', { skip, timeout: 120_000 }, async () => {
  const h = await startHub({ flow: null, llm: spy().llm }), browser = await launchChromium({ headless: true });
  try {
    const { p, errors, shot } = await open(browser), leave = async () => { await fill(p, h.base, { text: C.text, me: '顾振邦', title: '月会' }); await p.click('#process'); await p.waitForSelector('#split'); await p.click('#process'); await p.waitForSelector('#review'); };
    await leave(); assert.match(await p.textContent('#split-ask'), /其他人可以先下了/); await p.waitForTimeout(1200); await shot('split-again');
    const id = p.url().split('/m/')[1]; await p.goto(`${h.base}/m/${id}/share`); await p.click('#publish'); await p.waitForSelector('#split-ask'); assert.match(await p.textContent('#split-ask'), /其他人可以先下了/); assert.equal(await p.locator('[data-copy]').count(), 0);
    assert.equal(await p.locator('#split-one').count(), 0, 'no answer is suggested'); await p.click('#split-ask [data-answer=one]'); await p.click('#split-one'); await p.waitForSelector('[data-copy]');
    await leave(); await p.click('#split-ask [data-answer=one]'); await p.waitForFunction(() => !document.querySelector('#split-ask'));
    await leave(); await p.click('#split-ask [data-answer=two]'); await p.click('#split-do'); await p.waitForFunction(() => document.querySelector('#pair') && document.querySelector('#review')); assert.ok(!SECOND.test(await p.textContent('#review'))); assert.equal(await p.locator('#split-ask').count(), 0);
    const N = SPLITS.find((c) => c.id === 'zh-one-leaves'); await fill(p, h.base, { text: N.text, me: '邓超', title: '周会' }); await p.click('#split-mark'); await p.waitForSelector('#sp-all'); await p.locator('#sp-all [data-line]', { hasText: '第三件' }).click();
    await p.waitForSelector('.sp-ticks'); await p.click('#process'); await p.waitForSelector('#pair');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await h.close(); }
});

test('finished minutes: recognised, wording kept, remarks settled before sending, the original sentence in the margin; own to-dos first', { skip, timeout: 120_000 }, async () => {
  const h = await startHub({ flow: null }), browser = await launchChromium({ headless: true }), M = MINUTES[0];
  try {
    const { p, errors, shot, clip } = await open(browser);
    await p.goto(`${h.base}/new`); await p.fill('#transcript', M.text); await p.waitForSelector('#minutes-in'); assert.match(await p.textContent('#minutes-in'), /腾讯会议/); assert.match(await p.textContent('#mi-nocheck'), /没有文字记录可以对照/);
    assert.deepEqual([await p.inputValue('#title'), await p.inputValue('#date')], [M.title, M.date]); await shot('minutes-new');
    await p.click('#mi-other'); await p.waitForSelector('#mi-as-minutes'); await p.click('#mi-as-minutes'); await p.waitForSelector('#minutes-in');
    await p.selectOption('#me-seat', '许婧'); await p.click('#process'); await p.waitForSelector('#review');
    assert.match(await p.textContent('#mi-note'), /没有文字记录可以对照/); assert.equal(await p.locator('[data-remark]').count(), 3); await p.waitForTimeout(1200); await shot('minutes-review');
    const id = p.url().split('/m/')[1]; await p.goto(`${h.base}/m/${id}/share`); await p.click('#publish'); await p.waitForFunction(() => /评价/.test(document.querySelector('#publish-err').textContent));
    await p.goto(`${h.base}/m/${id}/edit`); await p.waitForSelector('#mi-remarks'); await p.click('#mi-drop-all'); await p.waitForFunction(() => !document.querySelector('#mi-remarks')); assert.ok(!/心不在焉|圆滑|偷换/.test(await p.textContent('#review')));
    const row = p.locator('.rblock', { hasText: '预售时间太短' }); if (await row.locator('.src-btn').getAttribute('aria-expanded') !== 'true') await row.locator('.src-btn').click(); assert.match(await p.textContent('#quotes'), /高远认为预售时间太短/);
    await p.click('#to-share'); await p.waitForSelector('#people'); await p.click('#publish'); await p.waitForSelector('#group-msg');
    await p.locator('[data-person="闻静"] [data-copy=message]').click(); assert.match(await clip(), /^闻静，你好：\n《[^》]+》（12月21日）里有你的 1 项待办：\n1\. 周五前整理年货节的客服话术/);
    assert.ok(!/闻静/.test(await p.textContent('#group-msg'))); await p.check('#sd-names'); assert.match(await p.textContent('#group-msg'), /客服话术（闻静）/); await shot('minutes-share');
    const en = await open(browser, 'en'); await en.p.goto(`${h.base}/new`); await en.p.fill('#transcript', MINUTES[3].text); await en.p.waitForSelector('#minutes-in'); assert.match(await en.p.textContent('#minutes-in'), /written by Zoom/); assert.ok(!/[一-鿿]/.test(await en.p.textContent('#minutes-in')));
    assert.deepEqual([...errors, ...en.errors], []);
  } finally { await browser.close(); await h.close(); }
});
