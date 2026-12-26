// 进度条的每一步,对应管道里真实的提示词开头(server/app.mjs 的 stageOf 靠它们认步骤)。提示词改了,这里会先红。
export const STAGE_PROMPTS = [
  ['ember/seal/minutes.mjs', 'You write the minutes of a meeting', 'write'],
  ['ember/seal/minutes.mjs', 'You check that the minutes of a meeting are complete', 'check'],
  ['ember/seal/minutes.mjs', 'You are the strictest reader of the minutes', 'check'],
  ['ember/seal/minutes.mjs', 'You get the numbered transcript LINES of a meeting', 'check'],
  ['ember/core/gate/l4.mjs', 'You are a red-team re-identification analyst', 'privacy'],
  ['ember/seal/from-transcript.mjs', 'You prepare sealed meeting minutes', 'privacy'],
  ['ember/seal/from-transcript.mjs', 'You audit meeting minutes', 'recheck'],
  ['ember/seal/from-minutes.mjs', 'You prepare minutes that another AI wrote', 'privacy'],
  ['ember/seal/from-minutes.mjs', 'You are the last reader before minutes', 'recheck'],
];
