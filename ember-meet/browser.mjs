// ember-meet · the browser an attendee sits in: a full Chromium without a window, a fresh profile every time, and nothing that hides
// that it is automated (navigator.webdriver stays true, the user agent says HeadlessChrome). A platform that refuses automated guests is
// meant to notice; we then say so instead of trying another way.
// The meeting's sound is taken with the browser's own tab capture, so it works the same on every platform. The computer's loudspeaker stays silent.
import { existsSync } from 'node:fs';
import { loadPlaywright, chromiumFallbacks } from '../ember-jitsi/deps.mjs';
import { PROBE_SOURCE } from './adapters/util.mjs';

const ARGS = ['--headless=new', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--auto-accept-this-tab-capture',
  '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', // never the real camera or microphone
  '--no-first-run', '--no-default-browser-check'];

export async function chromiumPaths(env = process.env) {
  const { chromium } = await loadPlaywright(env), own = env.EMBER_CHROMIUM_PATH;
  const paths = own ? [own] : [chromium.executablePath(), ...chromiumFallbacks(env).filter((p) => !/headless.shell/i.test(p))]; // the shell cannot capture a tab
  if (!own && process.platform === 'win32') for (const root of [env['ProgramFiles(x86)'], env.ProgramFiles]) if (root) paths.push(`${root}\\Microsoft\\Edge\\Application\\msedge.exe`);
  return paths.filter((p, i, l) => p && l.indexOf(p) === i && existsSync(p));
}
/** Can this computer send Ember into a meeting? → { ok } or { ok:false, why:'no_playwright'|'no_browser' } */
export async function available(env = process.env) {
  try { return (await chromiumPaths(env)).length ? { ok: true } : { ok: false, why: 'no_browser' }; } catch { return { ok: false, why: 'no_playwright' }; }
}
export async function openPage({ lang = 'zh', env = process.env } = {}) {
  const { chromium } = await loadPlaywright(env); let last = Object.assign(new Error('no_browser'), { code: 'no_browser' });
  for (const executablePath of await chromiumPaths(env)) {
    try {
      const browser = await chromium.launch({ headless: false, executablePath, args: ARGS });
      const context = await browser.newContext({ locale: lang === 'en' ? 'en-US' : 'zh-CN', viewport: { width: 1366, height: 860 }, permissions: ['microphone', 'camera'] });
      await context.addInitScript(PROBE_SOURCE);
      return { browser, context, page: await context.newPage(), close: () => browser.close().catch(() => {}) };
    } catch (e) { last = e; }
  }
  throw last;
}

/** Runs in the page: this tab's sound as 16 kHz mono Int16, 100 ms and more at a time, base64. */
function listenInPage() {
  if (window.__emberListening) return window.__emberListening;
  return window.__emberListening = (async () => {
    const m = await navigator.mediaDevices.getDisplayMedia({ video: { width: 64, height: 36, frameRate: 1 }, audio: { suppressLocalAudioPlayback: false, echoCancellation: false, noiseSuppression: false, autoGainControl: false }, preferCurrentTab: true, selfBrowserSurface: 'include' });
    const tracks = m.getAudioTracks(); if (!tracks.length) return 'no_audio';
    const c = new AudioContext({ sampleRate: 16000 }), p = c.createScriptProcessor(4096, 1, 1); // no worklet: strict pages forbid loading one
    p.onaudioprocess = (e) => {
      const f = e.inputBuffer.getChannelData(0), i16 = new Int16Array(f.length); for (let i = 0; i < f.length; i++) i16[i] = Math.max(-1, Math.min(1, f[i])) * 32767;
      const u8 = new Uint8Array(i16.buffer); let s = ''; for (let i = 0; i < u8.length; i += 0x2000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x2000));
      window.__emberPcm(btoa(s));
    };
    c.createMediaStreamSource(new MediaStream(tracks)).connect(p); const g = c.createGain(); g.gain.value = 0; p.connect(g); g.connect(c.destination); await c.resume();
    tracks[0].onended = () => window.__emberPcm('');
    window.__emberTap = { m, c, p }; return 'ok';
  })();
}
/** onPcm(Int16Array); onEnd() when the page's sound can no longer be read. → 'ok' or a reason */
export async function listenToTab(page, onPcm, onEnd = () => {}) {
  try {
    await page.exposeFunction('__emberPcm', (b64) => { if (!b64) return onEnd(); const b = Buffer.from(b64, 'base64'); onPcm(new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))); });
    return await page.evaluate(listenInPage);
  } catch (e) { return `failed: ${String(e?.message).split('\n')[0].slice(0, 120)}`; }
}
