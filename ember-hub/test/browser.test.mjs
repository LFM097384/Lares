// Ember Hub · 浏览器小场景(Playwright,mock LLM):页面里没有 "null"/"undefined" 字样;
// 第一次用的「试试演示会议」;失败会议的「重试」;系统议题名本地化;封条明细(ⓘ)。
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { startHub, demoTranscript } from './helpers.mjs';
import { parseTranscript } from '../../ember/seal/transcript.mjs';

let launchChromium = null;
try { ({ launchChromium } = await import('../../ember-jitsi/deps.mjs')); } catch { /* */ }

const noJunk = async (page, where) => {
  const txt = await page.evaluate(() => document.body.innerText);
  assert.doesNotMatch(txt, /\b(null|undefined|NaN)\b|\[object Object\]/, `${where}: stray null/undefined text`);
};

test('browser: no null text, first-run demo meeting, Retry, localized Room-only, seal breakdown', { skip: !launchChromium && 'playwright not available', timeout: 120_000 }, async () => {
  const h = await startHub();
  const browser = await launchChromium({ headless: true });
  const errors = [];
  try {
    const c = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    await c.addInitScript(() => { if (!localStorage.getItem('eh.lang')) localStorage.setItem('eh.lang', 'en'); });
    const p = await c.newPage();
    p.setDefaultTimeout(30_000);
    p.on('pageerror', (e) => errors.push(e.message));

    // 未登录的欢迎页:两种语言都没有 "null"
    await p.goto(h.base + '/');
    await p.waitForSelector('#name');
    await noJunk(p, 'welcome (en)');
    const toggleLang = async () => { await p.evaluate(() => { window.__old = document.querySelector('#minutes'); }); await p.click('#lang'); await p.waitForFunction(() => !window.__old?.isConnected && document.querySelector('#minutes')); };
    const relang = async (l) => { await p.evaluate((x) => localStorage.setItem('eh.lang', x), l); await p.reload(); await p.waitForSelector('#name'); };
    await relang('zh');
    await noJunk(p, 'welcome (zh)');
    assert.match(await p.textContent('#top'), /English/);
    await relang('en');

    // 生成身份 → 空书架 → 「试试演示会议」
    await p.fill('#name', 'New User');
    await p.click('#create');
    await p.click('#continue');
    await p.waitForSelector('#try-sample');
    await noJunk(p, 'empty library');
    await p.click('#try-sample');
    await p.waitForSelector('#progress');
    await p.waitForSelector('#minutes');
    const id = p.url().split('/m/')[1];
    assert.ok(id, 'navigated to the new meeting');
    assert.match(await p.textContent('.mhead'), /Organiser|组织者/);
    await noJunk(p, 'meeting');

    // 封条明细:点 ⓘ 才出现,按类型拆开,并解释其余封条属于别人
    assert.ok(await p.locator('#seal-detail').isHidden());
    await p.click('#seal-info');
    const detail = await p.textContent('#seal-detail');
    assert.match(detail, /you opened/i);
    assert.match(detail, /belong to other people/);
    assert.doesNotMatch(await p.textContent('#seal-stats'), /still sealed/);

    // 系统议题名:英文会议在中文界面里显示「会内事项」
    const a = await (await p.request.get(`${h.base}/api/meetings/${id}/public`)).json();
    const roomOnly = a.blocks.some((b) => b.topic === 'Room-only');
    await toggleLang();
    const zhText = await p.textContent('#minutes');
    assert.doesNotMatch(zhText, /Room-only/);
    assert.ok(roomOnly, 'the demo meeting has a Room-only topic');
    assert.match(zhText, /会内事项/);
    await p.click('#seal-info');
    assert.match(await p.textContent('#seal-detail'), /其余封条属于别人/);
    await p.click('[data-viewas="outsider"]'); await p.waitForSelector('#outsider-note');
    assert.doesNotMatch(await p.textContent('#minutes'), /Room-only/);
    await toggleLang();

    // 失败的会议(有保存的转写)→ 组织者看到「重试」→ 重新处理到 ready
    const M = path.join(h.dataDir, 'meetings');
    const f = JSON.parse(readFileSync(path.join(M, `${id}.json`), 'utf8'));
    writeFileSync(path.join(M, `${id}.json`), JSON.stringify({ ...f, status: 'error', error: 'boom', steps: f.steps.map((s) => ({ ...s, state: s.name === 'seal' ? 'error' : 'done' })) }));
    writeFileSync(path.join(M, `${id}.transcript.json`), JSON.stringify({ lines: parseTranscript(demoTranscript()), organiserLabel: 'Maya Chen' }));
    await p.reload();
    await p.waitForSelector('#failed');
    assert.match(await p.textContent('#failed'), /boom/);
    await noJunk(p, 'failed meeting');
    await p.click('#retry');
    await p.waitForSelector('#progress');
    await p.waitForSelector('#minutes');
    assert.equal(JSON.parse(readFileSync(path.join(M, `${id}.json`), 'utf8')).status, 'ready');

    // 其它页面也没有 "null"
    for (const route of ['/library', '/ask', '/new']) { await p.goto(h.base + route); await p.waitForSelector('h1'); await p.waitForTimeout(300); await noJunk(p, route); }
    assert.deepEqual(errors, [], 'no page errors');
  } finally { await browser.close(); await h.close(); }
});
