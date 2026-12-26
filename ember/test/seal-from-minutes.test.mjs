// Ember Seal · minutes another AI wrote, and the messages that go out. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MINUTES, HELD } from '../seal/eval/minutes/cases.mjs';
import { SPLITS } from '../seal/eval/audience/cases.mjs';
import { measure } from '../seal/eval/minutes/real.mjs';
import { looksLikeMinutes, parseMinutes } from '../seal/minutes-text.mjs';
import { processMinutes, unattribute, cutRemark } from '../seal/from-minutes.mjs';
import { applyReview, buildReview, ReviewError } from '../seal/review.mjs';
import { processTranscript } from '../seal/from-transcript.mjs';
import { findParties, partiesByRule, roleWord } from '../seal/parties.mjs';
import { digestOf, groupMessage, mailMessage, personMessage, clip, dueOf } from '../seal/messages.mjs';

test('minutes: recognised in every layout, transcripts are not; tasks keep their owner and date', () => {
  for (const c of [...MINUTES, ...HELD]) { const p = parseMinutes(c.text); assert.ok(looksLikeMinutes(c.text).is, c.id); assert.deepEqual([p.date, p.items.length > 6], [c.date, true], c.id); }
  for (const c of SPLITS) assert.equal(looksLikeMinutes(c.text).is, false, c.id);
  assert.equal(looksLikeMinutes('待办\nAnn: I will do it.\nBob: Fine.\nAnn: Today.\nBob: Good.\nAnn: And you?\nBob: Later.').is, false);
  const t = (s) => parseMinutes(`会议总结\n今天讨论了工作。\n待办\n${s}`).items.at(-1), show = (s) => { const x = t(s); return [x.text, x.owners]; };
  assert.deepEqual(show('- [ ] 张伟：周五前交报告'), ['周五前交报告', ['张伟']]);
  assert.deepEqual(show('1. 交报告（负责人：张伟、李娜；截止：12月30日）'), ['交报告（12月30日）', ['张伟', '李娜']]);
  assert.deepEqual(show('☐ 交报告，周五前 @李娜'), ['交报告，周五前', ['李娜']]);
  assert.deepEqual(show('- 联系供应商：确认价格'), ['联系供应商：确认价格', []]);
  assert.deepEqual(show('- 张伟负责整理名单'), ['整理名单', ['张伟']]);
  const e = parseMinutes('Quick recap\nWe met.\nNext steps\n- Tom and Lucy to book the room by Friday.\n- Everyone to read the plan.').items.slice(-2).map((x) => [x.text, x.owners]);
  assert.deepEqual(e, [['Book the room by Friday.', ['Tom', 'Lucy']], ['Everyone to read the plan.', []]]);
});
test('minutes: wording and order stay, names become "somebody", the original line stays with the organiser (rules alone)', async () => {
  const known = { 'lark-smart': ['小周', '投诉她'], 'zoom-summary': ['Brightwell'], 'teams-recap': ['Nordpay'] }; // customers and complaints need the model
  for (const c of MINUTES) {
    const r = await measure(c, null);
    assert.deepEqual([r.leaks.filter((x) => !(known[c.id] || []).includes(x)), r.remarksMissed, r.remarksPublic, r.lostWording, r.order, r.byWrong, r.ownersWrong, r.roomLearnsWho], [[], [], [], [], true, [], [], []], c.id);
  }
  const p = (n) => `[人物${n}]`, w = (...n) => new Set(n.map(p));
  assert.equal(unattribute(`${p(1)}认为太贵，${p(2)}则建议先试。${p(1)}同意。`, w(1, 2), 'zh'), '有人认为太贵，另有人则建议先试。有人同意。');
  assert.equal(unattribute(`由${p(3)}和${p(1)}确认`, w(1), 'zh'), `由${p(3)}和一位参会者确认`);
  assert.equal(unattribute('[Person 1] and [Person 2] agreed, but [Person 1] was late.', new Set(['[Person 1]', '[Person 2]']), 'en'), 'Two participants agreed, but one participant was late.');
  assert.deepEqual(cutRemark('他提出器材不够，两个班要共用，语气有些不耐烦。', '语气有些不耐烦'), { rest: '他提出器材不够，两个班要共用。', remark: '语气有些不耐烦' });
  assert.equal(cutRemark('他显得心不在焉。', '心不在焉').rest, null);
});
test('minutes: the review says there is nothing to check against; a remark needs an answer; a model finds the rest and sees masked names', async () => {
  const text = '会议总结\n与星河公司的合同要重谈。\n王五在会上走神了好几次。\n发言人观点\n张伟：先做样品。\n待办\n- 张伟：周五前寄样品', seen = [];
  const llm = { chat: async (m) => { seen.push(m[1].content); return { text: JSON.stringify(/^You prepare/.test(m[0].content) ? { names: [{ n: '王五' }], remarks: [{ i: 2, t: '走神了好几次' }], seal: [{ i: 1, t: '星河公司', c: 'internal' }, { i: 1, t: 'not there', c: 'internal' }] } : { found: [] }), usage: {} }; } };
  const { source } = await processMinutes({ text, title: 'x', llm }), r = buildReview(source);
  assert.ok(seen.every((s) => !s.includes('张伟'))); assert.equal(r.basis, 'minutes');
  assert.equal(r.blocks[0].text, '与⟦b1.1⟧的合同要重谈。'); assert.deepEqual(r.blocks[0].evidence, [{ speaker: '', text: '与星河公司的合同要重谈。' }]);
  const [bad] = r.blocks.filter((b) => b.remark); assert.equal(bad.flags[0].code, 'remark'); assert.ok(!bad.text.includes('王五'));
  assert.ok(!r.blocks.some((b) => b.flags.some((f) => ['weak-evidence', 'negation', 'number-mismatch'].includes(f.code))), 'nothing pretends to have checked it');
  const view = r.blocks.find((b) => b.text === '先做样品。'); assert.equal(view.kind, 'idea');
  assert.deepEqual(source.items.find((x) => x.text === '先做样品。').provenance, ['张伟']); assert.deepEqual(r.blocks.at(-1).owners, [{ label: '张伟', name: '张伟' }]);
  assert.ok(!buildReview(applyReview(source, [{ type: 'keep', blockId: bad.id }])).blocks.some((b) => b.remark)); assert.throws(() => applyReview(source, [{ type: 'keep', blockId: 'b99' }]), ReviewError);
});

