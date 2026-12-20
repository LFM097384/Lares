// Node only. Loads the DeepSeek LLM from the untracked .data/ember-hub/deepseek.env (never prints the key).
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { createDeepSeekLLM } from '../core/gate/llm.mjs';

export const ENV_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '.data', 'ember-hub', 'deepseek.env');

export function readDeepSeekEnv(file = ENV_FILE) {
  if (!existsSync(file)) return null;
  const env = {};
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  if (!env.LARES_AI_LLM_KEY) return null;
  return { key: env.LARES_AI_LLM_KEY, baseUrl: env.LARES_AI_LLM_BASE_URL || 'https://api.deepseek.com', model: env.LARES_AI_LLM_MODEL || 'deepseek-flash' };
}

/** DeepSeek only. Returns null when the env file is absent. */
export function deepseekFromEnv(opts = {}) {
  const e = readDeepSeekEnv(opts.file);
  if (!e) return null;
  return { llm: createDeepSeekLLM({ key: e.key, baseUrl: e.baseUrl, model: e.model, retries: 2, timeoutMs: 120_000 }), model: e.model };
}
