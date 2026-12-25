// ember-hub · links flow: encrypted draft → review → publish → personal links. Nothing private on disk in the clear.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync, existsSync, utimesSync } from 'node:fs';
import { startHub, client, register, waitReady, demoTranscript, seal } from './helpers.mjs';
import { createHub, safeError } from '../server/app.mjs';
import { makeLLM } from '../server/llm.mjs';
import { parseTranscriptFile } from '../../ember/seal/transcript.mjs';

const T = demoTranscript();
const { lines: LINES, speakers: SPEAKERS } = parseTranscriptFile(T);
const TITLE = 'Weekly sync';

const filesOf = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name));
/** Everything private that must not be readable in any file: transcript lines, speaker labels, name parts, sealed texts. */
function scan(dir, { allow = '', extra = [] } = {}) {
  const needles = [...LINES.map((l) => l.text), ...SPEAKERS, ...SPEAKERS.flatMap((s) => s.split(' ')), 'surgery', '71.4', ...extra].filter((x) => x.length >= 4 && !allow.includes(x));
  const hits = [];
  for (const f of filesOf(dir)) {
    // a four-letter name turns up in half a megabyte of base64 now and then: short needles are looked for outside the ciphertext
    const raw = readFileSync(f, 'utf8'), clear = raw.replace(/[A-Za-z0-9_-]{40,}/g, '');
    for (const n of needles) if ((n.length < 7 ? clear : raw).includes(JSON.stringify(n).slice(1, -1))) hits.push(`${path.basename(f)}: ${n.slice(0, 60)}`);
  }
  return hits;
}
async function draftMeeting(h, org, orgId, { myLabel = null } = {}) {
  const { status, data } = await org.call('/api/meetings', { method: 'POST', body: { title: TITLE, date: '2026-12-14', lang: 'en', transcript: T, flow: 'links', myLabel } });
  assert.equal(status, 201);
  const m = await waitReady(org, data.id);
  assert.equal(m.status, 'review', m.error);
  const d = await org.call(`/api/meetings/${data.id}/draft`);
  return { id: data.id, m, draft: await seal.openBox(orgId, d.data.box, { context: `draft:${data.id}` }) };
}
const person = async (label) => { const seed = seal.newLinkSeed(); const identity = await seal.identityFromSeed(seed); return { seed, identity, recipient: { label, pub: seal.publicIdentity(identity) } }; };

