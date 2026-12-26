// Recording in a real browser with fake devices and a stand-in for the speech engine: start, pause, a hub that goes away, a reload in the
// middle, finish, names, minutes, published links. No sound is played and no real microphone is opened.
// Screenshots: $env:EMBER_HUB_SHOTS=<dir> also walks every screen in both languages, both themes and two sizes.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdirSync, statSync, existsSync, readdirSync } from 'node:fs';
import { startHub } from './helpers.mjs';
import { stubEngine, until, RATE, tempDir } from './record.helpers.mjs';

let launchChromium = null;
try { ({ launchChromium } = await import('../../ember-jitsi/deps.mjs')); } catch { /* */ }
const skip = !launchChromium && 'playwright not available';
const ARGS = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--mute-audio', '--autoplay-policy=no-user-gesture-required'];
/** The sharing dialog cannot be driven: a generated stream stands in for the computer's sound. __share: 'sound' | 'silent' | 'none' (switch off) | 'closed' */
const fakeShare = () => {
  window.__share = 'sound';
  navigator.mediaDevices.getDisplayMedia = async (opts) => {
    window.__asked = opts; if (window.__share === 'closed') throw new DOMException('no', 'NotAllowedError');
    const c = document.createElement('canvas'); c.getContext('2d'); const s = c.captureStream(1); if (window.__share === 'none') return s;
    const ctx = new AudioContext(), o = ctx.createOscillator(), g = ctx.createGain(), d = ctx.createMediaStreamDestination(); o.frequency.value = 330; g.gain.value = window.__share === 'silent' ? 0 : 0.2; o.connect(g).connect(d); o.start();
    window.__sys = d.stream.getAudioTracks()[0]; s.addTrack(window.__sys); return s;
  };
};
async function open(browser, base, { lang = 'en', theme = 'light', size = [1440, 900] } = {}) {
  const ctx = await browser.newContext({ viewport: { width: size[0], height: size[1] }, permissions: ['microphone'] });
  await ctx.addInitScript(([l, th]) => { try { localStorage.setItem('eh.lang', l); localStorage.setItem('eh.theme', th); } catch { /* about:blank */ } }, [lang, theme]);
  await ctx.addInitScript(fakeShare);
  const p = await ctx.newPage(), bad = []; p.on('pageerror', (e) => bad.push(String(e))); p.on('dialog', (d) => d.accept());
  p.on('response', (r) => { if (r.status() === 404) bad.push(`404 ${r.url()}`); });
  await p.goto(`${base}/new`); await p.waitForSelector('#rec-call'); return { ctx, p, bad };
}
const seconds = async (p) => { const [a, b] = (await p.locator('#rec-time').textContent()).split(':').map(Number); return a * 60 + b; };

