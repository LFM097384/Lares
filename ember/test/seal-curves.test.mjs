// Ember Seal · curves: published vectors, and native ↔ pure-JavaScript in both directions (same keys, same files, same links).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { forceCurves, curvesInUse, x25519Public, x25519With, ed25519Public, ed25519Sign, ed25519Verify, newSecret } from '../seal/curves.mjs';
import { generateIdentity, publicIdentity } from '../seal/identity.mjs';
import { identityFromSeed, newLinkSeed } from '../seal/link.mjs';
import { sealArtefact, openArtefact, verifyArtefact, publicOnly } from '../seal/artefact.mjs';
import { sealBox, openBox } from '../seal/box.mjs';

const un = (h) => new Uint8Array(Buffer.from(h, 'hex')), hex = (b) => Buffer.from(b).toString('hex');
const KINDS = ['native', 'js'];
afterEach(() => forceCurves(null));

test('vendored noble-curves is the file its checksum names', () => {
  const dir = new URL('../seal/vendor/', import.meta.url), file = readFileSync(new URL('noble-curves-25519.mjs', dir), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(readFileSync(new URL('CHECKSUM', dir), 'utf8').split(' ')[0], createHash('sha256').update(file).digest('hex'));
  assert.match(readFileSync(new URL('LICENSE', dir), 'utf8'), /MIT License[\s\S]*Paul Miller/);
  assert.doesNotMatch(file, /\beval\(|new Function|WebAssembly|https?:\/\//, 'the hosted site forbids these');
});

test('RFC 7748: X25519 vectors, §5.2 and §6.1, including the iterated one', async () => {
  for (const k of KINDS) {
    forceCurves(k);
    for (const [d, u, out] of [
      ['a546e36bf0527c9d3b16154b82465edd62144c0ac1fc5a18506a2244ba449ac4', 'e6db6867583030db3594c1a424b15f7c726624ec26b3353b10a903a6d0ab1c4c', 'c3da55379de9c6908e94ea4df28d084f32eccf03491c71f754b4075577a28552'],
      ['4b66e9d4d1b4673c5ad22691957d6af5c11b6421e0ea01d42ca4169e7918ba0d', 'e5210f12786811d3f4b7959d0538ae2c31dbe7106fc03c3efc4cd549c715a493', '95cbde9476e8907d7aade45cb4b873f88b595a68799fa152e6f8f7647aac7957'],
    ]) assert.equal(hex(await (await x25519With(un(d)))(un(u))), out, k);
    const a = un('77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a'), b = un('5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb');
    const A = await x25519Public(a), B = await x25519Public(b), K = '4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742';
    assert.deepEqual([hex(A), hex(B)], ['8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a', 'de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f']);
    assert.deepEqual([hex(await (await x25519With(a))(B)), hex(await (await x25519With(b))(A))], [K, K]);
    let s = un(`09${'00'.repeat(31)}`), u = s; // §5.2: after 1 and after 1,000 iterations
    for (let i = 1; i <= 1000; i++) { [s, u] = [await (await x25519With(s))(u), s]; if (i === 1) assert.equal(hex(s), '422c8e7a6227d7bca1350b3e2bb7279f7897b87bb6854b783c60e80311ae3079'); }
    assert.equal(hex(s), '684cf59ba83309552800ef566f2f4d3c1c3887c49360e3875f2eb94d99532c51', k);
    await assert.rejects(async () => (await x25519With(a))(new Uint8Array(32)), `${k}: a low-order point gives no shared secret`);
    await assert.rejects(x25519Public(new Uint8Array(31)), /bad X25519 key/);
  }
});

test('RFC 8032: Ed25519 TEST 1, 2, 3; altered, truncated and non-canonical signatures fail', async () => {
  const L = 2n ** 252n + 27742317777372353535851937790883648493n;
  for (const k of KINDS) {
    forceCurves(k);
    for (const [d, pub, msg, sig] of [
      ['9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60', 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a', '', 'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b'],
      ['4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb', '3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c', '72', '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00'],
      ['c5aa8df43f9f837bedb7442f31dcb7b166d38535076f094b85ce3a2e0b4458f7', 'fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025', 'af82', '6291d657deec24024827e69c3abe01a30ce548a284743a445e3680d7db5ac3ac18ff9b538d16f290ae67f760984dc6594a7c15e9716ed28dc027beceea1ec40a'],
    ]) {
      assert.equal(hex(await ed25519Public(un(d))), pub, k);
      assert.equal(hex(await ed25519Sign(un(d), un(msg))), sig, k);
      assert.equal(await ed25519Verify(un(pub), un(sig), un(msg)), true);
      assert.equal(await ed25519Verify(un(pub), un(sig), un(`${msg}00`)), false);
      const flip = un(sig); flip[40] ^= 1; assert.equal(await ed25519Verify(un(pub), flip, un(msg)), false);
      assert.equal(await ed25519Verify(un(pub), un(sig).subarray(1), un(msg)), false);
      // S + L is the same equation in another encoding: RFC 8032 rejects it
      const S = BigInt(`0x${hex(un(sig).slice(32).reverse())}`) + L, big = un(sig); big.set(un(S.toString(16).padStart(64, '0')).reverse(), 32);
      assert.equal(await ed25519Verify(un(pub), big, un(msg)), false, `${k}: S ≥ L`);
    }
  }
});

test('native and fallback agree on random keys', async () => {
  for (let i = 0; i < 40; i++) {
    const d = newSecret(), e = newSecret(), msg = newSecret(), out = {};
    for (const k of KINDS) { forceCurves(k); const X = await x25519Public(d), E = await ed25519Public(d); out[k] = [X, E, await (await x25519With(e))(X), await ed25519Sign(d, msg)].map(hex); }
    assert.deepEqual(out.native, out.js);
  }
});

test('cross-opening: links, files and boxes made on one side open on the other', async () => {
  const seed = newLinkSeed(), PINNED = 'u_ltfdcto4o3jhii65wt6o';
  for (const [make, read] of [['native', 'js'], ['js', 'native']]) {
    forceCurves(make);
    const me = await identityFromSeed(seed), org = await generateIdentity({ name: 'org' }), ember = await generateIdentity({ name: 'Ember' });
    assert.equal((await identityFromSeed('A'.repeat(43))).id, PINNED);
    const a = await sealArtefact({ meta: { title: '周会' }, publicBlocks: [{ id: 'b1', topic: 't', kind: 'idea', text: 'x ⟦s1⟧' }], seals: [{ id: '1', kind: 'sensitive', plaintext: '会内 secret', recipients: [publicIdentity(me)] }], signer: ember, slots: 8 });
    const box = await sealBox(publicIdentity(org), { n: '机密' }, { context: 'draft:1' });
    forceCurves(read);
    assert.deepEqual(await curvesInUse(), { X25519: read, Ed25519: read });
    assert.deepEqual(await identityFromSeed(seed), me);
    assert.equal((await openArtefact(a, me, { signer: publicIdentity(ember) })).blocks[0].text, 'x 会内 secret');
    assert.equal((await openArtefact(a, await generateIdentity())).blocks[0].text, 'x [sealed]');
    assert.ok(await verifyArtefact(publicOnly(a)));
    assert.equal(await verifyArtefact({ ...a, meta: { title: 'forged' } }), false);
    assert.deepEqual(await openBox(org, box, { context: 'draft:1' }), { n: '机密' });
    await assert.rejects(openBox(me, box, { context: 'draft:1' }));
  }
});

test('feature detection: a browser with only one of the two, with neither, or with a wrong one', async () => {
  const s = Object.getPrototypeOf(crypto.subtle), importKey = s.importKey, deriveBits = s.deriveBits;
  const lacking = (algs) => { s.importKey = function (f, k, a, ...r) { return algs.includes(a?.name ?? a) ? Promise.reject(new DOMException('Unrecognized name.', 'NotSupportedError')) : importKey.call(this, f, k, a, ...r); }; forceCurves(null); };
  try {
    assert.deepEqual(await (forceCurves(null), curvesInUse()), { X25519: 'native', Ed25519: 'native' });
    lacking(['Ed25519']); assert.deepEqual(await curvesInUse(), { X25519: 'native', Ed25519: 'js' }); // Chrome 133 to 136
    lacking(['Ed25519', 'X25519']); assert.deepEqual(await curvesInUse(), { X25519: 'js', Ed25519: 'js' });
    s.importKey = importKey;
    s.deriveBits = async function (a, ...r) { const out = new Uint8Array(await deriveBits.call(this, a, ...r)); if (a.name === 'X25519') out[0] ^= 1; return out; };
    forceCurves(null); assert.equal((await curvesInUse()).X25519, 'js', 'a wrong answer is as good as none');
  } finally { s.importKey = importKey; s.deriveBits = deriveBits; }
});
