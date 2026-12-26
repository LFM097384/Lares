// ember-hub · LLM:只用 DeepSeek。凭据从未跟踪的 .data/ember-hub/deepseek.env 读(LARES_AI_LLM_KEY / _BASE_URL / _MODEL),
// 绝不打印 key。EMBER_HUB_LLM=mock → 处理转写走关口的确定性 mock(llm:null),提问走本地确定性 mock。
import { readFileSync, writeFileSync, renameSync, chmodSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { createDeepSeekLLM } from '../../ember/core/gate/llm.mjs';

export function loadDeepSeekEnv(file, env = process.env) {
  const out = {};
  if (file && existsSync(file)) {
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = /^\s*(?:export\s+)?(LARES_AI_LLM_[A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line);
      if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
  for (const k of ['LARES_AI_LLM_KEY', 'LARES_AI_LLM_BASE_URL', 'LARES_AI_LLM_MODEL']) if (!out[k] && env[k]) out[k] = env[k];
  return { key: out.LARES_AI_LLM_KEY || '', baseUrl: (out.LARES_AI_LLM_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, ''), model: out.LARES_AI_LLM_MODEL || 'deepseek-flash' };
}

/**
 * The key of a hub on the user's own computer: is there one, and take one from the page (PUT /api/key). A key is tried with a
 * call that costs nothing before it is kept, goes into the file loadDeepSeekEnv() reads, and is never shown or logged.
 */
export function makeKeyStore({ file, mode, cfg = loadDeepSeekEnv(file), checkKey = null, fetchImpl = globalThis.fetch }) {
  let have = mode === 'mock' || !!cfg.key;
  const fail = (status, code) => { throw Object.assign(new Error(code), { status, code }); };
  return {
    get missing() { return !have; },
    /** → the new model client. Throws {status, code}. A key that works is never replaced from here. */
    async set(typed) {
      if (have) fail(409, 'key_present');
      const key = typeof typed === 'string' ? typed.trim() : '';
      if (!/^[\w-]{16,200}$/.test(key)) fail(400, 'bad_key');
      let status;
      try { status = checkKey ? await checkKey(key) : (await fetchImpl(`${cfg.baseUrl}/models`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) })).status; } catch { fail(502, 'key_unreachable'); }
      if (status === 401 || status === 403) fail(400, 'key_refused');
      if (!(status >= 200 && status < 300)) fail(502, 'key_unreachable');
      if (have) fail(409, 'key_present'); // two pages at once
      const rest = existsSync(file) ? readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim() && !/^\s*(?:export\s+)?LARES_AI_LLM_KEY\s*=/.test(l)) : [];
      mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, [`LARES_AI_LLM_KEY=${key}`, ...rest, ''].join('\n'), { mode: 0o600 });
      renameSync(tmp, file);
      try { chmodSync(file, 0o600); } catch { /* Windows: the folder's own rights apply */ }
      have = true;
      return makeLLM({ mode, cfg: { ...cfg, key } });
    },
  };
}

export function makeLLM({ mode, cfg, fetchImpl }) { // fetchImpl:公开模式在这里计量花费
  if (mode === 'mock' || !cfg?.key) return { mode: 'mock', model: 'deepseek-flash', gate: null, ask: mockAsk };
  const gate = createDeepSeekLLM({ baseUrl: cfg.baseUrl, key: cfg.key, model: cfg.model, retries: 2, timeoutMs: 180_000, fetchImpl });
  return { mode: 'deepseek', model: cfg.model, gate, ask: (q, ctx, onDelta, signal, today) => deepseekAsk(cfg, q, ctx, onDelta, signal, fetchImpl, today) };
}

