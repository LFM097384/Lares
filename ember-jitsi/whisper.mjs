// ember-jitsi · 本地 ASR:whisper.cpp 的 whisper-server(HTTP,只绑 127.0.0.1)。不出网,不用任何云 ASR。
//
// 形状 = Ember 的 ASR provider(见 ../ember/agent/session.mjs 顶部):
//   open({identity, onOpen, onPartial, onFinal, onClose, onError}) → {send(pcm16k), finish(), close(), audioSec}
// 所以它和 DashScope 走同一条路:Session.onAudio 先丢掉未同意者的音频 → SpeakerAsr(本地 VAD、pre-roll)→ 这里。
// 这里再做一层逐人分句:简单能量 VAD,静音 ≥ ~700 ms 断句、单句最长 ~15 s;每句编成 16 kHz 单声道 WAV,
// POST 到 whisper-server 的 /inference;定稿文字回调 onFinal(和 DashScope 的定稿事件完全一样,Ember 其余部分不变)。
// 全进程共享一个有界队列(whisper-server 本来就串行推理):排队满了就丢掉新句子并告警。
// 过滤 whisper 在静音 / 噪声上常见的幻觉(「谢谢观看」「Thank you.」、字幕署名……),加最小能量 / 最短时长门槛。
// 繁体 → 简体:中文时用简体提示词引导,再用一张小的常用字映射表兜底(不引依赖)。
import { rmsDbfs, concatInt16, ASR_RATE } from '../ember/agent/audio.mjs';

export const DEFAULT_WHISPER_URL = 'http://127.0.0.1:8178';
export const WHISPER_LANGS = Object.freeze(['auto', 'zh', 'en']);
export const ZH_PROMPT = '以下是普通话的句子,使用简体中文。';

export function whisperLangOf(v, where = 'EMBER_WHISPER_LANG') {
  const s = String(v ?? '').trim().toLowerCase() || 'auto';
  const k = s === 'cn' || s === 'zh-cn' || s === 'chinese' ? 'zh' : s === 'english' ? 'en' : s;
  if (!WHISPER_LANGS.includes(k)) throw new Error(`${where} must be auto|zh|en`);
  return k;
}

// ── WAV ──────────────────────────────────────────────────────────────────
/// Int16 PCM → 标准 44 字节头的 RIFF/WAVE(PCM 16-bit,小端)
export function encodeWav(pcm, sampleRate = ASR_RATE, channels = 1) {
  const data = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'ascii');
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVE', 8, 'ascii');
  h.write('fmt ', 12, 'ascii');
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(sampleRate * channels * 2, 28);
  h.writeUInt16LE(channels * 2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36, 'ascii');
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

// ── 分句(能量 VAD)────────────────────────────────────────────────────
/**
 * 逐人分句器。push(pcm16k) 返回本次切出来的完整句子数组 [{pcm, ms, voicedMs, db, cut}]。
 * - 有声 = 帧能量 ≥ max(minDb, 噪声底 + marginDb)(噪声底在静音帧上缓慢跟踪)
 * - 句子从第一个有声帧开始(带 prerollMs 的前置),静音累计 ≥ silenceMs 结束(尾部静音裁掉,只留 tailMs)
 * - 句子长到 maxMs 强制切开(cut: 'max')
 */
export class Segmenter {
  constructor({ rate = ASR_RATE, silenceMs = 700, maxMs = 15_000, prerollMs = 200, tailMs = 200, minDb = -50, marginDb = 10 } = {}) {
    Object.assign(this, { rate, silenceMs, maxMs, prerollMs, tailMs, minDb, marginDb });
    this.floor = -65;
    this.reset();
  }

  reset() {
    this.parts = [];
    this.samples = 0;
    this.voicedMs = 0;
    this.silentMs = 0;
    this.lastVoicedEnd = 0; // 句内最后一个有声帧结束处(样本)
    this.energy = 0; // 有声帧能量和(算平均 dB)
    this.voicedFrames = 0;
    this.pre = [];
    this.preSamples = 0;
  }

