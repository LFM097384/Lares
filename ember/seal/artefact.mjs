// Ember Seal · sealed artefact (one JSON file; every reader opens their own view). Isomorphic: WebCrypto only.
//
// Artefact v1:
//   { v:1, type:'ember.sealed-minutes', meta, blocks:[{id,topic,kind,text}], seals:[{id, iv, ct, keys:[{tag,epk,w}]}],
//     sealDigests:[b64u sha256], signer:{sigPub}, sig, publicOnly?:true }
//   · seal kind is INSIDE the ciphertext (envelope {k, p}); padded to 32/128/512/2048 B buckets (then multiples of 2048)
//   · per seal: random AES-256-GCM content key; per recipient: ephemeral X25519 ECDH → HKDF-SHA256 → AES-KW wraps it.
//     Key entries carry a random 8-byte tag (never a recipient id); every seal is padded with dummy entries to the same
//     number of slots and the entries are shuffled, so the entry count does not reveal the audience size.
//   · sealDigests[i] = SHA-256(canonical(seals[i])); sig = Ed25519 over canonical JSON of the artefact without `sig`,
//     `seals` and `publicOnly`. Verification recomputes every digest, so a flipped ciphertext byte fails it.
//     publicOnly(a) drops the seals and sets `publicOnly:true`; the original signature still verifies.
import { subtle, utf8, fromUtf8, randomBytes, b64u, unb64u, canonical, sha256, concat, shuffle } from './util.mjs';
import { publicIdentity } from './identity.mjs';

export const TYPE = 'ember.sealed-minutes';
export const BUCKETS = [32, 128, 512, 2048];
export const KINDS = ['attribution', 'name', 'sensitive', 'count'];
export const PLACEHOLDER_RE = /⟦s([A-Za-z0-9_-]+)⟧/g;
export const SEALED_MARK = '[sealed]';
const BLOCK_KINDS = new Set(['fact', 'idea', 'decision', 'todo']);
const WRAP_INFO = 'ember-seal/v1/wrap';

export function bucketSize(n) {
  for (const b of BUCKETS) if (n <= b) return b;
  return Math.ceil(n / 2048) * 2048;
}
export function pad(bytes) {
  const out = new Uint8Array(bucketSize(bytes.length + 4));
  new DataView(out.buffer).setUint32(0, bytes.length);
  out.set(bytes, 4);
  return out;
}
export function unpad(buf) {
  const n = new DataView(buf.buffer, buf.byteOffset, buf.byteLength).getUint32(0);
  if (n > buf.length - 4) throw new Error('bad padding');
  return buf.subarray(4, 4 + n);
}

const aadOf = (id) => utf8(canonical({ v: 1, seal: String(id) }));

async function importX25519Pub(raw) { return subtle().importKey('raw', raw, { name: 'X25519' }, false, []); }
async function kekFor(sharedBits, epkRaw, rcptRaw, sealId, tag, usage) {
  const base = await subtle().importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: concat(epkRaw, rcptRaw), info: utf8(`${WRAP_INFO}|${sealId}|${b64u(tag)}`) },
    base, { name: 'AES-KW', length: 256 }, false, [usage]);
}

async function wrapFor(contentKey, recipient, sealId) {
  const s = subtle();
  const rcptRaw = unb64u(recipient.encPub.x);
  const eph = await s.generateKey({ name: 'X25519' }, true, ['deriveBits']);
  const epkRaw = new Uint8Array(await s.exportKey('raw', eph.publicKey));
  const bits = await s.deriveBits({ name: 'X25519', public: await importX25519Pub(rcptRaw) }, eph.privateKey, 256);
  const tag = randomBytes(8);
  const kek = await kekFor(bits, epkRaw, rcptRaw, sealId, tag, 'wrapKey');
  const w = new Uint8Array(await s.wrapKey('raw', contentKey, kek, 'AES-KW'));
  return { tag: b64u(tag), epk: b64u(epkRaw), w: b64u(w) };
}
// a dummy's epk is a REAL X25519 public key: random bytes are recognisable (high bit set, or a point off the curve), which
// would let anyone count the true recipients
async function dummyEntry() {
  const s = subtle(), eph = await s.generateKey({ name: 'X25519' }, true, ['deriveBits']);
  return { tag: b64u(randomBytes(8)), epk: b64u(await s.exportKey('raw', eph.publicKey)), w: b64u(randomBytes(40)) };
}

async function sealDigest(seal) { return b64u(await sha256(utf8(canonical(seal)))); }

