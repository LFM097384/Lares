#!/usr/bin/env node
// ember-hub-ctl · 服务器上管理 Ember Hub(root)。装在 /usr/local/sbin/ember-hub-ctl;从本机用 deploy/ember-hub/hub.ps1 调用。
import { readFileSync, writeFileSync, renameSync, existsSync, readdirSync, readlinkSync, symlinkSync, copyFileSync, chmodSync, chownSync, statSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';

const CODES = '/etc/ember-hub/codes.json', DATA = '/var/lib/ember-hub', ROOT = '/opt/ember-hub', UNIT = 'ember-hub';
const HELP = `ember-hub-ctl
  codes                              all invite codes, with today's use (prints the codes themselves)
  codes new <name> [--daily N] [--asks N]   new code; N = meetings / questions per day
  codes limit <name|id> [--daily N] [--asks N]
  codes revoke <name|id>             off at once; meetings made with it stay
  codes restore <name|id>
  codes remove <name|id>             forget a code entirely (its name goes too)
  status                             service, memory, today's use and spending
  logs [N]                           last N log lines (default 60); they hold no names, titles, ids or keys
  releases | rollback [release]      installed versions | go back to the previous (or the named) one
  offline | online | restart         stop and keep stopped after a reboot | start again | restart
  wipe --yes                         delete every meeting, key and session (codes and settings stay)`;
const [cmd, ...rest] = process.argv.slice(2);
const flag = (k) => { const i = rest.indexOf(k); if (i < 0) return undefined; const n = Number(rest[i + 1]); if (!Number.isInteger(n) || n < 0) die(`${k} needs a whole number`); rest.splice(i, 2); return n; };
const die = (m) => { console.error(m); process.exit(1); };
const sh = (f, ...a) => execFileSync(f, a, { encoding: 'utf8' }).trim();
const load = () => (existsSync(CODES) ? JSON.parse(readFileSync(CODES, 'utf8')) : { codes: [] });
function save(x) { const t = `${CODES}.tmp`; writeFileSync(t, JSON.stringify(x, null, 1), { mode: 0o640 }); chownSync(t, 0, Number(sh('id', '-g', 'ember-hub'))); chmodSync(t, 0o640); renameSync(t, CODES); }
const usage = () => { const day = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10); try { const u = JSON.parse(readFileSync(`${DATA}/usage.json`, 'utf8')); return u.day === day ? u : { day, usd: 0, calls: 0, meetings: 0, asks: 0, codes: {}, history: u.history }; } catch { return { day, usd: 0, calls: 0, meetings: 0, asks: 0, codes: {} }; } };
const line = (c, u = usage()) => { const n = u.codes[c.id] || { meetings: 0, asks: 0 }; return `${c.code}  ${c.name}${c.revoked ? '  [REVOKED]' : ''}  meetings today ${n.meetings}/${c.daily ?? 'default'}  questions ${n.asks}/${c.asks ?? 'default'}  id ${c.id}  created ${c.created}`; };
const pick = (all, w) => { const hit = all.filter((c) => c.id === w || c.name === w); if (hit.length !== 1) die(hit.length ? `several codes are called ${w}; use the id` : `no code ${w}`); return hit[0]; };
const current = () => readlinkSync(`${ROOT}/current`).split('/').pop();
const releases = () => readdirSync(`${ROOT}/releases`).sort((a, b) => statSync(`${ROOT}/releases/${b}`).ctimeMs - statSync(`${ROOT}/releases/${a}`).ctimeMs);
const up = () => { for (let i = 0; i < 30; i++) { if (spawnSync('curl', ['-sf', '-o', '/dev/null', '-m', '3', '--unix-socket', '/var/lib/ember-hub-sock/hub.sock', 'http://hub/api/config']).status === 0) return true; spawnSync('sleep', ['0.5']); } return false; };

