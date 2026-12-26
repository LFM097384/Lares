// Ember Hub · a new meeting is one decision: record it, or bring a transcript. Everything else is asked when it is needed.
// A file may be dropped anywhere on the page, and text pasted anywhere on it.
import { t } from './i18n.js';
import { h } from './dom.js';
import { S, view, api, ensureKey, errText } from './core.js';
import { recordDoor, recordStep, offered } from './record.js';
import { suggestTitle } from './title.js';
import { calm } from './minutes.js';
import { EASE } from './flip.js';

const rise = (el) => { if (el && !calm()) el.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: EASE }); };

export async function screenNew({ go }) {
  const { importer, readFile, fromFileName, ACCEPT } = await import('./import.js'); // most visitors only read a link: they never load this
  const [{ minutesImporter, looksLikeMinutes, otherLink }, { gate }] = await Promise.all([import('./paste-minutes.js'), import('./split.js')]);
  if (location.pathname !== '/new') return;
  const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const title = h('input', { class: 'input big', id: 'title', placeholder: t('new.mtitlePh'), maxlength: 120, autocomplete: 'off' });
  const date = h('input', { class: 'input', id: 'date', type: 'date', value: today });
  const lang = h('select', { class: 'input', id: 'mlang' }, h('option', { value: 'auto' }, t('new.langAuto')), h('option', { value: 'zh' }, '中文'), h('option', { value: 'en' }, 'English'));
  const ta = h('textarea', { class: 'input', id: 'transcript', placeholder: t('new.pastePh'), 'aria-label': t('new.paste'), spellcheck: 'false' });
  const fileIn = h('input', { type: 'file', accept: ACCEPT, class: 'hidden', id: 'file' });
  const fname = h('p', { class: 'st-file', id: 'fname', hidden: true });
  const detect = h('div', { id: 'detect', 'aria-live': 'polite' });
  const me = h('select', { class: 'input', id: 'me-seat' });
  const go_ = h('button', { class: 'btn primary lg', id: 'process', type: 'button' }, t('new.go'));
  const err = h('div', { class: 'small err-text', role: 'alert' });
  const hint = h('p', { class: 'small muted hint', id: 'title-hint' }, t('new.titleHint'));
  const rest = h('div', { class: 'stack', id: 'new-rest', hidden: true });
  let timer, speakers = [], touched = false, chose = false, dated = false;
  title.oninput = () => { touched = true; hint.textContent = t('new.titleHint'); }; date.oninput = () => { dated = true; };
  me.onchange = () => { chose = true; };
  const setTitle = (s, guessed = false) => { if (touched) return; title.value = s; hint.textContent = t(guessed && s ? 'st.guessed' : 'new.titleHint'); };
  const slot = h('div', { id: 'split-slot', hidden: true }); // one recording, two meetings? (split.js)
  const transcripts = importer({ box: detect, onchange: () => { whoIsMe(); places.reset(); goText(); } }), minutes = minutesImporter({ box: detect, onother: () => { asMinutes = false; preview(); } });
  let imp = transcripts, asMinutes = null; // null: decided from the text
  const places = gate({ slot, title: () => title.value, lead: h('p', { class: 'small', id: 'sp-first' }, t('sp.first')), look: () => api('/api/splits', { method: 'POST', body: { transcript: transcripts.result('').transcript, lang: lang.value } }) });
  const goText = (key) => { go_.textContent = t(key || (imp === minutes ? 'mi.go' : slot.hidden ? 'new.go' : 'sp.go')); mark.hidden = imp === minutes || !slot.hidden; };
  const mark = h('button', { class: 'link small', type: 'button', id: 'split-mark', onclick: async () => { err.textContent = ''; try { await ensureKey(); await places.mark(); } catch (e) { err.textContent = errText(e); } goText(); } }, t('sp.manual'));

  // ---------- the doors ----------
  // First, when the hub offers it (/api/config `attend`): Ember joins the meeting. web/attend.js exports
  //   attendDoor({ go, step }) → an element for the first door, or null: .door-h > h2, .door-p, .attend-go (input + button) and, for
  //   services reached through the user's own account (腾讯会议, 飞书), .attend-accounts with one .way button each.   step(el) puts el in place of this page's content, step(null) brings the doors back.
  const step = (el) => { page.replaceChildren(...(el ? [el] : first)); rise(page.firstChild); scrollTo(0, 0); };
  const attend = S.config?.attend ? await import('./attend.js').then((m) => m.attendDoor({ go, step }), (e) => { console.warn(e); return null; }) : null;
  const rec = recordDoor({ go, onpick: (mode) => { step(recordStep(mode, { go, back: () => step(null) })); page.querySelector('#rec-start')?.focus({ preventScroll: true }); } });
  const pickBtn = h('button', { class: `btn lg ${rec ? '' : 'primary'}`, type: 'button', id: 'pick', onclick: () => fileIn.click() }, t('new.pick'));
  const again = h('button', { class: 'link small quiet', type: 'button', id: 'again', hidden: true, onclick: () => { ta.value = ''; asMinutes = null; fname.hidden = true; preview(); ta.focus(); } }, t('st.other'));
  const bring = h('section', { class: 'door bring', id: 'drop', 'aria-labelledby': 'st-bring' }, h('div', { class: 'door-h' }, h('h2', { id: 'st-bring' }, t('st.bring')), again), h('p', { class: 'door-p' }, t('st.bringNote')), fname, h('div', { class: 'door-go' }, pickBtn, h('span', { class: 'small muted' }, t('st.drop'))), ta);
  attend?.classList.add('door', 'attend');
  const doors = h('div', { class: `doors${rec ? '' : ' one'}` }, attend, rec, bring);
  function brought(on) {
    if (doors.classList.contains('brought') === on) return;
    doors.classList.toggle('brought', on); again.hidden = !on; bring.querySelector('h2').textContent = t(on ? 'st.got' : 'st.bring'); if (on) rise(rest);
  }

  const loadFile = async (f) => {
    if (page.firstChild !== first[0]) page.replaceChildren(...first);
    fname.textContent = f.name; fname.hidden = false; err.textContent = '';
    let text; try { text = await readFile(f); } catch (e) { ta.value = ''; ta.classList.remove('filled'); brought(false); rest.hidden = false; form.hidden = true; imp.say(e.message); return; }
    const said = fromFileName(f.name); ta.value = text; asMinutes = null; preview(said.date, said.title);
  };
  fileIn.onchange = () => { if (fileIn.files[0]) loadFile(fileIn.files[0]); fileIn.value = ''; };

  // ---------- drop and paste anywhere ----------
  const veil = h('div', { class: 'veil', 'aria-hidden': 'true', hidden: true }, h('p', {}, t('st.letGo')));
  const files = (e) => [...e.dataTransfer?.types || []].includes('Files');
  const on = { dragenter: (e) => { if (files(e)) { e.preventDefault(); veil.hidden = false; } }, dragover: (e) => { if (files(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; veil.hidden = false; } },
    dragleave: (e) => { if (!e.relatedTarget) veil.hidden = true; }, drop: (e) => { if (!files(e)) return; e.preventDefault(); veil.hidden = true; const f = e.dataTransfer.files[0]; if (f) loadFile(f); },
    paste: (e) => { const f = e.clipboardData?.files[0], text = e.clipboardData?.getData('text/plain'); if (f && !text) { e.preventDefault(); return loadFile(f); } if (text?.trim() && !/^(TEXTAREA|INPUT)$/.test(e.target.tagName) && !ta.value) { e.preventDefault(); ta.value = text; asMinutes = null; preview(); } } };
  const wire = (add) => { for (const [k, fn] of Object.entries(on)) window[add ? 'addEventListener' : 'removeEventListener'](k, guard.get(fn) || guard.set(fn, (e) => (root.isConnected ? fn(e) : wire(false))).get(fn)); };
  const guard = new Map();

  // ---------- what was brought ----------
  function preview(named = null, fromName = '') { // named: the date in the file name
    err.textContent = ''; places.reset();
    if (!ta.value.trim()) { rest.hidden = true; speakers = []; imp.clear(); ta.classList.remove('filled'); brought(false); setTitle(''); return; }
    imp = asMinutes ?? looksLikeMinutes(ta.value).is ? minutes : transcripts;
    const P = imp.read(ta.value); goText();
    if (imp === transcripts && asMinutes === false) detect.append(otherLink(() => { asMinutes = true; preview(); }));
    const heading = /^\uFEFF?\s*#\s+([^\n(（]{2,90})/.exec(ta.value.slice(0, 400))?.[1]?.trim(); // 纯文本第一行的「# 标题」
    if (imp === minutes && minutes.title()) setTitle(minutes.title()); else if (heading || fromName) setTitle(heading || fromName); else setTitle(suggestTitle(P.lines, { names: P.speakers }), true);
    if (!dated) date.value = named || imp.date() || today;
    whoIsMe(); form.hidden = !imp.ready();
    rest.hidden = false; ta.classList.add('filled'); if (document.activeElement !== ta) ta.classList.add('away'); brought(true);
  }
  function whoIsMe() { // 名字一填好,这里也跟着变
    speakers = imp.speakers();
    const was = chose ? me.value : null;
    me.replaceChildren(h('option', { value: '?', disabled: true, selected: true, hidden: true }, t('new.mePick')), h('option', { value: '' }, t('new.meNone')), ...speakers.map((s) => h('option', { value: s.label }, s.name)));
    const mine = speakers.find((s) => s.label === was) || speakers.find((s) => s.name === S.user?.name); if (mine) me.value = mine.label; else if (was === '') me.value = '';
  }
  // the box gets smaller when it is left, but only after the click that took the focus away: otherwise that click misses its button
  ta.onfocus = () => ta.classList.remove('away'); ta.onblur = () => setTimeout(() => { if (document.activeElement !== ta) ta.classList.add('away'); }, 300);
  ta.oninput = () => { clearTimeout(timer); timer = setTimeout(() => preview(), 350); };
  go_.onclick = async () => {
    err.textContent = '';
    if (!ta.value.trim()) { err.textContent = t('new.needText'); return; }
    const unclear = imp.blocked(); if (unclear) { err.textContent = unclear; (detect.querySelector('input') || ta).focus(); return; }
    if (!title.value.trim()) { err.textContent = t('new.needTitle'); title.focus(); return; }
    if (speakers.length && me.value === '?') { err.textContent = t('new.needMe'); me.focus(); return; }
    go_.disabled = true;
    try {
      await ensureKey();
      let answer = {};
      if (imp === transcripts) { if (slot.hidden) goText('sp.look'); answer = await places.check(); if (!answer) { go_.disabled = false; goText(); return; } }
      const m = await api('/api/meetings', { method: 'POST', body: { title: title.value, date: date.value, lang: lang.value, ...imp.result(me.value), ...answer } });
      go(`/m/${m.id}`);
    } catch (e) { err.textContent = e.code === 'empty_transcript' ? t('new.noSpeakers') : errText(e); go_.disabled = false; goText(); }
  };
  const form = h('div', { class: 'stack st-form' },
    h('div', {}, h('label', { class: 'field', for: 'title' }, t('new.mtitle')), title, hint),
    h('div', { class: 'st-row' }, h('div', {}, h('label', { class: 'field', for: 'me-seat' }, t('new.me')), me, h('p', { class: 'small muted hint' }, t('new.meHint'))), h('div', {}, h('label', { class: 'field', for: 'date' }, t('new.date')), date), h('div', {}, h('label', { class: 'field', for: 'mlang' }, t('new.lang')), lang)),
    slot, h('div', { class: 'row st-go' }, go_, mark, err), h('p', { class: 'small muted', id: 'new-privacy' }, t('new.privacy'), ' ', h('a', { href: '/about', target: '_blank' }, t('new.privacyMore'))));
  rest.append(detect, form);
  const first = [h('header', { class: 'st-h' }, h('h1', {}, t(rec ? 'st.h' : 'new.title')), h('p', { class: 'lead' }, t(offered() ? 'st.lead' : 'new.lead'))), doors, fileIn, rest];
  const page = h('div', { class: 'start' }, first), root = h('div', {}, page, veil);
  view.replaceChildren(root); wire(true);
}
