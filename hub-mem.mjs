import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import * as seal from './ember-hub/server/seal-adapter.mjs';
import { signLogin } from './ember-hub/test/helpers.mjs';
const base = 'https://hub.107-173-80-39.sslip.io'; let cookie = '';
const call = async (p, method = 'GET', body) => { const r = await fetch(base + p, { method, headers: { Origin: base, 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return { status: r.status, data: await r.json().catch(() => ({})) }; };
const me = await seal.generateIdentity({ name: 'me' }), ch = (await call('/api/auth/challenge')).data;
let r = await call('/api/auth/register', 'POST', { identity: seal.publicIdentity(me), challenge: ch.challenge, signature: await signLogin(me, ch.prefix + ch.challenge), code: readFileSync('../e2e.code', 'utf8').trim() }); console.log('login', r.status, r.data.error || ''); if (r.status !== 200) process.exit(1);
const ssh = (cmd) => new Promise((res) => { const p = spawn('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=25', '-o', 'ProxyCommand="D:/Programs/Git/mingw64/bin/connect.exe" -H 127.0.0.1:21808 %h %p', 'ember-test', cmd]); let o = ''; p.stdout.on('data', (d) => (o += d)); p.on('close', () => res(o.trim())); });
const wait = async (id) => { for (;;) { const { status, data } = await call(`/api/meetings/${id}`); if (status >= 400 && status < 500) return { status, error: data.error }; if (data.status && data.status !== 'processing') return data; await new Promise((x) => setTimeout(x, 2000)); } };
const src = readFileSync('ember/seal/demo/kl-weekly.zh.txt', 'utf8').split('\n').filter((l) => /[:：]/.test(l) && !l.startsWith('#'));
let big = ''; for (let i = 1; big.length < 150_000; i++) big += src.map((l) => l.replace(/([:：])/, `$1第${i}组，`)).join('\n') + '\n';
const mem = ssh(`for i in $(seq 1 75); do echo "$(systemctl show ember-hub -p MemoryCurrent --value) $(free -m | awk '/Mem/{print $7}')"; sleep 2; done`);
const t0 = Date.now(); r = await call('/api/meetings', 'POST', { title: 'big', transcript: big }); console.log('big', r.status, r.data.error || '', big.length, 'chars');
if (r.data.id) { const d = await wait(r.data.id); console.log('big done:', d.status, d.error, Math.round((Date.now() - t0) / 1000), 's'); console.log('delete', (await call(`/api/meetings/${r.data.id}`, 'DELETE')).status); }
const rows = (await mem).split('\n').map((l) => l.split(' ').map(Number)); console.log('hub MB max', Math.round(Math.max(...rows.map((x) => x[0])) / 1e6), 'server available MB min', Math.min(...rows.map((x) => x[1])));
// crash in the middle of a run: the service comes back and finishes the meeting
r = await call('/api/meetings', 'POST', { title: 'crash', transcript: src.join('\n') }); await new Promise((x) => setTimeout(x, 4000));
console.log('kill -9:', await ssh('ls /run/ember-hub/meetings | sed "s/^......[^.]*/:id/"; systemctl kill -s KILL ember-hub; sleep 5; systemctl is-active ember-hub; systemctl show ember-hub -p NRestarts --value; journalctl -u ember-hub -n 40 --no-pager -o cat | grep resumed'));
const d = await wait(r.data.id).catch((e) => ({ status: e.message })); console.log('after the crash:', d.status, d.error); console.log('delete', (await call(`/api/meetings/${r.data.id}`, 'DELETE')).status);
console.log(await ssh('ls /run/ember-hub/meetings /var/lib/ember-hub/meetings | wc -l'));

