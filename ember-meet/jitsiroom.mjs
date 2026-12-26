// ember-meet · a Jitsi meeting for Ember Hub (same shape as webroom.mjs). The only platform that gives one sound track per person, so the
// words belong to a name for certain: audio(Int16Array, name). It speaks lib-jitsi-meet of the meeting's own server (ember-jitsi/bridge.mjs).
import { EventEmitter } from 'node:events';
import { JitsiBrowserBridge } from '../ember-jitsi/bridge.mjs';
import { AdapterError } from './adapters/util.mjs';

const CODES = [[/membersOnly|lobby/i, 'lobby'], [/accessDenied|rejected|denied/i, 'denied'], [/passwordRequired/i, 'password_needed'], [/authenticationRequired|notAllowed/i, 'signin'], [/destroyed/i, 'ended'], [/kicked/i, 'removed'], [/ERR_|unreachable|net::/i, 'unreachable']];
const codeOf = (s, fallback) => CODES.find(([re]) => re.test(String(s)))?.[1] ?? fallback;

/** Is there a Jitsi server behind this address? Any https link to an unknown host may be somebody's own server. */
export async function isJitsi(link, fetchImpl = fetch) {
  try { const r = await fetchImpl(new URL('/config.js', link), { signal: AbortSignal.timeout(8000), redirect: 'error' }); return r.ok && /\bconfig\b[\s\S]{0,4000}?\bhosts\b/.test((await r.text()).slice(0, 200_000)); } catch { return false; }
}
export function createJitsiRoom({ meeting, name, lang = 'zh', log = () => {}, bridge = null }) {
  const room = new EventEmitter(), who = new Map(); room.facts = { chat: true, captions: false, audio: true, people: true, exact: true }; // id → name
  const origin = new URL(meeting.link).origin; let over = false, muted = false, abandoned = false;
  const b = bridge ?? new JitsiBrowserBridge({ url: origin, room: meeting.room, name, tapAudio: true, log });
  b.password = meeting.password; b.lobbyMs = 30 * 60_000;
  /** Two people may use the same name, or none: every person still needs a label of their own. */
  function label(raw) { const base = String(raw || '').trim() || (lang === 'en' ? 'Guest' : '访客'), taken = new Set(who.values()); let l = base, n = 2; if (!raw) l = `${base} 1`; while (taken.has(l)) l = `${base} ${n++}`; return l; }
  const tell = () => room.emit('presence', [...who.values()]);
  b.on('participant', (id, raw, hidden) => { if (hidden || who.has(id)) return; /* the server tells about people already there twice */ who.set(id, label(raw)); tell(); });
  b.on('name', (id, raw) => { if (!who.has(id) || !raw) return; const old = who.get(id); who.delete(id); const now = label(raw); who.set(id, now); if (now !== old) { room.emit('renamed', { from: old, to: now }); tell(); } });
  b.on('left', (id) => { if (who.delete(id)) tell(); });
  b.on('audio', (id, pcm) => { if (!over && !muted && who.has(id)) room.emit('audio', pcm, who.get(id)); });
  b.on('chat', (id, text) => room.emit('chat', { name: who.get(id) || '', text }));
  b.on('state', (s) => room.emit('state', s));
  b.on('disconnected', (why) => { log(`disconnected: ${String(why).slice(0, 80)}`); if (!over) { over = true; room.emit('gone', codeOf(why, 'lost')); } });
  return Object.assign(room, {
    async join() {
      room.emit('state', 'opening');
      try { await b.join(); if (abandoned) throw new Error('cancelled'); }
      catch (e) { over = true; await b.leave().catch(() => {}); throw new AdapterError(abandoned ? 'cancelled' : /timeout/i.test(e.message) ? 'join_timeout' : codeOf(e.message, 'page_changed'), e.message.split('\n')[0]); }
      room.emit('state', 'in-meeting'); tell();
    },
    quiet(on) { muted = on; },
    async say(text) { if (over) return false; try { await b.sendPublic(text); return true; } catch (e) { log(`chat: ${e.message}`); return false; } },
    async leave() { abandoned = true; over = true; await b.leave(); },
  });
}
