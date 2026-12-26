// ember-meet · one web meeting for Ember Hub: joins as a visible guest and tells what happens there. The counterpart for Jitsi is jitsiroom.mjs;
// both have the same shape, so the Hub does not know which platform it is in.
//   join() → resolves inside the meeting, rejects with { code }       leave()       say(text) → true when it went out
//   quiet(on)   on: captions are thrown away unread; off: only what is said from then on counts
//   events: state(s) · presence([names]) · said({name, text}) · chat({name, text}) · audio(Int16Array 16 kHz) · speaking([names]) · gone(why)
//   facts:  { chat, captions, audio, people }  what this meeting offers, known after join()
import { EventEmitter } from 'node:events';
import { openPage, listenToTab } from './browser.mjs';
import { adapterByName } from './adapters/index.mjs';
import { webAdapter, TENCENT, LARK, DINGTALK, ZOOM, MEET } from './adapters/web.mjs';
import { AdapterError, sleep, waitVisible, firstVisible } from './adapters/util.mjs';
import { CaptionTracker, normalizeName } from './captions.mjs';
import { ChatTracker } from './chat.mjs';
import { createDumper } from './dump.mjs';

const WEB = { tencent: webAdapter(TENCENT), lark: webAdapter(LARK), dingtalk: webAdapter(DINGTALK), zoom: webAdapter(ZOOM), 'google-meet': webAdapter(MEET) };
export const adapterFor = (platform) => WEB[platform] ?? (platform === 'teams' ? adapterByName('teams') : null);
const LATE = 3000; // captions trail the speech: this long after "go on" they can still hold words from the pause

/**
 * 腾讯会议: the invitation page offers the browser only for some meetings. When it does not, that is the answer.
 * `voov` (the live test only): also ask VooV's own page for joining by number, whose server decides whether guests may come in.
 */