/** The exact bytes the signature covers: everything except `sig`, `seals` and `publicOnly` (seals are committed by `sealDigests`). */
export function signedPayload(a) {
  const n = { ...a };
  delete n.sig; delete n.seals; delete n.publicOnly;
  return utf8(canonical(n));
}
const cleanBlock = (b) => {
  const kind = BLOCK_KINDS.has(b?.kind) ? b.kind : 'idea';
  return { id: String(b.id), topic: String(b?.topic ?? ''), kind, text: String(b?.text ?? '') };
};

/**
 * sealArtefact({meta, publicBlocks, seals, signer}) → Promise<Artefact>
 *   seals: [{id, kind, plaintext, recipients:[publicIdentity]}]; signer: full identity (Ember's own).
 *   opts.slots: key entries per seal (default: the largest recipient list, at least 1).
 */
export async function sealArtefact({ meta = {}, publicBlocks = [], seals = [], signer, slots = null } = {}) {
  if (!signer?.sig?.privateJwk) throw new Error('signer must be a full identity with a signing key');
  const s = subtle();
  const blocks = publicBlocks.map(cleanBlock);
  const ids = new Set();
  for (const x of seals) {
    const id = String(x.id);
    if (!/^[A-Za-z0-9_-]+$/.test(id) || ids.has(id)) throw new Error(`bad or duplicate seal id: ${id}`);
    if (!KINDS.includes(x.kind)) throw new Error(`bad seal kind: ${x.kind}`);
    ids.add(id);
  }
  for (const b of blocks) for (const m of b.text.matchAll(PLACEHOLDER_RE)) if (!ids.has(m[1])) throw new Error(`placeholder ⟦s${m[1]}⟧ has no seal`);
  const nSlots = Math.max(1, Number.isInteger(slots) ? slots : 0, ...seals.map((x) => (x.recipients || []).filter(Boolean).length));
  const out = [];
  for (const x of seals) {
    const id = String(x.id);
    const ck = await s.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
    const iv = randomBytes(12);
    const body = pad(utf8(canonical({ k: x.kind, p: String(x.plaintext ?? '') })));
    const ct = new Uint8Array(await s.encrypt({ name: 'AES-GCM', iv, additionalData: aadOf(id) }, ck, body));
    const rcpts = [...new Map((x.recipients || []).filter(Boolean).map((r) => { const p = publicIdentity(r); return [p.encPub.x, p]; })).values()];
    const keys = [];
    for (const r of rcpts) keys.push(await wrapFor(ck, r, id));
    while (keys.length < nSlots) keys.push(await dummyEntry());
    out.push({ id, iv: b64u(iv), ct: b64u(ct), keys: shuffle(keys) });
  }
  const signerPub = publicIdentity(signer).sigPub;
  const a = { v: 1, type: TYPE, meta: { ...meta }, blocks, sealDigests: await Promise.all(out.map(sealDigest)), signer: { sigPub: signerPub } };
  const key = await s.importKey('jwk', { kty: 'OKP', crv: 'Ed25519', x: signer.sig.privateJwk.x, d: signer.sig.privateJwk.d }, { name: 'Ed25519' }, false, ['sign']);
  const sig = new Uint8Array(await s.sign({ name: 'Ed25519' }, key, signedPayload(a)));
  return { ...a, seals: out, sig: b64u(sig) };
}

/** verifyArtefact(a, {signer?}) → Promise<boolean>. `signer` (a public identity / sigPub JWK) pins the expected signer. */
export async function verifyArtefact(a, { signer = null } = {}) {
  try {
    if (!a || a.v !== 1 || a.type !== TYPE || typeof a.sig !== 'string') return false;
    const pub = a.signer?.sigPub;
    if (!pub?.x) return false;
    if (signer) { const want = signer.sigPub?.x || signer.sig?.publicJwk?.x || signer.x; if (want !== pub.x) return false; }
    if (!Array.isArray(a.sealDigests)) return false;
    const seals = Array.isArray(a.seals) ? a.seals : [];
    if (a.publicOnly === true) { if (seals.length) return false; }
    else {
      if (seals.length !== a.sealDigests.length) return false;
      const d = await Promise.all(seals.map(sealDigest));
      if (d.some((x, i) => x !== a.sealDigests[i])) return false;
    }
    const key = await subtle().importKey('jwk', { kty: 'OKP', crv: 'Ed25519', x: pub.x }, { name: 'Ed25519' }, false, ['verify']);
    return await subtle().verify({ name: 'Ed25519' }, key, unb64u(a.sig), signedPayload(a));
  } catch { return false; }
}