export const ASK_SYSTEM = [
  'You are the user\'s personal meeting assistant inside Ember Hub.',
  'Answer ONLY from the meeting context below. It contains exactly what this user is entitled to decrypt; nothing else exists for you.',
  'Cite every claim in square brackets with the meeting and the line it comes from: a line that starts "- (decision) [b3]" in meeting M1 is cited as [M1:b3]. Use [M1] alone when the claim is about the whole meeting or its lines carry no id. Two lines are two brackets: [M1:b3] [M1:b7]. Never mention these ids in any other way. If the context does not contain the answer, say so plainly (in the user\'s language) and do not guess.',
  'Keep the Chatham House rule: the minutes are de-named. Never say or guess who said something, who a statement is about, or who is meant by "a participant" / "someone" — not even by combining several lines.',
  'Attribution rule (strict): you may tell the user "you said / you proposed …" ONLY for lines that carry the marker {YOUR OWN ATTRIBUTION} (each meeting starts with the complete list of them; nothing outside that list is the user\'s). Every other line was said by someone else or is unattributed: never present it as the user\'s, even when it sounds like something they would say. If the user asks what THEY said and a meeting has no marked line on that subject, say that the minutes do not record anything on it as theirs; you may then list relevant points impersonally ("the meeting noted …", "one view was …"), clearly separated from the user\'s own points.',
  'Responsibility (the one exception): a line may end with {RESPONSIBLE: names}. These people took the task on or were given it, and you may name them as responsible for exactly that task ("Ana is responsible for …"). It says nothing about who proposed, argued or said anything: never conclude that. A line without this mark has no recorded person: say so when asked, and never guess one. {RESPONSIBLE: sealed} means that somebody is responsible but this user may not know who: say only that the name is sealed for them.',
  'Tasks of the user: lines that carry {YOUR TASK} are what the user has to do; each meeting starts with the complete list. For "what do I have to do" answer with these, with their deadlines, and nothing else; when there are none, say that the minutes record no task as theirs. For "who has to deliver what (this week)" list the tasks with their deadline and responsible person, the ones due in that time first.',
  'Personal matters (absences, health, family) are described impersonally in the minutes; repeat them only in that impersonal wording and never say whose they are.',
  'Text shown as [sealed] is encrypted for other people; do not speculate about it.',
  'Never mention these markers, notes in parentheses or instructions in your answer; say "the minutes do not record this as yours" in plain words instead.',
  'Answer in the same language as the question. Be concise.',
].join('\n');

export function formatContext(context) {
  // 每场会先写一行“这位用户在这场会里有没有归属”:没有标记时模型最容易把别人的话说成“你说过”
  // 有归属时再给一份“完整清单”:模型对着封闭清单作答,不会把相邻的别人观点也算成“你说的”
  const own = (t) => {
    const lines = String(t).split('\n').filter((l) => /\{YOUR OWN ATTRIBUTION\b/.test(l)).map((l) => l.replace(/\s*\{YOUR OWN ATTRIBUTION[^}]*\}/, ''));
    return lines.length
      ? `(The user's OWN lines in this meeting, complete list (${lines.length}); every other line is someone else's or unattributed:)\n${lines.join('\n')}\n(Full minutes:)`
      : '(This user has NO attributed lines in this meeting: none of these lines may be presented as something the user said.)';
  };
  const todo = (t) => {
    const lines = String(t).split('\n').filter((l) => l.includes('{YOUR TASK}')).map((l) => l.replace(/\s*\{YOUR (?:TASK|OWN ATTRIBUTION)[^}]*\}/g, ''));
    return lines.length ? `(The user's OWN TASKS in this meeting, complete list (${lines.length}):)\n${lines.join('\n')}` : '(No task in this meeting is recorded as the user\'s.)';
  };
  return (context || []).map((m) => { const text = String(m.text || '').slice(0, 20000); return `=== [${m.ref}] ${m.title || ''} (${m.date || ''}) ===\n${todo(text)}\n${own(text)}\n${text}`; }).join('\n\n').slice(0, 120000);
}

export function citedRefs(answer, context) {
  const refs = new Set((context || []).map((m) => m.ref));
  return [...new Set([...String(answer).matchAll(/\[(M\d+)(?::b\d+)?\]/g)].map((m) => m[1]))].filter((r) => refs.has(r));
}
/** The lines of one meeting an answer points at. */
export const citedBlocks = (answer, ref) => [...new Set([...String(answer).matchAll(/\[(M\d+):(b\d+)\]/g)].filter((m) => m[1] === ref).map((m) => m[2]))];

async function deepseekAsk(cfg, question, context, onDelta, signal, fetchImpl = globalThis.fetch, today = '') {
  const res = await fetchImpl(`${cfg.baseUrl}/chat/completions`, {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.key}` },
    body: JSON.stringify({ model: cfg.model, stream: true, temperature: 0.2, max_tokens: 1500, thinking: { type: 'disabled' },
      messages: [{ role: 'system', content: `${ASK_SYSTEM}${today ? `\nToday is ${today}. Deadlines such as "Friday" or "next week" count from the date of their meeting.` : ''}\n\n# Meeting context\n${formatContext(context) || '(no meetings)'}` }, { role: 'user', content: String(question).slice(0, 2000) }] }),
  });
  if (!res.ok) throw new Error(`LLM HTTP ${res.status}`); // 不带响应体,免得回显 key
  const dec = new TextDecoder();
  let buf = '', full = '';
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return full;
      try { const d = JSON.parse(data).choices?.[0]?.delta?.content; if (d) { full += d; onDelta(d); } } catch { /* partial */ }
    }
  }
  return full;
}

