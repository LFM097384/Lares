// Ember Hub · the seven moments, in a real browser (no DeepSeek): writing, opening your own copy, reading it as someone else,
// starting, the small window while recording, the library with Ask, and the launcher with the page for the key.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { execFile, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { startHub, REPO } from './helpers.mjs';
import { stubEngine } from './record.helpers.mjs';
import { createHub } from '../server/app.mjs';
import { makeLLM, makeKeyStore, mockAsk } from '../server/llm.mjs';

let launchChromium = null;
try { ({ launchChromium } = await import('../../ember-jitsi/deps.mjs')); } catch { /* */ }
const skip = !launchChromium && 'playwright not available';
const T = ['Ada Brook: Welcome. The roof repair must be finished by June.', 'Bram Vos: I will ask the printer for a new offer by Friday.', 'Dana Wolfe: We agreed: the library stays open on Sundays.', 'Ada Brook: The library budget is three thousand euros.',
  'Bram Vos: The library stays open on Sundays, good.', 'Dana Wolfe: Ada, can you send the roof quotes by Monday?', 'Ada Brook: Yes, I will send the roof quotes by Monday.'].join('\n');

/** A model that writes these five points, finds them right and names nobody: who does what is left to the organiser. */
const POINTS = [['task', 'Action: send the roof quotes by Monday.', 7, 'I will send the roof quotes by Monday'], ['task', 'Action: ask the printer for a new offer by Friday.', 2, 'I will ask the printer for a new offer by Friday'], ['decided', 'The library stays open on Sundays.', 3, 'the library stays open on Sundays'], ['fact', 'The library budget is three thousand euros.', 4, 'The library budget is three thousand euros'], ['fact', 'The roof repair must be finished by June.', 1, 'The roof repair must be finished by June']];
const scripted = () => ({ mode: 'deepseek', model: 'fake', ask: mockAsk, gate: { model: 'fake', chat: async (m) => {
  const u = m.at(-1).content, s = u.split('=== YOUR TASK ===\n')[1] || m[0].content, out = (o) => ({ text: JSON.stringify(o), usage: {}, finish: 'stop' });
  if (/^Do two things with/.test(s)) return out({ names: [], topics: ['Library', 'Roof'] });
  if (/^You write/.test(s)) return out({ sections: [{ topic: 'Library and roof', items: POINTS.map(([k, t, l, q]) => ({ k, t, l: [l], q: [q] })) }] });
  if (/^You are the strictest/.test(s)) return out({ checks: u.split('SENTENCES:\n')[1].split('\n\n')[0].split('\n').map((x, i) => { const p = POINTS.find((y) => x.includes(y[1].replace(/^Action: |\.$/g, ''))) || POINTS[0]; return { i: i + 1, ok: true, q: [p[3]], k: p[0], l: [p[2]] }; }) });
  if (/^The minutes of this meeting list/.test(s)) return out({ tasks: [] });
  if (/^Somebody claims/.test(s)) return out({ claims: [] });
  if (/^You get the numbered POINTS/.test(s)) return out({ points: [] });
  if (/^You get numbered SENTENCES/.test(s)) return out({ names: [] });
  return out({ results: [] });
} } });

async function open(browser, base, { lang = 'en', state, ...o } = {}) {
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...(state ? { storageState: state } : {}), ...o }), errors = [];
  await c.addInitScript((l) => { try { localStorage.setItem('eh.lang', l); } catch { /* */ } }, lang);
  const p = await c.newPage(); p.setDefaultTimeout(20_000);
  p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/40[14]/.test(m.text())) errors.push(m.text()); });
  return { c, p, errors };
}
const bring = async (p, base, { text = T, me = 'Dana Wolfe', title } = {}) => {
  await p.goto(`${base}/new`); await p.fill('#transcript', text); await p.waitForSelector('#speakers'); if (title) await p.fill('#title', title);
  await p.selectOption('#me-seat', me); await p.click('#process'); await p.waitForSelector('#review');
  return p.url().split('/m/')[1];
};
const own = async (p, words, name) => { const r = p.locator('.rblock', { hasText: words }).first(); if (await r.locator('.src-btn').getAttribute('aria-expanded') !== 'true') await r.locator('.src-btn').click(); await p.click(`#owners [data-owner-chip="${name}"]`); };
/** What stands on a sheet, without what belongs to the page around it. */
const sheetText = (p, root) => p.evaluate((q) => { const s = document.querySelector(q).cloneNode(true); s.querySelectorAll('.sr, .locked, .own-lock .wax').forEach((e) => e.replaceWith(e.classList.contains('locked') ? '▮' : '')); return [s.querySelector('#front'), s.querySelector('#minutes')].map((e) => e?.textContent.replace(/\s+/g, ' ').trim() || ''); }, root);