  get inUtterance() { return this.parts.length > 0; }
  get threshold() { return Math.max(this.minDb, this.floor + this.marginDb); }

  push(pcm) {
    const out = [];
    if (!pcm?.length) return out;
    const ms = (pcm.length / this.rate) * 1000;
    const db = rmsDbfs(pcm);
    const voiced = db >= this.threshold;
    if (!voiced) this.floor = Math.min(-35, Math.max(-85, this.floor * 0.95 + db * 0.05));
    if (!this.inUtterance) {
      if (!voiced) {
        this.pre.push(pcm);
        this.preSamples += pcm.length;
        const max = (this.rate * this.prerollMs) / 1000;
        while (this.pre.length > 1 && this.preSamples - this.pre[0].length >= max) this.preSamples -= this.pre.shift().length;
        return out;
      }
      for (const p of this.pre) { this.parts.push(p); this.samples += p.length; }
      this.pre = [];
      this.preSamples = 0;
    }
    this.parts.push(pcm);
    this.samples += pcm.length;
    if (voiced) {
      this.voicedMs += ms;
      this.silentMs = 0;
      this.lastVoicedEnd = this.samples;
      this.energy += db;
      this.voicedFrames += 1;
    } else {
      this.silentMs += ms;
    }
    if (this.silentMs >= this.silenceMs) { const u = this._emit('silence'); if (u) out.push(u); }
    else if ((this.samples / this.rate) * 1000 >= this.maxMs) { const u = this._emit('max'); if (u) out.push(u); }
    return out;
  }

  /// 收尾:把还没结束的句子交出来(没有则 null)
  flush() { return this.inUtterance ? this._emit('flush') : null; }

  _emit(cut) {
    const all = concatInt16(this.parts);
    const keep = cut === 'max' ? all.length : Math.min(all.length, this.lastVoicedEnd + Math.round((this.rate * this.tailMs) / 1000));
    const pcm = all.subarray(0, keep);
    const u = { pcm, ms: (pcm.length / this.rate) * 1000, voicedMs: this.voicedMs, db: this.voicedFrames ? this.energy / this.voicedFrames : -100, cut };
    this.reset();
    return u;
  }
}

// ── 过滤 ────────────────────────────────────────────────────────────────
/// whisper 在静音 / 噪声 / 片尾上的典型幻觉(归一化后整句等于其一即丢)
export const HALLUCINATIONS = Object.freeze([
  '谢谢观看', '谢谢大家观看', '感谢观看', '感谢您的观看', '谢谢收看', '谢谢大家', '谢谢', '谢谢你', '再见', '拜拜',
  '请不吝点赞订阅转发打赏支持明镜与点点栏目', '明镜与点点', '点赞订阅', '订阅', '字幕', '中文字幕',
  'thankyou', 'thanks', 'thankyouforwatching', 'thanksforwatching', 'thankyousomuchforwatching', 'pleasesubscribe',
  'bye', 'byebye', 'you', 'theend', 'music', 'applause', 'silence', 'blankaudio', 'okay', 'ok', 'um', 'uh', 'hmm',
]);
/// 含这些片段的整句也当幻觉(字幕署名、频道口播)
export const HALLUCINATION_PARTS = Object.freeze([
  /amara\.?org/i, /subtitles?\s+by/i, /captions?\s+by/i, /字幕(由|提供|制作|志愿|组)/, /(由|提供).{0,8}字幕/, /明镜.{0,4}点点/,
  /请?不吝点赞/, /(点赞|订阅|转发|打赏).{0,6}(订阅|转发|打赏|支持)/, /like\s+and\s+subscribe/i, /subscribe\s+to\s+(my|our|the)\s+channel/i,
]);

