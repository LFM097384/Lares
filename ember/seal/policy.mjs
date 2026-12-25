// Ember Seal · policy "chatham-plus" (v1, hard-coded). Isomorphic.
//   attribution     → that speaker only           (one seal per block × contributing speaker)
//   name (private)  → all claimed participants + organiser
//   sensitive span  → all claimed participants + organiser
//   count           → organiser only              ("n people spoke on this topic")
//   public names (public figures / office-holders per the gate's rules) stay in the public layer.
import { shuffle } from './util.mjs';
import { publicIdentity } from './identity.mjs';
import { sealArtefact } from './artefact.mjs';

export const POLICY = 'chatham-plus';
export const ATTRIBUTION_NOTE = 'You contributed to this point.';
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const rosterEntries = (roster) => Object.entries(roster || {}).map(([k, v]) => [k, v ? publicIdentity(v) : null]);

/**
 * chathamPlus({items, roster, organiser}) → {publicBlocks, seals}
 *   items: [{topic, kind, text, provenance:[speakerKey], sensitive:[{placeholderText, plaintext}], names:[{token, realName, public}]}]
 *   roster: {speakerKey → publicIdentity|null}; organiser: publicIdentity|null
 */
export function chathamPlus({ items = [], roster = {}, organiser = null } = {}) {
  const entries = rosterEntries(roster);
  const byKey = new Map(entries);
  const org = organiser ? publicIdentity(organiser) : null;
  const claimed = [...new Map(entries.filter(([, v]) => v).map(([, v]) => [v.encPub.x, v])).values()];
  const inRoom = org && !claimed.some((c) => c.encPub.x === org.encPub.x) ? [...claimed, org] : claimed;
  const tmp = []; // {tmp, kind, plaintext, recipients}
  const newSeal = (kind, plaintext, recipients) => { const t = `t${tmp.length}`; tmp.push({ tmp: t, kind, plaintext, recipients }); return t; };
  const blocks = items.map((it, i) => {
    let text = String(it?.text ?? '');
    // longest first, so "[Person 12]" is never split by "[Person 1]"
    const spans = [
      ...(it?.names || []).map((n) => ({ find: String(n.token), kind: 'name', plaintext: String(n.realName ?? ''), public: !!n.public })),
      ...(it?.sensitive || []).map((s) => ({ find: String(s.placeholderText), kind: 'sensitive', plaintext: String(s.plaintext ?? ''), public: false })),
    ].filter((s) => s.find).sort((a, b) => b.find.length - a.find.length);
    for (const s of spans) {
      if (!text.includes(s.find)) continue;
      const rep = s.public ? s.plaintext : `⟦s${newSeal(s.kind, s.plaintext, inRoom)}⟧`;
      text = text.replace(new RegExp(esc(s.find), 'g'), () => rep);
    }
    return { id: `b${i + 1}`, topic: String(it?.topic ?? ''), kind: it?.kind, text, _prov: [...new Set((it?.provenance || []).map(String))] };
  });
  for (const b of blocks) for (const k of b._prov) {
    const who = byKey.get(k);
    newSeal('attribution', JSON.stringify({ blockId: b.id, note: ATTRIBUTION_NOTE }), who ? [who] : []);
  }
  const topics = new Map();
  for (const b of blocks) {
    if (!topics.has(b.topic)) topics.set(b.topic, { speakers: new Set(), blockIds: [] });
    const t = topics.get(b.topic);
    t.blockIds.push(b.id);
    for (const k of b._prov) t.speakers.add(k);
  }
  for (const [topic, t] of topics) newSeal('count', JSON.stringify({ topic, speakers: t.speakers.size, blockIds: t.blockIds }), org ? [org] : []);
  // seal ids carry no order information: shuffle, then number
  const ids = new Map(shuffle(tmp).map((s, j) => [s.tmp, `${j + 1}`]));
  const publicBlocks = blocks.map(({ _prov, ...b }) => ({ ...b, text: b.text.replace(/⟦s(t\d+)⟧/g, (_, t) => `⟦s${ids.get(t)}⟧`) })); // eslint-disable-line no-unused-vars
  const seals = tmp.map((s) => ({ id: ids.get(s.tmp), kind: s.kind, plaintext: s.plaintext, recipients: s.recipients })).sort((a, b) => Number(a.id) - Number(b.id));
  return { publicBlocks, seals };
}

/** Seal counts per kind (for reports; derived from the policy output, not from the artefact, where kinds are hidden). */
export function sealCounts(seals) {
  const c = { attribution: 0, name: 0, sensitive: 0, count: 0 };
  for (const s of seals) c[s.kind] = (c[s.kind] || 0) + 1;
  return c;
}

/**
 * resealFor(artefactSource, newRoster, {signer, organiser?, slots?}) → Promise<Artefact>   (slots: key entries per seal, see sealArtefact)
 * Re-runs the policy over the private source (held by the hub) with the updated roster and signs a fresh artefact.
 * The old artefact stays readable by its old recipients; nothing is revoked.
 */
export async function resealFor(source, newRoster, { signer = source?.signer, organiser, slots = null } = {}) {
  if (!source?.items) throw new Error('resealFor: source.items missing');
  const org = organiser !== undefined ? organiser : (source.organiser ?? (source.organiserKey ? newRoster?.[source.organiserKey] : null) ?? null);
  const { publicBlocks, seals } = chathamPlus({ items: source.items, roster: newRoster, organiser: org });
  return sealArtefact({ meta: { ...source.meta, policy: POLICY }, publicBlocks, seals, signer, slots });
}
