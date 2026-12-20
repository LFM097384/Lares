// Ember Seal · CLI: keygen → seal --mock → open (offline gate).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from '../seal/cli.mjs';

const DEMO = fileURLToPath(new URL('../seal/demo/kl-weekly.txt', import.meta.url));

test('cli: keygen, seal --mock, open as speaker and as nobody', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ember-seal-'));
  try {
    const io = () => { const o = { s: '', e: '' }; return { o, io: { out: (x) => { o.s += x; }, err: (x) => { o.e += x; } } }; };
    for (const n of ['Maya Chen', 'Hana Sato']) { const k = io(); assert.equal(await main(['keygen', n, '--out', dir], k.io), 0); assert.match(k.o.s, /^u_[a-z2-7]{20} /); }
    const out = join(dir, 'm.sealed.json'), src = join(dir, 'm.source.json');
    const s = io();
    assert.equal(await main(['seal', DEMO, '--ids', dir, '--mock', '--organiser', 'Maya Chen', '--out', out, '--source', src, '--date', '2026-12-15'], s.io), 0);
    assert.ok(existsSync(join(dir, 'ember.json')) && existsSync(src));
    assert.match(s.o.e, /seals \{"attribution":\d+,"name":\d+,"sensitive":\d+,"count":\d+\}/);
    const art = readFileSync(out, 'utf8');
    for (const n of ['Maya Chen', 'Hana Sato', 'Kofi Okafor', 'Tomas Rivera', 'Priya Natarajan']) assert.ok(!art.includes(n));
    const h = io();
    assert.equal(await main(['open', out, '--as', join(dir, 'hana-sato.json')], h.io), 0);
    assert.match(h.o.s, /You contributed to this point/);
    const m = io();
    assert.equal(await main(['open', out, '--as', join(dir, 'maya-chen.json')], m.io), 0);
    assert.match(m.o.s, /people? spoke on this topic/);
    const n = io();
    assert.equal(await main(['open', out, '--as', 'none'], n.io), 0);
    assert.doesNotMatch(n.o.s, /You contributed|spoke on this topic/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