test('1. while Ember works: names under wax, headings, points, a correction, seals; then the same sheet is the review', { skip, timeout: 120_000 }, async () => {
  const h = await startHub({ flow: null }), browser = await launchChromium({ headless: true });
  try {
    const { p, errors, c } = await open(browser, h.base), id = await bring(p, h.base, { title: 'Library board' });
    const steps = (a) => ['names', 'write', 'check', 'privacy', 'recheck', 'seal'].map((name, i) => ({ name, state: i < a ? 'done' : i === a ? 'active' : 'pending' }));
    const script = async (page) => { // the stream is played by the test; everything else is the real hub and the real draft
      let over = false; await page.exposeFunction('__end', () => { over = true; });
      await page.route(`**/api/meetings/${id}`, async (r) => { const x = await r.fetch(), j = await x.json(); await r.fulfill({ response: x, json: over ? j : { ...j, status: 'processing', steps: steps(0) } }); });
      await page.route(`**/api/meetings/${id}/transcript`, (r) => r.fulfill({ json: { lines: T.split('\n').map((l) => l.split(/: (.*)/).slice(0, 2)) } }));
      await page.addInitScript(() => { window.EventSource = class { constructor() { window.__say = (e) => this.onmessage({ data: JSON.stringify(e) }); } close() { this.closed = true; } }; });
      await page.goto(`${h.base}/m/${id}`); await page.waitForSelector('#wr-lines .wl');
      return { step: (a) => page.evaluate((e) => window.__say(e), { id, status: 'processing', steps: steps(a), error: null }), peek: (e) => page.evaluate((x) => window.__say(x), { type: 'peek', ...e }), end: async () => { await page.evaluate(() => window.__end()); await page.evaluate((e) => window.__say(e), { id, status: 'review', steps: steps(9), error: null }); } };
    };
    const real = await p.evaluate(() => [...document.querySelectorAll('#review .topic')].map((s) => [s.dataset.topic, [...s.querySelectorAll('.rblock')].map((b) => [b.dataset.kind, b.querySelector('.rtext').textContent])]));
    const s = await script(p);
    assert.equal(await p.locator('.nm.waxed').count(), 0); assert.match(await p.textContent('#wr-lines'), /Ada Brook/);
    await s.peek({ what: 'names', count: 3 }); await p.waitForFunction(() => !document.querySelector('.nm:not(.waxed)')); assert.match(await p.textContent('#wr-now'), /3 names/);
    assert.ok(await p.locator('.wl > span .nm.waxed').count() >= 1, 'a name inside a sentence goes under wax too');
    await s.step(1); await s.peek({ what: 'topics', topics: ['Roof', 'Opening hours'] }); await p.waitForSelector('.wr-side'); assert.equal(await p.locator('#writing .topic.waiting').count(), 2); assert.equal(await p.locator('#wr-lines').count(), 0, 'the lines have moved to the margin');
    const sheet = await p.locator('.sheet').boundingBox();
    const [topic, blocks] = real[0], [kind, text] = blocks[0];
    await s.step(2); await s.peek({ what: 'point', id: 'd1', topic, kind, text: text.replace(/\w+\.$/, 'someday.') }); await s.peek({ what: 'point', id: 'd2', topic, kind: 'idea', text: 'This one is dropped.' });
    await p.waitForSelector('[data-pid=d2]'); assert.equal(await p.locator('#writing [data-pid]').count(), 2);
    await s.peek({ what: 'checked', id: 'd1' }); await p.waitForSelector('[data-pid=d1] .wr-ok svg');
    await s.peek({ what: 'point', id: 'd1', topic, kind, text }); await p.waitForSelector('[data-pid=d1] del'); assert.match(await p.textContent('[data-pid=d1] del'), /someday/); assert.equal(await p.locator('[data-pid=d1] .wr-ok svg').count(), 0, 'a corrected point has to be checked again');
    await p.waitForFunction(() => !document.querySelector('[data-pid=d1] del'), null, { timeout: 5000 }); assert.equal(await p.textContent('[data-pid=d1] .txt'), text);
    await s.peek({ what: 'gone', id: 'd2' }); await p.waitForFunction(() => document.querySelectorAll('#writing .block').length === 1);
    await s.peek({ what: 'point', id: 'd3', topic, kind: 'fact', text: 'The secret number is seven.' }); await p.waitForSelector('[data-pid=d3]');
    await s.peek({ what: 'point', id: 'd3', topic, kind: 'fact', text: '[sealed]' }); await s.peek({ what: 'sealed', id: 'd3', count: 1 }); await p.waitForSelector('[data-pid=d3] .wgap.pressed'); await p.waitForFunction(() => !/secret number/.test(document.querySelector('[data-pid=d3]').textContent));
    assert.equal(await p.locator('#progress li.active').count(), 1); assert.match(await p.textContent('#wr-say'), /against the transcript/);
    // ready: the same sheet, in the same place, without an empty page in between; and not kept waiting
    await p.evaluate(() => { window.__empty = 0; new MutationObserver(() => { if (!document.querySelector('.sheet')) window.__empty++; }).observe(document.getElementById('view'), { childList: true, subtree: true }); });
    const t0 = Date.now(); await s.end(); await p.waitForSelector('#review'); assert.ok(Date.now() - t0 < 2500, `the finished page came after ${Date.now() - t0} ms`);
    await p.waitForTimeout(900); const now = await p.locator('.sheet').boundingBox(); assert.deepEqual([now.x, now.y, now.width].map(Math.round), [sheet.x, sheet.y, sheet.width].map(Math.round)); assert.equal(await p.evaluate(() => window.__empty), 0);
    assert.deepEqual(errors, []);
    // no motion for those who do not want it; a screen reader hears the steps
    const q = await open(browser, h.base, { reducedMotion: 'reduce', state: await c.storageState({ indexedDB: true }) }), z = await script(q.p);
    await z.peek({ what: 'names', count: 3 }); await z.step(2); for (let i = 0; i < 30; i++) await z.peek({ what: 'point', id: `d${i}`, topic: 'Roof', kind: 'fact', text: `Point number ${i} is here.` });
    await q.p.waitForFunction(() => document.querySelectorAll('#writing .block').length === 30); assert.equal(await q.p.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && a.effect.getComputedTiming().duration > 5).length), 0);
    assert.equal(await q.p.getAttribute('#wr-say', 'role'), 'status'); await z.end(); await q.p.waitForSelector('#review'); assert.deepEqual(q.errors, []);
  } finally { await browser.close(); await h.close(); }
});

