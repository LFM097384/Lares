// ember-meet · Microsoft Teams 网页版 adapter:模拟一个匿名访客。
// 进会流程(和真人一样):打开会议链接 → 「在此浏览器上继续」→ 填名字「炉灵」→ 关摄像头、关麦克风 → 「立即加入」
// → 大厅等组织者放行 → 进会。进会后:更多 → 语言和语音 → 打开实时字幕;打开聊天面板。
// 所有选择器都在 teams-selectors.mjs;这里只有流程。
import * as S from './teams-selectors.mjs';
import { AdapterError, ensureProbe, sleep, firstVisible, anyVisible, clickFirst, switchState, waitVisible } from './util.mjs';
import { teamsOf, isTeamsHost } from '../urls.mjs';

/// 预加入页上把一个开关调到「关」(want=true 时调到「开」)。返回 'off'|'on'(本来就是)| 'clicked' | 'absent' | 'unknown'
async function turnOff(page, selectors, log, what, want = false) {
  const loc = await firstVisible(page, selectors);
  if (!loc) return 'absent';
  const st = await switchState(loc);
  if (st === want) return want ? 'on' : 'off';
  if (st === null) { log(`teams: ${what} 开关状态看不出,不动它`); return 'unknown'; }
  try { await loc.click({ timeout: 3000 }); } catch { return 'unknown'; }
  await sleep(250);
  const after = await switchState(loc);
  return after === want ? 'clicked' : 'unknown';
}

/**
 * 启动页会先试着打开桌面版 Teams。完整的 Chromium 这时弹「要打开这个应用吗」;没有窗口时看不见,却一直挡着这个标签页的鼠标(2026-12 实测:
 * 点「在浏览器上继续」、摄像头开关、「立即加入」都没有反应)。对话框属于标签页:在另一个标签页里走完启动页,拿到网页版的地址,关掉它,再干净地打开。
 */
async function webAddress(page, url, log) {
  if (!isTeamsHost(new URL(url).hostname)) return url;
  const tab = await page.context().newPage(); let at = 0;
  try {
    await tab.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    for (const end = Date.now() + 50_000; Date.now() < end;) {
      if (await firstVisible(tab, S.JOIN_BUTTON)) return tab.url();
      const b = Date.now() - at > 15_000 ? await firstVisible(tab, S.LAUNCHER_WEB) : null;
      if (b && await b.evaluate((el) => { el.click(); return true; }).catch(() => false)) { at = Date.now(); log('teams: 选择在此浏览器上继续'); }
      if (await anyVisible(tab, [...S.NOT_FOUND_TEXT, ...S.SIGNIN_TEXT, ...S.BOTS_TEXT])) return url;
      await sleep(400);
    }
    return url;
  } catch { return url; } finally { await tab.close().catch(() => {}); }
}

async function fillName(page, name) {
  const input = await firstVisible(page, S.NAME_INPUT);
  if (!input) return false;
  await input.click({ timeout: 3000 }).catch(() => {});
  await input.fill('');
  await input.fill(name);
  return (await input.inputValue().catch(() => '')) === name;
}

