// Ember Hub · 静态导出的入口(没有服务器):只有落地页。由 build-static.mjs 复制成站点里的 main.js。
// index.html 里的 <meta name="ember-hub"> 有地址时,按钮指向那个 hub;没有就改成「在自己电脑上运行」。
import { t, getLang, setLang } from './i18n.js';
import { h } from './dom.js';
import { mountSprite, sealMark, lineIcon } from './marks.js';
import { landing } from './landing.js';
import * as seal from './lib/seal/artefact.mjs';

window.emberHubRuns = true; // boot.js: the modules loaded
mountSprite();
const hub = (document.querySelector('meta[name="ember-hub"]')?.content || '').replace(/\/+$/, '');
const actions = hub ? { bring: { href: `${hub}/new` }, sample: { href: `${hub}/sample` } } : {};
function draw() {
  setLang(getLang());
  document.title = t('l.title');
  document.getElementById('skip').textContent = t('nav.skip');
  document.getElementById('top').replaceChildren(
    h('a', { class: 'brand', href: '#' }, sealMark(), h('span', {}, t('app.name')), h('small', {}, t('app.tagline'))),
    h('div', { class: 'spacer' }),
    h('div', { class: 'tools' }, hub ? h('a', { class: 'btn ghost sm', href: `${hub}/welcome` }, t('nav.signin')) : null,
      h('button', { class: 'btn ghost sm', id: 'lang', type: 'button', lang: getLang() === 'zh' ? 'en' : 'zh-CN', onclick: () => { setLang(getLang() === 'zh' ? 'en' : 'zh'); draw(); document.getElementById('lang').focus(); } }, t('nav.lang')),
      h('button', { class: 'icon-btn', type: 'button', title: t('nav.theme'), 'aria-label': t('nav.theme'), onclick: () => { const d = document.documentElement; d.dataset.theme = d.dataset.theme === 'dark' ? 'light' : 'dark'; localStorage.setItem('eh.theme', d.dataset.theme); } }, lineIcon('theme'))));
  document.getElementById('view').replaceChildren(landing({ seal, actions }));
  document.getElementById('foot').textContent = 'Ember Hub';
}
draw();
