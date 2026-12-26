// ember-meet · what people really paste: a bare link, or the whole invitation copied out of 腾讯会议 / Zoom / Teams / 飞书 / 钉钉.
// Pure function. parseInvite(text) → { platform, label, link, code, password, title, start, end, day } or null when there is no meeting in it.
//   start / end: ISO instants. A time written with an offset ("GMT+08:00") or a city we know keeps it; otherwise it is the reader's own clock.
import { anyMeetingUrl, MeetUrlError } from './urls.mjs';

const LINK = /https?:\/\/[^\s<>"'，。；（）【】]+/gi;
const line = (text, re) => text.match(re)?.[1]?.replace(/\s+/g, ' ').trim() || null;
const digits = (s) => (s ? s.replace(/\D/g, '') : null);
const CITY = [[/北京|beijing|上海|shanghai|重庆|chongqing|香港|hong kong|台北|taipei|新加坡|singapore|perth/i, 480], [/东京|tokyo|大阪|osaka|首尔|seoul/i, 540], [/\bUTC\b(?![+-])|\bGMT\b(?![+-])/i, 0]];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Minutes east of UTC, or null when the text does not say. */
function offsetOf(s) {
  const m = /(?:GMT|UTC)\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?/i.exec(s);
  if (m) return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] || 0));
  return CITY.find(([re]) => re.test(s))?.[1] ?? null;
}
const at = (y, mo, d, h, mi, off) => (off === null ? new Date(y, mo - 1, d, h, mi) : new Date(Date.UTC(y, mo - 1, d, h, mi) - off * 60_000));
const hour = (h, half) => { h = Number(h); if (/pm|下午|晚上/i.test(half || '') && h < 12) return h + 12; return /am|上午|凌晨/i.test(half || '') && h === 12 ? 0 : h; };

/** The first line that carries a date and a time of day. */
export function timeOf(text) {
  for (const raw of text.split('\n')) {
    const s = raw.replace(LINK, ' ');
    let y, mo, d, m = /(20\d\d)\s*[年/.-]\s*(\d{1,2})\s*[月/.-]\s*(\d{1,2})/.exec(s);
    if (m) [, y, mo, d] = m.map(Number);
    else if ((m = /\b([A-Z][a-z]{2})[a-z]*\.?\s+(\d{1,2}),?\s+(20\d\d)/.exec(s)) && MONTHS.includes(m[1].toLowerCase())) { mo = MONTHS.indexOf(m[1].toLowerCase()) + 1; d = Number(m[2]); y = Number(m[3]); }
    else if ((m = /\b(\d{1,2})\s+([A-Z][a-z]{2})[a-z]*\.?,?\s+(20\d\d)/.exec(s)) && MONTHS.includes(m[2].toLowerCase())) { mo = MONTHS.indexOf(m[2].toLowerCase()) + 1; d = Number(m[1]); y = Number(m[3]); }
    else continue;
    const rest = s.slice(m.index + m[0].length).replace(/(?:GMT|UTC)\s*[+-]\s*\d{1,2}(?::?\d{2})?/i, ' ');
    const t = [...rest.matchAll(/(上午|下午|晚上|凌晨|中午)?\s*(\d{1,2})[:：](\d{2})(?::\d{2})?\s*(AM|PM|上午|下午|晚上)?/gi)].filter((x) => Number(x[2]) < 24 && Number(x[3]) < 60);
    if (!t.length || mo < 1 || mo > 12 || d < 1 || d > 31) continue;
    const off = offsetOf(s), start = at(y, mo, d, hour(t[0][2], t[0][1] || t[0][4]), Number(t[0][3]), off);
    let end = t[1] ? at(y, mo, d, hour(t[1][2], t[1][1] || t[1][4] || t[0][1]), Number(t[1][3]), off) : null;
    if (end && end <= start) end = new Date(+end + 86_400_000); // past midnight
    if (end && end - start > 14 * 3600_000) end = null;
    return { start: start.toISOString(), end: end?.toISOString() ?? null, day: `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}` };
  }
  return null;
}

export function parseInvite(input) {
  const text = String(input ?? '').slice(0, 20_000).replace(/\r/g, '').replace(/[\u200b\ufeff]/g, '');
  let found = null, bad = null;
  for (const [raw] of text.matchAll(LINK)) {
    try { const m = anyMeetingUrl(raw.replace(/[).,;:!?]+$/, '')); if (m) { found = m; break; } } catch (e) { if (e instanceof MeetUrlError) bad = e; }
  }
  const code = digits(line(text, /(?:#\s*腾讯会议|会议号(?:码)?|会议\s*ID|Meeting ID|入会号码|#VooV Meeting)\s*[：:]?\s*#?((?:\d[\s-]*){9,13})/i));
  if (!found && code && /腾讯会议|VooV/i.test(text)) found = { platform: 'tencent', label: '腾讯会议', link: null, meetingKey: `tm:${code}` };
  if (!found && code?.length === 9 && /飞书|Lark/i.test(text)) found = { platform: 'lark', label: '飞书会议', link: `https://vc.feishu.cn/j/${code}`, meetingKey: `lark:${code}` };
  if (!found && code && /钉钉|DingTalk/i.test(text)) found = { platform: 'dingtalk', label: '钉钉会议', link: 'https://meeting.dingtalk.com/', meetingKey: `ding:${code}` };
  if (!found) { if (bad) throw bad; return null; }
  let password = line(text, /(?:会议密码|入会密码|密码|Passcode|Password)\s*[：:]\s*(\S{1,32})/i);
  if (!password && found.link) password = new URL(found.link).searchParams.get('p');
  const title = line(text, /(?:会议主题|主题|Topic|Subject|标题|^视频会议|\n视频会议)\s*[：:]\s*(.+)/i);
  return { platform: found.platform, label: found.label, link: found.link, code: found.code ?? code, key: found.meetingKey, room: found.room, password, title: title?.slice(0, 120) || null, ...(timeOf(text) || { start: null, end: null, day: null }) };
}
