// Ember Hub · in the browser: links without the native curves, on plain http and inside chat apps; files people have; what leaves by the clipboard and as Word.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdirSync, readFileSync } from 'node:fs';
import { REPO } from './helpers.mjs';
import { docx, publishedMeeting, withoutCurves } from './reach.helpers.mjs';
import { openZip } from '../web/zip.js';
import { PUBLIC_HEADERS } from './reach.helpers.mjs';

let launchChromium = null;
try { ({ launchChromium } = await import('../../ember-jitsi/deps.mjs')); } catch { /* */ }
const skip = !launchChromium && 'playwright not available';
const SHOTS = path.join(REPO, '.data', 'ember-hub', 'shots', 'reach');
mkdirSync(SHOTS, { recursive: true });
const shot = (p, name, o = {}) => p.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true, ...o });
const WECHAT = 'Mozilla/5.0 (Linux; Android 12; ANG-AN00; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/107.0.5304.141 Mobile Safari/537.36 XWEB/5023 MMWEBSDK/20230202 MicroMessenger/8.0.33.2320(0x28002151) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64';

async function open(browser, { lang = 'en', off = false, init, ...opts } = {}) {
  const c = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...opts }), errors = [];
  await c.addInitScript((l) => { try { if (!localStorage.getItem('eh.lang')) localStorage.setItem('eh.lang', l); } catch { /* switched off */ } }, lang);
  if (off) await c.addInitScript(withoutCurves);
  if (init) await c.addInitScript(init);
  // every page here runs under the headers of the hosted hub: no inline script, no eval, no foreign address
  await c.route((u) => /^\/(?:v|p|m|new|about)?(?:\/|$)/.test(u.pathname) && !/\.\w+$/.test(u.pathname), async (r) => { if (r.request().resourceType() !== 'document') return r.fallback(); const x = await r.fetch(); return r.fulfill({ response: x, headers: { ...x.headers(), ...PUBLIC_HEADERS } }); });
  const p = await c.newPage(); p.setDefaultTimeout(15_000); p.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) errors.push(m.text()); }); p.on('pageerror', (e) => errors.push(`${e.message}\n${e.stack}`));
  return { c, p, errors };
}
/** What the clipboard holds, as a program that reads it would see it. */
const clipboard = (p) => p.evaluate(async () => { const [i] = await navigator.clipboard.read(), get = async (t) => (i.types.includes(t) ? (await i.getType(t)).text() : null); return { html: await get('text/html'), text: await get('text/plain') }; });
/** Presses a copy button, waits until the page says that it is done, and reads the clipboard. */
const taken = async (p, button) => { await p.evaluate(() => document.getElementById('live')?.replaceChildren()); await p.click(button); await p.waitForSelector('.toast'); return clipboard(p); };
const SECRET = /surgery/;

