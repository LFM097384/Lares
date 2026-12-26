// Ember Hub · 组织者的草稿:私密源数据(服务器加密存放)+ 还没发布的决定和每个人的链接种子(浏览器自己加密的笔记)。
// 笔记 = {v:1, decisions, steps:[{what, n}], people:[{label|null, name, seed|null, pub|null, on, me?, copied?}], pubTitle}
//   decisions 按顺序生效(见 ember/seal/review.mjs);steps 记下每一次操作用了几条决定,好整步撤销。
import { S, api, sealIdentity } from './core.js';
import * as box from '/lib/seal/box.mjs';
import * as link from '/lib/seal/link.mjs';

// loaded with the first draft: only the organiser needs it, and its patterns (look-behind) stop Safari before 16.4 from
// loading any page that imports it, personal links included
export let review = null, split = null, pasted = null; // split.js and paste-minutes.js: the same patterns, the same reason
export const { linkFor, newLinkSeed, identityFromSeed } = link;

const pubX = (p) => p?.encPub?.x || '';
export class Draft {
  constructor(id, meeting) { this.id = id; this.meeting = meeting; this.state = 'saved'; this.onstate = () => {}; }

  static async load(id, meeting) {
    [review, split, pasted] = await Promise.all([import('/lib/seal/review.mjs'), import('./split.js'), import('./paste-minutes.js')]);
    const d = new Draft(id, meeting), r = await api(`/api/meetings/${id}/draft`);
    const draft = await box.openBox(S.identity, r.box, { context: `draft:${id}` });
    d.source = draft.source;
    d.published = r.revision > 0 && meeting.publishedAt ? { decisions: draft.decisions, recipients: draft.recipients } : null;
    d.revision = r.revision; d.status = r.status; d.notesRev = r.notesRev;
    let notes = null;
    if (r.notes) notes = await box.openBox(S.identity, r.notes, { context: `notes:${id}` }).catch(() => null);
    d.decisions = notes?.decisions || draft.decisions || [];
    d.steps = notes?.steps || (d.decisions.length ? [{ what: 'before', n: d.decisions.length }] : []);
    d.pubTitle = notes?.pubTitle ?? null;
    d.people = notes?.people || d.startPeople(draft.recipients || []);
    d.redo = [];
    try { d.apply(); } catch { d.decisions = draft.decisions || []; d.steps = d.decisions.length ? [{ what: 'before', n: d.decisions.length }] : []; d.apply(); } // 笔记坏了就回到上次发布的样子
    return d;
  }
  startPeople(recipients) {
    // who was there, when that is known (a participant list, or the ticks of split.js): no link for the others, a link for those who said nothing
    const was = this.source.present, there = (n) => !was || was.includes(n), quiet = (was || []).filter((n) => !this.source.speakers.includes(n));
    const of = new Map(recipients.filter((r) => r.label !== null).map((r) => [r.label, r.pub]));
    return [...this.source.speakers.map((label) => (label === this.source.organiserKey ? { label, name: label, seed: null, pub: null, on: true, me: true }
      : { label, name: label, seed: of.has(label) ? null : newLinkSeed(), pub: of.get(label) || null, on: there(label) })), ...quiet.map((name) => ({ label: null, name, seed: newLinkSeed(), pub: null, on: true })),
    ...recipients.filter((r) => r.label === null).map((r) => ({ label: null, name: '', seed: null, pub: r.pub, on: true }))];
  }

  // ---------- 决定 ----------
  /** 把一串决定接在后面;不合法就抛 ReviewError,什么都不变。 */
  push(what, decisions) {
    const next = review.applyReview(this.source, [...this.decisions, ...decisions]);
    this.decisions.push(...decisions); this.steps.push({ what, n: decisions.length }); this.redo = [];
    this.applied = next; this.touch();
  }
  undo() {
    const s = this.steps.pop(); if (!s) return null;
    this.redo.push({ ...s, decisions: this.decisions.splice(this.decisions.length - s.n, s.n) });
    this.apply(); this.touch();
    return s.what;
  }
  again() {
    const s = this.redo.pop(); if (!s) return null;
    this.decisions.push(...s.decisions); this.steps.push({ what: s.what, n: s.n });
    this.apply(); this.touch();
    return s.what;
  }
  apply() { this.applied = review.applyReview(this.source, this.decisions); }
  build() { return review.buildReview({ ...this.applied, meta: { ...this.applied.meta, title: this.meeting.title } }); }

  // ---------- 保存(每次改动立刻加密上传;同一时间只有一个请求在路上) ----------
  save() { this.dirty = true; this.setState('saving'); return this.saving ||= this.flushLoop().finally(() => { this.saving = null; }); }
  touch() { this.save().catch(() => {}); } // 出错时底栏会写明
  async flushLoop() {
    while (this.dirty) {
      this.dirty = false;
      try {
        const sealed = await box.sealBox(S.identity, { v: 1, decisions: this.decisions, steps: this.steps, people: this.people, pubTitle: this.pubTitle }, { context: `notes:${this.id}` });
        this.notesRev = (await api(`/api/meetings/${this.id}/notes`, { method: 'PUT', body: { box: sealed, base: this.notesRev } })).notesRev;
      } catch (e) {
        if (e.code === 'notes_changed') { this.setState('conflict'); throw e; }
        this.setState('failed');
        this.dirty = true; await new Promise((r) => setTimeout(r, 2500));
      }
    }
    this.setState('saved');
  }
  setState(s) { this.state = s; this.onstate(s); }

  // ---------- 发布 ----------
  async recipients() {
    const out = [];
    for (const p of this.people) if (p.on && !p.me) out.push({ label: p.label, pub: p.seed ? sealIdentity.publicIdentity(await identityFromSeed(p.seed)) : p.pub });
    return out;
  }
  async changes() {
    if (!this.published) return { first: true, any: true };
    const key = (l) => l.map((r) => `${r.label ?? ''}|${pubX(r.pub)}`).sort().join('\n');
    const now = await this.recipients();
    const text = JSON.stringify(this.decisions) !== JSON.stringify(this.published.decisions), people = key(now) !== key(this.published.recipients);
    const title = this.pubTitle != null && this.pubTitle !== this.meeting.title;
    return { first: false, text, people, title, any: text || people || title };
  }
  /** 种子先存好再发布:发布成功以后页面就算立刻关掉,链接也找得回来。 */
  async publish() {
    await this.save();
    const recipients = await this.recipients(), decisions = [...this.decisions], title = this.meeting.title;
    const r = await api(`/api/meetings/${this.id}/publish`, { method: 'POST', body: { source: this.source, decisions, recipients } });
    this.published = { decisions, recipients }; this.revision = r.revision; this.pubTitle = title;
    Object.assign(this.meeting, { status: 'ready', publishedAt: r.publishedAt, version: r.revision });
    await this.save();
    return r;
  }
  linkOf(p, origin = location.origin) { return p.seed ? linkFor({ origin, meetingId: this.id, seed: p.seed }) : null; }
}
addEventListener('beforeunload', (e) => { if (open.current && open.current.state !== 'saved' && open.current.state !== 'conflict') e.preventDefault(); });
/** 同一时刻只有一份草稿在编辑;换页面前先等上一份存完,免得读到旧的。 */
export const open = { current: null };
export async function loadDraft(id, meeting) {
  const cur = open.current;
  if (cur?.saving) await cur.saving.catch(() => {});
  if (cur) cur.onstate = () => {};
  return (open.current = await Draft.load(id, meeting));
}
