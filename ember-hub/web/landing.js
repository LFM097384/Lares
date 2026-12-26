// Ember Hub · 落地页。hub 里由 app.js 载入;静态导出由 static-main.js 载入。
// 示例是真的封存文件:每次切换都用 ember/seal/artefact.mjs 在浏览器里重新验签、解密,再把同一页就地重排。
import { h } from './dom.js';
import { t, getLang } from './i18n.js';
import { renderMinutes, calm } from './minutes.js';
import { sealMark, stampMark } from './marks.js';

const at = (p) => new URL(p, import.meta.url).href;
const cache = new Map();
const load = (name) => { if (!cache.has(name)) { const p = fetch(at(`./sample/${name}`)).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }); p.catch(() => cache.delete(name)); cache.set(name, p); } return cache.get(name); };
const VIEWERS = ['outsider', 'participant', 'speaker', 'organiser'];
const fmtDate = (d) => new Date(`${d}T12:00:00`).toLocaleDateString(getLang() === 'zh' ? 'zh-CN' : 'en-GB', { year: 'numeric', month: 'long', day: 'numeric' });
let viewer = 'outsider'; // 换语言时保持选中的人

/**
 * landing({seal, actions}) → HTMLElement
 *   note:按钮下面的一句话;seal: {openArtefact}; actions: {attend, bring, sample} 各为 {href, onclick?, link?} 或 null(静态页没有 hub 时)
 */
