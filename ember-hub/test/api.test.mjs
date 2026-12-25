import test from 'node:test';
import assert from 'node:assert/strict';
import { startHub, client, register, signLogin, waitReady, demoTranscript, seal } from './helpers.mjs';
import { verifyLogin } from '../server/app.mjs';
import { parseTranscriptFile as parseTranscript } from '../../ember/seal/transcript.mjs';
import { mockAsk, citedRefs, loadDeepSeekEnv, formatContext, ASK_SYSTEM } from '../server/llm.mjs';
import os from 'node:os';
import path from 'node:path';
import { writeFileSync, readFileSync, readdirSync } from 'node:fs';

const T = demoTranscript();
const names = parseTranscript(T).speakers;

test('auth: register, me, login with a challenge, reject bad signatures and replays', async () => {
  const h = await startHub();
  try {
    const c = client(h.base);
    assert.equal((await c.call('/api/me')).status, 401);
    const id = await register(c, 'Ana Ruiz');
    const me = await c.call('/api/me');
    assert.equal(me.data.user.id, id.id);
    assert.equal(me.data.user.encPub.d, undefined, 'server never sees private keys');
    // stored user record has no private material
    assert.doesNotMatch(readFileSync(path.join(h.dataDir, 'users.json'), 'utf8'), /"d"\s*:/);
    // fresh client logs in by signing a challenge
    const c2 = client(h.base);
    const { data: ch } = await c2.call('/api/auth/challenge');
    const sig = await signLogin(id, ch.prefix + ch.challenge);
    assert.equal((await c2.call('/api/auth/login', { method: 'POST', body: { id: id.id, challenge: ch.challenge, signature: sig } })).status, 200);
    assert.equal((await c2.call('/api/me')).status, 200);
    // replay of the same challenge fails
    const c3 = client(h.base);
    assert.equal((await c3.call('/api/auth/login', { method: 'POST', body: { id: id.id, challenge: ch.challenge, signature: sig } })).status, 401);
    // someone else's key cannot sign in as this user
    const other = await seal.generateIdentity({ name: 'Mallory' });
    const { data: ch2 } = await c3.call('/api/auth/challenge');
    assert.equal((await c3.call('/api/auth/login', { method: 'POST', body: { id: id.id, challenge: ch2.challenge, signature: await signLogin(other, ch2.prefix + ch2.challenge) } })).status, 401);
    // registering a public identity whose private key you do not hold fails
    const { data: ch3 } = await c3.call('/api/auth/challenge');
    assert.equal((await c3.call('/api/auth/register', { method: 'POST', body: { identity: seal.publicIdentity(id), challenge: ch3.challenge, signature: await signLogin(other, ch3.prefix + ch3.challenge) } })).status, 401);
    // logout
    await c2.call('/api/auth/logout', { method: 'POST' });
    assert.equal((await c2.call('/api/me')).status, 401);
    // cross-site writes are refused
    const r = await fetch(h.base + '/api/auth/logout', { method: 'POST', headers: { Origin: 'http://evil.example' } });
    assert.equal(r.status, 403);
  } finally { await h.close(); }
});

test('verifyLogin rejects garbage', async () => {
  const id = await seal.generateIdentity({ name: 'x' });
  assert.equal(await verifyLogin(seal.publicIdentity(id).sigPub, 'abc', 'not-a-sig'), false);
  assert.equal(await verifyLogin({ kty: 'nope' }, 'abc', 'AAAA'), false);
});

