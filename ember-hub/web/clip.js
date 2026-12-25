// Ember Hub · the clipboard, also where the modern one is missing or refused (older browsers, the ones inside chat apps).
import { h } from './dom.js';
import { t } from './i18n.js';
import './reach-strings.js';

/** The old way: the page answers the browser's own copy command with our two versions. */
function byCommand(text, html) {
  const put = (e) => { e.preventDefault(); e.stopPropagation(); e.clipboardData.setData('text/plain', text); if (html) e.clipboardData.setData('text/html', html); put.done = true; };
  const ta = h('textarea', { class: 'sr', readonly: true, 'aria-hidden': 'true' }), had = document.activeElement;
  ta.value = text; (document.querySelector('dialog[open]') || document.body).append(ta);
  document.addEventListener('copy', put, true);
  let ok = false;
  try { ta.focus({ preventScroll: true }); ta.select(); ta.setSelectionRange(0, text.length); ok = document.execCommand('copy'); } catch { /* not allowed */ }
  document.removeEventListener('copy', put, true); ta.remove(); had?.focus?.({ preventScroll: true });
  return ok && (put.done || !html);
}
/** Nothing worked: show the text, so that a long press can still take it. */
function byHand(text) {
  const ta = h('textarea', { class: 'input by-hand', readonly: true, 'aria-label': t('cl.handT') }); ta.value = text;
  const d = h('dialog', { class: 'id-dlg', id: 'by-hand', 'aria-label': t('cl.handT') }, h('h2', {}, t('cl.handT')), h('p', {}, t('cl.hand')), ta, h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => d.close() }, t('common.close'))));
  d.addEventListener('close', () => d.remove()); document.body.append(d); d.showModal(); ta.focus(); ta.select();
}
/** copyText(text, html?) → Promise<boolean>: rich and plain together when html is given; false when the user has to do it by hand. */
export async function copyText(text, html = null) {
  try {
    if (html) await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })]);
    else await navigator.clipboard.writeText(text);
    return true;
  } catch { /* missing, or refused */ }
  if (byCommand(text, html)) return true;
  byHand(text);
  return false;
}
