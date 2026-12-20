// Ember Seal · library tests (identity, artefact crypto, chatham-plus policy, re-seal).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateIdentity, publicIdentity, checkIdentity, identityId } from '../seal/identity.mjs';
import { sealArtefact, openArtefact, verifyArtefact, publicOnly, BUCKETS, SEALED_MARK } from '../seal/artefact.mjs';
import { chathamPlus, resealFor, sealCounts } from '../seal/policy.mjs';
import { unb64u, b64u } from '../seal/util.mjs';

const NAMES = { maya: 'Maya Chen', tomas: 'Tomas Rivera', priya: 'Priya Natarajan', daniel: 'Daniel Okafor', hana: 'Hana Sato' };

// de-named items as the bridge produces them (tokens from buildPseudonyms; provenance = speaker labels)
const ITEMS = [
  { topic: 'Replication result', kind: 'fact', text: 'The retrieval model reaches [a figure] exact match on the new held-out set.', provenance: [NAMES.priya],
    sensitive: [{ placeholderText: '[a figure]', plaintext: '71.4 percent (baseline 58.9)' }], names: [] },
  { topic: 'Annotation protocol', kind: 'idea', text: 'Showing only one model\'s candidates may bias labels; [Speaker 4] confirmed the interface showed the top three.', provenance: [NAMES.hana, NAMES.daniel],
    sensitive: [], names: [{ token: '[Speaker 4]', realName: NAMES.daniel, public: false }] },
  { topic: 'Annotation protocol', kind: 'decision', text: 'A blind re-annotation of 200 items will run before any paper; owner [Speaker 5], due January 15.', provenance: [NAMES.maya],
    sensitive: [], names: [{ token: '[Speaker 5]', realName: NAMES.hana, public: false }] },
  { topic: 'Budget', kind: 'idea', text: 'Annotator money should come first; about 2,400 dollars for two outside annotators.', provenance: [NAMES.tomas], sensitive: [], names: [] },
  { topic: 'Scheduling', kind: 'fact', text: '[withheld]', provenance: [NAMES.daniel],
    sensitive: [{ placeholderText: '[withheld]', plaintext: `${NAMES.daniel} will be out next week for a family member's surgery.` }], names: [] },
  { topic: 'Reading', kind: 'todo', text: 'Read [Person 1]\'s paper on noise in human judgement.', provenance: [NAMES.tomas], sensitive: [],
    names: [{ token: '[Person 1]', realName: 'Daniel Kahneman', public: true }] },
];

