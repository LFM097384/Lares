// Pasted links and invitations, chat commands, attendance, and the 飞书 bot against the documented answers of its API.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseInvite } from '../invite.mjs';
import { understand, says, withoutNames, cleanAnswer, askMessages, NAMES } from '../manners.mjs';
import { Attendance, fellApart } from '../attendance.mjs';
import { createLarkRoom, larkClient } from '../larkroom.mjs';
import { createJitsiRoom, isJitsi } from '../jitsiroom.mjs';
import { fakeJitsi } from './fake-jitsi.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 10_000) => { const end = Date.now() + ms; for (;;) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error('timeout'); await sleep(20); } };

test('invitations as they are copied out of the apps', () => {
  const pick = (t) => { const m = parseInvite(t); return m && [m.platform, m.code, m.password, m.title, m.start, m.end]; };
  assert.deepEqual(pick('张伟 邀请您参加腾讯会议\n会议主题：周会\n会议时间：2026/12/28 10:00-11:00 (GMT+08:00) 中国标准时间 - 北京\n\n点击链接入会，或添加至会议列表：\nhttps://meeting.tencent.com/dm/AbCdEfGh1234\n\n#腾讯会议：123-456-789\n会议密码：1234'), ['tencent', '123456789', '1234', '周会', '2026-12-28T02:00:00.000Z', '2026-12-28T03:00:00.000Z']);
  assert.deepEqual(pick('Topic: Budget review\nTime: Dec 28, 2026 03:00 PM Beijing, Shanghai\nJoin Zoom Meeting\nhttps://us05web.zoom.us/j/83112345678?pwd=abc.1\nMeeting ID: 831 1234 5678\nPasscode: Xy12Z'), ['zoom', '83112345678', 'Xy12Z', 'Budget review', '2026-12-28T07:00:00.000Z', null]);
  assert.deepEqual(pick('视频会议: 产品例会\n会议时间：2026年12月28日(周一) 下午2:00 - 3:00 (GMT+8)\n会议ID：123 456 789\nhttps://vc.feishu.cn/j/123456789'), ['lark', '123456789', null, '产品例会', '2026-12-28T06:00:00.000Z', '2026-12-28T07:00:00.000Z']);
  assert.deepEqual(pick('Microsoft Teams\nhttps://teams.microsoft.com/meet/4567890123456?p=AbC\nPasscode: Qw7'), ['teams', null, 'Qw7', null, null, null]);
  assert.equal(pick('钉钉会议\n入会号码：123 456 789')[0], 'dingtalk'); assert.equal(pick('#腾讯会议：123-456-789')[0], 'tencent'); assert.equal(pick('https://meet.jit.si/OurRoom')[0], 'jitsi');
  assert.equal(parseInvite('https://example.org/x'), null); assert.equal(parseInvite('我的号码是 123456789'), null);
});

test('what it understands, and when it stays silent', () => {
  for (const [s, c] of [['Ember 离开', 'leave'], ['@Ember 纪要 请离开', 'leave'], ['ember leave', 'leave'], ['Ember, please leave the meeting', 'leave'], ['Ember 暂停一下', 'pause'], ['Ember, off the record please', 'pause'], ['Ember继续', 'resume'], ['Ember', 'help'], ['Ember 刚才定了哪天？', 'ask'], ['Ember 离开之后谁来记？', 'ask'], ['炉灵 暂停', 'pause']]) assert.equal(understand(s)?.cmd, c, s);
  for (const s of ['大家好', 'we should pause here', 'Remember to leave early', 'September leave', '离开', 'embers are hot']) assert.equal(understand(s), null, s);
  for (const l of ['zh', 'en']) { const t = says(l, 'hello', { name: NAMES[l] }); assert.ok(t.includes(NAMES[l]) && /录音|audio/.test(t) && /离开|leave/.test(t)); }
});

test('answers carry no names of people in the meeting, and the model gets none', () => {
  assert.equal(withoutNames('王小明说周五，Ana Lopez agrees, Anatomy is fine', ['王小明', 'Ana Lopez'], 'zh'), '有人说周五，有人 agrees, Anatomy is fine'); assert.equal(withoutNames('小明来负责', ['王小明'], 'zh'), '有人来负责');
  const m = askMessages('王小明说了什么？', [{ text: '小明周五交' }], ['王小明'], 'zh'); assert.ok(!/小明/.test(m[1].content)); assert.equal(cleanAnswer('**周五** https://a.b', [], 'zh'), '周五');
});

test('attendance: flicker is not leaving; a smaller meeting is noticed, one person leaving is not', () => {
  const a = new Attendance(); a.seen(['A', 'B', 'C', 'D'], 0); a.seen(['A', 'B', 'C'], 5); assert.equal(a.present().length, 4); a.seen(['A', 'B', 'C', 'D'], 10); a.seen(['A', 'B', 'C'], 15); a.seen(['A', 'B', 'C'], 20); assert.deepEqual(a.present(), ['A', 'B', 'C']); assert.equal(fellApart(a, 20), null);
  a.seen(['A', 'B'], 25); a.seen(['A', 'B'], 30); assert.deepEqual(fellApart(a, 30), { at: 20, stayed: ['A', 'B'], left: ['C', 'D'] }); assert.equal(fellApart(a, 30, { since: 21 }), null); assert.equal(fellApart(a, 400), null, 'long ago');
  const b = new Attendance(); b.seen(['A', 'B', 'C'], 0); b.leave('B', 5); b.leave('C', 6); assert.equal(fellApart(b, 7), null, 'one person alone is not a meeting');
});

