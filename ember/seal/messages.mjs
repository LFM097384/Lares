// Ember Seal · the messages people really send: one for the group chat, one as a mail, one for each person (isomorphic, pure).
//
//   digestOf(blocks, highlights)  → {points:[text], decisions:[text], todos:[{text, owners:[{label, name}]}]}
//     blocks: buildReview(…).blocks of the PUBLISHED version. Only its public words are used; what is sealed becomes ▇▇.
//     and topics:[{topic, points:[text]}], all of the public text, for messages without a link
//   Without `url` (a hub nobody else can reach) the messages carry the public minutes themselves instead of a link.
//   groupMessage({title, date, lang, url, digest, withOwners})   short, for WeChat and Feishu. url = the public link
//   mailMessage(the same)         → {subject, body}
//   personMessage({name, title, date, lang, url, digest, label}) their own tasks first. url = their own link
// Names of owners are sealed to the room, and a group chat is not the room: they appear only with withOwners: true.
const HIDDEN = '▇▇', SEAL = /⟦[^⟧]*⟧|\[sealed\]/g;
const cjk = (s) => /[\u3400-\u9fff]/.test(s), solid = (s) => s.replace(/[\s\p{P}\p{S}]/gu, '').length;
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
// "一家客户（▇▇）的…" reads better without the brackets
export const publicWords = (s) => oneLine(String(s ?? '').replace(SEAL, HIDDEN).replace(/\s?[（(]▇▇[）)]/g, '')).replace(/(?:▇▇[\s、,，]*){2,}/g, HIDDEN);

export function digestOf(blocks, highlights = []) {
  const said = (b) => publicWords(b.text), usable = (b) => solid(said(b)) >= (cjk(b.text) ? 4 : 10), open = blocks.filter((b) => !b.remark && usable(b));
  const todos = open.filter((b) => b.kind === 'todo'), byId = new Map(open.map((b) => [b.id, b]));
  const lead = highlights.map((id) => byId.get(id)).filter((b) => b && b.kind !== 'todo'); // tasks have a list of their own
  const more = open.filter((b) => b.kind === 'decision' && !lead.includes(b));
  // a point with a hole in it is no highlight as long as there are others
  const plain = lead.length + more.length ? [] : open.filter((b) => b.kind === 'fact').slice(0, 3); // nothing was decided: what was reported
  const best = [...lead, ...more, ...plain], points = [...best.filter((b) => !said(b).includes(HIDDEN)), ...best.filter((b) => said(b).includes(HIDDEN))].slice(0, 3);
  const order = new Map(open.map((b, i) => [b, i]));
  const topics = []; for (const b of open.filter((x) => x.kind !== 'todo')) { let g = topics.find((x) => x.topic === b.topic); if (!g) topics.push(g = { topic: oneLine(b.topic), points: [] }); g.points.push(said(b)); }
  return { topics, points: points.sort((a, b) => order.get(a) - order.get(b)).map(said), decisions: open.filter((b) => b.kind === 'decision').map(said), todos: todos.map((b) => ({ text: said(b).replace(/^Action:\s*(\p{L})/u, (_, c) => c.toUpperCase()), owners: b.owners || [] })) };
}

