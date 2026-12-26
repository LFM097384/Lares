// Ember Seal · deterministic backstop for room-only material (isomorphic, no imports).
// In a 4–6 person group, a personal reason, a health matter, money tied to a person or an unpublished number narrows
// down WHO even without a name. These cues force the clause that carries them into a room-only seal, whatever the LLM did.

// personal / family / health / legal-status / pay cues (en + zh)
export const PERSONAL_CUES = [
  /\b(?:medical|medic(?:ation|ine)|surger(?:y|ies)|surgical|(?:an|his|her|my|their) operation\b|hospitali[sz]\w*|hospital(?!s\b|\s+(?:groups?|chains?|contracts?|customers?|clients?|deal|systems?|sector)\b)|clinic|illness|ill(?![\w-])|sick(?:ness)?|(?<!\b(?:ministry|department|institute|board|minister) of )health(?! (?:ministry|department|authorit|service|office))|diagnos\w*|cancer|chemo\w*|therap(?:y|ist)|mental (?:health|illness)|anxiety|depress\w*|burn-?out|injur\w*|pregnan\w*|maternity|paternity|parental leave|childcare|funeral|bereave\w*|passed away|died|grief|divorce\w*|separat(?:ed|ion) from (?:my|his|her|their) (?:wife|husband|partner)|wedding|honeymoon|disabilit\w*)\b/i,
  /\b(?:family (?:matter|emergency|reasons?|issue|member)s?|personal (?:matter|reasons?|issue)s?|(?:my|his|her|their|your|a) (?:dad|mum|mom|father|mother|parents?|wife|husband|partner|son|daughter|kids?|child(?:ren)?|brother|sister)(?:'s)?)\b/i,
  /\b(?:salar(?:y|ies)|pay (?:rise|raise|cut|grade)|his pay|her pay|bonus|stipend|visa|immigration|work permit|residence permit|green card)\b/i,
  /(?:手术|住院|医院|看病|生病|病假|病情|病了|疾病|癌|化疗|抑郁|焦虑|怀孕|产假|陪产|(?<!教)育儿|葬礼|去世|离婚|婚礼|签证|居留|工资|薪水|薪资|奖金|家里的事|家事|私事|(?:我|他|她|你)(?:爸|妈|父亲|母亲|爸爸|妈妈|老婆|老公|孩子|儿子|女儿))/,
];
// lines that mark what follows as confidential
export const CONFIDENTIAL_CUES = /\b(?:unpublished|not (?:yet )?published|confidential|keep (?:it|this|that) (?:inside|within|in) the (?:group|lab|team|room)|inside the (?:group|lab) for now|(?:don't|do not|not) (?:circulate|share)|embargo\w*|off the record|(?:does not|doesn['’]t|must not|mustn['’]t|should not|shouldn['’]t) leave (?:this|the) (?:call|room|group|team|meeting)|(?:strictly|just) between us)\b|未发表|没发表|还没发表|保密|只在组里|不要外传|不要往组外|别外传|不要对外|别对外|别往外说|别说出去/i;
// "this number": only the figure is secret, what is said about it is not. Otherwise the whole statement is.
const FIGURE_ONLY = /\b(?:this|that|the|these|those) (?:exact )?(?:numbers?|figures?|percentages?|scores?)\b|(?:这个|那个|这些|具体)?(?:数字|数据|数值|比例)(?:先|暂时)?(?:不要|别|不能|请)/i;
/** Lines in which somebody asks for confidentiality: Map(line index → 'figure' | 'all'). */
export function confidentialLines(lines) {
  const out = new Map();
  lines.forEach((l, i) => { if (CONFIDENTIAL_CUES.test(l.text)) out.set(i, FIGURE_ONLY.test(l.text) ? 'figure' : 'all'); });
  return out;
}
// matters that are usually not for outsiders; they are sealed only when somebody asked for confidentiality about them
export const SECRET_TOPICS = [
  /\b(?:investors?|fund-?raising|funding round|term sheet|runway|valuation|seed round|series [a-d]\b|(?:the|this|our) round clos(?:es|ed)|clos(?:e|es|ing) the round)\b|融资|投资人|投资方|估值/i,
  /\b(?:lay-?offs?|laid off|redundanc(?:y|ies)|dismiss(?:al|ed)|fired|short(?:er)? working (?:hours|days))\b|裁员|辞退|解雇/i,
  /\b(?:acquisition|acquire[sd]?|merger|takeover)\b|收购|并购/i,
  /\b(?:lawsuit|litigation|legal action|sue[sd]?)\b|起诉|诉讼|官司/i,
];
/** The topics that a request for confidentiality covers (its own line and the same speaker's neighbouring lines). */
export function secretTopics(lines, cues = confidentialLines(lines)) {
  const said = [...cues].filter(([, k]) => k === 'all').flatMap(([i]) => [i - 1, i, i + 1].filter((j) => lines[j] && lines[j].speaker === lines[i].speaker).map((j) => lines[j].text)).join('\n');
  return SECRET_TOPICS.filter((re) => re.test(said));
}

const NUM_RE = /\d[\d,]*(?:\.\d+)?/g;
const ZH_NUM_RE = /百分之[零〇一二两三四五六七八九十百点]+|[零〇一二两三四五六七八九十]+点[零〇一二三四五六七八九]+/g;
// spelled-out figures with a unit ("twelve and a half points", "eighty percent"): a derived gain is as unpublished as the result
const W = '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)';
const EN_WORD_FIG_RE = new RegExp(`\\b${W}(?:[\\s-]+(?:and\\s+)?(?:a\\s+half|${W}))*\\s+(?:percentage\\s+points?|points?|percent|per\\s+cent)\\b`, 'gi');
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const hasPersonalCue = (s) => PERSONAL_CUES.some((re) => re.test(String(s ?? '')));
/** hasPersonalCue for one meeting: where hospitals or clinics are customers, partners or sites, the word alone is no health matter ("in hospital" still is). */
export function personalCueIn(lines) {
  const said = (lines || []).map((l) => l.text).join('\n');
  if (!/\b(?:hospitals|clinics|(?:hospital|clinic) (?:groups?|chains?|contracts?|customers?|managers?|hours|opening))\b/i.test(said)) return hasPersonalCue;
  return (s) => hasPersonalCue(String(s ?? '').replace(/(?<!\b(?:in|into|to|from|at)\s(?:the\s|a\s)?)\b(?:hospital|clinic)\b/gi, 'site'));
}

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

// a sentence cannot stop at one of these: what follows is sealed, so the clause in front of it has to go as well
const DANGLING = /(?:\b(?:of|to|for|because|since|due|that|the|a|an|his|her|their|and|or|but|with|without|by|in|on|at|from|into|is|are|was|were|be|been|being|has|have|had|will|would|not|no|than|if|unless|when|while|after|before|about|as|which|who)|因为|由于|导致|造成|认为|觉得|不同意|同意|但|但是|和|与|跟|及|是|在|对|把|被|将|让|给|从|向|的|不|没|没有|并|或|如果|为了|等)\s*$/i;
/**
 * Where to cut. Figures and names are replaced where they stand ("the rate fell to ▇"); any other span grows to its whole
 * clause, and when that leaves half a sentence, to the whole sentence. → {spans:[exact substrings]} or {whole:true}.
 */
export function readableSeals(text, points = [], phrases = []) {
  const s = String(text ?? ''), cjk = /[\u3400-\u9fff]/.test(s), out = [];
  const ends = [0, ...[...s.matchAll(cjk ? /[。！？!?；;]+/g : /[.!?;]+(?=\s)/g)].map((m) => m.index + m[0].length), s.length];
  const cuts = [...s.matchAll(cjk ? /[，,：:（）()]|(?=因为|由于)/g : /[,:()—–]|\s(?=(?:because|since|due to|owing to|as a result of|after|following|while)\b)|\s(?=for (?:a|an|his|her|their|my|your|our)\b)/g)].map((m) => [m.index, m.index + m[0].length]);
  for (const p of phrases) {
    const at = s.indexOf(p);
    if (at < 0) continue;
    const a0 = Math.max(...ends.filter((e) => e <= at)), z0 = Math.min(...ends.filter((e) => e >= at + p.length));
    let a = Math.max(a0, ...cuts.filter(([, e]) => e <= at).map(([, e]) => e));
    const z = Math.min(z0, ...cuts.filter(([b]) => b >= at + p.length).map(([b]) => b));
    if (a > a0 && DANGLING.test(s.slice(a0, a).replace(/[\s，,：:（）()—–]+$/, ''))) a = a0;
    const sentence = a === a0 || !s.slice(a0, a).trim();
    if (sentence && !s.slice(0, a0).trim() && !s.slice(z0).trim()) return { whole: true, spans: [] };
    const span = s.slice(sentence ? a0 : a, sentence ? z0 : z).trim().replace(sentence ? /^$/ : /[.。!?！？；;]+$/, '');
    if (span) out.push(span);
  }
  return { whole: false, spans: [...new Set([...out, ...points.filter((p) => s.includes(p) && !out.some((x) => x.includes(p)))])] };
}

/** Clauses of `text` that carry a personal cue (exact substrings, trimmed). */
export function personalSpans(text) {
  const s = String(text ?? '');
  const cjk = /[\u3400-\u9fff]/.test(s);
  const parts = s.split(cjk ? CLAUSE_ZH : CLAUSE_EN).map((x) => x.trim().replace(/[.。!?！？]+$/, '')).filter(Boolean);
  return [...new Set(parts.filter((p) => hasPersonalCue(p) && s.includes(p)))];
}
