// Ember Hub · capturing a meeting in the browser and getting every second of it onto the hub's disk.
// A second of audio is first put into this browser's own database, then sent; it leaves the database when the hub says it is written.
// So a hub that restarts, a tab that reloads or a full disk costs nothing that was already captured.
import { api } from './core.js';

const RATE = 16000, SILENT = 0.0016; // about -56 dBFS: below this nobody is speaking into that channel
let current = null; // the recording this tab is making
export const active = () => current;

// ---------- the waiting room for seconds that are not on the hub's disk yet ----------
const db = () => new Promise((ok, no) => { const r = indexedDB.open('ember-hub-recording', 1); r.onupgradeneeded = () => r.result.createObjectStore('blocks', { keyPath: ['id', 'at'] }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function inDb(mode, fn) { const d = await db(); try { return await new Promise((ok, no) => { const tx = d.transaction('blocks', mode), q = fn(tx.objectStore('blocks')); tx.oncomplete = () => ok(q?.result); tx.onerror = tx.onabort = () => no(tx.error); }); } finally { d.close(); } }
const range = (id) => IDBKeyRange.bound([id, 0], [id, Infinity]);
const keep = (b) => inDb('readwrite', (s) => s.put(b)).catch(() => {});
const drop = (b) => inDb('readwrite', (s) => s.delete([b.id, b.at])).catch(() => {});
export const forget = (id) => inDb('readwrite', (s) => s.delete(range(id))).catch(() => {});
const waiting = (id) => inDb('readonly', (s) => s.getAll(range(id))).catch(() => []);

async function put(id, writer, block, opts = {}) {
  const res = await fetch(`/api/recordings/${id}/audio?at=${block.at}&w=${writer}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: block.pcm, credentials: 'same-origin', ...opts });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status, code: data.error, samples: data.samples });
  return data;
}
/** Seconds a closed tab left behind: send what continues the file, then clear the rest. */
async function sendLeftovers(id, writer, samples) {
  for (const b of await waiting(id)) { if (b.at <= samples) { try { samples = (await put(id, writer, b)).samples; } catch (e) { if (e.status !== 409) throw e; } } }
  await forget(id);
  return samples;
}

// ---------- microphones and the computer's sound ----------
export const support = () => ({ mic: !!navigator.mediaDevices?.getUserMedia && !!window.AudioWorkletNode, screen: !!navigator.mediaDevices?.getDisplayMedia && !/firefox/i.test(navigator.userAgent) && (/chrom/i.test(navigator.userAgent) || !/safari/i.test(navigator.userAgent)), secure: isSecureContext });
const micStream = (mode) => navigator.mediaDevices.getUserMedia({ audio: mode === 'call'
  // the loudspeaker must not end up in "me": newer Chromes can cancel everything the computer plays, older ones ignore the word
  ? { echoCancellation: { ideal: 'all' }, noiseSuppression: true, autoGainControl: true, channelCount: 1 }
  : { echoCancellation: false, noiseSuppression: false, autoGainControl: true, channelCount: 1 } })
  .catch((e) => { if (mode === 'call' && (e.name === 'TypeError' || e.name === 'OverconstrainedError')) return navigator.mediaDevices.getUserMedia({ audio: true }); throw e; });
/** Resolves to a stream that has sound, or throws {code}: no_share (dialog closed), no_sound (the switch was off). The picture is dropped at once. */
export async function computerSound() {
  let s;
  try { s = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: 'monitor' }, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false }, systemAudio: 'include', windowAudio: 'system', selfBrowserSurface: 'exclude', surfaceSwitching: 'exclude', monitorTypeSurfaces: 'include' }); }
  catch (e) { throw Object.assign(new Error(e.message), { code: e.name === 'NotAllowedError' || e.name === 'AbortError' ? 'no_share' : 'share_failed' }); }
  if (!s.getAudioTracks().length) { s.getTracks().forEach((t) => t.stop()); throw Object.assign(new Error('no audio'), { code: 'no_sound' }); }
  s.getVideoTracks().forEach((t) => { t.stop(); s.removeTrack(t); });
  return s;
}
const micError = (e) => Object.assign(new Error(e.message), { code: e.name === 'NotAllowedError' ? 'mic_denied' : e.name === 'NotFoundError' ? 'mic_none' : e.name === 'NotReadableError' ? 'mic_busy' : 'mic_failed' });

/**
 * One meeting being recorded. on(name, fn): 'level' {rms, peak} · 'state' · 'trouble'
 * trouble: null | 'offline' (the hub does not answer; seconds are kept here) | 'disk_full' | 'taken_over'
 */
class Recorder extends EventTarget {
  constructor({ id, mode, writer, samples }) {
    super(); Object.assign(this, { id, mode, writer, sent: samples, next: samples, paused: false, trouble: null, queue: [], quiet: [Date.now(), Date.now()], heard: [false, false], lost: [false, false], ended: false });
    this.channels = mode === 'call' ? 2 : 1; this.sources = [null, null]; this.streams = [null, null];
  }
  get seconds() { return (this.next + (this.level?.part || 0)) / RATE; }
  get backlog() { return this.queue.length; }
  on(name, fn) { this.addEventListener(name, (e) => fn(e.detail)); return this; }
  tell(name, detail) { this.dispatchEvent(new CustomEvent(name, { detail })); }
  async open(streams) {
    this.ctx = new AudioContext({ sampleRate: RATE, latencyHint: 'playback' });
    await this.ctx.audioWorklet.addModule('/record-worklet.js');
    this.node = new AudioWorkletNode(this.ctx, 'eh-capture', { numberOfInputs: this.channels, numberOfOutputs: 1, processorOptions: { channels: this.channels } });
    this.node.connect(this.ctx.destination); // silent; without a destination the graph would not run
    this.node.port.onmessage = ({ data }) => this.#heard(data);
    streams.forEach((s, i) => s && this.attach(i, s));
    this.ctx.onstatechange = () => { if (this.ctx.state !== 'running' && !this.ended) this.ctx.resume().catch(() => {}); };
    await this.ctx.resume();
    // a computer that slept, or a page that was frozen, shows as a jump of the clock
    let tick = Date.now(); this.timer = setInterval(() => { const now = Date.now(); if (now - tick > 15_000) { this.slept = Math.round((now - tick) / 1000); this.ctx.resume().catch(() => {}); this.#awake(); this.tell('state'); } tick = now; this.#send(); }, 1000);
    this.leave = (e) => { if (!this.ended) { e.preventDefault(); e.returnValue = ''; } };
    this.hide = () => { if (!this.ended) this.node.port.postMessage({ flush: 'leaving' }); };
    addEventListener('beforeunload', this.leave); addEventListener('pagehide', this.hide);
    this.visible = () => { if (document.visibilityState === 'visible') this.#awake(); }; document.addEventListener('visibilitychange', this.visible); this.#awake();
  }
  async #awake() { try { if (!this.lock || this.lock.released) this.lock = await navigator.wakeLock?.request('screen'); } catch { /* battery saver, or hidden */ } }
  attach(i, stream) {
    this.sources[i]?.disconnect(); this.streams[i]?.getTracks().forEach((t) => t.stop());
    this.streams[i] = stream; this.lost[i] = false; this.quiet[i] = Date.now(); this.heard[i] = false;
    this.sources[i] = this.ctx.createMediaStreamSource(stream); this.sources[i].connect(this.node, 0, i);
    const t = stream.getAudioTracks()[0]; t.enabled = !this.paused;
    t.onended = () => { if (this.ended || this.streams[i] !== stream) return; this.lost[i] = true; this.tell('state'); }; // unplugged, permission taken back, "stop sharing"
    this.tell('state');
  }
  async reconnect(i) { this.attach(i, i === 0 ? await micStream(this.mode).catch((e) => { throw micError(e); }) : await computerSound()); }
  #heard(m) {
    if (m.rms) { this.level = m; const now = Date.now(); m.rms.forEach((r, i) => { if (r > SILENT || this.paused) { this.quiet[i] = now; if (!this.paused) this.heard[i] = true; } }); this.tell('level', m); return; }
    if (m.pcm.byteLength) { const b = { id: this.id, at: this.next, pcm: m.pcm }; this.next += m.pcm.byteLength / 2 / this.channels; this.queue.push(b); keep(b); this.#send(m.flushed === 'leaving'); }
    if (m.flushed) this.flushed?.();
  }
  /** One request at a time, in order. A second that fails is simply tried again. */
  async #send(leaving = false) {
    if (leaving) { for (const b of this.queue) put(this.id, this.writer, b, { keepalive: true }).catch(() => {}); return; }
    if (this.sending || this.trouble === 'taken_over') return; this.sending = true;
    try {
      while (this.queue.length) {
        const b = this.queue[0], r = await put(this.id, this.writer, b);
        this.sent = r.samples; this.queue.shift(); drop(b);
        if (this.trouble) { this.trouble = null; this.tell('state'); }
      }
    } catch (e) {
      const t = e.code === 'disk_full' ? 'disk_full' : e.code === 'taken_over' || e.code === 'not_recording' || e.code === 'not_found' ? 'taken_over' : 'offline';
      if (e.code === 'gap') { const all = (await waiting(this.id)).filter((b) => b.at >= e.samples - RATE); if (all[0]?.at <= e.samples) this.queue = all; }
      if (t === 'taken_over') this.#stop();
      if (this.trouble !== t) { this.trouble = t; this.tell('state'); }
    } finally { this.sending = false; }
  }
  async #flush() { if (this.ctx.state !== 'running') return; await Promise.race([new Promise((ok) => { this.flushed = ok; this.node.port.postMessage({ flush: 'now' }); }), new Promise((ok) => setTimeout(ok, 1500))]); }
  async pause(on) {
    if (on) { await this.#flush(); this.node.port.postMessage({ on: false }); } else this.node.port.postMessage({ on: true });
    this.paused = on; for (const s of this.streams) s?.getAudioTracks().forEach((t) => { t.enabled = !on; });
    this.quiet = [Date.now(), Date.now()]; this.tell('state');
    await api(`/api/recordings/${this.id}/pause`, { method: 'POST', body: { on } }).catch(() => {});
  }
  #stop() {
    if (this.ended) return; this.ended = true; clearInterval(this.timer); if (current === this) current = null;
    removeEventListener('beforeunload', this.leave); removeEventListener('pagehide', this.hide); document.removeEventListener('visibilitychange', this.visible);
    for (const s of this.streams) s?.getTracks().forEach((t) => t.stop()); this.lock?.release?.().catch(() => {}); this.ctx.close().catch(() => {}); this.tell('state');
    document.dispatchEvent(new Event('eh:recording'));
  }
  /** Everything captured is on the hub's disk before the recording is closed. Throws 'offline' or 'disk_full' if that is not possible right now. */
  async finish() {
    if (!this.paused) await this.#flush();
    for (let i = 0; i < 40 && this.queue.length; i++) { await this.#send(); if (this.queue.length) await new Promise((ok) => setTimeout(ok, 250)); }
    if (this.queue.length) throw Object.assign(new Error(this.trouble || 'offline'), { code: this.trouble || 'offline' });
    const r = await api(`/api/recordings/${this.id}/finish`, { method: 'POST' });
    this.#stop(); return r;
  }
  async discard() { this.#stop(); await forget(this.id); await api(`/api/recordings/${this.id}`, { method: 'DELETE' }); }
}

/** Ask for the devices first (the dialogs need the click that started this), then open the recording on the hub. */
export async function start(mode, { id = null, prepare } = {}) {
  if (current) return current;
  let sound = null, mic;
  if (mode === 'call') sound = await computerSound();
  try { mic = await micStream(mode); } catch (e) { sound?.getTracks().forEach((t) => t.stop()); throw micError(e); }
  try {
    await prepare?.();
    const r = id ? await api(`/api/recordings/${id}/resume`, { method: 'POST' }) : await api('/api/recordings', { method: 'POST', body: { mode } });
    const samples = id ? await sendLeftovers(id, r.writer, r.samples) : r.samples;
    const rec = new Recorder({ id: r.id, mode: r.mode, writer: r.writer, samples });
    await rec.open(mode === 'call' ? [mic, sound] : [mic]);
    current = rec; document.dispatchEvent(new Event('eh:recording'));
    return rec;
  } catch (e) { for (const s of [mic, sound]) s?.getTracks().forEach((t) => t.stop()); throw e; }
}
/** Close a recording this tab did not make (after a reload): send what the old tab left, then finish. */
export async function finishLeft(id) {
  const r = await api(`/api/recordings/${id}/resume`, { method: 'POST' });
  await sendLeftovers(id, r.writer, r.samples);
  return api(`/api/recordings/${id}/finish`, { method: 'POST' });
}