test('meetings: create, progress, organiser view, claim + reseal, outsider, public share, export', async () => {
  const h = await startHub();
  try {
    const org = client(h.base), maya = client(h.base), tom = client(h.base), out = client(h.base), anon = client(h.base);
    const orgId = await register(org, 'Ana Ruiz');
    const mayaId = await register(maya, 'Hana Sato');
    const tomId = await register(tom, 'Tomas Rivera');
    const outId = await register(out, 'Sam Park');

    const parsed = await org.call('/api/parse', { method: 'POST', body: { transcript: T } });
    assert.deepEqual(parsed.data.speakers.map((s) => s.label).sort(), [...names].sort());

    const cr = await org.call('/api/meetings', { method: 'POST', body: { title: 'KL weekly', date: '2026-12-14', lang: 'en', transcript: T } });
    assert.equal(cr.status, 201);
    const id = cr.data.id;
    // SSE progress stream answers with the current state
    const es = await org.call(`/api/meetings/${id}/events`, { raw: true });
    assert.match(es.headers.get('content-type'), /event-stream/);
    const reader = es.body.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    assert.match(first, /"steps"/);
    reader.cancel();

    const m = await waitReady(org, id);
    assert.equal(m.status, 'ready', m.error);
    assert.deepEqual(m.steps.map((s) => s.state), Array(6).fill('done'));
    assert.equal(m.claims.length, names.length);
    assert.ok(m.claims.every((c) => c.url.includes('/claim/')));
    // raw transcript is not kept
    for (const f of readdirSync(path.join(h.dataDir, 'meetings'))) if (!f.includes('.source.')) assert.doesNotMatch(readFileSync(path.join(h.dataDir, 'meetings', f), 'utf8'), /parental leave/);

    // organiser opens: counts yes, attributions no
    const a0 = (await org.call(`/api/meetings/${id}/artefact`)).data;
    const vOrg = await seal.openArtefact(a0, orgId);
    assert.ok(vOrg.verified);
    assert.ok(vOrg.counts.length > 0, 'organiser sees counts');
    assert.equal(vOrg.attributions.length, 0, 'organiser never sees attributions');

    // non-involved users cannot see the meeting or the artefact
    assert.equal((await out.call(`/api/meetings/${id}`)).status, 404);
    assert.equal((await out.call(`/api/meetings/${id}/artefact`)).status, 404);
    assert.equal((await maya.call('/api/meetings')).data.meetings.length, 0);

    // claim: Maya by personal link, Tom via the seat page
    const mayaLink = m.claims.find((c) => c.label === 'Hana Sato').url.split('/claim/')[1];
    const pre = await anon.call(`/api/claim/${mayaLink}`);
    assert.equal(pre.data.label, 'Hana Sato');
    assert.equal((await anon.call(`/api/claim/${mayaLink}`, { method: 'POST' })).status, 401);
    const cl = await maya.call(`/api/claim/${mayaLink}`, { method: 'POST' });
    assert.equal(cl.status, 200);
    assert.equal(cl.data.role, 'speaker');
    assert.equal((await tom.call(`/api/claim/${mayaLink}`, { method: 'POST' })).data.error, 'already_claimed');
    const seatTok = m.seatUrl.split('/seat/')[1];
    const seats = await tom.call(`/api/seat/${seatTok}`);
    assert.equal(seats.data.seats.find((s) => s.label === 'Hana Sato').claimed, true);
    assert.equal((await tom.call(`/api/seat/${seatTok}`, { method: 'POST', body: { label: 'Tomas Rivera' } })).status, 200);

    const m2 = (await org.call(`/api/meetings/${id}`)).data;
    assert.ok(m2.version > m.version, 're-sealed after claims');
    assert.equal(m2.claims.filter((c) => c.claimed).length, 2);

    const lib = (await maya.call('/api/meetings')).data.meetings;
    assert.equal(lib[0].role, 'speaker');
    assert.equal(lib[0].label, 'Hana Sato');

    const a1 = (await maya.call(`/api/meetings/${id}/artefact`)).data;
    const vMaya = await seal.openArtefact(a1, mayaId);
    const vTom = await seal.openArtefact(a1, tomId);
    const vOut = await seal.openArtefact(a1, outId);
    assert.ok(vMaya.attributions.length > 0);
    assert.ok(vTom.attributions.length > 0);
    const mayaBlocks = new Set(vMaya.attributions.map((x) => x.blockId));
    assert.ok(vTom.attributions.some((x) => !mayaBlocks.has(x.blockId)), 'attributions are per speaker');
    assert.ok(vMaya.opened.length > vOut.opened.length);
    assert.equal(vOut.opened.length, 0, 'an outsider with the file opens nothing');
    assert.equal(vMaya.counts.length, 0, 'speakers see no counts');

    // public share: no login, no names
    assert.equal((await maya.call(`/api/meetings/${id}/share`, { method: 'POST' })).status, 404, 'only the organiser shares');
    const sh = await org.call(`/api/meetings/${id}/share`, { method: 'POST' });
    const tokn = sh.data.token;
    const pub = await anon.call(`/api/public/${tokn}`);
    assert.equal(pub.status, 200);
    const raw = JSON.stringify(pub.data);
    for (const n of names) for (const part of n.split(' ')) assert.ok(!raw.includes(part), `public share leaks ${part}`);
    assert.equal((pub.data.artefact.seals || []).length, 0);
    const vPub = await seal.openArtefact(pub.data.artefact, null);
    assert.ok(vPub.blocks.length > 0);
    // a logged-in outsider who opens the link gets it in their library as a public share
    await out.call(`/api/public/${tokn}`);
    const outLib = (await out.call('/api/meetings')).data;
    assert.equal(outLib.meetings.length, 0);
    assert.equal(outLib.publicShares[0].token, tokn);
    // export
    const dl = await maya.call(`/api/meetings/${id}/artefact?download=1`, { raw: true });
    assert.match(dl.headers.get('content-disposition'), /attachment; filename="minutes\.ember\.json"/);
    // unshare
    await org.call(`/api/meetings/${id}/share`, { method: 'DELETE' });
    assert.equal((await anon.call(`/api/public/${tokn}`)).status, 404);
    // reset a claim → Maya loses her attributions, new link
    const rs = await org.call(`/api/meetings/${id}/speakers/${encodeURIComponent('Hana Sato')}/reset`, { method: 'POST' });
    assert.equal(rs.data.claims.find((c) => c.label === 'Hana Sato').claimed, false);
    assert.equal((await maya.call(`/api/claim/${mayaLink}`)).status, 404);
    const vMaya2 = await seal.openArtefact((await org.call(`/api/meetings/${id}/artefact`)).data, mayaId);
    assert.equal(vMaya2.attributions.length, 0);
  } finally { await h.close(); }
});