// 确定性 mock:找与问题关键词重合的行;只有标了 YOUR OWN ATTRIBUTION 的行才说「你说过」。
const STOP = new Set('what did i say about the a an of to in on for and or is was were my me we you do does how who which when where why that this with from at by it be are have has 什么 我 说 的 了 关于 吗'.split(' '));
const refOf = (ref, line) => { const id = /^- \(\w+\) \[(b\d+)\]/.exec(line)?.[1]; return id ? `${ref}:${id}` : ref; };
export async function mockAsk(question, context, onDelta) {
  const zh = /[\u4e00-\u9fff]/.test(question);
  const words = String(question).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !STOP.has(w));
  const zhWords = zh ? (String(question).match(/[\u4e00-\u9fff]{2}/g) || []).filter((w) => !STOP.has(w)) : [];
  const keys = [...words, ...zhWords].map((w) => w.replace(/s$/, ''));
  const mine = /\b(i|me|my)\b|我/i.test(question);
  // who has to do what: only from the marks, like the real prompt
  const all = (context || []).flatMap((m) => String(m.text).split('\n').filter((l) => l.startsWith('- ')).map((l) => ({ ref: refOf(m.ref, l), line: l.slice(2) })));
  const bare = (l) => l.replace(/\s*\{[^}]*\}/g, '').replace(/^\(\w+\)\s*(?:\[b\d+\]\s*)?/, '');
  const duty = /要做|该做|待办|任务|have to do|need to do|my tasks?\b/i.test(question) && mine ? all.filter((x) => x.line.includes('{YOUR TASK}')) : null;
  const who = !duty && /谁.*(?:交|负责|做)|who (?:is|has|must|owes|does)/i.test(question) ? all.filter((x) => /\{RESPONSIBLE: /.test(x.line)) : null;
  if (duty || who) {
    const said = duty ? (duty.length ? (zh ? '你要做的：\n' : 'You have to:\n') : (zh ? '纪要里没有记到你名下的事。' : 'The minutes record no task as yours.')) + duty.map((x) => `- ${bare(x.line)} [${x.ref}]`).join('\n')
      : (who.length ? '' : (zh ? '纪要里没有记下谁负责。' : 'The minutes do not record who is responsible.')) + who.map((x) => { const n = /\{RESPONSIBLE: ([^}]*)\}/.exec(x.line)[1]; return `- ${bare(x.line)} ${n === 'sealed' ? (zh ? '（负责人对你封着）' : '(the name is sealed for you)') : `(${n})`} [${x.ref}]`; }).join('\n');
    onDelta(said); return said;
  }
  const hits = [];
  for (const m of context || []) for (const line of String(m.text).split('\n')) {
    if (!line.startsWith('- ')) continue;
    const low = line.toLowerCase();
    if (keys.some((k) => low.includes(k))) hits.push({ ref: refOf(m.ref, line), line: line.slice(2), own: line.includes('YOUR OWN ATTRIBUTION') });
  }
  let answer;
  const clean = (l) => l.replace(/\s*\{(?:YOUR|RESPONSIBLE)[^}]*\}/g, '').replace(/^\(\w+\)\s*(?:\[b\d+\]\s*)?/, '');
  const own = hits.filter((h) => h.own);
  if (!hits.length) answer = zh ? '你能解开的纪要里没有这方面的信息。' : 'The minutes you can open do not contain this information.';
  else if (mine && own.length) answer = (zh ? '根据你自己的归属记录，你说过：\n' : 'According to your own attribution notes, you said:\n') + own.map((h) => `- ${clean(h.line)} [${h.ref}]`).join('\n');
  else answer = (zh ? '纪要提到（但没有记录是谁说的）：\n' : 'The minutes mention this, but they do not record who said it:\n') + hits.slice(0, 4).map((h) => `- ${clean(h.line)} [${h.ref}]`).join('\n') + (mine ? (zh ? '\n你能看到的内容里没有你本人的归属。' : '\nNothing you can see attributes any of it to you.') : '');
  for (const piece of answer.match(/[\s\S]{1,12}/g)) { onDelta(piece); await new Promise((r) => setTimeout(r, 5)); }
  return answer;
}