test('2 and 3. the first screen of a copy, and reading it as each person before sending: word for word the same', { skip, timeout: 180_000 }, async () => {
  const h = await startHub({ flow: null, llm: scripted() }), browser = await launchChromium({ headless: true });
  try {
    const { p, errors } = await open(browser, h.base), id = await bring(p, h.base, { title: 'Library board' });
    // who does it, and what comes first: chosen by the organiser, undone like everything else
    assert.ok(await p.locator('[data-pick-owner]').count() >= 1, 'a task without a name offers to add one');
    // nothing selected: the hint stands below the notice, not on it
    await p.locator('.rblock.on .src-btn').click(); const [notice, tip] = await Promise.all(['#rv-warn', '.rv-hint'].map((q) => p.locator(q).boundingBox())); assert.ok(tip.y >= notice.y + notice.height, 'the hint overlaps the notice');
    await own(p, 'roof quotes', 'Ada Brook'); await own(p, 'new offer', 'Bram Vos'); assert.match(await p.locator('.rblock', { hasText: 'new offer' }).textContent(), /Owner: Bram Vos/);
    await p.locator('.rblock', { hasText: 'open on Sundays' }).first().locator('.src-btn').click(); await p.click('[data-act=top]'); assert.equal(await p.locator('#rv-front li').count(), 1);
    await p.click('[data-act=top]'); assert.equal(await p.locator('#rv-front li').count(), 0); await p.click('#undo'); assert.equal(await p.locator('#rv-front li').count(), 1);
    await p.locator('.rblock', { hasText: 'three thousand' }).first().locator('.src-btn').click(); await p.click('[data-act=sealBlock]');
    await p.goto(`${h.base}/m/${id}/share`); await p.fill('#add-name', 'Cy'); await p.click('#add'); await p.waitForSelector('[data-person=Cy]');
    // before publishing: read it as every one of them
    await p.click('[data-person="Bram Vos"] [data-read]'); await p.waitForSelector('.ra-sheet'); assert.match(await p.textContent('#who-note'), /Bram Vos/); assert.match(await p.textContent('#ra-count'), /Nothing has been sent/);
    const names = await p.$$eval('.ra-tab', (x) => x.map((e) => [e.dataset.as, e.querySelector('b').textContent])); assert.deepEqual(names.map((x) => x[1]), ['An outsider', 'Ada Brook', 'Bram Vos', 'Dana Wolfe', 'Cy']);
    const seen = {};
    await p.focus('.ra-tab input[value=out]'); await p.check('.ra-tab input[value=out]');
    for (const [k, name] of names) { if (k !== 'out') await p.keyboard.press('ArrowDown'); await p.waitForSelector(`.ra-sheet[data-reader="${k}"]`); seen[name] = await sheetText(p, '.ra-sheet'); }
    assert.equal(h.hub.store.artefact(id), null, 'nothing was published by looking');
    const outDom = await (async () => { await p.click('.ra-tab[data-as=out]'); await p.waitForSelector('.ra-sheet[data-reader=out]'); return p.evaluate(() => document.querySelector('.ra-sheet').outerHTML); })();
    for (const x of ['three thousand', 'Ada Brook', 'Bram Vos']) assert.ok(!outDom.includes(x), `an outsider's sheet contains ${x}`);
    // publish, and hold each preview against the real link
    await p.goto(`${h.base}/m/${id}/share`); await p.click('#publish'); await p.waitForSelector('[data-copy=link]');
    const links = Object.fromEntries(await p.$$eval('[data-copy=link]', (x) => x.map((e) => [e.closest('.person').dataset.person, e.dataset.url])));
    const get = {};
    for (const name of ['Ada Brook', 'Bram Vos', 'Cy']) {
      const v = get[name] = await open(browser, h.base); await v.p.goto(links[name]); await v.p.waitForSelector('#front');
      assert.equal(await v.p.locator('.cover').count(), 1, 'the letter is broken open once'); await v.p.waitForSelector('.cover', { state: 'detached', timeout: 4000 });
      const real = await sheetText(v.p, '.sheet'); assert.deepEqual(real, seen[name], `what ${name} gets is what the organiser read`);
      await v.p.reload(); await v.p.waitForSelector('#front'); assert.equal(await v.p.locator('.cover').count(), 0); assert.deepEqual(v.errors, []);
    }
    // the owner has a mark of their own; the others see the name; the outside sees wax
    const A = get['Ada Brook'].p, C = get.Cy.p;
    assert.equal(await A.locator('#fr-mine .task').count(), 1); assert.match(await A.textContent('#fr-mine'), /roof quotes/); assert.equal((await A.locator('#front .due').allTextContents()).join(), 'by Monday'); assert.equal(await A.locator('#minutes [data-yours]').count(), 1);
    assert.equal(await C.locator('#fr-mine').count(), 0); assert.equal(await C.locator('#minutes [data-yours]').count(), 0); assert.ok((await C.locator('#minutes [data-owner]').allTextContents()).some((x) => /Ada Brook/.test(x)));
    await C.click('[data-viewas=outsider]'); await C.waitForSelector('#outsider-note'); assert.equal(await C.locator('#minutes [data-owner]').count(), 0); assert.equal(await C.locator('#minutes [data-owner-locked]').count(), 2); assert.doesNotMatch(await C.textContent('#minutes'), /Ada|Bram/);
    // what the assistant is given: the reader's own tasks, the names for those who were there, "sealed" for the rest
    const told = (page, who) => page.evaluate(async (w) => { const { viewToText, openBoth } = await import('/reading.js'), { identityFromSeed } = await import('/lib/seal/link.mjs'), { S } = await import('/core.js'); S.config ||= await (await fetch('/api/config')).json(); const a = await (await fetch(`/api/v/${w.id}`)).json(); return viewToText((await openBoth(a, w.seed && await identityFromSeed(w.seed))).mine); }, who);
    const seedOf = (n) => /#k=(.+)$/.exec(links[n])[1], line = (s) => s.split('\n').find((l) => /roof quotes/.test(l));
    assert.match(line(await told(A, { id, seed: seedOf('Ada Brook') })), /^- \(todo\) \[b\d+\] .*\{YOUR TASK\} \{RESPONSIBLE: Ada Brook\}/); assert.match(line(await told(C, { id, seed: seedOf('Cy') })), /\{RESPONSIBLE: Ada Brook\}/); assert.doesNotMatch(await told(C, { id, seed: seedOf('Cy') }), /YOUR TASK/);
    const out = await told(C, { id, seed: null }); assert.match(line(out), /\{RESPONSIBLE: sealed\}/); assert.doesNotMatch(out, /Ada Brook|YOUR TASK/);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await h.close(); }
});

