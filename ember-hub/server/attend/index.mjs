// ember-hub/attend · put together: is there a browser that can go into meetings, and which room for which platform.
// The browser part (Playwright, ember-meet) is loaded only here, so a hub without it still starts; it just does not offer this.
import { Attend, attendRoutes } from './attend.mjs';

export { attendRoutes };
/** → Attend, or null when this computer cannot send Ember into a meeting. opts.makeRoom replaces the platforms (tests). */
export async function openAttend({ dir, engine, llm, start, log, makeRoom = null, isJitsi, waits, earStep, tencent, larkCheck = null }) {
  if (!makeRoom) {
    if (process.env.EMBER_HUB_ATTEND === 'off') return null;
    try { const { available } = await import('../../../ember-meet/browser.mjs'), a = await available(); if (!a.ok) { log(`joining meetings is off (${a.why})`); return null; } } catch (e) { log(`joining meetings is off (${e.code || e.name})`); return null; }
    const [{ createWebRoom }, { createJitsiRoom, isJitsi: ask }] = await Promise.all([import('../../../ember-meet/webroom.mjs'), import('../../../ember-meet/jitsiroom.mjs')]), { createLarkRoom, larkClient, BASES } = await import('../../../ember-meet/larkroom.mjs');
    larkCheck = (a) => larkClient(a).check().catch((e) => { if (e.code === 'unreachable') throw Object.assign(new Error('lark_unreachable'), { code: 'lark_unreachable', status: 502 }); throw Object.assign(new Error('lark_app'), { code: 'lark_app', status: 400 }); });
    const dumpDir = process.env.EMBER_MEET_DUMP || null;
    makeRoom = (o) => (o.meeting.platform === 'jitsi' ? createJitsiRoom(o) : o.meeting.platform === 'lark' ? createLarkRoom({ ...o, client: larkClient({ ...o.account, base: /larksuite/.test(o.meeting.link || '') ? BASES.lark : BASES.feishu }) }) : createWebRoom({ ...o, dumpDir })); isJitsi ??= ask;
  }
  return new Attend({ dir, engine, llm, start, makeRoom, isJitsi, log, waits, earStep, larkCheck, ...(tencent ? { tencent } : {}) });
}
