// Ember Hub · a title suggested from the transcript, worked out in this browser. The title is public, so names and private
// matters never go into it; when nothing stands out, there is no suggestion.
const PRIVATE = /请假|医院|手术|化疗|怀孕|生病|住院|离婚|去世|工资|薪|辞退|裁员|病|家人|孩子|\b(?:surgery|hospital|sick|ill|illness|leave|pregnan\w*|divorce|salary|salaries|fired|dismiss\w*|funeral|cancer|chemo\w*|therapy|wife|husband|kids?|mother|father)\b/i;
const ZH_BREAK = /[^\u4e00-\u9fff]+|[的了是我你他她它们这那哪个就都也很在有和跟把被给要会能可以不没吗呢吧啊嗯哦呀嘛对说看想到来去上下中里还再先后又最比从让请问点些什么怎样为因所而但如果然时候大家现行好多少一两三四五六七八九十几每次出起过得着做与及或]+/;
const EN_STOP = new Set('about above after again all also always and any anybody anyone are around ask back because been before being better both but call can cannot come could day days did does doing done down each else even every everyone exactly fair few find fine first for from get gets give going gone gonna good got great had has have having hear hello help here him his how idea into its just keep kind know last later least less let lets like little long look lot made make makes many matter maybe mean means meeting might mind minutes more morning most much must need needs never new next nice nobody not nothing now off okay once one ones only other our out over own part people perhaps place please point possible probably put question quite rather ready really right said same say saying says second see send set shall she should show since some somebody someone something soon sorry still stop such sure take talk tell than thank thanks that the their them then there these they thing things think third this those though three through time times today together tomorrow too try two under until use used very want wants was way week weeks well went were what when where whether which while who whole why will with without work would write year years yeah yes yet you your'.split(' '));

const count = (lines, pieces) => { const n = new Map(); for (const l of lines) for (const p of new Set(pieces(l))) n.set(p, (n.get(p) || 0) + 1); return n; };
/** suggestTitle(lines:[{speaker,text}], {names}) → a short title or '' */
export function suggestTitle(lines, { names = [] } = {}) {
  const all = lines.map((l) => String(l.text || '')), zh = all.filter((s) => /[\u4e00-\u9fff]/.test(s)).length > all.length / 2;
  const bits = names.flatMap((n) => [n, ...n.split(/[\s·.]+/), ...(/^[\u4e00-\u9fff]{3}$/.test(n) ? [n.slice(1)] : [])]).filter((x) => x.length > 1).map((x) => x.toLowerCase());
  const bad = (s) => PRIVATE.test(s) || bits.some((b) => s.toLowerCase().includes(b) || (zh && b.includes(s)));
  // the meeting is often called by its name in the first sentences: "六月刊的选题会", "welcome to the quarterly review"
  for (const s of all.slice(0, 6)) {
    const m = zh ? /(?:^|[，。、：,；]|今天|这次|本次|咱们|我们)(?:是|开|的)?((?!今天|这次|本次|下次|上次|咱们|我们)[\u4e00-\u9fff]{1,8}(?:例|周|月|组|班|年|选题|讨论|评审|复盘|筹备|家长|座谈|圆桌|理事|董事|编辑|读书|工作|协调|启动|总结)会)(?=[，,。！!；]|$)/.exec(s)
      : /\b(?:welcome to|this is|start(?:ing)?|open(?:ing)?|begin) (?:the |our |today['’]s |this )?((?:[A-Za-z-]+ ){1,3}(?:meeting|sync|review|retro|round-?table|planning|workshop|call))\b/i.exec(s);
    const x = m?.[1].replace(/的(?=[^的]*会$)/, '').trim(); if (x && !bad(x)) return zh ? x : x[0].toUpperCase() + x.slice(1);
  }
  if (zh) {
    const grams = (s) => s.split(ZH_BREAK).flatMap((r) => { const out = []; for (let k = 2; k <= 5; k++) for (let i = 0; i + k <= r.length; i++) out.push(r.slice(i, i + k)); return out; });
    const n = count(all, grams), need = Math.max(3, Math.ceil(all.length / 60));
    let top = [...n].filter(([g, c]) => c >= need && !bad(g)).map(([g, c]) => [g, c * (g.length - 0.9)]).sort((a, b) => b[1] - a[1]);
    top = top.filter(([g]) => !top.some(([o]) => o !== g && o.includes(g) && n.get(o) >= 0.7 * n.get(g))); // 续订率, not 续订
    const pick = []; for (const [g] of top) { if (!pick.some((p) => p.includes(g) || g.includes(p) || [...g].some((c) => p.includes(c)))) pick.push(g); if (pick.length === 2) break; }
    return pick.length ? pick.join('、') : '';
  }
  const clean = (s) => s.replace(/[’]/g, "'").match(/[A-Za-z][A-Za-z'-]{2,}/g) || [], stop = (w) => EN_STOP.has(w.toLowerCase()) || /'/.test(w) || w.length < 4;
  const pairs = (s) => { const w = clean(s), out = []; for (let i = 0; i < w.length; i++) { if (!stop(w[i])) out.push(w[i].toLowerCase()); if (i && !stop(w[i]) && !stop(w[i - 1]) && s.includes(`${w[i - 1]} ${w[i]}`)) out.push(`${w[i - 1]} ${w[i]}`.toLowerCase()); } return out; };
  const n = count(all, pairs), need = Math.max(3, Math.ceil(all.length / 60));
  let top = [...n].filter(([g, c]) => c >= (g.includes(' ') ? Math.max(2, need - 1) : need) && !bad(g)).map(([g, c]) => [g, c * (g.includes(' ') ? 2.4 : 1)]).sort((a, b) => b[1] - a[1]);
  if (top.some(([g]) => g.includes(' '))) top = top.filter(([g, c]) => g.includes(' ') || (g.length > 5 && c >= need + 3));
  const pick = []; for (const [g] of top) { const stem = g.replace(/s$/, ''); if (!pick.some((p) => p.split(' ').some((w) => stem.includes(w.replace(/s$/, ''))))) pick.push(g); if (pick.length === 2) break; }
  if (!pick.length) return '';
  const s = pick.join(' and '); return s[0].toUpperCase() + s.slice(1);
}
