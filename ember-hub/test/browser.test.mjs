// Ember Hub · 浏览器小场景(Playwright,mock LLM):页面里没有 "null"/"undefined" 字样;
// 第一次用的「试试演示会议」;失败会议的「重试」;系统议题名本地化;封条明细(ⓘ)。
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import http from 'node:http';
import os from 'node:os';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync, statSync } from 'node:fs';
import { startHub, demoTranscript, seal, REPO } from './helpers.mjs';
import { MEETING } from '../web/sample/meeting.mjs';
import { buildStatic } from '../web/build-static.mjs';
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
    await p.goto(h.base + '/welcome');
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
    assert.match(await p.textContent('.sheet-h'), /Organiser|组织者/);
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
    assert.match(await p.textContent('#seal-detail'), /其余的属于别人/);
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
    // 「其中哪一位是你」列得出每位发言人
    await p.fill('#transcript', 'New User: Morning.\nTomas Berg: Hello.');
    await p.waitForSelector('#speakers');
    assert.deepEqual(await p.$$eval('#me-seat option', (o) => o.map((x) => x.value)), ['?', '', 'New User', 'Tomas Berg']);
    assert.equal(await p.inputValue('#me-seat'), 'New User');
    assert.deepEqual(errors, [], 'no page errors');
  } finally { await browser.close(); await h.close(); }
});

// ---------- 落地页示例:真的封存文件,真的解密 ----------
const SAMPLE = path.join(REPO, 'ember-hub', 'web', 'sample');
const readSample = (f) => JSON.parse(readFileSync(path.join(SAMPLE, f), 'utf8'));
const KEYS = readSample('PUBLIC-SAMPLE-KEYS.json');
const VIEWERS = ['outsider', 'participant', 'speaker', 'organiser'];
const secretsOf = (lang) => MEETING[lang].topics.flatMap(([, bs]) => bs).flatMap(([, , src]) => [...src.matchAll(/\[\[(.+?)\]\]|\{\{(.+?)\}\}/g)].map((m) => m[1] || m[2]));
const openAs = (lang, who) => seal.openArtefact(readSample(`minutes.${lang}.ember.json`), KEYS.readers[who] || null, { signer: KEYS.signer });

test('landing sample: committed artefacts are sealed for real and open to four different depths', async () => {
  for (const lang of ['zh', 'en']) {
    const raw = readFileSync(path.join(SAMPLE, `minutes.${lang}.ember.json`), 'utf8');
    const secrets = secretsOf(lang);
    assert.ok(secrets.length >= 4);
    for (const s of secrets) assert.ok(!raw.includes(s), `plaintext in the sealed file: ${s}`);
    const v = Object.fromEntries(await Promise.all(VIEWERS.map(async (k) => [k, await openAs(lang, k)])));
    assert.ok(v.outsider.blocks.length >= 10 && v.outsider.blocks.length <= 14);
    assert.equal(v.outsider.opened.length, 0);
    const text = (x) => x.blocks.map((b) => b.text).join('\n');
    for (const k of VIEWERS.slice(1)) for (const s of secrets) assert.ok(text(v[k]).includes(s), `${lang}/${k} opens "${s}"`);
    assert.deepEqual([v.participant.attributions.length, v.participant.counts.length], [0, 0]);
    assert.ok(v.speaker.attributions.length >= 2); assert.equal(v.speaker.counts.length, 0);
    assert.equal(v.organiser.attributions.length, 0); assert.deepEqual([v.speaker.mine.length, v.participant.mine.length, v.participant.owners.length, v.outsider.owners.length, v.outsider.lockedOwners.length], [1, 0, 2, 0, 2]); assert.equal(v.organiser.counts.length, MEETING[lang].topics.length);
  }
  assert.match(KEYS.WARNING, /PUBLIC THROWAWAY SAMPLE KEYS/);
});

