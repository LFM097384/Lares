// Ember Hub · 本地钥匙串:身份(含私钥 JWK)只存在这个浏览器的 IndexedDB 里。
const DB = 'ember-hub', STORE = 'keys', KEY = 'identity';
function db() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
  });
}
export const loadIdentity = () => tx('readonly', (s) => s.get(KEY));
export const saveIdentity = (id) => tx('readwrite', (s) => s.put(id, KEY));
export const clearIdentity = () => tx('readwrite', (s) => s.delete(KEY));

export function isIdentity(x) {
  return !!(x && typeof x.id === 'string' && typeof x.name === 'string' && x.enc?.privateJwk?.d && x.enc?.publicJwk && x.sig?.privateJwk?.d && x.sig?.publicJwk);
}

export async function fingerprint(pub) {
  const jwk = pub.sigPub || pub.sig?.publicJwk;
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${jwk.x}`)));
  const hex = [...h.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  return hex.match(/.{4}/g).join(' ');
}

export async function signLogin(identity, text) {
  const key = await crypto.subtle.importKey('jwk', identity.sig.privateJwk, { name: 'Ed25519' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, key, new TextEncoder().encode(text)));
  let s = ''; for (const b of sig) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// ---------- 收在这个浏览器里的个人链接(和自己的钥匙分开放,不需要账号) ----------
const LINK = 'link:';
export const saveLink = (rec) => tx('readwrite', (s) => s.put({ ...rec }, LINK + rec.meetingId));
export const loadLink = (meetingId) => tx('readonly', (s) => s.get(LINK + meetingId));
export const removeLink = (meetingId) => tx('readwrite', (s) => s.delete(LINK + meetingId));
export const allLinks = () => tx('readonly', (s) => s.getAll(IDBKeyRange.bound(LINK, `${LINK}\uffff`)));
