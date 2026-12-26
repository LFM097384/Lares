// A Jitsi server for tests, on this computer: serves /config.js and a small stand-in for lib-jitsi-meet with the calls ember-jitsi/page/client.js uses.
// Joining, leaving, names and chat go through this process; the sound goes from browser to browser over real WebRTC, one track per person.
// It stands in for the server only. Ember's own page, its audio tap and everything after it run unchanged.
import http from 'node:http';
import { randomBytes } from 'node:crypto';

function lib() {
  const EV = { connection: { CONNECTION_FAILED: 'cf', CONNECTION_DISCONNECTED: 'cd', CONNECTION_ESTABLISHED: 'ce' }, conference: Object.fromEntries(['CONFERENCE_JOINED', 'CONFERENCE_FAILED', 'KICKED', 'USER_JOINED', 'USER_LEFT', 'DISPLAY_NAME_CHANGED', 'MESSAGE_RECEIVED', 'PRIVATE_MESSAGE_RECEIVED', 'TRACK_ADDED', 'TRACK_REMOVED'].map((k) => [k, k])) };
  class Conference {
    constructor(room) { this.room = room; this.h = {}; this.peers = new Map(); this.name = ''; this.mic = null; }
    on(e, f) { (this.h[e] ||= []).push(f); } emit(e, ...a) { for (const f of this.h[e] || []) f(...a); }
    setDisplayName(n) { this.name = n; } myUserId() { return this.id; }
    getParticipants() { return [...this.peers.values()]; }
    post(o) { return fetch(`/sig?room=${this.room}&id=${this.id}`, { method: 'POST', body: JSON.stringify(o) }); }
    join(password) {
      this.es = new EventSource(`/sig?room=${encodeURIComponent(this.room)}&name=${encodeURIComponent(this.name)}&p=${encodeURIComponent(password || '')}`);
      this.es.onmessage = async ({ data }) => {
        const m = JSON.parse(data);
        if (m.t === 'failed') { this.es.close(); this.emit('CONFERENCE_FAILED', m.why); }
        if (m.t === 'joined') { this.id = m.id; for (const p of m.peers) this.peer(p); this.emit('CONFERENCE_JOINED'); for (const p of m.peers) await this.offer(p.id); }
        if (m.t === 'peer') { const p = this.peer(m); this.emit('USER_JOINED', m.id, p); }
        if (m.t === 'left') { const p = this.peers.get(m.id); this.peers.delete(m.id); p?.pc?.close(); if (p?.track) this.emit('TRACK_REMOVED', p.track); this.emit('USER_LEFT', m.id); }
        if (m.t === 'msg') this.emit(m.to ? 'PRIVATE_MESSAGE_RECEIVED' : 'MESSAGE_RECEIVED', m.from, m.text);
        if (m.t === 'kick') { this.es.close(); this.emit('KICKED'); }
        if (m.t === 'sdp') this.sdp(m);
      };
    }
    peer({ id, name }) { const p = { getId: () => id, getDisplayName: () => name, isHidden: () => false }; this.peers.set(id, p); return p; }
    pc(id) {
      const p = this.peers.get(id); if (p.pc) return p;
      p.pc = new RTCPeerConnection(); p.early = [];
      p.pc.onicecandidate = (e) => e.candidate && / 127\.0\.0\.1 /.test(e.candidate.candidate) && this.post({ t: 'sdp', to: id, ice: e.candidate });
      p.pc.ontrack = (e) => { p.track = { getParticipantId: () => id, getTrackId: () => `${id}-a`, getTrack: () => e.track, isLocal: () => false, getType: () => 'audio' }; this.emit('TRACK_ADDED', p.track); };
      return p;
    }
    send(p) { p.sender ||= p.pc.getTransceivers()[0]; p.sender.direction = 'sendrecv'; if (this.mic) p.sender.sender.replaceTrack(this.mic); }
    async offer(id) { const p = this.pc(id); p.pc.addTransceiver('audio'); this.send(p); await p.pc.setLocalDescription(); this.post({ t: 'sdp', to: id, sdp: p.pc.localDescription }); }
    async sdp({ from, sdp, ice }) {
      const p = this.pc(from); if (ice) { if (p.pc.remoteDescription) p.pc.addIceCandidate(ice); else p.early.push(ice); return; }
      await p.pc.setRemoteDescription(sdp); for (const i of p.early.splice(0)) p.pc.addIceCandidate(i);
      if (sdp.type === 'offer') { this.send(p); await p.pc.setLocalDescription(); this.post({ t: 'sdp', to: from, sdp: p.pc.localDescription }); }
    }
    async addTrack(t) { this.mic = t.track; for (const p of this.peers.values()) if (p.sender) p.sender.sender.replaceTrack(this.mic); }
    sendTextMessage(text) { this.post({ t: 'msg', text }); } sendPrivateTextMessage(to, text) { this.post({ t: 'msg', to, text }); }
    async leave() { this.es.close(); await this.post({ t: 'bye' }); for (const p of this.peers.values()) p.pc?.close(); }
  }
  window.JitsiMeetJS = { init() {}, setLogLevel() {}, logLevels: {}, events: EV,
    JitsiConnection: class { constructor() { this.h = {}; } addEventListener(e, f) { this.h[e] = f; } connect() { setTimeout(() => this.h.ce?.(), 0); } disconnect() {} initJitsiConference(room) { return new Conference(room); } },
    createLocalTracks: async () => [{ track: (await navigator.mediaDevices.getUserMedia({ audio: true })).getAudioTracks()[0], mute: async () => {} }] };
}

/** → { url, kick(room, name), drop(room) (the server goes away), close() }   lobby/password per room: rooms[name] = { password } */
export async function fakeJitsi({ rooms = {} } = {}) {
  const live = new Map(), tell = (res, o) => res.write(`data: ${JSON.stringify(o)}\n\n`), of = (r) => live.get(r) || live.set(r, new Map()).get(r);
  const out = (room, id) => { const r = of(room); if (!r.delete(id)) return; for (const p of r.values()) tell(p.res, { t: 'left', id }); };
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x'), room = u.searchParams.get('room');
    if (u.pathname === '/config.js') return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end("var config = { hosts: { domain: 'x' }, bosh: '/http-bind' };");
    if (u.pathname === '/libs/lib-jitsi-meet.min.js') return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(`(${lib})();`);
    if (u.pathname !== '/sig') return res.writeHead(200, { 'Content-Type': 'text/html' }).end('jitsi');
    if (req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
      const want = rooms[room]?.password; if (want && u.searchParams.get('p') !== want) { tell(res, { t: 'failed', why: 'conference.passwordRequired' }); return; }
      const r = of(room), id = randomBytes(4).toString('hex'), name = u.searchParams.get('name');
      tell(res, { t: 'joined', id, peers: [...r].map(([k, p]) => ({ id: k, name: p.name })) }); for (const p of r.values()) tell(p.res, { t: 'peer', id, name });
      r.set(id, { name, res }); req.on('close', () => out(room, id)); return;
    }
    let s = ''; for await (const c of req) s += c; const m = JSON.parse(s), id = u.searchParams.get('id'); res.end();
    if (m.t === 'bye') return out(room, id);
    for (const [k, p] of of(room)) if (k !== id && (!m.to || m.to === k)) tell(p.res, { ...m, from: id });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://localhost:${server.address().port}`, kick(room, name) { for (const [id, p] of of(room)) if (p.name === name) { tell(p.res, { t: 'kick' }); out(room, id); } }, close: () => { server.closeAllConnections(); server.close(); } };
}
