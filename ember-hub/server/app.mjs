// ember-hub · HTTP 服务:JSON API + 静态文件。只用 node:http。
// 信任模型:服务器只存公开身份 {id,name,encPub,sigPub};它持有每场会的私密 source(用于认领后重新封存)和 Ember 的签名身份;
// 它从不替用户解密。浏览器载入 /lib/seal/ 下的同一套库,自己用 IndexedDB 里的私钥打开封存纪要。
import http from 'node:http';
import path from 'node:path';
import { randomBytes, webcrypto } from 'node:crypto';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Store } from './store.mjs';
import { parseTranscriptFile as parseTranscript } from '../../ember/seal/transcript.mjs';
import { citedRefs } from './llm.mjs';
import * as seal from './seal-adapter.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(HERE, '..', 'web');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const tok = (n = 18) => randomBytes(n).toString('base64url');
const LOGIN_PREFIX = 'ember-hub-login:';
const MAX_BODY = 6 * 1024 * 1024;

export async function verifyLogin(sigPub, challenge, signatureB64u) {
  try {
    const key = await webcrypto.subtle.importKey('jwk', sigPub, { name: 'Ed25519' }, false, ['verify']);
    return await webcrypto.subtle.verify({ name: 'Ed25519' }, key, Buffer.from(String(signatureB64u), 'base64url'), new TextEncoder().encode(LOGIN_PREFIX + challenge));
  } catch { return false; }
}

const validPub = (p) => p && typeof p.id === 'string' && /^[\w-]{4,128}$/.test(p.id) && typeof p.name === 'string' && p.name.trim() && p.name.length <= 60
  && p.encPub?.kty === 'OKP' && p.sigPub?.kty === 'OKP' && !p.encPub.d && !p.sigPub.d;
const pubOf = (u) => u && { id: u.id, name: u.name, encPub: u.encPub, sigPub: u.sigPub };