test('record in the browser: two channels, pause, hub restart, reload, names, minutes, links', { skip, timeout: 240_000 }, async () => {
  const dataDir = tempDir('ember-hub-test-'); let h = await startHub({ flow: null, engine: stubEngine(), dataDir });
  const port = Number(new URL(h.base).port), browser = await launchChromium({ headless: true, args: ARGS });
  try {
    const { p, bad } = await open(browser, h.base);
    // one decision: a call. Then what has to be known before the first second
    await p.click('#rec-call'); await p.waitForSelector('#rec-sentence'); await p.waitForSelector('#share-how');
    // the switch was off / the dialog was closed: say so, record nothing
    await p.evaluate(() => { window.__share = 'none'; }); await p.click('#rec-start'); await p.waitForSelector('#rec-error:not([hidden])'); assert.match(await p.locator('#rec-error').textContent(), /Also share system audio/);
    await p.evaluate(() => { window.__share = 'closed'; }); await p.click('#rec-start'); await p.waitForFunction(() => /Nothing was shared/.test(document.querySelector('#rec-error').textContent));
    assert.equal(existsSync(path.join(dataDir, 'recordings')), false);
    // one click
    await p.evaluate(() => { window.__share = 'sound'; }); await p.click('#rec-start'); await p.waitForSelector('#recording'); assert.match(p.url(), /\/record\//);
    assert.equal(await p.evaluate(() => window.__asked.systemAudio), 'include');
    const id = p.url().split('/').at(-1), file = path.join(dataDir, 'recordings', id, 'audio.pcm'), size = () => (existsSync(file) ? statSync(file).size / 4 / RATE : 0);
    await until(() => size() >= 3); assert.equal(await p.locator('.meter').count(), 2);
    await p.waitForFunction(() => [...document.querySelectorAll('.track i')].every((i) => /scaleX\((?!0(\.000)?\))/.test(i.style.transform)), null, { timeout: 10_000 });
    // pause: the clock and the file stand still
    await p.click('#rec-pause'); await p.waitForFunction(() => /Paused/.test(document.querySelector('.rec-state').textContent)); await p.waitForTimeout(400); const still = size(); await p.waitForTimeout(1800); assert.equal(size(), still); await p.click('#rec-pause'); await until(() => size() > still);
    // elsewhere in the app the recording goes on, one click away
    await p.click('a[href="/library"]'); await p.waitForSelector('#rec-pill'); await p.waitForSelector('#rec-left'); await p.click('#rec-pill'); await p.waitForSelector('#recording');
    // the hub goes away for a while; nothing is lost
    await h.hub.close(); await p.waitForSelector('[data-note=offline]', { timeout: 15_000 }); const before = await seconds(p); await p.waitForTimeout(2500);
    h = await startHub({ flow: null, engine: stubEngine(), dataDir, port }); await p.waitForSelector('[data-note=offline]', { state: 'detached', timeout: 15_000 }); await until(() => size() >= before + 2);
    // sharing is stopped: warning, recording goes on; a new share is attached
    await p.evaluate(() => { window.__sys.stop(); window.__sys.dispatchEvent(new Event('ended')); }); await p.waitForSelector('[data-note=lost1]'); await p.click('[data-note=lost1] button'); await p.waitForSelector('[data-note=lost1]', { state: 'detached' });
    // reload in the middle
    const at = size(); await p.reload(); await p.waitForSelector('#interrupted'); assert.ok(size() >= at); const kept = size();
    await p.click('#rec-on'); await p.waitForSelector('#recording'); assert.ok(await seconds(p) >= Math.floor(kept)); await until(() => size() >= Math.max(kept + 3, 34), 50_000);
    // a second tab takes over; the first one stops by itself
    const p2 = await p.context().newPage(); p2.on('dialog', (d) => d.accept()); await p2.goto(p.url()); await p2.waitForSelector('#interrupted'); await p2.click('#rec-on'); await p2.waitForSelector('#recording'); await p.waitForSelector('[data-note=taken_over]', { timeout: 10_000 }); await p.close();
    const t2 = size(); await until(() => size() > t2 + 1);
    const heard = p2.locator('#rec-heard p').first(); await heard.waitFor({ timeout: 15_000 });
    await p2.click('#rec-finish'); await p2.waitForSelector('#naming', { timeout: 20_000 });
    // names: hint, typing, moving a line to somebody new, merging, undo, all kept over a reload
    assert.equal(await p2.locator('#voices > .voice').count(), 3);
    await p2.click('.chip'); await p2.waitForFunction(() => [...document.querySelectorAll('.v-name')].some((i) => i.value === 'Laura'));
    await p2.locator('.v-name[data-voice=v0]').fill('Ada Brook'); await p2.locator('.v-name[data-voice=me]').fill('Dana Wolfe');
    const ada = p2.locator('.voice[data-voice=v0]'); await ada.getByRole('button', { name: /All \d+ passages/ }).click(); await ada.locator('.clips.all input').first().check(); await ada.locator('.move select').selectOption('+'); await p2.waitForSelector('.voice[data-voice=x1]');
    await p2.locator('.voice[data-voice=x1] .same').selectOption('v0'); await p2.waitForSelector('.voice[data-voice=x1]', { state: 'detached' }); await p2.click('.toast-act'); await p2.waitForSelector('.voice[data-voice=x1]'); await p2.locator('.v-name[data-voice=x1]').fill('Bram Vos');
    const clip = p2.waitForResponse((r) => r.url().includes('/clip?')); await p2.locator('.voice[data-voice=v0] .play').first().click(); assert.ok([200, 206].includes((await clip).status()));
    await p2.waitForTimeout(700); await p2.reload(); await p2.waitForSelector('#naming'); assert.deepEqual((await p2.locator('.v-name').evaluateAll((x) => x.map((i) => i.value))).sort(), ['Ada Brook', 'Bram Vos', 'Dana Wolfe', 'Laura']);
    // confirm: the audio is gone from disk and from the browser, the meeting opens
    await p2.fill('#nm-title', 'Roof and party'); await p2.click('#nm-go'); await p2.waitForURL(/\/m\//); assert.deepEqual(readdirSync(path.join(dataDir, 'recordings')), []);
    assert.equal(await p2.evaluate(() => new Promise((ok) => { const r = indexedDB.open('ember-hub-recording', 1); r.onsuccess = () => { const q = r.result.transaction('blocks').objectStore('blocks').count(); q.onsuccess = () => ok(q.result); }; })), 0);
    await p2.waitForSelector('.rblock', { timeout: 60_000 }); await p2.goto(p2.url().replace(/\/?$/, '/share')); await p2.click('#publish'); await p2.waitForFunction(() => /\/v\//.test(document.body.innerHTML), null, { timeout: 30_000 });
    assert.deepEqual(bad, []);
  } finally { await browser.close(); await h.hub.close(); await h.close().catch(() => {}); }
});

test('screens of the recorder in both languages, both themes, two sizes', { skip: skip || (!process.env.EMBER_HUB_SHOTS && 'set EMBER_HUB_SHOTS'), timeout: 600_000 }, async () => {
  const out = path.resolve(process.env.EMBER_HUB_SHOTS); mkdirSync(out, { recursive: true });
  const engine = stubEngine({ state: 'missing' }), h = await startHub({ flow: null, engine }), browser = await launchChromium({ headless: true, args: ARGS });
  try {
    for (const lang of ['zh', 'en']) for (const theme of ['light', 'dark']) for (const [k, size] of [['desk', [1440, 900]], ['phone', [390, 844]]]) {
      engine.state = 'missing'; const { ctx, p, bad } = await open(browser, h.base, { lang, theme, size }), shot = (n, o = {}) => p.screenshot({ path: path.join(out, `${n}-${lang}-${theme}-${k}.png`), ...o });
      const wide = async (n) => { const x = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); assert.ok(x <= 0, `${n} ${lang} ${k} scrolls sideways by ${x}`); };
      await shot('1-new'); await wide('new'); await p.click('#rec-call'); await p.waitForSelector('#rec-start'); await p.waitForTimeout(350); await shot('1-step'); await shot('1-step-full', { fullPage: true }); await wide('step');
      await p.evaluate(() => { window.__share = 'none'; }); await p.click('#rec-start'); await p.waitForSelector('#rec-error:not([hidden])'); await p.locator('#rec-error').scrollIntoViewIfNeeded(); await shot('2-noaudio');
      await p.evaluate(() => { window.__share = 'silent'; }); await p.click('#rec-start'); await p.waitForSelector('#recording'); await p.waitForSelector('#model[data-state=downloading]'); await p.waitForSelector('[data-note^=quiet1]', { timeout: 20_000 }); await shot('3-recording-warnings', { fullPage: true }); await wide('recording');
      engine.state = 'ready'; h.hub.recs.wake(); await p.waitForFunction(() => document.querySelectorAll('#rec-heard p').length > 1, null, { timeout: 20_000 }); await p.evaluate(() => { window.__share = 'sound'; }); await p.click('[data-note^=quiet1] button'); await p.waitForTimeout(500); await shot('4-recording');
      const id = p.url().split('/').at(-1); await until(() => h.hub.recs.live.get(id).samples > 26 * RATE, 40_000); await p.reload(); await p.waitForSelector('#interrupted'); await shot('5-interrupted'); await wide('interrupted');
      await p.goto(`${h.base}/library`); await p.waitForSelector('#rec-left'); await shot('6-library'); await p.goto(`${h.base}/record/${id}`); await p.click('#rec-end'); await p.waitForSelector('#naming'); await shot('7-names'); await shot('7-names-full', { fullPage: true }); await wide('names');
      await p.locator('.voice[data-voice=v0] .link').first().click(); await p.locator('.clips.all input').first().check(); await shot('8-names-lines'); await wide('lines'); assert.deepEqual(bad, []); await ctx.close();
    }
  } finally { await browser.close(); await h.close(); }
});
