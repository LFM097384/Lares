// Ember Seal · personal links (isomorphic, WebCrypto only).
// A link is /v/<meetingId>#k=<base64url 32-byte seed>. The seed determines a full identity; browsers never send the part
// after '#' to a server. A link is a BEARER SECRET: whoever has it reads that person's version.
//
// Key import: WebCrypto has no raw import for X25519 / Ed25519 PRIVATE keys, and a JWK needs the public half we do not
// have yet. PKCS8 (RFC 8410) carries only the 32 secret bytes; exporting the key as JWK then gives the public half.
import { subtle, utf8, randomBytes, b64u, unb64u } from './util.mjs';
import { identityId } from './identity.mjs';

const SALT = 'ember-seal/v1/link';
const PKCS8 = { X25519: '302e020100300506032b656e04220420', Ed25519: '302e020100300506032b657004220420' };
const hex = (h) => h.match(/../g).map((x) => parseInt(x, 16));

/** newLinkSeed() → a fresh random seed: 32 bytes as base64url (43 characters). */
export const newLinkSeed = () => b64u(randomBytes(32));

/** Accepts the base64url string or 32 raw bytes; anything else throws. */
export function seedBytes(seed) {
  let b = null;
  if (seed instanceof Uint8Array) b = seed;
  else if (typeof seed === 'string' && /^[A-Za-z0-9_-]{43}$/.test(seed)) { b = unb64u(seed); if (b64u(b) !== seed) b = null; }
  if (b?.length !== 32) throw new Error('bad link seed');
  return b;
}

async function keyPair(base, curve, usages) {
  const s = subtle();
  const d = new Uint8Array(await s.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: utf8(SALT), info: utf8(curve) }, base, 256));
  const key = await s.importKey('pkcs8', new Uint8Array([...hex(PKCS8[curve]), ...d]), { name: curve }, true, usages);
  const j = await s.exportKey('jwk', key);
  return { publicJwk: { kty: 'OKP', crv: curve, x: j.x }, privateJwk: { kty: 'OKP', crv: curve, x: j.x, d: j.d } };
}

/** identityFromSeed(seed, {name?}) → Promise<Identity>, the same shape as generateIdentity(); same seed → same keys. */
export async function identityFromSeed(seed, { name = '' } = {}) {
  const base = await subtle().importKey('raw', seedBytes(seed), 'HKDF', false, ['deriveBits']);
  const enc = await keyPair(base, 'X25519', ['deriveBits']);
  const sig = await keyPair(base, 'Ed25519', ['sign']);
  return { id: await identityId(enc.publicJwk.x, sig.publicJwk.x), name: String(name), enc, sig };
}

/** linkFor({origin, meetingId, seed}) → 'https://host/v/<meetingId>#k=<seed>' (origin may be '' for a relative link). */
export function linkFor({ origin = '', meetingId, seed } = {}) {
  if (!/^[\w-]{4,128}$/.test(String(meetingId ?? ''))) throw new Error('bad meeting id');
  return `${String(origin).replace(/\/+$/, '')}/v/${meetingId}#k=${b64u(seedBytes(seed))}`;
}

/** parseLink(url | location) → {meetingId, seed} | null (null: not a personal link, or a damaged one). */
export function parseLink(link) {
  const m = /\/v\/([\w-]{4,128})\/?(?:\?[^#]*)?#(?:.*&)?k=([A-Za-z0-9_-]+)(?:&|$)/.exec(String(link?.href ?? link ?? '').trim());
  if (!m) return null;
  try { seedBytes(m[2]); } catch { return null; }
  return { meetingId: m[1], seed: m[2] };
}