// Ember Hub · 火漆记号。一份 SVG 图形,到处用 <use> 引用;颜色全部走 CSS 变量,所以深浅色和打印都不用另画。
//   三种记号靠「形状」就能分清,不靠颜色:
//     封着      = 一整枚火漆(实心圆,中间压着火苗),两边各一小段线
//     对你打开了 = 裂成两半的空心火漆 + 文字下的点线
//     你说的    = 页边的双竖线 + 文字
const NS = 'http://www.w3.org/2000/svg';
const BLOB = 'M35.4 4C39.5 4.1 44.6 4.8 47.9 7.1C51.3 9.3 53.3 13.9 55.3 17.6C57.4 21.3 59.4 24.9 60.2 29C61.1 33.1 61.8 38.3 60.4 42.2C59.1 46.1 55.3 49.8 52.1 52.4C48.8 55 44.7 56.4 40.8 57.7C36.9 59.1 32.7 60.5 28.6 60.4C24.4 60.3 19.3 59.5 15.9 57.2C12.5 54.9 10 50.4 8.2 46.7C6.3 43 5.5 39 4.8 34.8C4.2 30.7 3.2 26 4.3 22.1C5.5 18.2 8.6 14.1 11.8 11.5C14.9 8.9 19.3 7.6 23.2 6.4C27.2 5.1 31.3 3.9 35.4 4Z';
const FLAME = 'M34.5 14.5C35.4 21 44.5 25.4 44.5 35.6A12.4 12.4 0 0 1 19.7 35.6C19.7 30.2 22.6 27.6 25 23.4C26.6 26.4 27.6 28 29.4 29.2C30.4 24.4 31 19.6 34.5 14.5Z';
const SPRITE = `<svg xmlns="${NS}" width="0" height="0" aria-hidden="true" focusable="false" id="eh-sprite"><defs>
<symbol id="eh-seal" viewBox="0 0 64 64"><path d="${BLOB}" fill="var(--wax)"/><circle cx="32.4" cy="32" r="21.6" fill="var(--wax-well)"/><path d="M13.6 25.4A20.2 20.2 0 0 1 38.6 12.8" fill="none" stroke="var(--wax-lit)" stroke-width="2.4" stroke-linecap="round" opacity=".55"/><path d="${FLAME}" fill="var(--wax-lit)"/></symbol>
<symbol id="eh-stamp" viewBox="0 0 64 64"><path d="${BLOB}" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="32.4" cy="32" r="21.6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="${FLAME}" fill="currentColor"/></symbol>
<symbol id="eh-open" viewBox="0 0 64 64"><path d="M25 7C12 9.5 4.5 20 4.5 32.4C4.5 45 12 55.6 23.5 58L28 45L19.5 33.5L27 21Z" fill="none" stroke="currentColor" stroke-width="5.4" stroke-linejoin="round"/><path d="M41 6C53 9 60 20 59.5 32.6C59 45.4 51 55.6 39 57.6L43.6 45L35 33.5L43 21Z" fill="none" stroke="currentColor" stroke-width="5.4" stroke-linejoin="round"/></symbol>
<clipPath id="eh-cl"><path d="M-4 -4H34L29 15L37 25L27 36L35 47L30 68H-4Z"/></clipPath>
<clipPath id="eh-cr"><path d="M68 -4H34L29 15L37 25L27 36L35 47L30 68H68Z"/></clipPath>
</defs></svg>`;
export function mountSprite() {
  if (document.getElementById('eh-sprite')) return;
  document.body.insertAdjacentHTML('afterbegin', SPRITE);
  document.getElementById('eh-sprite').style.position = 'absolute';
  document.getElementById('view')?.setAttribute('tabindex', '-1'); // 「跳到正文」要能把焦点放进来
}
function svg(cls, inner) {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 64 64'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('focusable', 'false'); s.setAttribute('class', cls);
  s.innerHTML = inner;
  return s;
}
export const sealMark = (cls = '') => svg(`wax ${cls}`, '<use href="#eh-seal"/>');
export const stampMark = (cls = '') => svg(`stamp ${cls}`, '<use href="#eh-stamp"/>');
export const openMark = () => svg('openmark', '<use href="#eh-open"/>');
/** 开封时用一次:完整的火漆沿锯齿裂成两半、分开、淡出。 */
export const crackMark = () => svg('wax crack', '<g class="cl"><g clip-path="url(#eh-cl)"><use href="#eh-seal"/></g></g><g class="cr"><g clip-path="url(#eh-cr)"><use href="#eh-seal"/></g></g>');
const LINE = {
  theme: '<path d="M32 8a24 24 0 1 0 0 48z" fill="currentColor"/><circle cx="32" cy="32" r="24" fill="none" stroke="currentColor" stroke-width="4"/>',
  check: '<path d="M14 34l12 12 24-28" fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>',
};
export const lineIcon = (name) => svg('line-icon', LINE[name]);
