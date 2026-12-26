// Ember Seal · policy "chatham-plus" (v1, hard-coded). Isomorphic.
//   attribution     → that speaker only           (one seal per block × contributing speaker)
//   name (private)  → all claimed participants + organiser
//   sensitive span  → all claimed participants + organiser
//   count           → organiser only              ("n people spoke on this topic")
//   owner           → all claimed participants + organiser  (who is responsible for a task; the block only says that there is one)
//   mine            → the responsible person only          ("this one is yours")
//   public names (public figures / office-holders per the gate's rules) stay in the public layer.
import { shuffle } from './util.mjs';
import { publicIdentity } from './identity.mjs';
import { sealArtefact } from './artefact.mjs';
import { ownable, cleanHighlights, mostlyPublic, itemIds } from './owners.mjs';

export const POLICY = 'chatham-plus';
export const ATTRIBUTION_NOTE = 'You contributed to this point.';
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const rosterEntries = (roster) => Object.entries(roster || {}).map(([k, v]) => [k, v ? publicIdentity(v) : null]);

/**
 * chathamPlus({items, roster, organiser, showOwners?, highlights?}) → {publicBlocks, seals, highlights}
 *   items: [{topic, kind, text, provenance:[speakerKey], sensitive:[{placeholderText, plaintext}], names:[{token, realName, public}],
 *           owners:[{label: speakerKey|null, name}]}]
 *   roster: {speakerKey → publicIdentity|null}; organiser: publicIdentity|null
 */
export function chathamPlus({ items = [], roster = {}, organiser = null, showOwners = true, highlights = [] } = {}) {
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
  if (showOwners !== false) items.forEach((it, i) => {
    const owners = ownable(it?.kind) ? (it.owners || []).filter((o) => o?.name) : [], b = blocks[i];
    if (!owners.length) return;
    b.owned = true; // which seal holds the name is not said
    newSeal('owner', JSON.stringify({ blockId: b.id, names: owners.map((o) => String(o.name)) }), inRoom);
    // always one per owner who spoke, opened by nobody when that seat is empty (like an attribution)
    for (const k of new Set(owners.map((o) => o.label).filter((x) => x != null).map(String))) newSeal('mine', JSON.stringify({ blockId: b.id }), byKey.get(k) ? [byKey.get(k)] : []);
  });
  // highlights name items; the file numbers its blocks anew
  const at = new Map(itemIds(items).map((id, i) => [id, i]));
  const shown = cleanHighlights(highlights, (id) => at.has(id) && mostlyPublic(blocks[at.get(id)].text.replace(/⟦s(t\d+)⟧/g, ' '), [...blocks[at.get(id)].text.matchAll(/⟦s(t\d+)⟧/g)].map((m) => tmp[Number(m[1].slice(1))].plaintext))).map((id) => blocks[at.get(id)].id);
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
  return { publicBlocks, seals, highlights: shown };
}

/** Seal counts per kind (for reports; derived from the policy output, not from the artefact, where kinds are hidden). */
export function sealCounts(seals) {
  const c = { attribution: 0, name: 0, sensitive: 0, count: 0 };
  for (const s of seals) c[s.kind] = (c[s.kind] || 0) + 1;
  return c;
}

/** Key entries per seal: multiples of 8, so a file shows only a rough group size. */
export const slotsFor = (n) => Math.ceil(Math.max(1, n) / 8) * 8;
/**
 * publishable({reviewed, recipients, organiser, meta, revision}) → {source, roster, slots}: what a reviewed meeting becomes for
 * resealFor(source, roster, {signer, organiser, slots}). The hub publishes with it and the browser previews with it.
 *   recipients: [{label|null, pub}] in order, already checked; label = a speaker of this meeting, null = was there, did not speak
 *   meta: {meetingId, title, date}; only these, the language, the participants and the revision are signed and public
 */
export function publishable({ reviewed, recipients = [], organiser, meta = {}, revision = 1 }) {
  const bare = (p) => ({ id: p.id, name: '', encPub: { kty: 'OKP', crv: 'X25519', x: p.encPub.x }, sigPub: { kty: 'OKP', crv: 'Ed25519', x: p.sigPub.x } });
  const roster = {}, me = publicIdentity(organiser), keys = new Set();
  recipients.forEach((r, i) => { const pub = bare(publicIdentity(r.pub)); keys.add(pub.encPub.x); roster[r.label == null ? `a:${i}` : `s:${r.label}`] = pub; });
  // the organiser's own seat (chosen at import) is theirs unless the list says otherwise
  const seat = reviewed.organiserKey;
  if (seat && !roster[`s:${seat}`] && !keys.has(me.encPub.x)) roster[`s:${seat}`] = me;
  const source = { ...reviewed, items: reviewed.items.map((it) => ({ ...it, provenance: (it.provenance || []).map((k) => `s:${k}`), owners: (it.owners || []).map((o) => ({ ...o, label: o.label == null ? null : `s:${o.label}` })) })),
    meta: { meetingId: meta.meetingId, title: meta.title, date: meta.date, lang: reviewed.meta?.lang, participants: reviewed.meta?.participants, revision } };
  return { source, roster, slots: slotsFor(new Set([...Object.values(roster), me].map((p) => p.encPub.x)).size) };
}

/**
 * resealFor(artefactSource, newRoster, {signer, organiser?, slots?}) → Promise<Artefact>   (slots: key entries per seal, see sealArtefact)
 * Re-runs the policy over the private source (held by the hub) with the updated roster and signs a fresh artefact.
 * The old artefact stays readable by its old recipients; nothing is revoked.
 */
export async function resealFor(source, newRoster, { signer = source?.signer, organiser, slots = null } = {}) {
  if (!source?.items) throw new Error('resealFor: source.items missing');
  const org = organiser !== undefined ? organiser : (source.organiser ?? (source.organiserKey ? newRoster?.[source.organiserKey] : null) ?? null);
  const { publicBlocks, seals, highlights } = chathamPlus({ items: source.items, roster: newRoster, organiser: org, showOwners: source.showOwners, highlights: source.highlights });
  return sealArtefact({ meta: { ...source.meta, policy: POLICY }, publicBlocks, seals, highlights, signer, slots });
}
