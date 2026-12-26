// Names of customers, suppliers and deals: what the shared rule (../parties.mjs) finds. Counts, for a person to judge.
//   node ember/seal/eval/parties.mjs [--full] [--real] [--only a,b]     EMBER_EVAL_ENV as in audience/real.mjs
// CASES are invented. `party` must be sealed, `open` must stay readable. --full writes whole minutes for them, --real adds the recorded meetings.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findParties } from '../parties.mjs';
import { askLines } from '../minutes.mjs';
import { nameFilter, processTranscript } from '../from-transcript.mjs';
import { parseTranscriptFile } from '../transcript.mjs';
import { buildReview } from '../review.mjs';
import { digestOf, groupMessage } from '../messages.mjs';
import { linesOf } from './run.mjs';
import { REAL } from './real.mjs';
import { SPLITS } from './audience/cases.mjs';

export const CASES = [
{ id: 'product-weekly', lang: 'zh', party: ['宏远物流'], open: ['飞书'], text: `周敏: 人到齐了，我们开始。先说一季度的上线安排。
陈浩: 新版定在一月十五号上线，先开放给百分之十的用户，没问题再全量。
周敏: 好，就这么定。支付页那三个问题呢？
林倩: 我来修，一月八号之前修完。
周敏: 行。客户那边有反馈吗？
陈浩: 宏远物流催了两次导出功能，希望二月能用上。
林倩: 二月有点紧，三月比较稳。
周敏: 那就答复他们三月，陈浩你这周五之前回复客户。
陈浩: 好。宏远还问能不能把结果发到飞书。
林倩: 可以，飞书的接口现成的，三月一起上。
周敏: 团建放在一月底，地点大家在群里投票。` },
{ id: 'school-purchase', lang: 'zh', party: ['蓝桥教具', '育文印务'], open: ['教育部', '钉钉'], text: `许岚: 教育部的新课标下学期开始执行，实验课要加两节。
方杰: 加课就要添器材，蓝桥教具报了六万八，比去年高。
许岚: 能不能谈？
方杰: 我约了蓝桥周四过来，争取降到六万。
许岚: 好。练习册呢？
沈悦: 还是育文印务印，两千册，一月二十号前交货。
许岚: 通知家长的事用钉钉发，沈悦周三之前发出去。
沈悦: 好的，周三之前。` },
{ id: 'agency-pitch', lang: 'en', party: ['Bramley Foods', 'Northwind Print', 'Project Heron'], open: ['Slack', 'Figma'], text: `Tess Alder: First, Bramley Foods. They want the new packaging by the end of March.
Omar Reid: March is fine if they approve the drafts by the tenth of February.
Tess Alder: Then tell Bramley that the drafts must be approved by the tenth.
Omar Reid: I will write to them today.
Tess Alder: The printer. Northwind Print raised the price by eight percent.
Lena Frost: I can ask two other printers for an offer by Friday.
Tess Alder: Please do. Project Heron stays confidential until the contract is signed, nobody mentions it on Slack.
Omar Reid: Understood. The Figma files are in the shared folder.
Lena Frost: The studio is closed from the twenty-fourth of December to the second of January.` },
{ id: 'only-tools', lang: 'zh', party: [], open: ['DeepSeek', '腾讯会议', '苹果'], text: `贺明: 会议纪要这件事，我试了 DeepSeek，速度可以。
宋佳: 腾讯会议自己也有纪要，但是会把谁说的都写出来。
贺明: 苹果去年的发布会讲过类似的功能，不过还没上线。
宋佳: 那我们先用 DeepSeek，两周以后再看效果。
贺明: 好，我周一把说明写好。
宋佳: 培训放在一月十号，全员参加。` },
{ id: 'only-public-bodies', lang: 'en', party: [], open: ['Excel', 'city council', 'Ministry of Health'], text: `Ruth Kline: The city council wants our report on the clinic hours by the first of March.
Adam Boyd: The numbers are in Excel already, I only need the summary.
Ruth Kline: The Ministry of Health changed the form again, so use the new one.
Adam Boyd: I will download it today and finish the summary by the twentieth of February.
Ruth Kline: Good. The waiting room gets new chairs in January.
Adam Boyd: Twelve chairs, blue.` },
];
if (process.argv[1]?.replace(/\\/g, '/').endsWith('eval/parties.mjs')) {
  const { realLLM } = await import('./audience/real.mjs'), { llm, cost } = realLLM(), has = (x) => process.argv.includes(x);
  const find = async (lines, lang) => {
    const roster = [...new Set(lines.map((l) => l.speaker))].map((name, i) => ({ id: `spk${i + 1}`, name })), mask = nameFilter(lines, roster, { lang }).outgoing, seen = lines.map((l) => ({ who: mask(l.speaker), text: mask(l.text) }));
    return findParties((task) => askLines(llm.gate, seen, task, '', lang), seen.map((l) => l.text));
  };
  const sets = [...CASES.map((c) => [c.id, parseTranscriptFile(c.text).lines, c.lang]), ...SPLITS.map((c) => [`split/${c.id}`, parseTranscriptFile(c.text).lines, c.lang]),
    ...['dev/research-group.en', 'dev/parents-association.zh', 'dev/policy-roundtable.zh', 'demo/kl-weekly', 'held/startup-planning.en', 'held/user-interview.en', 'held/editorial-meeting.zh', ...(has('--real') ? [...REAL.dev, ...REAL.held].map((n) => `real/${n}`) : [])]
      .map((n) => [n, n.startsWith('real/') && process.env.EMBER_EVAL_REAL ? parseTranscriptFile(readFileSync(join(process.env.EMBER_EVAL_REAL, `${n.slice(5)}.txt`), 'utf8')).lines : linesOf(n), n.endsWith('.zh') ? 'zh' : 'en'])];
  const only = process.argv[process.argv.indexOf('--only') + 1]?.split(','), wanted = has('--only') ? sets.filter(([id]) => only.includes(id)) : sets;
  await Promise.all(wanted.map(async ([id, lines, lang]) => console.log(id, JSON.stringify((await find(lines, lang).catch((e) => [{ name: e.message }])).map((p) => `${p.name} (${p.role})`)))));
  if (has('--full')) await Promise.all(CASES.map(async (c) => {
    const { source } = await processTranscript({ lines: parseTranscriptFile(c.text).lines, title: c.id, date: '2026-12-15', llm: llm.gate, review: true }), R = buildReview(source), pub = R.blocks.map((b) => `[${b.kind}] ${b.topic}: ${b.text.replace(/⟦[^⟧]*⟧/g, '▇')}`).join('\n'), msg = groupMessage({ title: c.id, date: '2026-12-15', lang: c.lang, digest: digestOf(R.blocks, R.highlights) });
    const forms = c.party.flatMap((n) => [n, n.split(' ')[0].slice(0, /[一-鿿]/.test(n) ? 2 : 99)]).filter((n) => n !== 'Project');
    console.log(`\n## ${c.id} · still public: ${JSON.stringify(forms.filter((n) => (pub + msg).includes(n)))} · sealed although open: ${JSON.stringify(R.blocks.flatMap((b) => b.seals).map((s) => s.plaintext).filter((t) => c.open.some((o) => t.includes(o))))}\n${pub}\n--- group message\n${msg}`);
  }));
  console.log(`this run $${cost.usd.toFixed(4)} in ${cost.calls} calls; all runs $${cost.save().toFixed(4)}`);
}
