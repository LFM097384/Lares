// Ember Seal · transcript text format: one utterance per line, `Name: text` (also `Name：text`). Isomorphic.
// Lines without a speaker prefix continue the previous utterance; blank lines and `#` comments are ignored.
export function parseTranscript(text) {
  const out = [];
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^([^:：]{1,40})[:：]\s*(.+)$/);
    if (m && !/^https?$/i.test(m[1])) out.push({ speaker: m[1].trim(), text: m[2].trim() });
    else if (out.length) out[out.length - 1].text += ' ' + line;
  }
  return out;
}