test('4. starting: the doors, a file dropped anywhere, a title from the words, names never in it', { skip, timeout: 60_000 }, async () => {
  const h = await startHub({ flow: null, engine: stubEngine() }), browser = await launchChromium({ headless: true });
  try {
    const { p, errors } = await open(browser, h.base); await p.goto(`${h.base}/new`); await p.waitForSelector('.doors');
    const doors = await p.evaluate(() => fetch('/api/config').then((r) => r.json())).then((c) => (c.attend ? 3 : 2)); // the meeting link comes first where Ember can join
    assert.equal(await p.locator('.door').count(), doors); assert.equal(await p.isVisible('#title'), false, 'nothing is asked before it is needed');
    const drop = (name, text) => p.evaluate(([n, s]) => { const d = new DataTransfer(); d.items.add(new File([s], n, { type: 'text/plain' })); const on = document.querySelector('#foot'); on.dispatchEvent(new DragEvent('dragenter', { dataTransfer: d, bubbles: true, cancelable: true })); window.__veil = document.querySelector('.veil')?.hidden === false; on.dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true })); }, [name, text]);
    await drop('transcript.txt', T); await p.waitForSelector('#speakers'); assert.equal(await p.evaluate(() => window.__veil), true);
    const title = await p.inputValue('#title'); assert.match(title, /library|roof/i); assert.doesNotMatch(title, /Ada|Bram|Dana|Brook|Vos|Wolfe/); assert.match(await p.textContent('#title-hint'), /Suggested/);
    await p.click('#again'); await p.waitForFunction(() => document.querySelector('#new-rest').hidden); assert.equal(await p.locator('.door:visible').count(), doors);
    // pasted anywhere on the page
    await p.evaluate((s) => { document.activeElement.blur(); const d = new DataTransfer(); d.setData('text/plain', s); document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }, T); await p.waitForSelector('#speakers');
    await p.click('a.brand'); await p.waitForSelector('.landing'); await drop('again.txt', T).catch(() => {}); assert.equal(await p.locator('#speakers').count(), 0, 'other pages do not take files');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await h.close(); }
});

