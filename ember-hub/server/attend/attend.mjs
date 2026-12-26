// ember-hub/attend · Ember as somebody in the meeting. One Visit = one link: planned → joining → in ⇄ paused / parted → writing → naming → done, or failed.
// What it keeps while the meeting runs: the words, who was there and when. In memory, and in <data>/attend/<id>/visit.json so that a crash
// loses little; both go as soon as the minutes are being written. The sound is read and wiped as it comes in (ear.mjs).
// Rooms (ember-meet/webroom.mjs, jitsiroom.mjs) hide the platforms; the manners (what it says, what it understands) are ember-meet/manners.mjs.
import path from 'node:path';
import { mkdirSync, readFileSync, writeFileSync, renameSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { NAMES, understand, says, askMessages, cleanAnswer } from '../../../ember-meet/manners.mjs';
import { Attendance, fellApart } from '../../../ember-meet/attendance.mjs';
import { parseInvite } from '../../../ember-meet/invite.mjs';
import { cleanName } from '../../web/voices.js';
import { Ear } from './ear.mjs';
import { Accounts } from './accounts.mjs';
import { tencentClient } from './tencent.mjs';

const err = (status, code) => Object.assign(new Error(code), { status, code });
const ACTIVE = ['joining', 'in', 'paused', 'parted'], CJK = /[\u3400-\u9fff]/g;
const stamp = (s) => { const t = Math.max(0, Math.floor(s)), p = (x) => String(x).padStart(2, '0'); return `${p(Math.floor(t / 3600))}:${p(Math.floor(t / 60) % 60)}:${p(t % 60)}`; };
export const WAITS = { parted: 10 * 60, alone: 45, nobody: 20 * 60, silent: 45 * 60, deaf: 180, tick: 1000, plan: 10_000, auto: 30 * 60_000 };

/** The part of an interval list that lies between two moments. */
const within = (list, from, to) => list.map(([a, b]) => [Math.max(a, from), Math.min(b ?? to, to)]).filter(([a, b]) => b > a);

export class Visit {
  constructor(home, meta) {
    this.home = home; this.meta = meta; this.id = meta.id; this.state = meta.state; this.why = meta.why || null; this.detail = null;
    this.att = new Attendance(); this.lines = []; this.parts = []; this.heardNames = []; this.ears = new Map(); this.done = null; this.answers = 0; this.lastSound = 0; this.capText = ''; this.capCount = 0; this.words = null; this.renames = {};
  }
  get lang() { return this.meta.lang === 'en' ? 'en' : 'zh'; }
  now() { return this.t0 ? (Date.now() - this.t0) / 1000 : 0; }
  log(s) { this.home.log(`attend ${this.id.slice(0, 6)}: ${s}`); }
  set(state, detail = null) { this.state = this.meta.state = state; this.detail = detail; if (state !== 'joining') this.log(state); this.save(); }

  // ---------- going in ----------
  async join() {
    this.set('joining', 'opening'); const m = this.meta;
    this.room = this.home.makeRoom({ meeting: m.meeting, name: m.name, lang: this.lang, log: (s) => this.log(s), account: m.meeting.platform === 'lark' ? this.home.accounts.get(m.ownerId, 'feishu') : null });
    const r = this.room;
    r.on('state', (s) => { if (this.state === 'joining') { this.detail = s; } else if (s === 'sound-lost') this.trouble = 'sound'; else if (s === 'agents-off') this.trouble = 'agents_off'; });
    r.on('presence', (names, at) => this.#presence(names, at)); r.on('renamed', ({ from, to }) => this.#renamed(from, to));
    r.on('said', (x) => this.#said(x)); r.on('chat', (x) => this.#chat(x)); r.on('audio', (pcm, who) => this.#audio(pcm, who)); r.on('speaking', (n) => this.#speaking(n));
    r.on('gone', (why) => this.finish(why));
    this.t0 = Date.now(); this.meta.startedAt = new Date(this.t0).toISOString(); // the clock runs early for a moment; #arrived sets it
    try { await r.join(); } catch (e) { if (this.state === 'joining') this.fail(e.code || 'page_changed'); return; }
    if (this.state !== 'joining') return;
    this.#arrived();
  }
  #arrived() {
    const f = this.room.facts; if (this.room.topic && !this.meta.title) this.meta.title = this.room.topic.slice(0, 120);
    this.parts.push({ from: this.now(), to: null }); this.arrivedAt = this.now();
    this.set('in'); this.timer = setInterval(() => this.#tick(), this.home.waits.tick); this.timer.unref?.();
    this.log(`facts: ${Object.entries(f).filter(([, v]) => v).map(([k]) => k).join(' ') || 'none'}`);
    if (!f.audio && !f.captions) this.trouble = 'deaf';
    this.tell('hello', { name: this.meta.name });
  }
  tell(key, vars) { return this.room.say(says(this.lang, key, vars)).catch(() => false); }
  get part() { return this.parts.at(-1); }
  get listening() { return this.state === 'in'; }

  // ---------- what happens in the room ----------
  /** `at`: when it happened, where the platform says so. */
  #presence(names, at = null) {
    if (this.closed) return; const t = at ? Math.max(0, (at - this.t0) / 1000) : this.now(), list = names.map((n) => this.renames[n] || n).filter((n) => n !== this.meta.name);
    if (this.room.facts.exact) { for (const n of this.att.present()) if (!list.includes(n)) this.att.leave(n, t); for (const n of list) this.att.enter(n, t); } else this.att.seen(list, t);
    if (list.length) this.met = true;
    if (!this.listening) { if (this.state === 'paused') this.#parting(t); return; }
    this.#parting(t);
  }
  /** A large part of the group has gone and a few carry on: stop first, then ask. */
  #parting(t) {
    const p = this.part; if (!p || p.to !== null) return;
    const f = fellApart(this.att, t, { since: p.from }); if (!f) return;
    if (this.state === 'paused') this.gaps.at(-1)[1] = t;
    p.to = f.at; this.whole = [...new Set([...f.left, ...f.stayed])]; this.partedAt = t; this.room.quiet(true); this.#hush();
    this.set('parted'); this.tell('split', { n: Math.round(this.home.waits.parted / 60) });
  }
  #renamed(from, to) { this.att.rename(from, to); for (const l of this.lines) if (l.name === from) l.name = to; const e = this.ears.get(from); if (e) { this.ears.delete(from); this.ears.set(to, e); e.who = to; } }
  #speaking(names) {
    const t = this.now(), open = this.heardNames.filter((x) => x.open), now = new Set(names);
    for (const x of open) if (now.has(x.name)) { x.to = t; now.delete(x.name); } else x.open = false;
    if (this.listening) for (const name of now) this.heardNames.push({ name, from: t - 0.4, to: t, open: true });
  }
  /** Captions. They are used only when they are in the language spoken here; a wrong setting turns Chinese into English nonsense. */
  #said({ name, text, at, to: end }) {
    const from = at ? (at - this.t0) / 1000 : this.now(), to = end ? (end - this.t0) / 1000 : this.now();
    if (this.closed || !this.#wanted(from)) return;
    if (this.capUntil != null) { this.heardNames.push({ name, from, to: Math.max(from + 0.5, to - 2) }); return; } // the sound has taken over; captions still tell who speaks
    this.capCount++; this.lastWords = to; this.capAt = to; this.loudFor = 0; if (this.capText.length < 4000) this.capText += text;
    this.lines.push({ src: 'cap', name, from, to, text }); this.heardNames.push({ name, from, to: Math.max(from + 0.5, to - 2) });
    if (this.words === null && !this.room.facts.audio) this.words = 'cap'; // nothing else to listen to
    if (this.words === null && (this.capText.length > 60 || this.capCount > 7)) { this.words = this.#capsFit() ? 'cap' : 'ear'; this.log(`words from ${this.words === 'cap' ? 'the captions' : 'the sound (captions are in another language)'}`); if (this.words === 'cap') this.#closeEars(true); }
  }
  #capsFit() { const zh = (this.capText.match(CJK) || []).length, share = zh / Math.max(1, this.capText.replace(/[\s\p{P}]/gu, '').length); return this.lang === 'zh' ? share > 0.3 : share < 0.3; }
  #wanted(t) { return this.parts.some((p) => t >= p.from - 0.5 && (p.to === null || t < p.to)) && !this.gaps?.some(([a, b]) => t >= a && t < (b ?? Infinity)); }
  #audio(pcm, who = null) {
    if (this.closed || !this.listening) return;
    let loud = 0; for (let i = 0; i < pcm.length; i += 16) loud = Math.max(loud, Math.abs(pcm[i])); if (loud > 300) { this.lastSound = this.now(); this.loudFor = (this.loudFor || 0) + pcm.length / 16000; }
    if (this.words === 'cap') return;
    const key = who ?? '';
    let e = this.ears.get(key);
    if (!e) {
      if (who && loud < 12) return; // somebody muted: no ear needed yet
      this.earNo = (this.earNo || 0) + 1; e = new Ear({ engine: this.home.engine, dir: this.home.dirOf(this.id), key: `a${this.earNo}`, voices: !who, log: (s) => this.log(s), step: this.home.earStep, onWords: (l) => this.#tail(l, e.who) }); e.who = who; this.ears.set(key, e);
    }
    e.push(pcm, this.now());
  }
  /** Words as they come, for the page and for questions. The final text is put together at the end, when the voices are known. */
  #tail(list, who) { for (const l of list) if (this.#wanted(l.from)) { this.lines.push({ src: 'ear', name: who || this.#nameAt(l.from, l.to), from: l.from, to: l.to, text: l.text }); this.lastWords = this.now(); } }
  #nameAt(a, b) { const v = new Map(); for (const x of this.heardNames) { const o = Math.min(b, x.to) - Math.max(a, x.from); if (o > 0) v.set(x.name, (v.get(x.name) || 0) + o); } return [...v].sort((p, q) => q[1] - p[1])[0]?.[0] ?? null; }
  spoken() { const src = this.words === 'cap' || (this.words === null && this.capCount) ? 'cap' : 'ear'; return this.lines.filter((l) => l.src === src || this.capUntil != null).sort((a, b) => a.from - b.from); }

  async #chat({ name, text }) {
    if (this.closed || !this.room) return; const u = understand(text); if (!u) return;
    if (u.cmd === 'leave') { await this.tell('bye'); return this.finish('asked'); }
    if (u.cmd === 'pause') return this.pause(true);
    if (u.cmd === 'resume') return this.pause(false);
    if (u.cmd === 'help') return this.tell('help');
    return this.#answer(name, u.q);
  }
  async #answer(name, q) {
    if (this.answering || this.answers >= 60) return; this.answering = true; this.answers++;
    try {
      // only what the person asking was there for; when the page does not say who asks, only what everybody here has heard
      const here = this.att.present(), from = this.part?.from ?? 0, asker = this.att.people.has(name) ? [name] : here;
      const lines = this.spoken().filter((l) => l.from >= from && (!this.room.facts.people || asker.every((n) => this.att.during(n, l.from - 5, l.to + 5) > 0)));
      const names = [...this.att.people.keys()], llm = this.home.llm();
      if (!lines.length) return void await this.tell('nothing');
      if (!llm) return void await this.tell('cannot');
      const { text } = await llm.chat(askMessages(q, lines, names, this.lang), { temperature: 0.1, maxTokens: 1500 });
      const a = cleanAnswer(text, names, this.lang); if (!this.closed) await (a ? this.room.say(a) : this.tell('cannot'));
    } catch (e) { this.log(`no answer (${e?.name || 'Error'})`); if (!this.closed) await this.tell('cannot'); } finally { this.answering = false; }
  }
  #hush() { for (const e of this.ears.values()) void e.stayAwake(); this.awake = Date.now(); }
  /** Off the record, and on again. Also the answer to "several people have left". */
  async pause(on) {
    if (on) {
      if (this.state !== 'in') { if (this.state === 'paused') this.tell('already'); return; }
      this.room.quiet(true); (this.gaps ||= []).push([this.now(), null]); this.#hush(); this.set('paused'); return this.tell('paused');
    }
    if (this.state === 'in') return this.tell('listening');
    const t = this.now(), was = this.state; if (was !== 'paused' && was !== 'parted') return;
    if (was === 'paused') this.gaps.at(-1)[1] = t;
    let apart = false;
    if (was === 'parted') {
      const here = new Set(this.att.present()); // everybody came back (a dropped connection): the same meeting goes on
      if (this.whole.filter((n) => here.has(n)).length * 4 >= this.whole.length * 3) { (this.gaps ||= []).push([this.part.to, t]); this.part.to = null; } else { this.parts.push({ from: t, to: null }); apart = true; }
    }
    this.set('in'); this.room.quiet(false); return this.tell(apart ? 'apart' : 'resumed');
  }
  #tick() {
    if (this.closed) return; const t = this.now(), W = this.home.waits, here = this.att.present();
    if (this.state !== 'in' && Date.now() - (this.awake || 0) > 45_000) this.#hush();
    if (this.state === 'parted' && t - this.partedAt > W.parted) { this.finish('parted'); return; }
    if (this.room.facts.people) {
      if (!here.length) { this.aloneSince ??= t; if (this.met ? t - this.aloneSince > W.alone : t - this.arrivedAt > W.nobody) return void this.finish(this.met ? 'alone' : 'nobody'); } else this.aloneSince = null;
    } else if (this.state === 'in' && t - Math.max(this.lastWords || 0, this.lastSound, this.arrivedAt) > W.silent) return void this.finish('silent');
    // people are here and minutes go by without a sound: the way for the sound is blocked (a VPN, a firewall). Say so rather than write nothing
    if (this.state === 'in' && this.trouble !== 'deaf' && !this.lastSound && !this.capCount && here.length > 1 && t - this.arrivedAt > W.deaf) { this.trouble = 'deaf'; this.log('no sound arrives'); this.tell('deaf'); }
    if (this.trouble === 'deaf' && (this.lastSound || this.capCount)) this.trouble = null;
    if (this.words === 'cap' && this.loudFor > 45 && this.home.engine.status().state === 'ready') { this.words = 'ear'; this.capUntil = this.capAt; this.log('the captions have stopped; words from the sound'); }
    if (Date.now() - (this.saved || 0) > 5000) this.save();
  }

  // ---------- afterwards ----------
  #closeEars(drop) { const l = [...this.ears.values()]; this.ears.clear(); for (const e of l) if (drop) e.stop(); return l; }
  async finish(why) {
    if (this.closed) return this.ending; this.closed = true; this.ended = why; const t = this.now(); clearInterval(this.timer);
    this.att.close(t); if (this.part && this.part.to === null) this.part.to = t; if (this.gaps?.at(-1)?.[1] === null) this.gaps.at(-1)[1] = t;
    this.meta.endedAt = new Date().toISOString(); this.set('writing', why); this.log(`ended: ${why}`);
    return this.ending = (async () => {
      const ears = this.words === 'cap' ? (this.#closeEars(true), []) : this.#closeEars(false);
      await this.room?.leave().catch(() => {});
      this.meta.missed = 0; for (const e of ears) { await e.close(); this.meta.missed += Math.round(e.missed); }
      const caps = this.lines.filter((l) => l.src === 'cap').map((l) => ({ ...l, voice: null }));
      const lines = this.capUntil != null ? [...caps, ...this.#earLines(ears)] : ears.length && !(this.words === null && this.capCount && this.#capsFit()) ? this.#earLines(ears) : caps.length ? caps : this.spoken().map((l) => ({ ...l, voice: null }));
      this.meta.text = { lines: lines.filter((l) => this.#wanted(l.from)).sort((a, b) => a.from - b.from), people: this.att.list(), parts: this.parts };
      this.lines = []; this.heardNames = [];
      if (!this.meta.text.lines.length) return this.fail(why === 'asked' || why === 'removed' ? 'nothing_yet' : 'nothing_said');
      const open = this.unknown(); if (open.length) { this.set('naming'); return; }
      this.write();
    })().catch((e) => { this.log(`ending failed: ${e?.stack?.split('\n').slice(0, 3).join(' ')}`); this.fail('internal'); });
  }
  #earLines(ears) {
    const all = [];
    for (const e of ears) for (const l of e.lines()) all.push({ name: e.who || null, voice: e.who ? null : l.voice || 'x', from: l.from, to: l.to, text: l.text });
    // who a voice is: the name the platform showed while that voice was talking, over the whole meeting
    const votes = new Map();
    for (const l of all) if (l.voice && l.voice !== 'x') { const v = votes.get(l.voice) || votes.set(l.voice, { talk: 0, by: new Map() }).get(l.voice); v.talk += l.to - l.from; for (const x of this.heardNames) { const o = Math.min(l.to, x.to) - Math.max(l.from, x.from); if (o > 0) v.by.set(x.name, (v.by.get(x.name) || 0) + o); } }
    const names = {};
    for (const [voice, v] of votes) { const top = [...v.by].sort((a, b) => b[1] - a[1]), sum = top.reduce((n, x) => n + x[1], 0); if (top.length && top[0][1] >= 1.5 && top[0][1] >= sum * 0.6 && sum >= v.talk * 0.2) names[voice] = top[0][0]; }
    return all.map((l) => ({ ...l, name: l.name || names[l.voice] || (l.voice === 'x' ? this.#nameAt(l.from, l.to) : null) }));
  }
  /** Voices without a name that said enough to matter, with a few of their sentences. */
  unknown() {
    const by = new Map(); for (const l of this.meta.text?.lines || []) if (!l.name && l.voice && l.voice !== 'x') { const v = by.get(l.voice) || by.set(l.voice, { id: l.voice, seconds: 0, lines: [] }).get(l.voice); v.seconds += l.to - l.from; v.lines.push(l); }
    return [...by.values()].filter((v) => v.seconds >= 4).sort((a, b) => b.seconds - a.seconds).map((v) => ({ id: v.id, seconds: Math.round(v.seconds), said: v.lines.filter((l) => l.text.length > 6).sort((a, b) => b.text.length - a.text.length).slice(0, 3).sort((a, b) => a.from - b.from).map((l) => ({ at: Math.round(l.from), text: l.text.slice(0, 160) })) }));
  }
  /** Hands the words over. body: { names: {voice: name}, title, me } */
  write(body = {}) {
    const { lines, people, parts } = this.meta.text, zh = this.lang === 'zh', given = body.names || {}, plain = new Map(); let n = 0;
    const label = (l) => cleanName(l.name || given[l.voice] || '') || (plain.get(l.voice || 'x') ?? plain.set(l.voice || 'x', zh ? `说话人${++n}` : `Speaker ${++n}`).get(l.voice || 'x'));
    const text = lines.map((l) => `[${stamp(l.from)}] ${label(l)}: ${l.text.replace(/\s+/g, ' ').trim()}`).join('\n') + '\n';
    const t0 = Date.parse(this.meta.startedAt), clock = (s) => new Date(t0 + s * 1000).toISOString();
    const audience = parts.map((p, i) => {
      const spoke = new Set(lines.filter((l) => l.from >= p.from - 0.5 && l.from < (p.to ?? Infinity)).map(label));
      const there = people.map((x) => ({ name: cleanName(x.name), in: within(x.in, p.from, p.to ?? this.now()) })).filter((x) => x.name && (spoke.has(x.name) || x.in.reduce((s, [a, b]) => s + b - a, 0) >= Math.min(5, 0.2 * ((p.to ?? this.now()) - p.from))));
      return { ...(i ? { time: Math.floor(p.from) } : {}), present: [...new Set([...there.map((x) => x.name), ...[...spoke].filter((s) => !/^(?:说话人|Speaker )\d+$/.test(s))])], attended: there.map((x) => ({ name: x.name, in: x.in.map(([a, b]) => [clock(a), clock(b)]) })), between: [clock(p.from), clock(p.to ?? p.from)], spoke: spoke.size };
    }).filter((p, i, all) => p.spoke || all.length === 1).map(({ spoke, ...p }, i) => { if (!i) delete p.time; return p; });
    const seen = people.length > 0, title = String(body.title || this.meta.title || '').trim() || this.meta.meeting.label, me = cleanName(body.me || this.meta.me || '');
    const day = new Date(t0 - new Date(t0).getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
    const hand = (text, list) => this.home.start(this.meta.ownerId, { title, date: day, lang: this.meta.lang, transcript: text, myLabel: me || null, flow: 'links', ...(seen ? { audience: list, ...(list.length === 1 ? { split: 'one' } : {}) } : {}) });
    try {
      let made;
      for (let list = audience, body = text; ;) {
        try { made = hand(body, list); break; } catch (e) { // nothing but goodbyes after a parting: that part is left out, never mixed into the other one
          if (!['bad_cut', 'bad_audience'].includes(e.code) || list.length < 2) throw e;
          this.log(`the last part has nothing of its own (${e.code})`);
          const cut = list.at(-1).time; list = list.slice(0, -1); body = body.split('\n').filter((x) => { const m = /^\[(\d+):(\d+):(\d+)\]/.exec(x); return m && m[1] * 3600 + m[2] * 60 + +m[3] < cut; }).join('\n') + '\n';
        }
      }
      this.meetings = made.parts || [{ id: made.id, title: made.title, level: 0 }];
    } catch (e) { this.log(`not handed over: ${e.code || e.message}`); this.why = e.code || 'internal'; if (this.state !== 'naming') this.set('held'); if (body.names) throw e.status ? e : err(500, 'internal'); return; }
    this.meta.text = null; this.state = this.meta.state = 'done'; this.log(`handed over, ${this.meetings.length} meeting(s)`); this.forget();
  }
  fail(why) { this.why = this.meta.why = why; clearInterval(this.timer); this.closed = true; this.#closeEars(true); this.set('failed'); this.log(`why: ${why}`); this.forget(); this.meta.text = null; }

  // ---------- on disk ----------
  save() {
    if (this.gone) return; this.saved = Date.now(); const f = path.join(this.home.dirOf(this.id), 'visit.json');
    const live = ACTIVE.includes(this.state) && this.t0 ? { text: { lines: this.spoken(), people: this.att.list(), parts: this.parts } } : {};
    try { writeFileSync(`${f}.tmp`, JSON.stringify({ ...this.meta, ...live })); renameSync(`${f}.tmp`, f); } catch (e) { this.log(`could not save (${e.code})`); }
  }
  forget() { this.gone = true; this.meta.meeting = { label: this.meta.meeting.label, platform: this.meta.meeting.platform }; try { rmSync(path.join(this.home.dir, this.id), { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); } catch { this.log('could not delete its folder'); } this.goneAt = Date.now(); }
  view(full = false) {
    const t = this.now(), m = this.meta, tail = full && ACTIVE.includes(this.state) ? this.spoken().slice(-5).map((l) => ({ at: Math.round(l.from), name: l.name || null, text: l.text })) : [];
    return { id: this.id, state: this.state, detail: this.detail, why: this.why, title: m.title || null, label: m.meeting.label, platform: m.meeting.platform, name: m.name, lang: m.lang, startsAt: m.startsAt || null, startedAt: this.arrivedAt !== undefined || m.endedAt ? m.startedAt : null, now: Math.round(t), missed: m.missed || 0,
      ...(full ? { people: this.att.list().map((p) => ({ name: p.name, here: p.in.at(-1)?.[1] === null, from: Math.round(p.in[0]?.[0] ?? 0), to: p.in.at(-1)?.[1] ?? null })), tail, chat: this.room?.facts.chat ?? null, knows: this.room?.facts.people ?? null, trouble: this.trouble || null, meetings: this.meetings || null, ...(this.state === 'naming' ? { voices: this.unknown(), known: [...new Set([...(m.text?.people || []).map((p) => p.name), ...m.text.lines.map((l) => l.name).filter(Boolean)])] } : {}) } : {}) };
  }
}

export class Attend {
  /** start(ownerId, body) → createMeeting for that person. makeRoom({meeting, name, lang, log}) → a room. llm() → the gate's model or null. */
  constructor({ dir, engine, accounts, tencent = (token) => tencentClient({ token }), larkCheck = null, llm = () => null, start, makeRoom, isJitsi = async () => false, log = () => {}, waits = {}, earStep }) {
    Object.assign(this, { dir, engine, accounts: accounts ?? new Accounts(path.join(dir, '..', 'accounts.json')), tencent, larkCheck, llm, start, makeRoom, isJitsi, log, earStep }); this.waits = { ...WAITS, ...waits }; this.visits = new Map();
    if (existsSync(dir)) for (const id of readdirSync(dir)) this.#back(id);
    this.timer = setInterval(() => this.#due(), this.waits.plan); this.timer.unref?.();
    this.auto = setInterval(() => void this.lookForNew(), this.waits.auto); this.auto.unref?.();
  }
  dirOf(id) { const d = path.join(this.dir, id); mkdirSync(d, { recursive: true }); return d; }
  /** After a restart: plans stay plans; a meeting it was in when the hub stopped is written up as far as it got. */
  #back(id) {
    let m = null; try { m = JSON.parse(readFileSync(path.join(this.dir, id, 'visit.json'), 'utf8')); } catch { /* half written */ }
    if (!m) { rmSync(path.join(this.dir, id), { recursive: true, force: true }); return; }
    for (const f of readdirSync(path.join(this.dir, id))) if (f.endsWith('.pcm')) rmSync(path.join(this.dir, id, f), { force: true });
    const v = new Visit(this, m); this.visits.set(id, v);
    if (m.state === 'planned' || m.state === 'naming' || m.state === 'held') return;
    v.closed = true; if (m.text?.lines?.length) { const last = Math.max(...m.text.lines.map((l) => l.to)); for (const p of m.text.people) for (const x of p.in) x[1] ??= last; for (const p of m.text.parts) p.to ??= last + 1; v.set('held'); v.why = 'interrupted'; } else v.fail('interrupted');
  }
  #due() {
    const now = Date.now();
    for (const v of this.visits.values()) {
      if (v.goneAt && now - v.goneAt > 6 * 3600_000) { this.visits.delete(v.id); continue; }
      if (v.state !== 'planned') continue; const at = Date.parse(v.meta.startsAt);
      if (now < at) continue;
      if (now > Math.max(Date.parse(v.meta.endsAt || '') || 0, at + 30 * 60_000)) { v.fail('missed'); continue; }
      if (!this.#busy()) void v.join();
    }
  }
  #busy() { return [...this.visits.values()].some((v) => ACTIVE.includes(v.state)); }
  get(id, user) { const v = this.visits.get(id); if (!v || v.meta.ownerId !== user.id) throw err(404, 'not_found'); return v; }
  list(user) { return [...this.visits.values()].filter((v) => v.meta.ownerId === user.id && !v.goneAt).map((v) => v.view()); }

  /** What is in the pasted text? → {found: null|{platform, label, title, start, …}} */
  async read(text) {
    let m; try { m = parseInvite(text); } catch { return { found: null, why: 'bad_link' }; }
    if (!m) { // somebody's own Jitsi server looks like any other address
      const url = /https:\/\/[^\s<>"']+/.exec(String(text || ''))?.[0]; if (!url) return { found: null, why: 'no_link' };
      const { jitsiLike } = await import('../../../ember-meet/urls.mjs'), j = jitsiLike(url);
      if (!j || !await this.isJitsi(j.link)) return { found: null, why: 'unknown_link' };
      m = { ...j, title: null, start: null, end: null, day: null, password: null, code: null };
    }
    return { found: m };
  }
  async create(user, b) {
    const { found, why } = await this.read(b.text); if (!found) throw err(400, why);
    const lang = b.lang === 'en' ? 'en' : 'zh', later = b.later && found.start && Date.parse(found.start) > Date.now() + 30_000;
    if (!later && this.#busy()) throw err(409, 'busy');
    if (!['teams', 'jitsi', 'lark'].includes(found.platform)) throw err(409, 'other_way');
    if (found.platform === 'lark' && !this.accounts.get(user.id, 'feishu')) throw err(409, 'connect_feishu');
    if (found.platform === 'jitsi' && this.engine.status().state !== 'ready') throw err(409, 'speech_missing');
    const id = randomBytes(9).toString('base64url'), title = String(b.title ?? found.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
    const v = new Visit(this, { id, ownerId: user.id, state: 'planned', meeting: { platform: found.platform, label: found.label, link: found.link, code: found.code, password: b.password || found.password || null, room: found.room }, title, name: NAMES[lang], lang, me: cleanName(b.me || ''), createdAt: new Date().toISOString(), ...(later ? { startsAt: found.start, endsAt: found.end } : {}) });
    this.visits.set(id, v); if (later) v.set('planned'); else void v.join();
    return v.view(true);
  }
  async act(v, what, b = {}) {
    if (what === 'leave') {
      if (['planned', 'failed'].includes(v.state)) { v.fail('cancelled'); this.visits.delete(v.id); return { gone: true }; }
      if (v.state === 'joining') { const r = v.room; v.fail('cancelled'); void r?.leave().catch(() => {}); return v.view(true); }
      if (ACTIVE.includes(v.state)) { await Promise.race([v.tell('bye'), new Promise((r) => setTimeout(r, 4000))]); void v.finish('asked'); }
    } else if (what === 'pause' || what === 'resume') { if (['in', 'paused', 'parted'].includes(v.state)) void v.pause(what === 'pause'); else throw err(409, 'not_there'); }
    else if (what === 'write') { if (!['naming', 'held'].includes(v.state)) throw err(409, 'not_ready'); v.write({ names: b.names || {}, title: b.title, me: b.me }); }
    else if (what === 'discard') { v.fail('cancelled'); this.visits.delete(v.id); return { gone: true }; }
    else if (what === 'now') { if (v.state !== 'planned') throw err(409, 'not_ready'); if (this.#busy()) throw err(409, 'busy'); void v.join(); }
    else throw err(404, 'not_found');
    return v.view(true);
  }
  // ---------- 腾讯会议: no attendee, but the recording the user made there ----------
  #tencent(user) { const a = this.accounts.get(user.id, 'tencent'); if (!a) throw err(409, 'connect_tencent'); return this.tencent(a.token); }
  async recent(user) { const used = new Set(this.accounts.get(user.id, 'tencent')?.used || []); return (await this.#tencent(user).recent()).map((m) => ({ id: m.id, sub: m.sub, title: m.title, start: m.start, ready: m.ready, minutes: Math.round(m.files.reduce((n, f) => n + Math.max(0, (f.end || 0) - (f.start || 0)), 0) / 60_000), used: used.has(`${m.id}/${m.sub || ''}`) })); }
  /** One recorded meeting → minutes. Who was there and when comes from the participant list; where the group fell apart, another meeting begins. */
  async bring(user, { id, sub = null, lang, me }) {
    const T = this.#tencent(user), m = (await T.recent()).find((x) => x.id === String(id) && (x.sub || null) === (sub || null)); if (!m) throw err(404, 'not_found'); if (!m.ready) throw err(409, 'tm_not_ready');
    const files = m.files.filter((f) => f.start).sort((a, b) => a.start - b.start), t0 = files[0]?.start ?? m.start ?? Date.now(), lines = [];
    for (const f of files.length ? files : m.files) for (const w of await T.words(f.id)) { const off = ((f.start ?? t0) - t0) / 1000; lines.push({ name: w.name || null, voice: 'x', from: off + w.from / 1000, to: off + w.to / 1000, text: w.text }); }
    if (!lines.length) throw err(409, 'tm_no_words');
    let people = []; try { people = await T.people(m.id, m.sub); } catch (e) { if (e.code === 'tm_token') throw e; this.log(`attend: 腾讯会议 participants not available (${e.code})`); }
    const end = Math.max(...lines.map((l) => l.to)) + 1, rel = (x) => (x - t0) / 1000;
    people = people.map((p) => ({ name: p.name, in: p.in.map(([a, b]) => [rel(a), b === null ? end : rel(b)]).filter(([a, b]) => b > 0 && a < end) })).filter((p) => p.in.length);
    const v = new Visit(this, { id: randomBytes(9).toString('base64url'), ownerId: user.id, state: 'held', meeting: { platform: 'tencent', label: '腾讯会议' }, title: m.title, name: '', lang: lang === 'en' ? 'en' : 'zh', me: cleanName(me || ''), startedAt: new Date(t0).toISOString(), endedAt: new Date(t0 + end * 1000).toISOString() });
    v.closed = true; v.meta.text = { lines: lines.sort((a, b) => a.from - b.from), people, parts: partsFrom(people, lines, end) }; this.visits.set(v.id, v); v.write();
    if (v.state === 'done') { const a = this.accounts.get(user.id, 'tencent'); if (a) this.accounts.set(user.id, 'tencent', { ...a, used: [...new Set([...(a.used || []), `${m.id}/${m.sub || ''}`])].slice(-500) }); } else v.save();
    return v.view(true);
  }
  /** Switched on by the user: recordings that were finished after that moment are brought in by themselves, as drafts for review. */
  async lookForNew() {
    if (this.looking) return; this.looking = true;
    try {
      for (const [id, a] of Object.entries(this.accounts.all)) {
        const t = a.tencent; if (!t?.auto) continue; const user = { id };
        try {
          const used = new Set(t.used || []), list = (await this.#tencent(user).recent(3)).filter((m) => m.ready && (m.start || 0) > t.auto && !used.has(`${m.id}/${m.sub || ''}`)); if (t.trouble) this.accounts.set(id, 'tencent', { ...t, trouble: null });
          for (const m of list.slice(0, 5)) try { await this.bring(user, { ...m, lang: t.lang }); } catch (e) { if (e.code === 'tm_no_words' && Date.now() - m.start < 86_400_000) continue; this.log(`attend: a recording could not be brought in (${e.code || e.name})`); if (['tm_token', 'tm_limit', 'tm_unreachable'].includes(e.code)) throw e; }
        } catch (e) { this.log(`attend: 腾讯会议 (${e.code || e.name})`); const now = this.accounts.get(id, 'tencent'); if (now && e.code === 'tm_token') this.accounts.set(id, 'tencent', { ...now, trouble: 'tm_token' }); }
      }
    } finally { this.looking = false; }
  }
  async connect(user, what, b) {
    const v = Accounts.clean(what, b);
    if (what === 'tencent') await this.tencent(v.token).recent(1); // a call that costs nothing and proves the token
    if (what === 'feishu' && this.larkCheck) await this.larkCheck(v);
    this.accounts.set(user.id, what, v); return this.accounts.view(user.id);
  }
  setAuto(user, on, lang) { const a = this.accounts.get(user.id, 'tencent'); if (!a) throw err(409, 'connect_tencent'); this.accounts.set(user.id, 'tencent', { ...a, auto: on ? Date.now() : null, lang, trouble: null }); return this.accounts.view(user.id); }
  async close() { clearInterval(this.auto); clearInterval(this.timer); await Promise.all([...this.visits.values()].filter((v) => ACTIVE.includes(v.state)).map(async (v) => { v.save(); clearInterval(v.timer); v.closed = true; for (const e of v.ears.values()) e.stop(); await v.room?.leave().catch(() => {}); })); }
}

/**
 * The parts of a meeting that was recorded elsewhere, from who left when. A part begins only where two or more people really went on:
 * at least three sentences over at least a minute. Everybody hanging up at the end is not a parting.
 */
export function partsFrom(people, lines, end) {
  const att = new Attendance(), parts = [{ from: 0, to: null }], moves = people.flatMap((p) => p.in.flatMap(([a, b]) => [[a, 1, p.name], [b, 0, p.name]])).sort((x, y) => x[0] - y[0] || y[1] - x[1]);
  for (const [t, came, name] of moves) {
    if (came) { att.enter(name, t); continue; } if (t >= end - 1) break; att.leave(name, t);
    const p = parts.at(-1), f = fellApart(att, t, { since: p.from }); if (!f) continue;
    const back = people.some((q) => f.left.includes(q.name) && q.in.some(([a]) => a > f.at && a < f.at + 180)), after = lines.filter((l) => l.from >= t); if (back || after.length < 3 || after.at(-1).to - after[0].from < 60) continue;
    p.to = f.at; parts.push({ from: t, to: null });
  }
  parts.at(-1).to = end; return parts;
}

/** /api/attend… for app.mjs. */
export async function attendRoutes({ attend, req, res, url, user, send, body }) {
  const mm = /^\/api\/attend(?:\/([\w-]+)(?:\/(\w+))?)?$/.exec(url.pathname), method = req.method; if (!mm) return send(res, 404, { error: 'not_found' });
  const [, id, what] = mm;
  try {
    if (id === 'accounts') {
      if (!what && method === 'GET') return send(res, 200, attend.accounts.view(user.id));
      // a token may only be typed on this computer: a site that points its own name at 127.0.0.1 has another Host
      const o = req.headers.origin; if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(req.headers.host || '') || (o && (!URL.canParse(o) || new URL(o).host !== req.headers.host))) throw err(403, 'bad_origin');
      if (what && method === 'PUT') return send(res, 200, await attend.connect(user, what, await body(req, 16 * 1024)));
      if (what && method === 'DELETE') { attend.accounts.set(user.id, what, null); return send(res, 200, attend.accounts.view(user.id)); }
    }
    if (id === 'tencent') {
      if (!what && method === 'GET') return send(res, 200, { meetings: await attend.recent(user) });
      if (what === 'bring' && method === 'POST') return send(res, 201, await attend.bring(user, await body(req)));
      if (what === 'auto' && method === 'POST') { const b = await body(req); return send(res, 200, attend.setAuto(user, b.on === true, b.lang === 'en' ? 'en' : 'zh')); }
    }
    if (!id) return method === 'GET' ? send(res, 200, { visits: attend.list(user) }) : method === 'POST' ? send(res, 201, await attend.create(user, await body(req))) : send(res, 404, { error: 'not_found' });
    if (id === 'read' && method === 'POST') { const { found, why } = await attend.read((await body(req)).text); return send(res, 200, found ? { accounts: attend.accounts.view(user.id), found: { platform: found.platform, label: found.label, title: found.title, start: found.start, end: found.end, code: found.code, password: !!found.password } } : { found: null, why }); }
    const v = attend.get(id, user);
    if (!what && method === 'GET') return send(res, 200, v.view(true));
    if (what && method === 'POST') return send(res, 200, await attend.act(v, what, await body(req)));
    return send(res, 404, { error: 'not_found' });
  } catch (e) { if (!e.status) throw e; return send(res, e.status, { error: e.code }); }
}
