// Ember Seal · personal links (seed → identity), private boxes, and slots that do not reveal the audience size.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newLinkSeed, identityFromSeed, linkFor, parseLink } from '../seal/link.mjs';
import { sealBox, openBox, isBox } from '../seal/box.mjs';
import { generateIdentity, publicIdentity, checkIdentity } from '../seal/identity.mjs';
import { sealArtefact, openArtefact } from '../seal/artefact.mjs';
import { unb64u } from '../seal/util.mjs';

const ZERO = 'A'.repeat(43);
const PINNED = ['u_ltfdcto4o3jhii65wt6o', 'Tt7vKbwNeifospuT96t6Sg42LyQpK3rFbNX8ei21ixI', 'CzXyJWpmLtTnxZqP9dEYEFbRBDnDNamAJeXArIboFuM'];

test('seed identity: deterministic, pinned vector, different seeds differ', async () => {
  const seed = newLinkSeed();
  assert.match(seed, /^[A-Za-z0-9_-]{43}$/);
  const a = await identityFromSeed(seed), b = await identityFromSeed(unb64u(seed), { name: 'x' });
  assert.deepEqual({ ...b, name: '' }, a);
  assert.ok(await checkIdentity(a));
  assert.notEqual((await identityFromSeed(newLinkSeed())).id, a.id);
  // pinned: changing the derivation would silently break every link already sent
  const z = await identityFromSeed(ZERO);
  assert.deepEqual([z.id, z.enc.publicJwk.x, z.sig.publicJwk.x], PINNED);
  for (const bad of ['', 'abc', `${ZERO}A`, 'A'.repeat(42) + 'B', null, new Uint8Array(31), '!'.repeat(43)]) await assert.rejects(identityFromSeed(bad), /bad link seed/);
});

test('seed identity: seals to it open, and its signing key signs', async () => {
  const me = await identityFromSeed(newLinkSeed()), other = await identityFromSeed(newLinkSeed()), ember = await generateIdentity({ name: 'Ember' });
  const a = await sealArtefact({ meta: { title: 'T' }, publicBlocks: [{ id: 'b1', topic: 't', kind: 'idea', text: 'x ⟦s1⟧' }], seals: [{ id: '1', kind: 'sensitive', plaintext: 'secret', recipients: [publicIdentity(me)] }], signer: ember });
  assert.equal((await openArtefact(a, me)).blocks[0].text, 'x secret');
  assert.equal((await openArtefact(a, other)).blocks[0].text, 'x [sealed]');
  const s = crypto.subtle, data = new Uint8Array([1, 2, 3]);
  const sig = await s.sign('Ed25519', await s.importKey('jwk', me.sig.privateJwk, 'Ed25519', false, ['sign']), data);
  assert.ok(await s.verify('Ed25519', await s.importKey('jwk', me.sig.publicJwk, 'Ed25519', false, ['verify']), sig, data));
});

test('links: round trip, tolerant of surroundings, strict about the key', () => {
  const seed = newLinkSeed(), meetingId = 'Ab_-9xyz';
  const l = linkFor({ origin: 'http://localhost:4180/', meetingId, seed });
  assert.equal(l, `http://localhost:4180/v/${meetingId}#k=${seed}`);
  assert.deepEqual(parseLink(l), { meetingId, seed });
  assert.deepEqual(parseLink(new URL(l)), { meetingId, seed });
  assert.deepEqual(parseLink(linkFor({ meetingId, seed })), { meetingId, seed });
  assert.equal(new URL(l).pathname.includes(seed) || new URL(l).search.includes(seed), false, 'the key is only in the fragment');
  for (const bad of ['', null, `/v/${meetingId}`, `/v/${meetingId}#k=${seed.slice(1)}`, `/m/${meetingId}#k=${seed}`, `/v/${meetingId}?k=${seed}`]) assert.equal(parseLink(bad), null);
  // what chat apps and mail programs do to a link
  for (const s of [`/v/${meetingId}?from=singlemessage&isappinstalled=0#k=${seed}`, `${l}&from=groupmessage`, l.replace('#', '%23'), l.replace('#k=', '%23k%3D'), `你好，这是你的那一份：\n${l}\n谁拿到都能打开。`, `${l}。请查收`, `<${l}>`,
    l.replace('#k=', '#k=\u200b'), `> ${l.slice(0, -20)}\n> ${l.slice(-20)}`]) assert.deepEqual(parseLink(s), { meetingId, seed }, s);
  assert.throws(() => linkFor({ meetingId: '../x', seed }), /bad meeting id/);
});

test('box: opens for one identity and one context; altered or foreign boxes fail', async () => {
  const me = await generateIdentity({ name: 'me' }), other = await generateIdentity({ name: 'other' });
  const value = { text: '机密 secret', n: [1, 2] };
  const box = await sealBox(publicIdentity(me), value, { context: 'draft:1' });
  assert.ok(isBox(box) && !JSON.stringify(box).includes('secret'));
  assert.deepEqual(await openBox(me, box, { context: 'draft:1' }), value);
  await assert.rejects(openBox(other, box, { context: 'draft:1' }));
  await assert.rejects(openBox(me, box, { context: 'draft:2' }));
  const flip = (s) => (s[5] === 'A' ? 'B' : 'A');
  for (const k of ['epk', 'iv', 'ct']) await assert.rejects(openBox(me, { ...box, [k]: box[k].slice(0, 5) + flip(box[k]) + box[k].slice(6) }, { context: 'draft:1' }));
  for (const bad of [null, {}, { ...box, plaintext: 'x' }, { ...box, ct: 'not base64!' }]) assert.equal(isBox(bad), false);
});

test('dummy key slots look like real ones: every epk is a valid X25519 public key', async () => {
  const me = await generateIdentity({ name: 'me' }), ember = await generateIdentity({ name: 'Ember' });
  const a = await sealArtefact({ publicBlocks: [], seals: [1, 2, 3].map((i) => ({ id: `${i}`, kind: 'sensitive', plaintext: 'x', recipients: [me] })), signer: ember, slots: 16 });
  const P = 2n ** 255n - 19n, A = 486662n;
  const pow = (b, e) => { let r = 1n; for (b %= P; e; e >>= 1n, b = (b * b) % P) if (e & 1n) r = (r * b) % P; return r; };
  for (const s of a.seals) {
    assert.equal(s.keys.length, 16);
    for (const k of s.keys) {
      const x = BigInt(`0x${Buffer.from(unb64u(k.epk)).reverse().toString('hex')}`);
      assert.ok(x < P, 'high bit clear, reduced');
      assert.equal(pow((x * x % P * x + A * x % P * x + x) % P, (P - 1n) / 2n), 1n, 'on the curve, not on its twist');
    }
  }
});
