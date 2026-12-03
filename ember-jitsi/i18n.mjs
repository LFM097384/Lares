// ember-jitsi · 会议聊天文案(中文 / English)。EMBER_LANG=en|zh(会话 / port 的 lang 选项);缺省 zh(老用户不变)。
// 中文文案仍从 commands.mjs / port.mjs 原有的导出取,这里只加英文一套,并按 lang 选。
import { BOT_NAME, HELP, HELP_NO_CONSENT, NO_CONSENT_NEEDED } from './commands.mjs';

export const LANGS = Object.freeze(['zh', 'en']);
export const BOT_NAME_EN = 'Ember';

/// 'en' | 'zh';其它 / 空 → 'zh'
export function chatLangOf(v) { return String(v ?? '').trim().toLowerCase() === 'en' ? 'en' : 'zh'; }
export function langFromEnv(env = process.env) { return chatLangOf(env.EMBER_LANG); }

const N = BOT_NAME_EN;

export const ANNOUNCE_EN = [
  `Hello, I'm ${N}, an AI participant in this meeting, not a person. You'll see "${N}" in the participant list.`,
  'The rule (inspired by the Chatham House Rule; unofficial and not affiliated with Chatham House): what is said here may be shared, but not who said it.',
  `· Only people who type "@${N} agree" in the chat are transcribed; everyone else's audio is discarded before transcription.`,
  '· No recording: I keep no audio or video. Speech is transcribed on this server and the names and affiliations are removed before anything is kept; that de-named record lives only in memory and is wiped when the meeting ends.',
  '· Minutes are sent privately to the people who agreed, and are posted here only after k different participants approve them, without names or affiliations.',
  '· Note: a Jitsi display name is not authentication; approvals are counted per distinct Jitsi connection.',
  `Commands: @${N} help`,
].join('\n');

export const ANNOUNCE_NO_CONSENT_EN = [
  `Hello, I'm ${N}, an AI participant in this meeting, not a person. You'll see "${N}" in the participant list.`,
  'The rule (inspired by the Chatham House Rule; unofficial and not affiliated with Chatham House): what is said here may be shared, but not who said it.',
  '· No recording: I keep no audio or video.',
  '· Everyone\'s speech is transcribed on this server, and names and affiliations are removed before anything is kept (no opt-in step during this test). The de-named record lives only in memory and is wiped when the meeting ends.',
  `· To ask me something, type in the chat: @${N} followed by your question, e.g. "@${N} what did we decide?". Answers appear here, without names. I stay quiet unless someone addresses me.`,
  `· "@${N} minutes" drafts the minutes. The draft is sent privately to participants and posted here only after someone approves it (1 approval by default), without names or affiliations.`,
  `Commands: @${N} help`,
].join('\n');

export const HELP_EN = [
  `[${N} commands] In the public chat start with @${N}; in a private message to me no @ is needed.`,
  `@${N} agree: accept the rule (only then do I transcribe your speech)`,
  `@${N} ask <question>: ask about the discussion so far (the answer goes privately to people who agreed)`,
  `@${N} minutes: draft the minutes (sent privately to people who agreed, for review)`,
  `@${N} approve D1: approve a draft; it is posted here once k people approve`,
  `@${N} keep|generalise|cut D1 <number>: handle an item marked ⚠ (clears existing approvals)`,
  `@${N} memory / retract M1: list / retract released memory (only its approvers can retract)`,
  `@${N} end: end the meeting (convener only)`,
].join('\n');

export const HELP_NO_CONSENT_EN = [
  `[${N} commands] In the public chat start with @${N} (or a message beginning with "${N}"); in a private message to me no @ is needed.`,
  `@${N} <any question>: ask about the discussion so far (the answer is posted in the meeting chat, without names)`,
  `@${N} minutes: draft the minutes (sent privately to every participant for review)`,
  `@${N} approve D1: approve a draft; it is posted here once k people approve (1 by default)`,
  `@${N} keep|generalise|cut D1 <number>: handle an item marked ⚠ (clears existing approvals)`,
  `@${N} memory / retract M1: list / retract released memory (only its approvers can retract)`,
  `@${N} end: end the meeting (convener only)`,
].join('\n');

