// ember-hub/attend · the accounts Ember may use for somebody: 腾讯会议 (a personal token) and 飞书 (an app of their own). One file on this computer,
// <data>/accounts.json, readable by its owner; the page is only ever told that something is connected, never what.
import { existsSync, readFileSync, writeFileSync, renameSync, chmodSync, rmSync } from 'node:fs';

const err = (status, code) => Object.assign(new Error(code), { status, code });
export class Accounts {
  constructor(file) { this.file = file; try { this.all = JSON.parse(readFileSync(file, 'utf8')); } catch { this.all = {}; } }
  #save() {
    for (const [k, v] of Object.entries(this.all)) if (!Object.keys(v).length) delete this.all[k];
    if (!Object.keys(this.all).length) { if (existsSync(this.file)) rmSync(this.file, { force: true }); return; }
    const tmp = `${this.file}.${process.pid}.tmp`; writeFileSync(tmp, JSON.stringify(this.all), { mode: 0o600 }); renameSync(tmp, this.file); try { chmodSync(this.file, 0o600); } catch { /* Windows: the folder's own rights apply */ }
  }
  get(user, what) { return this.all[user]?.[what] ?? null; }
  set(user, what, v) { if (v) (this.all[user] ||= {})[what] = v; else if (this.all[user]) delete this.all[user][what]; this.#save(); }
  /** What the page may know. */
  view(user) { const t = this.get(user, 'tencent'), f = this.get(user, 'feishu'); return { tencent: t ? { on: true, auto: !!t.auto, trouble: t.trouble || null } : { on: false }, feishu: f ? { on: true, app: `${f.appId.slice(0, 7)}…` } : { on: false } }; }
  static clean(what, b) {
    const s = (x) => (typeof x === 'string' ? x.trim() : '');
    if (what === 'tencent') { const token = s(b.token); if (!/^[\x21-\x7e]{16,4096}$/.test(token)) throw err(400, 'tm_token_shape'); return { token }; }
    if (what === 'feishu') { const appId = s(b.appId), appSecret = s(b.appSecret); if (!/^cli_[\w-]{8,60}$/.test(appId)) throw err(400, 'lark_app_shape'); if (!/^[\w-]{16,100}$/.test(appSecret)) throw err(400, 'lark_secret_shape'); return { appId, appSecret }; }
    throw err(404, 'not_found');
  }
}