/** Strip the seals (sync). Still signed: the signature covers `sealDigests`, not the seals; flagged `publicOnly:true`. */
export function publicOnly(a) {
  return { ...a, seals: [], publicOnly: true };
}
async function tryOpen(seal, priv) {
  const s = subtle();
  const ct = unb64u(seal.ct), iv = unb64u(seal.iv);
  for (const k of seal.keys || []) {
    try {
      const epkRaw = unb64u(k.epk), tag = unb64u(k.tag);
      const bits = await s.deriveBits({ name: 'X25519', public: await importX25519Pub(epkRaw) }, priv.key, 256);
      const kek = await kekFor(bits, epkRaw, priv.raw, seal.id, tag, 'unwrapKey');
      const ck = await s.unwrapKey('raw', unb64u(k.w), kek, 'AES-KW', { name: 'AES-GCM' }, false, ['decrypt']);
      const body = new Uint8Array(await s.decrypt({ name: 'AES-GCM', iv, additionalData: aadOf(seal.id) }, ck, ct));
      const env = JSON.parse(fromUtf8(unpad(body)));
      return { kind: String(env.k), plaintext: String(env.p) };
    } catch { /* not ours (or a dummy slot): trial-decrypt the next entry */ }
  }
  return null;
}
const parseJSON = (s) => { try { return JSON.parse(s); } catch { return null; } };

/**
 * openArtefact(artefact, identity|null, {signer?}) → Promise<View>
 * View = {meta, verified:true, blocks:[{...block, text}], opened:[sealId], attributions:[{blockId, note}], counts:[{topic, speakers, blockIds}], sealed:n}
 */
export async function openArtefact(a, identity = null, { signer = null } = {}) {
  if (!(await verifyArtefact(a, { signer }))) throw new Error('artefact signature invalid (tampered or wrong signer)');
  const opened = new Map();
  if (identity?.enc?.privateJwk) {
    const j = identity.enc.privateJwk;
    const priv = { key: await subtle().importKey('jwk', { kty: 'OKP', crv: 'X25519', x: j.x, d: j.d }, { name: 'X25519' }, false, ['deriveBits']), raw: unb64u(j.x) };
    for (const seal of a.seals || []) { const r = await tryOpen(seal, priv); if (r) opened.set(seal.id, r); }
  }
  // parts: [{text} | {sealId, sealKind:'name'|'sensitive'|null, text: plaintext|null}] (kind is unknown while locked)
  const blocks = (a.blocks || []).map((b) => {
    const src = String(b.text), parts = [];
    let last = 0;
    for (const m of src.matchAll(PLACEHOLDER_RE)) {
      if (m.index > last) parts.push({ text: src.slice(last, m.index) });
      const r = opened.get(m[1]);
      const ok = r && (r.kind === 'name' || r.kind === 'sensitive');
      parts.push({ sealId: m[1], sealKind: ok ? r.kind : null, text: ok ? r.plaintext : null });
      last = m.index + m[0].length;
    }
    if (last < src.length) parts.push({ text: src.slice(last) });
    return { ...b, text: parts.map((p) => (p.sealId && p.text == null ? SEALED_MARK : p.text)).join(''), parts };
  });
  const attributions = [], counts = [];
  for (const [, r] of opened) {
    if (r.kind === 'attribution') { const d = parseJSON(r.plaintext); if (d?.blockId) attributions.push({ blockId: String(d.blockId), note: String(d.note ?? '') }); }
    if (r.kind === 'count') { const d = parseJSON(r.plaintext); if (d) counts.push({ topic: String(d.topic ?? ''), speakers: Number(d.speakers) || 0, blockIds: Array.isArray(d.blockIds) ? d.blockIds.map(String) : [] }); }
  }
  const order = new Map(blocks.map((b, i) => [b.id, i]));
  attributions.sort((x, y) => (order.get(x.blockId) ?? 0) - (order.get(y.blockId) ?? 0));
  return { meta: a.meta, verified: true, publicOnly: a.publicOnly === true, blocks, opened: [...opened.keys()], attributions, counts, sealed: (a.seals || []).length - opened.size };
}

/** Plain-text rendering of a View (CLI / quick look). */
export function renderView(view) {
  const lines = [`# ${view.meta?.title || 'Minutes'}${view.meta?.date ? ` (${view.meta.date})` : ''}`];
  const mine = new Map(view.attributions.map((x) => [x.blockId, x.note]));
  let topic = null;
  for (const b of view.blocks) {
    if (b.topic !== topic) { topic = b.topic; lines.push('', `## ${topic}`); const c = view.counts.find((x) => x.topic === topic); if (c) lines.push(`(${c.speakers} ${c.speakers === 1 ? 'person' : 'people'} spoke on this topic)`); }
    lines.push(`- [${b.kind}] ${b.text}${mine.has(b.id) ? `  ← ${mine.get(b.id)}` : ''}`);
  }
  lines.push('', `(${view.opened.length} seal(s) opened, ${view.sealed} still sealed)`);
  return lines.join('\n');
}