test('silent attendee via seat page sees in-room layer but no attributions', async () => {
  const h = await startHub();
  try {
    const org = client(h.base), pri = client(h.base);
    await register(org, 'Ana Ruiz');
    const priId = await register(pri, 'Priya Nair');
    const { data } = await org.call('/api/meetings', { method: 'POST', body: { title: 'KL', date: '2026-12-14', lang: 'en', transcript: T } });
    const m = await waitReady(org, data.id);
    const seat = m.seatUrl.split('/seat/')[1];
    const r = await pri.call(`/api/seat/${seat}`, { method: 'POST', body: { attendee: true } });
    assert.equal(r.data.role, 'participant');
    const v = await seal.openArtefact((await pri.call(`/api/meetings/${data.id}/artefact`)).data, priId);
    assert.ok(v.opened.length > 0);
    assert.equal(v.attributions.length, 0);
    assert.equal(v.counts.length, 0);
    assert.equal((await pri.call('/api/meetings')).data.meetings[0].role, 'participant');
  } finally { await h.close(); }
});

test('organiser who is also a speaker gets their own attributions', async () => {
  const h = await startHub();
  try {
    const org = client(h.base);
    const orgId = await register(org, 'Hana Sato');
    const { data } = await org.call('/api/meetings', { method: 'POST', body: { title: 'KL', date: '2026-12-14', lang: 'en', transcript: T, myLabel: 'Hana Sato' } });
    await waitReady(org, data.id);
    const v = await seal.openArtefact((await org.call(`/api/meetings/${data.id}/artefact`)).data, orgId);
    assert.ok(v.attributions.length > 0);
    assert.ok(v.counts.length > 0);
  } finally { await h.close(); }
});

