// TEMPORARY consent off(EMBER_CONSENT 缺省 off,见 ember/agent/consent.mjs):
// FakeBridge → jitsiPort → createEmber(MockAsr、llm:null)。没人「同意」也转写;「@炉灵 同意」只回一句;
// 回答发公开聊天(仍过去名闸门);自然点名(「炉灵 …」/ 句中 @炉灵)当提问;纪要 k 缺省 1。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MockAsr, audio } from '../../ember/index.mjs';
import { runEmberJitsi } from '../index.mjs';
import { jitsiPort, ANNOUNCE, ANNOUNCE_NO_CONSENT } from '../port.mjs';
import { NO_CONSENT_NEEDED } from '../commands.mjs';
import { FakeBridge, until } from './_util.mjs';

const NAMES = /张伟|李秀梅|星辰/;
const SAY = { a: ['我是张伟，在星辰科技负责产品，我们决定下个月开始读书会', '读书会每周三晚上见面'], b: ['我是李秀梅，先读三体', '预算控制在五百元以内'] };

function speak(bridge, id) {
  const on = audio.tone(16000, 1500, { amp: 8000 });
  for (let i = 0; i + 160 <= on.length; i += 160) bridge.audio(id, on.subarray(i, i + 160), 16000);
  for (let i = 0; i < 120; i++) bridge.audio(id, new Int16Array(160), 16000);
}

test('jitsiPort consent option: off → no-consent announcement; on → the old one', async () => {
  for (const [consent, want] of [[false, ANNOUNCE_NO_CONSENT], [true, ANNOUNCE]]) {
    const bridge = new FakeBridge();
    const port = jitsiPort(bridge, { consent, chatIntervalMs: 0 });
    await port.join();
    assert.deepEqual(bridge.public, [want]);
    assert.equal(port.consent, consent);
  }
  assert.doesNotMatch(ANNOUNCE_NO_CONSENT, /发「?@?炉灵 同意/);
  assert.match(ANNOUNCE_NO_CONSENT, /每个人的发言都会被转写/);
  assert.match(ANNOUNCE_NO_CONSENT, /不说是谁说的/);
});

test('e2e consent off (default): everyone transcribed, 同意 not needed, public gated answers, natural mentions, k = 1', async (t) => {
  const memoryDir = mkdtempSync(path.join(os.tmpdir(), 'ember-jitsi-off-'));
  const bridge = new FakeBridge();
  const asr = new MockAsr({ script: (id, n) => (SAY[id] ?? ['你好'])[n % 2] });
  const bot = await runEmberJitsi({ room: 't', bridge, llm: null, asr, memoryDir, env: {}, log: () => {}, emit: () => {}, sessionOpts: { ingestOpts: { batchMs: 20 } } });
  t.after(async () => { await bot.stop(0); rmSync(memoryDir, { recursive: true, force: true }); });
  const session = bot.ember.session;
  assert.equal(session.consent, false);
  assert.equal(bridge.public[0], ANNOUNCE_NO_CONSENT);

  bridge.participant('a', '张伟');
  bridge.participant('b', '李秀梅');
  await until(() => session.present.size === 2, 2000, 'present');
  assert.equal(session.k(), 1);

  speak(bridge, 'a'); speak(bridge, 'b');
  await until(() => session.counts.utterances >= 2, 5000, 'utterances without any 同意');
  assert.equal(session.counts.droppedUnackedFrames, 0);

  bridge.chat('a', '@炉灵 同意');
  await until(() => bridge.privTo('a').some((x) => x.includes(NO_CONSENT_NEEDED)), 2000, 'no-consent reply');
  assert.ok(!bridge.public.some((p) => /已同意/.test(p)), 'no consent counter in chat');

  bridge.chat('b', '炉灵 读书会什么时候开始'); // 自然点名,不是已知命令 → 问
  const ans = await until(() => bridge.public.find((p) => p.includes('【炉灵·回答】')), 3000, 'public answer');
  assert.doesNotMatch(ans, NAMES);
  assert.ok(!bridge.privTo('b').some((x) => x.includes('【炉灵·回答】')), 'answer not private');

  bridge.chat('a', '大家好,我们闲聊一下'); // 没点名 → 不说话
  bridge.chat('a', '@炉灵 纪要');
  await until(() => bridge.privTo('b').some((x) => x.includes('纪要草稿')), 3000, 'draft to everyone');
  bridge.chat('b', '@炉灵 批准');
  const rel = await until(() => bridge.public.find((p) => p.includes('已放行纪要')), 3000, 'released with k = 1');
  assert.doesNotMatch(rel, NAMES);
  assert.equal(bridge.public.filter((p) => p.includes('【炉灵·回答】')).length, 1, 'silent unless mentioned');

  bridge.chat('a', '@炉灵 结束');
  assert.equal(await bot.done, 0);
  assert.ok(bridge.public.some((p) => /散会/.test(p)));
});

test('e2e EMBER_CONSENT=on: unconsented audio dropped, answers private (old behaviour)', async (t) => {
  const memoryDir = mkdtempSync(path.join(os.tmpdir(), 'ember-jitsi-on-'));
  const bridge = new FakeBridge();
  const asr = new MockAsr({ script: (id, n) => (SAY[id] ?? ['你好'])[n % 2] });
  const bot = await runEmberJitsi({ room: 't', bridge, llm: null, asr, memoryDir, env: { EMBER_CONSENT: 'on' }, log: () => {}, emit: () => {}, sessionOpts: { ingestOpts: { batchMs: 20 } } });
  t.after(async () => { await bot.stop(0); rmSync(memoryDir, { recursive: true, force: true }); });
  const session = bot.ember.session;
  assert.equal(session.consent, true);
  assert.equal(bridge.public[0], ANNOUNCE);
  bridge.participant('a', '张伟');
  await until(() => session.present.size === 1, 2000, 'present');
  speak(bridge, 'a');
  await until(() => session.counts.droppedUnackedFrames > 0, 3000, 'dropped');
  assert.equal(session.counts.utterances, 0);
  bridge.chat('a', '@炉灵 同意');
  await until(() => bridge.public.some((p) => /已同意 1 人/.test(p)), 2000, 'ack');
  bridge.chat('a', '@炉灵 问 刚才说了什么');
  await until(() => bridge.privTo('a').some((x) => x.includes('【炉灵·回答】')), 3000, 'private answer');
  assert.ok(!bridge.public.some((p) => p.includes('【炉灵·回答】')));
});
