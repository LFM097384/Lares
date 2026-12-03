import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCommand, HELP, HELP_NO_CONSENT, NO_CONSENT_NEEDED, BOT_NAME, ENVELOPE, splitChat, chatQueue } from '../commands.mjs';

test('public chat without a mention is ignored', () => {
  assert.equal(parseCommand('大家好,今天讨论预算'), null);
  assert.equal(parseCommand('同意'), null);
  assert.equal(parseCommand(''), null);
  assert.equal(parseCommand('   '), null);
  assert.equal(parseCommand(null), null);
  assert.equal(parseCommand('我觉得炉灵很好'), null, 'mention must be at the start');
});

test('mention forms: @ / full-width ＠ / 「炉灵，」 / @Ember', () => {
  assert.deepEqual(parseCommand('@炉灵 同意'), { cmd: 'ack' });
  assert.deepEqual(parseCommand('＠炉灵 问 x'), { cmd: 'ask', q: 'x' });
  assert.deepEqual(parseCommand('炉灵，纪要'), { cmd: 'minutes' });
  assert.deepEqual(parseCommand('炉灵: 纪要'), { cmd: 'minutes' });
  assert.deepEqual(parseCommand('@Ember approve d1'), { cmd: 'approve', draft: 'D1' });
  assert.deepEqual(parseCommand('@ember ack'), { cmd: 'ack' });
  assert.deepEqual(parseCommand('\u200b@炉灵 同意'), { cmd: 'ack' }, 'zero-width space stripped');
  assert.deepEqual(parseCommand('@炉灵'), { cmd: 'help' });
  assert.deepEqual(parseCommand('@炉灵 帮助'), { cmd: 'help' });
});

test('approve / retract / review / mem / end', () => {
  assert.deepEqual(parseCommand('@炉灵 批准'), { cmd: 'approve', draft: null });
  assert.deepEqual(parseCommand('@炉灵 批准 D2'), { cmd: 'approve', draft: 'D2' });
  assert.deepEqual(parseCommand('@炉灵 撤回 m2'), { cmd: 'mem_retract', item: 'M2' });
  assert.deepEqual(parseCommand('@炉灵 撤回'), { cmd: 'help' });
  assert.deepEqual(parseCommand('@炉灵 泛化 D1 2'), { cmd: 'review', action: 'generalise', draft: 'D1', item: 2 });
  assert.deepEqual(parseCommand('@炉灵 保留 1'), { cmd: 'review', action: 'keep', draft: null, item: 1 });
  assert.deepEqual(parseCommand('@炉灵 删除 d3 4'), { cmd: 'review', action: 'cut', draft: 'D3', item: 4 });
  assert.deepEqual(parseCommand('@炉灵 泛化 D1'), { cmd: 'help' }, 'review needs an item number');
  assert.deepEqual(parseCommand('@炉灵 记忆'), { cmd: 'mem_list' });
  assert.deepEqual(parseCommand('@炉灵 结束'), { cmd: 'end' });
  assert.deepEqual(parseCommand('@炉灵 散会'), { cmd: 'end' });
  assert.deepEqual(parseCommand('@炉灵 问'), { cmd: 'help' });
});

test('bare mention with a question → ask', () => {
  assert.deepEqual(parseCommand('@炉灵 今天说了啥'), { cmd: 'ask', q: '今天说了啥' });
});

test('private (direct) messages need no mention', () => {
  assert.deepEqual(parseCommand('同意', { direct: true }), { cmd: 'ack' });
  assert.deepEqual(parseCommand('批准 D1', { direct: true }), { cmd: 'approve', draft: 'D1' });
  assert.deepEqual(parseCommand('今天说了啥', { direct: true }), { cmd: 'ask', q: '今天说了啥' });
  assert.deepEqual(parseCommand('@炉灵 纪要', { direct: true }), { cmd: 'minutes' });
});

test('EMBER1 envelope: private only, JSON + shape checked', () => {
  assert.deepEqual(parseCommand('EMBER1 {"t":"ack","pubKey":"x"}', { direct: true }), { cmd: 'envelope', msg: { t: 'ack', pubKey: 'x' } });
  assert.deepEqual(parseCommand('EMBER1{"t":"end"}', { direct: true }), { cmd: 'envelope', msg: { t: 'end' } });
  assert.deepEqual(parseCommand('EMBER1 {"t":"ack"}'), { cmd: 'bad_envelope', why: 'public' });
  assert.deepEqual(parseCommand('EMBER1 {not json', { direct: true }), { cmd: 'bad_envelope', why: 'json' });
  assert.deepEqual(parseCommand('EMBER1 {"x":1}', { direct: true }), { cmd: 'bad_envelope', why: 'shape' });
  assert.deepEqual(parseCommand('EMBER1 [1]', { direct: true }), { cmd: 'bad_envelope', why: 'shape' });
});

