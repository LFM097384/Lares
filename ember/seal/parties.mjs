// Ember Seal · outside organisations that are a party: customers, suppliers, partners, bidders, deals. One rule for minutes
// written from a transcript (from-transcript.mjs) and for minutes another AI wrote (from-minutes.mjs).
//
//   findParties(ask, texts)        → Promise<[{name, role}]>   the model reads, code checks: a name must stand in `texts`
//   partiesByRule(text)            → [name]                    without a model: "拜访安泰医院", "the client, Whitcombe"
//   partySpans(text, parties)      → [{name, role}]            which of them a sentence names, longest first
//   roleWord(text, at, end, role, lang) → '一家客户' | null    what an outsider can read in front of the seal
//
// Names of parties are sealed to the room by default; the organiser opens one with a click. Products and tools people use and
// public bodies stay readable, whatever the model says.
const cjk = (s) => /[\u3400-\u9fff]/.test(s), esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const TOOLS = new Set('飞书 飞书妙记 钉钉 微信 企业微信 腾讯会议 腾讯文档 石墨 语雀 支付宝 微博 抖音 小红书 知乎 百度 谷歌 高德 元宝 豆包 通义 文心一言 讯飞听见 deepseek zoom teams microsoft teams microsoft office word excel powerpoint outlook sharepoint onedrive google google meet google docs google drive gmail slack notion trello jira confluence asana github gitlab figma miro canva chatgpt openai claude copilot gemini kimi qwen wechat lark dingtalk whatsapp youtube linkedin twitter x facebook instagram tiktok windows linux android ios macos chrome wikipedia latex overleaf python matlab ember'.split(' ').concat(['microsoft teams', 'google meet', 'google docs', 'google drive', 'microsoft office']));
const PUBLIC_BODY = /^(?:.{0,6}(?:教育部|卫健委|发改委|工信部|财政部|公安部|商务部|科技部)|.{1,8}(?:局|政府|委员会|法院|检察院|派出所|街道办|街道办事处|居委会|村委会|消防队|海关))$|\b(?:ministry|council|parliament|government|commission|police|fire (?:service|brigade)|court|embassy|tax office|city hall|town hall|department of)\b/i;
const GENERIC = /^(?:客户|供应商|合作方|甲方|乙方|对方|公司|厂家|房东|物业|银行|医院|学校|投资人|投资方|the (?:client|customer|supplier|vendor|partner|landlord|bank|contractor|competitor|agency)|(?:分|子|总|本|我们|贵|该|其他|别的|这|那|两|几|各|外包|快递|第三方|搬家|母|兄弟|上市|物业|广告|一家|某|哪|大|小)(?:家)?公司)$/i;
export const isOpenName = (n) => TOOLS.has(String(n).toLowerCase()) || PUBLIC_BODY.test(n);

export const PARTIES = `The minutes of this meeting may be read by people outside. Find the outside organisations that are a PARTY to the business of the group: the group (or its employer) sells to them, buys from them, rents from them, is paid by them, works with them, negotiates or quarrels with them, or they bid for or decide about the work of the group. Also the names of deals and of confidential projects that stand for such an organisation.
For each: "n": every form of its name in the LINES, exactly as written there, also short forms (["宏远物流", "宏远"]); "role": "customer", "supplier" (also landlord, contractor, agency, bank), "partner" (also sponsor, investor, funder), "candidate" (a firm that bids for work of the group, or that the group thinks of hiring), or "deal".
NOT: the group itself, its own employer, departments, branches, teams, products and projects; products, software and services people simply use (飞书, DeepSeek, Excel); public bodies and agencies (教育部, a ministry, a city council, a court, NIST); universities and research institutes; places; books, journals, conferences, standards and data sets; brands and firms that are only talked about, as an example, in the news or for comparison; people; an organisation without a name of its own ("the client", 客户, 宁波的客户, 那家供应商).
Most meetings have none or one or two. Output only JSON: {"parties":[{"n":["..."],"role":"customer"}]}`;
const ROLES = new Set(['customer', 'supplier', 'partner', 'candidate', 'deal']);

const RULE = [/(?:拜访|走访|客户|供应商|合作方|甲方|乙方|对|与|和|跟|同|给|向|找)(?:了)?([\u4e00-\u9fff]{2,4}?(?:医院|集团|科技|物流|银行|公司|股份|药业|地产))/g,
  /\b(?:client|customer|supplier|vendor|contractor|sponsor|landlord|partner)s?(?:,| is| was| called| named)? ((?:\p{Lu}[\p{L}\d&'’-]+)(?: \p{Lu}[\p{L}\d&'’-]+){0,2})(?![\p{L}])/gu];
