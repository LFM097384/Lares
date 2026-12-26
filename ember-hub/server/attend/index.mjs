// ember-hub/attend · put together: is there a browser that can go into meetings, and which room for which platform.
// The browser part (Playwright, ember-meet) is loaded only here, so a hub without it still starts; it just does not offer this.
import { Attend, attendRoutes } from './attend.mjs';

export { attendRoutes };
/** → Attend, or null when this computer cannot send Ember into a meeting. opts.makeRoom replaces the platforms (tests). */
export async function openAttend({ dir, engine, llm, start, log, makeRoom = null, isJitsi, waits, earStep }) {
  if (!makeRoom) {
    if (process.env.EMBER_HUB_ATTEND === 'off') return null;
    try { const { available } = await import('../../../ember-meet/browser.mjs'), a = await available(); if (!a.ok) { log(`joining meetings is off (${a.why})`); return null; } } catch (e) { log(`joining meetings is off (${e.code || e.name})`); return null; }
    const [{ createWebRoom }, { createJitsiRoom, isJitsi: ask }] = await Promise.all([import('../../../ember-meet/webroom.mjs'), import('../../../ember-meet/jitsiroom.mjs')]);
    const dumpDir = process.env.EMBER_MEET_DUMP || null;
    makeRoom = (o) => (o.meeting.platform === 'jitsi' ? createJitsiRoom(o) : createWebRoom({ ...o, dumpDir })); isJitsi ??= ask;
  }
  return new Attend({ dir, engine, llm, start, makeRoom, isJitsi, log, waits, earStep });
}
