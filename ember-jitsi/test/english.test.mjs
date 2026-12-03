// English mode (EMBER_LANG=en / --lang en): bot named "Ember", all chat output English, English commands, skills get ctx.lang = 'en'.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MockAsr, audio } from '../../ember/index.mjs';
import { runEmberJitsi, parseArgs, meetingLangOf } from '../index.mjs';
import { jitsiPort, ANNOUNCE_NO_CONSENT } from '../port.mjs';
import { parseCommand } from '../commands.mjs';
import { ANNOUNCE_EN, ANNOUNCE_NO_CONSENT_EN, HELP_NO_CONSENT_EN, NO_CONSENT_NEEDED_EN, texts } from '../i18n.mjs';
import { langInstruction } from '../../ember/agent/skills.mjs';
import { FakeBridge, until } from './_util.mjs';

const CJK = /[\u3400-\u9fff]/;
const NAMES = /Alice Moreau|Ben Okafor|Northwind/;
const SAY = { a: ['I am Alice Moreau from Northwind, we decided to start the reading group next month', 'The group meets on Wednesday evenings'], b: ['I am Ben Okafor, the budget is five hundred dollars', 'We read one book a month'] };

function speak(bridge, id) {
  const on = audio.tone(16000, 1500, { amp: 8000 });
  for (let i = 0; i + 160 <= on.length; i += 160) bridge.audio(id, on.subarray(i, i + 160), 16000);
  for (let i = 0; i < 120; i++) bridge.audio(id, new Int16Array(160), 16000);
}

test('English texts: announcement states the rule, AI participant, no recording, de-naming, how to ask; no Chinese anywhere', () => {
  for (const a of [ANNOUNCE_EN, ANNOUNCE_NO_CONSENT_EN]) {
    assert.doesNotMatch(a, CJK);
    assert.match(a, /AI participant/);
    assert.match(a, /Chatham House Rule/);
    assert.match(a, /unofficial and not affiliated/);
    assert.match(a, /may be shared, but not who said it/);
    assert.match(a, /No recording/);
    assert.match(a, /@Ember help/);
  }
  assert.match(ANNOUNCE_NO_CONSENT_EN, /transcribed[\s\S]*names and affiliations are removed/);
  assert.match(ANNOUNCE_NO_CONSENT_EN, /@Ember followed by your question/);
  const T = texts('en');
  for (const s of [T.help, T.helpNoConsent, T.noConsentNeeded, T.answerPublic('q', 'a'), T.released('D1', 'x'), T.ended(1, 'abc'), T.opFailed('end', T.err('not_convener')), T.draftHeader('D1', 1, false), T.draftApprove('D1'), T.approvals('D1', 0, 1), T.memHeader, T.noDraft]) assert.doesNotMatch(s, CJK, s);
  assert.equal(texts('zh').announce, null, 'zh keeps the original announcement constants');
  assert.match(langInstruction('en'), /English/);
  assert.equal(langInstruction(null), '');
  assert.equal(meetingLangOf('EN'), 'en');
  assert.equal(meetingLangOf(''), null);
  assert.throws(() => meetingLangOf('fr'));
  assert.equal(parseArgs(['--room', 'r', '--lang', 'en']).lang, 'en');
});

test('English commands parse; Chinese ones keep working; English bot output is never taken as a mention', () => {
  assert.deepEqual(parseCommand('@Ember help'), { cmd: 'help' });
  assert.deepEqual(parseCommand('@Ember ask what is the budget?'), { cmd: 'ask', q: 'what is the budget?' });
  assert.deepEqual(parseCommand('@Ember what is the budget?'), { cmd: 'ask', q: 'what is the budget?' });
  assert.deepEqual(parseCommand('Ember, what did we decide?'), { cmd: 'ask', q: 'what did we decide?' });
  assert.deepEqual(parseCommand('@Ember end'), { cmd: 'end' });
  assert.deepEqual(parseCommand('@Ember minutes'), { cmd: 'minutes' });
  assert.deepEqual(parseCommand('@Ember approve d1'), { cmd: 'approve', draft: 'D1' });
  assert.deepEqual(parseCommand('@炉灵 结束'), { cmd: 'end' });
  assert.equal(parseCommand('Embers are glowing'), null);
  assert.equal(parseCommand('[Ember · Answer]\nQ: x\nA: y'), null);
  assert.equal(parseCommand('[Ember commands] In the public chat …'), null);
  assert.equal(parseCommand('[Ember] Meeting ended.'), null);
});

