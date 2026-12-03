// ember-meet · 排障「dump 模式」(EMBER_MEET_DUMP=<dir>)。
// 进会后每 20 s,以及聊天 / 字幕失败时,往 <dir> 写一组文件(同一时间戳前缀):
//   <ts>-<reason>.png            整页截图
//   <ts>-<reason>.controls.json  可见的按钮 / 输入框 / tab / 菜单项:{tag, role, ariaLabel, dataTid, id, title, text(≤40)}
//   <ts>-<reason>.captions.html  字幕容器 outerHTML(≤ 20 KB;没有容器 → 空文件)
// ⚠ 截图和字幕 HTML 里有参会者的名字和原话:只用于本机排障,放在 .data/ 下(不进 git),用完删掉。
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const DUMP_INTERVAL_MS = 20_000;
export const CAPTION_HTML_MAX = 20 * 1024;
const CONTROL_SEL = 'button, input, textarea, select, [role="button"], [role="tab"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="textbox"], [role="combobox"], [role="option"], [contenteditable="true"]';

/// 页面里跑:可见控件清单(纯 DOM,无 Playwright 依赖,方便夹具测试)
export function listControlsInPage(sel) {
  const out = [];
  for (const el of document.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    if (!(r.width > 0 && r.height > 0) || cs.visibility === 'hidden' || cs.display === 'none') continue;
    const txt = String(el.innerText ?? el.value ?? '').replace(/\s+/g, ' ').trim();
    out.push({
      tag: el.tagName.toLowerCase(), role: el.getAttribute('role'), ariaLabel: el.getAttribute('aria-label'),
      dataTid: el.getAttribute('data-tid'), id: el.id || null, title: el.getAttribute('title'),
      placeholder: el.getAttribute('placeholder'), text: txt.slice(0, 40),
    });
  }
  return out;
}

export async function listControls(page) {
  return page.evaluate(`(${listControlsInPage.toString()})(${JSON.stringify(CONTROL_SEL)})`).catch(() => []);
}

export async function captionHtml(page, wrapperSel, max = CAPTION_HTML_MAX) {
  const html = await page.evaluate((s) => document.querySelector(s)?.outerHTML ?? '', wrapperSel).catch(() => '');
  return html.length > max ? html.slice(0, max) : html;
}

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

/**
 * 写一组 dump。失败只记日志,不抛。
 * @returns {Promise<string|null>} 文件名前缀(无目录)
 */
export async function dumpPage(page, dir, { reason = 'tick', captionWrapper = null, log = () => {} } = {}) {
  if (!page || !dir) return null;
  try {
    mkdirSync(dir, { recursive: true });
    const base = `${stamp()}-${String(reason).replace(/[^\w-]+/g, '_').slice(0, 40)}`;
    await page.screenshot({ path: path.join(dir, `${base}.png`), fullPage: false }).catch((e) => log(`dump: 截图失败 ${e.message}`));
    writeFileSync(path.join(dir, `${base}.controls.json`), JSON.stringify(await listControls(page), null, 1));
    writeFileSync(path.join(dir, `${base}.captions.html`), captionWrapper ? await captionHtml(page, captionWrapper) : '');
    return base;
  } catch (e) { log(`dump 失败: ${e.message}`); return null; }
}

/**
 * 定时 + 按事件 dump。失败触发的 dump 同一原因 5 s 内只写一次(聊天失败会连发)。
 * @param {{dir:string, getPage:()=>any, captionWrapper?:string, log?:Function, intervalMs?:number}} o
 */
export function createDumper({ dir, getPage, captionWrapper = null, log = () => {}, intervalMs = DUMP_INTERVAL_MS }) {
  let timer = null;
  const lastBy = new Map();
  let busy = Promise.resolve();
  const run = (reason) => { busy = busy.then(() => dumpPage(getPage(), dir, { reason, captionWrapper, log })).catch(() => null); return busy; };
  return {
    start() { if (timer || !dir) return; log(`dump 模式:每 ${Math.round(intervalMs / 1000)} s 写到 ${dir}`); void run('join'); timer = setInterval(() => { void run('tick'); }, intervalMs); timer.unref?.(); },
    failure(reason) {
      if (!dir) return Promise.resolve(null);
      const now = Date.now();
      if (now - (lastBy.get(reason) ?? 0) < 5000) return busy;
      lastBy.set(reason, now);
      return run(reason);
    },
    stop() { if (timer) { clearInterval(timer); timer = null; } return busy; },
  };
}
