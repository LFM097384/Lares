// ember-meet · who is there and when, and the moment a meeting falls apart into a smaller one. Pure: the caller passes the time (seconds).
/**
 * enter / leave for platforms that tell; seen(names, t) for those where the list is read again and again. A name missing from one reading
 * is not gone yet: pages redraw. It counts as gone when `misses` readings in a row do not have it, from the last time it was seen.
 */
export class Attendance {
  constructor({ misses = 2 } = {}) { this.misses = misses; this.people = new Map(); }
  #of(name) { if (!this.people.has(name)) this.people.set(name, { name, in: [], out: 0, last: 0 }); return this.people.get(name); }
  #open(p) { const l = p.in.at(-1); return l && l[1] === null ? l : null; }
  enter(name, t) { const p = this.#of(name); p.last = t; p.out = 0; if (!this.#open(p)) p.in.push([t, null]); }
  leave(name, t) { const p = this.people.get(name), l = p && this.#open(p); if (l) l[1] = Math.max(l[0], t); }
  seen(names, t) {
    const now = new Set(names);
    for (const n of now) this.enter(n, t);
    for (const p of this.people.values()) if (!now.has(p.name) && this.#open(p) && ++p.out >= this.misses) { this.leave(p.name, p.last); p.out = 0; }
  }
  rename(from, to) { const p = this.people.get(from); if (!p || from === to) return; const q = this.people.get(to); this.people.delete(from); if (q) q.in = [...q.in, ...p.in].sort((a, b) => a[0] - b[0]); else { p.name = to; this.people.set(to, p); } }
  close(t) { for (const p of this.people.values()) this.leave(p.name, t); }
  present() { return [...this.people.values()].filter((p) => this.#open(p)).map((p) => p.name); }
  /** Seconds somebody was there between two moments. */
  during(name, from, to) { return (this.people.get(name)?.in || []).reduce((n, [a, b]) => n + Math.max(0, Math.min(b ?? to, to) - Math.max(a, from)), 0); }
  list() { return [...this.people.values()].map((p) => ({ name: p.name, in: p.in.map((x) => [...x]) })); }
}

/**
 * Has the meeting become a smaller one? Yes when, within `window` seconds, at least two people and at least half of those who were there
 * have left, and at least two stay. → { at, stayed, left } where `at` is the moment it became the smaller one, or null.
 * `since` = the start of the present part: people who left before it do not count again.
 */
export function fellApart(attendance, t, { since = 0, window = 150 } = {}) {
  const from = Math.max(since, t - window), all = attendance.list(), stayed = attendance.present();
  const gone = all.map((p) => ({ name: p.name, last: p.in.at(-1) })).filter((p) => p.last && p.last[1] !== null && p.last[1] > from);
  if (stayed.length < 2 || gone.length < 2) return null;
  const times = gone.map((p) => p.last[1]).sort((a, b) => a - b), whole = all.filter((p) => p.in.some(([a, b]) => a <= times[0] && (b === null || b >= times[0]))).length;
  const enough = Math.max(2, Math.ceil(whole / 2)); // the leaver who made it a smaller meeting; until then most of the group was still listening
  return gone.length >= enough ? { at: times[enough - 1], stayed, left: gone.map((p) => p.name) } : null;
}
