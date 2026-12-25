// Ember Hub · for the reach tests: a published meeting with personal links, and a browser without the native curves.
import { register, waitReady, seal, client, startHub } from './helpers.mjs';
import { readFileSync } from 'node:fs';
import { zip } from '../web/zip.js';

export const TALK = `Dana Wolfe: The library stays open on Sundays from March.
Ada Brook: The roof repair costs 9,200 euros and must be finished by June.
Bram Vos: The reading group needs a bigger room on Tuesdays.
Ada Brook: I will be away next week because of my mother's surgery.
Bram Vos: We need to send the Zephyr invoice for February.
Dana Wolfe: We agreed that the summer party moves to the garden.`;

/** → {h, id, links:{ada}, close}: published, with one personal link for Ada. */
export async function publishedMeeting({ talk = TALK, lang = 'en', title = 'Library board', who = 'Ada Brook' } = {}) {
  const h = await startHub({ flow: null }), org = client(h.base), me = await register(org, 'Dana Wolfe');
  const { data: m } = await org.call('/api/meetings', { method: 'POST', body: { title, date: '2026-12-08', lang, transcript: talk, flow: 'links', myLabel: null } });
  await waitReady(org, m.id);
  const d = (await org.call(`/api/meetings/${m.id}/draft`)).data, { source, decisions } = await seal.openBox(me, d.box, { context: `draft:${m.id}` });
  const seed = seal.newLinkSeed(), reader = await seal.identityFromSeed(seed);
  const r = await org.call(`/api/meetings/${m.id}/publish`, { method: 'POST', body: { source, decisions, recipients: [{ label: who, pub: seal.publicIdentity(reader) }] } });
  if (r.status !== 200) throw new Error(`publish ${r.status} ${JSON.stringify(r.data)}`);
  return { h, id: m.id, seed, link: seal.linkFor({ origin: h.base, meetingId: m.id, seed }), close: () => h.close() };
}

/** What server/public.mjs sends with every page of a hosted hub. */
export const PUBLIC_HEADERS = { 'content-security-policy': /'Content-Security-Policy': "([^"]+)"/.exec(readFileSync(new URL('../server/public.mjs', import.meta.url), 'utf8'))[1] };

/** Runs in the page before anything else: WebCrypto as it was before X25519 and Ed25519. */
export function withoutCurves() {
  const s = SubtleCrypto.prototype;
  for (const k of ['importKey', 'generateKey', 'deriveBits', 'deriveKey', 'sign', 'verify']) {
    const old = s[k];
    s[k] = function (...a) { if (a.some((x) => /^(?:X25519|Ed25519)$/i.test(String((x && x.name) || x)))) return Promise.reject(new DOMException('Algorithm: Unrecognized name', 'NotSupportedError')); return old.apply(this, a); };
  }
}

/** A Word file with these paragraphs; "\n" inside one is a line break, as Teams writes it. */
export const doc = (paragraphs) => `<?xml version="1.0"?><w:document xmlns:w="x"><w:body>${paragraphs.map((p) => `<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="1"/></w:tabs></w:pPr>${p.split('\n').map((l) => `<w:r><w:t xml:space="preserve">${l.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</w:t></w:r>`).join('<w:r><w:br/></w:r>')}</w:p>`).join('')}<w:sectPr/></w:body></w:document>`;
export const docx = (paragraphs) => zip([['[Content_Types].xml', '<Types/>'], ['word/document.xml', doc(paragraphs)]]);
