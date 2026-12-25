#!/usr/bin/env node
// Rebuilds noble-curves-25519.mjs from the published npm packages and checks it against CHECKSUM (nothing else in the repo needs npm):
//   node ember/seal/vendor/build.mjs           (compare)
//   node ember/seal/vendor/build.mjs --write   (after changing a version: also review the diff, and update README.md)
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url)), OUT = path.join(HERE, 'noble-curves-25519.mjs'), SUM = path.join(HERE, 'CHECKSUM');
export const VERSIONS = { '@noble/curves': '2.5.2', '@noble/hashes': '2.5.1', esbuild: '0.28.2' };
const BANNER = `/*! @noble/curves ${VERSIONS['@noble/curves']} (ed25519, x25519) + @noble/hashes ${VERSIONS['@noble/hashes']} (sha512). MIT License, (c) 2022 Paul Miller (paulmillr.com). See LICENSE and README.md in this folder. Built by build.mjs; do not edit. */`;

const dir = mkdtempSync(path.join(os.tmpdir(), 'noble-'));
try {
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ private: true, type: 'module', dependencies: VERSIONS }));
  writeFileSync(path.join(dir, 'entry.js'), "export { ed25519, x25519 } from '@noble/curves/ed25519.js';\n");
  const sh = (c) => execSync(c, { cwd: dir, stdio: 'inherit' });
  sh('npm install --no-audit --no-fund --ignore-scripts=false');
  writeFileSync(path.join(dir, 'banner.txt'), BANNER);
  const { build, stop } = await import(new URL(`file:///${path.join(dir, 'node_modules/esbuild/lib/main.js').replace(/\\/g, '/')}`));
  const r = await build({ entryPoints: [path.join(dir, 'entry.js')], bundle: true, format: 'esm', target: 'es2020', minify: true, legalComments: 'none', charset: 'ascii', banner: { js: BANNER }, write: false, absWorkingDir: dir });
  await stop(); // its service holds the folder open
  const text = r.outputFiles[0].text, sum = createHash('sha256').update(text).digest('hex');
  if (process.argv.includes('--write')) { writeFileSync(OUT, text); writeFileSync(SUM, `${sum}  noble-curves-25519.mjs\n`); console.log(`written: ${text.length} bytes, sha256 ${sum}`); }
  else { const ok = text === readFileSync(OUT, 'utf8').replace(/\r\n/g, '\n') && readFileSync(SUM, 'utf8').startsWith(sum); console.log(ok ? 'same as the committed file' : 'DIFFERENT from the committed file'); process.exitCode = ok ? 0 : 1; }
} finally { try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { console.warn(`could not delete ${dir}`); } } // on Windows esbuild.exe can stay locked for a while