export const partiesByRule = (text) => [...new Set(RULE.flatMap((re) => [...String(text).matchAll(re)].map((m) => m[1])).filter((n) => !GENERIC.test(n) && !/分公司$/.test(n) && !/^(?:这|那|我|你|他|各|其他|别的|一家|某)/.test(n) && !isOpenName(n)))];

export async function findParties(ask, texts) {
  const said = texts.join('\n'), out = [], data = await ask(PARTIES);
  if (!Array.isArray(data?.parties)) throw new Error('no list of parties');
  for (const [org, r] of data.parties.entries()) {
    const role = ROLES.has(r?.role) ? r.role : 'partner', forms = (Array.isArray(r?.n) ? r.n : [r?.n]).map((n) => String(n ?? '').replace(/['’]s$/, '').trim());
    if (forms.some(isOpenName)) continue; // one of its names is a tool or a public body
    for (const name of forms) if (name.length >= 2 && name.length <= 40 && !/[[\]⟦⟧]/.test(name) && (cjk(name) || /^[\p{Lu}\d]/u.test(name)) && !GENERIC.test(name) && !(cjk(name) && /的|客户|供应商|合作方|(?:这|那|一)家/.test(name)) && said.includes(name) && !out.some((x) => x.name === name)) out.push({ name, role, org });
  }
  return out;
}
const reOf = (n) => new RegExp(cjk(n) ? esc(n) : `(?<![\\p{L}\\p{N}])${esc(n)}(?![\\p{L}\\p{N}])`, 'u');
export function partySpans(text, parties) {
  let rest = String(text); const out = [];
  for (const p of [...parties].sort((a, b) => b.name.length - a.name.length)) if (reOf(p.name).test(rest)) { out.push(p); rest = rest.split(p.name).join('\u0000'); }
  return out;
}
const WORD = { zh: { customer: ['家', '客户'], supplier: ['家', '供应商'], partner: ['家', '合作方'], candidate: ['家', '候选公司'], deal: ['个', '项目'] }, en: { customer: 'customer', supplier: 'supplier', partner: 'partner', candidate: 'candidate firm', deal: 'deal' } };
/** The same without a name, for a heading: "宏远物流的导出功能" → "一家客户的导出功能", "Acme packaging" → "Customer packaging". */
export const inHeading = (role, lang) => { const w = WORD[lang === 'zh' ? 'zh' : 'en'][role] || WORD[lang === 'zh' ? 'zh' : 'en'].partner; return lang === 'zh' ? `一${w[0]}${w[1]}` : w[0].toUpperCase() + w.slice(1); };
const SAID_ZH = /(?:客户|供应商|合作方|甲方|乙方|房东|厂家|公司|赞助商|投资方|投资人|家|位|项目|承包商)[（(“「]?$/, SAID_EN = /\b(?:customer|client|supplier|vendor|partner|contractor|sponsor|landlord|firm|company|agency|bank|investor|deal)s?,?\s*[(“"]?$/i;
/**
 * "宏远物流催了两次" → 一家客户; null where the sentence says it already, or where the words would not fit.
 * which: 'first' | 'same' (this organisation was named before in the sentence) | 'other' (another one with this role was)
 */
export function roleWord(text, at, end, role, lang, which = 'first') {
  const before = text.slice(0, at), after = text.slice(end);
  if (lang === 'zh') { const [n, w] = WORD.zh[role] || WORD.zh.partner; return SAID_ZH.test(before) || /^(?:是|这家|那家|等)/.test(after) ? null : `${{ first: '一', same: '这', other: '另一' }[which]}${n}${w}`; }
  // "the Acme contract", "our Acme people", "Acme packaging": the name is an adjective there
  if (SAID_EN.test(before) || /\b(?:the|a|an|our|their|its|this|that|new|old|first|second)\s+$/i.test(before) || !/^(?:['’]s\b|[,.;:!?)]|$|\s+(?:\p{Ll}+ed|is|are|was|were|has|have|had|will|would|can|may|might|must|wants?|asks?|needs?|says?|said|offers?|pays?|paid|sends?|sent|to|by|for|on|in|at|about|with|and|or|before|after|until|because|that|this|next|today|tomorrow|approves|agrees|accepts|confirms|signs)\b)/u.test(after)) return null;
  const w = `${{ first: 'one', same: 'this', other: 'another' }[which]} ${WORD.en[role] || WORD.en.partner}`; return /(?:^|[.!?:]\s+)$/.test(before) ? w[0].toUpperCase() + w.slice(1) : w;
}
