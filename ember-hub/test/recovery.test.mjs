// ember-hub · startup recovery of meetings stuck in "processing", Retry, and the first-run demo meeting.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { createHub } from '../server/app.mjs';
import { makeLLM } from '../server/llm.mjs';
import { parseTranscript } from '../../ember/seal/transcript.mjs';
import { client, register, waitReady, demoTranscript } from './helpers.mjs';

const steps = () => ['parse', 'dename', 'minutes', 'seal'].map((name) => ({ name, state: name === 'parse' ? 'done' : name === 'dename' ? 'active' : 'pending' }));
const meeting = (id, ownerId, speakers, status = 'processing') => ({ id, title: `M ${id}`, date: '2026-12-15', lang: 'en', ownerId, status, createdAt: new Date().toISOString(), seatToken: `seat-${id}`, shareToken: null,
  speakers: speakers.map((label) => ({ label, token: `${id}-${label.replace(/\W/g, '')}`, claimedBy: null })), attendees: [], steps: steps(), format: 'plain' });

test('recovery: a stuck meeting with its transcript is resumed; one without is marked failed; Retry re-runs a failed one', async () => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'ember-hub-recovery-'));
  try {
    let hub = await createHub({ dataDir, llm: makeLLM({ mode: 'mock' }) });
    let c = client(`http://127.0.0.1:${await hub.listen(0)}`);
    await register(c, 'Maya Chen');
    const { data: me } = await c.call('/api/me');
    await hub.close();

    const lines = parseTranscript(demoTranscript());
    const speakers = [...new Set(lines.map((l) => l.speaker))];
    const M = path.join(dataDir, 'meetings');
    writeFileSync(path.join(M, 'stuck1.json'), JSON.stringify(meeting('stuck1', me.user.id, speakers)));
    writeFileSync(path.join(M, 'stuck1.transcript.json'), JSON.stringify({ lines, organiserLabel: 'Maya Chen' }));
    writeFileSync(path.join(M, 'stuck2.json'), JSON.stringify(meeting('stuck2', me.user.id, speakers)));
    writeFileSync(path.join(M, 'failed3.json'), JSON.stringify({ ...meeting('failed3', me.user.id, speakers, 'error'), error: 'boom' }));
    writeFileSync(path.join(M, 'failed3.transcript.json'), JSON.stringify({ lines, organiserLabel: null }));

    const logs = [];
    hub = await createHub({ dataDir, llm: makeLLM({ mode: 'mock' }), log: (s) => logs.push(s) });
    await hub.listen(0);
    const ready = await new Promise((resolve, reject) => {
      const end = Date.now() + 60_000;
      const tick = () => { const m = JSON.parse(String(readMeeting(M, 'stuck1'))); if (m.status !== 'processing') return resolve(m); if (Date.now() > end) return reject(new Error('timeout')); setTimeout(tick, 100); };
      tick();
    });
    assert.equal(ready.status, 'ready');
    assert.ok(!existsSync(path.join(M, 'stuck1.transcript.json')), 'transcript deleted once sealed');
    assert.ok(existsSync(path.join(M, 'stuck1.artefact.json')));
    const s2 = JSON.parse(String(readMeeting(M, 'stuck2')));
    assert.equal(s2.status, 'error');
    assert.equal(s2.error, 'interrupted');
    assert.ok(logs.some((l) => /resumed/.test(l)) && logs.some((l) => /interrupted/.test(l)));
    await hub.close();
  } finally { rmSync(dataDir, { recursive: true, force: true }); }
});

const readMeeting = (dir, id) => readFileSync(path.join(dir, `${id}.json`), 'utf8');

test('retry endpoint and first-run demo meeting (owner only)', async () => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'ember-hub-retry-'));
  try {
    const hub = await createHub({ dataDir, llm: makeLLM({ mode: 'mock' }) });
    const base = `http://127.0.0.1:${await hub.listen(0)}`;
    const org = client(base), other = client(base);
    await register(org, 'New User');
    await register(other, 'Someone Else');
    // first run: one click imports the demo transcript, the user is the organiser and the chair's seat is theirs
    const { status, data } = await org.call('/api/meetings/sample', { method: 'POST', body: { lang: 'en' } });
    assert.equal(status, 201);
    const m = await waitReady(org, data.id);
    assert.deepEqual([m.status, m.flow, m.role], ['review', 'links', 'organiser']); // new meetings wait for the organiser
    assert.equal(m.label, null); // the chair's seat is only in the encrypted draft
    assert.equal((await org.call(`/api/meetings/${data.id}/retry`, { method: 'POST' })).status, 409); // not failed
    // a failed meeting with a stored transcript: Retry re-runs it; nobody but the owner may retry
    const M = path.join(dataDir, 'meetings');
    const f = JSON.parse(readMeeting(M, data.id));
    writeFileSync(path.join(M, `${data.id}.json`), JSON.stringify({ ...f, status: 'error', error: 'boom' }));
    writeFileSync(path.join(M, `${data.id}.transcript.json`), JSON.stringify({ lines: parseTranscript(demoTranscript()), organiserLabel: 'Maya Chen' }));
    assert.equal((await other.call(`/api/meetings/${data.id}/retry`, { method: 'POST' })).status, 404);
    const r = await org.call(`/api/meetings/${data.id}/retry`, { method: 'POST' });
    assert.equal(r.status, 200);
    assert.equal(r.data.status, 'processing');
    assert.equal((await waitReady(org, data.id)).status, 'review');
    await hub.close();
  } finally { rmSync(dataDir, { recursive: true, force: true }); }
});
