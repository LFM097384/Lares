// Ember Seal · identities. An identity = X25519 (encryption) + Ed25519 (signing) key pair, as JWK.
// Isomorphic: WebCrypto, with the curves from curves.mjs.
import { utf8, sha256, base32, b64u } from './util.mjs';
import { newSecret, x25519Public, ed25519Public } from './curves.mjs';

const pubJwk = (j) => ({ kty: j.kty, crv: j.crv, x: j.x });

export async function identityId(encX, sigX) {
  return 'u_' + base32(await sha256(utf8(String(encX) + String(sigX)))).slice(0, 20);
}

const jwkPair = (crv, d, x) => ({ publicJwk: { kty: 'OKP', crv, x: b64u(x) }, privateJwk: { kty: 'OKP', crv, x: b64u(x), d: b64u(d) } });
/** The identity that two 32-byte secrets determine. */
export async function identityFromKeys(encD, sigD, { name = '' } = {}) {
  const enc = jwkPair('X25519', encD, await x25519Public(encD)), sig = jwkPair('Ed25519', sigD, await ed25519Public(sigD));
  return { id: await identityId(enc.publicJwk.x, sig.publicJwk.x), name: String(name), enc, sig };
}

/** generateIdentity({name}) → Promise<{id, name, enc:{publicJwk, privateJwk}, sig:{publicJwk, privateJwk}}> */
export const generateIdentity = ({ name = '' } = {}) => identityFromKeys(newSecret(), newSecret(), { name });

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
