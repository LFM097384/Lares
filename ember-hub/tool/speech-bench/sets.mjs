// Speech bench · test utterances, all real recorded speech with published references. Audio lives under .data/hub-record-bench/audio.
//   en-clean / en-far  AMI: mixed headsets / one microphone of the table array (same words, same moments)
//   zh-clean / zh-far  AliMeeting Eval: each person's headset / first microphone of the table array
//   mixed              ASCEND test: spontaneous Mandarin–English conversation (close microphones), sentences that switch language
import path from 'node:path';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as R from './refs.mjs';

export const DATA = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '.data');
export const BENCH = path.join(DATA, 'hub-record-bench'), AUDIO = path.join(BENCH, 'audio'), AMI = path.join(DATA, 'real-meetings', 'ami');
/** An evenly spread sample, so one stretch of a meeting does not decide the result. */
const spread = (list, n) => (list.length <= n ? list : Array.from({ length: n }, (_, i) => list[Math.floor((i + 0.5) * list.length / n)]));

export function utteranceSets({ perSet = 150 } = {}) {
  const sets = {};
  const ami = ['ES2004a', 'IS1009b'].filter((m) => existsSync(path.join(AUDIO, `${m}.Array1-01.wav`)));
  const pick = ami.flatMap((m) => spread(R.alone(R.utterances(R.amiWords(AMI, m))).filter((u) => u.to - u.from > 1.2 && u.to - u.from < 25 && R.tokens(u.text).length > 2), Math.ceil(perSet / ami.length)).map((u) => ({ ...u, m })));
  sets['en-clean'] = pick.map((u) => ({ file: path.join(AUDIO, `${u.m}.Mix-Headset.wav`), ...u }));
  sets['en-far'] = pick.map((u) => ({ file: path.join(AUDIO, `${u.m}.Array1-01.wav`), ...u }));
  const far = path.join(AUDIO, 'Eval_Ali', 'Eval_Ali_far', 'audio_dir'), near = path.join(AUDIO, 'Eval_Ali', 'Eval_Ali_near');
  if (existsSync(near)) {
    const meetings = readdirSync(far).filter((f) => f.endsWith('.wav')).map((f) => /R\d+_M\d+/.exec(f)[0]), zc = [], zf = [];
    for (const m of meetings) {
      const farWav = readdirSync(far).find((f) => f.startsWith(m)), grid = R.textGrid(path.join(far, '..', 'textgrid_dir', `${m}.TextGrid`));
      const ok = R.alone(grid).filter((u) => u.to - u.from > 1.2 && u.to - u.from < 25 && R.tokens(u.text).length > 3);
      for (const u of spread(ok, Math.ceil(perSet / meetings.length))) {
        const nf = readdirSync(path.join(near, 'audio_dir')).find((f) => f.startsWith(m) && f.includes(/SPK\d+/.exec(u.who)?.[0] || u.who));
        if (!nf) continue;
        zf.push({ ...u, m, file: path.join(far, farWav) }); zc.push({ ...u, m, file: path.join(near, 'audio_dir', nf) });
      }
    }
    sets['zh-clean'] = zc; sets['zh-far'] = zf;
  }
  const mixed = path.join(AUDIO, 'ascend', 'mixed.json');
  if (existsSync(mixed)) sets.mixed = spread(JSON.parse(readFileSync(mixed, 'utf8')), perSet).map((u) => ({ from: 0, to: u.duration, text: u.text, file: path.join(AUDIO, 'ascend', u.file) }));
  return sets;
}
const wavs = new Map();
/** Samples of one utterance, with a little room around it. */
export function samplesOf(u, pad = 0.15) {
  if (!wavs.has(u.file)) { if (wavs.size > 6) wavs.delete(wavs.keys().next().value); wavs.set(u.file, R.readWav(u.file)); }
  const w = wavs.get(u.file);
  return w.slice(Math.max(0, Math.round((u.from - pad) * 16000)), Math.min(w.length, Math.round((u.to + pad) * 16000)));
}