export const NO_CONSENT_NEEDED_EN = 'No opt-in is needed right now (temporary test setting): everyone\'s speech is transcribed and de-named under the Chatham-style rule. What is said can be shared, but not who said it.';

const KIND_ZH = { decision: '决定', todo: '待办', idea: '观点', fact: '公共事实' };
const KIND_EN = { decision: 'decision', todo: 'to-do', idea: 'view', fact: 'public fact' };
const ERR_ZH = {
  not_acked: `请先在聊天里发「@${BOT_NAME} 同意」`, not_convener: '只有召集人能散会', unknown_draft: '没有这个草稿',
  hash_mismatch: '草稿已经变了,请按最新草稿重新批准', bad_sig: '签名无效', replay: '重复的批准', key_mismatch: '你已用另一把密钥同意过',
  already_released: '草稿已放行', not_allowed: '只有当时批准这条的人能撤回', empty: '目前没有可写进纪要的内容', unknown_item: '没有这个条目',
  bad_request: '请求不完整', unknown_skill: '不支持', internal: '内部错误', bad_key: '公钥无效',
};
const ERR_EN = {
  not_acked: `please type "@${N} agree" in the chat first`, not_convener: 'only the convener can end the meeting', unknown_draft: 'no such draft',
  hash_mismatch: 'the draft has changed; please approve the latest draft', bad_sig: 'invalid signature', replay: 'duplicate approval', key_mismatch: 'you already agreed with a different key',
  already_released: 'the draft was already released', not_allowed: 'only the people who approved this item can retract it', empty: 'there is nothing to put in the minutes yet', unknown_item: 'no such item',
  bad_request: 'incomplete request', unknown_skill: 'not supported', internal: 'internal error', bad_key: 'invalid public key',
};