const DUE = /(?:(?:20\d\d[-/.年])?\d{1,2}[-/.月]\d{1,2}[日号]?|(?:本|这|下)?(?:周|星期)[一二三四五六日天末]|(?:今|明|后)天|(?:本|这|下)?(?:周|月|季度|年)(?:底|末|初)?|\d{1,2}[日号]|月底|年底|春节)(?:之?前|以前|下班前|上午|下午|中午|晚上|内)*|\b(?:by|before|until|on|due(?: on)?)\s+(?:the\s+)?(?:end of (?:the )?(?:\w+)|(?:next\s+|this\s+)?(?:mon|tues|wednes|thurs|fri|satur|sun)day|tomorrow|tonight|next week|\d{1,2}(?:st|nd|rd|th)?(?: of)? (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w* \d{1,2}(?:st|nd|rd|th)?|20\d\d-\d\d-\d\d)/i;
/** The words of a deadline, as they stand in the task. */
export const dueOf = (text) => DUE.exec(String(text ?? ''))?.[0]?.trim() || '';
/** Shorten at a comma or a word; a deadline that would be cut off comes back in brackets. */
export function clip(text, max, { keepDue = true } = {}) {
  const s = oneLine(text); if (s.length <= max) return s;
  const z = cjk(s), head = s.slice(0, max), at = Math.max(...[...head.matchAll(z ? /[，。；、：]/g : /[,;:.]?\s/g)].map((m) => m.index), 0);
  const cut = `${(at > max * 0.5 ? head.slice(0, at) : head).replace(/[，。；、：,;:.\s]+$/, '')}…`, due = dueOf(s);
  return keepDue && due && !cut.includes(due) ? `${cut}${z ? `（${due}）` : ` (${due})`}` : cut;
}
const MONTHS = 'January February March April May June July August September October November December'.split(' ');
const dayOf = (date, lang) => { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(date || ''); return m ? (lang === 'zh' ? `${+m[2]}月${+m[3]}日` : `${+m[3]} ${MONTHS[+m[2] - 1]}`) : ''; };
const headOf = (title, date, lang) => { const d = dayOf(date, lang); return `${oneLine(title)}${d ? (lang === 'zh' ? `（${d}）` : ` (${d})`) : ''}`; };
const quoted = (title, date, lang) => { const d = dayOf(date, lang); return lang === 'zh' ? `《${oneLine(title)}》${d ? `（${d}）` : ''}` : `“${oneLine(title)}”${d ? ` (${d})` : ''}`; };
const T = {
  zh: { tag: '【会议纪要】', points: '要点', decided: '决定', todos: '待办', more: (n) => `另有 ${n} 项待办，见链接`, link: '公开版纪要，点开就能看：', note: '只有在场的人能看的内容不在里面。', who: (n) => `（${n.join('、')}）`, noted: '公开的内容', subject: (h, n) => `会议纪要：${h}${n ? `，${n} 项待办` : ''}`, hi: '各位好：',
    mail: (t) => `${t}的纪要整理好了。`, mailLink: '完整的公开版：', mailNote: '在场的各位会另外收到自己的链接，里面多出只给在场的人看的内容。', dear: (n) => (n ? `${n}，你好：` : '你好：'), mine: (t) => `${t}里有你的 `, mineN: (n) => `${n} 项待办：`, ready: (t) => `${t}的纪要写好了。`, own: '完整的纪要在这里，这条链接只给你一个人，点开就能看，不用注册：', keep: '请不要转发，也不要贴到群里：谁拿到这条链接，谁看到的就是你的那一份。' },
  en: { tag: 'Minutes: ', points: 'Key points', decided: 'Decisions', todos: 'To-dos', more: (n) => `${n} more in the full minutes`, link: 'Public minutes, no account needed:', note: 'What was meant only for the people present is not in there.', who: (n) => ` (${n.join(', ')})`, noted: 'Public points', subject: (h, n) => `Minutes: ${h}${n ? `, ${n} to-do${n > 1 ? 's' : ''}` : ''}`, hi: 'Hello everyone,',
    mail: (t) => `The minutes of ${t} are ready.`, mailLink: 'Full public version:', mailNote: 'If you were in the meeting, you will get a link of your own, which also shows what was meant only for the people present.', dear: (n) => (n ? `Hi ${n},` : 'Hi,'), mine: (t) => `From ${t}, you have `, mineN: (n) => `${n} to-do${n > 1 ? 's' : ''}:`, ready: (t) => `The minutes of ${t} are ready.`, own: 'The full minutes are here. This link is for you alone and opens without an account:', keep: 'Please do not forward it or post it in a group. Anyone who has this link sees your copy.' },
};
const of = (lang) => T[lang === 'zh' ? 'zh' : 'en'];
const owners = (t, x, on) => (on && x.owners.length ? t.who(x.owners.map((o) => oneLine(o.name))) : '');

export const GROUP_TODOS = 5;
/** The public points under their topics; `skip` = already said above. */
const inFull = (digest, skip = []) => (digest?.topics || []).map((g) => [g.topic, g.points.filter((p) => !skip.includes(p))]).filter(([, l]) => l.length).flatMap(([topic, l]) => ['', topic, ...l.map((p) => `· ${p}`)]);
export function groupMessage({ title, date, lang, url, digest, withOwners = false }) {
  const t = of(lang), max = !url ? Infinity : lang === 'zh' ? 48 : 110, list = digest.todos.slice(0, !url ? Infinity : digest.todos.length === GROUP_TODOS + 1 ? GROUP_TODOS + 1 : GROUP_TODOS), rest = digest.todos.length - list.length, out = [`${t.tag}${headOf(title, date, lang)}`];
  if (digest.points.length) out.push('', t.points, ...digest.points.slice(0, 3).map((p) => `· ${clip(p, max, { keepDue: false })}`));
  if (list.length) out.push('', t.todos, ...list.map((x, i) => `${i + 1}. ${clip(x.text, max)}${owners(t, x, withOwners)}`), ...(rest ? [t.more(rest)] : []));
  if (url) out.push('', t.link, url, t.note); else out.push(...inFull(digest, digest.points.slice(0, 3)));
  return out.join('\n');
}
export function mailMessage({ title, date, lang, url, digest, withOwners = false }) {
  const t = of(lang), head = headOf(title, date, lang), out = [t.hi, '', t.mail(quoted(title, date, lang))], dec = digest.decisions.length ? digest.decisions : digest.points;
  if (dec.length) out.push('', digest.decisions.length ? t.decided : t.points, ...dec.map((p) => `- ${p}`));
  if (digest.todos.length) out.push('', t.todos, ...digest.todos.map((x, i) => `${i + 1}. ${x.text}${owners(t, x, withOwners)}`));
  if (url) out.push('', `${t.mailLink} ${url}`, t.mailNote); else out.push(...inFull(digest, dec));
  return { subject: oneLine(t.subject(head, digest.todos.length)).slice(0, 180), body: out.join('\n') };
}
/** label: the person's name in the meeting (null: did not speak). Sealed words stay ▇▇ here too: this goes through a chat app. */
export function personMessage({ name = '', title, date, lang, url, digest = null, label = null }) {
  const t = of(lang), head = quoted(title, date, lang), mine = (digest?.todos || []).filter((x) => label != null && x.owners.some((o) => o.label === label));
  const top = mine.length ? [`${t.mine(head)}${t.mineN(mine.length)}`, ...mine.map((x, i) => `${i + 1}. ${clip(x.text, lang === 'zh' ? 80 : 180)}`), ''] : [t.ready(head)];
  if (!url) { const full = inFull(digest); return [t.dear(oneLine(name)), ...top.filter((x) => x), ...(full.length ? ['', t.noted, ...full.slice(1)] : [])].join('\n'); }
  return [t.dear(oneLine(name)), ...top, t.own, url, t.keep].join('\n');
}
