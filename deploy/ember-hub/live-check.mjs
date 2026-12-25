#!/usr/bin/env node
// Ember Hub · 从外面把公网上的 hub 走一遍(真 DeepSeek,干净的浏览器),桌面和手机各一次,最后删掉测试会议。
//   $env:HUB_CODE='<邀请码>'; node deploy/ember-hub/live-check.mjs [--proxy http://127.0.0.1:21808] [--only desktop|phone] [--shots <目录>]
// 每一遍用掉这个码今天的一场会。邀请码从环境变量读,不打印。
import path from 'node:path';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { launchChromium } from '../../ember-jitsi/deps.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const base = process.env.HUB_URL || 'https://hub.107-173-80-39.sslip.io', code = process.env.HUB_CODE, shots = arg('--shots'), proxy = arg('--proxy');
if (!code) { console.error('set HUB_CODE'); process.exit(2); }
if (shots) mkdirSync(shots, { recursive: true });
const transcript = readFileSync(path.join(REPO, 'ember', 'seal', 'demo', 'kl-weekly.zh.txt'), 'utf8');
let failed = 0; const ok = (what, good, extra = '') => { console.log(`${good ? 'PASS' : 'FAIL'}  ${what}${extra ? `  (${extra})` : ''}`); if (!good) failed++; };

const browser = await launchChromium({ headless: true, ...(proxy ? { proxy: { server: proxy } } : {}) });
const VIEW = { desktop: { viewport: { width: 1280, height: 900 } }, phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } };
for (const kind of arg('--only') ? [arg('--only')] : ['desktop', 'phone']) {
  const bad = [], sent = [];
  const fresh = async () => { const c = await browser.newContext({ ...VIEW[kind], locale: 'zh-CN' }), p = await c.newPage(); p.setDefaultTimeout(45_000); p.on('pageerror', (e) => bad.push(e.message)); p.on('console', (m) => { if (/Content Security Policy|Refused to/.test(m.text())) bad.push(m.text()); }); p.on('request', (r) => { sent.push(`${r.url()} ${r.postData() || ''}`); if (!r.url().startsWith(base) && !/^(?:data|blob):/.test(r.url())) bad.push(`third party: ${r.url()}`); }); p.on('dialog', (d) => d.accept()); return p; };
  const flat = (p) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), shot = (p, n) => shots && p.screenshot({ path: path.join(shots, `${kind}-${n}.png`), fullPage: true });
  let org, id;
  try {
    org = await fresh(); await org.goto(base); await org.waitForSelector('#l-note'); await shot(org, '1-landing');
    ok(`${kind}: landing tells who could read a transcript`, /运行服务器的人这时有办法看到/.test(await org.textContent('body')));
    ok(`${kind}: nothing on the landing page claims to be local`, !/本地开发版|只能在这台电脑|localhost/.test(await org.textContent('body')));
    await org.goto(`${base}/new#code=${code}`); await org.click('#code-go'); await org.waitForSelector('#transcript');
    ok(`${kind}: the code left the address bar`, !org.url().includes(code));
    await org.fill('#transcript', transcript); await org.waitForSelector('#speakers'); await org.fill('#title', '部署检查'); await org.selectOption('#me-seat', { index: 2 });
    await shot(org, '2-new'); const t0 = Date.now(); await org.click('#process'); await org.waitForSelector('#review', { timeout: 240_000 });
    ok(`${kind}: minutes written by DeepSeek`, true, `${Math.round((Date.now() - t0) / 1000)} s`); id = org.url().split('/m/')[1]; await shot(org, '3-review');
    await org.goto(`${base}/m/${id}/share`); await org.click('#publish'); await org.waitForSelector('[data-copy=link]', { timeout: 60_000 });
    ok(`${kind}: published; the organiser sees the expiry date, and no "only on this computer"`, (await org.locator('#sh-expires').count()) === 1 && !(await org.locator('#only-here').count())); await shot(org, '4-share');
    const links = await org.locator('[data-copy=link]').evaluateAll((l) => l.map((b) => [b.closest('.person').dataset.person, b.dataset.url]));
    ok(`${kind}: everybody has a link`, links.length >= 3, String(links.length)); if (links.length < 3) throw new Error('no links to test');
    await org.click('#share'); const open = await org.locator('#copy-public').getAttribute('data-url'), seen = [];
    for (const [, url] of links.slice(0, 3)) {
      const p = await fresh(); await p.goto(url); await p.waitForSelector('#v-save');
      const mine = await p.locator('[data-mine]').count(), text = await p.textContent('.sheet'); seen.push(text);
      ok(`${kind}: personal link ${seen.length} opens`, mine > 0 && !p.url().includes('#k='), `${mine} of their own lines`);
      ok(`${kind}: personal link ${seen.length} fits the screen`, await flat(p)); await shot(p, `5-person${seen.length}`); await p.context().close();
    }
    const out = await fresh(); await out.goto(open); await out.waitForSelector('.sheet'); await shot(out, '6-public');
    ok(`${kind}: public link opens with nothing personal`, (await out.locator('[data-mine]').count()) === 0 && (await out.locator('.locked').count()) > 0, `${await out.locator('.locked').count()} sealed passages`);
    const plain = await out.textContent('.sheet'), names = links.map(([w]) => w).filter((n) => plain.includes(n)); ok(`${kind}: no speaker's name in the public part`, !names.length);
    ok(`${kind}: the versions differ`, new Set([...seen, plain]).size === seen.length + 1);
    const cookie = (await org.context().cookies()).find((c) => c.name === '__Host-eh_sid'); ok(`${kind}: session cookie HttpOnly, Secure, Strict`, !!cookie?.httpOnly && cookie.secure && cookie.sameSite === 'Strict');
    const seeds = links.map(([, u]) => u.split('#k=')[1]); ok(`${kind}: no link key was ever sent`, seeds.every((s) => s && !sent.some((r) => r.includes(s))));
    await org.goto(`${base}/ask`); await org.fill('#question', '上次定了什么？'); await org.click('#ask-send'); await org.waitForSelector('[data-answer] .sources *', { timeout: 60_000 });
    ok(`${kind}: Ask answers`, (await org.textContent('[data-answer] .body')).length > 20); await shot(org, '7-ask');
    for (const u of [links[0][1], open]) { const r = await org.context().request.get(u.split('#')[0], { headers: {} }).catch(() => null); ok(`${kind}: ${u.includes('/v/') ? 'personal' : 'public'} page is noindex, no-referrer`, r?.headers()['x-robots-tag']?.includes('noindex') && r.headers()['referrer-policy'] === 'no-referrer'); }
  } catch (e) { ok(`${kind}: ${e.message.split('\n')[0]}`, false); if (org) await shot(org, 'failed'); }
  if (id) { const s = await org.evaluate(async (x) => { const d = await fetch(`/api/meetings/${x}`, { method: 'DELETE' }); const v = await fetch(`/api/v/${x}`); return [d.status, v.status]; }, id); ok(`${kind}: test meeting deleted, its links are dead`, s[0] === 200 && s[1] === 404, s.join(' ')); }
  ok(`${kind}: no script error, policy violation or third-party request`, !bad.length, bad.slice(0, 3).join(' | '));
}
await browser.close(); console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
