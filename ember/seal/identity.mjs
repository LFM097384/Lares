// Ember Seal · identities. An identity = X25519 (encryption) + Ed25519 (signing) key pair, as JWK.
// Isomorphic: WebCrypto only.
import { subtle, utf8, sha256, base32 } from './util.mjs';

const pubJwk = (j) => ({ kty: j.kty, crv: j.crv, x: j.x });

export async function identityId(encX, sigX) {
  return 'u_' + base32(await sha256(utf8(String(encX) + String(sigX)))).slice(0, 20);
}

/** generateIdentity({name}) → Promise<{id, name, enc:{publicJwk, privateJwk}, sig:{publicJwk, privateJwk}}> */
export async function generateIdentity({ name = '' } = {}) {
  const s = subtle();
  const e = await s.generateKey({ name: 'X25519' }, true, ['deriveBits']);
  const g = await s.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const encPriv = await s.exportKey('jwk', e.privateKey);
  const sigPriv = await s.exportKey('jwk', g.privateKey);
  const enc = { publicJwk: pubJwk(encPriv), privateJwk: { kty: encPriv.kty, crv: encPriv.crv, x: encPriv.x, d: encPriv.d } };
  const sig = { publicJwk: pubJwk(sigPriv), privateJwk: { kty: sigPriv.kty, crv: sigPriv.crv, x: sigPriv.x, d: sigPriv.d } };
  return { id: await identityId(enc.publicJwk.x, sig.publicJwk.x), name: String(name), enc, sig };
}

/** What gets shared: {id, name, encPub, sigPub} (public JWKs). Accepts a full or an already-public identity. */
export function publicIdentity(identity) {
  if (!identity) return null;
  const encPub = identity.encPub || identity.enc?.publicJwk;
  const sigPub = identity.sigPub || identity.sig?.publicJwk;
  if (!encPub?.x || !sigPub?.x) throw new Error('not an identity');
  return { id: identity.id, name: identity.name ?? '', encPub: pubJwk(encPub), sigPub: pubJwk(sigPub) };
}

/** True when `id` matches the keys (detects a forged id in a shared public identity). */
export async function checkIdentity(identity) {
  const p = publicIdentity(identity);
  return p.id === await identityId(p.encPub.x, p.sigPub.x);
}