const norm = (s) => toSimplified(s).toLowerCase().normalize('NFKC').replace(/[\s\p{P}\p{S}]+/gu, '');

/// 只剩括号里的音效标注([Music]、(音乐)、【掌声】、*笑*)也算空
const ONLY_ANNOTATION = /^\s*(?:[[(（【*♪♫][^\])）】*]*[\])）】*♪♫]?\s*)+$/u;

export function isHallucination(text) {
  const t = String(text ?? '').trim();
  if (!t) return true;
  if (ONLY_ANNOTATION.test(t)) return true;
  const n = norm(t);
  if (!n) return true;
  if (HALLUCINATIONS.includes(n)) return true;
  const st = toSimplified(t);
  if (HALLUCINATION_PARTS.some((re) => re.test(st))) return true;
  // 同一小段重复 ≥ 4 次(whisper 解码循环)
  return /^(.{1,12}?)\1{3,}$/u.test(n);
}

/// 句子门槛:太短 / 太轻的不送 whisper(这类最容易出幻觉)
export function acceptSegment(u, { minVoicedMs = 300, minMs = 500, minDb = -45 } = {}) {
  if (!u) return false;
  return u.voicedMs >= minVoicedMs && u.ms >= minMs && u.db >= minDb;
}

/// whisper-server 输出清洗:去掉 [BLANK_AUDIO] 之类标注、多余空白
export function cleanText(text) {
  return String(text ?? '')
    .replace(/\[(?:BLANK_AUDIO|MUSIC|NOISE|SILENCE|音乐|掌声)[^\]]*\]/gi, ' ')
    .replace(/\((?:music|applause|silence|音乐|掌声)[^)]*\)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ── 繁 → 简(常用字小表,兜底;主要靠简体提示词)──────────────────────
const T2S_PAIRS = '們们個个說说這这裡里還还會会對对來来時时為为麼么學学國国過过後后開开關关長长門门問问間间見见現现點点東东車车書书話话語语讀读寫写認认識识讓让請请謝谢議议論论題题場场經经濟济發发動动務务處处實实應应該该網网電电視视聽听覺觉幾几萬万與与單单雙双頭头買买賣卖錢钱價价貴贵預预算算報报紙纸總总結结準准備备決决計计劃划劃划係系樣样種种類类號号碼码線线級级層层歷历週周會会員员參参加加區区縣县鄉乡馬马魚鱼鳥鸟風风飛飞變变讓让傳传圖图團团園园壓压廣广錄录鐘钟錯错鏡镜體体離离難难雲云氣气熱热熊熊誰谁從从眾众兩两嚴严術术條条檢检驗验據据隨随營营環环節节範范圍围優优質质紀纪約约級级觀观歡欢態态戰战盡尽臺台灣湾鐵铁銀银適适運运進进遠远邊边達达選选遲迟慣惯習习換换給给組组織织絡络細细終终紹绍續续維维繼继護护證证評评訂订訊讯許许設设試试詞词誤误調调談谈課课責责費费資资賽赛贊赞輕轻較较轉转辦办農农階阶陽阳陳陈險险際际雜杂靈灵響响頁页順顺領领頻频顧顾願愿顯显飯饭館馆驗验髮发鬥斗麗丽齊齐齒齿龍龙閱阅賞赏欄栏內内帶带當当歲岁寫写黨党職职廳厅禮礼聯联';
const T2S = new Map();
// 2026-12-03 实况里漏网的:「項目」等
const T2S_MORE = '項项進进際际標标測测試试環环換换資资產产費费達达導导屬属帶带續续據据啟启審审稱称';
for (const [t, s] of (T2S_PAIRS + T2S_MORE).match(/../gu) ?? []) if (t !== s) T2S.set(t, s);
export function toSimplified(text) { return String(text ?? '').replace(/[^\x00-\x7F]/gu, (c) => T2S.get(c) ?? c); }

