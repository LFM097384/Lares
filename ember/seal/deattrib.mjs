// Ember Seal · de-attribution check for the room layer (isomorphic, no imports).
// Modelled on the gate's bound-position idea, written independently: a person's name is "attributed" when it stands in
// a speaking / acting position — the subject of a speech act ("X said", "X wished …", "X agreed"), the source of one
// ("according to X", "X's view"), or a first-person stance ("X will be absent", "X thinks"). Naming a person as the
// TOPIC of a statement ("the re-annotation is owned by …", "one participant's parent") is not attribution.
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SPEECH = '(?:said|says|say|stated|noted|notes|argued|argues|suggested|suggests|proposed|proposes|agreed|agrees|disagreed|disagrees|asked|asks|wished|wishes|thanked|thanks|mentioned|mentions|raised|raises|reported|reports|confirmed|confirms|explained|explains|added|adds|replied|responded|remarked|commented|offered|volunteered|warned|reminded|objected|questioned|recommended|recommends|announced|shared|told|insisted|admitted|expressed|emphasi[sz]ed|pointed out|flagged|thinks|thought|believes|believed|feels|felt|worries|worried|prefers|preferred|wants|wanted|would rather|will be (?:absent|away|out)|is (?:absent|away)|cannot attend|can\'t attend)';
const PRE_EN = /(?:according to|as|per|said by|suggested by|proposed by|raised by|noted by|from|thanks to|thanked)\s+$/i;
const POSS_EN = /^['’]s\s+(?:view|views|position|argument|remarks?|comments?|statement|question|concerns?|point|suggestion|proposal|request|opinion|stance|words|objection|reminder)\b/i;
const ZH_SPEECH = /^(?:说|表示|提出|认为|建议|指出|同意|反对|提到|强调|提醒|祝|感谢|希望|觉得|问|回答|补充|请假|会缺席|不能参加)/;
const ZH_PRE = /(?:据|按照|根据)\s*$/;

/**
 * attributedMentions(text, names) → [{name, at}] for every occurrence of a name (full or any part ≥ 2 chars of a
 * multi-word name) in a speaking / acting position.
 */
export function attributedMentions(text, names = []) {
  const s = String(text ?? '');
  const forms = new Set();
  for (const n of names) {
    const v = String(n || '').trim();
    if (!v) continue;
    forms.add(v);
    for (const w of v.split(/\s+/)) if (w.length >= 3) forms.add(w);
  }
  const out = [];
  for (const f of [...forms].sort((a, b) => b.length - a.length)) {
    const re = /[\u3400-\u9fff]/.test(f) ? new RegExp(esc(f), 'g') : new RegExp(`(?<![\\p{L}])${esc(f)}(?![\\p{L}])`, 'gu');
    for (const m of s.matchAll(re)) {
      const before = s.slice(Math.max(0, m.index - 40), m.index), after = s.slice(m.index + m[0].length, m.index + m[0].length + 60);
      const enSpeech = new RegExp(`^(?:\\s+[A-Z][\\p{L}'’-]+)?(?:\\s+(?:also|then|later|again|strongly|briefly|just|initially|still))?\\s+${SPEECH}\\b`, 'iu');
      const hit = enSpeech.test(after) || PRE_EN.test(before) || POSS_EN.test(after) || ZH_SPEECH.test(after.trimStart()) || ZH_PRE.test(before);
      if (hit && !out.some((o) => o.at <= m.index && m.index < o.at + o.len)) out.push({ name: f, at: m.index, len: m[0].length });
    }
  }
  return out.map(({ name, at }) => ({ name, at }));
}
