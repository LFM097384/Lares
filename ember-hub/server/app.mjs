// ember-hub · HTTP 服务:JSON API + 静态文件。只用 node:http。
// 信任模型:服务器只存公开身份 {id,name,encPub,sigPub} 和 Ember 的签名身份。两种会议流程(m.flow):
//   'links'  处理完进入 review:私密 source 加密给组织者(meetings/<id>.draft.json),明文不落盘;组织者审阅后 POST /publish,每人一条链接
//   'legacy' 旧流程(没有 flow 字段的会议也算):明文 source 留在盘上,认领座位后重新封存。只为以前的会议保留,新会议缺省走 links
// 它从不替用户解密。浏览器载入 /lib/seal/ 下的同一套库,自己用 IndexedDB 里的私钥打开封存纪要。
import http from 'node:http';
import path from 'node:path';
import { randomBytes, webcrypto } from 'node:crypto';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Store } from './store.mjs';
import { parseTranscriptFile } from '../../ember/seal/transcript.mjs';
import { citedRefs, citedBlocks } from './llm.mjs';
import * as seal from './seal-adapter.mjs';
import { Recordings, recordingRoutes } from './record/recordings.mjs';
import { makeEngine } from './record/engine.mjs';
import { openAttend, attendRoutes } from './attend/index.mjs';
import { HEADERS, routeOf, priceOf } from './public.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(HERE, '..', 'web');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
const tok = (n = 18) => randomBytes(n).toString('base64url');
const LOGIN_PREFIX = 'ember-hub-login:';
const MAX_BODY = 6 * 1024 * 1024;
const MAX_PUBLISH = 24 * 1024 * 1024; // a source is larger than the transcript it came from
// long runs of blanks make the name patterns of the parser quadratic or worse (8000 blanks in 24 lines: 75 s); three mean the same as three thousand
const parseTranscript = (text) => parseTranscriptFile(String(text).replace(/[^\S\n]{4,}/g, '   '));
const tag = (id) => String(id).slice(0, 6); // the log names a meeting by the start of its id: the whole id opens the public layer
const isLinks = (m) => m.flow === 'links';
/** The digest that ties a published source to the one Ember produced. The source carries a random salt, so it cannot be guessed. */
const sourceDigest = async (source) => seal.b64u(await seal.sha256(seal.utf8(seal.canonical(source))));
// what may be stored / logged about a failure: never text from a model or the transcript (JSON.parse errors quote their input)
export function safeError(e) {
  const s = String(e?.message || '');
  return /LLM HTTP \d+/.exec(s)?.[0] || (/LLM network error/.test(s) ? 'LLM network error' : /JSON/i.test(s) ? 'LLM returned invalid JSON' : /could not delete a plaintext file/.exec(s)?.[0] || 'processing_failed');
}

/** The steps of the progress list, in order. The names follow what the pipeline really does; see stageOf(). */
export const STEPS = ['names', 'write', 'check', 'privacy', 'recheck', 'seal'];
const STEPS_OF = { minutes: ['names', 'privacy', 'recheck', 'seal'] }; // minutes that exist already are not written again
/**
 * Which step a model call belongs to, told from the opening words of its system prompt (ember/seal/minutes.mjs,
 * from-transcript.mjs, ember/core/gate) or, where the transcript comes first, of the task after it. The pipeline itself reports only its start and end; a prompt nobody recognises
 * changes nothing on the screen. test/progress.test.mjs fails when the prompts and these patterns drift apart.
 */
export const stageOf = (system) => (/^You write the minutes of a meeting/.test(system) ? 'write'
  : /^You (?:check that the minutes of a meeting are complete|are the strictest reader of the minutes|get the numbered transcript LINES of a meeting)/.test(system) ? 'check'
    : /^You (?:are a red-team re-identification analyst|prepare sealed meeting minutes|prepare minutes that another AI wrote)/.test(system) ? 'privacy'
      : /^You (?:audit meeting minutes|are the last reader before minutes)/.test(system) ? 'recheck' : null);
const taskOf = (messages) => stageOf(String(messages?.[0]?.content ?? '')) || stageOf(String(messages?.at(-1)?.content ?? '').split('\n=== YOUR TASK ===\n')[1] || '');
const watched = (gate, onStage) => gate && { ...gate, chat: (messages, opts) => { const s = taskOf(messages); if (s) onStage(s); return gate.chat(messages, opts); } };