test('HELP mentions the bot and the core commands', () => {
  assert.equal(BOT_NAME, '炉灵');
  assert.equal(ENVELOPE, 'EMBER1');
  for (const w of ['同意', '问', '纪要', '批准', '撤回', '结束']) assert.ok(HELP.includes(w), w);
});

test('natural mentions: 炉灵/Ember at the start or @炉灵 anywhere → command or ask; own message formats never match', () => {
  assert.deepEqual(parseCommand('炉灵 预算定了吗'), { cmd: 'ask', q: '预算定了吗' });
  assert.deepEqual(parseCommand('炉灵预算定了吗'), { cmd: 'ask', q: '预算定了吗' });
  assert.deepEqual(parseCommand('炉灵'), { cmd: 'help' });
  assert.deepEqual(parseCommand('Ember, what did we decide?'), { cmd: 'ask', q: 'what did we decide?' });
  assert.deepEqual(parseCommand('ember 纪要'), { cmd: 'minutes' });
  assert.equal(parseCommand('Embers are warm'), null, 'Ember must be a whole word');
  assert.deepEqual(parseCommand('大家好 @炉灵 预算是多少'), { cmd: 'ask', q: '大家好 预算是多少' });
  assert.deepEqual(parseCommand('那个 @Ember 纪要'), { cmd: 'ask', q: '那个 纪要' });
  assert.equal(parseCommand('@炉灵 x') && parseCommand('@炉灵 x').cmd, 'ask', 'global regex state does not leak between calls');
  assert.deepEqual(parseCommand('大家好 @炉灵 预算是多少'), { cmd: 'ask', q: '大家好 预算是多少' });
  assert.equal(parseCommand('【炉灵·回答】\n问:x\n答:y'), null);
  assert.equal(parseCommand('炉灵 → 张伟:没有待批准的草稿'), null);
});

test('consent-off texts: help has no 同意 step; ack reply says consent is not needed', () => {
  assert.ok(!HELP_NO_CONSENT.includes('同意 ——'));
  assert.match(NO_CONSENT_NEEDED, /不需要同意/);
  assert.match(NO_CONSENT_NEEDED, /查塔姆/);
});

test('splitChat: short text unchanged; long text split on lines into numbered parts ≤ max', () => {
  assert.deepEqual(splitChat('hi', 50), ['hi']);
  const long = Array.from({ length: 30 }, (_, i) => `第 ${i} 行 ${'字'.repeat(10)}`).join('\n');
  const parts = splitChat(long, 100);
  assert.ok(parts.length > 1);
  parts.forEach((p, i) => { assert.ok(p.length <= 100, `part ${i} ≤ 100`); assert.ok(p.startsWith(`(${i + 1}/${parts.length}) `)); });
  assert.equal(parts.map((p) => p.replace(/^\(\d+\/\d+\) /, '')).join('\n'), long, 'nothing lost');
  const huge = splitChat('x'.repeat(5000), 100);
  assert.ok(huge.length <= 12 && huge.at(-1).includes('已截断'));
});

test('chatQueue: FIFO, ≥ intervalMs between messages, long messages split, drain flushes without waiting', async () => {
  const sent = [];
  const at = [];
  const q = chatQueue(async (t) => { sent.push(t); at.push(Date.now()); }, { intervalMs: 60, maxChars: 30 });
  q.post('a'); q.post('b'); const last = q.post('c'.repeat(50));
  await last;
  assert.equal(sent[0], 'a'); assert.equal(sent[1], 'b');
  assert.ok(sent.length >= 4 && sent.slice(2).every((p) => p.length <= 30));
  for (let i = 1; i < at.length; i++) assert.ok(at[i] - at[i - 1] >= 55, `gap ${i}`);
  const q2 = chatQueue(async (t) => { sent.push(t); }, { intervalMs: 10_000 });
  q2.post('x'); q2.post('y');
  const t0 = Date.now();
  await q2.drain(2000);
  assert.ok(Date.now() - t0 < 1500 && sent.includes('y'), 'drain does not wait for the interval');
});