/// 编码器上下文按音频长度缩短(whisper 固定按 30 s = 1500 帧算;短句全跑 30 s 是主要开销)。+64 帧余量,上限 1500。
export function audioCtxFor(ms) { return Math.min(1500, Math.floor((ms / 1000) * 50) + 64); }

// ── HTTP 客户端 ──────────────────────────────────────────────────────────
/// POST multipart/form-data 到 whisper-server 的 /inference,返回 {text, ms}
export class WhisperClient {
  constructor({ url = DEFAULT_WHISPER_URL, timeoutMs = 60_000, fetchImpl = globalThis.fetch } = {}) {
    this.url = String(url).replace(/\/+$/, '');
    Object.assign(this, { timeoutMs, fetchImpl });
  }

  async transcribe(wav, { lang = 'auto', prompt = '', audioCtx = 0 } = {}) {
    const fd = new FormData();
    fd.append('file', new Blob([wav], { type: 'audio/wav' }), 'utt.wav');
    fd.append('response_format', 'json');
    fd.append('temperature', '0.0');
    fd.append('language', lang);
    fd.append('no_timestamps', 'true');
    fd.append('suppress_nst', 'true'); // 压掉非语音 token([音乐]、♪ 之类)
    if (prompt) fd.append('prompt', prompt);
    if (audioCtx > 0) fd.append('audio_ctx', String(audioCtx));
    const t0 = Date.now();
    const r = await this.fetchImpl(`${this.url}/inference`, { method: 'POST', body: fd, signal: AbortSignal.timeout(this.timeoutMs) });
    const body = await r.text();
    if (!r.ok) throw new Error(`whisper-server HTTP ${r.status}`);
    let j;
    try { j = JSON.parse(body); } catch { throw new Error('whisper-server: bad JSON'); }
    if (j?.error) throw new Error(`whisper-server: ${String(j.error).slice(0, 120)}`);
    return { text: String(j?.text ?? ''), ms: Date.now() - t0 };
  }

  /// 可达性探测(任何 HTTP 响应都算活着)
  async ping() {
    try { const r = await this.fetchImpl(`${this.url}/`, { signal: AbortSignal.timeout(3000) }); await r.arrayBuffer().catch(() => {}); return true; } catch { return false; }
  }
}

// ── 有界队列(全进程共享,串行)───────────────────────────────────────
export class BoundedQueue {
  constructor({ max = 4, log = () => {} } = {}) {
    Object.assign(this, { max, log });
    this.items = [];
    this.running = false;
    this.dropped = 0;
    this.done = 0;
    this.idleWaiters = [];
  }

  get size() { return this.items.length + (this.running ? 1 : 0); }

  /// job: async () => void。满了返回 false(并告警),否则 true
  push(job, label = '') {
    if (this.items.length >= this.max) {
      this.dropped += 1;
      this.log(`whisper 跟不上:队列已满(${this.max}),丢弃一句${label ? ` ${label}` : ''}(累计丢弃 ${this.dropped})`);
      return false;
    }
    this.items.push(job);
    void this._pump();
    return true;
  }

  async _pump() {
    if (this.running) return;
    this.running = true;
    while (this.items.length) {
      const job = this.items.shift();
      try { await job(); } catch (e) { this.log(`whisper 任务失败: ${e?.message ?? e}`); }
      this.done += 1;
    }
    this.running = false;
    for (const w of this.idleWaiters.splice(0)) w();
  }

  idle() { return this.size === 0 ? Promise.resolve() : new Promise((r) => this.idleWaiters.push(r)); }
}