test('a personal link opens without native X25519 and Ed25519, and only then loads the fallback', { skip, timeout: 120_000 }, async () => {
  const s = await publishedMeeting(), browser = await launchChromium({ headless: true });
  try {
    const seen = {};
    for (const off of [false, true]) {
      const { c, p, errors } = await open(browser, { off }), urls = [];
      p.on('response', (r) => urls.push(new URL(r.url()).pathname));
      await p.goto(s.link); await p.waitForSelector('#minutes');
      assert.match(await p.textContent('#minutes'), SECRET);
      assert.equal(new URL(p.url()).hash, '');
      assert.equal(urls.some((u) => u.includes('/vendor/')), off);
      assert.ok(!urls.some((u) => /import\.js|filetext|docx\.js|transcript\.mjs|review\.mjs/.test(u)), 'a reader does not load the organiser’s parts');
      await p.reload(); await p.waitForSelector('#minutes mark.open');
      seen[off] = await p.textContent('#minutes');
      assert.deepEqual(errors, []); await c.close();
    }
    assert.equal(seen[false], seen[true]);
    // the fallback cannot be fetched: not "tampered", not blank; the key stays in the address so that it can be copied
    const { c, p } = await open(browser, { off: true });
    await p.route('**/vendor/**', (r) => r.abort());
    await p.goto(s.link); await p.waitForSelector('#v-old');
    assert.match(new URL(p.url()).hash, /#k=/);
    await p.unroute('**/vendor/**'); await p.reload(); await p.waitForSelector('#minutes');
    await c.close();
  } finally { await browser.close(); await s.close(); }
});

test('where the page cannot work, it says why: plain http, a browser too old, storage switched off, a mangled address', { skip, timeout: 120_000 }, async () => {
  const s = await publishedMeeting(), browser = await launchChromium({ headless: true });
  try {
    const far = s.link.replace('127.0.0.1', 'hub.example');
    for (const lang of ['zh', 'en']) {
      const { c, p, errors } = await open(browser, { lang, locale: lang === 'zh' ? 'zh-CN' : 'en-GB', viewport: { width: 390, height: 700 } });
      await c.route('http://hub.example:*/**', async (r) => { const x = await fetch(r.request().url().replace('hub.example', '127.0.0.1')); return r.fulfill({ status: x.status, contentType: x.headers.get('content-type'), body: Buffer.from(await x.arrayBuffer()) }); });
      await p.goto(far); await p.waitForSelector('#v-insecure');
      assert.match(await p.textContent('#view'), lang === 'zh' ? /这个地址不安全/ : /This address is not secure/);
      assert.match(p.url(), /#k=/, 'the key is still there to be copied');
      await shot(p, `insecure-${lang}`); assert.deepEqual(errors, []); await c.close();
    }
    { // a module that does not even parse: what an old browser sees
      const { c, p } = await open(browser);
      await p.route('**/minutes.js', (r) => r.fulfill({ contentType: 'text/javascript', body: 'const a ||||= 1;' }));
      await p.goto(s.link); await p.waitForSelector('#v-old'); await shot(p, 'too-old'); await c.close();
    }
    { // DOM storage and IndexedDB off, as in many WebViews
      const { c, p, errors } = await open(browser, { init: () => { for (const k of ['localStorage', 'sessionStorage', 'indexedDB']) Object.defineProperty(window, k, { get() { return k === 'indexedDB' ? undefined : null; }, configurable: true }); } });
      await p.goto(s.link); await p.waitForSelector('#minutes mark.open'); assert.deepEqual(errors, []); await c.close();
    }
    for (const bad of [s.link.replace('#', '%23'), s.link.replace('#k=', '%23k%3D'), s.link.replace('#', '?from=singlemessage&isappinstalled=0#'), `${s.link}&from=timeline`]) {
      const { c, p } = await open(browser); await p.goto(bad); await p.waitForSelector('#minutes mark.open');
      assert.ok(!p.url().includes(s.seed), 'the key leaves the address'); await c.close();
    }
  } finally { await browser.close(); await s.close(); }
});

test('inside a chat app: a cut link is explained, the whole message can be pasted, and the full link taken along', { skip, timeout: 120_000 }, async () => {
  const s = await publishedMeeting(), browser = await launchChromium({ headless: true });
  try {
    const { c, p, errors } = await open(browser, { lang: 'zh', userAgent: WECHAT, viewport: { width: 390, height: 844 }, permissions: ['clipboard-read', 'clipboard-write'] });
    await p.goto(s.link.split('#')[0]); await p.waitForSelector('#v-missing');
    assert.match(await p.textContent('#ia-lost'), /微信有时会把链接里 # 后面的部分去掉/); await shot(p, 'wechat-key-missing');
    await p.fill('#paste-link', `Ada 你好，这是 12 月 8 日「Library board」的纪要： ${s.link} 谁拿到这条链接都能打开。`); await p.click('#paste-go');
    await p.waitForSelector('#minutes mark.open'); await p.waitForTimeout(900);
    assert.match(await p.textContent('#in-app'), /你正在微信里看/); await shot(p, 'wechat-open');
    await p.click('#ia-copy'); await p.waitForSelector('.toast'); assert.equal(await p.evaluate(() => navigator.clipboard.readText()), s.link);
    const dl = p.waitForEvent('download'); await p.click('#dl-docx'); await dl; await p.waitForSelector('.toast:has-text("常常存不了文件")');
    assert.deepEqual(errors, []); await c.close();
  } finally { await browser.close(); await s.close(); }
});

test('copy and Word: public unless chosen, and the room version always says what it is', { skip, timeout: 120_000 }, async () => {
  const s = await publishedMeeting(), browser = await launchChromium({ headless: true });
  try {
    const { c, p, errors } = await open(browser, { permissions: ['clipboard-read', 'clipboard-write'] });
    await p.goto(s.link); await p.waitForSelector('#take');
    const word = async () => { const d = p.waitForEvent('download'); await p.click('#dl-docx'); const f = await d, z = openZip(new Uint8Array(readFileSync(await f.path()))); const read = async (n) => new TextDecoder().decode(await z.read(n)); return { name: f.suggestedFilename(), body: await read('word/document.xml'), foot: await read('word/footer1.xml') }; };
    // as it opens: public
    assert.equal(await p.isChecked('#tk-pick [value=public]'), true);
    let b = await taken(p, '#copy-minutes');
    for (const x of [b.html, b.text]) { assert.doesNotMatch(x, SECRET); assert.match(x, /Public version: sealed passages are left out/); assert.match(x, /library stays open on Sundays/); }
    assert.match(b.html, /<h1[^>]*>Library board<\/h1>[\s\S]*<h2>[\s\S]*<ul><li><strong>/); assert.doesNotMatch(b.text, /[#*]{2}|\*\*|<|You said this/);
    let w = await word(); assert.equal(w.name, 'Library board (public).docx'); assert.doesNotMatch(w.body, SECRET); assert.match(w.body, /NoticePublic/);
    await shot(p, 'take-public');
    // chosen: the room version
    await p.check('#tk-pick [value=room]');
    assert.match(await p.textContent('#tk-warn'), /only in the room/); assert.match(await p.textContent('#copy-minutes'), /room-only/i); await shot(p, 'take-room');
    b = await taken(p, '#copy-minutes');
    assert.match(b.html, /<span[^>]*background-color[^>]*>[^<]*surgery/, 'highlighted'); for (const x of [b.html, b.text]) { assert.match(x, SECRET); assert.ok(x.indexOf('Contains things said in the room') < x.search(SECRET), 'the notice comes first'); assert.doesNotMatch(x, /You said this|spoke on this/); }
    w = await word(); assert.equal(w.name, 'Library board (room only).docx'); assert.match(w.body, SECRET); assert.match(w.body, /NoticeRoom[\s\S]*Contains things said in the room/); assert.match(w.foot, /Do not pass on/);
    // to-dos alone: the invoice is public, so this list needs no warning even here
    if (await p.isVisible('#copy-todos')) { b = await taken(p, '#copy-todos'); assert.match(b.text, /^Library board · to-dos[\s\S]*☐ /); assert.doesNotMatch(b.text, SECRET); }
    await p.reload(); await p.waitForSelector('#take'); assert.equal(await p.isChecked('#tk-pick [value=public]'), true, 'the choice is not remembered');
    // Chrome holds the HTML it puts on the clipboard against the page's policy and says so; the styles arrive all the same (checked above)
    assert.deepEqual(errors.filter((e) => !/^Applying inline style violates/.test(e)), []); await c.close();

    // no clipboard interface at all: the old command still carries both forms
    const old = await open(browser, { init: () => { Object.defineProperty(navigator, 'clipboard', { value: undefined }); window.taken = {}; const set = DataTransfer.prototype.setData; DataTransfer.prototype.setData = function (t, v) { window.taken[t] = v; return set.call(this, t, v); }; } });
    await old.p.goto(s.link); await old.p.waitForSelector('#take'); await old.p.click('#copy-minutes'); await old.p.waitForSelector('.toast');
    const got = await old.p.evaluate(() => window.taken); assert.match(got['text/html'], /<h2>/); assert.match(got['text/plain'], /^Library board/); assert.deepEqual(old.errors, []); await old.c.close();
    // and when even that is refused, the text is there to be copied by hand
    const none = await open(browser, { init: () => { Object.defineProperty(navigator, 'clipboard', { value: undefined }); Document.prototype.execCommand = () => false; } });
    await none.p.goto(s.link); await none.p.waitForSelector('#take'); await none.p.click('#copy-minutes'); await none.p.waitForSelector('#by-hand[open]');
    assert.match(await none.p.inputValue('#by-hand textarea'), /Public version/); await none.c.close();
  } finally { await browser.close(); await s.close(); }
});

test('import: a Teams .docx, a numbered 飞书妙记 file with names filled in, one voice stopped, wrong files explained', { skip, timeout: 120_000 }, async () => {
  const s = await publishedMeeting(), browser = await launchChromium({ headless: true });
  try {
    const { c, p, errors } = await open(browser, { lang: 'zh' }), posts = [];
    p.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/api/meetings')) posts.push(JSON.parse(r.postData())); });
    const put = (name, body) => p.setInputFiles('#file', { name, mimeType: 'application/octet-stream', buffer: Buffer.from(body) });
    await p.goto(`${s.h.base}/new`); await p.waitForSelector('#drop');
    await put('Weekly call-20261015_093034-Meeting Recording.docx', docx(['October 15, 2026, 4:30PM', 'Jana Helm started transcription', 'Jana Helm   0:35\nOkay everyone.\nTwo things today.', 'Tom Okafor   2:21\nI am here.', 'Jana Helm stopped transcription']));
    await p.waitForSelector('#speakers'); assert.deepEqual(await p.$$eval('#speakers .spk', (x) => x.map((e) => e.dataset.label)), ['Jana Helm', 'Tom Okafor']);
    assert.match(await p.textContent('#detect'), /看起来是 Teams 的文字记录，有 2 个人/); assert.equal(await p.inputValue('#date'), '2026-10-15');

    for (const [name, body, says] of [['a.pdf', '%PDF-1.7 x', /PDF/], ['a.m4a', '\0\0\0 ftypM4A ', /录音或录像/], ['a.doc', Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 1, 2]), /另存为 \.docx/]]) { await put(name, body); await p.waitForSelector('#im-error'); assert.match(await p.textContent('#im-error'), says); assert.equal(await p.isVisible('#process'), false); }

    // nobody named: never written up as one person's words
    await p.fill('#transcript', '预算批下来了。\n下周一开始动工。\n大家回去准备一下材料。'); await p.waitForSelector('#im-read');
    assert.match(await p.textContent('#detect'), /没有识别出说话人/); await shot(p, 'import-one-voice');
    await p.fill('#title', '周会'); await p.click('#process'); assert.match(await p.textContent('#new-rest'), /先弄清楚是谁在说话/); assert.equal(posts.length, 0);

    await put('产品周会.txt', readFileSync(new URL('./fixtures/lark-gbk.txt', import.meta.url)));
    await p.waitForSelector('#im-names'); assert.equal(await p.locator('.im-voice').count(), 3); assert.match(await p.textContent('#im-names'), /植物园/);
    await p.fill('[data-name-for="说话人 1"]', '何静怡'); await p.fill('[data-name-for="说话人 2"]', '周建国'); await p.fill('[data-name-for="说话人 3"]', '何静怡'); await shot(p, 'import-names');
    assert.equal(await p.inputValue('#title'), '周会', 'a title that was typed stays'); assert.equal(await p.inputValue('#date'), '2026-10-20'); await p.selectOption('#me-seat', { label: '周建国' }); await p.click('#process'); await p.waitForURL('**/m/**');
    assert.equal(posts.length, 1); assert.equal(posts[0].myLabel, '周建国');
    assert.deepEqual([...new Set(JSON.parse(posts[0].transcript).lines.map((l) => l[0]))], ['何静怡', '周建国']);
    await p.waitForSelector('#review'); assert.deepEqual(errors, []); await c.close();

    const m = await open(browser, { lang: 'zh', viewport: { width: 390, height: 844 } });
    await m.p.goto(`${s.h.base}/new`); await m.p.fill('#transcript', '说话人 1 00:12\n人差不多齐了，咱们开始吧。\n说话人 2 00:24\n春游我先说两句？我看植物园不错。'); await m.p.waitForSelector('#im-names'); await shot(m.p, 'import-names-phone');
    assert.ok(await m.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await m.c.close();
  } finally { await browser.close(); await s.close(); }
});
