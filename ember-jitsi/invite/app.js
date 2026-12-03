// ember-jitsi/invite · landing-page script (same origin, no external resources).
// ?code=<invite code> pre-fills the code (shareable link; removed from the address bar right away); ?room= / ?lang= pre-fill too.
(() => {
  const $ = (id) => document.getElementById(id);
  const msg = $('msg');
  const show = (text, kind = '') => { msg.textContent = text; msg.className = kind; };
  const q = new URLSearchParams(location.search);
  if (q.get('code')) $('code').value = q.get('code');
  if (q.get('room')) $('room').value = q.get('room');
  if (['auto', 'zh', 'en'].includes(q.get('lang'))) $('lang').value = q.get('lang');
  if (q.get('demo') === '0') $('demo').checked = false;
  if (q.has('code')) { q.delete('code'); history.replaceState(null, '', location.pathname + (q.toString() ? `?${q}` : '')); }
  const base = location.pathname.replace(/[^/]*$/, '');
  const buttons = ['start', 'invite', 'leave'];
  const busy = (on) => { for (const b of buttons) $(b).disabled = on; };
  let current = null; // room shown in the status panel
  let timer = null;

  async function call(path, payload) {
    const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), credentials: 'same-origin' });
    try { return await r.json(); } catch { return { ok: false, message: `Server returned ${r.status}` }; }
  }

  /// Jitsi URL with the display name and English UI pre-set (URL fragment, never sent to the server)
  function meetingLink(url) {
    const h = [];
    const name = $('name').value.trim();
    if (name) h.push(`userInfo.displayName=${encodeURIComponent(JSON.stringify(name))}`);
    if ($('lang').value !== 'zh') h.push('config.defaultLanguage=%22en%22');
    return h.length ? `${url}#${h.join('&')}` : url;
  }

  const ago = (t, now) => { const s = Math.max(0, Math.round((now - t) / 1000)); return s < 60 ? `${s} s ago` : `${Math.round(s / 60)} min ago`; };
  const DEMO = { off: 'not requested', pending: 'waits until you are in the room', starting: 'joining…', joined: 'joined', waiting: 'joined, waiting for you', speaking: 'speaking now', done: 'finished reading (stays muted)', left: 'left', exited: 'left', unavailable: 'unavailable (server limit)', error: 'failed' };

  async function refresh() {
    if (!current) return;
    try {
      const r = await fetch(`${base}api/status?room=${encodeURIComponent(current)}`);
      const j = await r.json();
      if (!j.ok) return;
      $('panel').hidden = false;
      const link = $('p-link');
      link.textContent = j.meetingUrl; link.href = meetingLink(j.meetingUrl);
      const st = { none: 'not in this room', starting: 'joining…', joined: '✅ in the meeting', stopping: 'leaving…', exited: `left${j.error ? ` (${j.error})` : ''}` }[j.state] ?? j.state;
      $('p-bot').textContent = st;
      const live = j.state === 'joined';
      $('p-asr').textContent = !live ? '–' : (j.lastTranscriptAt && j.now - j.lastTranscriptAt < 60_000 ? `yes (${j.transcripts} segments so far)` : `listening (${j.transcripts ?? 0} segments so far)`);
      $('p-last').textContent = j.lastTranscriptAt ? ago(j.lastTranscriptAt, j.now) : 'none yet';
      $('p-demo').textContent = DEMO[j.demoSpeaker] ?? j.demoSpeaker ?? '–';
      $('leave').disabled = !(j.state === 'joined' || j.state === 'starting');
      if (j.state === 'none' || j.state === 'exited') { clearInterval(timer); timer = null; }
    } catch { /* keep polling */ }
  }
  function watch(room) {
    current = room;
    clearInterval(timer);
    timer = setInterval(refresh, 3000);
    void refresh();
  }

  $('start').addEventListener('click', async () => {
    if (!$('code').value) { show('Please enter the invite code first.', 'err'); $('code').focus(); return; }
    // open the tab now (inside the click), point it at the meeting once the room exists; avoids pop-up blockers
    const tab = window.open('about:blank', '_blank');
    busy(true);
    show('Creating a room and sending Ember in…');
    try {
      const j = await call('api/start', { code: $('code').value, lang: $('lang').value, demo: $('demo').checked });
      if (j.ok) {
        const url = meetingLink(j.meetingUrl);
        $('room').value = j.room;
        watch(j.room);
        if (tab) { tab.location.href = url; show(`Room "${j.room}" is ready and Ember is joining. The meeting opened in a new tab; this page keeps the status.`, 'ok'); }
        else { show('Opening the meeting…', 'ok'); location.href = url; }
      } else { tab?.close(); show(`❌ ${j.message || j.error || 'Something went wrong'}`, 'err'); }
    } catch (err) { tab?.close(); show(`❌ Network error: ${err.message}`, 'err'); }
    busy(false);
  });

  $('f').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!$('room').value.trim()) { show('Please enter a room name or meeting link.', 'err'); $('room').focus(); return; }
    busy(true);
    show('Inviting Ember; this usually takes 5–40 seconds…');
    try {
      const j = await call('api/invite', { room: $('room').value, code: $('code').value, lang: $('lang').value, demo: $('demo').checked });
      if (j.ok && (j.status === 'joined' || j.status === 'already')) { show(`✅ Ember ${j.status === 'already' ? 'was already' : 'is now'} in "${j.room}".`, 'ok'); watch(j.room); }
      else show(`❌ ${j.message || j.error || 'Something went wrong'}`, 'err');
    } catch (err) { show(`❌ Network error: ${err.message}`, 'err'); }
    busy(false);
  });

  $('leave').addEventListener('click', async () => {
    const room = current || $('room').value;
    busy(true);
    show('Asking Ember to leave…');
    try {
      const j = await call('api/leave', { room, code: $('code').value });
      if (j.ok && j.status === 'left') show(`Ember left "${j.room}" (it posted an end-of-meeting receipt in the chat).`, 'ok');
      else if (j.ok && j.status === 'none') show(`Ember is not in "${j.room}".`);
      else if (j.ok) show(`Ember is leaving "${j.room}".`);
      else show(`❌ ${j.message || j.error || 'Something went wrong'}`, 'err');
    } catch (err) { show(`❌ Network error: ${err.message}`, 'err'); }
    busy(false);
    void refresh();
  });

  if ($('room').value.trim()) watch($('room').value.trim());
})();
