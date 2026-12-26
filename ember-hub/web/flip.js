// Ember Hub · things on a page that change places: they glide from where they were to where they are now, instead of jumping.
// Only transforms move, so a long page keeps its frame rate; with reduced motion nothing moves at all.
import { calm } from './minutes.js';

export const EASE = 'cubic-bezier(.22,.7,.2,1)';
/** Remember where things are: key → distance from the top of the window. Call the result after the change to let them glide. */
export function places(root, sel, keyOf) {
  const was = new Map(), H = innerHeight;
  if (!calm()) for (const e of root.querySelectorAll(sel)) { const k = keyOf(e); if (k != null && !was.has(k)) was.set(k, e.getBoundingClientRect().top); }
  return (rootNow = root, { ms = 420, sel: selNow = sel, keyOf: keyNow = keyOf, shift = 0 } = {}) => {
    if (calm() || !was.size) return 0;
    const moves = [];
    for (const e of rootNow.querySelectorAll(selNow)) {
      const from = was.get(keyNow(e)); if (from == null) continue;
      const to = e.getBoundingClientRect().top, d = from - to - shift; // shift: how far the sheet itself is carried
      if (Math.abs(d) < 1 || (from > H && to > H) || (from < -200 && to < -200)) continue; // nobody would see it
      moves.push([e, Math.max(-H, Math.min(H, d))]);
    }
    for (const [e, d] of moves) e.animate([{ transform: `translateY(${d}px)` }, { transform: 'none' }], { duration: ms, easing: EASE });
    return moves.length;
  };
}
/** change() moves things about inside root; whatever matches `sel` glides. */
export function flip(root, sel, keyOf, change, opts) { const settle = places(root, sel, keyOf), r = change(); settle(root, opts); return r; }