// slowMs:每步之间人为停顿(只给测试截进度图用)
export async function createHub({ dataDir, llm, demo = false, log = () => {}, slowMs = 0 } = {}) {
  const store = new Store(dataDir);
  // Ember 自己的签名身份(封存纪要由它签名)
  let ember = store.read('ember-identity.json', null);
  if (!ember) ember = store.write('ember-identity.json', await seal.generateIdentity({ name: 'Ember' }));
  const challenges = new Map(); // challenge -> expiry
  const listeners = new Map(); // meetingId -> Set(res)
  const queues = new Map(); // meetingId -> Promise(串行重封)

  const serial = (id, fn) => { const p = (queues.get(id) || Promise.resolve()).then(fn, fn); queues.set(id, p.catch(() => {})); return p; };

  function emit(m) {
    for (const res of listeners.get(m.id) || []) res.write(`data: ${JSON.stringify(progressOf(m))}\n\n`);
  }
  const progressOf = (m) => ({ id: m.id, status: m.status, steps: m.steps, error: m.error || null });

  function roleOf(m, user) {
    if (!user) return { role: 'outsider' };
    const label = m.speakers.find((s) => s.claimedBy === user.id)?.label || null;
    const attendee = (m.attendees || []).includes(user.id);
    const organiser = m.ownerId === user.id;
    const role = organiser ? 'organiser' : label ? 'speaker' : attendee ? 'participant' : 'outsider';
    return { role, label, organiser };
  }
  const involved = (m, user) => roleOf(m, user).role !== 'outsider' || !!roleOf(m, user).label;

  function rosterOf(m) {
    const users = store.users;
    const roster = {};
    for (const s of m.speakers) roster[s.label] = s.claimedBy ? pubOf(users[s.claimedBy]) : null;
    for (const uid of m.attendees || []) roster[`attendee:${uid}`] = pubOf(users[uid]);
    return roster;
  }

  async function reseal(m) {
    const source = store.source(m.id);
    if (!source) throw new Error('missing source');
    const organiser = pubOf(store.users[m.ownerId]);
    const artefact = await seal.resealFor(source, rosterOf(m), { signer: ember, organiser });
    store.saveArtefact(m.id, artefact);
    m.sealedAt = new Date().toISOString();
    m.version = (m.version || 0) + 1;
    store.saveMeeting(m);
    return artefact;
  }

  async function processMeeting(m, lines, organiserLabel) {
    const step = (name, state) => { const s = m.steps.find((x) => x.name === name); if (s) s.state = state; store.saveMeeting(m); emit(m); };
    const pause = () => slowMs && new Promise((r) => setTimeout(r, slowMs));
    try {
      step('parse', 'done');
      step('dename', 'active');
      await pause();
      const onProgress = (p) => { if (p === 'minutes') { step('dename', 'done'); step('minutes', 'active'); } };
      const out = await seal.processTranscript({ lines, title: m.title, date: m.date, lang: m.lang === 'auto' ? null : m.lang, llm: llm.gate, organiserKey: organiserLabel || null, onProgress });
      step('dename', 'done'); step('minutes', 'active'); await pause();
      step('minutes', 'done'); step('seal', 'active'); await pause();
      const source = { ...out.source, meta: { ...(out.source.meta || {}), meetingId: m.id, title: m.title, date: m.date } };
      store.saveSource(m.id, source);
      await reseal(m);
      m.status = 'ready';
      m.error = null;
      store.removeTranscript(m.id); // only kept for crash recovery / retry
      step('seal', 'done');
      log(`meeting ${m.id} sealed (${m.speakers.length} speakers)`);
    } catch (e) {
      m.status = 'error';
      m.error = String(e?.message || e).slice(0, 300);
      for (const s of m.steps) if (s.state === 'active') s.state = 'error';
      store.saveMeeting(m); emit(m);
      log(`meeting ${m.id} failed: ${m.error}`);
    }
  }

  // re-run a meeting from its stored transcript (startup recovery / Retry); false when the transcript is gone
  function restart(m) {
    const t = store.transcript(m.id);
    if (!t?.lines?.length) return false;
    m.status = 'processing'; m.error = null;
    m.steps = ['parse', 'dename', 'minutes', 'seal'].map((name) => ({ name, state: 'pending' }));
    store.saveMeeting(m); emit(m);
    setImmediate(() => processMeeting(m, t.lines, t.organiserLabel || null));
    return true;
  }
  // startup: a meeting left in "processing" by a crash / restart is resumed, or marked failed (Retry in the UI)
  for (const id of store.meetingIds()) {
    const m = store.meeting(id);
    if (m?.status !== 'processing') continue;
    if (restart(m)) { log(`meeting ${m.id} resumed after restart`); continue; }
    m.status = 'error'; m.error = 'interrupted';
    for (const s of m.steps || []) if (s.state === 'active') s.state = 'error';
    store.saveMeeting(m);
    log(`meeting ${m.id} was interrupted and has no stored transcript: marked failed`);
  }

  function userFromReq(req) {
    const sid = /(?:^|;\s*)eh_sid=([\w-]+)/.exec(req.headers.cookie || '')?.[1];
    const s = sid && store.sessions[sid];
    return s ? store.users[s.userId] || null : null;
  }
  function startSession(res, user) {
    const sid = tok(24);
    store.sessions[sid] = { userId: user.id, at: Date.now() };
    store.saveSessions();
    res.setHeader('Set-Cookie', `eh_sid=${sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 90}`);
  }
  function takeChallenge(c) {
    const exp = challenges.get(c);
    challenges.delete(c);
    return exp && exp > Date.now();
  }

  const send = (res, code, obj, headers = {}) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }); res.end(JSON.stringify(obj)); };
  const fail = (res, code, error) => send(res, code, { error });
  async function body(req) {
    let size = 0; const chunks = [];
    for await (const c of req) { size += c.length; if (size > MAX_BODY) throw Object.assign(new Error('too_large'), { code: 413 }); chunks.push(c); }
    const raw = Buffer.concat(chunks).toString('utf8');
    if (!raw) return {};
    if (/json/.test(req.headers['content-type'] || '')) { try { return JSON.parse(raw); } catch { throw Object.assign(new Error('bad_json'), { code: 400 }); } }
    return { transcript: raw };
  }

  function meetingSummary(m, user) {
    const r = roleOf(m, user);
    return { id: m.id, title: m.title, date: m.date, lang: m.lang, status: m.status, role: r.role, label: r.label, organiser: !!r.organiser,
      speakers: m.speakers.length, claimed: m.speakers.filter((s) => s.claimedBy).length, createdAt: m.createdAt, shared: !!m.shareToken };
  }
  function meetingDetail(m, user, origin) {
    const d = { ...meetingSummary(m, user), steps: m.steps, error: m.error || null, version: m.version || 0, sealedAt: m.sealedAt || null };
    if (m.ownerId === user?.id) {
      const users = store.users;
      d.seatUrl = `${origin}/seat/${m.seatToken}`;
      d.shareUrl = m.shareToken ? `${origin}/p/${m.shareToken}` : null;
      d.claims = m.speakers.map((s) => ({ label: s.label, url: `${origin}/claim/${s.token}`, claimed: !!s.claimedBy, claimedName: s.claimedBy ? users[s.claimedBy]?.name : null, me: s.claimedBy === user.id }));
      d.attendees = (m.attendees || []).map((uid) => users[uid]?.name || '?');
    }
    return d;
  }

  async function claim(m, user, label, res) {
    if (m.status !== 'ready') return fail(res, 409, 'not_ready');
    return serial(m.id, async () => {
      if (label) {
        const s = m.speakers.find((x) => x.label === label);
        if (!s) return fail(res, 404, 'no_such_seat');
        if (s.claimedBy && s.claimedBy !== user.id) return fail(res, 409, 'already_claimed');
        const prev = m.speakers.find((x) => x.claimedBy === user.id && x !== s);
        if (prev) return fail(res, 409, 'you_have_a_seat');
        s.claimedBy = user.id; s.claimedAt = new Date().toISOString();
        m.attendees = (m.attendees || []).filter((u) => u !== user.id);
      } else if (!m.speakers.some((x) => x.claimedBy === user.id) && !(m.attendees ||= []).includes(user.id)) {
        m.attendees.push(user.id);
      }
      store.saveMeeting(m);
      await reseal(m);
      send(res, 200, { ok: true, meetingId: m.id, ...roleOf(m, user) });
    });
  }

  async function api(req, res, url, user) {
    const p = url.pathname, method = req.method;
    const origin = `http://${req.headers.host || 'localhost'}`;
    let mm;

    if (p === '/api/config' && method === 'GET') return send(res, 200, { demo, llm: llm.mode, ember: seal.publicIdentity(ember) });
    if (p === '/api/auth/challenge' && method === 'GET') {
      const c = tok(24); challenges.set(c, Date.now() + 5 * 60_000);
      if (challenges.size > 5000) for (const [k, v] of challenges) if (v < Date.now()) challenges.delete(k);
      return send(res, 200, { challenge: c, prefix: LOGIN_PREFIX });
    }
    if (p === '/api/auth/register' && method === 'POST') {
      const b = await body(req);
      const pub = b.identity && { id: b.identity.id, name: String(b.identity.name || '').trim(), encPub: b.identity.encPub, sigPub: b.identity.sigPub };
      if (!validPub(pub)) return fail(res, 400, 'bad_identity');
      if (!takeChallenge(b.challenge) || !(await verifyLogin(pub.sigPub, b.challenge, b.signature))) return fail(res, 401, 'bad_signature');
      const users = store.users;
      const existing = users[pub.id];
      if (existing && existing.sigPub.x !== pub.sigPub.x) return fail(res, 409, 'id_taken');
      users[pub.id] = { ...(existing || { createdAt: new Date().toISOString(), shares: [] }), ...pub };
      store.saveUsers();
      startSession(res, users[pub.id]);
      return send(res, 200, { user: pubOf(users[pub.id]) });
    }
    if (p === '/api/auth/login' && method === 'POST') {
      const b = await body(req);
      const u = store.users[b.id];
      if (!u) return fail(res, 404, 'unknown_user');
      if (!takeChallenge(b.challenge) || !(await verifyLogin(u.sigPub, b.challenge, b.signature))) return fail(res, 401, 'bad_signature');
      startSession(res, u);
      return send(res, 200, { user: pubOf(u) });
    }
    if (p === '/api/auth/logout' && method === 'POST') {
      const sid = /(?:^|;\s*)eh_sid=([\w-]+)/.exec(req.headers.cookie || '')?.[1];
      if (sid) { delete store.sessions[sid]; store.saveSessions(); }
      return send(res, 200, { ok: true }, { 'Set-Cookie': 'eh_sid=; Path=/; Max-Age=0' });
    }

    // 公开分享:不需要登录;登录者访问时记入他的书架
    if ((mm = /^\/api\/public\/([\w-]+)$/.exec(p)) && method === 'GET') {
      const mid = store.shares[mm[1]];
      const m = mid && store.meeting(mid);
      const a = m && store.artefact(m.id);
      if (!a || m.shareToken !== mm[1]) return fail(res, 404, 'not_found');
      if (user && !involved(m, user) && !(user.shares ||= []).includes(mm[1])) { user.shares.push(mm[1]); store.saveUsers(); }
      return send(res, 200, { token: mm[1], artefact: seal.publicOnly(a) });
    }
    // 认领链接预览:不需要登录(页面再引导创建身份)
    if ((mm = /^\/api\/claim\/([\w-]+)$/.exec(p))) {
      const found = findClaim(mm[1]);
      if (!found) return fail(res, 404, 'not_found');
      const { m, s } = found;
      if (method === 'GET') return send(res, 200, { meetingId: m.id, title: m.title, date: m.date, label: s.label, status: m.status, claimed: !!s.claimedBy, mine: !!user && s.claimedBy === user.id });
      if (method === 'POST') { if (!user) return fail(res, 401, 'login_required'); return claim(m, user, s.label, res); }
    }
    if ((mm = /^\/api\/seat\/([\w-]+)$/.exec(p))) {
      const m = store.meetingIds().map((id) => store.meeting(id)).find((x) => x?.seatToken === mm[1]);
      if (!m) return fail(res, 404, 'not_found');
      if (method === 'GET') return send(res, 200, { meetingId: m.id, title: m.title, date: m.date, status: m.status, seats: m.speakers.map((s) => ({ label: s.label, claimed: !!s.claimedBy, mine: !!user && s.claimedBy === user.id })), attendee: !!user && (m.attendees || []).includes(user.id) });
      if (method === 'POST') { if (!user) return fail(res, 401, 'login_required'); const b = await body(req); return claim(m, user, b.attendee ? null : String(b.label || ''), res); }
    }

    if (demo && p === '/api/demo/identities' && method === 'GET') return send(res, 200, { identities: demoIdentities().map((d) => ({ slug: d.slug, name: d.identity.name, role: d.role })) });
    if (demo && (mm = /^\/api\/demo\/identity\/([\w-]+)$/.exec(p)) && method === 'GET') {
      const d = demoIdentities().find((x) => x.slug === mm[1]);
      return d ? send(res, 200, { identity: d.identity, role: d.role }) : fail(res, 404, 'not_found');
    }

    if (!user) return fail(res, 401, 'login_required');
    if (p === '/api/me' && method === 'GET') return send(res, 200, { user: pubOf(user) });
    if (p === '/api/parse' && method === 'POST') {
      const b = await body(req);
      const r = parseTranscript(String(b.transcript || ''));
      return send(res, 200, { format: r.format, speakers: r.speakers.map((s) => ({ label: s, lines: r.lines.filter((l) => l.speaker === s).length })), lines: r.lines.length, preview: r.lines.slice(0, 6) });
    }
    if (p === '/api/meetings' && method === 'GET') {
      const meetings = store.meetingIds().map((id) => store.meeting(id)).filter((m) => m && involved(m, user)).map((m) => meetingSummary(m, user)).sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.createdAt).localeCompare(String(a.createdAt)));
      const publicShares = (user.shares || []).map((t) => { const m = store.meeting(store.shares[t] || ''); return m && m.shareToken === t && !involved(m, user) ? { token: t, title: m.title, date: m.date, role: 'outsider' } : null; }).filter(Boolean);
      return send(res, 200, { meetings, publicShares });
    }
    if (p === '/api/meetings/sample' && method === 'POST') { // first run: the demo transcript, the current user as organiser (the chair)
      const b = await body(req);
      const zh = b.lang === 'zh';
      const transcript = readFileSync(path.join(HERE, '..', '..', 'ember', 'seal', 'demo', zh ? 'kl-weekly.zh.txt' : 'kl-weekly.txt'), 'utf8');
      req._sample = { transcript, title: zh ? '知识实验室周会（演示）' : 'Knowledge Lab weekly (demo)', lang: zh ? 'zh' : 'en', myLabel: parseTranscript(transcript).speakers[0] };
    }
    if ((p === '/api/meetings' || p === '/api/meetings/sample') && method === 'POST') {
      const b = req._sample || await body(req);
      const parsed = parseTranscript(String(b.transcript || ''));
      if (!parsed.lines.length) return fail(res, 400, 'empty_transcript');
      const title = String(b.title || '').trim().slice(0, 120) || 'Untitled meeting';
      const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') ? b.date : new Date().toISOString().slice(0, 10);
      const lang = ['zh', 'en'].includes(b.lang) ? b.lang : 'auto';
      const me = parsed.speakers.includes(b.myLabel) ? b.myLabel : null;
      const m = {
        id: tok(9), title, date, lang, ownerId: user.id, status: 'processing', createdAt: new Date().toISOString(), seatToken: tok(), shareToken: null,
        speakers: parsed.speakers.map((label) => ({ label, token: tok(), claimedBy: label === me ? user.id : null })), attendees: [],
        steps: ['parse', 'dename', 'minutes', 'seal'].map((name) => ({ name, state: 'pending' })), format: parsed.format,
      };
      store.saveMeeting(m);
      const lines = parsed.lines.map(({ speaker, text, t }) => ({ speaker, text, t }));
      store.saveTranscript(m.id, { lines, organiserLabel: me });
      setImmediate(() => processMeeting(m, lines, me));
      return send(res, 201, meetingDetail(m, user, origin));
    }
    if ((mm = /^\/api\/meetings\/([\w-]+)(\/[\w/%.-]+)?$/.exec(p))) {
      const m = store.meeting(mm[1]);
      const sub = mm[2] || '';
      if (!m || !involved(m, user)) return fail(res, 404, 'not_found');
      const isOwner = m.ownerId === user.id;
      if (!sub && method === 'GET') return send(res, 200, meetingDetail(m, user, origin));
      if (sub === '/events' && method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        res.write(`data: ${JSON.stringify(progressOf(m))}\n\n`);
        if (!listeners.has(m.id)) listeners.set(m.id, new Set());
        listeners.get(m.id).add(res);
        req.on('close', () => listeners.get(m.id)?.delete(res));
        return;
      }
      if (sub === '/artefact' && method === 'GET') {
        const a = store.artefact(m.id);
        if (!a) return fail(res, 409, 'not_ready');
        const name = `${m.title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'minutes'}.ember.json`;
        return send(res, 200, a, url.searchParams.get('download') ? { 'Content-Disposition': `attachment; filename="minutes.ember.json"; filename*=UTF-8''${encodeURIComponent(name)}` } : {});
      }
      if (sub === '/public' && method === 'GET') {
        const a = store.artefact(m.id);
        if (!a) return fail(res, 409, 'not_ready');
        return send(res, 200, seal.publicOnly(a), url.searchParams.get('download') ? { 'Content-Disposition': 'attachment; filename="minutes.public.ember.json"' } : {});
      }
      if (sub === '/share' && isOwner) {
        if (method === 'POST') {
          if (m.status !== 'ready') return fail(res, 409, 'not_ready');
          if (!m.shareToken) { m.shareToken = tok(); store.shares[m.shareToken] = m.id; store.saveShares(); store.saveMeeting(m); }
          return send(res, 200, { token: m.shareToken, url: `${origin}/p/${m.shareToken}` });
        }
        if (method === 'DELETE') { if (m.shareToken) { delete store.shares[m.shareToken]; store.saveShares(); m.shareToken = null; store.saveMeeting(m); } return send(res, 200, { ok: true }); }
      }
      if (sub === '/retry' && method === 'POST' && isOwner) {
        if (m.status !== 'error') return fail(res, 409, 'not_failed');
        if (!restart(m)) return fail(res, 409, 'no_transcript');
        return send(res, 200, meetingDetail(m, user, origin));
      }
      if ((mm = /^\/speakers\/(.+)\/reset$/.exec(sub)) && method === 'POST' && isOwner) {
        return serial(m.id, async () => {
          const s = m.speakers.find((x) => encodeURIComponent(x.label) === mm[1] || x.label === decodeURIComponent(mm[1]));
          if (!s) return fail(res, 404, 'no_such_seat');
          s.claimedBy = null; s.token = tok(); store.saveMeeting(m);
          if (m.status === 'ready') await reseal(m);
          return send(res, 200, meetingDetail(m, user, origin));
        });
      }
      return fail(res, 404, 'not_found');
    }
    if (p === '/api/ask' && method === 'POST') {
      const b = await body(req);
      const question = String(b.question || '').trim().slice(0, 2000);
      if (!question) return fail(res, 400, 'empty_question');
      const context = (Array.isArray(b.context) ? b.context : []).slice(0, 50).map((c, i) => ({ ref: `M${i + 1}`, meetingId: String(c.meetingId || ''), title: String(c.title || '').slice(0, 200), date: String(c.date || '').slice(0, 20), text: String(c.text || '').slice(0, 30000) }));
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store' });
      const ac = new AbortController();
      req.on('close', () => { if (!res.writableEnded) ac.abort(); });
      const ev = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
      try {
        ev({ refs: context.map(({ ref, meetingId, title, date }) => ({ ref, meetingId, title, date })) });
        const answer = await llm.ask(question, context, (d) => ev({ delta: d }), ac.signal);
        const cited = citedRefs(answer, context);
        ev({ done: true, cited: cited.map((r) => context.find((c) => c.ref === r)).map(({ ref, meetingId, title, date }) => ({ ref, meetingId, title, date })) });
      } catch (e) { if (!ac.signal.aborted) ev({ error: String(e?.message || e).slice(0, 200) }); }
      return res.end();
    }
    return fail(res, 404, 'not_found');
  }

  function findClaim(token) {
    for (const id of store.meetingIds()) { const m = store.meeting(id); const s = m?.speakers.find((x) => x.token === token); if (s) return { m, s }; }
    return null;
  }
  const demoIdentities = () => store.read('demo/identities.json', { identities: [] }).identities || [];

  function serveStatic(req, res, url) {
    let file;
    if (url.pathname.startsWith('/lib/seal/')) {
      const name = url.pathname.slice('/lib/seal/'.length);
      if (!seal.BROWSER_MODULES.has(name)) return false;
      file = path.join(seal.SEAL_DIR, name);
    } else {
      const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
      if (rel && /^[\w./-]+$/.test(rel) && !rel.includes('..')) file = path.join(WEB, rel);
    }
    if (!file || !existsSync(file) || !statSync(file).isFile()) {
      if (path.extname(url.pathname)) return false;
      file = path.join(WEB, 'index.html'); // SPA 路由
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    res.end(readFileSync(file));
    return true;
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname.startsWith('/api/')) {
        // 跨站写请求一律拒绝(本地开发版的最低限度 CSRF 防护)
        const o = req.headers.origin;
        if (req.method !== 'GET' && o && new URL(o).host !== req.headers.host) return fail(res, 403, 'bad_origin');
        return await api(req, res, url, userFromReq(req));
      }
      if (req.method !== 'GET' || !serveStatic(req, res, url)) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); }
    } catch (e) {
      log(`error ${req.method} ${url.pathname}: ${e?.message}`);
      if (!res.headersSent) fail(res, e?.code === 413 ? 413 : e?.code === 400 ? 400 : 500, e?.message === 'too_large' || e?.message === 'bad_json' ? e.message : 'server_error');
      else res.end();
    }
  });

  return { server, store, ember, reseal, listen: (port = 4180, host = '127.0.0.1') => new Promise((r) => server.listen(port, host, () => r(server.address().port))), close: () => new Promise((r) => { for (const set of listeners.values()) for (const s of set) s.end(); server.closeAllConnections?.(); server.close(() => r()); }) };
}
