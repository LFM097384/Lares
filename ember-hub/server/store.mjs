// ember-hub · JSON 文件持久化(.data/ember-hub/)。写入走临时文件 + rename,单进程足够。
import path from 'node:path';
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync, readdirSync, unlinkSync, statSync } from 'node:fs';

export class Store {
  constructor(dir) {
    this.dir = dir;
    mkdirSync(path.join(dir, 'meetings'), { recursive: true });
    this.cache = new Map();
  }
  file(name) { return path.join(this.dir, name); }
  // 缓存按 mtime 失效:demo 脚本等别的进程改了文件,这里也能读到新内容
  read(name, fallback) {
    const f = this.file(name);
    const mt = existsSync(f) ? statSync(f).mtimeMs : 0;
    const c = this.cache.get(name);
    if (c && c.mt === mt) return c.v;
    let v = fallback;
    if (mt) { try { v = JSON.parse(readFileSync(f, 'utf8')); } catch { v = fallback; } }
    this.cache.set(name, { v, mt });
    return v;
  }
  write(name, value) {
    const f = this.file(name);
    mkdirSync(path.dirname(f), { recursive: true });
    const tmp = `${f}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(value, null, 1));
    renameSync(tmp, f);
    this.cache.set(name, { v: value, mt: statSync(f).mtimeMs });
    return value;
  }
  remove(name) { this.cache.delete(name); try { unlinkSync(this.file(name)); } catch { /* */ } }
  // 集合式文件
  get users() { return this.read('users.json', {}); }
  saveUsers() { this.write('users.json', this.users); }
  get sessions() { return this.read('sessions.json', {}); }
  saveSessions() { this.write('sessions.json', this.sessions); }
  get shares() { return this.read('shares.json', {}); }
  saveShares() { this.write('shares.json', this.shares); }
  meeting(id) { return /^[\w-]+$/.test(id) ? this.read(`meetings/${id}.json`, null) : null; }
  saveMeeting(m) { this.write(`meetings/${m.id}.json`, m); }
  source(id) { return this.read(`meetings/${id}.source.json`, null); }
  saveSource(id, s) { this.write(`meetings/${id}.source.json`, s); }
  // 处理中的转写(只为崩溃恢复 / 重试保留;封存成功后删除)
  transcript(id) { return this.read(`meetings/${id}.transcript.json`, null); }
  saveTranscript(id, t) { this.write(`meetings/${id}.transcript.json`, t); }
  removeTranscript(id) { this.removePlain(id, 'transcript'); }
  removeSource(id) { this.removePlain(id, 'source'); }
  // plaintext files: also drop a temporary copy a crash may have left between write and rename; throws if a file survives
  removePlain(id, what) {
    const name = `meetings/${id}.${what}.json`;
    this.remove(name);
    for (const f of readdirSync(path.join(this.dir, 'meetings'))) if (f.startsWith(`${id}.${what}.json.`)) this.remove(`meetings/${f}`);
    if (existsSync(this.file(name))) throw new Error('could not delete a plaintext file');
  }
  hasPlain(id, what) { return existsSync(this.file(`meetings/${id}.${what}.json`)); }
  // the organiser's draft and notes: boxes encrypted to the organiser (ember/seal/box.mjs); the server cannot open them
  draft(id) { return this.read(`meetings/${id}.draft.json`, null); }
  saveDraft(id, box) { this.write(`meetings/${id}.draft.json`, box); }
  notes(id) { return this.read(`meetings/${id}.notes.json`, null); }
  saveNotes(id, box) { this.write(`meetings/${id}.notes.json`, box); }
  removeMeeting(id) {
    this.removeTranscript(id); this.removeSource(id);
    for (const s of ['.draft', '.notes', '.artefact', '']) this.remove(`meetings/${id}${s}.json`);
  }
  /** Left-over *.tmp files of an interrupted write (they can hold a transcript). Recent ones may belong to a live process. */
  sweepTmp(olderThanMs = 60_000) {
    for (const f of readdirSync(path.join(this.dir, 'meetings'))) if (f.endsWith('.tmp')) { const p = path.join(this.dir, 'meetings', f); try { if (Date.now() - statSync(p).mtimeMs > olderThanMs) unlinkSync(p); } catch { /* */ } }
  }
  artefact(id) { return this.read(`meetings/${id}.artefact.json`, null); }
  saveArtefact(id, a) { this.write(`meetings/${id}.artefact.json`, a); }
  meetingIds() {
    return readdirSync(path.join(this.dir, 'meetings')).filter((f) => /^[\w-]+\.json$/.test(f) && !/\.(source|artefact|transcript|draft|notes)\.json$/.test(f)).map((f) => f.slice(0, -5));
  }
}
