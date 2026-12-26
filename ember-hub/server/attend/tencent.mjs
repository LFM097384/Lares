// ember-hub/attend · 腾讯会议 through the user's own account: the official personal token (meeting.tencent.com/ai-skill.html, "腾讯会议 MCP").
// Read only: the four tools named in READ are the only ones this file can call, although the token could also schedule and cancel meetings.
// The token goes to mcp.meeting.tencent.com and nowhere else, never into a log, a message or a prompt.
const URL_ = 'https://mcp.meeting.tencent.com/mcp/wemeet-open/v1';
export const READ = Object.freeze(['get_records_list', 'get_transcripts_details', 'get_meeting_participants', 'get_meeting']);
const err = (code, status = 502) => Object.assign(new Error(code), { code, status });
const iso = (d) => { const x = new Date(+d + 8 * 3600_000).toISOString(); return `${x.slice(0, 19)}+08:00`; };

/** Tencent writes names as base64 in some answers and plainly in others. */
export function plainName(s) {
  const t = String(s ?? '').trim(); if (t.length < 4 || t.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(t)) return t;
  try { const u = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(t, 'base64')); return u && !/[\u0000-\u001f\u007f]/.test(u) && (/[^\u0000-\u007f]/.test(u) || t.endsWith('=')) && Buffer.from(u).toString('base64') === t ? u : t; } catch { return t; }
}
/** Seconds, milliseconds or a written time → milliseconds. */
export const when = (x) => { if (x == null || x === '') return null; const n = Number(x); if (Number.isFinite(n)) return n > 0 ? (n < 1e11 ? n * 1000 : n) : null; const d = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(x) ? x : `${String(x).replace(' ', 'T')}+08:00`); return Number.isNaN(d) ? null : d; };
/** The first value under one of these keys, wherever it is in the answer. */
export function dig(o, keys, depth = 6) { if (!o || typeof o !== 'object' || depth < 0) return undefined; for (const k of keys) if (o[k] !== undefined) return o[k]; for (const v of Object.values(o)) { const r = dig(v, keys, depth - 1); if (r !== undefined) return r; } return undefined; }

