// Ember(炉灵)· 同意开关。
//
// TEMPORARY(2026-12,用户决定:「不要搞什么同意不同意,测试起来很麻烦,暂时把同意删掉」):
//   缺省 **off** —— 每个在场的真人都算已同意:语音 / 字幕都转写进账本(仍过 IngestGate 去名,查塔姆式规则不变),
//   「@炉灵 同意」仍可发,只回一句「现在不需要同意」;纪要放行缺省 k = 1(任何一位参会者批准即可)。
//   EMBER_CONSENT=on(或 createEmber policy.consent = true / EmberSession consent:true)= 恢复原来的逐人同意闸门,行为逐字节不变。
//   要撤销这个临时决定:把 DEFAULT_CONSENT 改回 true 即可。
export const DEFAULT_CONSENT = false; // TEMPORARY: flip back to true to restore consent-by-default

/// env.EMBER_CONSENT → boolean。on|1|true|yes = 开;off|0|false|no = 关;空 / 其它 = DEFAULT_CONSENT
export function consentFromEnv(env = process.env) {
  const v = String(env?.EMBER_CONSENT ?? '').trim().toLowerCase();
  if (/^(on|1|true|yes)$/.test(v)) return true;
  if (/^(off|0|false|no)$/.test(v)) return false;
  return DEFAULT_CONSENT;
}