test('links flow end to end: draft encrypted, publish, personal link, new revision, revoke; nothing private on disk or in the log', async () => {
  const logs = [], h = await startHub();
  const grab = ['log', 'warn', 'error'].map((k) => [k, console[k]]);
  await h.hub.close();
  const hub = await createHub({ dataDir: h.dataDir, llm: makeLLM({ mode: 'mock' }), log: (s) => logs.push(s) });
  const base = `http://127.0.0.1:${await hub.listen(0)}`;
  for (const [k] of grab) console[k] = (...a) => logs.push(a.join(' '));
  try {
    const org = client(base), mallory = client(base), anon = client(base);
    const orgId = await register(org, 'Organiser Account'), malloryId = await register(mallory, 'Mallory Account');
    const { id, m, draft } = await draftMeeting(h, org, orgId, { myLabel: 'Maya Chen' });
    assert.ok(id.length >= 24, 'unguessable id');
    assert.deepEqual([m.flow, m.revision, m.publishedAt, m.viewPath, m.speakers, m.claims.length, m.seatUrl], ['links', 0, null, null, SPEAKERS.length, 0, null]);
    assert.deepEqual(scan(h.dataDir), [], 'after processing');
    // the draft: only the organiser gets it, only their key opens it
    assert.equal((await mallory.call(`/api/meetings/${id}/draft`)).status, 404);
    assert.equal((await anon.call(`/api/meetings/${id}/draft`)).status, 401);
    await assert.rejects(seal.openBox(malloryId, (await org.call(`/api/meetings/${id}/draft`)).data.box, { context: `draft:${id}` }));
    assert.deepEqual([draft.decisions, draft.recipients], [[], []]);
    const review = seal.buildReview(draft.source);
    assert.equal(review.summary.lines, LINES.length);
    assert.ok(review.blocks.every((b) => Array.isArray(b.evidence)));
    // not published: nobody can fetch anything
    assert.equal((await anon.call(`/api/v/${id}`)).status, 404);
    assert.equal((await org.call(`/api/meetings/${id}/artefact`)).status, 409);
    assert.equal((await org.call(`/api/meetings/${id}/share`, { method: 'POST' })).status, 409);

    const kofi = await person('Kofi Okafor'), hana = await person('Hana Sato'), silent = await person(null);
    const surgery = review.blocks.find((b) => b.seals.some((s) => /surgery/.test(s.plaintext)));
    const decisions = [{ type: 'unseal', sealId: surgery.seals.find((s) => /surgery/.test(s.plaintext)).id }, { type: 'drop', blockId: review.blocks.at(-1).id }];
    const body = { source: draft.source, decisions, recipients: [kofi.recipient, hana.recipient, silent.recipient] };
    assert.equal((await mallory.call(`/api/meetings/${id}/publish`, { method: 'POST', body })).status, 404, 'only the organiser');
    assert.equal((await anon.call(`/api/meetings/${id}/publish`, { method: 'POST', body })).status, 401);
    const pub = await org.call(`/api/meetings/${id}/publish`, { method: 'POST', body });
    assert.equal(pub.status, 200, JSON.stringify(pub.data));
    assert.deepEqual([pub.data.revision, pub.data.path, pub.data.recipients, pub.data.blocks], [1, `/v/${id}`, 3, review.blocks.length - 1]);

    // open by link, without a session
    const link = seal.linkFor({ origin: base, meetingId: id, seed: kofi.seed });
    const p = seal.parseLink(link);
    const { ember } = (await anon.call('/api/config')).data;
    const res = await anon.call(`/api/v/${p.meetingId}`, { raw: true });
    assert.equal(res.headers.get('set-cookie'), null);
    const a1 = await res.json();
    const open = async (a, who) => seal.openArtefact(a, who, { signer: ember });
    const vK = await open(a1, await seal.identityFromSeed(p.seed)), vS = await open(a1, silent.identity), vO = await open(a1, orgId), vOut = await open(a1, null);
    assert.equal(vK.meta.revision, 1);
    assert.ok(vK.attributions.length > 0 && vK.opened.length > vS.opened.length);
    assert.ok(vS.opened.length > 0 && !vS.attributions.length && !vS.counts.length);
    assert.ok(vO.counts.length > 0 && vO.attributions.length > 0, 'the organiser gets counts and their own seat, chosen at import');
    // outsider: exactly the unsealed text, nothing else that was sealed
    const outText = JSON.stringify(vOut.blocks);
    assert.match(outText, /surgery/);
    assert.equal(vOut.opened.length, 0);
    for (const b of review.blocks) for (const s of b.seals) if (s.id !== decisions[0].sealId) assert.ok(!outText.includes(s.plaintext), `outsider reads ${s.plaintext}`);
    // the response is the artefact and nothing else; it names no recipient
    assert.deepEqual(Object.keys(a1).sort(), ['blocks', 'meta', 'sealDigests', 'seals', 'sig', 'signer', 'type', 'v']);
    assert.deepEqual(Object.keys(a1.meta).sort(), ['date', 'lang', 'meetingId', 'participants', 'policy', 'revision', 'title']);
    for (const x of [kofi.identity.id, kofi.identity.enc.publicJwk.x, orgId.enc.publicJwk.x]) assert.ok(!JSON.stringify(a1).includes(x));
    assert.ok(a1.seals.every((s) => s.keys.length === 8));
    // disk: the public layer may quote the transcript (it is published); everything else must be gone
    assert.deepEqual(scan(h.dataDir, { allow: outText }), [], 'after publishing');
    for (const x of [kofi.seed, hana.seed]) assert.ok(filesOf(h.dataDir).every((f) => !readFileSync(f, 'utf8').includes(x)), 'no link key on the server');

    // tampering: the file, and the source sent back for publishing
    await assert.rejects(open({ ...a1, meta: { ...a1.meta, revision: 9 } }, null), /signature invalid/);
    await assert.rejects(open({ ...a1, blocks: a1.blocks.map((b, i) => (i ? b : { ...b, text: 'forged' })) }, null), /signature invalid/);
    const forged = structuredClone(draft.source); forged.items[0].text = 'forged claim';
    assert.deepEqual((await org.call(`/api/meetings/${id}/publish`, { method: 'POST', body: { ...body, source: forged } })), { status: 409, data: { error: 'source_mismatch' } });

    // re-publish from what the server kept (encrypted): add one person, remove Hana
    const again = await seal.openBox(orgId, (await org.call(`/api/meetings/${id}/draft`)).data.box, { context: `draft:${id}` });
    assert.deepEqual([again.source, again.decisions, again.recipients.map((r) => r.label)], [draft.source, decisions, ['Kofi Okafor', 'Hana Sato', null]]);
    const tomas = await person('Tomas Rivera');
    const pub2 = await org.call(`/api/meetings/${id}/publish`, { method: 'POST', body: { ...again, recipients: [...again.recipients.filter((r) => r.label !== 'Hana Sato'), tomas.recipient] } });
    assert.equal(pub2.data.revision, 2);
    const a2 = (await anon.call(`/api/v/${id}`)).data;
    assert.equal((await open(a2, hana.identity)).opened.length, 0, 'removed: opens nothing in the new revision');
    assert.ok((await open(a2, tomas.identity)).attributions.length > 0);
    assert.ok((await open(a2, kofi.identity)).attributions.length > 0, 'an old link keeps working');
    assert.ok((await open(a1, hana.identity)).opened.length > 0, 'the old file still opens for her (documented)');
    assert.deepEqual(scan(h.dataDir, { allow: outText }), [], 'after re-publishing');

    // notes: opaque box
    assert.equal((await org.call(`/api/meetings/${id}/notes`, { method: 'PUT', body: { box: { seeds: [kofi.seed] } } })).status, 400);
    const notes = await seal.sealBox(orgId, { seeds: [kofi.seed] }, { context: `notes:${id}` });
    assert.equal((await org.call(`/api/meetings/${id}/notes`, { method: 'PUT', body: { box: notes } })).status, 200);
    assert.equal((await mallory.call(`/api/meetings/${id}/notes`, { method: 'PUT', body: { box: notes } })).status, 404);
    assert.deepEqual((await org.call(`/api/meetings/${id}/draft`)).data.notes, notes);

    assert.ok(logs.some((l) => /published, revision 2/.test(l)));
    for (const l of logs) for (const n of [...LINES.map((x) => x.text), ...SPEAKERS]) assert.ok(!l.includes(n), `log: ${l}`);

    // delete removes every file
    assert.equal((await mallory.call(`/api/meetings/${id}`, { method: 'DELETE' })).status, 404);
    assert.equal((await org.call(`/api/meetings/${id}`, { method: 'DELETE' })).status, 200);
    assert.ok(!filesOf(h.dataDir).some((f) => f.includes(id)));
    assert.equal((await anon.call(`/api/v/${id}`)).status, 404);
  } finally { for (const [k, f] of grab) console[k] = f; await hub.close(); rmSync(h.dataDir, { recursive: true, force: true }); }
});