// ---------- 飞书 ----------
/** The API as documented: answers {code, msg, data}; events are handed out once each, the last page without a token. */
function lark({ join = [], T = Date.now() } = {}) {
  const calls = [], events = []; let sent = 0;
  const f = async (url, o) => {
    const u = new URL(url), body = o.body ? JSON.parse(o.body) : null; calls.push([o.method, u.pathname.replace('/open-apis/', ''), body ?? Object.fromEntries(u.searchParams), o.headers.Authorization]);
    const reply = (j) => ({ ok: true, headers: new Headers({ date: new Date(T).toUTCString() }), json: async () => j });
    if (/tenant_access_token/.test(url)) return reply(body.app_secret === 'right-secret' ? { code: 0, tenant_access_token: 't-1', expire: 7200 } : { code: 10014, msg: 'app secret invalid' });
    if (/bots\/join/.test(url)) { const c = join.shift(); return reply(c ? { code: c, msg: 'no' } : { code: 0, data: { meeting: { id: '7628568141510692381', meeting_no: '123456789', topic: '产品规划评审会' }, join_user: { id: 'ou_bot', user_type: 1 } } }); }
    if (/bots\/events/.test(url)) { const l = events.slice(sent, sent + 2); sent += l.length; const more = sent < events.length; return reply({ code: 0, data: { has_more: more, ...(more ? { page_token: `p${sent}` } : {}), events: l } }); }
    return reply({ code: 0, data: {} });
  };
  let n = 0; const push = (type, items, at = Date.now()) => events.push({ event_id: `evt_${++n}`, event_type: 'meeting.activity', event_time: new Date(at).toISOString(), payload: { meeting: { id: '7628568141510692381', topic: '产品规划评审会', meeting_no: '123456789' }, activity_event_type: type, [`${type}_items`]: items } });
  return { f, calls, push, U: (id, name) => ({ id: `ou_${id}`, user_type: 1, user_role: 1, user_name: name }), client: (secret = 'right-secret') => larkClient({ appId: 'cli_abc', appSecret: secret, fetchImpl: f }) };
}
test('飞书 bot: joins by number, hears names and words, reads the chat, writes, leaves; nothing said off the record comes through', async () => {
  const L = lark(), r = createLarkRoom({ meeting: { code: '123456789', password: '88' }, client: L.client(), pollMs: 30 }), got = { said: [], chat: [], here: [] }; let gone = null;
  r.on('said', (x) => got.said.push(x)).on('chat', (x) => got.chat.push(x)).on('presence', (n) => got.here.push(n)).on('gone', (w) => { gone = w; });
  await r.join(); assert.deepEqual(L.calls[1].slice(0, 3), ['POST', 'vc/v1/bots/join', { join_type: 1, join_identify: { meeting_no: '123456789' }, password: '88' }]); assert.equal(L.calls[1][3], 'Bearer t-1'); assert.equal(r.topic, '产品规划评审会');
  const t = Date.now(), z = L.U('z', '张三'), l = L.U('l', '李四'), l2 = L.U('l2', '李四');
  L.push('participant_joined', [{ participant: L.U('bot', 'Ember 纪要'), join_time: String(t) }, { participant: z, join_time: String(t) }]); L.push('participant_joined', [{ participant: l, join_time: String(t + 1) }]); L.push('participant_joined', [{ participant: l2, join_time: t + 2 }]);
  await until(() => got.here.at(-1)?.length === 3); assert.deepEqual(got.here.at(-1), ['张三', '李四', '李四 2'], 'two people with one name are two people, the bot is none');
  const line = (id, u, text, at) => ({ speaker: u, text, language: 'zh_cn', start_time_ms: String(at), end_time_ms: String(at + 900), sentence_id: id });
  L.push('transcript_received', [line('s1', z, '屋顶', t + 100)]); L.push('transcript_received', [line('s1', z, '屋顶六月底完成。', t + 100)]); await until(() => got.said.length === 1); await sleep(80); assert.deepEqual(got.said.map((x) => [x.name, x.text]), [['张三', '屋顶六月底完成。']], 'a growing sentence once, whole');
  L.push('chat_received', [{ operator: l, message_id: 'm1', message_type: 1, content: 'Ember 暂停', send_time: String(Date.now()) }, { operator: L.U('bot', 'x'), message_id: 'm2', content: 'mine', send_time: String(Date.now()) }]); await until(() => got.chat.length); assert.deepEqual(got.chat, [{ name: '李四', text: 'Ember 暂停' }]);
  await sleep(1200); r.quiet(true); L.push('transcript_received', [line('s2', z, '别记这句。', Date.now() + 10)]); await sleep(1300); r.quiet(false); await sleep(1100); L.push('transcript_received', [line('s3', l, '下周二开会。', Date.now())]); await until(() => got.said.length === 2); assert.equal(got.said[1].text, '下周二开会。');
  assert.equal(await r.say('好'), true); const m = L.calls.find((c) => c[1] === 'vc/v1/bots/message')[2]; assert.deepEqual([m.meeting_id, m.msg_type, m.content], ['7628568141510692381', 'text', '好']);
  L.push('participant_left', [{ participant: l2, leave_time: String(Date.now()), leave_reason: 1 }]); await until(() => got.here.at(-1).length === 2); L.push('participant_left', [{ participant: L.U('bot', 'x'), leave_time: String(Date.now()) }]); await until(() => gone); assert.equal(gone, 'removed');
  const n = L.calls.filter((c) => c[1] === 'vc/v1/bots/join').length; await sleep(100); assert.equal(n, 1); await r.leave();
});
test('飞书 bot: each refusal has its own name, waiting for the start is not a refusal, the secret is in no error', async () => {
  for (const [code, want] of [[121016, 'lark_agents_off'], [20017, 'lark_not_open'], [121010, 'bad_password'], [121013, 'denied'], [121005, 'not_found'], [99991672, 'lark_scope']]) { const L = lark({ join: [code] }); await assert.rejects(createLarkRoom({ meeting: { code: '1' }, client: L.client() }).join(), (e) => e.code === want && !/right-secret/.test(e.message + e.stack)); assert.equal(L.calls.filter((c) => /join/.test(c[1])).length, 1); }
  const L = lark({ join: [121014, 121014] }), r = createLarkRoom({ meeting: { code: '1' }, client: L.client(), retryMs: 10, pollMs: 9999 }), s = []; r.on('state', (x) => s.push(x)); await r.join(); assert.deepEqual(s, ['opening', 'not-started', 'not-started', 'in-meeting']); await r.leave(); assert.equal(L.calls.at(-1)[1], 'vc/v1/bots/leave');
  await assert.rejects(lark().client('wrong-secret').check(), (e) => e.code === 'lark_app' && !/wrong-secret/.test(e.message));
});

