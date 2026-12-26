// ember-meet · a 飞书 / Lark meeting for Ember Hub, through the platform's own bot (same shape as webroom.mjs). The bot is an app the organiser makes
// in their own organisation; it is shown in the list of people. No browser and no sound: 飞书 sends what is said as text, with names and times.
// Contract (open.feishu.cn, 智能体入会使用指南, 2026-10-30):
//   POST /open-apis/auth/v3/tenant_access_token/internal {app_id, app_secret}      POST /open-apis/vc/v1/bots/join {join_type:1, join_identify:{meeting_no}, password?}
//   GET  /open-apis/vc/v1/bots/events?meeting_id&page_token|start_time&page_size   POST /open-apis/vc/v1/bots/message {meeting_id, msg_type:'text', content}
//   POST /open-apis/vc/v1/bots/leave {meeting_id}
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { AdapterError, sleep } from './adapters/util.mjs';

export const BASES = Object.freeze({ feishu: 'https://open.feishu.cn', lark: 'https://open.larksuite.com' });
// what the platform's answer means for the person who wants the minutes; the texts are in ember-hub/web/attend-strings.js
const CODES = { 10003: 'lark_app', 10014: 'lark_app', 10012: 'lark_app', 99991672: 'lark_scope', 99991679: 'lark_scope', 121003: 'lark_permission', 121004: 'not_started', 121005: 'not_found', 121006: 'full', 121007: 'lark_busy', 121008: 'locked', 121009: 'password_needed', 121010: 'bad_password', 121011: 'bad_password', 121012: 'lark_slow', 121013: 'denied', 121014: 'not_started', 121015: 'lark_policy', 121016: 'lark_agents_off', 20017: 'lark_not_open', 120002: 'lark_agents_off', 120003: 'gone', 120004: 'gone' };
const ms = (x) => { const n = Number(x); return Number.isFinite(n) && n > 0 ? (n < 1e12 ? n * 1000 : n) : null; };

/** One app at one platform. secret never appears in an error. */
export function larkClient({ appId, appSecret, base = BASES.feishu, fetchImpl = fetch }) {
  let token = null, until = 0, skew = 0;
  async function raw(method, path, body, auth) {
    let r, j; try { r = await fetchImpl(base + path, { method, headers: { 'Content-Type': 'application/json; charset=utf-8', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15_000) }); j = await r.json(); } catch { throw new AdapterError('unreachable', '飞书 did not answer'); }
    const d = Date.parse(r.headers.get?.('date') || ''); if (d) skew = d - Date.now();
    if (j?.code) throw Object.assign(new AdapterError(CODES[j.code] || 'lark_other', `飞书 ${j.code}`), { lark: j.code });
    return j;
  }
  async function auth() { if (!token || Date.now() > until) { const j = await raw('POST', '/open-apis/auth/v3/tenant_access_token/internal', { app_id: appId, app_secret: appSecret }); token = j.tenant_access_token; until = Date.now() + Math.max(60, (j.expire || 7200) - 300) * 1000; } return token; }
  return { get skew() { return skew; }, /** Are the two values right? */ check: auth, call: async (method, path, body) => (await raw(method, path, body, await auth())).data || {} };
}