test('publish refuses bad decisions and recipients, and changes nothing when it does', async () => {
  const h = await startHub();
  try {
    const org = client(h.base), orgId = await register(org, 'Organiser Account');
    const { id, draft } = await draftMeeting(h, org, orgId);
    const kofi = await person('Kofi Okafor'), P = kofi.recipient.pub;
    const go = async (over) => (await org.call(`/api/meetings/${id}/publish`, { method: 'POST', body: { source: draft.source, decisions: [], recipients: [], ...over } }));
    const zero = { ...P, encPub: { ...P.encPub, x: 'A'.repeat(43) } };
    for (const [over, status, data] of [
      [{ source: null }, 400, { error: 'bad_source' }],
      [{ decisions: 'x' }, 400, { error: 'bad_decision', code: 'bad_decisions', index: null }],
      [{ decisions: [{ type: 'drop', blockId: 'b1' }, { type: 'unseal', sealId: 'nope' }] }, 400, { error: 'bad_decision', code: 'unknown_seal', index: 1 }],
      [{ decisions: draft.source.items.map((it) => ({ type: 'drop', blockId: it.id })) }, 400, { error: 'nothing_to_publish' }],
      [{ recipients: {} }, 400, { error: 'bad_recipient', code: 'bad_list', index: null }],
      [{ recipients: [{ label: 'Nobody', pub: P }] }, 400, { error: 'bad_recipient', code: 'unknown_label', index: 0 }],
      [{ recipients: [{ label: '__proto__', pub: P }] }, 400, { error: 'bad_recipient', code: 'unknown_label', index: 0 }],
      [{ recipients: [kofi.recipient, { label: null, pub: P }] }, 400, { error: 'bad_recipient', code: 'duplicate_key', index: 1 }],
      [{ recipients: [kofi.recipient, { ...(await person('Kofi Okafor')).recipient }] }, 400, { error: 'bad_recipient', code: 'duplicate_label', index: 1 }],
      [{ recipients: [{ label: null }] }, 400, { error: 'bad_recipient', code: 'bad_key', index: 0 }],
      [{ recipients: [{ label: null, pub: zero }] }, 400, { error: 'bad_recipient', code: 'bad_key', index: 0 }],
      [{ recipients: [{ label: null, pub: { ...P, id: 'u_forged' } }] }, 400, { error: 'bad_recipient', code: 'bad_key', index: 0 }],
    ]) assert.deepEqual(await go(over), { status, data }, JSON.stringify(data));
    assert.equal((await org.call(`/api/meetings/${id}`)).data.status, 'review');
    assert.equal((await go({})).data.revision, 1, 'publishing to nobody but the organiser is allowed');
    // the seats of the old flow do not exist here
    assert.equal((await org.call(`/api/meetings/${id}/speakers/${encodeURIComponent('Kofi Okafor')}/reset`, { method: 'POST' })).status, 404);
  } finally { await h.close(); }
});