/// lang → 文案表。函数项拼动态内容。
export function texts(lang = 'zh') {
  if (chatLangOf(lang) === 'en') {
    return {
      lang: 'en', botName: N, announce: ANNOUNCE_EN, announceNoConsent: ANNOUNCE_NO_CONSENT_EN, help: HELP_EN, helpNoConsent: HELP_NO_CONSENT_EN, noConsentNeeded: NO_CONSENT_NEEDED_EN,
      kind: (k) => KIND_EN[k] ?? k, err: (c) => ERR_EN[c] ?? c,
      say: (m) => `${N}: ${m}`,
      envelopePrivateOnly: (e) => `${e} envelopes must be sent to me privately`, envelopeBad: (e) => `malformed ${e} envelope`, unsupportedOp: (op) => `unsupported operation ${op}`,
      alreadyAckedOwnKey: 'you already agreed with your own key', noDraft: 'there is no draft to approve', selfKeyedApprove: (e) => `you use your own key; please send ${e} approve from your client`,
      noMem: `no such memory item (type "@${N} memory" to see the numbers)`,
      draftHeader: (s, k, consentOn) => (consentOn ? `[${N} · Draft minutes ${s}] Sent privately to people who agreed; posted publicly once ${k} different participants approve.` : `[${N} · Draft minutes ${s}] Sent privately to every participant; posted publicly once ${k} participant(s) approve.`),
      draftItem: (i, kind, topic, text, risk, s) => `${i}. [${kind}] ${topic}: ${text}${risk ? `  ⚠ may reveal identity; not published unless handled (@${N} keep|generalise|cut ${s} ${i})` : ''}`,
      draftApprove: (s) => `To approve: @${N} approve ${s} (any change to the content voids existing approvals)`,
      ackedCount: (n, k) => `${N}: ${n} agreed · releasing minutes needs ${k} approval(s)`,
      answerPublic: (q, a) => `[${N} · Answer]\nQ: ${q}\nA: ${a}`,
      answerPrivate: (q, a) => `[${N} · Answer] (sent privately to people who agreed)\nQ: ${q}\nA: ${a}`,
      approvals: (s, c, k) => `${N}: draft minutes ${s} has ${c}/${k} approval(s)${c < k ? '; not released yet' : ''}`,
      released: (s, text) => `[${N} · Released minutes ${s}]\n${text}`,
      memHeader: `[${N} · Circle memory]`, memEmpty: '(empty)', memRetractHint: `To retract: @${N} retract M<number> (only its approvers can retract)`,
      memRetracted: (s) => `${N}: memory item ${s} was retracted and removed from all derived files`,
      opFailed: (op, why) => `${N}: ${op} did not complete: ${why}`,
      ended: (n, sha) => `[${N}] Meeting ended. Released ${n} set(s) of minutes; the in-meeting record has been wiped. Receipt sha256=${sha}…  ${N} is leaving the meeting.`,
    };
  }
  return {
    lang: 'zh', botName: BOT_NAME, help: HELP, helpNoConsent: HELP_NO_CONSENT, noConsentNeeded: NO_CONSENT_NEEDED, announce: null, announceNoConsent: null,
    kind: (k) => KIND_ZH[k] ?? k, err: (c) => ERR_ZH[c] ?? c,
    say: (m) => `${BOT_NAME}:${m}`,
    envelopePrivateOnly: (e) => `${e} 信封只能私信给我`, envelopeBad: (e) => `${e} 信封格式不对`, unsupportedOp: (op) => `不支持的操作 ${op}`,
    alreadyAckedOwnKey: '你已用自己的密钥同意过', noDraft: '没有待批准的草稿', selfKeyedApprove: (e) => `你用的是自持密钥,请用你的客户端发 ${e} approve`,
    noMem: `没有这条记忆(先发「@${BOT_NAME} 记忆」看编号)`,
    draftHeader: (s, k, consentOn) => (consentOn ? `【${BOT_NAME}·纪要草稿 ${s}】只私信给已同意的人;需 ${k} 位不同的参会者批准才公开。` : `【${BOT_NAME}·纪要草稿 ${s}】私信给每位参会者;需 ${k} 位参会者批准才公开。`),
    draftItem: (i, kind, topic, text, risk, s) => `${i}. [${kind}] ${topic}:${text}${risk ? `  ⚠可能暴露身份,不处理则不公开(@${BOT_NAME} 保留|泛化|删除 ${s} ${i})` : ''}`,
    draftApprove: (s) => `批准:@${BOT_NAME} 批准 ${s}(内容一变,已有批准作废)`,
    ackedCount: (n, k) => `${BOT_NAME}:已同意 ${n} 人 · 纪要放行需 ${k} 人批准`,
    answerPublic: (q, a) => `【${BOT_NAME}·回答】\n问:${q}\n答:${a}`,
    answerPrivate: (q, a) => `【${BOT_NAME}·回答】(只私信给已同意的人)\n问:${q}\n答:${a}`,
    approvals: (s, c, k) => `${BOT_NAME}:纪要草稿 ${s} 已获 ${c}/${k} 人批准${c < k ? ',未放行' : ''}`,
    released: (s, text) => `【${BOT_NAME}·已放行纪要 ${s}】\n${text}`,
    memHeader: `【${BOT_NAME}·本圈记忆】`, memEmpty: '(空)', memRetractHint: `撤回:@${BOT_NAME} 撤回 M编号(只有当时批准的人能撤回)`,
    memRetracted: (s) => `${BOT_NAME}:记忆 ${s} 已撤回,并从所有派生文件中重建删除`,
    opFailed: (op, why) => `${BOT_NAME}:操作 ${op} 未完成 —— ${why}`,
    ended: (n, sha) => `【${BOT_NAME}】散会。放行 ${n} 份纪要;会中账本已清空。回执 sha256=${sha}…  ${BOT_NAME}离开会议。`,
  };
}
