// Ember Seal · a private box: any JSON value encrypted to ONE identity (X25519 ECDH → HKDF-SHA256 → AES-256-GCM).
// Isomorphic (WebCrypto only). The hub uses it for the organiser's draft (the private source); the organiser's browser
// uses it for its own notes (link seeds, unsaved decisions). `context` binds a box to its purpose and meeting.
//   Box = {v:1, type:'ember.box', epk, iv, ct}   (length padded to a multiple of 2048 bytes)
import { subtle, utf8, fromUtf8, randomBytes, b64u, unb64u, canonical, concat } from './util.mjs';
import { publicIdentity } from './identity.mjs';
import { pad, unpad } from './artefact.mjs';

const TYPE = 'ember.box';
const INFO = 'ember-seal/v1/box';
const aad = (context) => utf8(canonical({ v: 1, type: TYPE, context: String(context) }));
async function keyFor(bits, epkRaw, rcptRaw, context, usage) {
  const base = await subtle().importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: concat(epkRaw, rcptRaw), info: utf8(`${INFO}|${context}`) }, base, { name: 'AES-GCM', length: 256 }, false, [usage]);
}

/** sealBox(identity | publicIdentity, value, {context?}) → Promise<Box> */
export async function sealBox(recipient, value, { context = '' } = {}) {
  const s = subtle(), rcptRaw = unb64u(publicIdentity(recipient).encPub.x);
  const eph = await s.generateKey({ name: 'X25519' }, true, ['deriveBits']);
  const epkRaw = new Uint8Array(await s.exportKey('raw', eph.publicKey));
  const pub = await s.importKey('raw', rcptRaw, { name: 'X25519' }, false, []);
  const key = await keyFor(await s.deriveBits({ name: 'X25519', public: pub }, eph.privateKey, 256), epkRaw, rcptRaw, context, 'encrypt');
  const iv = randomBytes(12);
  const ct = new Uint8Array(await s.encrypt({ name: 'AES-GCM', iv, additionalData: aad(context) }, key, pad(utf8(JSON.stringify(value ?? null)))));
  return { v: 1, type: TYPE, epk: b64u(epkRaw), iv: b64u(iv), ct: b64u(ct) };
}

/** openBox(identity, box, {context?}) → Promise<value>; throws when the key, the context or a byte is wrong. */
export async function openBox(identity, box, { context = '' } = {}) {
  if (!isBox(box)) throw new Error('not a box');
  const s = subtle(), j = identity?.enc?.privateJwk;
  if (!j?.d) throw new Error('openBox needs a full identity');
  const priv = await s.importKey('jwk', { kty: 'OKP', crv: 'X25519', x: j.x, d: j.d }, { name: 'X25519' }, false, ['deriveBits']);
  const epkRaw = unb64u(box.epk);
  const pub = await s.importKey('raw', epkRaw, { name: 'X25519' }, false, []);
  const key = await keyFor(await s.deriveBits({ name: 'X25519', public: pub }, priv, 256), epkRaw, unb64u(j.x), context, 'decrypt');
  let body;
  try { body = new Uint8Array(await s.decrypt({ name: 'AES-GCM', iv: unb64u(box.iv), additionalData: aad(context) }, key, unb64u(box.ct))); }
  catch { throw new Error('box cannot be opened (wrong key, wrong context or altered)'); }
  return JSON.parse(fromUtf8(unpad(body)));
}

const B64U = /^[A-Za-z0-9_-]+$/;
/** Shape check only: the holder of a box cannot tell what is inside it. */
export function isBox(b) {
  return !!b && b.v === 1 && b.type === TYPE && [b.epk, b.iv, b.ct].every((x) => typeof x === 'string' && B64U.test(x)) && b.epk.length === 43 && b.iv.length === 16
    && Object.keys(b).length === 5;
}