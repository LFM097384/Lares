// ember-jitsi · 会议聊天命令解析(纯函数,无副作用)。
// 公开聊天里必须 @炉灵(或 @Ember / 「炉灵，」开头)才算命令;发给炉灵的私信不需要 @。
// 另有机读信封 `EMBER1 {json}`:自持密钥的客户端用它直接发 Ember 协议消息(ack / approve …)。
export const BOT_NAME = '炉灵';
export const ENVELOPE = 'EMBER1';
// 开头点名:@炉灵 / ＠炉灵 / @Ember,或「炉灵，」「炉灵:」「炉灵 」(Teams 里选中 @ 提及后聊天里只剩「炉灵 …」)
// 「炉灵」开头不要求分隔符(中文不空格:「炉灵预算定了吗」);「Ember」开头要求后面是分隔符或结尾(不误认 Embers …)
const MENTION = /^\s*(?:[@＠]\s*(?:炉灵|ember)(?![a-z])|炉灵|ember(?=[\s,，:：、]|$))[\s,，:：、]*/i;
// 句中的 @炉灵 / @Ember(「大家好 @炉灵 预算是多少」)也算点名:去掉点名,其余当命令 / 问题
const MENTION_ANY = /[@＠]\s*(?:炉灵|ember)(?![a-z])[\s,，:：、]*/i;
const MENTION_ALL = new RegExp(MENTION_ANY.source, 'gi');
// 炉灵自己发的消息格式(「【炉灵·…】」「炉灵 → 某人:…」):万一回声过滤漏了,也绝不当成点名(否则会自问自答)
// 英文模式(i18n.mjs)的对应格式是「[Ember · …]」「[Ember commands]」「[Ember] …」
const SELF_ECHO = /^\s*(?:【炉灵|炉灵\s*→|\[Ember[\s\]·])/;

const REVIEW = new Map([['保留', 'keep'], ['keep', 'keep'], ['泛化', 'generalise'], ['generalise', 'generalise'], ['generalize', 'generalise'], ['删除', 'cut'], ['删', 'cut'], ['cut', 'cut']]);
const DRAFT_ID = /^d\d+$/i;
const MEM_ID = /^m\d+$/i;

/**
 * @param {string} text   原始聊天文字
 * @param {{direct?: boolean}} [o]  direct = 私信给炉灵(不需要 @)
 * @returns {null | {cmd: string, [k: string]: any}}  null = 不是给炉灵的命令(普通聊天,炉灵不看)
 */
export function parseCommand(text, { direct = false } = {}) {
  let s = String(text ?? '').replace(/\u200b/g, '').trim();
  if (!s) return null;
  if (s.startsWith(`${ENVELOPE} `) || s.startsWith(`${ENVELOPE}{`)) {
    if (!direct) return { cmd: 'bad_envelope', why: 'public' }; // 信封只走私信
    try {
      const msg = JSON.parse(s.slice(ENVELOPE.length).trim());
      if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return { cmd: 'bad_envelope', why: 'shape' };
      return { cmd: 'envelope', msg };
    } catch { return { cmd: 'bad_envelope', why: 'json' }; }
  }
  if (SELF_ECHO.test(s)) return null;
  const m = MENTION.exec(s);
  if (m) s = s.slice(m[0].length).trim();
  else if (!direct && MENTION_ANY.test(s)) s = s.replace(MENTION_ALL, ' ').replace(/\s+/g, ' ').trim();
  else if (!direct) return null;
  if (!s) return { cmd: 'help' };
  const [head0, ...rest] = s.split(/\s+/);
  const head = head0.replace(/[:：,，。.!！?？]+$/, '').toLowerCase();
  const tail = s.slice(head0.length).trim();
  switch (head) {
    case '同意': case '我同意': case 'ack': case 'agree': return { cmd: 'ack' };
    case '问': case '提问': case 'ask': case 'question': case '?': case '？':
      return tail ? { cmd: 'ask', q: tail } : { cmd: 'help' };
    case '纪要': case '出纪要': case 'minutes': case 'notes': return { cmd: 'minutes' };
    case '批准': case '签名': case 'approve': {
      const d = rest.find((x) => DRAFT_ID.test(x));
      return { cmd: 'approve', draft: d ? d.toUpperCase() : null };
    }
    case '记忆': case 'memory': case 'mem': return { cmd: 'mem_list' };
    case '撤回': case 'retract': {
      const id = rest.find((x) => MEM_ID.test(x));
      return id ? { cmd: 'mem_retract', item: id.toUpperCase() } : { cmd: 'help' };
    }
    case '结束': case '散会': case 'end': return { cmd: 'end' };
    case '帮助': case 'help': return { cmd: 'help' };
    default: break;
  }
  if (REVIEW.has(head)) {
    const d = rest.find((x) => DRAFT_ID.test(x));
    const n = Number(rest.find((x) => /^\d+$/.test(x)));
    if (!Number.isInteger(n) || n < 1) return { cmd: 'help' };
    return { cmd: 'review', action: REVIEW.get(head), draft: d ? d.toUpperCase() : null, item: n };
  }
  // 点名了但不是已知命令(「@炉灵 <一句问话>」「炉灵 预算定了吗」)→ 当提问,走同一条 DeepSeek + 去名闸门路径
  return { cmd: 'ask', q: s };
}