// ── ASR provider ─────────────────────────────────────────────────────────
export class WhisperAsr {
  /**
   * @param {object} o
   * @param {string} [o.url]     whisper-server 地址(缺省 http://127.0.0.1:8178)
   * @param {string} [o.lang]    auto | zh | en
   * @param {WhisperClient} [o.client]  测试注入
   * @param {number} [o.maxQueue]  排队上限(全进程,不含正在推理的那句)
   */
  constructor({ url = DEFAULT_WHISPER_URL, lang = 'auto', client = null, maxQueue = 4, log = () => {}, segmenter = {}, accept = {}, idleFlushMs = 900, timeoutMs = 60_000, adaptiveCtx = true } = {}) {
    this.lang = whisperLangOf(lang, 'lang');
    this.client = client ?? new WhisperClient({ url, timeoutMs });
    this.queue = new BoundedQueue({ max: maxQueue, log });
    Object.assign(this, { log, segOpts: segmenter, acceptOpts: accept, idleFlushMs, adaptiveCtx });
    this.stats = { segments: 0, sent: 0, finals: 0, filtered: 0, skipped: 0, errors: 0, audioMs: 0, inferMs: 0 };
  }

  get dropped() { return this.queue.dropped; }
  get prompt() { return this.lang === 'en' ? '' : ZH_PROMPT; }

  async warmup() {
    const ok = await this.client.ping?.();
    if (ok === false) this.log(`whisper-server 连不上(${this.client.url});转写不可用,直到它起来`);
    return ok;
  }

  open({ identity, onOpen, onFinal, onClose, onError }) {
    const seg = new Segmenter(this.segOpts);
    let closed = false;
    let samples = 0;
    let idleTimer = null;
    const pending = new Set();
    const self = this;

    const submit = (u) => {
      if (!u) return;
      self.stats.segments += 1;
      if (!acceptSegment(u, self.acceptOpts)) { self.stats.skipped += 1; return; }
      const wav = encodeWav(u.pcm);
      let resolve;
      const p = new Promise((r) => { resolve = r; });
      const ok = self.queue.push(async () => {
        try {
          if (closed) return;
          self.stats.sent += 1;
          const { text, ms } = await self.client.transcribe(wav, { lang: self.lang, prompt: self.prompt, audioCtx: self.adaptiveCtx ? audioCtxFor(u.ms) : 0 });
          self.stats.audioMs += u.ms;
          self.stats.inferMs += ms;
          let t = cleanText(text);
          if (self.lang !== 'en') t = toSimplified(t);
          self.log(`whisper ${identity}: ${(u.ms / 1000).toFixed(1)}s 音频 → ${ms} ms(RTF ${(ms / u.ms).toFixed(2)}),${t.length} 字`);
          if (isHallucination(t)) { self.stats.filtered += 1; return; }
          if (closed) return;
          self.stats.finals += 1;
          onFinal?.(t);
        } catch (e) {
          self.stats.errors += 1;
          onError?.(e);
        } finally { resolve(); }
      }, `(${identity})`);
      if (!ok) { resolve(); return; }
      pending.add(p);
      p.finally(() => pending.delete(p));
    };

    const armIdle = () => {
      clearTimeout(idleTimer);
      if (!seg.inUtterance) return;
      // 上游 VAD 停止送帧时(句尾静音没送到),到点自己收句
      idleTimer = setTimeout(() => { if (!closed) submit(seg.flush()); }, self.idleFlushMs);
      idleTimer.unref?.();
    };

    const session = {
      get audioSec() { return samples / ASR_RATE; },
      send(pcm16k) {
        if (closed || !pcm16k?.length) return;
        samples += pcm16k.length;
        for (const u of seg.push(pcm16k)) submit(u);
        armIdle();
      },
      async finish() {
        clearTimeout(idleTimer);
        if (!closed) submit(seg.flush());
        await Promise.race([Promise.all([...pending]), new Promise((r) => { const t = setTimeout(r, 30_000); t.unref?.(); })]);
      },
      close() {
        if (closed) return;
        closed = true;
        clearTimeout(idleTimer);
        seg.reset();
        onClose?.();
      },
    };
    queueMicrotask(() => { if (!closed) onOpen?.(); });
    return session;
  }
}