test('links flow: a crash is recovered, a failure keeps no model text, leftover plaintext is swept', async () => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'ember-hub-links-')), M = path.join(dataDir, 'meetings');
  try {
    const bad = { mode: 'x', ask: null, gate: { chat: async () => { throw new Error('Unexpected token \'S\', "Sato said s"... is not valid JSON'); } } };
    let hub = await createHub({ dataDir, llm: { ...bad, gate: null } });
    let c = client(`http://127.0.0.1:${await hub.listen(0)}`);
    const orgId = await register(c, 'Organiser Account');
    const { id } = await draftMeeting({ dataDir }, c, orgId);
    await hub.close();
    // crash in the middle of processing: status + transcript on disk, plus an old interrupted write
    const rec = JSON.parse(readFileSync(path.join(M, `${id}.json`), 'utf8'));
    writeFileSync(path.join(M, `${id}.json`), JSON.stringify({ ...rec, status: 'processing', sourceDigest: null }));
    writeFileSync(path.join(M, `${id}.transcript.json`), JSON.stringify({ lines: LINES, organiserLabel: null }));
    const tmp = path.join(M, `other.transcript.json.123.tmp`);
    writeFileSync(tmp, T); utimesSync(tmp, new Date(0), new Date(0));
    hub = await createHub({ dataDir, llm: { ...bad, gate: null } });
    c = client(`http://127.0.0.1:${await hub.listen(0)}`);
    const end = Date.now() + 60_000;
    while (JSON.parse(readFileSync(path.join(M, `${id}.json`), 'utf8')).status === 'processing') { assert.ok(Date.now() < end); await new Promise((r) => setTimeout(r, 50)); }
    await new Promise((r) => setTimeout(r, 50));
    await hub.close();
    assert.equal(JSON.parse(readFileSync(path.join(M, `${id}.json`), 'utf8')).status, 'review');
    assert.ok(!existsSync(tmp));
    assert.deepEqual(scan(dataDir), []);
    // crash between "review" and the delete: the next start deletes the transcript
    writeFileSync(path.join(M, `${id}.transcript.json`), JSON.stringify({ lines: LINES }));
    hub = await createHub({ dataDir, llm: { ...bad, gate: null } });
    assert.deepEqual(scan(dataDir), []);
    hub.server.close();
    assert.equal(safeError(new Error('Unexpected token \'S\', "Sato said s"... is not valid JSON')), 'LLM returned invalid JSON');
    assert.equal(safeError(new Error('LLM HTTP 400: your input "Sato said"')), 'LLM HTTP 400');
    assert.equal(safeError(new Error('Sato said')), 'processing_failed');
  } finally { rmSync(dataDir, { recursive: true, force: true }); }
});