const tally = (items) => ({ decisions: items.filter((x) => x.kind === 'decision').length, todos: items.filter((x) => x.kind === 'todo').length });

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
export async function createHub({ dataDir, llm, demo = false, log = () => {}, slowMs = 0, defaultFlow = 'links', pub = null, plainDir, engine = null, keys = null, attendOpts = {} } = {}) { // keys: makeKeyStore() (llm.mjs), only on the user's own computer; // pub:公开模式(server/public.mjs);本地是 null
  const store = new Store(dataDir, { plainDir });
  if (pub) { keys = null; pub.attach(store); demo = false; defaultFlow = 'links'; }
  else engine ||= makeEngine({ dir: process.env.EMBER_HUB_SPEECH || path.join(dataDir, 'speech'), log }); // recording: only on the user's own computer
  const COOKIE = pub ? '__Host-eh_sid' : 'eh_sid', sidOf = (req) => new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`).exec(req.headers.cookie || '')?.[1];
  const SESSION_MS = 90 * 86_400_000, expiresAt = (m) => (pub ? new Date(Date.parse(m.createdAt) + pub.limits.days * 86_400_000).toISOString() : null);
  const expired = (m) => !!pub && Date.parse(expiresAt(m)) <= Date.now();
  const here = (m) => !!store.meeting(m.id); // a request that waited behind a delete must not bring the meeting back
  // Ember 自己的签名身份(封存纪要由它签名)
  let ember = store.read('ember-identity.json', null);
  if (!ember) ember = store.write('ember-identity.json', await seal.generateIdentity({ name: 'Ember' }));
  const challenges = new Map(); // challenge -> expiry
  const listeners = new Map(); // meetingId -> Set(res)
  const peeks = new Map(); // meetingId -> what the organiser has seen so far of minutes in the making. Memory only: gone when the work ends
  const queues = new Map(); // meetingId -> Promise(串行重封)

  const serial = (id, fn) => { const p = (queues.get(id) || Promise.resolve()).then(fn, fn); queues.set(id, p.catch(() => {})); return p; };

  function emit(m) {
    for (const res of listeners.get(m.id) || []) res.write(`data: ${JSON.stringify(progressOf(m))}\n\n`);
  }
  const progressOf = (m) => ({ id: m.id, status: m.status, steps: m.steps, error: m.error || null });

  /** Masked intermediate results, for the organiser's own pages only. Never stored, never logged (what is said in them is in the draft). */
  function peek(m, e) {
    if (!peeks.has(m.id)) peeks.set(m.id, { points: new Map() });
    const p = peeks.get(m.id), at = p.points.get(e.id);
    if (e.what === 'names' || e.what === 'topics') p[e.what] = e;
    else if (e.what === 'point') p.points.set(e.id, { point: e });
    else if (e.what === 'gone') p.points.delete(e.id);
    else if (at) at[e.what] = e;
    for (const res of listeners.get(m.id) || []) if (res.organiser) res.write(`data: ${JSON.stringify(e)}\n\n`);
  }
  const peeksSoFar = (id) => { const p = peeks.get(id); return p ? [p.names, p.topics, ...[...p.points.values()].flatMap((x) => [x.point, x.checked, x.sealed])].filter(Boolean) : []; };
  /** How many decisions and tasks a meeting has, for the library. Older meetings: counted from the public part of their file. */
  function tallyOf(m) {
    if (m.tally) return m.tally;
    const blocks = m.status === 'ready' && store.artefact(m.id)?.blocks;
    return blocks ? (m.tally = tally(blocks)) : null;
  }

  function roleOf(m, user) {
    if (!user) return { role: 'outsider' };
    const label = m.speakers.find((s) => s.claimedBy === user.id)?.label || null;
    const attendee = (m.attendees || []).includes(user.id) || (m.readers || []).includes(user.id);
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
    m.tally = tally(artefact.blocks);
    m.sealedAt = new Date().toISOString();
    m.version = (m.version || 0) + 1;
    store.saveMeeting(m);
    return artefact;
  }

  const saveDraft = async (m, draft) => store.saveDraft(m.id, await seal.sealBox(pubOf(store.users[m.ownerId]), draft, { context: `draft:${m.id}` }));

  /**
   * Publish a reviewed meeting. body: {source, decisions?, recipients?}. The plaintext source lives in this function only:
   * it is never written, cached or logged. What is stored: the artefact, and the draft re-encrypted to the organiser.
   */
  async function publish(m, user, b) {
    const no = (status, error, extra = {}) => ({ status, body: { error, ...extra } });
    if (!isLinks(m) || !['review', 'ready'].includes(m.status)) return no(409, 'not_in_review');
    const { source, decisions = [], recipients = [], split = null } = b || {};
    if (!source || typeof source !== 'object') return no(400, 'bad_source');
    if (await sourceDigest(source) !== m.sourceDigest) return no(409, 'source_mismatch');
    if (!Array.isArray(decisions) || decisions.length > (pub?.limits.decisions ?? 5000)) return no(400, 'bad_decision', { code: 'bad_decisions', index: null });
    let reviewed;
    try { reviewed = seal.applyReview(source, decisions); }
    catch (e) { if (e instanceof seal.ReviewError) return no(400, 'bad_decision', { code: e.code, index: e.index }); throw e; }
    if (!reviewed.items.length) return no(400, 'nothing_to_publish');
    // two questions only the organiser can answer: were these really one meeting, and may a remark about a person go out?
    if (m.splitOpen && split !== 'one') return no(409, 'split_open', { count: m.splitOpen });
    const remarks = reviewed.items.filter((x) => x.remark).map((x) => x.id);
    if (remarks.length) return no(409, 'remarks_open', { blocks: remarks });
    // recipients: {label|null, pub}. label = a speaker label of this meeting (gets the attributions), null = was there, did not speak
    if (!Array.isArray(recipients) || recipients.length > (pub?.limits.recipients ?? 200)) return no(400, 'bad_recipient', { code: 'bad_list', index: null });
    const me = pubOf(user), labels = new Set(), seenKeys = new Set(), clean = [];
    for (const [index, r] of recipients.entries()) {
      const bad = (code) => no(400, 'bad_recipient', { code, index });
      const label = r?.label ?? null;
      let pub = null;
      try {
        pub = seal.publicIdentity(r?.pub);
        if (!/^[A-Za-z0-9_-]{43}$/.test(pub.encPub.x) || !(await seal.checkIdentity(pub))) pub = null;
        else await seal.sealBox(pub, null); // refuses keys X25519 refuses (e.g. all zero)
      } catch { pub = null; }
      if (!pub) return bad('bad_key');
      if (label !== null && !source.speakers.includes(label)) return bad('unknown_label');
      if (label !== null && labels.has(label)) return bad('duplicate_label');
      if (seenKeys.has(pub.encPub.x)) return bad('duplicate_key');
      seenKeys.add(pub.encPub.x); labels.add(label);
      pub = { id: pub.id, name: '', encPub: { kty: 'OKP', crv: 'X25519', x: pub.encPub.x }, sigPub: { kty: 'OKP', crv: 'Ed25519', x: pub.sigPub.x } };
      clean.push({ label, pub });
    }
    const revision = (m.revision || 0) + 1, { source: out, roster, slots } = seal.publishable({ reviewed, recipients: clean, organiser: me, meta: { meetingId: m.id, title: m.title, date: m.date }, revision });
    const artefact = await seal.resealFor(out, roster, { signer: ember, organiser: me, slots });
    const draft = await seal.sealBox(me, { v: 1, source, decisions, recipients: clean }, { context: `draft:${m.id}` });
    store.saveArtefact(m.id, artefact);
    store.saveDraft(m.id, draft);
    Object.assign(m, { status: 'ready', revision, version: revision, recipientCount: clean.length, tally: tally(artefact.blocks), sealedAt: new Date().toISOString() });
    m.publishedAt ||= m.sealedAt; delete m.splitOpen;
    store.saveMeeting(m);
    log(`meeting ${tag(m.id)} published, revision ${revision}`);
    return { status: 200, body: { meetingId: m.id, revision, path: `/v/${m.id}`, publishedAt: m.publishedAt, sealedAt: m.sealedAt, recipients: clean.length, blocks: artefact.blocks.length, seals: artefact.seals.length } };
  }

  /** Move a legacy meeting to the links flow: encrypt its source to the organiser, delete the plaintext, close the seats. */
  async function convert(m) {
    const source = { ...store.source(m.id), salt: tok(16) }, users = store.users;
    const recipients = [...m.speakers.filter((s) => s.claimedBy && s.claimedBy !== m.ownerId).map((s) => ({ label: s.label, pub: { ...pubOf(users[s.claimedBy]), name: '' } })),
      ...(m.attendees || []).filter((u) => u !== m.ownerId).map((u) => ({ label: null, pub: { ...pubOf(users[u]), name: '' } }))];
    await saveDraft(m, { v: 1, source, decisions: [], recipients });
    m.sourceDigest = await sourceDigest(source);
    m.readers = [...new Set([...m.speakers.map((s) => s.claimedBy), ...(m.attendees || [])])].filter((u) => u && u !== m.ownerId);
    Object.assign(m, { flow: 'links', speakerCount: m.speakers.length, speakers: [], attendees: [], seatToken: null, revision: m.version || 0 });
    store.saveMeeting(m);
    store.removeSource(m.id); store.removeTranscript(m.id);
    log(`meeting ${tag(m.id)} converted: plaintext source deleted`);
  }

  /** Public mode charges the model calls of a meeting to its reservation (server/public.mjs). */
  const start = (m, t, job) => startAll([[m, t]], job);
  /** Several meetings from one recording share one reservation. Each is written from its own lines and knows nothing of the others. */
  const startAll = (list, job) => setImmediate(() => { const work = async () => { for (const [m, t] of list) await processMeeting(m, t, job); }; return pub ? pub.run(job, work) : work(); });

  /** t = what the transcript file holds: {lines, organiserLabel, present?, text? (minutes)} */
  async function processMeeting(m, t, job = null) {
    const { lines, organiserLabel = null, present = null, attended = null } = t;
    // forward only: calls of one step overlap with the next one, and going back would look like a fault
    const reach = (name) => {
      const i = m.steps.findIndex((s) => s.name === name), now = m.steps.findIndex((s) => s.state === 'active');
      if (i < 0 || (now >= 0 && i <= now)) return;
      if (name === 'recheck' && now < m.steps.findIndex((s) => s.name === 'privacy')) return; // the writer has its own second reader
      m.steps.forEach((s, k) => { s.state = k < i ? 'done' : k === i ? 'active' : 'pending'; });
      store.saveMeeting(m); emit(m);
    };
    peeks.delete(m.id);
    const pause = () => slowMs && new Promise((r) => setTimeout(r, slowMs));
    try {
      reach('names');
      await pause();
      const onProgress = (p) => { if (p === 'minutes') reach('write'); };
      const lang = m.lang === 'auto' ? null : m.lang;
      // nobody has said yet whether this was one meeting: look, beside the writing, so that the question can be asked before publishing
      const looking = m.splitAsk ? seal.suggestSplits({ lines: seal.cleanLines(lines), llm: llm.gate, lang }).catch(() => null) : null;
      const out = m.input === 'minutes' ? await seal.processMinutes({ text: t.text, title: m.title, date: m.date, lang, llm: watched(llm.gate, reach), organiserKey: organiserLabel, onProgress })
        : await seal.processTranscript({ lines, title: m.title, date: m.date, lang, also: present || [], llm: watched(llm.gate, reach), organiserKey: organiserLabel || null, onProgress, onPeek: (e) => peek(m, e), review: isLinks(m) });
      if (job?.over) throw new Error('budget'); // some steps fall back to rules when a call fails; minutes written that way must not pass for finished ones
      await pause();
      reach('seal'); await pause();
      const found = await looking;
      const source = { ...out.source, ...(present ? { present } : {}), ...(attended ? { attended, between: t.between } : {}), ...(found?.cuts.length ? { splits: { cuts: found.cuts, mentions: found.mentions } } : {}), meta: { ...(out.source.meta || {}), meetingId: m.id, title: m.title, date: m.date } };
      if (isLinks(m)) {
        // order matters for a crash: encrypted draft, then the status, then the plaintext goes
        await saveDraft(m, { v: 1, source, decisions: [], recipients: [] });
        m.sourceDigest = await sourceDigest(source);
        m.speakerCount = source.speakers.length;
        m.tally = tally(source.items);
        m.status = 'review'; m.error = null; delete m.splitAsk;
        if (found?.cuts.length) m.splitOpen = found.cuts.length;
        store.saveMeeting(m);
      } else {
        store.saveSource(m.id, source);
        await reseal(m);
        m.status = 'ready';
        m.error = null;
      }
      store.removeTranscript(m.id); // only kept for crash recovery / retry
      for (const s of m.steps) s.state = 'done';
      store.saveMeeting(m); emit(m);
      log(`meeting ${tag(m.id)} ${isLinks(m) ? 'ready for review' : 'sealed'}`);
    } catch (e) {
      m.status = 'error';
      m.error = job?.over ? 'budget' : safeError(e);
      m.failedAt = new Date().toISOString();
      for (const s of m.steps) if (s.state === 'active') s.state = 'error';
      store.saveMeeting(m); emit(m);
      log(`meeting ${tag(m.id)} failed: ${m.error}`);
    } finally { peeks.delete(m.id); }
  }

  // re-run a meeting from its stored transcript (startup recovery / Retry); false when the transcript is gone
  const stepsFor = (m) => (STEPS_OF[m.input] || STEPS).map((name) => ({ name, state: 'pending' }));
  const plainText = (lines) => lines.map((l) => l.text).join('\n');
  function restart(m, job = null) {
    const t = store.transcript(m.id);
    if (!t?.lines?.length || keys?.missing) return false; // without a key the rules alone would write the minutes, and nobody would know
    m.status = 'processing'; m.error = null;
    m.steps = stepsFor(m);
    store.saveMeeting(m); emit(m);
    start(m, t, job || pub?.resume(plainText(t.lines), priceOf(llm.model)));
    return true;
  }
  // startup: plaintext a crash left behind after it was no longer needed
  store.sweepTmp();
  for (const id of store.meetingIds()) {
    const m = store.meeting(id);
    if (!m || !isLinks(m)) continue;
    try {
      if (store.hasPlain(id, 'source')) store.removeSource(id);
      if (['review', 'ready'].includes(m.status) && store.hasPlain(id, 'transcript')) store.removeTranscript(id);
    } catch (e) { log(`meeting ${tag(id)}: ${safeError(e)}`); }
  }
  // startup: a meeting left in "processing" by a crash / restart is resumed, or marked failed (Retry in the UI)
  for (const id of store.meetingIds()) {
    const m = store.meeting(id);
    if (m?.status !== 'processing') continue;
    // a transcript that takes the process down must not do so for ever
    if (pub) m.restarts = (m.restarts || 0) + 1;
    if ((m.restarts || 0) <= 2 && restart(m)) { log(`meeting ${tag(m.id)} resumed after restart`); continue; }
    m.status = 'error'; m.error = 'interrupted';
    for (const s of m.steps || []) if (s.state === 'active') s.state = 'error';
    store.saveMeeting(m);
    log(`meeting ${tag(m.id)} was interrupted and has no stored transcript: marked failed`);
  }

  // recording: audio and everything about it lives in <data>/recordings/<id>/ until the names are confirmed
  const recs = pub ? null : new Recordings({ dir: path.join(dataDir, 'recordings'), engine, log });
  if (recs) engine.onReady = () => recs.wake();
  const attend = pub ? null : await openAttend({ dir: path.join(dataDir, 'attend'), engine, llm: () => llm.gate, log, start: (ownerId, b) => createMeeting(store.users[ownerId], b, ''), ...attendOpts }); // Ember joins a meeting by its link

  /** Every file of a meeting, its public link, and the traces of that link on other people's shelves. */
  function erase(m) {
    if (m.shareToken) {
      delete store.shares[m.shareToken]; store.saveShares();
      let touched = false;
      for (const u of Object.values(store.users)) if (u.shares?.includes(m.shareToken)) { u.shares = u.shares.filter((t) => t !== m.shareToken); touched = true; }
      if (touched) store.saveUsers();
    }
    store.removeMeeting(m.id); peeks.delete(m.id);
    for (const res of listeners.get(m.id) || []) res.end();
    listeners.delete(m.id);
  }
  /** Public mode, hourly: meetings past their date, transcripts of failed runs, stale sessions, keys that own nothing. */
  async function sweep() {
    const now = Date.now(); let gone = 0;
    for (const id of store.meetingIds()) {
      const m = store.meeting(id);
      if (!m || m.status === 'processing') continue;
      if (expired(m)) { await serial(id, () => { if (here(m)) { erase(m); gone++; } }); continue; }
      if (m.status === 'error' && store.hasPlain(id, 'transcript') && now - Date.parse(m.failedAt || m.createdAt) > pub.limits.failedHours * 3600_000) store.removeTranscript(id);
    }
    const sessions = store.sessions, users = store.users;
    let s = 0, u = 0;
    for (const [k, v] of Object.entries(sessions)) if (now - v.at > SESSION_MS) { delete sessions[k]; s++; }
    const busy = new Set([...store.meetingIds().map((id) => store.meeting(id)?.ownerId), ...Object.values(sessions).map((v) => v.userId)]);
    for (const [k, v] of Object.entries(users)) if (!busy.has(k) && now - Date.parse(v.createdAt) > 86_400_000) { delete users[k]; u++; }
    if (s) store.saveSessions();
    if (u) store.saveUsers();
    if (gone || s || u) log(`sweep: ${gone} meetings, ${s} sessions, ${u} keys removed`);
  }
  let sweeper = null;
  if (pub) { await sweep(); sweeper = setInterval(() => sweep().catch((e) => log(`sweep failed: ${e?.name || 'Error'}`)), 3600_000); sweeper.unref(); }

  function userFromReq(req) {
    const sid = sidOf(req);
    const s = sid && Object.hasOwn(store.sessions, sid) && store.sessions[sid];
    return s && Date.now() - s.at < SESSION_MS ? store.users[s.userId] || null : null;
  }
  function startSession(res, user) {
    const sid = tok(24);
    store.sessions[sid] = { userId: user.id, at: Date.now() };
    store.saveSessions();
    res.setHeader('Set-Cookie', `${COOKIE}=${sid}; Path=/; HttpOnly; ${pub ? 'Secure; SameSite=Strict' : 'SameSite=Lax'}; Max-Age=${SESSION_MS / 1000}`);
  }
  function takeChallenge(c) {
    const exp = challenges.get(c);
    challenges.delete(c);
    return exp && exp > Date.now();
  }

  const send = (res, code, obj, headers = {}) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }); res.end(JSON.stringify(obj)); };
  const fail = (res, code, error) => send(res, code, { error });
  async function body(req, max = pub?.limits.body ?? MAX_BODY) {
    if (pub && max === MAX_PUBLISH) max = pub.limits.publishBody;
    if (Number(req.headers['content-length']) > max) throw Object.assign(new Error('too_large'), { code: 413 });
    let size = 0; const chunks = [];
    for await (const c of req) { size += c.length; if (size > max) throw Object.assign(new Error('too_large'), { code: 413 }); chunks.push(c); }
    const raw = Buffer.concat(chunks).toString('utf8');
    if (!raw) return {};
    if (/json/.test(req.headers['content-type'] || '')) { try { return JSON.parse(raw); } catch { throw Object.assign(new Error('bad_json'), { code: 400 }); } }
    return { transcript: raw };
  }

  function meetingSummary(m, user) {
    const r = roleOf(m, user);
    return { id: m.id, title: m.title, date: m.date, lang: m.lang, status: m.status, role: r.role, label: r.label, organiser: !!r.organiser,
      flow: isLinks(m) ? 'links' : 'legacy', revision: m.revision || 0, publishedAt: m.publishedAt || null, recipients: m.recipientCount ?? null,
      speakers: m.speakerCount ?? m.speakers.length, claimed: m.speakers.filter((s) => s.claimedBy).length, createdAt: m.createdAt, expiresAt: expiresAt(m), shared: !!m.shareToken, input: m.input || 'transcript', pair: r.organiser ? pairOf(m) : null,
      decisions: tallyOf(m)?.decisions ?? null, todos: tallyOf(m)?.todos ?? null };
  }
  /** The other meetings of the same recording. Only ever sent to the organiser. */
  function pairOf(m) {
    if (!m.pair) return null;
    const all = store.meetingIds().map((id) => store.meeting(id)).filter((x) => x?.pair?.group === m.pair.group && x.ownerId === m.ownerId && !expired(x)).sort((a, b) => a.pair.part - b.pair.part);
    return { part: m.pair.part, of: m.pair.of, level: m.pair.level, meetings: all.map((x) => ({ id: x.id, title: x.title, part: x.pair.part, level: x.pair.level, status: x.status, speakers: x.speakerCount, published: !!x.publishedAt })) };
  }
  function meetingDetail(m, user, origin) {
    const d = { ...meetingSummary(m, user), steps: m.steps, error: m.error || null, version: m.version || 0, sealedAt: m.sealedAt || null };
    if (m.ownerId === user?.id) {
      d.splitOpen = m.splitOpen || 0;
      const users = store.users;
      d.seatUrl = m.seatToken ? `${origin}/seat/${m.seatToken}` : null;
      d.viewPath = isLinks(m) && m.publishedAt ? `/v/${m.id}` : null;
      d.shareUrl = m.shareToken ? `${origin}/p/${m.shareToken}` : null;
      d.claims = m.speakers.map((s) => ({ label: s.label, url: `${origin}/claim/${s.token}`, claimed: !!s.claimedBy, claimedName: s.claimedBy ? users[s.claimedBy]?.name : null, me: s.claimedBy === user.id }));
      d.attendees = (m.attendees || []).map((uid) => users[uid]?.name || '?');
    }
    return d;
  }

  async function claim(m, user, label, res) {
    if (m.status !== 'ready' || isLinks(m)) return fail(res, 409, 'not_ready');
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

  const no = (status, code) => Object.assign(new Error(code), { status, code });
  const cleanTitle = (t) => String(t || '').replace(UNSEEN, '').replace(/\s+/g, ' ').trim().slice(0, 120);
  /**
   * A new meeting; the work starts at once in the background. b:
   *   transcript | minutes (text another AI wrote), title, date, lang, myLabel
   *   split: 'one'                                         the organiser says it was one meeting
   *        | {cuts:[{at, to, who}], mentions?, parts?}     several (ember/seal/audience.mjs; places are sentences of the parsed text)
   *        | missing                                       nobody was asked: a possible place is looked for and asked about before publishing
   *   audience: [{at: line | time: seconds, present:[names], title?}]  the same from a participant list, exact; goes before split
   *   parts: [{title?, myLabel?, present?:[names]}]        per meeting; present = who was there, also those who did not speak
   */
  function createMeeting(user, b, origin) {
    if (keys?.missing) throw no(409, 'key_missing');
    const raw = String(b.minutes || b.transcript || ''), long = pub && tooLong(raw); if (long) throw no(413, long);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') ? b.date : new Date().toISOString().slice(0, 10);
    const base = { title: cleanTitle(b.title) || 'Untitled meeting', date, lang: ['zh', 'en'].includes(b.lang) ? b.lang : 'auto', flow: !pub && ['links', 'legacy'].includes(b.flow) ? b.flow : defaultFlow };
    if (b.minutes) {
      const p = seal.parseMinutes(raw);
      if (!p.items.length) throw no(400, 'empty_transcript');
      if (pub && (p.people.length > pub.limits.speakers || p.items.length > pub.limits.lines)) throw no(413, 'transcript_too_long');
      const m = record(user, { ...base, flow: 'links' }, { input: 'minutes', speakerCount: p.people.length });
      return launch(user, [[m, { text: raw, organiserLabel: p.people.includes(b.myLabel) ? b.myLabel : null, lines: p.items.map((x) => ({ speaker: '', text: x.orig })) }]], raw, origin);
    }
    const parsed = parseTranscript(raw);
    if (!parsed.lines.length) throw no(400, 'empty_transcript');
    if (pub && (parsed.speakers.length > pub.limits.speakers || parsed.lines.length > pub.limits.lines)) throw no(413, 'transcript_too_long');
    if (b.labels?.some((l) => !parsed.speakers.includes(l))) throw no(400, 'bad_name'); // a name the transcript format cannot carry
    const lines = parsed.lines.map(({ speaker, text, t }) => ({ speaker, text, t }));
    const several = partsFor(lines, b);
    if (several) return launch(user, pairRecords(user, base, several, b, parsed.format), raw, origin);
    const me = parsed.speakers.includes(b.myLabel) ? b.myLabel : null, links = base.flow === 'links';
    const m = record(user, base, { format: parsed.format, ...(links ? { speakerCount: parsed.speakers.length } : { speakers: parsed.speakers.map((label) => ({ label, token: tok(), claimedBy: label === me ? user.id : null })) }), ...(links && b.split !== 'one' ? { splitAsk: true } : {}) });
    const present = namesOf(b.audience?.[0]?.present || b.parts?.[0]?.present);
    return launch(user, [[m, { lines, organiserLabel: me, ...(present ? { present } : {}), ...attendedOf(b.audience?.[0]) }]], raw, origin);
  }
  /** Who was there from when to when, for the organiser choosing who gets the minutes. Only in the encrypted draft, like `present`. */
  const attendedOf = (a) => (Array.isArray(a?.attended) ? { attended: a.attended.slice(0, 300), between: a.between } : {});
  const namesOf = (l) => (Array.isArray(l) ? [...new Set(l.map((n) => String(n ?? '').replace(UNSEEN, '').replace(/\s+/g, ' ').trim().slice(0, 60)).filter(Boolean))].slice(0, 300) : null);
  /** The meetings in a transcript, by a participant list or by the organiser's cuts; null = one. Throws bad_cut / bad_audience. */
  function partsFor(lines, b) {
    let S, cuts, mentions, present = [];
    if (Array.isArray(b.audience) && b.audience.length > 1) ({ sentences: S, cuts, mentions, present } = seal.cutsFromAudience(lines, b.audience));
    else if (b.split && typeof b.split === 'object') { S = seal.sentencesOf(lines); ({ cuts, mentions } = b.split); if (!Array.isArray(cuts) || !cuts.length) throw no(400, 'bad_cut'); }
    else return null;
    const parts = seal.partsOf(S, cuts, { mentions: Array.isArray(mentions) ? mentions : [] });
    if (parts.some((p) => !p.lines.length)) throw no(400, 'bad_cut');
    return parts.map((p, i) => ({ ...p, present: namesOf(present[i]) }));
  }
  function record(user, { flow, title, date, lang }, more = {}) { // links flow: no speaker label is ever stored in the clear
    const links = flow === 'links', m = { id: tok(links ? 18 : 9), flow, title, date, lang, ownerId: user.id, status: 'processing', createdAt: new Date().toISOString(), seatToken: links ? null : tok(), shareToken: null, speakers: [], attendees: [], ...more };
    m.steps = stepsFor(m); return m;
  }
  /** One record per part. Nothing in one of them points to the others except `pair`, which only the organiser is told. */
  function pairRecords(user, base, parts, b, format) {
    const group = tok(9), zh = base.lang === 'zh' || (base.lang === 'auto' && /[\u3400-\u9fff]/.test(parts[0].lines[0].text)), given = Array.isArray(b.parts) ? b.parts : (b.split?.parts || b.audience || []);
    const small = parts.filter((p) => p.level > 0).length; let k = 0;
    return parts.map((p, i) => {
      const g = given[i] || {}, tag = p.level > 0 ? (zh ? `（小范围${small > 1 ? ++k : ''}）` : ` (smaller group${small > 1 ? ` ${++k}` : ''})`) : '';
      const title = cleanTitle(g.title) || `${base.title.slice(0, 120 - tag.length)}${tag}`, mine = [g.myLabel, b.myLabel].find((l) => p.speakers.includes(l)) || null, present = p.present || namesOf(g.present);
      return [record(user, { ...base, flow: 'links', title }, { format, speakerCount: p.speakers.length, pair: { group, part: i + 1, of: parts.length, level: p.level } }), { lines: p.lines, organiserLabel: mine, ...(present ? { present } : {}), ...attendedOf(b.audience?.[i]) }];
    });
  }
  /** Save the records with their text and start. The answer is the first meeting; `parts` lists all of them. */
  function launch(user, list, text, origin) {
    const ok = pub?.admit(user, text, priceOf(llm.model), list.length); if (ok?.error) throw no(ok.status, ok.error);
    try { for (const [m, t] of list) { store.saveMeeting(m); store.saveTranscript(m.id, t); } }
    catch (e) { pub?.jobs.delete(ok.job); for (const [m] of list) try { store.removeMeeting(m.id); } catch { /* the first error counts */ } throw e; }
    startAll(list, ok?.job);
    return { ...meetingDetail(list[0][0], user, origin), ...(list.length > 1 ? { parts: list.map(([m]) => ({ id: m.id, title: m.title, level: m.pair.level })) } : {}) };
  }
  /** Did the audience change? For the import page and the naming page; the organiser sees the lines around every place. */
  async function lookForSplits(user, transcript, lang) {
    const parsed = parseTranscript(String(transcript || '')); if (!parsed.lines.length) throw no(400, 'empty_transcript');
    if (pub && parsed.lines.length > pub.limits.lines) throw no(413, 'transcript_too_long');
    const paid = pub?.admitAsk(user, Math.min(60_000, String(transcript).length) + 4000, priceOf(llm.model)); // out of today's questions or money: the rules look alone
    try { const { sentences, cuts, mentions, by } = await seal.suggestSplits({ lines: parsed.lines, llm: paid?.error ? null : llm.gate, lang }); return { sentences: sentences.map((x) => [x.speaker, x.text, x.n]), cuts, mentions, by }; }
    finally { paid?.done?.(); }
  }

  async function api(req, res, url, user) {
    const p = url.pathname, method = req.method;
    const origin = pub ? pub.origin : `http://${req.headers.host || 'localhost'}`;
    let mm;

    if (p === '/api/config' && method === 'GET') return send(res, 200, { demo, llm: llm.mode, ...(pub ? {} : { key: keys?.missing ? 'missing' : 'ok' }), ember: seal.publicIdentity(ember), ...(attend ? { attend: true } : {}), ...(pub ? { public: pub.config(), recording: false } : {}) });
    if (pub) {
      // not offered here: the old seat flow keeps speaker names in the clear, demo logins hand out private keys, and recording
      // promises that audio stays on the user's own computer, which this server is not
      if (/^\/api\/(?:claim|seat|demo|rec|record|recording|recordings|audio|asr|speech|voices?|models?)(?:\/|$)/.test(p) || /^\/api\/meetings\/[^/]+\/(?:convert|speakers|rec|record|recording|audio|voices?)(?:\/|$)/.test(p)) return fail(res, 404, 'not_found');
      const ip = pub.ip(req);
      if (/^\/api\/auth\//.test(p) && pub.tooMany(`auth:${ip}`, 120, 10 * 60_000)) return fail(res, 429, 'slow_down');
      if (p === '/api/code' && method === 'POST') {
        if (!user) return fail(res, 401, 'login_required');
        const no = tryCode((await body(req, pub.limits.authBody)).code, ip, (c) => { user.invite = c.id; store.saveUsers(); });
        return no ? fail(res, no.status, no.error) : send(res, 200, { user: meOf(user) });
      }
    }
    if (keys && p === '/api/key' && method === 'PUT') {
      // before there is a login. Only a page of this hub, opened on this computer: a site that points its own name at 127.0.0.1 has another Host
      const o = req.headers.origin;
      if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(req.headers.host || '') || !o || !URL.canParse(o) || new URL(o).host !== req.headers.host) return fail(res, 403, 'bad_origin');
      const { key } = await body(req, 16 * 1024);
      try { llm = await keys.set(key); } catch (e) { if (!e.status) throw e; return fail(res, e.status, e.code); }
      log('a DeepSeek key was set from the page');
      return send(res, 200, { ok: true, model: llm.model });
    }
    if (p === '/api/auth/challenge' && method === 'GET') {
      const c = tok(24); challenges.set(c, Date.now() + 5 * 60_000);
      if (challenges.size > 5000) for (const [k, v] of challenges) if (v < Date.now()) challenges.delete(k);
      if (challenges.size > 20_000) challenges.delete(challenges.keys().next().value);
      return send(res, 200, { challenge: c, prefix: LOGIN_PREFIX });
    }
    if (p === '/api/auth/register' && method === 'POST') {
      const b = await body(req, pub?.limits.authBody);
      const who = b.identity && { id: b.identity.id, name: String(b.identity.name || '').trim(), encPub: b.identity.encPub, sigPub: b.identity.sigPub };
      if (!validPub(who) || !(await seal.checkIdentity(who).catch(() => false))) return fail(res, 400, 'bad_identity');
      if (!takeChallenge(b.challenge) || !(await verifyLogin(who.sigPub, b.challenge, b.signature))) return fail(res, 401, 'bad_signature');
      const users = store.users;
      const existing = users[who.id];
      if (existing && existing.sigPub.x !== who.sigPub.x) return fail(res, 409, 'id_taken');
      let invite;
      if (pub && (!existing || b.code)) { // here a key is registered only with an invite code; a reader of a link needs neither
        if (!b.code) return fail(res, 403, 'code_required');
        const no = tryCode(b.code, pub.ip(req), (c) => { invite = c.id; });
        if (no) return fail(res, no.status, no.error);
      }
      users[who.id] = { ...(existing || { createdAt: new Date().toISOString(), shares: [] }), ...who, ...(invite ? { invite } : {}) };
      store.saveUsers();
      startSession(res, users[who.id]);
      return send(res, 200, { user: meOf(users[who.id]) });
    }
    if (p === '/api/auth/login' && method === 'POST') {
      const b = await body(req, pub?.limits.authBody);
      const u = Object.hasOwn(store.users, String(b.id)) && store.users[b.id];
      if (!u) return fail(res, 404, 'unknown_user');
      if (!takeChallenge(b.challenge) || !(await verifyLogin(u.sigPub, b.challenge, b.signature))) return fail(res, 401, 'bad_signature');
      startSession(res, u);
      return send(res, 200, { user: meOf(u) });
    }
    if (p === '/api/auth/logout' && method === 'POST') {
      const sid = sidOf(req);
      if (sid) { delete store.sessions[sid]; store.saveSessions(); }
      return send(res, 200, { ok: true }, { 'Set-Cookie': `${COOKIE}=; Path=/; ${pub ? 'Secure; ' : ''}Max-Age=0` });
    }

    // personal link: no login. The body is the artefact itself (ciphertext + public layer) and nothing else; which version a
    // reader gets is decided in their browser by the key after '#'. Unknown, unpublished and legacy meetings look the same.
    if ((mm = /^\/api\/v\/([\w-]+)$/.exec(p)) && method === 'GET') {
      const m = store.meeting(mm[1]);
      const a = m && m.id === mm[1] && isLinks(m) && m.publishedAt && !expired(m) && store.artefact(m.id);
      return a ? send(res, 200, a) : fail(res, 404, 'not_found');
    }
    // 公开分享:不需要登录;登录者访问时记入他的书架
    if ((mm = /^\/api\/public\/([\w-]+)$/.exec(p)) && method === 'GET') {
      const mid = Object.hasOwn(store.shares, mm[1]) && store.shares[mm[1]];
      const m = mid && store.meeting(mid);
      const a = m && !expired(m) && store.artefact(m.id);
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

    if (engine && p === '/api/speech' && method === 'GET') return send(res, 200, engine.status()); // shown before the first key is made
    if (!user) return fail(res, 401, 'login_required');
    if (p === '/api/me' && method === 'GET') return send(res, 200, { user: meOf(user) });
    if (attend && /^\/api\/attend(?:\/|$)/.test(p)) return attendRoutes({ attend, req, res, url, user, send, body });
    if (recs && (p === '/api/speech' || p.startsWith('/api/recordings'))) return recordingRoutes({ recs, engine, req, res, url, user, send, body, start: (b) => createMeeting(user, b, origin), look: (text, lang) => lookForSplits(user, text, lang) });
    if (pub && method === 'POST' && ['/api/parse', '/api/splits', '/api/meetings', '/api/meetings/sample', '/api/ask'].includes(p)) {
      if (!pub.invited(user)) return fail(res, 403, pub.codeOf(user) ? 'code_revoked' : 'code_required');
      if (pub.tooMany(`work:${user.id}`, 120, 10 * 60_000)) return fail(res, 429, 'slow_down');
    }
    if (p === '/api/parse' && method === 'POST') {
      const b = await body(req);
      const long = pub && tooLong(b.transcript); if (long) return fail(res, 413, long);
      const r = parseTranscript(String(b.transcript || '')), mins = seal.looksLikeMinutes(b.transcript);
      return send(res, 200, { ...(mins.is ? { minutes: { tool: mins.tool } } : {}), format: r.format, speakers: r.speakers.map((s) => ({ label: s, lines: r.lines.filter((l) => l.speaker === s).length })), lines: r.lines.length, preview: r.lines.slice(0, 6) });
    }
    if (p === '/api/splits' && method === 'POST') {
      const b = await body(req), long = pub && tooLong(b.transcript); if (long) return fail(res, 413, long);
      try { return send(res, 200, await lookForSplits(user, b.transcript, b.lang)); } catch (e) { if (!e.status) throw e; return fail(res, e.status, e.code); }
    }
    if (p === '/api/meetings' && method === 'GET') {
      const meetings = store.meetingIds().map((id) => store.meeting(id)).filter((m) => m && !expired(m) && involved(m, user)).map((m) => meetingSummary(m, user)).sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.createdAt).localeCompare(String(a.createdAt)));
      const publicShares = (user.shares || []).map((t) => { const m = store.meeting(store.shares[t] || ''); return m && m.shareToken === t && !involved(m, user) ? { token: t, title: m.title, date: m.date, role: 'outsider' } : null; }).filter(Boolean);
      return send(res, 200, { meetings, publicShares });
    }
    if (p === '/api/meetings/sample' && method === 'POST') { // first run: the demo transcript, the current user as organiser (the chair)
      const b = await body(req);
      const zh = b.lang === 'zh';
      const transcript = readFileSync(path.join(HERE, '..', '..', 'ember', 'seal', 'demo', zh ? 'kl-weekly.zh.txt' : 'kl-weekly.txt'), 'utf8');
      req._sample = { flow: b.flow, transcript, title: zh ? '知识实验室周会（演示）' : 'Knowledge Lab weekly (demo)', lang: zh ? 'zh' : 'en', myLabel: parseTranscript(transcript).speakers[0] };
    }
    if ((p === '/api/meetings' || p === '/api/meetings/sample') && method === 'POST') {
      const b = req._sample || await body(req);
      try { return send(res, 201, createMeeting(user, b, origin)); } catch (e) { if (!e.status) throw e; return fail(res, e.status, e.code); }
    }
    if ((mm = /^\/api\/meetings\/([\w-]+)(\/[\w/%.-]+)?$/.exec(p))) {
      const m = store.meeting(mm[1]);
      const sub = mm[2] || '';
      if (!m || expired(m) || !involved(m, user)) return fail(res, 404, 'not_found');
      const isOwner = m.ownerId === user.id;
      if (!sub && method === 'GET') return send(res, 200, meetingDetail(m, user, origin));
      if (!sub && method === 'DELETE' && isOwner) {
        if (m.status === 'processing') return fail(res, 409, 'processing');
        return serial(m.id, async () => {
          erase(m);
          log(`meeting ${tag(m.id)} deleted`);
          return send(res, 200, { ok: true });
        });
      }
      if (!sub && method === 'PATCH' && isOwner) { // the title is public: the review must be able to take a name out of it
        const title = String((await body(req)).title || '').replace(UNSEEN, '').replace(/\s+/g, ' ').trim().slice(0, 120);
        if (!title) return fail(res, 400, 'bad_title');
        if (!here(m)) return fail(res, 404, 'not_found');
        m.title = title; store.saveMeeting(m);
        return send(res, 200, meetingDetail(m, user, origin));
      }
      if (sub === '/transcript' && method === 'GET' && isOwner) { // only while it is on the disk anyway; it goes when the draft is done
        const t = ['processing', 'error'].includes(m.status) && store.transcript(m.id);
        return t?.lines?.length ? send(res, 200, { lines: t.lines.map((l) => [l.speaker, l.text]) }) : fail(res, 404, 'not_found');
      }
      if (sub === '/draft' && method === 'GET' && isOwner) {
        const box = isLinks(m) && store.draft(m.id);
        return box ? send(res, 200, { box, notes: store.notes(m.id), notesRev: m.notesRev || 0, status: m.status, revision: m.revision || 0 }) : fail(res, 409, 'no_draft');
      }
      if (sub === '/notes' && method === 'PUT' && isOwner) { // opaque to the server: the organiser's browser encrypts it to itself
        const { box, base } = await body(req, MAX_PUBLISH);
        if (!isLinks(m)) return fail(res, 409, 'no_draft');
        if (!seal.isBox(box)) return fail(res, 400, 'bad_box');
        if (!here(m)) return fail(res, 404, 'not_found');
        // the notes hold the link keys: a second window with an older copy must not overwrite them
        if (base !== undefined && base !== (m.notesRev || 0)) return fail(res, 409, 'notes_changed');
        store.saveNotes(m.id, box);
        m.notesRev = (m.notesRev || 0) + 1; store.saveMeeting(m);
        return send(res, 200, { ok: true, notesRev: m.notesRev });
      }
      if (sub === '/publish' && method === 'POST' && isOwner) {
        if (pub?.tooMany(`publish:${user.id}`, 40, 3600_000)) return fail(res, 429, 'slow_down');
        const b = await body(req, MAX_PUBLISH);
        return serial(m.id, async () => {
          if (!here(m)) return fail(res, 404, 'not_found');
          let r;
          try { r = await publish(m, user, b); } catch (e) { log(`publish ${tag(m.id)} failed: ${e?.name || 'Error'}`); r = { status: 500, body: { error: 'server_error' } }; }
          return send(res, r.status, r.body);
        });
      }
      if (sub === '/split' && method === 'POST' && isOwner) { // answered during the review, or after publishing: {answer:'one'} | {source, split|audience, parts}
        const b = await body(req, MAX_PUBLISH);
        return serial(m.id, async () => {
          if (!here(m)) return fail(res, 404, 'not_found');
          if (!isLinks(m) || m.input === 'minutes' || !['review', 'ready'].includes(m.status)) return fail(res, 409, 'not_in_review');
          if (b.answer === 'one') { delete m.splitOpen; store.saveMeeting(m); return send(res, 200, meetingDetail(m, user, origin)); }
          if (!b.source || typeof b.source !== 'object') return fail(res, 400, 'bad_source');
          if (await sourceDigest(b.source) !== m.sourceDigest) return fail(res, 409, 'source_mismatch');
          if (!b.source.lines?.length) return fail(res, 409, 'no_transcript');
          try {
            if (keys?.missing) throw no(409, 'key_missing');
            const parts = partsFor(b.source.lines, b); if (!parts) throw no(400, 'bad_cut');
            // written again from the start, each from its own lines: the minutes of the whole know both halves. The old meeting and its links go.
            const made = launch(user, pairRecords(user, { title: m.title, date: m.date, lang: m.lang }, parts, { ...b, myLabel: b.myLabel ?? b.source.organiserKey }, m.format), plainText(b.source.lines), origin);
            erase(m); log(`meeting ${tag(m.id)} split into ${parts.length}`);
            return send(res, 201, made);
          } catch (e) { if (!e.status) throw e; return fail(res, e.status, e.code); }
        });
      }
      if (sub === '/convert' && method === 'POST' && isOwner) {
        return serial(m.id, async () => {
          if (isLinks(m) || m.status !== 'ready' || !store.source(m.id)) return fail(res, 409, 'not_convertible');
          await convert(m);
          return send(res, 200, meetingDetail(m, user, origin));
        });
      }
      if (sub === '/events' && method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        res.write(`data: ${JSON.stringify(progressOf(m))}\n\n`);
        if (!listeners.has(m.id)) listeners.set(m.id, new Set());
        if (pub && listeners.get(m.id).size >= 10) return res.end();
        res.organiser = isOwner;
        if (isOwner) for (const e of peeksSoFar(m.id)) res.write(`data: ${JSON.stringify(e)}\n\n`);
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
        if (keys?.missing) return fail(res, 409, 'key_missing');
        const kept = pub && store.transcript(m.id);
        if (pub && !kept?.lines?.length) return fail(res, 409, 'no_transcript');
        const ok = pub?.admit(user, kept.text || plainText(kept.lines), priceOf(llm.model)); if (ok?.error) return fail(res, ok.status, ok.error);
        if (!restart(m, ok?.job)) return fail(res, 409, 'no_transcript');
        return send(res, 200, meetingDetail(m, user, origin));
      }
      if ((mm = /^\/speakers\/(.+)\/reset$/.exec(sub)) && method === 'POST' && isOwner) {
        return serial(m.id, async () => {
          const s = m.speakers.find((x) => encodeURIComponent(x.label) === mm[1] || x.label === decodeURIComponent(mm[1]));
          if (!s) return fail(res, 404, 'no_such_seat');
          s.claimedBy = null; s.token = tok(); store.saveMeeting(m);
          if (m.status === 'ready' && !isLinks(m)) await reseal(m);
          return send(res, 200, meetingDetail(m, user, origin));
        });
      }
      return fail(res, 404, 'not_found');
    }
    if (p === '/api/ask' && method === 'POST') {
      if (keys?.missing) return fail(res, 409, 'key_missing');
      const b = await body(req);
      const question = String(b.question || '').trim().slice(0, 2000);
      if (!question) return fail(res, 400, 'empty_question');
      const today = dayOf(b.today);
      const context = (Array.isArray(b.context) ? b.context : []).slice(0, 50).map((c, i) => ({ ref: `M${i + 1}`, meetingId: String(c.meetingId || ''), title: String(c.title || '').slice(0, 200), date: String(c.date || '').slice(0, 20), text: String(c.text || '').slice(0, 30000) }));
      const ok = pub?.admitAsk(user, context.reduce((n, c) => n + c.text.length, question.length), priceOf(llm.model)); if (ok?.error) return fail(res, ok.status, ok.error);
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store' });
      const ac = new AbortController();
      req.on('close', () => { if (!res.writableEnded) ac.abort(); });
      const ev = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
      try {
        ev({ refs: context.map(({ ref, meetingId, title, date }) => ({ ref, meetingId, title, date })) });
        const answer = await llm.ask(question, context, (d) => ev({ delta: d }), ac.signal, today);
        const cited = citedRefs(answer, context);
        ev({ done: true, cited: cited.map((r) => context.find((c) => c.ref === r)).map(({ ref, meetingId, title, date }) => ({ ref, meetingId, title, date, blocks: citedBlocks(answer, ref) })) });
      } catch (e) { if (!ac.signal.aborted) ev({ error: pub ? (e?.message === 'budget' ? 'budget' : safeError(e)) : String(e?.message || e).slice(0, 200) }); }
      finally { ok?.done(); }
      return res.end();
    }
    return fail(res, 404, 'not_found');
  }

  // control characters and the ones that reverse the reading direction: a title made of them could pass for another one
  const UNSEEN = /[\u0000-\u0008\u000b-\u001f\u007f\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
  /** The reader's own date when the page sends one ("this week" is theirs), otherwise the server's. */
  const dayOf = (s) => { const d = /^\d{4}-\d{2}-\d{2}$/.test(s) && Math.abs(Date.parse(s) - Date.now()) < 3 * 86_400_000 ? new Date(`${s}T12:00:00`) : new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} (${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getDay()]})`; };
  const meOf = (u) => ({ ...pubOf(u), ...(pub ? { invite: pub.invited(u) } : {}) });
  /** Checks a typed code; wrong ones are counted per address. → null when it is good (after use(code)), else {status, error} */
  function tryCode(typed, ip, use) {
    const key = `code:${ip}`;
    if (pub.count(key, 10 * 60_000).n >= 8) return { status: 429, error: 'code_locked' };
    const c = pub.find(typed);
    if (!c || c.revoked) { pub.count(key, 10 * 60_000).n++; log(`code refused: ${c ? 'revoked' : 'unknown'}`); return { status: 403, error: c ? 'code_revoked' : 'code_wrong' }; }
    use(c);
    return null;
  }
  function tooLong(text) {
    const s = String(text || ''), L = pub.limits;
    if (s.length > L.chars) return 'transcript_too_long';
    let from = 0;
    for (let i = s.indexOf('\n'); ; i = s.indexOf('\n', from)) { if ((i < 0 ? s.length : i) - from > L.lineChars) return 'line_too_long'; if (i < 0) return null; from = i + 1; }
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
      let rel; try { rel = decodeURIComponent(url.pathname).replace(/^\/+/, '').replace(/^favicon\.ico$/, 'favicon.svg'); } catch { return false; } // some browsers ask for the .ico whatever the page says
      if (rel && /^[\w./-]+$/.test(rel) && !rel.includes('..')) file = path.join(WEB, rel);
    }
    if (!file || !existsSync(file) || !statSync(file).isFile()) {
      if (path.extname(url.pathname)) return false;
      file = path.join(WEB, 'index.html'); // SPA 路由
    }
    const st = statSync(file), etag = `W/"${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}"`;
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag, 'Cache-Control': 'no-cache' }); res.end(); return true; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', ETag: etag, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    res.end(readFileSync(file));
    return true;
  }

  const server = http.createServer(async (req, res) => {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch { res.writeHead(400, { 'Content-Type': 'text/plain' }); return res.end('Bad request'); } // e.g. "//": outside a try this ends the process
    if (pub) {
      for (const [k, v] of Object.entries(HEADERS)) res.setHeader(k, v);
      const t0 = Date.now(), route = routeOf(url.pathname);
      if (route !== 'page') res.on('close', () => log(`${req.method} ${route} ${res.statusCode} ${Date.now() - t0}ms`));
    }
    try {
      if (url.pathname.startsWith('/api/')) {
        if (pub && req.method !== 'GET' && !pub.sameOrigin(req)) return fail(res, 403, 'bad_origin');
        // 跨站写请求一律拒绝(本地开发版的最低限度 CSRF 防护)
        const o = req.headers.origin;
        if (!pub && req.method !== 'GET' && o && (!URL.canParse(o) || new URL(o).host !== req.headers.host)) return fail(res, 403, 'bad_origin');
        return await api(req, res, url, userFromReq(req));
      }
      if (req.method !== 'GET' || !serveStatic(req, res, url)) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); }
    } catch (e) {
      log(`error ${req.method} ${routeOf(url.pathname)}: ${e?.name || 'Error'} ${e?.code || ''}`); // not the message: it can quote the request
      if (!res.headersSent) fail(res, e?.code === 413 ? 413 : e?.code === 400 ? 400 : 500, e?.message === 'too_large' || e?.message === 'bad_json' ? e.message : 'server_error');
      else res.end();
    }
  });

  const listen = (port = 4180, host = '127.0.0.1') => new Promise((r, no) => { server.once('error', no); server.listen(...(typeof port === 'string' ? [port] : [port, host]), () => r(server.address().port ?? port)); }); // a string is a unix socket
  return { server, store, ember, reseal, pub, sweep, listen, recs, engine, attend, close: async () => { clearInterval(sweeper); await attend?.close(); engine?.close(); await recs?.close(); return new Promise((r) => { for (const set of listeners.values()) for (const s of set) s.end(); server.closeAllConnections?.(); server.close(() => r()); }); } };
}
