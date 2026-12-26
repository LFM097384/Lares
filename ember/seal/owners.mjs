// Ember Seal · who is responsible, and what matters most: the rules both the review and the policy follow. Isomorphic.
//
// item.owners = [{label|null, name}]   label: a speaker label of this meeting; null: somebody who did not speak
// source.showOwners                    false switches the owners of the whole meeting off (missing = on)
// source.highlights = [block id]       up to three points for somebody with ten seconds; ids only, never text
//
// A name next to a task is a narrow exception to "the room does not see who said what": taking a task on is an outcome of
// the meeting, not an opinion. So only tasks and decisions can have an owner; a view or a fact never can.
export const MAX_OWNERS = 8, MAX_HIGHLIGHTS = 3;
export const ownable = (kind) => kind === 'todo' || kind === 'decision';
const tidy = (s) => String(s ?? '').normalize('NFC').replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/[⟦⟧{}]/g, '').replace(/\s+/g, ' ').trim();

/** Owners as stored: known labels or names, no duplicates. `strict` → null instead of leaving bad entries out. */
export function cleanOwners(list, speakers = [], { strict = false } = {}) {
  if (list == null && !strict) return [];
  if (!Array.isArray(list) || (strict && list.length > MAX_OWNERS)) return strict ? null : [];
  const out = [], known = new Set(speakers.map(String));
  for (const o of list) {
    const named = typeof o?.name === 'string' ? tidy(o.name) : '';
    const label = typeof o?.label === 'string' && known.has(o.label) ? o.label : o?.label == null && known.has(named) ? named : null;
    const name = label ?? named;
    if ((typeof o?.label === 'string' && label === null) || !name || (label === null && name.length > 60)) { if (strict) return null; continue; }
    if (!out.some((x) => x.name === name)) out.push({ label, name });
  }
  return out.slice(0, MAX_OWNERS);
}

const solid = (s) => String(s ?? '').replace(/[\s\p{P}\p{S}]/gu, '').length;
/** May a point stand at the top? Not when most of what it says is sealed. */
export const mostlyPublic = (publicText, sealedTexts) => solid(publicText) > 0 && solid(publicText) >= sealedTexts.reduce((n, s) => n + solid(s), 0);
/** The ids of `list` that exist and may be shown, in order, at most three. ok: id → boolean */
export const cleanHighlights = (list, ok) => [...new Set((Array.isArray(list) ? list : []).filter((x) => typeof x === 'string' && ok(x)))].slice(0, MAX_HIGHLIGHTS);
/** The id of every item: its own when all are usable, otherwise by position (the same rule everywhere). */
export function itemIds(items) {
  const ids = items.map((it) => it?.id);
  return ids.every((x) => /^b\d+$/.test(x ?? '')) && new Set(ids).size === ids.length ? ids : items.map((_, i) => `b${i + 1}`);
}