// 在真浏览器里切换四种人,核对 DOM(url 可以是 hub,也可以是静态导出)
async function checkLanding(browser, url, lang, { reducedMotion = 'no-preference' } = {}) {
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion });
  await c.addInitScript((l) => localStorage.setItem('eh.lang', l), lang);
  const p = await c.newPage();
  p.setDefaultTimeout(20_000);
  const errors = [], requests = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/40[14]/.test(m.text())) errors.push(m.text()); });
  p.on('request', (r) => requests.push(r.url()));
  await p.goto(url);
  await p.waitForSelector('#l-slot[data-ready]');
  await noJunk(p, 'landing');
  const secrets = secretsOf(lang);
  const layout = () => p.evaluate(() => JSON.stringify([...document.querySelectorAll('.l-sheet, #l-who, #l-slot [data-block]')].map((e) => { const r = e.getBoundingClientRect(); return [r.top, r.height].map(Math.round); })));
  const clean = async (when) => { const dom = await p.evaluate(() => document.documentElement.outerHTML); for (const s of secrets) assert.ok(!dom.includes(s), `${when}: outsider DOM contains "${s}"`); };
  assert.equal(await p.locator('#l-slot .locked').count(), secrets.length);
  assert.equal(await p.locator('#l-slot mark.open, #l-slot [data-mine], #l-slot [data-count]').count(), 0);
  await clean('first view');
  const base = await layout();
  const box = await p.locator('.l-sheet').boundingBox();
  assert.ok(box.y + box.height <= 900, 'the whole sample fits the first screen at 1440x900');
  await p.focus('#l-tabs input[value=outsider]');
  for (const k of ['participant', 'speaker', 'organiser']) {
    await p.keyboard.press('ArrowRight'); // 键盘就能切
    await p.waitForSelector(`#l-slot[data-viewer=${k}]`);
    assert.equal(await p.locator('.breaking').count() > 0, reducedMotion !== 'reduce', 'seal animation only without reduced motion');
    const v = await openAs(lang, k);
    const got = await p.evaluate(() => ({ marks: [...document.querySelectorAll('#l-slot mark.open')].map((m) => [...m.querySelectorAll('.ink')].map((x) => x.textContent).join('')), mine: [...document.querySelectorAll('#l-slot [data-mine]')].map((n) => n.closest('[data-block]').dataset.block), counts: [...document.querySelectorAll('#l-slot [data-count]')].map((n) => +n.dataset.count), locked: document.querySelectorAll('#l-slot .locked').length }));
    assert.deepEqual(got.marks, v.blocks.flatMap((b) => b.parts.filter((x) => x.sealId).map((x) => x.text)));
    assert.deepEqual(got.mine, v.attributions.map((a) => a.blockId));
    assert.deepEqual(got.counts, MEETING[lang].topics.flatMap(([t0]) => v.counts.filter((x) => x.topic === t0).map((x) => x.speakers)));
    assert.equal(got.locked, 0);
    assert.equal(await layout(), base, `no layout shift: ${k}`);
  }
  await p.click('#l-tabs input[value=outsider]');
  await p.waitForSelector('#l-slot[data-viewer=outsider]');
  await clean('after switching back');
  assert.equal(await layout(), base);
  // 不是写死的文字:文件被改一个字,示例就打不开
  await p.route('**/minutes.*.ember.json', async (r) => { const res = await r.fetch(); await r.fulfill({ response: res, body: (await res.text()).replace(/"text":"./, '"text":"X') }); });
  await p.reload();
  await p.waitForSelector('#l-slot .banner.warn');
  assert.equal(await p.locator('#l-slot [data-block]').count(), 0);
  assert.deepEqual(errors, []);
  await c.close();
  return requests;
}

test('landing page: real in-browser decryption, clean outsider DOM, no layout shift, both languages', { skip: !launchChromium && 'playwright not available', timeout: 120_000 }, async () => {
  const h = await startHub();
  const browser = await launchChromium({ headless: true });
  try {
    for (const lang of ['zh', 'en']) await checkLanding(browser, h.base + '/', lang);
    const reqs = await checkLanding(browser, h.base + '/', 'en', { reducedMotion: 'reduce' });
    assert.ok(reqs.every((u) => u.startsWith(h.base)), 'no external requests');
    // 样例入口:不问名字,钥匙悄悄做好,直接开始
    const p = await browser.newPage(); p.setDefaultTimeout(20_000);
    await p.goto(h.base + '/'); await p.click('#sample');
    await p.waitForURL(/\/m\//); await p.waitForSelector('#minutes, #review');
    assert.match(p.url(), /\/m\//);
  } finally { await browser.close(); await h.close(); }
});

test('static export: self-contained, works from a sub-path, no hub needed', { skip: !launchChromium && 'playwright not available', timeout: 120_000 }, async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ember-static-'));
  const out = path.join(dir, 'site');
  const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x').pathname, f = path.join(out, u.replace(/^\/some\/path\//, '') || 'index.html');
    if (!u.startsWith('/some/path/') || !existsSync(f) || !statSync(f).isFile()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); res.end(readFileSync(f));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`, url = origin + '/some/path/';
  const browser = await launchChromium({ headless: true });
  try {
    buildStatic({ out });
    for (const lang of ['zh', 'en']) { const reqs = await checkLanding(browser, url, lang); assert.ok(reqs.every((u) => u.startsWith(url)), 'only files from the exported folder'); }
    const p = await browser.newPage();
    await p.goto(url); await p.waitForSelector('#run');
    assert.equal(await p.getAttribute('#bring', 'href'), '#run', 'without a hub the button explains how to run one');
    buildStatic({ out, hub: 'https://hub.example.org/' });
    await p.reload(); await p.waitForSelector('#sample');
    assert.equal(await p.getAttribute('#bring', 'href'), 'https://hub.example.org/new');
    writeFileSync(path.join(dir, 'mine.txt'), 'x');
    assert.throws(() => buildStatic({ out: dir }), /not empty/, 'never wipes a folder it did not write');
  } finally { await browser.close(); server.close(); rmSync(dir, { recursive: true, force: true }); }
});
