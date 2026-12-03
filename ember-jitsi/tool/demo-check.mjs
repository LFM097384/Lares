#!/usr/bin/env node
// ember-jitsi · 一键演示冒烟测试(英文模式 + 演示说话人),走真的邀请服务 API(https://<domain>/ember/api/start)。
// deploy/ember-test/demo-check.sh 调用它;邀请码从 env EMBER_INVITE_CODE 读(绝不打印)。
//   node ember-jitsi/tool/demo-check.mjs [--url https://107-173-80-39.sslip.io] [--headful] [--question "@Ember what is the budget?"]
// 步骤:start → 模拟参会者「Checker」进会(第一个真人 = 召集人)→ 炉灵在列表 + 英文公告 → Demo Speaker 念完、有转写
//       → @Ember what is the budget? 英文回答提到预算 → @Ember minutes / approve D1 英文纪要 → @Ember end 回执 + 离会
// 每步打印 PASS / FAIL;全过退出 0。
import { pathToFileURL } from 'node:url';
import { simUser } from './sim-user.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CJK = /[\u3400-\u9fff]/;

export async function runCheck({ url = 'https://107-173-80-39.sslip.io', code, headless = true, question = '@Ember what is the budget?', out = (s) => process.stdout.write(`${s}\n`) } = {}) {
  const results = [];
  const step = (name, ok, detail = '') => { results.push({ name, ok }); out(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); return ok; };
  const api = async (p, body) => {
    const r = await fetch(`${url}/ember/${p}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
    return { status: r.status, j: await r.json().catch(() => ({})) };
  };
  const status = async (room) => (await api(`api/status?room=${encodeURIComponent(room)}`)).j;
  const until = async (fn, ms) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(500); } };
  let room = null;
  let u = null;
  let answer = null;
  let minutes = null;
  try {
    const h = await api('healthz');
    step('invite service reachable over trusted HTTPS', h.status === 200 && h.j.ok, `bots ${h.j.bots}/${h.j.max}, procs ${h.j.procs}/${h.j.maxProcs}`);
    const s = await api('api/start', { code, lang: 'en', demo: true });
    if (!step('start a meeting via /api/start (lang=en, demo speaker)', s.status === 200 && s.j.ok, s.j.ok ? `room ${s.j.room}` : `${s.status} ${s.j.error ?? ''}`)) return { results, ok: false };
    room = s.j.room;
    u = simUser({ url, room, name: 'Checker', headless, log: () => {} });
    await u.join();
    const inList = await until(() => [...u.peers.values()].includes('Ember'), 90_000);
    step('Ember is in the participant list (display name "Ember")', Boolean(inList));
    const ann = await until(() => u.pub.find((m) => /AI participant/.test(m.text)), 60_000);
    step('English announcement in the chat', Boolean(ann) && !CJK.test(ann.text) && /Chatham House Rule/.test(ann.text) && /not who said it/.test(ann.text) && /No recording/.test(ann.text));
    const sp = await until(() => [...u.peers.values()].includes('Demo Speaker'), 90_000);
    step('Demo Speaker joined', Boolean(sp));
    const spoke = await until(async () => ['done', 'left', 'exited'].includes((await status(room)).demoSpeaker), 150_000);
    step('Demo Speaker read the snippet', Boolean(spoke));
    await sleep(8000); // whisper 收尾:最后一段静音断句 + 识别
    const st = await status(room);
    step('speech was transcribed by whisper', st.transcripts >= 3, `${st.transcripts} segments, last ${st.lastTranscriptAt ? Math.round((st.now - st.lastTranscriptAt) / 1000) : '?'} s ago`);

    let t0 = Date.now();
    await u.say(question);
    const a = await u.waitPub(/^\[Ember · Answer\]/, 90_000, t0).catch(() => null);
    answer = a?.text ?? null;
    step(`"${question}" → English answer mentioning the budget`, Boolean(a) && !CJK.test(answer) && /budget|42|forty[- ]two|thousand|\$/i.test(answer.split('\nA:')[1] ?? ''));

    t0 = Date.now();
    await u.say('@Ember minutes');
    const d = await u.waitPriv(/^\[Ember · Draft minutes D\d+\]/, 150_000, t0).catch(() => null);
    step('@Ember minutes → English draft (private)', Boolean(d) && !CJK.test(d.text));
    if (d) {
      const id = /Draft minutes (D\d+)/.exec(d.text)[1];
      t0 = Date.now();
      await u.say(`@Ember approve ${id}`);
      const rel = await u.waitPub(/^\[Ember · Released minutes D\d+\]/, 60_000, t0).catch(() => null);
      minutes = rel?.text ?? null;
      step(`@Ember approve ${id} → English minutes released in the chat`, Boolean(rel) && !CJK.test(minutes) && /# Minutes \(/.test(minutes) && /Lantern|budget|deadline|March|testing/i.test(minutes));
    } else step('@Ember approve → English minutes released in the chat', false, 'no draft');

    t0 = Date.now();
    await u.say('@Ember end');
    const end = await u.waitPub(/^\[Ember\] Meeting ended\./, 60_000, t0).catch(() => null);
    step('@Ember end → English receipt', Boolean(end));
    const gone = await until(async () => ['exited', 'none'].includes((await status(room)).state), 60_000);
    step('Ember left and the bot process exited', Boolean(gone));
    const spGone = await until(async () => ['left', 'exited'].includes((await status(room)).demoSpeaker), 30_000);
    step('Demo Speaker left too', Boolean(spGone));
  } catch (e) {
    step('unexpected error', false, String(e.message).slice(0, 200));
  } finally {
    if (room) { const st = await status(room).catch(() => ({})); if (st.state === 'joined' || st.state === 'starting') await api('api/leave', { code, room }).catch(() => {}); }
    try { await Promise.race([u?.leave(), sleep(10_000)]); } catch { /* */ }
  }
  out('');
  out('--- answer ---');
  out(answer ?? '(none)');
  out('--- released minutes ---');
  out(minutes ?? '(none)');
  const ok = results.every((r) => r.ok);
  out('');
  out(`${ok ? 'PASS' : 'FAIL'}: ${results.filter((r) => r.ok).length}/${results.length} steps passed${room ? ` (room ${room})` : ''}`);
  return { results, ok, answer, minutes, room };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  const o = { url: process.env.JITSI_URL || 'https://107-173-80-39.sslip.io', headless: true };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--url') o.url = argv[++i];
    else if (argv[i] === '--headful') o.headless = false;
    else if (argv[i] === '--question') o.question = argv[++i];
    else { process.stderr.write(`unknown argument ${argv[i]}\n`); process.exit(2); }
  }
  o.code = process.env.EMBER_INVITE_CODE;
  if (!o.code) { process.stderr.write('EMBER_INVITE_CODE not set\n'); process.exit(2); }
  runCheck(o).then((r) => process.exit(r.ok ? 0 : 1), (e) => { process.stderr.write(`${e.stack}\n`); process.exit(1); });
}
