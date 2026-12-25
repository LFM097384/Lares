// Ember Hub · the little of ZIP that .docx needs: read one entry, write stored entries. No dependency; runs in browsers and Node.
const TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
const fail = (code) => { throw Object.assign(new Error(code), { code }); };

/** openZip(bytes) → {names, read(name, {max}) → Promise<Uint8Array>}. Throws {code:'damaged'|'locked'|'too-big'|'no-unzip'}. */
export function openZip(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let e = b.length - 22;
  for (const low = Math.max(0, b.length - 65557); e >= low && v.getUint32(e, true) !== 0x06054b50; e--);
  if (e < 0 || v.getUint32(e, true) !== 0x06054b50) fail('damaged');
  const entries = new Map(), n = v.getUint16(e + 10, true);
  let p = v.getUint32(e + 16, true);
  for (let i = 0; i < n; i++) {
    if (p + 46 > b.length || v.getUint32(p, true) !== 0x02014b50) fail('damaged');
    const nl = v.getUint16(p + 28, true);
    entries.set(new TextDecoder().decode(b.subarray(p + 46, p + 46 + nl)), { flags: v.getUint16(p + 8, true), method: v.getUint16(p + 10, true), crc: v.getUint32(p + 16, true), size: v.getUint32(p + 20, true), full: v.getUint32(p + 24, true), at: v.getUint32(p + 42, true) });
    p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  async function read(name, { max = 40e6 } = {}) {
    const f = entries.get(name) || fail('damaged');
    if (f.flags & 1) fail('locked');
    if (f.full > max) fail('too-big');
    if (f.at + 30 > b.length || v.getUint32(f.at, true) !== 0x04034b50) fail('damaged');
    const from = f.at + 30 + v.getUint16(f.at + 26, true) + v.getUint16(f.at + 28, true), raw = b.subarray(from, from + f.size);
    if (raw.length !== f.size) fail('damaged');
    if (f.method === 0) return crc32(raw) === f.crc && f.size <= max ? raw : fail('damaged');
    if (f.method !== 8) fail('damaged');
    if (typeof DecompressionStream === 'undefined') fail('no-unzip');
    // 'gzip' is in every browser that has DecompressionStream ('deflate-raw' came 23 versions later in Chrome); the wrapper
    // also makes the browser check the checksum and the length
    const tail = new Uint8Array(8), tv = new DataView(tail.buffer); tv.setUint32(0, f.crc, true); tv.setUint32(4, f.full, true);
    const r = new Blob([new Uint8Array([31, 139, 8, 0, 0, 0, 0, 0, 0, 255]), raw, tail]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    const parts = []; let total = 0;
    for (;;) {
      const { value, done } = await r.read().catch(() => fail('damaged'));
      if (done) break;
      total += value.length;
      if (total > max) { r.cancel().catch(() => {}); fail('too-big'); } // the size in the directory was a lie
      parts.push(value);
    }
    const out = new Uint8Array(total); let o = 0;
    for (const x of parts) { out.set(x, o); o += x.length; }
    return out;
  }
  return { names: [...entries.keys()], read };
}

/** zip([[name, text], …]) → bytes. Stored, not compressed: a few pages of minutes stay small, and every program reads it. */
export function zip(files) {
  const enc = new TextEncoder(), body = [], dir = [];
  let at = 0;
  for (const [name, text] of files) {
    const n = enc.encode(name), d = enc.encode(text), c = crc32(d);
    const head = (size, sig, lead) => { const h = new Uint8Array(size), v = new DataView(h.buffer); v.setUint32(0, sig, true); let o = 4; if (lead) { v.setUint16(o, 20, true); o += 2; } for (const [w, x] of [[2, 20], [2, 0x0800], [2, 0], [2, 0], [2, 0x5a21], [4, c], [4, d.length], [4, d.length], [2, n.length]]) { if (w === 2) v.setUint16(o, x, true); else v.setUint32(o, x, true); o += w; } return h; };
    const local = head(30, 0x04034b50), central = head(46, 0x02014b50, true);
    new DataView(central.buffer).setUint32(42, at, true);
    body.push(local, n, d); dir.push(central, n); at += 30 + n.length + d.length;
  }
  const size = dir.reduce((s, x) => s + x.length, 0), end = new Uint8Array(22), v = new DataView(end.buffer);
  v.setUint32(0, 0x06054b50, true); v.setUint16(8, files.length, true); v.setUint16(10, files.length, true); v.setUint32(12, size, true); v.setUint32(16, at, true);
  const all = [...body, ...dir, end], out = new Uint8Array(all.reduce((s, x) => s + x.length, 0)); let o = 0;
  for (const x of all) { out.set(x, o); o += x.length; }
  return out;
}