export function createLarkRoom({ meeting, client, log = () => {}, pollMs = 3000, retryMs = 30_000, waitMs = 30 * 60_000 }) {
  const room = new EventEmitter(); room.facts = { chat: true, captions: true, audio: false, people: true, exact: true, platformWords: true };
  let id = null, me = null, timer = null, over = false, abandoned = false, busy = false, page = null, since = 0, quietFrom = null, fails = 0;
  const seen = new Set(), sentences = new Map(), names = new Map(), here = new Map(), quiet = []; // quiet: stretches off the record, in the platform's clock
  const now = () => Date.now() + client.skew, once = (k) => (seen.has(k) ? false : (seen.add(k), true));
  /** Everybody needs a label of their own, also two people with the same name. */
  function nameOf(u) { const key = u?.id || u?.user_name || '?'; if (!names.has(key)) { const base = String(u?.user_name || '').trim() || '访客', taken = new Set(names.values()); let l = base, n = 2; while (taken.has(l)) l = `${base} ${n++}`; names.set(key, l); } return names.get(key); }
  const isMe = (u) => !!u && !!me && u.id === me, tell = (at) => room.emit('presence', [...here.values()], at ? at - client.skew : null);
  const off = (a, b) => quiet.some(([x, y]) => a < (y ?? Infinity) && b > x);
  function finish(why) { if (over) return; flush(true); over = true; clearInterval(timer); room.emit('gone', why); }
  /** A sentence may be sent again while it grows: it counts when it has not changed for one round. */
  function flush(all = false) {
    for (const [k, s] of sentences) if (!s.done && (all || s.round < round)) { s.done = true; if (!off(s.from, s.to)) room.emit('said', { name: s.name, text: s.text, at: s.from - client.skew, to: s.to - client.skew }); s.text = ''; void k; }
  }
  let round = 0;
  function take(e) {
    const p = e.payload || {}, kind = p.activity_event_type, at = Date.parse(e.event_time) || now(); since = Math.max(since, at);
    for (const x of p.participant_joined_items || []) { const t = ms(x.join_time) || at, k = x.participant?.id; if (isMe(x.participant) || !once(`j${k}${t}`)) continue; here.set(k, nameOf(x.participant)); tell(t); }
    for (const x of p.participant_left_items || []) { const t = ms(x.leave_time) || at, k = x.participant?.id; if (!once(`l${k}${t}`)) continue; if (isMe(x.participant)) return finish('removed'); if (here.delete(k)) tell(t); }
    for (const x of p.transcript_received_items || []) {
      const k = x.sentence_id || `${x.speaker?.id}${x.start_time_ms}`, from = ms(x.start_time_ms) || at, to = ms(x.end_time_ms) || from, text = String(x.text || '').trim(), old = sentences.get(k); if (!text || old?.done || isMe(x.speaker)) continue;
      if (!here.has(x.speaker?.id)) { here.set(x.speaker?.id, nameOf(x.speaker)); tell(from); } // somebody who was there before Ember
      if (!old || old.text !== text) sentences.set(k, { name: nameOf(x.speaker), text, from, to, round });
    }
    for (const x of p.chat_received_items || []) { if (isMe(x.operator) || !once(`c${x.message_id}`)) continue; if ((ms(x.send_time) || at) < joinedAt) continue; let text = x.content; try { text = JSON.parse(text).text ?? text; } catch { /* plain */ } room.emit('chat', { name: nameOf(x.operator), text: String(text) }); }
    if (kind === 'meeting_ended' || ms(p.meeting?.end_time)) return finish('ended');
  }
  let joinedAt = 0;
  async function look() {
    if (busy || over) return; busy = true; round++;
    try {
      for (let more = true, n = 0; more && n < 30 && !over; n++) {
        const q = new URLSearchParams({ meeting_id: id, page_size: '100' }); if (page) q.set('page_token', page); else if (since) q.set('start_time', String(Math.floor(since / 1000) - 60)); // no token on the last page: ask again from a minute back, repeats are recognised
        const d = await client.call('GET', `/open-apis/vc/v1/bots/events?${q}`);
        for (const e of d.events || []) if (!over && (once(`e${e.event_id}`) || e.payload?.transcript_received_items)) take(e);
        more = !!d.has_more; page = d.page_token || null;
      }
      fails = 0; if (!over) flush();
    } catch (e) {
      if (e.code === 'gone') return finish(here.size ? 'removed' : 'ended');
      if (e.code === 'lark_agents_off') { if (!room.warned) { room.warned = true; room.emit('state', 'agents-off'); } } else if (++fails >= 40) return finish('lost'); // two minutes
      log(`events: ${e.message}`);
    } finally { busy = false; }
  }
  return Object.assign(room, {
    look,
    async join() {
      room.emit('state', 'opening'); const start = Date.now();
      for (;;) {
        if (abandoned) throw new AdapterError('cancelled', 'cancelled');
        try { const d = await client.call('POST', '/open-apis/vc/v1/bots/join', { join_type: 1, join_identify: { meeting_no: meeting.code }, ...(meeting.password ? { password: meeting.password } : {}) }); id = d.meeting?.id; me = d.join_user?.id || null; room.topic = d.meeting?.topic || null; break; }
        catch (e) { if (e.code !== 'not_started' || Date.now() - start > waitMs) throw e; room.emit('state', 'not-started'); for (let t = 0; t < retryMs && !abandoned; t += 500) await sleep(Math.min(500, retryMs)); }
      }
      if (!id) throw new AdapterError('lark_other', '飞书 returned no meeting'); if (abandoned) { await this.leave(); throw new AdapterError('cancelled', 'cancelled'); }
      joinedAt = now() - 2000; room.emit('state', 'in-meeting'); timer = setInterval(look, pollMs); void look();
    },
    quiet(on) { if (on) { flush(); quietFrom = [now(), null]; quiet.push(quietFrom); } else if (quietFrom) { quietFrom[1] = now(); quietFrom = null; } },
    async say(text) { if (over || !id) return false; try { await client.call('POST', '/open-apis/vc/v1/bots/message', { meeting_id: id, msg_type: 'text', content: String(text), uuid: randomUUID() }); return true; } catch (e) { log(`chat: ${e.message}`); if (e.code === 'lark_scope') room.facts.chat = false; return false; } },
    async leave() { abandoned = true; if (!over && id) { await look().catch(() => {}); flush(true); } const was = over; over = true; clearInterval(timer); if (id && !was) await client.call('POST', '/open-apis/vc/v1/bots/leave', { meeting_id: id }).catch((e) => log(`leave: ${e.message}`)); },
  });
}
