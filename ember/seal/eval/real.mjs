#!/usr/bin/env node
// Ember Seal · makes "Name: text" transcripts from published meeting corpora (Node only). See README.md for sources and licences.
//   node ember/seal/eval/real.mjs [--data .data/real-meetings]
// Reads QMSum/data (ICSI, AMI) and aishell4/*.TextGrid, writes prepared/<id>.<lang>.txt. Nothing under .data is committed.
// names.json (also only there): {"text":{"First":"Invented"}, "speakers":{"<id>":{"<label in the corpus>":"Invented Name"}}}
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DATA = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '.data', 'real-meetings');
export const REAL = {
  dev: ['Bmr018.en', 'Bro007.en', 'TS3005d.en', 'S_R003S03C01.zh'],
  held: ['Bmr011.en', 'Bed012.en', 'IS1003d.en', 'L_R004S06C01.zh'],
};

/** Corpus text → what a transcription service would write: no {markers}, normal spacing. Fillers and broken words stay. */
export function tidy(s) {
  return String(s).replace(/\{[^}]*\}|<[^>]*>|&/g, ' ').replace(/(?<=\b\p{L})_(?=\p{L}?)/gu, '').replace(/_/g, '')
    .replace(/\s+(?=['’](?:s|re|ve|ll|d|m|t)\b)/g, '').replace(/\bn 't\b/g, "n't").replace(/\s+([,.?!;:])/g, '$1').replace(/(\w) - (\w)/g, '$1-$2')
    .replace(/" ([^"]*?) "/g, '"$1"').replace(/([,.])(?:\s*,)+/g, '$1').replace(/\s+/g, ' ').replace(/^[\s,.;:?!，。、-]+(?=\S)/, '').trim();
}
/** A Praat TextGrid (one tier per speaker) → turns in time order. */
export function fromTextGrid(grid) {
  const out = [];
  for (const tier of grid.split(/item \[\d+\]:/).slice(1)) {
    const who = tier.match(/name = "([^"]*)"/)?.[1];
    for (const m of tier.matchAll(/xmin = ([\d.]+)\s+xmax = [\d.]+\s+text = "([^"]*)"/g)) if (tidy(m[2])) out.push({ speaker: who, text: tidy(m[2]), t: Number(m[1]) });
  }
  return out.sort((a, b) => a.t - b.t);
}
const main = () => {
  const names = JSON.parse(readFileSync(join(DATA, 'names.json'), 'utf8')), keys = Object.keys(names.text);
  const re = new RegExp(`\\b(${keys.join('|')})\\b(?!['’]t)`, 'g');
  mkdirSync(join(DATA, 'prepared'), { recursive: true });
  for (const f of [...REAL.dev, ...REAL.held]) {
    const [id, lang] = f.split('.');
    let turns;
    if (lang === 'zh') turns = fromTextGrid(readFileSync(join(DATA, 'aishell4', `${id}.TextGrid`), 'utf8'));
    else {
      const file = ['Academic', 'Product'].map((d) => join(DATA, 'QMSum', 'data', d, 'all', `${id}.json`)).find(existsSync);
      turns = JSON.parse(readFileSync(file, 'utf8')).meeting_transcripts.map((t) => ({ speaker: t.speaker, text: tidy(t.content).replace(re, (m) => names.text[m]) }));
    }
    const lines = [];
    for (const t of turns) {
      if (!/[\p{L}\p{N}]/u.test(t.text)) continue;
      const speaker = names.speakers[id][t.speaker];
      if (!speaker) throw new Error(`${id}: no name for ${t.speaker}`);
      const last = lines.at(-1);
      if (last?.speaker === speaker) last.text += (lang !== 'zh' ? ' ' : /[，。？！、]$/.test(last.text) ? '' : '，') + t.text; else lines.push({ speaker, text: t.text });
    }
    writeFileSync(join(DATA, 'prepared', `${f}.txt`), lines.map((l) => `${l.speaker}: ${l.text}`).join('\n') + '\n');
    console.log(f, lines.length, 'turns', lang === 'zh' ? lines.reduce((n, l) => n + l.text.length, 0) + ' characters' : lines.reduce((n, l) => n + l.text.split(' ').length, 0) + ' words');
  }
};
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
