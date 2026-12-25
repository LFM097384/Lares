// Ember Seal · personal links (isomorphic).
// A link is /v/<meetingId>#k=<base64url 32-byte seed>. The seed determines a full identity; browsers never send the part
// after '#' to a server. A link is a BEARER SECRET: whoever has it reads that person's version.
import { subtle, utf8, randomBytes, b64u, unb64u } from './util.mjs';
import { identityFromKeys } from './identity.mjs';

const SALT = 'ember-seal/v1/link';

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

const secretFor = async (base, curve) => new Uint8Array(await subtle().deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: utf8(SALT), info: utf8(curve) }, base, 256));

/** identityFromSeed(seed, {name?}) → Promise<Identity>, the same shape as generateIdentity(); same seed → same keys. */
export async function identityFromSeed(seed, { name = '' } = {}) {
  const base = await subtle().importKey('raw', seedBytes(seed), 'HKDF', false, ['deriveBits']);
  return identityFromKeys(await secretFor(base, 'X25519'), await secretFor(base, 'Ed25519'), { name });
}

/** linkFor({origin, meetingId, seed}) → 'https://host/v/<meetingId>#k=<seed>' (origin may be '' for a relative link). */
export function linkFor({ origin = '', meetingId, seed } = {}) {
  if (!/^[\w-]{4,128}$/.test(String(meetingId ?? ''))) throw new Error('bad meeting id');
  return `${String(origin).replace(/\/+$/, '')}/v/${meetingId}#k=${b64u(seedBytes(seed))}`;
}

/**
 * parseLink(url | location | a whole message) → {meetingId, seed} | null (null: not a personal link, or a damaged one).
 * Chat apps add query parameters, encode the '#' or the '=', and swallow the words that follow; mail programs wrap lines.
 */
export function parseLink(link) {
  const s = String(link?.href ?? link ?? '').trim(), LINK = /\/v\/([\w-]{4,128})\/?(?:\?[^#\s]*?)?(?:#|%23)(?:[^\s#]*[&?])?k(?:=|%3D)([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/i;
  const m = LINK.exec(s) || LINK.exec(s.replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/g, '').replace(/=?\r?\n[ \t>]*/g, ''));
  if (!m) return null;
  try { seedBytes(m[2]); } catch { return null; }
  return { meetingId: m[1], seed: m[2] };
}
