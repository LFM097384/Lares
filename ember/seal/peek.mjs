// Ember Seal · what can be shown while the minutes are being made (no I/O; the caller decides who sees it).
//
//   createPeeks(send, {mask, sealed}) → {point, checked, gone, open, topics, finish}
// Events: {type:'peek', what:'names', count} | {what:'topics', topics} | {what:'point', id, topic, kind, text} (again with the
// same id when it was corrected) | {what:'checked', id} | {what:'gone', id} | {what:'sealed', id, count}.
//
// A draft is written before the privacy steps have run, so its text is masked here, separately and at least as strictly:
// nothing is sent before `open()` has been called with the list of names, and a sentence that cannot be masked is not sent.
// The minutes never wait for a peek: masking runs beside the pipeline, several drafts at a time, and stops at finish().
import { askLines } from './minutes.mjs';

export function createPeeks(send, { mask, sealed = '[sealed]' }) {
  const ids = new Map(), last = new Map(), done = new Set(); // item → id; id → {topic, kind, text} as sent; ids announced as checked
  let ops = [], busy = false, ready = false, over = false, heads = '';
  const say = (e) => { try { send({ type: 'peek', ...e }); } catch { /* nobody is watching */ } };
  const idOf = (x) => { if (!ids.has(x)) ids.set(x, `d${ids.size + 1}`); return ids.get(x); };
  const topics = (list) => { const t = [...new Set(list)].filter((x) => x && !x.includes(sealed)), k = t.join('\n'); if (k && k !== heads) { heads = k; say({ what: 'topics', topics: t }); } };
  const point = (id, p) => { const o = last.get(id); if (o && o.topic === p.topic && o.kind === p.kind && o.text === p.text) return; last.set(id, p); done.delete(id); say({ what: 'point', id, ...p }); };
  const check = (id) => { if (last.has(id) && !done.has(id)) { done.add(id); say({ what: 'checked', id }); } };
  const bye = (id) => { if (last.delete(id)) say({ what: 'gone', id }); };
  async function pump() {
    if (busy || !ready || over) return;
    busy = true;
    try {
      await new Promise((r) => setTimeout(r, 0)); // a call returns many drafts at once: take them together
      while (ops.length && !over) {
        const now = ops; ops = [];
        const newest = new Map(now.filter((o) => o.op === 'point').map((o) => [o.id, o])), rows = [...newest.values()];
        const safe = rows.length ? await mask(rows.map((o) => o.item)).catch(() => rows.map(() => null)) : [];
        if (over) return;
        rows.forEach((o, i) => { o.safe = safe[i]; });
        for (const o of now) {
          if (o.op === 'gone') bye(o.id);
          else if (o.op === 'checked') check(o.id);
          else if (newest.get(o.id) === o && o.safe) point(o.id, o.safe);
        }
        topics([...last.values()].map((p) => p.topic));
      }
    } finally { busy = false; }
  }
  const add = (o) => { if (!over) { ops.push(o); pump(); } };
  return {
    say, topics,
    point: (x) => add({ op: 'point', id: idOf(x), item: { ...x } }),
    checked: (x) => add({ op: 'checked', id: idOf(x) }),
    gone: (x) => { if (ids.has(x)) add({ op: 'gone', id: idOf(x) }); },
    /** The names are known: from here on masked text may go out. */
    open: () => { ready = true; return pump(); },
    /** The finished public points: [{from: the draft item or null, topic, kind, text, seals, checked}]. Their text is final and already masked. */
    finish(points) {
      over = true; ops = [];
      const stay = new Set(points.map((p) => ids.get(p.from)).filter(Boolean));
      for (const id of [...last.keys()]) if (!stay.has(id)) bye(id);
      for (const p of points) { const id = idOf(p.from ?? p); point(id, { topic: p.topic, kind: p.kind, text: p.text }); if (p.checked) check(id); if (p.seals) say({ what: 'sealed', id, count: p.seals }); }
      topics(points.map((p) => p.topic));
    },
    stop: () => { over = true; ops = []; },
  };
}

const SCAN = `Do two things with this transcript.
1. "names": every personal name in it that is not already a token, also first names, surnames and nicknames (小周, 老王) on their own, exactly as written. Not: places, organisations, products, software, events. "public": true only for a public figure or an author whose published work is cited.
2. "topics": what the meeting is about, three to seven headings in the order of the meeting, two to six words each. Neutral: no names, no result, nothing about anybody's private life (health, family, absence, money) and nothing that somebody asked to keep inside the group.
Output only JSON: {"names":[{"n":"...","public":false}],"topics":["..."]}`;
/** One call beside the writer: the names of absent people (drafts are masked with them) and what the meeting is about. */
export async function scanMeeting(llm, lines, lang) {
  const data = await askLines(llm, lines, SCAN, '', lang), said = lines.map((l) => l.text).join('\n');
  if (!Array.isArray(data?.names)) throw new Error('no names list');
  const names = data.names.filter((r) => r?.public !== true && r?.public !== 'true').map((r) => String(r?.n ?? '').replace(/['’]s$/, '').trim()).filter((n) => n.length >= 2 && n.length <= 40 && /^[\p{Lu}\u3400-\u9fff]/u.test(n) && said.includes(n));
  return { names: [...new Set(names)], topics: (Array.isArray(data.topics) ? data.topics : []).filter((t) => typeof t === 'string').map((t) => t.replace(/\s+/g, ' ').trim()).filter((t) => t && t.length <= 80).slice(0, 8) };
}