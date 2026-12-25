// ember-hub/record · child process that downloads the speech models (its own process so that proxy settings can be passed to Node).
import { download, manifestFor } from './models.mjs';
process.on('disconnect', () => process.exit(0));
let sent = 0;
try {
  await download({ dir: process.argv[2], manifest: manifestFor(), onProgress: (p) => { const now = Date.now(); if (now - sent > 300 || p.done === p.total) { sent = now; process.send(p); } } });
  process.send({ finished: true }, () => process.exit(0));
} catch (e) { process.send({ error: e.code === 'disk_full' || e.code === 'bad_checksum' ? e.code : 'download_failed', detail: String(e.detail || e.message).slice(0, 200) }, () => process.exit(1)); }
