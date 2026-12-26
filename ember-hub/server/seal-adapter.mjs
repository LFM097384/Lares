// ember-hub · 封存库的唯一入口:ember/seal/(seal-core 维护,本目录不改它)。
// 浏览器从 /lib/seal/ 载入同一份同构模块(下面 BROWSER_MODULES 列出的那些,只用 WebCrypto)。
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SEAL_DIR = path.join(HERE, '..', '..', 'ember', 'seal');
// 只有这几个是同构的,可以给浏览器;from-transcript / cli / env 只在服务器端
export const BROWSER_MODULES = new Set(['identity.mjs', 'artefact.mjs', 'util.mjs', 'curves.mjs', 'vendor/noble-curves-25519.mjs', 'transcript.mjs', 'link.mjs', 'box.mjs', 'review.mjs', 'policy.mjs', 'lexical.mjs', 'sensitive.mjs', 'owners.mjs', 'audience.mjs', 'minutes-text.mjs', 'messages.mjs']);

export { generateIdentity, publicIdentity, checkIdentity } from '../../ember/seal/identity.mjs';
export { sealArtefact, openArtefact, verifyArtefact, publicOnly, renderView, taskMarks } from '../../ember/seal/artefact.mjs';
export { chathamPlus, resealFor, publishable, sealCounts } from '../../ember/seal/policy.mjs';
export { sealBox, openBox, isBox } from '../../ember/seal/box.mjs';
export { newLinkSeed, identityFromSeed, linkFor, parseLink } from '../../ember/seal/link.mjs';
export { buildReview, applyReview, ReviewError } from '../../ember/seal/review.mjs';
export { canonical, sha256, b64u, utf8 } from '../../ember/seal/util.mjs';
export { processTranscript, suggestSplits, cleanLines } from '../../ember/seal/from-transcript.mjs';
export { processMinutes } from '../../ember/seal/from-minutes.mjs';
export { looksLikeMinutes, parseMinutes } from '../../ember/seal/minutes-text.mjs';
export { sentencesOf, partsOf, cutsFromAudience } from '../../ember/seal/audience.mjs';
