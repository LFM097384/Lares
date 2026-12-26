// ember-meet · the platforms with a browser client that lets people in without an account, described as data and driven by one flow.
// Each entry says which parts were seen on the real page (2026-12-26, without a real meeting) and which were only read in the platform's
// own scripts or in open-source bots. The second kind is what the first live test has to confirm: node ember-meet/tool/live.mjs --url …
import { AdapterError, clickFirst, firstVisible, anyVisible, waitVisible, sleep, ensureProbe, switchState } from './util.mjs';

const byText = (tag, ...words) => words.map((w) => `${tag}:has-text("${w}")`);
const says = (...res) => res.map((r) => `text=/${r}/i`);

/** The generic adapter. `s` = selectors in the order they are tried; every list may be empty. */
const LISTS = ['bots', 'signin', 'denied', 'inside', 'badPassword', 'notFound', 'ended', 'noWeb', 'lobby', 'launcher', 'join', 'nameInput', 'removed'];
export function webAdapter(spec) {
  const s = { ...Object.fromEntries(LISTS.map((k) => [k, []])), ...spec };
  const a = {
    name: s.name, label: s.label, implemented: true, chatless: !s.compose?.length,
    matches: () => false, // chosen by platform name (adapters/index.mjs), not by asking every adapter
    async join(page, { url, displayName, password = null, code = null, onState = () => {}, log = () => {}, timeoutMs = 90_000, lobbyTimeoutMs = 30 * 60_000, stepMs = 300, cancelled = () => false }) {
      const stop = (c, m) => { throw new AdapterError(c, m); };
      onState('opening');
      try { await page.goto(s.address ? s.address({ url, code }) : url, { waitUntil: 'domcontentloaded', timeout: 60_000 }); } catch (e) { stop('unreachable', e.message.split('\n')[0]); }
      let t0 = Date.now(), lobby = 0, filled = false, media = false, clicked = 0, tries = 0, noted = false;
      for (;;) {
        if (cancelled()) stop('cancelled', 'cancelled');
        for (const p of page.context().pages()) if (p !== page) { await p.close().catch(() => {}); } // "download the app" windows
        await ensureProbe(page);
        if (await anyVisible(page, s.bots)) stop('bots_refused', `${s.label} does not let automated guests in`);
        if (await anyVisible(page, s.signin)) stop('signin', 'the host only lets signed-in people in');
        if (await anyVisible(page, s.denied)) stop('denied', 'refused by the host');
        if (await anyVisible(page, s.inside)) { onState('in-meeting'); return; }
        if (await anyVisible(page, s.badPassword)) stop('bad_password', 'wrong password');
        if (await anyVisible(page, s.notFound)) stop('not_found', 'no such meeting');
        if (await anyVisible(page, s.ended)) stop('ended', 'the meeting is over');
        if (await anyVisible(page, s.noWeb)) stop('no_web', 'this meeting cannot be joined from a browser');
        if (await anyVisible(page, s.lobby)) {
          if (!lobby) { lobby = Date.now(); onState('lobby'); }
          if (Date.now() - lobby > lobbyTimeoutMs) stop('lobby_timeout', 'nobody let Ember in');
          await sleep(stepMs * 3); continue;
        }
        if (await clickFirst(page, s.dismiss ?? [])) { await sleep(stepMs); continue; }
        if (!clicked && await clickFirst(page, s.launcher)) { log(`${s.name}: join in this browser`); await sleep(stepMs * 3); t0 = Date.now(); continue; }
        const pass = s.password?.length ? await firstVisible(page, s.password) : null;
        if (pass && !(await pass.inputValue().catch(() => ''))) { if (!password) stop('password_needed', 'the meeting has a password'); await pass.fill(password); clicked = 0; }
        const join = await firstVisible(page, s.join);
        if (join && (!clicked || Date.now() - clicked > 8000) && tries < 4) {
          onState('prejoin');
          if (!filled) {
            const c = s.code?.length && code ? await firstVisible(page, s.code) : null;
            if (c && (await c.inputValue().catch(() => '')).replace(/\D/g, '') !== code) { await c.fill(''); await c.pressSequentially(code, { delay: 20 }); }
            const n = await firstVisible(page, s.nameInput);
            if (n) { await n.fill(displayName); filled = (await n.inputValue().catch(() => '')) === displayName; } else if (Date.now() - t0 < 4000 && s.nameInput.length) { await sleep(stepMs); continue; } else filled = true;
          }
          if (!media) { // camera and microphone off, as far as the page shows their state
            for (const list of [s.camera ?? [], s.mic ?? []]) { const l = await firstVisible(page, list); if (l && await switchState(l) !== false) await l.click({ timeout: 3000 }).catch(() => {}); }
            media = true;
          }
          try { await join.click({ timeout: 4000 }); clicked = Date.now(); tries++; t0 = Date.now(); onState('joining'); } catch { /* not enabled yet */ }
          await sleep(stepMs * 2); continue;
        }
        if (Date.now() - t0 > 20_000 && !noted) { noted = true; onState('slow'); }
        if (Date.now() - t0 > timeoutMs) stop(clicked ? 'join_timeout' : 'page_changed', 'the page did not go on');
        await sleep(stepMs);
      }
    },
    async enableCaptions(page) { if (!s.caption) return false; if (await firstVisible(page, [s.caption.wrapper])) return true; return s.captionsOn?.length ? clickFirst(page, s.captionsOn, { timeoutMs: 2000 }) : false; },
    async readCaptions(page) { return s.caption ? page.evaluate((x) => window.__emberMeet.captions(x), s.caption).catch(() => ({ present: false, items: [] })) : { present: false, items: [] }; },
    async openChat(page) { if (a.chatless) return false; if (await firstVisible(page, s.compose)) return true; await page.mouse.move(640, 420).catch(() => {}); return Boolean(await clickFirst(page, s.chatButton, { timeoutMs: 4000 }) && await waitVisible(page, s.compose, 4000)); },
    async readChat(page) { return s.chat ? page.evaluate((x) => window.__emberMeet.chat(x), s.chat).catch(() => ({ present: false, items: [] })) : { present: false, items: [] }; },
    async sendChat(page, text) {
      if (!await a.openChat(page)) throw new AdapterError('no_chat', 'no chat to write in');
      const box = await firstVisible(page, s.compose); await box.click({ timeout: 3000 }); await page.keyboard.insertText(String(text).replace(/\n/g, ' ')); await page.keyboard.press('Enter'); await sleep(250);
      const left = await box.evaluate((el) => String(el.value ?? el.innerText ?? '').trim()).catch(() => '');
      if (left && !await clickFirst(page, s.send ?? [], { timeoutMs: 1000 })) throw new AdapterError('send_failed', 'the message did not go out');
    },
    /** Opens the list of people once and leaves it open where it has a place of its own next to the chat. */
    async openPeople(page) { if (!s.roster) return false; if (await firstVisible(page, [s.roster.item])) return true; await page.mouse.move(640, 420).catch(() => {}); return Boolean(await clickFirst(page, s.peopleButton ?? [], { timeoutMs: 3000 })); },
    async participants(page) { return s.roster ? page.evaluate((x) => window.__emberMeet.roster(x), s.roster).catch(() => []) : []; },
    async speaking(page) { return s.speaking ? page.evaluate((x) => window.__emberMeet.speaking(x), s.speaking).catch(() => []) : []; },
    async inMeeting(page) {
      if (page.isClosed()) return 'ended';
      if (await anyVisible(page, s.removed)) return 'removed';
      if (await anyVisible(page, s.ended)) return 'ended';
      return await anyVisible(page, s.inside) ? 'in' : 'unknown';
    },
    async leave(page) { try { if (!page.isClosed() && await clickFirst(page, s.leave ?? s.inside)) { await sleep(400); await clickFirst(page, s.leaveConfirm ?? []); } } catch { /* closing the browser leaves too */ } },
  };
  return Object.freeze(a);
}