test('jitsiPort lang en: English announcement (consent off and on)', async () => {
  for (const [consent, want] of [[false, ANNOUNCE_NO_CONSENT_EN], [true, ANNOUNCE_EN]]) {
    const bridge = new FakeBridge();
    const port = jitsiPort(bridge, { consent, lang: 'en', chatIntervalMs: 0 });
    await port.join();
    assert.deepEqual(bridge.public, [want]);
  }
  const bridge = new FakeBridge();
  await jitsiPort(bridge, { consent: false, chatIntervalMs: 0 }).join();
  assert.deepEqual(bridge.public, [ANNOUNCE_NO_CONSENT], 'default stays Chinese');
});

test('e2e EMBER_LANG=en: English chat end to end, skills told to write English, English minutes headers', async (t) => {
  const memoryDir = mkdtempSync(path.join(os.tmpdir(), 'ember-jitsi-en-'));
  const bridge = new FakeBridge();
  const asr = new MockAsr({ script: (id, n) => (SAY[id] ?? ['hello'])[n % 2] });
  const systems = [];
  const llm = {
    async chat(messages) {
      const sys = messages[0]?.content ?? '';
      systems.push(sys);
      if (/route a meeting participant/.test(sys)) return { text: JSON.stringify({ skill: /minutes/i.test(messages[1].content) ? 'minutes' : 'answer' }) };
      if (/turn an anonymised meeting ledger into exportable minutes/.test(sys)) return { text: JSON.stringify({ sections: [{ topic: 'Reading group', items: [{ kind: 'decision', text: 'The reading group starts next month.', flags: [] }] }] }) };
      if (/Answer the participant/.test(sys)) return { text: JSON.stringify({ answer: 'The budget is five hundred dollars.' }) };
      return { text: '{}' };
    },
  };
  const bot = await runEmberJitsi({ room: 't', bridge, llm: null, asr, memoryDir, env: { EMBER_LANG: 'en' }, log: () => {}, emit: () => {}, sessionOpts: { ingestOpts: { batchMs: 20 } } });
  t.after(async () => { await bot.stop(0); rmSync(memoryDir, { recursive: true, force: true }); });
  const session = bot.ember.session;
  assert.equal(session.lang, 'en');
  assert.equal(bridge.public[0], ANNOUNCE_NO_CONSENT_EN);
  bridge.participant('a', 'Alice Moreau');
  bridge.participant('b', 'Ben Okafor');
  await until(() => session.present.size === 2, 2000, 'present');
  speak(bridge, 'a'); speak(bridge, 'b');
  await until(() => session.counts.utterances >= 2, 5000, 'utterances');

  bridge.chat('a', '@Ember help');
  await until(() => bridge.privTo('a').some((x) => x === HELP_NO_CONSENT_EN), 2000, 'English help');
  bridge.chat('a', '@Ember agree');
  await until(() => bridge.privTo('a').some((x) => x.includes(NO_CONSENT_NEEDED_EN)), 2000, 'English no-consent reply');

  // skills see the language: swap in the scripted LLM for the Q&A + minutes part
  const realSkills = session.skills;
  session.skills = new Map([...realSkills].map(([k, sk]) => [k, { ...sk, run: (ctx) => sk.run({ ...ctx, llm }) }]));
  bridge.chat('b', '@Ember what is the budget?');
  const ans = await until(() => bridge.public.find((p) => p.startsWith('[Ember · Answer]')), 3000, 'public English answer');
  assert.match(ans, /Q: what is the budget\?\nA: The budget is five hundred dollars\./);
  assert.ok(systems.some((s) => /Answer the participant/.test(s) && /MEETING LANGUAGE: English/.test(s)), 'answer prompt carries the language instruction');

  bridge.chat('a', '@Ember minutes');
  await until(() => bridge.privTo('b').some((x) => x.startsWith('[Ember · Draft minutes D1]')), 3000, 'English draft');
  assert.ok(systems.some((s) => /exportable minutes/.test(s) && /MEETING LANGUAGE: English/.test(s)), 'minutes prompt carries the language instruction');
  bridge.chat('b', '@Ember approve D1');
  const rel = await until(() => bridge.public.find((p) => p.startsWith('[Ember · Released minutes D1]')), 3000, 'released');
  assert.match(rel, /Minutes · no attribution/);
  assert.match(rel, /# Minutes \(\d{4}-\d{2}-\d{2}\)/);
  assert.match(rel, /\*\*Decisions\*\*/);
  assert.doesNotMatch(rel, CJK);
  assert.doesNotMatch(rel, NAMES);

  bridge.chat('b', '@Ember end'); // not the convener → English error
  await until(() => bridge.privTo('b').some((x) => /only the convener can end the meeting/.test(x)), 2000, 'English error');
  bridge.chat('a', '@Ember end');
  assert.equal(await bot.done, 0);
  const end = bridge.public.find((p) => p.startsWith('[Ember] Meeting ended.'));
  assert.ok(end, 'English receipt');
  for (const p of bridge.public) assert.doesNotMatch(p, CJK, `public chat is English: ${p.slice(0, 60)}`);
});
