// `node --test ember-hub/` 的入口(package.json main):载入全部 *.test.mjs。
import { readdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
const HERE = path.dirname(fileURLToPath(import.meta.url));
for (const f of readdirSync(HERE).filter((x) => x.endsWith('.test.mjs')).sort()) await import(pathToFileURL(path.join(HERE, f)).href);