test('5. recording: what was just said, and a small window with the time, pause and finish', { skip, timeout: 150_000 }, async () => {
  const h = await startHub({ flow: null, engine: stubEngine() }), browser = await launchChromium({ headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--mute-audio'] });
  try {
    const { p, errors } = await open(browser, h.base, { permissions: ['microphone'] });
    await p.addInitScript(() => { Object.defineProperty(window, 'documentPictureInPicture', { configurable: true, value: { requestWindow: async (o) => { window.__asked = o; const f = document.createElement('iframe'); f.id = 'pip'; f.style.cssText = 'position:fixed;top:70px;right:20px;width:300px;height:168px;z-index:99;border:1px solid #888'; document.body.append(f); f.contentWindow.close = () => { f.contentWindow.dispatchEvent(new Event('pagehide')); f.remove(); }; return f.contentWindow; } } }); });
    await p.goto(`${h.base}/new`); await p.click('#rec-room'); await p.waitForSelector('#rec-sentence'); assert.equal(await p.locator('#share-how').count(), 0, 'no screen sharing for a meeting in one room'); await p.click('#rec-start'); await p.waitForSelector('#recording');
    await p.waitForSelector('#rec-heard [data-age="0"]', { timeout: 70_000 });
    await p.click('#rec-mini'); const w = p.frameLocator('#pip'); await w.locator('.rec-time').waitFor(); assert.match(await w.locator('.rec-time').textContent(), /^\d\d:\d\d$/); assert.equal((await p.evaluate(() => window.__asked)).width, 300);
    if (process.env.EMBER_HUB_SHOTS) { await p.waitForTimeout(400); await p.locator('#pip').screenshot({ path: path.join(process.env.EMBER_HUB_SHOTS, '9-mini.png') }); await p.screenshot({ path: path.join(process.env.EMBER_HUB_SHOTS, '9-mini-page.png') }); }
    await w.locator('#mini-pause').click(); await p.waitForFunction(() => /Paused/.test(document.querySelector('.rec-state').textContent)); await w.locator('#mini-pause').click(); await p.waitForFunction(() => /Recording/.test(document.querySelector('.rec-state').textContent));
    await w.locator('#mini-finish').click(); await p.waitForSelector('#naming, #rec-wait', { timeout: 20_000 }); await p.waitForSelector('#pip', { state: 'detached' }); assert.deepEqual(errors, []);
  } finally { await browser.close(); await h.close(); }
});

test('6. the library shows what is still open, and Ask points to the very line', { skip, timeout: 90_000 }, async () => {
  const h = await startHub({ flow: null, llm: scripted() }), browser = await launchChromium({ headless: true });
  try {
    const { p, errors } = await open(browser, h.base), id = await bring(p, h.base, { me: 'Ada Brook', title: 'Library board' });
    await own(p, 'roof quotes', 'Ada Brook'); await p.goto(`${h.base}/m/${id}/share`); await p.click('#publish'); await p.waitForSelector('[data-copy=link]');
    await p.goto(`${h.base}/library`); await p.waitForSelector('#plate[aria-busy=false] .task'); assert.equal(await p.textContent('#plate-n'), '1'); assert.match(await p.textContent('#plate'), /roof quotes.*by Monday/s); assert.match(await p.textContent('[data-counts]'), /decision|to-do/);
    await p.click('#plate .to-line'); await p.waitForSelector('#minutes .found'); assert.match(await p.textContent('.found'), /roof quotes/); assert.ok(await p.evaluate(() => { const r = document.querySelector('.found').getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight; }));
    await p.goto(`${h.base}/library`); await p.check('#plate .box'); await p.reload(); await p.waitForSelector('#plate[aria-busy=false]'); assert.match(await p.textContent('#plate'), /No open tasks/);
    await p.goto(`${h.base}/ask`); await p.waitForSelector('#ask-examples[aria-busy=false]'); const qs = await p.locator('#ask-examples .q').allTextContents(); assert.equal(qs.length, 3); assert.ok(qs.some((q) => q.includes('Library board')), qs.join(' | '));
    await p.fill('#question', 'What about the roof quotes?'); await p.click('#ask-send'); await p.waitForSelector('.src-line'); assert.match(await p.textContent('[data-answer] .sources'), /roof quotes/); assert.doesNotMatch(await p.textContent('[data-answer] .body'), /\[M\d|b\d+\]|YOUR TASK|RESPONSIBLE/);
    const line = await p.locator('.src-line', { hasText: 'roof quotes' }).first().getAttribute('data-line'); await p.locator('.src-line', { hasText: 'roof quotes' }).first().click(); await p.waitForSelector(`.found[data-block="${line}"]`);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await h.close(); }
});

test('7. the first start: the page asks for the key, tries it, and goes on', { skip, timeout: 60_000 }, async () => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'ember-hub-key-')), GOOD = 'sk-0123456789abcdef0123456789abcdef';
  const keys = makeKeyStore({ file: path.join(dataDir, 'deepseek.env'), cfg: { key: '', baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash' }, checkKey: async (k) => (k === GOOD ? 200 : 401) });
  const hub = await createHub({ dataDir, llm: makeLLM({ mode: 'mock' }), keys }), port = await hub.listen(0), base = `http://127.0.0.1:${port}`, browser = await launchChromium({ headless: true });
  try {
    const { p, errors } = await open(browser, base); await p.goto(`${base}/new`); await p.waitForSelector('#ds-key'); assert.equal(await p.getAttribute('#ds-key', 'type'), 'password');
    await p.fill('#ds-key', 'hello'); await p.click('#key-go'); await p.waitForFunction(() => /does not look like/.test(document.querySelector('#key-err').textContent));
    await p.fill('#ds-key', GOOD.replace('f', 'e')); await p.click('#key-go'); await p.waitForFunction(() => /does not accept/.test(document.querySelector('#key-err').textContent));
    await p.fill('#ds-key', GOOD); await p.click('#key-go'); await p.waitForSelector('.doors'); assert.ok(!(await p.content()).includes(GOOD));
    await p.goto(`${base}/key`); await p.waitForSelector('#key-page'); assert.equal(await p.locator('#ds-key').count(), 0); assert.deepEqual(errors.filter((e) => !/40\d|50\d/.test(e)), []);
  } finally { await browser.close(); await hub.close(); rmSync(dataDir, { recursive: true, force: true }); }
});

test('7. Ember Hub.cmd: says what is missing, starts the hub once, opens it again', { skip: process.platform !== 'win32' && 'Windows only', timeout: 90_000 }, async () => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'ember-hub-cmd-')), port = 20000 + Math.floor(Math.random() * 20000);
  const env = { ...process.env, EMBER_HUB_PORT: String(port), EMBER_HUB_DATA: dataDir, EMBER_HUB_NO_OPEN: '1' }; for (const k of Object.keys(env)) if (/^LARES_AI_LLM_/.test(k)) delete env[k];
  const run = async (more = {}) => { try { const r = await promisify(execFile)(process.env.ComSpec, ['/d', '/s', '/c', `""${path.join(REPO, 'Ember Hub.cmd')}""`], { env: { ...env, ...more }, windowsVerbatimArguments: true }); return { code: 0, out: r.stdout }; } catch (e) { return { code: e.code, out: e.stdout }; } };
  let pid = null;
  try {
    let r = await run({ EH_TEST_NODE: 'none' }); assert.equal(r.code, 1); assert.match(r.out, /runs on Node\.js/);
    r = await run({ EH_TEST_NODE: 'v18.19.0' }); assert.equal(r.code, 1); assert.match(r.out, /v18\.19\.0.*needs version 22/s);
    r = await run(); pid = /started (\d+)/.exec(r.out)?.[1]; assert.equal(r.code, 0, r.out); assert.ok(pid); assert.match(r.out, new RegExp(`open http://localhost:${port}/key`), 'without a key the page for the key opens');
    writeFileSync(path.join(dataDir, 'marker'), ''); r = await run(); assert.equal(r.code, 0); assert.doesNotMatch(r.out, /started/); assert.match(r.out, /open /);
  } finally { if (pid) spawnSync('taskkill', ['/PID', pid, '/T', '/F']); await new Promise((ok) => setTimeout(ok, 400)); rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 }); }
});
