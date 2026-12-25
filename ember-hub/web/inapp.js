// Ember Hub · is this page inside a chat app? Those browsers cut links, forget storage and often cannot save files.
import { h } from './dom.js';
import { t } from './i18n.js';
import './reach-strings.js';

const APPS = [['wecom', /wxwork/i], ['wechat', /MicroMessenger/i], ['dingtalk', /DingTalk/i], ['feishu', /\b(?:Lark|Feishu)\b/i], ['qq', /\bQQ\/\d/], ['weibo', /Weibo/i], ['app', /;\s*wv\)|\b(?:FBAN|FBAV|Instagram|LinkedInApp|Line)\b/]];
/** → 'wechat' | 'wecom' | 'dingtalk' | 'feishu' | 'qq' | 'weibo' | 'app' (some other app) | null (an ordinary browser, or one that hides it) */
export function inApp(ua = navigator.userAgent) {
  const hit = APPS.find(([, re]) => re.test(ua));
  if (hit) return hit[0];
  return /iPhone|iPad|iPod/.test(ua) && /AppleWebKit/.test(ua) && !/Safari\//.test(ua) ? 'app' : null; // Safari and its siblings always say so
}
export const appName = (app = inApp()) => (app ? t(`ia.${app}`) : '');
/** What to do, for this app. */
export const howToLeave = (app = inApp()) => h('ol', { class: 'ia-steps' }, h('li', {}, t('ia.step1')), h('li', {}, t(app === 'app' ? 'ia.step2app' : 'ia.step2', { app: appName(app) })), h('li', {}, t('ia.step3')));

/** Beside a copy that opened: how to keep it, before the app forgets it. copyLink() copies the full link, key included. */
export function inAppNote(copyLink) {
  const app = inApp();
  return app && h('section', { class: 'v-save', id: 'in-app' }, h('h2', { class: 'label' }, t('ia.t', { app: appName(app) })), h('p', { class: 'small' }, t('ia.what')), howToLeave(app),
    copyLink ? h('button', { class: 'btn', type: 'button', id: 'ia-copy', onclick: copyLink }, t('v.copyFull')) : null);
}