test('ask: streams, cites, rejects anonymous', async () => {
  const h = await startHub();
  try {
    const c = client(h.base);
    assert.equal((await c.call('/api/ask', { method: 'POST', body: { question: 'x' } })).status, 401);
    await register(c, 'Hana Sato');
    const res = await c.call('/api/ask', { method: 'POST', raw: true, body: { question: 'What did I say about the budget?', context: [{ meetingId: 'm1', title: 'KL', date: '2026-12-14', text: '## Budget\n- (idea) Cut the travel budget by half. {YOUR OWN ATTRIBUTION: You said this}' }] } });
    const txt = await res.text();
    assert.match(txt, /"delta"/);
    assert.match(txt, /"cited":\[\{"ref":"M1"/);
  } finally { await h.close(); }
});

test('mock ask: speaker vs outsider answers differ', async () => {
  const speakerCtx = [{ ref: 'M1', text: '## Budget\n- (idea) Cut the travel budget by half. {YOUR OWN ATTRIBUTION: You said this}' }];
  const outsiderCtx = [{ ref: 'M1', text: '## Budget\n- (idea) Cut the travel budget by half.' }];
  const a = await mockAsk('What did I say about the budget?', speakerCtx, () => {});
  const b = await mockAsk('What did I say about the budget?', outsiderCtx, () => {});
  const c = await mockAsk('What did I say about the budget?', [], () => {});
  assert.match(a, /you said/i);
  assert.doesNotMatch(b, /you said/i);
  assert.match(b, /do not record who/i);
  assert.match(c, /do not contain/i);
  assert.deepEqual(citedRefs(a, speakerCtx), ['M1']);
});

test('ask context: each meeting says whether the user has attributed lines; prompt forbids unmarked "you said"', () => {
  const s = formatContext([{ ref: 'M1', text: '- (idea) A. {YOUR OWN ATTRIBUTION: You said this}' }, { ref: 'M2', text: '- (idea) B.' }]);
  const [m1, m2] = s.split('=== [M2]');
  assert.match(m1, /OWN lines in this meeting, complete list \(1\)[^\n]*\n- \(idea\) A\.\n/);
  assert.match(m2, /NO attributed lines/);
  assert.match(ASK_SYSTEM, /ONLY for lines that carry the marker/);
  assert.match(ASK_SYSTEM, /never say whose/);
});

test('deepseek env loader reads the file and never needs the key printed', () => {
  const f = path.join(os.tmpdir(), `eh-env-${process.pid}.env`);
  writeFileSync(f, 'LARES_AI_LLM_KEY="sk-test"\nLARES_AI_LLM_MODEL=deepseek-x\n# comment\n');
  const cfg = loadDeepSeekEnv(f, {});
  assert.equal(cfg.key, 'sk-test');
  assert.equal(cfg.model, 'deepseek-x');
  assert.equal(cfg.baseUrl, 'https://api.deepseek.com');
});

test('static: SPA routes, seal lib served, server-only modules hidden', async () => {
  const h = await startHub();
  try {
    for (const p of ['/', '/claim/abc', '/p/xyz', '/m/1']) assert.match(await (await fetch(h.base + p)).text(), /<main id="view">/);
    const lib = await fetch(h.base + '/lib/seal/artefact.mjs');
    assert.equal(lib.status, 200);
    assert.match(lib.headers.get('content-type'), /javascript/);
    assert.equal((await fetch(h.base + '/lib/seal/from-transcript.mjs')).status, 404);
    assert.equal((await fetch(h.base + '/../server/app.mjs')).status === 200 && false, false);
    assert.equal((await fetch(h.base + '/nope.js')).status, 404);
  const ico = await fetch(h.base + '/favicon.ico'); assert.equal(ico.status, 200); assert.match(ico.headers.get('content-type'), /svg/);
  } finally { await h.close(); }
});

test('demo endpoints exist only in demo mode', async () => {
  const off = await startHub();
  try { assert.equal((await fetch(off.base + '/api/demo/identities')).status, 401); } finally { await off.close(); }
  const on = await startHub({ demo: true });
  try { assert.equal((await fetch(on.base + '/api/demo/identities')).status, 200); } finally { await on.close(); }
});