// 腾讯会议 / VooV. Seen: the invitation page, https://voovmeeting.com/r (number, name, both switches, "Join Meeting"), "Meeting does not exit".
// Read in Tencent's own scripts: the meeting page shows 「浏览器入会」 only outside mainland China, for meetings that allow it and that were not
// made with a mainland 腾讯会议 account; it leads to voovmeeting.com/r/<number>; guests may be refused (「当前会议不支持游客入会」);
// that client shows members and who is speaking, and has no chat and no captions.
export const TENCENT = {
  name: 'tencent', label: '腾讯会议',
  launcher: ['#webJoinBtnCtrl', ...byText('button', '浏览器入会', 'Join from Browser')],
  noWeb: [], // decided in webroom.mjs: the invitation page is there and has no such button
  code: ['input[placeholder="Enter meeting ID"]', 'input[placeholder*="会议号"]'], nameInput: ['.join-form__nickname-item input', 'input[placeholder="Enter your name"]', 'input[placeholder*="名"]'], password: ['input[type="password"]', 'input[placeholder*="密码"]', 'input[placeholder*="assword"]'],
  join: ['button:has-text("Join Meeting")', 'form button:has-text("加入会议")'],
  bots: says('自动化(?:工具|机器人).{0,8}(?:不|禁)', 'automated bots? .{0,20}not allowed'), signin: says('不支持游客入会', '请登录(?:账号)?后重试', 'does not support guests?', 'log ?in (?:and|to) (?:try again|join)'),
  denied: says('主持人(?:已)?拒绝', '不允许(?:您|你)加入'), badPassword: says('密码(?:错误|不正确)', '(?:incorrect|wrong) password'), notFound: says('会议不存在', 'Meeting does not exi'), ended: says('会议已(?:经)?结束', '会议已被(?:取消|解散)', 'The meeting has (?:been )?ended'),
  removed: says('(?:您|你)已被(?:主持人)?移(?:出|除)', 'You have been removed'), lobby: says('等候室', '等待主持人', 'waiting room', 'Please wait for the host'),
  inside: ['.leave-control__btn', '.room-header__item__leave__btn'], leaveConfirm: byText('.dialog-btn', '离开会议', 'Leave Meeting', 'Leave'),
  peopleButton: ['.attendee-ctrl'], roster: { item: '.attendee__list > li, .attendee__list > div', name: '[class*="nickname"], [class*="name"]' }, speaking: { text: '.speaking-toast__person' },
};
// 飞书 / Lark. Seen: 「网页版入会 (Beta)」, number, name, 「加入」, the notice 「依据组织者的设置，请登录以加入此会议」 (also for a number that does not exist).
// Read (help centre): no captions in the browser client. Everything inside the meeting is a guess by label and has to be confirmed.
export const LARK = {
  name: 'lark', label: '飞书会议',
  launcher: byText('button', '网页版入会', 'Join on Web', 'Join from web', 'Web version'),
  code: ['#preview-number-input'], nameInput: ['#nickname-input'], password: ['input[type="password"]', 'input[placeholder*="密码"]', 'input[placeholder*="asscode"]'],
  join: byText('button', '加入 (Beta)', 'Join (Beta)', '加入', 'Join'),
  bots: [], signin: says('请登录以加入此会议', 'log ?in to join this meeting', 'sign in to join'),
  denied: says('(?:主持人|组织者)(?:已)?拒绝', 'declined your request'), badPassword: says('密码(?:错误|不正确)', '(?:incorrect|wrong) (?:password|passcode)'), notFound: says('会议不存在', '会议 ?ID ?(?:无效|错误)', 'invalid meeting id'), ended: says('会议已结束', 'meeting has ended'),
  removed: says('(?:您|你)已被移(?:出|除)', 'You (?:have been|were) removed'), lobby: says('等候室', '等待(?:主持人|组织者)', '(?:in|the) lobby', 'waiting for the host'),
  inside: ['[class*="View_M_LeaveMeetingButton"]', 'button[aria-label*="离开会议"]', 'button[aria-label*="Leave"]', ...byText('button', '离开会议', 'Leave Meeting')], leaveConfirm: byText('button', '离开会议', '离开', 'Leave'),
  chatButton: ['[aria-label*="聊天"]', '[aria-label*="Chat" i]', ...byText('button', '聊天', 'Chat')], compose: ['[contenteditable="true"]', 'textarea[placeholder]'],
  chat: { list: '[class*="chat" i] [class*="list" i]', message: '[class*="message-item" i], [class*="messageItem" i]', author: '[class*="name" i]', body: '[class*="content" i]', mine: '[class*="self" i], [class*="mine" i]' },
  peopleButton: ['[aria-label*="参会人"]', '[aria-label*="Participants" i]', ...byText('button', '参会人', 'Participants')], roster: { item: '[class*="participant" i][class*="item" i]', name: '[class*="name" i]' }, speaking: { text: '[class*="speaking_name" i], [class*="SpeakingColon" i] + *' },
};
// 钉钉. Seen: number and name on meeting.dingtalk.com without signing in; a number that does not exist gives 「会议已结束」.
// Read in its scripts: 「离开」, 「成员」, a waiting room, 「… 正在讲话」, captions in the browser client (openSubtitle).
export const DINGTALK = {
  name: 'dingtalk', label: '钉钉会议', launcher: byText('button', '网页入会', '在浏览器中加入', 'Join in browser'),
  address: ({ url, code }) => (code ? 'https://meeting.dingtalk.com/' : url),
  code: ['input[placeholder="请输入会议号"]', 'input[placeholder*="meeting" i]'], nameInput: ['input[placeholder*="你的名称"]', 'input[placeholder*="name" i]'], password: ['input[type="password"]', 'input[placeholder*="密码"]'],
  join: byText('button', '加入会议', 'Join'), bots: [], signin: says('(?:需要|请先|请)登录(?:后)?(?:再)?(?:入会|加入)', 'sign in to join'),
  denied: says('主持人(?:已)?拒绝'), badPassword: says('密码(?:错误|不正确)'), notFound: says('会议不存在', '会议号(?:无效|错误)'), ended: says('会议已结束', 'meeting has ended'), removed: says('(?:您|你)已被(?:主持人)?移(?:出|除)'), lobby: says('等候室', '等待主持人', 'waiting room'),
  inside: ['[class*="leave_btn" i]', '[class*="leaveBtn" i]', 'button[aria-label*="离开"]', 'button[aria-label*="Leave"]'], leaveConfirm: byText('button', '离开会议', '离开', 'Leave'),
  chatButton: byText('button', '聊天', 'Chat'), compose: ['textarea', '[contenteditable="true"]'], chat: { list: '[class*="chat" i]', message: '[class*="message" i][class*="item" i]', author: '[class*="nick" i], [class*="name" i]', body: '[class*="content" i], [class*="text" i]', mine: '[class*="self" i], [class*="mine" i]' },
  peopleButton: byText('button', '成员', 'Members'), roster: { item: '[class*="member" i][class*="item" i]', name: '[class*="nick" i], [class*="name" i]' }, speaking: { text: '[class*="shortNick" i]' },
};
// Zoom. Seen in the public test meeting: name, both switches, 「加入」, then 「不允许自动化机器人加入此会议。… sign in to join the meeting」.
// That refusal is the end of it: no other way is tried. The rest is what open-source bots document.
export const ZOOM = {
  name: 'zoom', label: 'Zoom', launcher: byText('button', '通过浏览器加入', 'Join from browser', 'Join from your browser'), address: ({ url }) => url.replace(/\/wc\/join\//, '/j/'),
  nameInput: ['#input-for-name'], password: ['#input-for-pwd', 'input[type="password"]'], camera: ['#preview-video-control-button'], mic: ['#preview-audio-control-button'], join: ['button.preview-join-button', 'button:text-is("加入")', 'button:text-is("Join")'],
  bots: says('不允许自动化机器人', 'automated bots? (?:are|is) not allowed', 'not allow(?:ed)? .{0,20}automated bots?'), signin: says('(?:仅限|只有)(?:已)?(?:登录|授权|验证)', 'authorized attendees only', 'sign in to join this meeting'),
  denied: says('主持人拒绝', 'host (?:has )?(?:denied|declined)'), badPassword: says('密码(?:错误|不正确)', 'passcode (?:is )?(?:wrong|incorrect)'), notFound: says('会议号(?:无效|不存在)', 'invalid meeting id'), ended: says('会议已(?:被主持人)?结束', 'meeting has (?:been )?ended'), removed: says('(?:您|你)已被(?:主持人)?移(?:出|除)', 'You have been removed'),
  lobby: says('主持人(?:很快|稍后)?(?:会|将)?(?:让|邀请|允许)(?:您|你)', '等候室', 'host will let you in', 'waiting for the host'),
  inside: ['#foot-bar button[aria-label="Leave"]', '#foot-bar button[aria-label*="离开"]', '.footer__leave-btn-container button'], leaveConfirm: ['.leave-meeting-options__btn'],
  chatButton: ['button[aria-label*="open the chat" i]', 'button[aria-label*="聊天"]', 'button[aria-label*="chat" i]'], compose: ['textarea.chat-box__chat-textarea', '.chat-rtf-box__editor-outer [contenteditable="true"]'],
  chat: { list: '.chat-container, [aria-label*="chat" i][role="list"]', message: '.new-chat-message__container', author: '.chat-item__sender', body: '.new-chat-message__content', mine: '.new-chat-message__container--me' },
  peopleButton: ['button[aria-label*="participants" i]', 'button[aria-label*="参会者"]'], roster: { item: '.participants-item__item-layout, .participants-li', name: '.participants-item__display-name' }, speaking: { text: '.speaker-active-container__video-frame .video-avatar__avatar-footer span, .video-avatar__avatar--active .video-avatar__avatar-footer' },
};
// Google Meet. Seen: a code that does not exist gives 「你无法加入此视频通话」, the same words guests get where the host lets only invited accounts in.
export const MEET = {
  name: 'google-meet', label: 'Google Meet', launcher: byText('button', '不使用麦克风和摄像头', 'Continue without microphone'), nameInput: ['input[aria-label*="姓名"]', 'input[aria-label*="Your name"]', 'input[placeholder*="Your name"]'], join: byText('button', '请求加入', 'Ask to join', '立即加入', 'Join now'),
  bots: says('自动化', 'automated'), signin: says('你无法加入此视频通话', "You can't join this video call"), denied: says('(?:拒绝了你|有人拒绝)', 'denied your request'), badPassword: [], notFound: says('请检查(?:您|你)的会议代码', 'Check your meeting code'), ended: says('会议已结束', 'call has ended'), removed: says('你已被移(?:出|除)', "You've been removed"),
  lobby: says('会有人让你进入', '请等待.{0,12}(?:组织者|有人)', 'Please wait until a meeting host', "You'll join the call when someone lets you in"),
  inside: ['button[aria-label*="退出通话"]', 'button[aria-label*="Leave call"]'], captionsOn: ['button[aria-label*="开启字幕"]', 'button[aria-label*="Turn on captions"]'],
  chatButton: ['button[aria-label*="聊天"]', 'button[aria-label*="Chat with everyone"]'], compose: ['textarea[aria-label*="发送消息"]', 'textarea[aria-label*="Send a message"]'], chat: { list: '[aria-live="polite"][data-panel-id], [data-panel-id="2"]', message: '[data-message-id]', author: '[data-sender-name]', body: '[data-message-text], [jsname="dTKtvb"]', mine: '[data-is-own="true"]' },
  peopleButton: ['button[aria-label*="People"]', 'button[aria-label*="人员"]'], roster: { item: '[data-participant-id][role="listitem"]', name: 'span' },
};