if (cmd === 'codes') {
  const x = load(), sub = rest.shift(), daily = flag('--daily'), asks = flag('--asks'), who = rest.join(' ').trim();
  if (!sub) { const u = usage(); x.codes.forEach((c) => console.log(line(c, u))); if (!x.codes.length) console.log('no codes'); }
  else if (sub === 'new') {
    if (!who) die('give the code a name, e.g. codes new "Anna"');
    if (x.codes.some((c) => c.name === who)) die(`there is already a code called ${who}`);
    const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', code = Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => abc[randomInt(abc.length)]).join('')).join('-'); // 80 bits
    const c = { id: `c_${randomBytes(6).toString('hex')}`, name: who, code, ...(daily !== undefined ? { daily } : {}), ...(asks !== undefined ? { asks } : {}), created: new Date().toISOString().slice(0, 10), revoked: false };
    x.codes.push(c); save(x); console.log(line(c));
    const origin = /^EMBER_HUB_ORIGIN=(.+)$/m.exec(readFileSync('/etc/ember-hub/hub.env', 'utf8'))?.[1]; if (origin) console.log(`link that fills it in:  ${origin}/new#code=${code}`);
  } else if (['revoke', 'restore', 'limit', 'remove'].includes(sub)) {
    const c = pick(x.codes, who);
    if (sub === 'remove') { save({ codes: x.codes.filter((y) => y !== c) }); console.log(`removed ${c.name}`); process.exit(0); }
    if (sub === 'limit') { if (daily !== undefined) c.daily = daily; if (asks !== undefined) c.asks = asks; } else c.revoked = sub === 'revoke';
    save(x); console.log(line(c));
  } else die(HELP);
} else if (cmd === 'status') {
  const p = Object.fromEntries(sh('systemctl', 'show', UNIT, '-p', 'ActiveState,SubState,UnitFileState,NRestarts,MemoryCurrent,MemoryPeak,ActiveEnterTimestamp').split('\n').map((l) => l.split('=')));
  console.log(`${p.ActiveState}/${p.SubState}, at boot: ${p.UnitFileState}, since ${p.ActiveEnterTimestamp}, restarts ${p.NRestarts}\nmemory ${Math.round(p.MemoryCurrent / 1e6)} MB (peak ${Math.round(p.MemoryPeak / 1e6)} MB)\nrelease ${current()}`);
  const u = usage(); console.log(`today (${u.day}, Beijing): ${u.meetings} meetings, ${u.asks} questions, ${u.calls} model calls, $${u.usd.toFixed(4)}`);
  for (const h of (u.history || []).slice(-7)) console.log(`  ${h.day}: ${h.meetings} meetings, ${h.asks} questions, $${h.usd.toFixed(4)}`);
  const ms = existsSync(`${DATA}/meetings`) ? readdirSync(`${DATA}/meetings`).filter((f) => /^[\w-]+\.json$/.test(f)).length : 0; console.log(`stored meetings: ${ms}, ${sh('du', '-sh', DATA).split('\t')[0]}`);
} else if (cmd === 'logs') spawnSync('journalctl', ['-u', UNIT, '-n', String(Number(rest[0]) || 60), '--no-pager', '-o', 'short-iso'], { stdio: 'inherit' });
else if (cmd === 'releases') { const c = current(); for (const r of releases()) console.log(`${r === c ? '* ' : '  '}${r}`); }
else if (cmd === 'rollback') {
  const c = current(), all = releases(), to = rest[0] || all[all.indexOf(c) + 1];
  if (!to || !/^[\w.-]+$/.test(to) || !all.includes(to)) die('no earlier release to go back to');
  const go = (r) => { const t = `${ROOT}/current.new`; spawnSync('rm', ['-f', t]); symlinkSync(`${ROOT}/releases/${r}`, t); renameSync(t, `${ROOT}/current`); copyFileSync(`${ROOT}/releases/${r}/deploy/ember-hub/ember-hub.service`, `/etc/systemd/system/${UNIT}.service`); sh('systemctl', 'daemon-reload'); sh('systemctl', 'restart', UNIT); return up(); };
  if (go(to)) console.log(`now ${to} (was ${c})`); else { go(c); die(`${to} does not answer; stayed on ${c}`); }
} else if (cmd === 'offline') { sh('systemctl', 'disable', '--now', UNIT); console.log('stopped; visitors see a short notice; it stays off after a reboot. Back on: ember-hub-ctl online'); }
else if (cmd === 'online' || cmd === 'restart') { if (cmd === 'online') sh('systemctl', 'enable', '--now', UNIT); else sh('systemctl', 'restart', UNIT); console.log(up() ? 'running' : 'does not answer; see: ember-hub-ctl logs'); }
else if (cmd === 'wipe') {
  if (rest[0] !== '--yes') die('this deletes every meeting and key on the server for good. Repeat with --yes');
  sh('systemctl', 'stop', UNIT); sh('find', DATA, '-mindepth', '1', '-not', '-name', 'usage.json', '-not', '-name', 'ember-identity.json', '-delete'); sh('systemctl', 'start', UNIT); console.log('wiped');
} else { console.log(HELP); process.exit(cmd ? 1 : 0); }
