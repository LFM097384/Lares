// Ember Hub · 各个页面共用的东西:状态、请求、提示、下载、钥匙和登录。
import { t, getLang } from './i18n.js';
import * as ks from './keystore.js';
import { h } from './dom.js';
import { copyText } from './clip.js';
import { inApp, appName } from './inapp.js';
import * as sealIdentity from '/lib/seal/identity.mjs';
import * as sealArtefact from '/lib/seal/artefact.mjs';

export { sealIdentity, sealArtefact };
export const S = { identity: null, user: null, config: null, fp: '', opened: new Map(), chat: [] };
export const view = document.getElementById('view');

// ---------- 小工具 ----------
/** 屏幕下方的一句话;带 action 时多停一会儿,并给一个按钮(多半是「撤销」)。 */
export function toast(msg, { label, action, ms } = {}) {
  let live = document.getElementById('live');
  if (!live) document.body.append(live = h('div', { id: 'live', class: 'toasts', role: 'status' }));
  const el = h('div', { class: 'toast' }, h('span', {}, msg), action ? h('button', { type: 'button', class: 'toast-act', onclick: () => { el.remove(); action(); } }, label) : null);
  live.replaceChildren(el);
  setTimeout(() => el.remove(), ms || (action ? 6000 : 2600));
}
export const hush = () => document.getElementById('live')?.replaceChildren();
export async function copy(text, msg = t('m.copied')) { if (await copyText(text)) toast(msg); }
export function saveBlob(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 20000);
  if (inApp()) toast(t('ia.noSave', { app: appName() }), { ms: 9000 });
}
export const download = (name, obj) => saveBlob(name, new Blob([typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2)], { type: 'application/json' }));
export const downloadText = (name, text) => saveBlob(name, new Blob([text], { type: 'text/markdown;charset=utf-8' }));
export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' })
    .catch(() => { throw Object.assign(new Error(t('err.offline')), { status: 0, code: 'offline' }); });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw failure(res.status, data);
  return data;
}
/** 服务器的答复里有现成说法的(邀请码、限额),直接用那句话;其余照旧写成「出了点问题：…」。 */
export function failure(status, data = {}) {
  const k = `e.${data.error}`, said = data.error && (S.config?.public || data.error === 'key_missing') ? t(k) : k;
  return Object.assign(new Error(said !== k ? said : data.error || `HTTP ${status}`), { status, code: data.error, data, plain: said !== k });
}
export const errText = (e) => (e.plain || e.code === 'offline' ? e.message : t('err.generic', { e: e.message }));
export const initials = (n) => (String(n || '?').trim().match(/^[\u4e00-\u9fff]/) ? String(n).trim().slice(-1) : String(n || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase());
export const avatar = (name) => h('span', { class: 'avatar', 'aria-hidden': 'true' }, initials(name));
export const fmtDate = (d, { lang = getLang(), weekday = 'long' } = {}) => { try { return new Date(d + 'T12:00:00').toLocaleDateString(lang === 'zh' ? 'zh-CN' : 'en-GB', { year: 'numeric', month: 'long', day: 'numeric', weekday: weekday || undefined }); } catch { return d; } };
export function roleBadge(m) {
  const out = [];
  if (m.organiser || m.role === 'organiser') out.push(h('span', { class: 'badge organiser' }, t('role.organiser')));
  if (m.label) out.push(h('span', { class: 'badge speaker' }, t('role.speakerAs', { label: m.label })));
  if (!out.length) out.push(h('span', { class: `badge ${m.role}` }, t(`role.${m.role}`)));
  return out;
}
export function statusBadge(s) {
  const cls = s === 'ready' ? 'ok' : s === 'error' ? 'err' : '';
  return h('span', { class: `badge ${cls}` }, h('span', { class: `dot ${s === 'processing' ? 'pulse' : ''}` }), t(`status.${s}`));
}
export const errorBanner = (e) => h('div', { class: 'banner warn', role: 'alert' }, errText(e));
export const backLink = (href, label) => h('a', { href, 'data-link': '', class: 'back' }, h('span', { 'aria-hidden': 'true' }, '← '), label);

// ---------- 钥匙与登录 ----------
/** Registering a key that is already known just signs it in, so one call does for both (trying the login first logged a 404 for every new key). */
async function login(identity, code) { // code: 公开模式下,新钥匙要带着邀请码才能登记;老钥匙不用
  const { challenge, prefix } = await api('/api/auth/challenge');
  return (await api('/api/auth/register', { method: 'POST', body: { identity: sealIdentity.publicIdentity(identity), challenge, signature: await ks.signLogin(identity, prefix + challenge), code } })).user;
}
export async function useIdentity(identity, code) {
  await ks.saveIdentity(identity);
  S.identity = identity; S.opened.clear(); S.chat = [];
  S.user = await login(identity, code);
  S.fp = await ks.fingerprint(identity);
  document.dispatchEvent(new Event('eh:signed-in'));
}
export async function ensureSession() {
  if (S.user) return true;
  S.identity = S.identity || (await ks.loadIdentity().catch(() => null)) || null;
  if (!S.identity) return false;
  S.fp = await ks.fingerprint(S.identity);
  try {
    const me = await api('/api/me');
    if (me.user.id === S.identity.id) { S.user = me.user; return true; }
  } catch { /* 需要登录 */ }
  try { S.user = await login(S.identity); return true; } catch (e) { console.warn(e); return false; }
}
// 组织者第一次用:不问名字,悄悄在这个浏览器里做一把钥匙。服务器要一个非空的名字,给一个谁都一样的
export const SILENT_NAME = 'me';
let making = null;
export function ensureKey() {
  return making ||= (async () => {
    if (await ensureSession()) return true;
    if (S.identity) throw new Error(t('err.login'));
    await useIdentity(await sealIdentity.generateIdentity({ name: SILENT_NAME }));
    return true;
  })().finally(() => { making = null; });
}
/** 公开模式:这个浏览器还没有可用的邀请码? */
export const needsCode = () => !!S.config?.public && !S.user?.invite;
export async function useCode(code) {
  if (S.user || await ensureSession()) S.user = (await api('/api/code', { method: 'POST', body: { code } })).user;
  else await useIdentity(S.identity || await sealIdentity.generateIdentity({ name: SILENT_NAME }), code);
}
export const myName = () => (!S.user || S.user.name === SILENT_NAME ? t('id.mine') : S.user.name);
export function backupIdentity() {
  const n = S.identity.name === SILENT_NAME ? new Date().toISOString().slice(0, 10) : S.identity.name.replace(/[^\p{L}\p{N}]+/gu, '-');
  download(`ember-key-${n}.json`, S.identity);
  localStorage.setItem('eh.backedup', S.identity.id);
  toast(t('id.backedUp'));
}
export const hasBackup = () => localStorage.getItem('eh.backedup') === S.identity?.id;
