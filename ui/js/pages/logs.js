/* Logs — terminal-style live log */
import { icon } from '../icons.js';
import { store, update, addLog } from '../store.js';
import { esc, copyText, toast } from '../ui.js';
import { pageHead } from './_shared.js';

let level = 'all';
let q = '';
const LV = { info: 'INFO', warn: 'WARN', error: 'ERROR', debug: 'DEBUG', ok: 'OK' };

function highlight(text, needle) {
  const safe = esc(text);
  if (!needle) return safe;
  const escNeedle = esc(needle).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  try { return safe.replace(new RegExp(escNeedle, 'gi'), (m) => `<mark>${m}</mark>`); } catch { return safe; }
}

export default {
  html(s) {
    const list = s.logs.filter((l) => {
      const okL = level === 'all' || l.level === level;
      return okL && (!q || l.msg.toLowerCase().includes(q.toLowerCase()) || l.source.includes(q.toLowerCase()));
    });
    const counts = { warn: 0, error: 0 };
    s.logs.forEach((l) => { if (counts[l.level] != null) counts[l.level]++; });

    const rows = list.map((l) => `<div class="log-line ${l.level}">
        <span class="lt">${l.ts}</span>
        <span class="ll">${LV[l.level] || 'INFO'}</span>
        <span class="ls">[${esc(l.source)}]</span>
        <span class="lm">${highlight(l.msg, q)}</span>
      </div>`).join('');

    return `
      ${pageHead('日志', '引擎、核心、驱动与测速日志集中输出；支持级别过滤、关键词高亮与一键复制。',
    `<button class="btn btn-ghost" data-act="copy">${icon('copy', 15)}复制</button><button class="btn btn-ghost" data-act="clear">${icon('trash', 15)}清空</button>`)}
      <div class="log-toolbar">
        <div class="chip-row">
          <button class="chip ${level === 'all' ? 'active' : ''}" data-level="all">全部 <span class="count">${s.logs.length}</span></button>
          <button class="chip ${level === 'info' ? 'active' : ''}" data-level="info">INFO</button>
          <button class="chip ${level === 'ok' ? 'active' : ''}" data-level="ok">OK</button>
          <button class="chip ${level === 'debug' ? 'active' : ''}" data-level="debug">DEBUG</button>
          <button class="chip ${level === 'warn' ? 'active' : ''}" data-level="warn">WARN <span class="count">${counts.warn}</span></button>
          <button class="chip ${level === 'error' ? 'active' : ''}" data-level="error">ERROR <span class="count">${counts.error}</span></button>
        </div>
        <div class="grow"></div>
        <div class="search">${icon('search', 15)}<input class="input" id="log-search" placeholder="搜索日志…" value="${esc(q)}" /></div>
        <span class="tag-mono">${list.length} 行</span>
      </div>
      <div class="log-term" id="log-term">
        ${rows || `<div class="log-line"><span class="lt">--:--:--</span><span class="ll" style="color:#8A8A94">INFO</span><span class="ls">[log]</span><span class="lm" style="color:#71717A">没有匹配的日志记录</span></div>`}
      </div>`;
  },

  mount(el) {
    const rerender = () => window.__rerender && window.__rerender();
    el.querySelectorAll('[data-level]').forEach((b) => b.addEventListener('click', () => { level = b.dataset.level; rerender(); }));
    const search = el.querySelector('#log-search');
    const applySearch = () => { q = search.value; rerender(); };
    search?.addEventListener('input', (e) => { if (!e.isComposing) applySearch(); });
    search?.addEventListener('compositionend', applySearch);
    el.querySelector('[data-act="copy"]')?.addEventListener('click', async () => {
      const text = store.state.logs.map((l) => `${l.ts} ${LV[l.level] || 'INFO'} [${l.source}] ${l.msg}`).join('\n');
      await copyText(text);
      toast('日志已复制到剪贴板');
    });
    el.querySelector('[data-act="clear"]')?.addEventListener('click', () => {
      update((s) => { s.logs = []; });
      addLog('info', 'log', '日志已清空');
      toast('日志已清空', 'info');
    });
    const term = el.querySelector('#log-term');
    if (term) term.scrollTop = term.scrollHeight;
  },
};
