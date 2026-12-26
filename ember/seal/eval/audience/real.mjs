// Real-model runs for the audience and minutes evaluations. Usage is added up in <repo>/.tmp-win/use-cost.json (USD, peak prices).
//   node ember/seal/eval/audience/real.mjs [id …]      EMBER_EVAL_ENV = path of the env file (never printed)
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { loadDeepSeekEnv, makeLLM } from '../../../../ember-hub/server/llm.mjs';
import { SPLITS, HELD } from './cases.mjs';
import { judge, traces } from './check.mjs';
import { parseTranscriptFile } from '../../transcript.mjs';
import { suggestSplits } from '../../from-transcript.mjs';

export function realLLM(env = process.env.EMBER_EVAL_ENV, ledger = process.env.EMBER_EVAL_LEDGER) {
  const cfg = loadDeepSeekEnv(env), llm = makeLLM({ cfg }); if (llm.mode !== 'deepseek') throw new Error('no DeepSeek key: set EMBER_EVAL_ENV');
  const chat = llm.gate.chat, cost = { usd: 0, calls: 0 };
  llm.gate.chat = async (m, o) => { const r = await chat(m, o), u = r.usage || {}, hit = u.prompt_cache_hit_tokens || 0; cost.usd += (hit * 0.006 + ((u.prompt_tokens || 0) - hit) * 0.3 + (u.completion_tokens || 0) * 1.2) / 1e6; cost.calls++; return r; };
  cost.save = () => { if (!ledger) return cost.usd; const all = existsSync(ledger) ? JSON.parse(readFileSync(ledger, 'utf8')) : { usd: 0, calls: 0 }; all.usd += cost.usd; all.calls += cost.calls; writeFileSync(ledger, JSON.stringify(all)); return all.usd; };
  return { llm, cost };
}
if (process.argv[1]?.replace(/\\/g, '/').endsWith('audience/real.mjs')) {
  const { llm, cost } = realLLM(), want = process.argv.slice(2);
  await Promise.all([...SPLITS, ...HELD].filter((c) => !want.length || want.includes(c.id)).map(async (c) => {
    const lines = parseTranscriptFile(c.text).lines, r = await suggestSplits({ lines, llm: llm.gate }), j = judge(c, r.sentences, r.cuts), t = r.cuts.length ? traces(c, r.sentences, r.cuts, r.mentions) : null;
    console.log(`${c.id} [${r.by}] missed ${j.misses}, false alarms ${j.falseAlarms}`, j.notes, t ? { traces: t.traces, lost: t.lost, leftOut: r.mentions.map((i) => r.sentences[i].text) } : '');
  }));
  console.log(`this run $${cost.usd.toFixed(4)} in ${cost.calls} calls; all runs $${cost.save().toFixed(4)}`);
}
