// Ember Seal · deterministic backstop for room-only material (isomorphic, no imports).
// In a 4–6 person group, a personal reason, a health matter, money tied to a person or an unpublished number narrows
// down WHO even without a name. These cues force the clause that carries them into a room-only seal, whatever the LLM did.

// personal / family / health / legal-status / pay cues (en + zh)
export const PERSONAL_CUES = [
  /\b(?:medical|medic(?:ation|ine)|surger(?:y|ies)|surgical|(?:an|his|her|my|their) operation\b|hospitali[sz]\w*|hospital|clinic|illness|ill(?![\w-])|sick(?:ness)?|health|diagnos\w*|cancer|chemo\w*|therap(?:y|ist)|mental (?:health|illness)|anxiety|depress\w*|burn-?out|injur\w*|pregnan\w*|maternity|paternity|parental leave|childcare|funeral|bereave\w*|passed away|died|grief|divorce\w*|separat(?:ed|ion) from (?:my|his|her|their) (?:wife|husband|partner)|wedding|honeymoon|disabilit\w*)\b/i,
  /\b(?:family (?:matter|emergency|reasons?|issue|member)s?|personal (?:matter|reasons?|issue)s?|(?:my|his|her|their|your|a) (?:dad|mum|mom|father|mother|parents?|wife|husband|partner|son|daughter|kids?|child(?:ren)?|brother|sister)(?:'s)?)\b/i,
  /\b(?:salar(?:y|ies)|pay (?:rise|raise|cut|grade)|his pay|her pay|bonus|stipend|visa|immigration|work permit|residence permit|green card)\b/i,
  /(?:手术|住院|医院|看病|生病|病假|病情|病了|疾病|癌|化疗|抑郁|焦虑|怀孕|产假|陪产|育儿|葬礼|去世|离婚|婚礼|签证|居留|工资|薪水|薪资|奖金|家里的事|家事|私事|(?:我|他|她|你)(?:爸|妈|父亲|母亲|爸爸|妈妈|老婆|老公|孩子|儿子|女儿))/,
];
// lines that mark what follows as confidential
export const CONFIDENTIAL_CUES = /\b(?:unpublished|not (?:yet )?published|confidential|keep (?:it|this|that) (?:inside|within|in) the (?:group|lab|team|room)|inside the (?:group|lab) for now|(?:don't|do not|not) (?:circulate|share)|embargo\w*|off the record)\b|未发表|没发表|还没发表|保密|只在组里|不要外传|不要往组外|别外传/i;

const NUM_RE = /\d[\d,]*(?:\.\d+)?/g;
const ZH_NUM_RE = /百分之[零〇一二两三四五六七八九十百点]+|[零〇一二两三四五六七八九十]+点[零〇一二三四五六七八九]+/g;
// spelled-out figures with a unit ("twelve and a half points", "eighty percent"): a derived gain is as unpublished as the result
const W = '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)';
const EN_WORD_FIG_RE = new RegExp(`\\b${W}(?:[\\s-]+(?:and\\s+)?(?:a\\s+half|${W}))*\\s+(?:percentage\\s+points?|points?|percent|per\\s+cent)\\b`, 'gi');
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const hasPersonalCue = (s) => PERSONAL_CUES.some((re) => re.test(String(s ?? '')));

/**
 * Numbers a speaker put under confidentiality: the cue line itself and the speaker's next `window` lines.
 * Returns literal strings ('71.4', '58.9', '百分之七十一点四', …); trivial integers (< 10, years) are ignored.
 */
export function confidentialFigures(lines, { window = 2 } = {}) {
  const out = new Set();
  const take = (t) => {
    for (const m of String(t).match(NUM_RE) || []) { const v = m.replace(/,$/, ''); const n = Number(v.replace(/,/g, '')); if (v.includes('.') || (n >= 10 && !(n >= 1900 && n <= 2100))) out.add(v); }
    for (const m of String(t).match(ZH_NUM_RE) || []) out.add(m);
    for (const m of String(t).match(EN_WORD_FIG_RE) || []) {
      const f = m.toLowerCase();
      out.add(f);
      out.add(f.replace(/[\s-]+and\s+a\s+half/, '')); // somebody rounds it later: "but not twelve points"
    }
  };
  lines.forEach((l, i) => {
    if (!CONFIDENTIAL_CUES.test(l.text)) return;
    take(l.text);
    let left = window;
    for (let j = i + 1; j < lines.length && left > 0; j++) if (lines[j].speaker === l.speaker) { take(lines[j].text); left--; }
  });
  return [...out];
}

/** Spans (exact substrings of `text`) a confidential figure appears in: the number with its unit. */
export function figureSpans(text, figs) {
  const s = String(text ?? ''), out = [];
  for (const f of figs) {
    const re = /^\d/.test(f)
      // separators tolerated as rewritten by earlier layers ("71.4" → "71; 4", "2,400" → "2; 400")
      ? new RegExp(`(?<![\\d.,])${f.split(/[.,]/).map(esc).join('\\s*[.,;]\\s*')}(?![\\d])(?:\\s*(?:%|percent|per cent|percentage points?|points?|pp)\\b|%)?`, 'gi')
      : new RegExp(esc(f).replace(/\s+/g, '\\s+'), 'gi');
    for (const m of s.matchAll(re)) out.push(m[0]);
  }
  return [...new Set(out)];
}

const CLAUSE_EN = /\s*(?:[,;:()—–]|\.(?=\s)|\s(?=(?:because|since|due to|owing to|as a result of|after|following|while)\b)|\s(?=for (?:a|an|his|her|their|my|your|our)\b))\s*/;
const CLAUSE_ZH = /[，,；;。：:（）()]|(?=因为|由于)/;

/** Clauses of `text` that carry a personal cue (exact substrings, trimmed). */
export function personalSpans(text) {
  const s = String(text ?? '');
  const cjk = /[\u3400-\u9fff]/.test(s);
  const parts = s.split(cjk ? CLAUSE_ZH : CLAUSE_EN).map((x) => x.trim().replace(/[.。!?！？]+$/, '')).filter(Boolean);
  return [...new Set(parts.filter((p) => hasPersonalCue(p) && s.includes(p)))];
}