test('parties: customers are sealed in place, outsiders read what they are; tools and public bodies stay', async () => {
  const at = (s, n, role, lang, which) => { const i = s.indexOf(n); return roleWord(s, i, i + n.length, role, lang, which); };
  assert.deepEqual([at('宏远物流的导出功能', '宏远物流', 'customer', 'zh'), at('答复客户宏远物流', '宏远物流', 'customer', 'zh'), at('约宏远周四来', '宏远', 'customer', 'zh', 'same')], ['一家客户', null, '这家客户']);
  assert.deepEqual([at('Acme wants it in May.', 'Acme', 'customer', 'en'), at('We told Acme.', 'Acme', 'supplier', 'en'), at('the Acme contract', 'Acme', 'customer', 'en'), at('the client, Acme, agreed', 'Acme', 'customer', 'en')], ['One customer', 'one supplier', null, null]);
  assert.deepEqual([partiesByRule('我们拜访了安泰医院，和分公司、和飞书对接'), partiesByRule('The client, Whitcombe, objected.'), partiesByRule('向教育部汇报')], [['安泰医院'], ['Whitcombe'], []]);
  const said = ['宏远物流催了，宏远很急，用飞书发，报教育部，宁波的客户也催'], found = await findParties(async () => ({ parties: [{ n: ['宏远物流', '宏远'], role: 'customer' }, { n: ['飞书'], role: 'supplier' }, { n: ['教育部'], role: 'partner' }, { n: ['宁波的客户'], role: 'customer' }, { n: ['不在里面'], role: 'customer' }] }), said);
  assert.deepEqual(found.map((p) => [p.name, p.org]), [['宏远物流', 0], ['宏远', 0]]); await assert.rejects(findParties(async () => ({}), said));
  const llm = { chat: async (m) => { const u = m.at(-1).content, t = u.split('=== YOUR TASK ===\n')[1] || m[0].content, q = '宏远物流催了导出功能', out = (o) => ({ text: JSON.stringify(o), usage: {} });
    if (/^You write/.test(t)) return out({ sections: [{ topic: '宏远物流的导出功能', items: [{ k: 'decided', t: '宏远物流的导出功能答复为三月可用。', l: [1], q: [q] }] }] });
    if (/^You are the strictest/.test(t)) return out({ checks: [{ i: 1, ok: true, k: 'decided', l: [1], q: [q] }] });
    return out(/^The minutes of this meeting may be read by people outside/.test(t) ? { parties: [{ n: ['宏远物流'], role: 'customer' }] } : /^You get numbered SENTENCES/.test(t) ? { names: [{ n: '宏远' }] } : {}); } };
  const { source } = await processTranscript({ lines: [{ speaker: '陈浩', text: '宏远物流催了导出功能，三月给。' }, { speaker: '周敏', text: '好，三月。' }], llm, lang: 'zh', review: true }), [b] = buildReview(source).blocks;
  assert.deepEqual([b.topic, b.text, b.seals.map((x) => [x.plaintext, x.category])], ['一家客户的导出功能', '一家客户（⟦b1.1⟧）的导出功能答复为三月可用。', [['宏远物流', 'party']]]);
  assert.deepEqual(digestOf([b]).decisions, ['一家客户的导出功能答复为三月可用。']);
  assert.equal(buildReview(applyReview(source, [{ type: 'unseal', sealId: 'b1.1' }])).blocks[0].text, '一家客户（宏远物流）的导出功能答复为三月可用。');
});
test('messages without a link carry the public text itself', () => {
  const g = { title: '周会', date: '2026-12-21', lang: 'zh', url: null, digest: { ...D, topics: [{ topic: '年货节', points: ['年货节从1月12日开始。', '首页分两批上线。'] }] } };
  const m = groupMessage(g), mail = mailMessage(g).body, p = personMessage({ ...g, name: '闻静', label: '闻静' });
  for (const x of [m, mail, p]) { assert.ok(!/http|链接|点开/.test(x), x); assert.match(x, /首页分两批上线/); }
  assert.equal(m.split('年货节从1月12日开始').length, 2, 'nothing twice'); assert.match(p, /有你的 1 项待办：\n1\. 周五前整理客服话术\n\n公开的内容\n年货节\n· 年货节从1月12日开始。/); assert.ok(!/闻静/.test(m));
});