async function tencentAddress(page, m, { voov, log }) {
  const own = /(?:^|\.)voovmeeting\.com$/.test(new URL(m.link || 'https://meeting.tencent.com').hostname);
  let code = m.code;
  if (m.link) {
    await page.goto(m.link, { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch((e) => { throw new AdapterError('unreachable', e.message.split('\n')[0]); });
    if (await waitVisible(page, TENCENT.launcher, 12_000)) { log('tencent: the invitation page offers the browser'); return page.url(); }
    code ??= (await page.evaluate(() => /(\d{3}[ -]\d{3}[ -]\d{3,5})/.exec(document.body?.innerText || '')?.[1] || null).catch(() => null))?.replace(/\D/g, '') || null;
    if (/会议不存在|不存在或已|does not exist/i.test(await page.evaluate(() => document.body?.innerText || '').catch(() => ''))) throw new AdapterError('not_found', 'no such meeting');
    log(`tencent: no way in from the browser on the invitation page (number ${code ? 'known' : 'unknown'})`);
  }
  if (!(own || voov) || !code) throw new AdapterError('no_web', 'this meeting cannot be joined from a browser');
  return `https://voovmeeting.com/r/${code}`;
}

export function createWebRoom({ meeting, name, lang = 'zh', log = () => {}, dumpDir = null, page = null, adapter = adapterFor(meeting.platform), pollMs = 700, tracker = {}, joinOpts = {}, voov = false, sound = true, late = LATE }) {
  if (!adapter) throw new AdapterError('unsupported', `no way into ${meeting.platform}`);
  const room = new EventEmitter(), facts = room.facts = { chat: false, captions: false, audio: false, people: false };
  const ct = new CaptionTracker({ ignoreSpeakers: [name], ...tracker, onFinal: (u) => room.emit('said', { name: u.speaker, text: u.text }) }), chats = new ChatTracker({ selfName: name });
  let session = null, timer = null, busy = false, over = false, muted = false, mutedUntil = 0, n = 0, unknown = 0, line = Promise.resolve(), abandoned = false;
  const dumper = dumpDir ? createDumper({ dir: dumpDir, getPage: () => session?.page ?? null, captionWrapper: adapter.selectors?.CAPTION?.wrapper ?? null, log }) : null;
  const self = normalizeName(name).toLowerCase(), people = (l) => [...new Set(l.map((x) => normalizeName(x).replace(/\s*[（(](?:我|me|you|你|您|主持人|host|联席主持人|co-?host)[^)）]*[)）]\s*$/i, '')).filter((x) => x && x.toLowerCase() !== self))];
  function finish(why) { if (over) return; over = true; clearInterval(timer); if (!muted) ct.flush(Date.now()); room.emit('gone', why); }

  async function readPeople() {
    if (adapter.peekPeople) return adapter.peekPeople(session.page, { chat: facts.chat }); // the list and the chat share one place (Teams)
    return adapter.participants(session.page);
  }
  async function look() {
    if (busy || over || !session) return; busy = true;
    try {
      const p = session.page, now = Date.now(); n++;
      const caps = await adapter.readCaptions(p); if (over) return;
      if (caps.present) { facts.captions = true; if (muted || now < mutedUntil) ct.forget(caps.items, now); else ct.update(caps.items, now); }
      if (facts.chat) { const c = await adapter.readChat(p); if (c.present) for (const m of chats.update(c.items, now, { anybody: true })) room.emit('chat', { name: m.author, text: m.text }); }
      if (adapter.speaking) { const s = people(await adapter.speaking(p)); room.emit('speaking', s); }
      if (n % (adapter.peekPeople ? 20 : 3) === 1) { const l = people(await readPeople()); if (l.length || facts.people) { facts.people = true; room.emit('presence', l); } }
      if (n % 4 === 0) {
        const st = await adapter.inMeeting(p); // read twice: a page that redraws is not a meeting that ended
        if (st === 'ended' || st === 'removed') { await sleep(300); const again = await adapter.inMeeting(p); if (again !== 'in') { if (again === 'ended' && adapter.name === 'teams' && await firstVisible(p, adapter.selectors.REMOVED_TEXT ?? [])) finish('removed'); else finish(again === 'unknown' ? st : again); return; } }
        if (st === 'unknown') { unknown ||= now; if (now - unknown > 60_000) finish('lost'); } else unknown = 0;
      }
    } catch (e) { if (/closed/i.test(e.message)) finish('closed'); else { log(`look: ${e.message.split('\n')[0]}`); void dumper?.failure('poll-error'); } } finally { busy = false; }
  }

  return Object.assign(room, {
    get page() { return session?.page ?? null; },
    async join() {
      room.emit('state', 'opening');
      session = page ? { page, close: async () => {} } : await openPage({ lang });
      session.page.on('close', () => finish('closed'));
      dumper?.start();
      try {
        const url = meeting.platform === 'tencent' && !page ? await tencentAddress(session.page, meeting, { voov, log }) : meeting.link;
        await adapter.join(session.page, { url, displayName: name, password: meeting.password, code: meeting.code, log, onState: (s) => room.emit('state', s), cancelled: () => abandoned, ...joinOpts });
        if (abandoned) throw new AdapterError('cancelled', 'cancelled');
      } catch (e) {
        await dumper?.failure(`join-${e.code || 'error'}`); over = true; clearInterval(timer); await dumper?.stop(); await session.close();
        throw e.code ? e : new AdapterError(abandoned ? 'cancelled' : 'page_changed', e.message.split('\n')[0]);
      }
      const p = session.page;
      if (sound) { const r = await listenToTab(p, (pcm) => { if (!over && !muted) room.emit('audio', pcm); }, () => { facts.audio = false; room.emit('state', 'sound-lost'); }); facts.audio = r === 'ok'; if (r !== 'ok') { log(`sound: ${r}`); void dumper?.failure('no-sound'); } }
      facts.captions = await adapter.enableCaptions(p, { log }).catch(() => false);
      if (facts.captions && adapter.setCaptionLanguage) await adapter.setCaptionLanguage(p, { lang: lang === 'en' ? 'en-US' : 'zh-CN', log }).catch(() => {});
      if (adapter.openPeople) await adapter.openPeople(p).catch(() => {});
      facts.chat = adapter.chatless ? false : await adapter.openChat(p, { log }).catch(() => false);
      if (facts.chat) chats.baseline((await adapter.readChat(p)).items); else if (!adapter.chatless) void dumper?.failure('no-chat');
      timer = setInterval(look, pollMs); void look();
    },
    look,
    quiet(on) { if (on && !muted) ct.flush(Date.now()); muted = on; if (!on) mutedUntil = Date.now() + late; },
    say(text) {
      const job = line.then(async () => {
        if (over || !facts.chat) return false; chats.noteSent(text, Date.now());
        try { await adapter.sendChat(session.page, text); return true; } catch (e) { log(`chat: ${e.message}`); void dumper?.failure('chat-send'); return false; }
      });
      line = job.catch(() => {}); return job;
    },
    async leave() {
      abandoned = true; if (!session) return;
      const was = over; over = true; clearInterval(timer); if (!was && !muted) ct.flush(Date.now());
      await dumper?.stop(); await Promise.race([line, sleep(3000)]);
      await Promise.race([adapter.leave(session.page).catch(() => {}), sleep(5000)]); await sleep(300); await session.close();
    },
  });
}