test('migration: a meeting of the old flow still opens; converting it deletes the plaintext and keeps its readers', async () => {
  const h = await startHub();
  try {
    const org = client(h.base), kofi = client(h.base), anon = client(h.base);
    const orgId = await register(org, 'Organiser Account'), kofiId = await register(kofi, 'K Account');
    const { data } = await org.call('/api/meetings', { method: 'POST', body: { title: TITLE, lang: 'en', transcript: T } });
    const id = data.id, m = await waitReady(org, id);
    assert.deepEqual([m.status, m.flow], ['ready', 'legacy']);
    const src = path.join(h.dataDir, 'meetings', `${id}.source.json`);
    assert.ok(!('lines' in JSON.parse(readFileSync(src, 'utf8'))), 'the old flow does not start keeping the transcript');
    // a record written before this version has no `flow` at all
    const recF = path.join(h.dataDir, 'meetings', `${id}.json`), rec = JSON.parse(readFileSync(recF, 'utf8'));
    delete rec.flow; writeFileSync(recF, JSON.stringify(rec));
    await kofi.call(`/api/claim/${m.claims.find((c) => c.label === 'Kofi Okafor').url.split('/claim/')[1]}`, { method: 'POST' });
    const before = await seal.openArtefact((await kofi.call(`/api/meetings/${id}/artefact`)).data, kofiId);
    assert.ok(before.attributions.length > 0);
    assert.equal((await anon.call(`/api/v/${id}`)).status, 404, 'an old meeting is not opened to link holders');
    assert.equal((await kofi.call(`/api/meetings/${id}/convert`, { method: 'POST' })).status, 404);

    const conv = await org.call(`/api/meetings/${id}/convert`, { method: 'POST' });
    assert.deepEqual([conv.status, conv.data.flow, conv.data.status, conv.data.speakers], [200, 'links', 'ready', SPEAKERS.length]);
    assert.ok(!existsSync(src));
    const a = (await kofi.call(`/api/meetings/${id}/artefact`)).data;
    assert.deepEqual(scan(h.dataDir, { allow: JSON.stringify(a.blocks) }), []);
    assert.deepEqual((await seal.openArtefact(a, kofiId)).attributions, before.attributions, 'still opens as before');
    const draft = await seal.openBox(orgId, (await org.call(`/api/meetings/${id}/draft`)).data.box, { context: `draft:${id}` });
    assert.deepEqual(draft.recipients.map((r) => r.label), ['Kofi Okafor']);
    assert.ok(seal.buildReview(draft.source).blocks.length > 0);
    const pub = await org.call(`/api/meetings/${id}/publish`, { method: 'POST', body: draft });
    assert.equal(pub.status, 200, JSON.stringify(pub.data));
    assert.ok((await seal.openArtefact((await anon.call(`/api/v/${id}`)).data, kofiId)).attributions.length > 0);
  } finally { await h.close(); }
});

test('the browser gets every module the review and links need, and none of the server-only ones', async () => {
  const h = await startHub();
  try {
    const seen = new Set(), todo = ['review.mjs', 'link.mjs', 'box.mjs', 'policy.mjs'];
    while (todo.length) {
      const f = todo.pop(); if (seen.has(f)) continue; seen.add(f);
      const r = await fetch(`${h.base}/lib/seal/${f}`), src = await r.text();
      assert.equal(r.status, 200, f);
      for (const x of src.matchAll(/^(?:import|export)[^'"\n]* from '([^']+)'/gm)) { assert.match(x[1], /^\.\/[\w-]+\.mjs$/, `${f} imports ${x[1]}`); todo.push(x[1].slice(2)); }
    }
    for (const f of ['from-transcript.mjs', 'env.mjs', 'cli.mjs']) assert.equal((await fetch(`${h.base}/lib/seal/${f}`)).status, 404);
  } finally { await h.close(); }
});
