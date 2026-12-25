// Ember Hub · 浏览器端到端(Playwright,四个浏览器上下文)。
//   mock 版:默认跑(EMBER_HUB_LLM=mock 等价:关口走确定性 mock,问答走本地 mock)。
//   真 DeepSeek 版:EMBER_HUB_E2E_REAL=1 且 .data/ember-hub/deepseek.env 有 key 时才跑(会花钱、约 1 分钟)。
// 截图写到 .data/ember-hub/shots/(真 DeepSeek 版写到 shots/real/)。
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdirSync, readFileSync } from 'node:fs';
import { startHub, REPO, seal } from './helpers.mjs';
import { loadDeepSeekEnv, makeLLM } from '../server/llm.mjs';
import { parseTranscriptFile as parseTranscript } from '../../ember/seal/transcript.mjs';

let launchChromium = null;
try { ({ launchChromium } = await import('../../ember-jitsi/deps.mjs')); } catch { /* */ }
const DEMO = path.join(REPO, 'ember', 'seal', 'demo', 'kl-weekly.txt');
const SPEAKERS = parseTranscript(readFileSync(DEMO, 'utf8')).speakers;
const TOMAS = SPEAKERS.find((s) => /Tomas/.test(s)), HANA = SPEAKERS.find((s) => /Hana/.test(s));
const Q = 'What did I say about the budget?';

// 页面上的标记 vs. 用同一把私钥在 Node 里打开得到的“标准答案”
async function expected(page, artefact, { publicView = false } = {}) {
  const identity = publicView ? null : await page.evaluate(() => new Promise((res, rej) => {
    const r = indexedDB.open('ember-hub', 1);
    r.onsuccess = () => { const g = r.result.transaction('keys').objectStore('keys').get('identity'); g.onsuccess = () => res(g.result); g.onerror = () => rej(g.error); };
    r.onerror = () => rej(r.error);
  }));
  const v = await seal.openArtefact(publicView ? seal.publicOnly(artefact) : artefact, identity);
  let open = 0, locked = 0;
  for (const b of v.blocks) for (const p of b.parts || []) if (p.sealId) { if (p.text != null) open++; else locked++; }
  return { open, locked, mine: new Set(v.attributions.map((a) => a.blockId)).size, counts: new Set(v.counts.map((c) => c.topic)).size, identity };
}
async function marks(page) {
  return page.evaluate(() => {
    const m = document.querySelector('#minutes');
    return { open: m.querySelectorAll('mark.open').length, locked: m.querySelectorAll('.locked').length, mine: m.querySelectorAll('[data-mine]').length, counts: m.querySelectorAll('[data-count]').length,
      mineBlocks: [...m.querySelectorAll('[data-mine]')].map((n) => n.closest('[data-block]').dataset.block) };
  });
}
async function makeIdentity(page, name) {
  await page.waitForSelector('#name');
  await page.fill('#name', name);
  await page.click('#create');
}
async function ask(page, q) {
  await page.goto(page.baseUrl + '/ask');
  await page.waitForFunction(() => /\d/.test(document.querySelector('#ask-count')?.textContent || ''));
  await page.fill('#question', q);
  await page.click('#ask-send');
  await page.waitForFunction(() => { const s = document.querySelector('[data-answer] .sources'); return s && s.children.length > 0; }, null, { timeout: 120_000 });
  return page.evaluate(() => ({ text: document.querySelector('[data-answer] .body').innerText, sources: [...document.querySelectorAll('[data-answer] [data-source]')].map((n) => n.dataset.source) }));
}

