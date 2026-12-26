#!/usr/bin/env node
// Ember Seal CLI (Node only).
//   node ember/seal/cli.mjs keygen <name> [--out <dir>]                 → writes <dir>/<slug>.json (full identity), prints id
//   node ember/seal/cli.mjs seal <transcript> --ids <dir> [--organiser <name>] [--title T] [--date YYYY-MM-DD]
//                               [--lang en|zh] [--mock] [--source <file>] [--out <file>]
//        identities in <dir>/*.json are matched to speaker labels by name; <dir>/ember.json is the signer (created if absent).
//        DeepSeek is loaded from .data/ember-hub/deepseek.env unless --mock. Artefact → stdout (or --out).
//   node ember/seal/cli.mjs open <file> --as <identity.json|none> [--json]
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { join, basename } from 'node:path';
import { generateIdentity, publicIdentity } from './identity.mjs';
import { sealArtefact, openArtefact, renderView } from './artefact.mjs';
import { chathamPlus, sealCounts } from './policy.mjs';
import { parseTranscript } from './transcript.mjs';

function parseArgs(argv) {
  const pos = [], o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) { const k = a.slice(2); const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true; o[k] = v; }
    else pos.push(a);
  }
  return { pos, o };
}
const slug = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'identity';
const readJSON = (f) => JSON.parse(readFileSync(f, 'utf8'));
const norm = (s) => String(s).trim().toLowerCase();

export async function main(argv = process.argv.slice(2), io = { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) }) {
  const [cmd, ...rest] = argv;
  const { pos, o } = parseArgs(rest);
  if (cmd === 'keygen') {
    if (!pos[0]) throw new Error('usage: keygen <name> [--out <dir>]');
    const id = await generateIdentity({ name: pos[0] });
    const dir = typeof o.out === 'string' ? o.out : '.';
    mkdirSync(dir, { recursive: true });
    const f = join(dir, `${slug(pos[0])}.json`);
    writeFileSync(f, JSON.stringify(id, null, 2));
    io.out(`${id.id} ${f}\n`);
    return 0;
  }
  if (cmd === 'seal') {
    if (!pos[0] || typeof o.ids !== 'string') throw new Error('usage: seal <transcript> --ids <dir>');
    const lines = parseTranscript(readFileSync(pos[0], 'utf8'));
    const files = readdirSync(o.ids).filter((f) => f.endsWith('.json'));
    const ids = files.map((f) => ({ f, j: readJSON(join(o.ids, f)) })).filter((x) => x.j?.id && (x.j.enc || x.j.encPub));
    let signer = ids.find((x) => basename(x.f) === 'ember.json')?.j;
    if (!signer?.sig?.privateJwk) { signer = await generateIdentity({ name: 'Ember' }); writeFileSync(join(o.ids, 'ember.json'), JSON.stringify(signer, null, 2)); }
    const people = ids.filter((x) => basename(x.f) !== 'ember.json').map((x) => x.j);
    const speakers = [...new Set(lines.map((l) => l.speaker))];
    const roster = Object.fromEntries(speakers.map((s) => { const p = people.find((x) => norm(x.name) === norm(s)); return [s, p ? publicIdentity(p) : null]; }));
    for (const p of people) if (!speakers.some((s) => norm(s) === norm(p.name))) roster[`attendee:${p.name}`] = publicIdentity(p); // silent attendees
    const orgName = typeof o.organiser === 'string' ? o.organiser : speakers[0];
    const orgP = people.find((x) => norm(x.name) === norm(orgName));
    let llm = null;
    if (!o.mock) {
      const { deepseekFromEnv } = await import('./env.mjs');
      const ds = deepseekFromEnv();
      if (!ds) throw new Error('DeepSeek env (.data/ember-hub/deepseek.env) not found; use --mock for the offline gate');
      llm = ds.llm;
    }
    const { processTranscript } = await import('./from-transcript.mjs');
    const r = await processTranscript({ lines, title: typeof o.title === 'string' ? o.title : basename(pos[0]).replace(/\.[^.]+$/, ''), date: typeof o.date === 'string' ? o.date : null, lang: o.lang, llm, organiserKey: orgName, onProgress: (s) => io.err(`[seal] ${s}\n`) });
    const { publicBlocks, seals, highlights } = chathamPlus({ items: r.items, roster, organiser: orgP ? publicIdentity(orgP) : null, highlights: r.source.highlights });
    const art = await sealArtefact({ meta: r.source.meta, publicBlocks, seals, highlights, signer });
    if (typeof o.source === 'string') writeFileSync(o.source, JSON.stringify(r.source, null, 2));
    const json = JSON.stringify(art, null, 2);
    if (typeof o.out === 'string') writeFileSync(o.out, json); else io.out(json + '\n');
    io.err(`[seal] ${publicBlocks.length} blocks, seals ${JSON.stringify(sealCounts(seals))}\n`);
    return 0;
  }
  if (cmd === 'open') {
    if (!pos[0] || !o.as) throw new Error('usage: open <file> --as <identity.json|none>');
    const art = readJSON(pos[0]);
    const who = o.as === 'none' || o.as === true ? null : readJSON(o.as);
    const view = await openArtefact(art, who);
    io.out((o.json ? JSON.stringify(view, null, 2) : renderView(view)) + '\n');
    return 0;
  }
  throw new Error('usage: cli.mjs keygen <name> | seal <transcript> --ids <dir> | open <file> --as <identity.json>');
}

if (process.argv[1] && import.meta.url.endsWith(basename(process.argv[1])) && existsSync(process.argv[1])) {
  main().then((c) => { process.exitCode = c; }, (e) => { process.stderr.write(`${e.message}\n`); process.exitCode = 1; });
}