export function landing({ seal, actions = {}, note = null }) {
  const zh = getLang() === 'zh';
  const btn = (a, cls, id, label) => (a ? h('a', { class: `btn lg ${cls}`, id, href: a.href, 'data-link': a.link ? '' : null, onclick: a.onclick }, label) : null);
  const buttons = (suffix = '', under = null) => h('div', { class: 'l-actions' },
    btn(actions.attend, 'primary', `attend${suffix}`, t('l.ctaAttend')), actions.bring ? btn(actions.bring, actions.attend ? '' : 'primary', `bring${suffix}`, t('l.cta')) : btn({ href: '#run' }, 'primary', `bring${suffix}`, t('l.ctaRun')),
    btn(actions.sample, '', `sample${suffix}`, t('l.cta2')), under);

  // ---- 示例 ----
  const status = h('p', { class: 'l-status', id: 'l-status', 'aria-live': 'polite' }, t('l.opening'));
  const who = h('p', { class: 'l-who', id: 'l-who' }, t(`l.who.${viewer}`));
  const head = h('header', { class: 'sheet-h' }, h('h2', { id: 'l-title' }, '\u00a0'), h('span', { class: 'sheet-date' }));
  const slot = h('div', { class: 'l-slot', id: 'l-slot' });
  const tabs = h('fieldset', { class: 'tabs', id: 'l-tabs' }, h('legend', {}, t('l.as')), h('div', { class: 'tabs-in' }, VIEWERS.map((k) => h('label', { class: 'tab' },
    h('input', { type: 'radio', name: 'viewer', value: k, checked: k === viewer, onchange: () => show(k, true) }), h('span', {}, t(`l.${k}`))))));
  let seq = 0, sizes = null, ro = null;
  const open = async (k) => {
    const [a, keys] = await Promise.all([load(`minutes.${zh ? 'zh' : 'en'}.ember.json`), load('PUBLIC-SAMPLE-KEYS.json')]);
    const t0 = performance.now();
    const v = await seal.openArtefact(a, keys.readers[k] || null, { signer: keys.signer });
    return { v, total: a.seals.length, ms: Math.max(1, Math.round(performance.now() - t0)) };
  };
  const render = (v, k, animate) => renderMinutes(v, { outsider: k === 'outsider', level: 3, animate, byKind: false });
  const fit = (root) => { if (sizes) root.querySelectorAll('[data-block]').forEach((b) => { b.style.minHeight = `${sizes[b.dataset.block] || 0}px`; }); };
  async function show(k, animate) {
    viewer = k;
    const my = ++seq;
    try {
      const r = await open(k);
      if (my !== seq) return;
      const next = render(r.v, k, animate);
      fit(next);
      if (animate && !calm()) next.classList.add(k === 'outsider' ? 'closing' : 'turning');
      slot.replaceChildren(next);
      who.textContent = t(`l.who.${k}`);
      slot.dataset.viewer = k;
      status.textContent = t(r.v.opened.length ? 'l.status' : 'l.statusNone', { o: r.v.opened.length, n: r.total, ms: r.ms });
      head.querySelector('h2').textContent = r.v.meta.title;
      head.querySelector('.sheet-date').textContent = fmtDate(r.v.meta.date);
      slot.setAttribute('aria-busy', 'false');
    } catch (e) { console.warn(e); if (my === seq) { status.textContent = ''; slot.replaceChildren(h('p', { class: 'banner warn' }, t('l.fail'))); } }
  }
  // 切换时版面不能跳:先把四个版本各量一次,每一条按最高的那个留好位置。量完立刻移走,页面上只剩当前这个人的版本。
  async function measure() {
    const views = [];
    for (const k of VIEWERS) views.push([k, (await open(k)).v]);
    const run = () => {
      const w = slot.clientWidth; if (!w || !slot.isConnected) return;
      const max = {};
      for (const [k, v] of views) {
        const box = h('div', { class: 'l-slot measuring', style: `width:${w}px`, 'aria-hidden': 'true' }, renderMinutes(v, { outsider: k === 'outsider', level: 3, byKind: false, id: null }));
        slot.after(box);
        box.querySelectorAll('[data-block]').forEach((b) => { max[b.dataset.block] = Math.max(max[b.dataset.block] || 0, Math.ceil(b.getBoundingClientRect().height)); });
        box.remove();
      }
      let whoH = 0; const now = who.textContent; who.style.minHeight = '';
      for (const k of VIEWERS) { who.textContent = t(`l.who.${k}`); whoH = Math.max(whoH, who.offsetHeight); }
      who.textContent = now; who.style.minHeight = `${whoH}px`;
      sizes = max; fit(slot);
    };
    await document.fonts?.ready; run();
    let last = slot.clientWidth;
    ro = new ResizeObserver(() => { if (!slot.isConnected) { ro.disconnect(); return; } if (slot.clientWidth !== last) { last = slot.clientWidth; run(); } });
    ro.observe(slot);
    slot.dataset.ready = '';
  }
  const sample = h('section', { class: 'l-sample', 'aria-labelledby': 'l-title' },
    h('div', { class: 'l-bar' }, tabs, status),
    h('article', { class: 'sheet l-sheet', lang: zh ? 'zh-CN' : 'en' }, head, who, slot),
    h('p', { class: 'l-real' }, t('l.real'), ' ',
      h('a', { href: at(`./sample/minutes.${zh ? 'zh' : 'en'}.ember.json`), download: '' }, t('l.file')), ' · ',
      h('a', { href: at('./sample/PUBLIC-SAMPLE-KEYS.json'), download: '' }, t('l.keys'))));
  queueMicrotask(() => show(viewer, false).then(measure).catch((e) => console.warn(e)));

  // ---- 说明 ----
  const item = (k, n) => h('li', {}, n ? h('span', { class: 'num', 'aria-hidden': 'true' }, n) : null, h('h3', {}, t(`l.${k}t`)), h('p', {}, t(`l.${k}`)));
  return h('div', { class: 'landing' },
    h('section', { class: 'l-hero' },
      h('h1', {}, h('span', {}, t('l.h1a')), zh ? '' : ' ', h('span', {}, t('l.h1b'))),
      h('div', { class: 'l-sub' }, h('p', { class: 'l-lead' }, t('l.lead')), buttons('', note ? h('p', { class: 'small muted', id: 'l-note', style: 'flex-basis:100%;width:0;margin:0' }, note) : null))),
    sample,
    h('section', { class: 'l-sec' }, h('h2', {}, t('l.how')), h('ol', { class: 'l-steps' }, item('how1', '1'), item('how2', '2'), item('how3', '3'))),
    h('section', { class: 'l-sec' }, h('h2', {}, t('l.for')), h('ul', { class: 'l-for' }, item('for1'), item('for2'), item('for3'))),
    h('section', { class: 'l-sec', id: 'honest' }, h('h2', {}, t('l.honest')), h('div', { class: 'l-honest' },
      h('div', {}, h('h3', {}, t('l.see')), h('ul', {}, ['l.see1', 'l.see2', 'l.see3', 'l.see4'].map((k) => h('li', {}, t(k))))),
      h('div', {}, h('h3', {}, t('l.cannot')), h('ul', {}, ['l.can0', 'l.can1', 'l.can2', 'l.can3', 'l.can4'].map((k) => h('li', {}, t(k))))))),
    actions.bring ? null : h('section', { class: 'l-sec', id: 'run' }, h('h2', {}, t('l.run')), h('div', { class: 'l-run' }, h('p', {}, t('l.runNote')), h('pre', { tabindex: '0' }, h('code', {}, 'node ember-hub/index.mjs')), h('p', {}, t('l.runAfter')))),
    actions.bring ? h('section', { class: 'l-end' }, sealMark('big'), h('h2', {}, t('l.end')), buttons('2')) : h('div', { class: 'l-end' }, stampMark('big')));
}