export const teamsAdapter = Object.freeze({
  name: 'teams',
  label: 'Teams 会议',
  implemented: true,
  selectors: S,

  matches(url) { try { return Boolean(teamsOf(url)); } catch { return false; } },

  /**
   * @param {import('playwright').Page} page
   * @param {{url:string, displayName:string, log?:Function, timeoutMs?:number, lobbyTimeoutMs?:number, onState?:Function, stepMs?:number, micOn?:boolean}} o
   */
  async join(page, { url, displayName, log = () => {}, timeoutMs = 90_000, lobbyTimeoutMs = 15 * 60_000, onState = () => {}, stepMs = 300, micOn = false }) {
    onState('opening');
    await page.goto(await webAddress(page, url, log), { waitUntil: 'domcontentloaded', timeout: 60_000 });
    const t0 = Date.now();
    let named = false;
    let media = false;
    let joinClicked = false;
    let launched = 0; // 点过「在浏览器上继续」以后要等它跳转,别一直点
    let lobbySince = 0;
    // 状态机式轮询:Teams 的各页面是同一个单页应用里换内容,顺序也随版本变 —— 每轮看「现在屏幕上有什么」再做对应的事
    for (;;) {
      await ensureProbe(page);
      if (await anyVisible(page, S.DENIED_TEXT)) throw new AdapterError('denied', '组织者拒绝了入会请求');
      if (await anyVisible(page, S.BOTS_TEXT)) throw new AdapterError('bots_refused', '这个组织不让机器人进会');
      if (await anyVisible(page, S.SIGNIN_TEXT)) throw new AdapterError('signin', '这场会只让登录的人进');
      if (await anyVisible(page, S.HANGUP)) { onState('in-meeting'); log('teams: 已进会'); return; }
      if (await anyVisible(page, S.NOT_FOUND_TEXT)) throw new AdapterError('not_found', '找不到这个会议(链接错、会议已结束或已删除)');
    if (await anyVisible(page, S.ENDED_TEXT)) throw new AdapterError('ended', '会议已结束或已被移出');
      if (await anyVisible(page, S.LOBBY_TEXT)) {
        if (!lobbySince) { lobbySince = Date.now(); onState('lobby'); log('teams: 在大厅等待组织者放行'); }
        if (Date.now() - lobbySince > lobbyTimeoutMs) throw new AdapterError('lobby_timeout', '大厅等待超时,没人放行');
        await sleep(stepMs * 3);
        continue;
      }
      if (!joinClicked && await clickFirst(page, S.CONTINUE_WITHOUT_MEDIA)) { log('teams: 不使用音视频继续'); continue; }
      // 启动页会先试着打开桌面版 Teams,完整的 Chromium 这时有个看不见的「要打开这个应用吗」对话框挡住鼠标(2026-12 实测):在页面里点,不用鼠标
      const web = joinClicked || Date.now() - launched < 12_000 ? null : await firstVisible(page, S.LAUNCHER_WEB);
      if (web && await web.evaluate((el) => { el.click(); return true; }).catch(() => false)) {
        launched = Date.now(); onState('launcher'); log('teams: 选择在此浏览器上继续'); await sleep(stepMs); continue; }
      const joinBtn = joinClicked ? null : await firstVisible(page, S.JOIN_BUTTON);
      if (joinBtn) {
        onState('prejoin');
        if (!named) { named = await fillName(page, displayName); if (named) log('teams: 已填写显示名'); }
        if (!media) {
          const cam = await turnOff(page, S.CAMERA_TOGGLE, log, '摄像头');
          const mic = await turnOff(page, S.MIC_TOGGLE, log, '麦克风', micOn); // 炉灵永远关麦;只有 sim speaker 开麦
          log(`teams: 摄像头=${cam} 麦克风=${mic}`);
          if (cam === 'unknown') throw new AdapterError('page_changed', '关不掉摄像头,没有加入'); // never with the camera on, even a fake one
          media = true;
        }
        if (!named && await firstVisible(page, S.NAME_INPUT)) { await sleep(stepMs); continue; }
        try { await joinBtn.click({ timeout: 5000 }); joinClicked = true; onState('joining'); log('teams: 已点「立即加入」'); } catch { /* 按钮还没启用 */ }
        await sleep(stepMs);
        continue;
      }
      if (!lobbySince && Date.now() - t0 > timeoutMs) throw new AdapterError('join_timeout', joinClicked ? '点了加入但没进会也没进大厅' : '没找到 Teams 的预加入页(链接失效 / 需要登录 / 页面改版?)');
      await sleep(stepMs);
    }
  },

  /// 打开实时字幕。字幕已经在显示 → true;组织者禁用 / 菜单找不到 → false
  async enableCaptions(page, { log = () => {}, stepMs = 300 } = {}) {
    await ensureProbe(page);
    const has = async () => (await page.evaluate((sel) => window.__emberMeet.captions(sel).present, S.CAPTION).catch(() => false));
    if (await has()) return true;
    if (!await clickFirst(page, S.MORE_BUTTON, { timeoutMs: 5000 })) { log('teams: 找不到「更多」按钮'); return false; }
    await sleep(stepMs);
    if (!await firstVisible(page, S.CAPTIONS_ON)) await clickFirst(page, S.LANGUAGE_MENU, { timeoutMs: 3000 });
    await sleep(stepMs);
    if (!await clickFirst(page, S.CAPTIONS_ON, { timeoutMs: 3000 })) { log('teams: 菜单里没有「打开实时字幕」(组织者可能禁用了字幕)'); await page.keyboard.press('Escape').catch(() => {}); return false; }
    await sleep(stepMs);
    await clickFirst(page, S.CAPTIONS_LANGUAGE_CONFIRM, { timeoutMs: 1500 });
    for (let i = 0; i < 20; i++) { if (await has()) return true; await sleep(stepMs); }
    // 没人说话时 Teams 可能还没渲染字幕容器:菜单点成功就当已开
    return true;
  },

  /// 把会议字幕的「口语语言」设成 lang(缺省 zh-CN)。尽力而为:字幕设置 → 更改口语 / 语言和语音设置 → 下拉 → 更新。
  /// 返回 {ok:true[, already]} 或 {ok:false, reason};失败时打一条中文日志请用户手动改。
  async setCaptionLanguage(page, { lang = 'zh-CN', log = () => {}, stepMs = 300 } = {}) {
    const labels = S.SPOKEN_LANGUAGE_LABELS[lang] ?? [lang];
    const esc = () => page.keyboard.press('Escape').catch(() => {});
    const manual = async (why) => {
      await esc();
      log(`teams: 没能自动把会议口语语言设成 ${labels[0]}(${why})。请会议组织者在「字幕设置 → 语言和语音设置」里把「会议口语语言」手动设为 ${labels[0]},否则中文发言的字幕会被当成英文识别、变成乱码。`);
      return { ok: false, reason: why };
    };
    await ensureProbe(page);
    let opened = false;
    if (await clickFirst(page, S.CAPTION_SETTINGS, { timeoutMs: 2000 })) { await sleep(stepMs); opened = await clickFirst(page, S.SPOKEN_LANGUAGE_ITEM, { timeoutMs: 2000 }); }
    if (!opened) {
      await esc();
      if (await clickFirst(page, S.MORE_BUTTON, { timeoutMs: 2000 })) {
        await sleep(stepMs);
        await clickFirst(page, S.LANGUAGE_MENU, { timeoutMs: 1500 });
        await sleep(stepMs);
        opened = await clickFirst(page, S.SPOKEN_LANGUAGE_ITEM, { timeoutMs: 1500 });
      }
    }
    if (!opened) return manual('找不到字幕设置里的口语语言选项');
    const dd = await waitVisible(page, S.SPOKEN_LANGUAGE_DROPDOWN, 3000);
    if (!dd) return manual('设置对话框里没有口语语言下拉框');
    const info = await dd.evaluate((el) => ({
      select: el.tagName === 'SELECT',
      disabled: Boolean(el.disabled) || el.getAttribute('aria-disabled') === 'true',
      current: el.tagName === 'SELECT' ? (el.options[el.selectedIndex]?.text ?? '') : String(el.innerText || el.value || ''),
      options: el.tagName === 'SELECT' ? [...el.options].map((o) => o.text) : [],
    })).catch(() => null);
    if (!info) return manual('读不出口语语言下拉框');
    if (labels.some((l) => info.current.includes(l))) { await esc(); log(`teams: 会议口语语言已经是 ${info.current.trim()}`); return { ok: true, already: true }; }
    if (info.disabled) return manual('口语语言下拉框是禁用的 —— 一般只有组织者能改');
    let picked = false;
    if (info.select) {
      const index = info.options.findIndex((t) => labels.some((l) => t.includes(l)));
      if (index >= 0) { await dd.selectOption({ index }).catch(() => {}); picked = true; }
    } else {
      try { await dd.click({ timeout: 3000 }); } catch { return manual('点不开口语语言下拉框'); }
      await sleep(stepMs);
      picked = await clickFirst(page, labels.map((l) => `[role="option"]:has-text("${l}")`), { timeoutMs: 2000 });
    }
    if (!picked) return manual(`下拉里没有 ${labels[0]}`);
    await sleep(stepMs);
    await clickFirst(page, S.SPOKEN_LANGUAGE_CONFIRM, { timeoutMs: 2000 }); // 有的版本选中即生效,没有确认按钮
    log(`teams: 已把会议口语语言设为 ${labels[0]}`);
    return { ok: true };
  },

  async openChat(page, { log = () => {}, stepMs = 250 } = {}) {
    await ensureProbe(page);
    // 面板收起时列表节点可能还在 DOM 里:以「输入框可见」为准
    const present = async () => Boolean(await firstVisible(page, S.COMPOSE));
    if (await present()) return true;
    // 工具栏会自动隐藏(light-meetings):先动一下鼠标把它叫出来
    await page.mouse.move(600, 400).catch(() => {});
    await page.mouse.move(640, 420).catch(() => {});
    let how = null;
    if (await clickFirst(page, S.CHAT_BUTTON, { timeoutMs: 5000 })) how = '工具栏';
    else if (await clickFirst(page, S.MORE_BUTTON, { timeoutMs: 2000 })) {
      await sleep(stepMs);
      if (await clickFirst(page, S.CHAT_IN_OVERFLOW, { timeoutMs: 2000 })) how = '更多菜单';
      else await page.keyboard.press('Escape').catch(() => {});
    }
    if (!how) { log('teams: 找不到聊天按钮(工具栏和「更多」菜单里都没有;组织者可能关闭了会议聊天。可设 EMBER_MEET_DUMP=<目录> 抓页面控件)'); return false; }
    for (let i = 0; i < 20; i++) { if (await present()) { log(`teams: 已打开聊天(${how})`); return true; } await sleep(250); }
    log(`teams: 点了聊天(${how})但没出现输入框`);
    return false;
  },

  async readCaptions(page) {
    await ensureProbe(page);
    return page.evaluate((sel) => window.__emberMeet.captions(sel), S.CAPTION).catch(() => ({ present: false, items: [] }));
  },

  async readChat(page) {
    await ensureProbe(page);
    return page.evaluate((sel) => window.__emberMeet.chat(sel), S.CHAT).catch(() => ({ present: false, items: [] }));
  },

  /// 往会议聊天发一条。多行:Shift+Enter 换行,Enter 发送(Teams 编辑器的行为);Enter 后输入框里还有字 → 点「发送」
  async sendChat(page, text) {
    let box = await firstVisible(page, S.COMPOSE);
    if (!box) { await teamsAdapter.openChat(page); box = await waitVisible(page, S.COMPOSE, 5000); }
    if (!box) throw new AdapterError('no_chat', '找不到聊天输入框');
    await box.click({ timeout: 3000 });
    const lines = String(text).split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (i) await page.keyboard.press('Shift+Enter');
      if (lines[i]) await page.keyboard.insertText(lines[i]);
    }
    await page.keyboard.press('Enter');
    await sleep(200);
    const rest = await box.evaluate((el) => String(el.value ?? el.innerText ?? '').trim()).catch(() => '');
    if (rest && !await clickFirst(page, S.SEND_BUTTON, { timeoutMs: 1000 })) throw new AdapterError('send_failed', '按 Enter 和点「发送」都没发出去');
  },

  async participants(page) {
    await ensureProbe(page);
    return page.evaluate((sel) => window.__emberMeet.roster(sel), S.ROSTER).catch(() => []);
  },

  /// 名单和聊天共用一个面板:打开名单看一眼,再换回聊天。打不开就读已经在屏幕上的
  async peekPeople(page, { chat = true, waitMs = 900 } = {}) {
    let names = await teamsAdapter.participants(page);
    if (names.length || !await clickFirst(page, S.PEOPLE_BUTTON)) return names;
    for (let i = 0; i < 6 && !names.length; i++) { await sleep(waitMs / 6); names = await teamsAdapter.participants(page); }
    if (chat) await teamsAdapter.openChat(page).catch(() => {});
    return names;
  },

  async inMeeting(page) {
    try {
      if (page.isClosed()) return 'ended';
      if (await anyVisible(page, S.HANGUP)) return 'in';
      if (await anyVisible(page, S.ENDED_TEXT)) return 'ended';
      return 'unknown';
    } catch { return 'unknown'; }
  },

  async leave(page) {
    try {
      if (page.isClosed()) return;
      if (await clickFirst(page, S.HANGUP)) {
        await sleep(400);
        await clickFirst(page, S.HANGUP_CONFIRM); // 有确认菜单时只选「离开」,绝不选「结束会议」
      }
    } catch { /* 离会尽力而为 */ }
  },
});
