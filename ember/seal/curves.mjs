// Ember Seal · X25519 and Ed25519 on raw 32-byte keys (isomorphic).
//
// WebCrypto has X25519 since Chrome 133, Firefox 130, Safari 17 and Ed25519 since Chrome 137, Firefox 129, Safari 17.
// People open personal links in older browsers and in the ones inside chat apps, so each algorithm is tried once against
// a published test vector; if the native one is missing or wrong, the vendored noble-curves is loaded instead. Keys,
// signatures and shared secrets are the same bytes either way: what one side seals, the other opens.
// AES-GCM, AES-KW, HKDF and SHA-256 always come from WebCrypto.
import { subtle, randomBytes, unb64u } from './util.mjs';

const hex = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)));
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const sized = (b, n, what) => { if (!(b instanceof Uint8Array) || b.length !== n) throw new Error(`bad ${what}`); return b; };

// WebCrypto has no raw import for PRIVATE keys, and a JWK needs the public half we may not have yet. PKCS8 (RFC 8410)
// carries only the 32 secret bytes; exporting the key as JWK then gives the public half.
const PKCS8 = { X25519: hex('302e020100300506032b656e04220420'), Ed25519: hex('302e020100300506032b657004220420') };
const secretKey = (alg, d, use, extractable = false) => subtle().importKey('pkcs8', new Uint8Array([...PKCS8[alg], ...d]), { name: alg }, extractable, [use]);
const publicHalf = async (alg, d, use) => unb64u((await subtle().exportKey('jwk', await secretKey(alg, d, use, true))).x);

const native = {
  X25519: () => ({
    publicKey: (d) => publicHalf('X25519', d, 'deriveBits'),
    async agree(d) {
      const key = await secretKey('X25519', d, 'deriveBits');
      return async (pub) => new Uint8Array(await subtle().deriveBits({ name: 'X25519', public: await subtle().importKey('raw', pub, { name: 'X25519' }, false, []) }, key, 256));
    },
  }),
  Ed25519: () => ({
    publicKey: (d) => publicHalf('Ed25519', d, 'sign'),
    sign: async (d, msg) => new Uint8Array(await subtle().sign({ name: 'Ed25519' }, await secretKey('Ed25519', d, 'sign'), msg)),
    verify: async (pub, sig, msg) => subtle().verify({ name: 'Ed25519' }, await subtle().importKey('raw', pub, { name: 'Ed25519' }, false, ['verify']), sig, msg),
  }),
};
const noble = () => import('./vendor/noble-curves-25519.mjs');
const fallback = {
  async X25519() {
    const { x25519 } = await noble();
    return { publicKey: async (d) => x25519.getPublicKey(d), agree: async (d) => async (pub) => x25519.getSharedSecret(d, pub) };
  },
  async Ed25519() {
    const { ed25519 } = await noble();
    // zip215:false is the RFC 8032 rule WebCrypto follows; the library's default accepts more encodings
    return { publicKey: async (d) => ed25519.getPublicKey(d), sign: async (d, msg) => ed25519.sign(msg, d), verify: async (pub, sig, msg) => ed25519.verify(sig, msg, pub, { zip215: false }) };
  },
};

// RFC 7748 §6.1 (Alice's secret, Bob's public key) and RFC 8032 §7.1 TEST 2: every operation we use, once
const works = {
  async X25519(c) {
    const a = hex('77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a'), bob = hex('de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f');
    return same(await c.publicKey(a), hex('8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a'))
      && same(await (await c.agree(a))(bob), hex('4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742'));
  },
  async Ed25519(c) {
    const d = hex('4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb'), msg = hex('72');
    const pub = hex('3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c');
    const sig = hex('92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00');
    return same(await c.publicKey(d), pub) && same(await c.sign(d, msg), sig) && await c.verify(pub, sig, msg) && !(await c.verify(pub, sig, hex('73')));
  },
};

let forced = null;
const chosen = new Map();
const pick = (alg) => {
  if (!chosen.has(alg)) {
    const p = (async () => {
      if (forced !== 'js') {
        try { const c = native[alg](); if (await works[alg](c)) return { kind: 'native', ...c }; } catch { /* not supported here */ }
        if (forced === 'native') throw new Error(`${alg} is not available natively`);
      }
      return { kind: 'js', ...(await fallback[alg]()) };
    })();
    p.catch(() => chosen.delete(alg)); // the fallback could not be loaded (offline): try again next time
    chosen.set(alg, p);
  }
  return chosen.get(alg);
};
/** Tests only: 'js' | 'native' | null (choose by feature detection). */
export function forceCurves(kind) { forced = kind; chosen.clear(); }
/** → {X25519: 'native'|'js', Ed25519: 'native'|'js'} */
export const curvesInUse = async () => ({ X25519: (await pick('X25519')).kind, Ed25519: (await pick('Ed25519')).kind });

/** A fresh secret key for either curve: 32 random bytes. */
export const newSecret = () => randomBytes(32);
export const x25519Public = async (d) => (await pick('X25519')).publicKey(sized(d, 32, 'X25519 key'));
/** x25519With(secret) → async (publicKey) → 32 shared bytes. Throws on a low-order public key. */
export async function x25519With(d) {
  const shared = await (await pick('X25519')).agree(sized(d, 32, 'X25519 key'));
  return (pub) => shared(sized(pub, 32, 'X25519 public key'));
}
export const ed25519Public = async (d) => (await pick('Ed25519')).publicKey(sized(d, 32, 'Ed25519 key'));
export const ed25519Sign = async (d, msg) => (await pick('Ed25519')).sign(sized(d, 32, 'Ed25519 key'), msg);
/** Rejects when no Ed25519 can be loaded, so that being offline is not mistaken for a forged file. */
export const ed25519Ready = async () => { await pick('Ed25519'); };
/** False for a bad signature; throws only when neither implementation can be loaded. */
export async function ed25519Verify(pub, sig, msg) {
  const c = await pick('Ed25519');
  if (pub?.length !== 32 || sig?.length !== 64) return false;
  try { return await c.verify(pub, sig, msg); } catch { return false; }
}