export const HELP = [
  `【${BOT_NAME} 命令】公开聊天里先 @${BOT_NAME};私信给我不用 @`,
  `@${BOT_NAME} 同意 —— 同意规则(之后我才转写你的语音)`,
  `@${BOT_NAME} 问 <问题> —— 问刚才讨论的内容(答案私信给已同意的人)`,
  `@${BOT_NAME} 纪要 —— 生成纪要草稿(私信给已同意的人审阅)`,
  `@${BOT_NAME} 批准 D1 —— 批准草稿;够 k 人才在本聊天公开`,
  `@${BOT_NAME} 保留|泛化|删除 D1 <序号> —— 处理标 ⚠ 的条目(会清空已有批准)`,
  `@${BOT_NAME} 记忆 / 撤回 M1 —— 查看 / 撤回已放行的记忆(只有当时的批准人能撤回)`,
  `@${BOT_NAME} 结束 —— 散会(只有召集人)`,
].join('\n');

/// TEMPORARY consent off(EMBER_CONSENT 缺省,见 ember/agent/consent.mjs)时的帮助:没有「同意」这一步
export const HELP_NO_CONSENT = [
  `【${BOT_NAME} 命令】公开聊天里先 @${BOT_NAME}(或以「${BOT_NAME}」开头);私信给我不用 @`,
  `@${BOT_NAME} <任何问题> —— 问刚才讨论的内容(答案发在会议聊天里,不带名字)`,
  `@${BOT_NAME} 纪要 —— 生成纪要草稿(私信给每位参会者审阅)`,
  `@${BOT_NAME} 批准 D1 —— 批准草稿;够 k 人(缺省 1 人)才在本聊天公开`,
  `@${BOT_NAME} 保留|泛化|删除 D1 <序号> —— 处理标 ⚠ 的条目(会清空已有批准)`,
  `@${BOT_NAME} 记忆 / 撤回 M1 —— 查看 / 撤回已放行的记忆(只有当时的批准人能撤回)`,
  `@${BOT_NAME} 结束 —— 散会(只有召集人)`,
].join('\n');
export const NO_CONSENT_NEEDED = '现在不需要同意(临时设置):每个人的发言都会被转写,并按查塔姆式规则去名 —— 内容可以带出去,但不说是谁说的。';

// ── 会议聊天出口:长度上限 + 分段 + 限速(Teams / Jitsi 两个 port 共用)──
/// 单条聊天上限(字符)。Teams 网页编辑器能收更长的,但长消息会被折叠,2000 读起来最稳。
export const CHAT_MAX_CHARS = 2000;
const CHAT_MAX_PARTS = 12;
/// 缺省限速:两条聊天之间至少 3 s(EMBER_CHAT_INTERVAL_MS 可调;测试设 0)
export const chatIntervalFromEnv = (env = process.env) => {
  const n = Number(String(env?.EMBER_CHAT_INTERVAL_MS ?? '').trim() || NaN);
  return Number.isFinite(n) && n >= 0 ? n : 3000;
};

/// 把一条长消息按行切成 ≤ max 字符的若干段;多段时每段前加「(i/n) 」。超过 12 段截断。
export function splitChat(text, max = CHAT_MAX_CHARS) {
  const s = String(text ?? '');
  if (s.length <= max) return [s];
  const room = Math.max(20, max - 10); // 给「(12/12) 」留位置
  const parts = [];
  let cur = '';
  for (const line0 of s.split('\n')) {
    let line = line0;
    while (line.length > room) {
      if (cur) { parts.push(cur); cur = ''; }
      parts.push(line.slice(0, room));
      line = line.slice(room);
    }
    if (!cur) cur = line;
    else if (cur.length + 1 + line.length <= room) cur += `\n${line}`;
    else { parts.push(cur); cur = line; }
  }
  if (cur) parts.push(cur);
  if (parts.length > CHAT_MAX_PARTS) {
    parts.length = CHAT_MAX_PARTS;
    parts[CHAT_MAX_PARTS - 1] = `${parts[CHAT_MAX_PARTS - 1].slice(0, room - 8)}…(已截断)`;
  }
  return parts.map((p, i) => `(${i + 1}/${parts.length}) ${p}`);
}

/**
 * 顺序发送队列:先进先出,两条之间至少 intervalMs,长消息分段。drain() = 不再等间隔、把剩下的发完(离会前用)。
 * @param {(text:string)=>Promise<any>} send
 */
export function chatQueue(send, { intervalMs = chatIntervalFromEnv(), maxChars = CHAT_MAX_CHARS, now = () => Date.now() } = {}) {
  let tail = Promise.resolve();
  let last = -Infinity;
  let flushing = false;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  return {
    post(text) {
      const parts = splitChat(text, maxChars);
      const job = tail.then(async () => {
        for (const p of parts) {
          const d = flushing ? 0 : last + intervalMs - now();
          if (d > 0) await wait(d);
          last = now();
          await send(p);
        }
      });
      tail = job.catch(() => {});
      return job;
    },
    async drain(timeoutMs = 5000) {
      flushing = true;
      let t;
      await Promise.race([tail, new Promise((r) => { t = setTimeout(r, timeoutMs); })]);
      clearTimeout(t);
    },
  };
}