// ---------- Jitsi ----------
let ok = true; try { const { launchChromium } = await import('../../ember-jitsi/deps.mjs'); await (await launchChromium({ headless: true })).close(); } catch { ok = false; }
test('Jitsi room: people, one sound per person, chat, password, sent away', { skip: !ok && 'no Chromium' }, async (t) => {
  const J = await fakeJitsi({ rooms: { secret: { password: 'pw' } } }), { JitsiBrowserBridge } = await import('../../ember-jitsi/bridge.mjs'); process.env.EMBER_CHROMIUM_ARGS = '--allow-loopback-in-peer-connection'; t.after(() => J.close());
  assert.equal(await isJitsi(`${J.url}/room`), true);
  const { launchChromium } = await import('../../ember-jitsi/deps.mjs'), chrome = await launchChromium({ headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--allow-loopback-in-peer-connection', '--disable-features=LocalNetworkAccessChecks'] }); t.after(() => chrome.close());
  const a = new JitsiBrowserBridge({ url: J.url, room: 'room', name: '张伟', browser: chrome }), heard = []; a.on('chat', (_, x) => heard.push(x)); await a.join(); await a.addMic();
  const r = createJitsiRoom({ meeting: { link: `${J.url}/room`, room: 'room' }, name: 'Ember 纪要' }), here = [], loud = new Map(), chat = []; let gone = null;
  r.on('presence', (n) => here.push(n)).on('chat', (x) => chat.push(x)).on('audio', (p, w) => loud.set(w, Math.max(loud.get(w) || 0, ...p))).on('gone', (w) => { gone = w; }); await r.join();
  const b = new JitsiBrowserBridge({ url: J.url, room: 'room', name: '张伟', browser: chrome }); await b.join(); await until(() => here.at(-1)?.length === 2); assert.deepEqual(here.at(-1), ['张伟', '张伟 2']);
  await until(() => loud.get('张伟') > 500, 20_000); assert.ok(!(loud.get('张伟 2') > 500), 'the silent one is silent');
  await b.sendPublic('Ember 离开'); await until(() => chat.length); assert.deepEqual(chat[0], { name: '张伟 2', text: 'Ember 离开' }); assert.equal(await r.say('好'), true); await until(() => heard.includes('好'));
  await b.leave(); await until(() => here.at(-1).length === 1); J.kick('room', 'Ember 纪要'); await until(() => gone); assert.equal(gone, 'removed'); await r.leave(); await a.leave();
  await assert.rejects(createJitsiRoom({ meeting: { link: `${J.url}/secret`, room: 'secret' }, name: 'E' }).join(), (e) => e.code === 'password_needed'); const p = createJitsiRoom({ meeting: { link: `${J.url}/secret`, room: 'secret', password: 'pw' }, name: 'E' }); await p.join(); await p.leave();
});
