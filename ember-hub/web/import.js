// Ember Hub · bringing in a transcript: read the file, say what was understood, put names to numbered speakers.
// All of it happens in this browser; the server gets the text when the person presses "Write the minutes".
import { parseTranscriptFile, renameSpeakers, serializeTranscript } from '/lib/seal/transcript.mjs';
import { readTranscriptFile, fromFileName } from './filetext.js';
import { h } from './dom.js';
import { t } from './i18n.js';
import { avatar } from './core.js';
import './reach-strings.js';

export const ACCEPT = '.vtt,.srt,.txt,.docx,.md,text/plain,text/vtt,application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export { fromFileName };
/** → text; throws an Error whose message can be shown as it is. */
export async function readFile(f) {
  try { return (await readTranscriptFile(new Uint8Array(await f.arrayBuffer()))).text; }
  catch (e) { throw new Error(t(`im.err.${e.code}`) === `im.err.${e.code}` ? t('im.err.damaged') : t(`im.err.${e.code}`)); }
}
/** Up to three things this person said, long enough to recognise them by. */
function quotes(lines) {
  const cut = (s) => (s.length > 90 ? `${s.slice(0, 88)}…` : s), good = lines.filter((l) => l.text.length >= 8), from = good.length >= 2 ? good : lines;
  const best = [...from].sort((a, b) => Math.min(b.text.length, 60) - Math.min(a.text.length, 60)).slice(0, 3);
  return lines.filter((l) => best.includes(l)).map((l) => cut(l.text));
}
const clock = (s) => (s === undefined ? '' : `${s >= 3600 ? `${Math.floor(s / 3600)}:` : ''}${String(Math.floor(s / 60) % 60).padStart(s >= 3600 ? 2 : 1, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`);

/** importer({box, onchange}): draws into `box`; read(text) → parses; speakers() → [{label, name, lines}]; blocked() → a sentence or ''; result(myLabel) → {transcript, myLabel} */
export function importer({ box, onchange }) {
  let P = null; const names = {};
  const count = () => { const n = new Map(); for (const l of P.lines) n.set(l.speaker, (n.get(l.speaker) || 0) + 1); return n; };
  const shown = (label) => (names[label] || '').trim() || (label === 'Unknown' ? t('im.nobody') : label);
  const alone = () => P && P.speakers.length === 1 && P.report.unnamed.length === 1; // everything under one made-up label
  const field = (label, ph) => h('input', { class: 'input', 'data-name-for': label, value: names[label] || '', placeholder: ph, 'aria-label': t('im.nameFor', { x: shown(label) }), maxlength: 60, autocomplete: 'off', spellcheck: 'false',
    oninput: (e) => { names[label] = e.target.value; onchange(); } });

  function draw() {
    const n = count(), un = P.report.unnamed, known = P.speakers.filter((s) => !un.includes(s)), skipped = P.report.skipped;
    const parts = [];
    if (!P.lines.length) parts.push(h('div', { class: 'small err-text' }, t('im.empty')));
    else if (alone()) {
      parts.push(h('b', { class: 'err-text' }, t('im.oneT')), h('p', {}, t('im.one')),
        h('p', { class: 'small muted' }, t('im.read')), h('ul', { class: 'im-quotes', id: 'im-read' }, P.lines.slice(0, 3).map((l) => h('li', {}, l.text.length > 90 ? `${l.text.slice(0, 88)}…` : l.text))),
        h('p', { class: 'small' }, t('im.fix')), h('pre', { class: 'im-shape' }, t('im.shape')),
        h('label', { class: 'field' }, t('im.onlyOne'), field(P.speakers[0], t('im.namePh'))));
    } else {
      parts.push(h('b', {}, t(P.tool ? 'im.fromTool' : 'new.detected', { n: P.speakers.length, tool: P.tool ? t(`im.tool.${P.tool}`) : '' })));
      if (known.length) parts.push(h('div', { class: 'speakers', id: 'speakers' }, known.map((s) => h('span', { class: 'spk', 'data-label': s }, avatar(s), s, h('span', { class: 'n' }, t('new.lines', { n: n.get(s) }))))));
      if (un.length) parts.push(h('div', { class: 'im-names', id: 'im-names' }, h('p', {}, t(P.speakers.length === un.length ? 'im.who' : 'im.whoSome')),
        un.map((s) => { const mine = P.lines.filter((l) => l.speaker === s); return h('div', { class: 'im-voice', 'data-label': s }, h('div', { class: 'im-label' }, h('b', {}, s === 'Unknown' ? t('im.nobody') : s), h('span', { class: 'n small muted' }, t('new.lines', { n: n.get(s) }), mine[0].t !== undefined ? ` · ${clock(mine[0].t)}` : '')),
          field(s, t('im.namePh')), h('ul', { class: 'im-quotes' }, quotes(mine).map((q) => h('li', {}, q)))); }), h('p', { class: 'small muted' }, t('im.whoNote'))));
    }
    if (skipped.length) parts.push(h('details', { class: 'im-skipped', id: 'im-skipped' }, h('summary', { class: 'small' }, t('im.skipped', { n: skipped.length })), h('ul', {}, skipped.slice(0, 30).map((s) => h('li', { class: 'small muted' }, s.length > 120 ? `${s.slice(0, 118)}…` : s)))));
    box.replaceChildren(h('div', { class: 'sunk' }, parts));
  }
  return {
    read(text) { P = parseTranscriptFile(text); for (const k of Object.keys(names)) if (!P.speakers.includes(k)) delete names[k]; draw(); return P; },
    clear() { P = null; box.replaceChildren(); },
    say(message) { P = null; box.replaceChildren(h('div', { class: 'sunk', id: 'im-error', role: 'alert' }, h('b', { class: 'err-text' }, message), h('p', { class: 'small' }, t('im.fix')), h('pre', { class: 'im-shape' }, t('im.shape')))); },
    /** The day written above the transcript (飞书妙记 does that). */
    date() { const m = /(20\d\d)[年/-](\d{1,2})[月/-](\d{1,2})/.exec(P?.report.skipped.slice(0, 5).join('\n') || ''); return m && m[2] <= 12 && m[3] <= 31 ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : null; },
    ready: () => !!P?.lines.length,
    speakers: () => { if (!P) return []; const n = count(); return P.speakers.filter((s) => s !== 'Unknown' || names[s]?.trim()).map((s) => ({ label: s, name: shown(s), lines: n.get(s) })); },
    blocked: () => (!P?.lines.length ? t('im.empty') : alone() && !names[P.speakers[0]]?.trim() ? t('im.needOne') : ''),
    result(label) { const r = renameSpeakers(P, names), me = label && P.speakers.includes(label) ? names[label]?.replace(/\s+/g, ' ').trim() || label : null; return { transcript: serializeTranscript(r), myLabel: me }; },
  };
}