async function cast() {
  const ids = {};
  for (const [k, n] of Object.entries(NAMES)) ids[k] = await generateIdentity({ name: n });
  ids.outsider = await generateIdentity({ name: 'Olive Outsider' });
  ids.attendee = await generateIdentity({ name: 'Sam Silent' });
  ids.organiser = await generateIdentity({ name: 'Orla Organiser' });
  ids.ember = await generateIdentity({ name: 'Ember' });
  return ids;
}
const rosterOf = (ids, { unclaimed = [] } = {}) => ({
  ...Object.fromEntries(Object.entries(NAMES).map(([k, n]) => [n, unclaimed.includes(k) ? null : publicIdentity(ids[k])])),
  'attendee:Sam Silent': publicIdentity(ids.attendee),
});
const meta = { meetingId: 'm1', title: 'KL weekly', date: '2026-12-15', lang: 'en', policy: 'chatham-plus', participants: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'] };

test('identity: id derivation, public identity, JSON-serialisable', async () => {
  const a = await generateIdentity({ name: 'Maya Chen' });
  assert.match(a.id, /^u_[a-z2-7]{20}$/);
  assert.equal(a.id, await identityId(a.enc.publicJwk.x, a.sig.publicJwk.x));
  const p = publicIdentity(a);
  assert.deepEqual(Object.keys(p).sort(), ['encPub', 'id', 'name', 'sigPub']);
  assert.equal(p.encPub.d, undefined);
  assert.ok(await checkIdentity(JSON.parse(JSON.stringify(p))));
  assert.equal(await checkIdentity({ ...p, id: 'u_aaaaaaaaaaaaaaaaaaaa' }), false);
});

test('round trip: outsider / participant / speaker / organiser each get the expected view', async () => {
  const ids = await cast();
  const { publicBlocks, seals } = chathamPlus({ items: ITEMS, roster: rosterOf(ids), organiser: publicIdentity(ids.organiser) });
  assert.deepEqual(sealCounts(seals), { attribution: 7, name: 2, sensitive: 2, count: 5 });
  const art = await sealArtefact({ meta, publicBlocks, seals, signer: ids.ember });
  const file = JSON.parse(JSON.stringify(art)); // survives serialisation
  assert.ok(await verifyArtefact(file));

  const out = await openArtefact(file, ids.outsider);
  assert.equal(out.verified, true);
  assert.deepEqual(out.opened, []);
  assert.deepEqual(out.attributions, []);
  assert.deepEqual(out.counts, []);
  assert.match(out.blocks[0].text, /reaches \[sealed\] exact match/);
  assert.equal(out.blocks[4].text, SEALED_MARK);
  assert.match(out.blocks[5].text, /Daniel Kahneman's paper/); // public figure stays public
  const none = await openArtefact(file, null);
  assert.deepEqual(none.blocks.map((b) => b.text), out.blocks.map((b) => b.text));

  const part = await openArtefact(file, ids.attendee); // silent attendee = participant layer
  assert.match(part.blocks[0].text, /71\.4 percent/);
  assert.match(part.blocks[1].text, /Daniel Okafor confirmed/);
  assert.match(part.blocks[4].text, /out next week/);
  assert.deepEqual(part.attributions, []);
  assert.deepEqual(part.counts, []);
  assert.ok(part.blocks[0].parts.some((x) => x.sealId && x.sealKind === 'sensitive' && /71\.4/.test(x.text)));
  assert.ok(out.blocks[0].parts.some((x) => x.sealId && x.sealKind === null && x.text === null));

  const daniel = await openArtefact(file, ids.daniel); // speaker
  assert.match(daniel.blocks[4].text, /out next week/);
  assert.deepEqual(daniel.attributions.map((x) => x.blockId), ['b2', 'b5']);
  assert.deepEqual(daniel.counts, []);

  const org = await openArtefact(file, ids.organiser);
  assert.match(org.blocks[0].text, /71\.4 percent/);
  assert.deepEqual(org.attributions, []); // Chatham: the organiser does not learn who said what
  const c = Object.fromEntries(org.counts.map((x) => [x.topic, x.speakers]));
  assert.deepEqual(c, { 'Replication result': 1, 'Annotation protocol': 3, Budget: 1, Scheduling: 1, Reading: 1 });
});

test('grep proof: artefact and outsider view contain no real name, speaker label or recipient id', async () => {
  const ids = await cast();
  const roster = rosterOf(ids);
  const { publicBlocks, seals } = chathamPlus({ items: ITEMS, roster, organiser: publicIdentity(ids.organiser) });
  const art = await sealArtefact({ meta, publicBlocks, seals, signer: ids.ember });
  const view = await openArtefact(art, ids.outsider);
  const forbidden = [...Object.values(NAMES), ...Object.values(NAMES).flatMap((n) => n.split(' ')).filter((w) => w !== 'Daniel'), 'Sam Silent', 'Orla',
    ...Object.values(roster).map((p) => p.id), ...Object.values(roster).map((p) => p.encPub.x), ...Object.values(roster).map((p) => p.sigPub.x), ids.organiser.id];
  // single first / last names are checked outside base64 fields only (a random 4-letter base64 run is not a leak)
  const textOnly = (a) => JSON.stringify({ ...a, seals: undefined, sealDigests: undefined, sig: undefined, signer: undefined });
  // 'Daniel' is excluded: the public figure Daniel Kahneman legitimately stays in the public layer
  const words = new Set(Object.values(NAMES).flatMap((n) => n.split(' ')).filter((w) => w !== 'Daniel').concat(['Sam', 'Silent', 'Orla']));
  for (const [label, blob, text] of [['artefact', JSON.stringify(art), textOnly(art)], ['public-only', JSON.stringify(publicOnly(art)), textOnly(publicOnly(art))], ['outsider view', JSON.stringify(view), JSON.stringify(view)]]) {
    for (const f of forbidden) assert.ok(!(words.has(f) ? text : blob).includes(f), `${label} contains ${f}`);
  }
  // key slots are padded: every seal has the same number of entries, whatever its audience
  assert.equal(new Set(art.seals.map((s) => s.keys.length)).size, 1);
  // seal kinds are not visible in the file
  assert.ok(!/"kind":"(?:attribution|name|sensitive|count)"/.test(JSON.stringify(art.seals)));
});

test('tamper: flipping any byte of a ciphertext or a public block fails verification', async () => {
  const ids = await cast();
  const { publicBlocks, seals } = chathamPlus({ items: ITEMS, roster: rosterOf(ids), organiser: publicIdentity(ids.organiser) });
  const art = await sealArtefact({ meta, publicBlocks, seals, signer: ids.ember });
  assert.ok(await verifyArtefact(art));
  const clone = () => JSON.parse(JSON.stringify(art));
  for (const si of [0, art.seals.length - 1]) {
    const ct = unb64u(art.seals[si].ct);
    for (const at of [0, Math.floor(ct.length / 2), ct.length - 1]) {
      const a = clone(); const b = Uint8Array.from(ct); b[at] ^= 0x01; a.seals[si].ct = b64u(b);
      assert.equal(await verifyArtefact(a), false, `ct seal ${si} byte ${at}`);
      await assert.rejects(openArtefact(a, ids.daniel), /signature invalid/);
    }
    const a = clone(); const w = unb64u(a.seals[si].keys[0].w); w[3] ^= 0x80; a.seals[si].keys[0].w = b64u(w);
    assert.equal(await verifyArtefact(a), false, 'wrapped key');
  }
  for (let i = 0; i < art.blocks[3].text.length; i += 7) {
    const a = clone(); const t = a.blocks[3].text;
    a.blocks[3].text = t.slice(0, i) + String.fromCharCode(t.charCodeAt(i) ^ 1) + t.slice(i + 1);
    assert.equal(await verifyArtefact(a), false, `block char ${i}`);
  }
  const m = clone(); m.meta.title = 'KL weekly!'; assert.equal(await verifyArtefact(m), false);
  const d = clone(); d.seals.pop(); assert.equal(await verifyArtefact(d), false, 'dropped seal');
  const x = clone(); x.extra = 1; assert.equal(await verifyArtefact(x), false, 'added field');
  const s = clone(); const sig = unb64u(s.sig); sig[10] ^= 1; s.sig = b64u(sig); assert.equal(await verifyArtefact(s), false);
  // a different signer key: verifies only when not pinned
  const other = await generateIdentity({ name: 'Mallory' });
  const forged = await sealArtefact({ meta, publicBlocks, seals, signer: other });
  assert.equal(await verifyArtefact(forged, { signer: publicIdentity(ids.ember) }), false);
  assert.equal(await verifyArtefact(art, { signer: publicIdentity(ids.ember) }), true);
});

test('publicOnly: seals stripped, still verifies, cannot be re-filled', async () => {
  const ids = await cast();
  const { publicBlocks, seals } = chathamPlus({ items: ITEMS, roster: rosterOf(ids), organiser: null });
  const art = await sealArtefact({ meta, publicBlocks, seals, signer: ids.ember });
  const p = publicOnly(art);
  assert.equal(p.publicOnly, true);
  assert.deepEqual(p.seals, []);
  assert.ok(await verifyArtefact(p));
  const v = await openArtefact(p, ids.daniel);
  assert.equal(v.publicOnly, true);
  assert.deepEqual(v.opened, []);
  assert.equal(await verifyArtefact({ ...p, seals: art.seals.slice(0, 1) }), false);
  assert.equal(await verifyArtefact({ ...p, publicOnly: false }), false);
});

test('padding: every sealed plaintext lands in a 32/128/512/2048 bucket', async () => {
  const ids = await cast();
  const lens = [0, 1, 20, 27, 28, 100, 124, 125, 500, 508, 509, 2000, 2044, 2045, 5000];
  const seals = lens.map((n, i) => ({ id: `${i + 1}`, kind: 'sensitive', plaintext: 'x'.repeat(n), recipients: [publicIdentity(ids.maya)] }));
  const art = await sealArtefact({ meta, publicBlocks: [{ id: 'b1', topic: 't', kind: 'idea', text: 'x' }], seals, signer: ids.ember });
  const sizes = art.seals.map((s) => unb64u(s.ct).length - 16); // minus the GCM tag
  for (const z of sizes) assert.ok(BUCKETS.includes(z) || z % 2048 === 0, `size ${z}`);
  assert.deepEqual([...new Set(sizes)].sort((a, b) => a - b), [32, 128, 512, 2048, 4096, 6144]);
  const v = await openArtefact(art, ids.maya);
  assert.equal(v.opened.length, lens.length);
});

test('re-seal: a speaker who claims their label later can open their attributions', async () => {
  const ids = await cast();
  const source = { v: 1, meta, items: ITEMS, speakers: Object.values(NAMES), organiserKey: null };
  const before = await resealFor(source, rosterOf(ids, { unclaimed: ['daniel'] }), { signer: ids.ember, organiser: publicIdentity(ids.organiser) });
  const v0 = await openArtefact(before, ids.daniel);
  assert.deepEqual(v0.opened, []);
  assert.equal(v0.blocks[4].text, SEALED_MARK);
  const p0 = await openArtefact(before, ids.hana);
  assert.match(p0.blocks[4].text, /out next week/); // the room still reads it
  const after = await resealFor(source, rosterOf(ids), { signer: ids.ember, organiser: publicIdentity(ids.organiser) });
  assert.ok(await verifyArtefact(after, { signer: ids.ember }));
  assert.equal(after.meta.meetingId, before.meta.meetingId);
  const v1 = await openArtefact(after, ids.daniel);
  assert.deepEqual(v1.attributions.map((x) => x.blockId), ['b2', 'b5']);
  assert.match(v1.blocks[4].text, /out next week/);
  const h = await openArtefact(after, ids.hana);
  assert.deepEqual(h.attributions.map((x) => x.blockId), ['b2']);
});