const D = { points: ['年货节从1月12日开始。'], decisions: ['年货节从1月12日开始。'], todos: [{ text: '周五前整理客服话术', owners: [{ label: '闻静', name: '闻静' }] }, { text: `写完规则，${'并且把每一种情况都写清楚，'.repeat(6)}下周一前交`, owners: [{ label: '高远', name: '高远' }] }] };
test('messages: short for the group, names only on request, own tasks first for each person', () => {
  const g = { title: '周会', date: '2026-12-21', lang: 'zh', url: 'https://h/p/x', digest: D }, m = groupMessage(g);
  assert.ok(m.startsWith('【会议纪要】周会（12月21日）\n')); assert.ok(m.includes('https://h/p/x')); assert.ok(!/闻静|高远/.test(m)); assert.match(m, /…（下周一前）/); assert.ok(m.length < 400);
  assert.match(groupMessage({ ...g, withOwners: true }), /话术（闻静）/);
  const many = groupMessage({ ...g, digest: { ...D, todos: Array.from({ length: 12 }, (_, i) => ({ text: `第 ${i} 件事`, owners: [] })) } }); assert.match(many, /另有 7 项/);
  const mail = mailMessage(g); assert.equal(mail.subject, '会议纪要：周会（12月21日），2 项待办'); assert.ok(!/闻静/.test(mail.body)); assert.ok(!mail.body.includes('…'));
  const p = personMessage({ ...g, name: '闻静', label: '闻静', url: 'https://h/v/m#k=s' }); assert.match(p, /^闻静，你好：\n《周会》（12月21日）里有你的 1 项待办：\n1\. 周五前整理客服话术\n/); assert.ok(!p.includes('写完规则'));
  assert.match(personMessage({ ...g, name: '', label: null, url: 'u' }), /^你好：\n《周会》（12月21日）的纪要/);
  assert.equal(mailMessage({ ...g, lang: 'en', title: 'Weekly\nsync' }).subject, 'Minutes: Weekly sync (21 December), 2 to-dos');
  assert.deepEqual([dueOf('Send it by Friday.'), dueOf('12月30日前完成'), dueOf('no date')], ['by Friday', '12月30日前', '']);
  assert.equal(clip('Send the long list of all the things we need to the office by 7 January', 40), 'Send the long list of all the things we… (by 7 January)');
});
test('messages: only the public words; a point with a hole in it is not a highlight, a remark never goes out', () => {
  const b = (id, kind, text, more = {}) => ({ id, kind, text, owners: [], ...more });
  const d = digestOf([b('b1', 'fact', '销售额⟦b1.1⟧，低于预期很多。'), b('b2', 'decision', '⟦b2.1⟧'), b('b3', 'decision', '一月十二日开始。'), b('b4', 'todo', '给⟦b4.1⟧发报价'), b('b5', 'fact', '有人显得很紧张。', { remark: true }), b('b6', 'fact', '首页分两批上线。')], ['b1', 'b6', 'b5', 'b4']);
  assert.deepEqual(d.topics.flatMap((g) => g.points), ['销售额▇▇，低于预期很多。', '一月十二日开始。', '首页分两批上线。']); delete d.topics;
  assert.deepEqual(d, { points: ['销售额▇▇，低于预期很多。', '一月十二日开始。', '首页分两批上线。'], decisions: ['一月十二日开始。'], todos: [{ text: '给▇▇发报价', owners: [] }] });
});
