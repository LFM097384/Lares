// ember-jitsi/invite · 页面脚本(同源,无外部资源)。?room=<名> 预填房间。
(() => {
  const $ = (id) => document.getElementById(id);
  const st = $('status');
  const show = (msg, kind = '') => { st.textContent = msg; st.className = kind; };
  const q = new URLSearchParams(location.search);
  if (q.get('room')) $('room').value = q.get('room');
  if (q.get('lang') && ['auto', 'zh', 'en'].includes(q.get('lang'))) $('lang').value = q.get('lang');
  const base = location.pathname.replace(/[^/]*$/, '');
  const busy = (on) => { $('invite').disabled = on; $('leave').disabled = on; };

  async function call(path, payload) {
    const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), credentials: 'same-origin' });
    let j = {};
    try { j = await r.json(); } catch { j = { ok: false, message: `服务器返回 ${r.status}` }; }
    return j;
  }

  async function refresh() {
    const room = $('room').value.trim();
    if (!room) return;
    try {
      const r = await fetch(`${base}api/status?room=${encodeURIComponent(room)}`);
      const j = await r.json();
      if (j.ok && j.state === 'joined') show(`炉灵已经在会议「${j.room}」里。`, 'ok');
      else if (j.ok && j.state === 'starting') show(`炉灵正在进入会议「${j.room}」…`);
    } catch { /* */ }
  }

  $('f').addEventListener('submit', async (e) => {
    e.preventDefault();
    busy(true);
    show('正在邀请炉灵进会,通常要 10–40 秒…');
    try {
      const j = await call('api/invite', { room: $('room').value, code: $('code').value, lang: $('lang').value });
      if (j.ok && j.status === 'joined') show(`✅ 炉灵已进入会议「${j.room}」。\n在会议聊天里发「@炉灵 同意」后,炉灵才会转写你的发言。`, 'ok');
      else if (j.ok && j.status === 'already') show(`炉灵已经在会议「${j.room}」里了。`, 'ok');
      else show(`❌ ${j.message || j.error || '出错了'}`, 'err');
    } catch (err) { show(`❌ 网络错误:${err.message}`, 'err'); }
    busy(false);
  });

  $('leave').addEventListener('click', async () => {
    busy(true);
    show('正在让炉灵离开…');
    try {
      const j = await call('api/leave', { room: $('room').value, code: $('code').value });
      if (j.ok && j.status === 'left') show(`炉灵已离开会议「${j.room}」(散会回执已发到会议聊天)。`, 'ok');
      else if (j.ok && j.status === 'none') show(`炉灵不在会议「${j.room}」里。`);
      else if (j.ok) show(`炉灵正在离开会议「${j.room}」。`);
      else show(`❌ ${j.message || j.error || '出错了'}`, 'err');
    } catch (err) { show(`❌ 网络错误:${err.message}`, 'err'); }
    busy(false);
  });

  void refresh();
})();