async function runFlow({ llm, shots, slowMs = 0, timeout = 30_000, real = false }) {
  mkdirSync(shots, { recursive: true });
  const shot = (page, name) => page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true });
  const h = await startHub({ llm, slowMs });
  const browser = await launchChromium({ headless: true });
  const errors = [];
  const ctx = async (name) => {
    const c = await browser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true });
    const p = await c.newPage();
    p.baseUrl = h.base;
    p.setDefaultTimeout(timeout);
    p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    p.on('console', (m) => { if (m.type() === 'error' && !/401|404|Failed to load resource/.test(m.text())) errors.push(`${name} console: ${m.text()}`); });
    return p;
  };
  try {
    const org = await ctx('organiser'), tomas = await ctx('tomas'), hana = await ctx('hana'), out = await ctx('outsider');

    // 1. 欢迎页 → 生成钥匙 → 备份
    await org.goto(h.base + '/');
    await org.waitForSelector('#l-slot[data-ready]');
    await shot(org, '00-landing');
    await org.click('#signin'); // 落地页 → 生成钥匙 / 从备份恢复
    await org.waitForSelector('#restore');
    await org.waitForSelector('#name');
    await shot(org, '01-welcome');
    await makeIdentity(org, 'Ana Ruiz');
    await org.waitForSelector('#fingerprint');
    const [dl] = await Promise.all([org.waitForEvent('download'), org.click('#backup')]);
    const backup = JSON.parse(readFileSync(await dl.path(), 'utf8'));
    assert.ok(backup.enc.privateJwk.d && backup.sig.privateJwk.d, 'backup contains the private keys');
    await shot(org, '02-identity-ready');
    await org.click('#continue');

    // 2. 新会议:拖入文件 → 识别发言人 → 处理(进度)
    await org.goto(h.base + '/new');
    await org.setInputFiles('#file', DEMO);
    await org.waitForFunction((n) => document.querySelectorAll('#speakers .spk').length === n, SPEAKERS.length);
    await org.fill('#title', 'Knowledge Lab weekly');
    await org.selectOption('#me-seat', ''); // 组织者没有发言
    await shot(org, '03-new-meeting');
    await org.click('#process');
    await org.waitForSelector('#progress li.active', { timeout });
    await shot(org, '04-progress');
    await org.waitForSelector('#minutes', { timeout: real ? 240_000 : timeout });

    // 3. 组织者视图:人数有、归属无
    const meetingUrl = org.url();
    const id = meetingUrl.split('/m/')[1];
    const artefact0 = await (await org.request.get(`${h.base}/api/meetings/${id}/artefact`)).json();
    const eOrg = await expected(org, artefact0);
    const mOrg = await marks(org);
    assert.ok(eOrg.counts > 0 && mOrg.counts === eOrg.counts, `organiser counts ${mOrg.counts}/${eOrg.counts}`);
    assert.equal(mOrg.mine, 0, 'organiser sees no attributions');
    assert.equal(mOrg.open, eOrg.open); assert.equal(mOrg.locked, eOrg.locked);
    const claims = await org.$$eval('[data-claim-url]', (ns) => Object.fromEntries(ns.map((n) => [n.closest('[data-label]').dataset.label, n.dataset.claimUrl])));
    const seatUrl = await org.getAttribute('#copy-seat', 'data-url');
    assert.equal(Object.keys(claims).length, SPEAKERS.length);

    // 4. Tomas 用个人认领链接
    await tomas.goto(claims[TOMAS]);
    await tomas.waitForSelector('#name');
    assert.equal(await tomas.inputValue('#name'), TOMAS, 'claim page pre-fills the label');
    await makeIdentity(tomas, TOMAS);
    await tomas.waitForSelector('#confirm');
    await shot(tomas, '05-claim');
    await tomas.click('#confirm');
    await tomas.waitForSelector('#claimed');
    await shot(tomas, '06-claim-done');

    // 5. Hana 用统一认领页
    await hana.goto(seatUrl);
    await makeIdentity(hana, HANA);
    await hana.waitForSelector(`[data-seat="${HANA}"]`);
    await hana.click(`[data-seat="${HANA}"]`);
    await shot(hana, '07-seat-page');
    await hana.click('#seat-confirm');
    await hana.waitForSelector('#claimed');

    // 6. 两位发言人的视图:各自的归属,恰好对上
    const artefact = await (await org.request.get(`${h.base}/api/meetings/${id}/artefact`)).json();
    const views = {};
    for (const [p, who] of [[tomas, 'tomas'], [hana, 'hana']]) {
      await p.click('#open-minutes');
      await p.waitForSelector('#minutes');
      const e = await expected(p, artefact), m = await marks(p);
      assert.ok(e.mine > 0, `${who} has attributions`);
      assert.deepEqual({ open: m.open, locked: m.locked, mine: m.mine, counts: m.counts }, { open: e.open, locked: e.locked, mine: e.mine, counts: 0 }, `${who} marks`);
      views[who] = m;
    }
    assert.notDeepEqual(views.tomas.mineBlocks, views.hana.mineBlocks, 'attributions differ per speaker');
    await tomas.evaluate(() => document.querySelector('[data-mine]')?.scrollIntoView({ block: 'center' }));
    await tomas.screenshot({ path: path.join(shots, '08-meeting-speaker.png') });
    await shot(tomas, '08b-meeting-speaker-full');
    // View as… 组外:真实的公开版
    await tomas.click('[data-viewas="outsider"]');
    await tomas.waitForSelector('#outsider-note');
    const eOut = await expected(tomas, artefact, { publicView: true }), mOut = await marks(tomas);
    assert.deepEqual({ open: mOut.open, mine: mOut.mine, counts: mOut.counts, locked: mOut.locked }, { open: 0, mine: 0, counts: 0, locked: eOut.locked });
    await tomas.screenshot({ path: path.join(shots, '09-view-as-outsider.png') });
    await tomas.click('[data-viewas="me"]');

    // 7. 组织者:认领状态、公开链接
    await org.reload();
    await org.waitForSelector('#minutes');
    assert.equal(await org.locator('#seats .seat >> text=/Claimed by|已由/').count(), 2);
    await org.click('#share');
    await org.waitForSelector('#share-url');
    const shareUrl = (await org.textContent('#share-url')).trim();
    await shot(org, '10-meeting-organiser');
    await org.goto(h.base + '/library');
    await org.waitForSelector('[data-meeting]');
    await shot(org, '11-library');

    // 8. 组外的人:不登录打开公开链接,HTML 里没有真名
    await out.goto(shareUrl);
    await out.waitForSelector('#minutes');
    const html = await out.content();
    for (const n of SPEAKERS) for (const part of n.split(/\s+/)) assert.ok(!html.includes(part), `public page leaks "${part}"`);
    const mPub = await marks(out);
    assert.equal(mPub.open, 0); assert.equal(mPub.mine, 0); assert.equal(mPub.locked, eOut.locked);
    await shot(out, '12-public-share');
    await out.goto(h.base + '/welcome');
    await makeIdentity(out, 'Jordan Blake');
    await out.waitForSelector('#continue');
    await out.goto(shareUrl);
    await out.waitForSelector('#minutes');
    await out.goto(h.base + '/library');
    await out.waitForSelector('#shares');

    // 9. 问答:同一个问题,发言人和组外的人得到不同的答案
    const aT = await ask(tomas, Q);
    await shot(tomas, '13-ask-speaker');
    const aO = await ask(out, Q);
    await shot(out, '14-ask-outsider');
    assert.notEqual(aT.text, aO.text);
    assert.deepEqual(aT.sources, [id], `speaker answer cites the meeting: ${aT.text.slice(0, 300)}`);
    assert.doesNotMatch(aO.text, /(?<!(?:what|anything|which|whether|if)\s)\byou (said|suggested|proposed|argued|mentioned)\b/i, 'outsider is never told they said something');
    if (!real) {
      assert.match(aT.text, /you said/i);
      assert.match(aT.text, /annotator money/i);
      assert.match(aO.text, /do not record who|nothing you can see attributes/i);
    } else {
      assert.match(aT.text, /annotat/i, 'speaker hears their own budget point');
      assert.match(aT.text, /\byou\b/i);
    }
    // 中文 + 深色主题截图
    await tomas.goto(meetingUrl); await tomas.waitForSelector('#minutes');
    await tomas.click('#lang'); await tomas.waitForSelector('#minutes');
    await tomas.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await tomas.screenshot({ path: path.join(shots, '15-meeting-zh-dark.png') });
    await tomas.setViewportSize({ width: 390, height: 844 });
    await tomas.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
    await tomas.screenshot({ path: path.join(shots, '16-meeting-mobile.png') });
    assert.deepEqual(errors, [], 'no page errors');
    return { answers: { speaker: aT.text, outsider: aO.text } };
  } finally { await browser.close(); await h.close(); }
}

const SHOTS = path.join(REPO, '.data', 'ember-hub', 'shots');

test('e2e (mock LLM): four contexts, four views, ask differs', { skip: !launchChromium && 'playwright not available', timeout: 180_000 }, async () => {
  await runFlow({ llm: makeLLM({ mode: 'mock' }), shots: SHOTS, slowMs: 600 });
});

const cfg = loadDeepSeekEnv(path.join(REPO, '.data', 'ember-hub', 'deepseek.env'));
test('e2e (real DeepSeek)', { skip: (!launchChromium && 'playwright not available') || (process.env.EMBER_HUB_E2E_REAL !== '1' && 'set EMBER_HUB_E2E_REAL=1 to run') || (!cfg.key && 'no deepseek.env'), timeout: 600_000 }, async () => {
  const r = await runFlow({ llm: makeLLM({ mode: 'deepseek', cfg }), shots: path.join(SHOTS, 'real'), timeout: 60_000, real: true });
  console.log(`[e2e real] speaker answer: ${r.answers.speaker.slice(0, 400).replace(/\n/g, ' ')}`);
  console.log(`[e2e real] outsider answer: ${r.answers.outsider.slice(0, 400).replace(/\n/g, ' ')}`);
});
