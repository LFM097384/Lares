// ember-hub · LLM:只用 DeepSeek。凭据从未跟踪的 .data/ember-hub/deepseek.env 读(LARES_AI_LLM_KEY / _BASE_URL / _MODEL),
// 绝不打印 key。EMBER_HUB_LLM=mock → 处理转写走关口的确定性 mock(llm:null),提问走本地确定性 mock。
import { readFileSync, existsSync } from 'node:fs';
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

export function makeLLM({ mode, cfg, fetchImpl }) { // fetchImpl:公开模式在这里计量花费
  if (mode === 'mock' || !cfg?.key) return { mode: 'mock', model: 'deepseek-flash', gate: null, ask: mockAsk };
  const gate = createDeepSeekLLM({ baseUrl: cfg.baseUrl, key: cfg.key, model: cfg.model, retries: 2, timeoutMs: 180_000, fetchImpl });
  return { mode: 'deepseek', model: cfg.model, gate, ask: (q, ctx, onDelta, signal) => deepseekAsk(cfg, q, ctx, onDelta, signal, fetchImpl) };
}

export const ASK_SYSTEM = [
  'You are the user\'s personal meeting assistant inside Ember Hub.',
  'Answer ONLY from the meeting context below. It contains exactly what this user is entitled to decrypt; nothing else exists for you.',
  'Cite every claim with the meeting reference in square brackets, e.g. [M1]. If the context does not contain the answer, say so plainly (in the user\'s language) and do not guess.',
  'Keep the Chatham House rule: the minutes are de-named. Never say or guess who said something, who a statement is about, or who is meant by "a participant" / "someone" — not even by combining several lines.',
  'Attribution rule (strict): you may tell the user "you said / you proposed …" ONLY for lines that carry the marker {YOUR OWN ATTRIBUTION} (each meeting starts with the complete list of them; nothing outside that list is the user\'s). Every other line was said by someone else or is unattributed: never present it as the user\'s, even when it sounds like something they would say. If the user asks what THEY said and a meeting has no marked line on that subject, say that the minutes do not record anything on it as theirs; you may then list relevant points impersonally ("the meeting noted …", "one view was …"), clearly separated from the user\'s own points.',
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
  return (context || []).map((m) => { const text = String(m.text || '').slice(0, 20000); return `=== [${m.ref}] ${m.title || ''} (${m.date || ''}) ===\n${own(text)}\n${text}`; }).join('\n\n').slice(0, 120000);
}

export function citedRefs(answer, context) {
  const refs = new Set((context || []).map((m) => m.ref));
  return [...new Set([...String(answer).matchAll(/\[(M\d+)\]/g)].map((m) => m[1]))].filter((r) => refs.has(r));
}

async function deepseekAsk(cfg, question, context, onDelta, signal, fetchImpl = globalThis.fetch) {
  const res = await fetchImpl(`${cfg.baseUrl}/chat/completions`, {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.key}` },
    body: JSON.stringify({ model: cfg.model, stream: true, temperature: 0.2, max_tokens: 1500, thinking: { type: 'disabled' },
      messages: [{ role: 'system', content: `${ASK_SYSTEM}\n\n# Meeting context\n${formatContext(context) || '(no meetings)'}` }, { role: 'user', content: String(question).slice(0, 2000) }] }),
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
export async function mockAsk(question, context, onDelta) {
  const zh = /[\u4e00-\u9fff]/.test(question);
  const words = String(question).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !STOP.has(w));
  const zhWords = zh ? (String(question).match(/[\u4e00-\u9fff]{2}/g) || []).filter((w) => !STOP.has(w)) : [];
  const keys = [...words, ...zhWords].map((w) => w.replace(/s$/, ''));
  const mine = /\b(i|me|my)\b|我/i.test(question);
  const hits = [];
  for (const m of context || []) for (const line of String(m.text).split('\n')) {
    if (!line.startsWith('- ')) continue;
    const low = line.toLowerCase();
    if (keys.some((k) => low.includes(k))) hits.push({ ref: m.ref, line: line.slice(2), own: line.includes('YOUR OWN ATTRIBUTION') });
  }
  let answer;
  const clean = (l) => l.replace(/\s*\{YOUR OWN ATTRIBUTION[^}]*\}/, '').replace(/^\(\w+\)\s*/, '');
  const own = hits.filter((h) => h.own);
  if (!hits.length) answer = zh ? '你能解开的纪要里没有这方面的信息。' : 'The minutes you can open do not contain this information.';
  else if (mine && own.length) answer = (zh ? '根据你自己的归属记录，你说过：\n' : 'According to your own attribution notes, you said:\n') + own.map((h) => `- ${clean(h.line)} [${h.ref}]`).join('\n');
  else answer = (zh ? '纪要提到（但没有记录是谁说的）：\n' : 'The minutes mention this, but they do not record who said it:\n') + hits.slice(0, 4).map((h) => `- ${clean(h.line)} [${h.ref}]`).join('\n') + (mine ? (zh ? '\n你能看到的内容里没有你本人的归属。' : '\nNothing you can see attributes any of it to you.') : '');
  for (const piece of answer.match(/[\s\S]{1,12}/g)) { onDelta(piece); await new Promise((r) => setTimeout(r, 5)); }
  return answer;
}
