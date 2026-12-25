#!/usr/bin/env node
// Ember Hub · opens a personal link in whatever browsers are at hand and prints what happened (not part of the test run: the
// old browsers have to be downloaded first).
//   node ember-hub/tool/browser-matrix.mjs browsers.json [--shots <folder>]
//   browsers.json: [{"name":"Chromium 89", "engine":"chromium", "playwright":"<folder of the playwright package>", "exe":"<optional executable>", "browsers":"<optional PLAYWRIGHT_BROWSERS_PATH>"}]
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { publishedMeeting, withoutCurves } from '../test/reach.helpers.mjs';

const [file] = process.argv.slice(2), i = process.argv.indexOf('--shots'), shots = i > 0 ? process.argv[i + 1] : null;
if (shots) mkdirSync(shots, { recursive: true });
const zh = `何静怡: 图书馆三月起周日开放。\n周建国: 屋顶维修要九千二百元，六月前必须完成。\n林芳: 读书会周二需要大一点的房间。\n周建国: 我下周不在，我妈妈要做手术。\n林芳: 我来寄出二月的发票。\n何静怡: 大家同意夏天的聚会改到花园。`;
const site = await publishedMeeting({ talk: zh, lang: 'zh', title: '图书馆理事会', who: '周建国' });
const rows = [];
for (const b of JSON.parse(readFileSync(file, 'utf8'))) {
  if (b.browsers) process.env.PLAYWRIGHT_BROWSERS_PATH = b.browsers; else delete process.env.PLAYWRIGHT_BROWSERS_PATH;
  const pw = createRequire(path.join(b.playwright, 'package.json'))(b.playwright), browser = await pw[b.engine].launch({ headless: true, executablePath: b.exe || undefined });
  for (const off of [false, true]) {
    const row = { browser: b.name, version: browser.version(), curves: off ? 'native switched off' : 'as it is' }, errors = [];
    const c = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'zh-CN' });
    if (off) await c.addInitScript(withoutCurves);
    const p = await c.newPage(); p.setDefaultTimeout(20000);
    p.on('pageerror', (e) => errors.push(e.message)); let vendor = 0; p.on('request', (r) => { if (r.url().includes('/vendor/')) vendor++; });
    try {
      const t0 = Date.now(); await p.goto(site.link); await p.waitForSelector('#minutes, .v-note'); row.ms = Date.now() - t0;
      row.opened = await p.locator('#minutes mark.open').count(); row.used = await p.evaluate(async () => { const m = await import('/lib/seal/curves.mjs'); const u = await m.curvesInUse(); return `X25519 ${u.X25519}, Ed25519 ${u.Ed25519}`; }); row.fallbackLoaded = vendor > 0;
      row.hash = await p.evaluate(() => location.hash);
      if (shots) await p.screenshot({ path: path.join(shots, `link-${b.name.replace(/\W+/g, '-')}${off ? '-off' : ''}.png`), fullPage: false });
      await p.goto(`${site.h.base}/about`); await p.waitForSelector('#l-slot[aria-busy="false"] .block, .l-slot .banner'); row.landing = (await p.locator('.l-slot .block').count()) > 0;
      await p.goto(`${site.h.base}/new`); await p.waitForSelector('#transcript'); await p.fill('#transcript', '说话人 1 00:01\n早上好。\n说话人 2 00:05\n大家好。'); await p.waitForSelector('#im-names'); row.importer = await p.locator('.im-voice').count();
      await p.fill('[data-name-for="说话人 1"]', '何静怡'); await p.fill('[data-name-for="说话人 2"]', '周建国'); await p.fill('#title', '周会'); await p.selectOption('#me-seat', { label: '何静怡' }); await p.click('#process');
      await p.waitForSelector('#review, .banner.warn'); row.review = (await p.locator('#review').count()) > 0;
      if (shots && !off) await p.screenshot({ path: path.join(shots, `review-${b.name.replace(/\W+/g, '-')}.png`) });
    } catch (e) { row.failed = e.message.split('\n')[0]; if (shots) await p.screenshot({ path: path.join(shots, `FAILED-${b.name.replace(/\W+/g, '-')}.png`) }).catch(() => {}); }
    if (errors.length) row.errors = errors.slice(0, 3);
    rows.push(row); console.log(JSON.stringify(row)); await c.close();
  }
  await browser.close();
}
await site.close();
if (shots) writeFileSync(path.join(shots, 'matrix.json'), JSON.stringify(rows, null, 1));