/** `version`: a header their own Python client sends. It is left out at first, and sent only when the server does not answer without it. */
export function tencentClient({ token, fetchImpl = fetch, version = '1.0.10' }) {
  let withVersion = false;
  async function call(name, args) {
    if (!READ.includes(name)) throw err('not_allowed', 500);
    try { return await once(name, args); } catch (e) { if (withVersion || !['tm_error', 'tm_format'].includes(e.code)) throw e; withVersion = true; return once(name, args); }
  }
  async function once(name, args) {
    let r, text; try { r = await fetchImpl(URL_, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'X-Tencent-Meeting-Token': token, ...(withVersion ? { 'X-Skill-Version': version } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { ...args, _client_info: { os: process.platform, agent: 'ember-hub', model: 'none' } } } }), signal: AbortSignal.timeout(30_000), redirect: 'error' }); text = await r.text(); } catch { throw err('tm_unreachable'); }
    if (r.status === 401 || r.status === 403) throw err('tm_token', 400);
    if (!r.ok) throw err('tm_error');
    let j; try { j = JSON.parse(/^(?:event:|data:|:)/m.test(text) && !text.startsWith('{') ? text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).join('') : text); } catch { throw err('tm_error'); }
    const res = j.result || {}, wrong = j.error || res.error, said = (res.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    const bad = wrong ? String(wrong.message || '') : res.isError ? said : '';
    if (bad || wrong) throw err(/鉴权|[Tt]oken|未授权/.test(bad) ? 'tm_token' : /次数|频|limit/i.test(bad) ? 'tm_limit' : /权限|permission/i.test(bad) ? 'tm_rights' : 'tm_error', 400);
    if (res.structuredContent) return res.structuredContent;
    try { return JSON.parse(said); } catch { const m = /[[{][\s\S]*[\]}]/.exec(said); if (m) try { return JSON.parse(m[0]); } catch { /* not data */ } throw err('tm_format'); }
  }
  return {
    /** Recorded meetings of the last `days` days, newest first: [{id, sub, code, title, start, files:[{id, start, end}], ready}] */
    async recent(days = 30) {
      const end = new Date(), start = new Date(+end - Math.min(30, days) * 86_400_000), out = new Map();
      for (let page = 1; page <= 10; page++) {
        const d = await call('get_records_list', { start_time: iso(start), end_time: iso(end), page_number: page, page_size: 20 }), list = dig(d, ['record_meetings']) || [];
        for (const m of list) {
          const key = `${m.meeting_id}/${m.sub_meeting_id || ''}`, files = (m.record_files || []).map((f) => ({ id: String(f.record_file_id), start: when(f.record_start_time), end: when(f.record_end_time) })), at = when(m.media_start_time) ?? files[0]?.start ?? null, had = out.get(key);
          if (had) had.files.push(...files); else out.set(key, { id: String(m.meeting_id), sub: m.sub_meeting_id ? String(m.sub_meeting_id) : null, code: m.meeting_code ? String(m.meeting_code) : null, title: String(m.subject || '').trim(), start: at, files, ready: files.length > 0 && (m.state === undefined || Number(m.state) === 3) });
        }
        if (!list.length || page >= (Number(dig(d, ['total_page'])) || 1)) break;
      }
      return [...out.values()].sort((a, b) => (b.start || 0) - (a.start || 0));
    },
    /** What was said in one file → [{name, from, to, text}], milliseconds from the start of the file. */
    async words(fileId) {
      const out = [], seen = new Set(); let pid = null;
      for (let n = 0; n < 400; n++) {
        const d = await call('get_transcripts_details', { record_file_id: fileId, ...(pid === null ? {} : { pid: String(pid), limit: '100' }) }), list = dig(d, ['paragraphs']) || []; let fresh = 0;
        for (const p of list) {
          const k = String(p.pid ?? `${p.start_time}`); if (seen.has(k)) continue; seen.add(k); fresh++; pid = p.pid ?? pid;
          const s = p.speaker_info || p.speaker || {}, name = plainName(typeof s === 'string' ? s : s.username ?? s.user_name ?? s.nick_name ?? s.name ?? p.speaker_name ?? ''), text = p.text ?? (p.sentences || []).map((x) => x.text ?? (x.words || []).map((w) => w.text).join('')).join('');
          if (String(text).trim()) out.push({ name, from: Number(p.start_time) || 0, to: Number(p.end_time) || Number(p.start_time) || 0, text: String(text).trim() });
        }
        if (!dig(d, ['has_more', 'more']) || !fresh || pid === null) break;
      }
      return out.sort((a, b) => a.from - b.from);
    },
    /** Who was there: [{name, in:[[from, to]]}], milliseconds since 1970; to = null while still there. */
    async people(meetingId, sub) {
      const by = new Map();
      for (let pos = 0, n = 0; n < 60; n++) {
        const d = await call('get_meeting_participants', { meeting_id: meetingId, ...(sub ? { sub_meeting_id: sub } : {}), size: 100, pos }), list = dig(d, ['participants']) || [];
        for (const p of list) { const name = plainName(p.user_name ?? p.nick_name ?? p.name), a = when(p.join_time), b = when(p.left_time ?? p.leave_time); if (!name) continue; if (!by.has(name)) by.set(name, []); if (a) by.get(name).push([a, b]); }
        const next = Number(dig(d, ['next_pos'])); if (!dig(d, ['has_remaining']) || !(next > pos)) break; pos = next;
      }
      return [...by].map(([name, l]) => ({ name, in: join(l) }));
    },
  };
}
/** Somebody with two devices, or in and out: overlapping stretches become one. */
function join(l) { const out = []; for (const [a, b] of l.sort((x, y) => x[0] - y[0])) { const p = out.at(-1); if (p && (p[1] === null || a <= p[1] + 1000)) { if (p[1] !== null) p[1] = b === null ? null : Math.max(p[1], b); } else out.push([a, b]); } return out; }
