/* Modes — acceleration modes catalog */
import { icon } from '../icons.js';
import { MODE_TYPES } from '../data.js';
import { store, setModeEnabled, addLog } from '../store.js';
import { esc, toast } from '../ui.js';
import { pageHead } from './_shared.js';

let filter = 'all';

export default {
  html(s) {
    const counts = {};
    Object.keys(MODE_TYPES).forEach((k) => { counts[k] = s.modes.filter((m) => m.type === k); });
    const list = filter === 'all' ? s.modes : s.modes.filter((m) => m.type === filter);

    const typeCards = Object.values(MODE_TYPES).map((t) => {
      const all = counts[t.key] || [];
      const on = all.filter((m) => m.enabled).length;
      return `<button class="card kpi ${t.key === 'process' ? 'volt' : t.key === 'tun' ? 'cyan' : t.key === 'share' ? 'warn' : ''}" data-type="${t.key}" style="text-align:left;cursor:pointer;${filter === t.key ? 'border-color:var(--volt)' : ''}">
        <span class="kpi-ico">${icon(t.icon, 17)}</span>
        <div class="grow"><div class="kl">${t.label} <span class="tag-mono" style="font-size:9.5px">${t.en}</span></div><div class="kv" style="font-size:15px">${on}<small>/ ${all.length} 启用</small></div></div>
        ${icon('chevron-right', 15, 't3')}
      </button>`;
    }).join('');

    const cards = list.map((m) => {
      const t = MODE_TYPES[m.type] || MODE_TYPES.process;
      return `<article class="card mode-card ${m.enabled ? '' : 'off'}" data-mode="${esc(m.id)}">
        <div class="mode-head">
          <span class="mode-ico">${icon(t.icon, 18)}</span>
          <div class="grow"><div class="mode-name">${esc(m.name)}</div><div class="mode-cat">${t.label} · ${t.en}</div></div>
          <span class="badge ${t.badge}">${t.label}</span>
        </div>
        <div class="mode-desc">${esc(m.desc)}</div>
        <div class="mode-meta">${m.tags.map((tag) => `<span class="badge badge-outline">${esc(tag)}</span>`).join('')}<span class="badge badge-outline">${m.builtin ? '内置' : '自定义'}</span></div>
        <div class="mode-foot">
          <span>${m.builtin ? '内置预设' : '自定义模式'}</span>
          <span class="t3">·</span>
          <span class="mono truncate" style="font-size:10.5px">${esc(m.id)}</span>
          <label class="switch" title="${m.enabled ? '停用' : '启用'}"><input type="checkbox" data-toggle="${esc(m.id)}" ${m.enabled ? 'checked' : ''} /><i></i></label>
        </div>
      </article>`;
    }).join('');

    return `
      ${pageHead('模式', '四种加速模式覆盖 PC 游戏、主机与日常网页：进程、TUN、共享与网页代理，可按场景自由组合；进程模式可在场景里指定只代理哪些进程。',
    `<button class="btn btn-ghost" data-act="reload">${icon('refresh', 15)}重新加载模式</button><button class="btn btn-volt" data-act="new-mode">${icon('plus', 15)}新建进程模式</button>`)}
      <section class="card modes-guide">
        <div class="guide-steps">
          <div class="guide-step"><b>1</b><div><div class="sl">本页开关：启用 / 停用预设</div><div class="sd">停用的模式不会出现在场景编辑器和首次向导的可选列表里，预设本身不会被删除。</div></div></div>
          <div class="guide-step"><b>2</b><div><div class="sl">到「场景」里组合使用</div><div class="sd">新建或编辑场景 → 选节点 + 勾选模式：进程 / 网页 / 共享可叠加并发，TUN 可多选但与其他三类互斥。</div></div></div>
          <div class="guide-step"><b>3</b><div><div class="sl">启动场景即生效</div><div class="sd">在场景卡、总览电源键或托盘一键启停；进程模式可在场景里指定只代理哪些进程。</div></div></div>
        </div>
        <button class="btn btn-soft btn-sm" data-act="go-scenes">${icon('layers', 13)}去场景页使用</button>
      </section>
      <div class="kpi-row stagger">${typeCards}</div>
      <div class="chip-row">
        <button class="chip ${filter === 'all' ? 'active' : ''}" data-filter="all">全部 <span class="count">${s.modes.length}</span></button>
        ${Object.values(MODE_TYPES).map((t) => `<button class="chip ${filter === t.key ? 'active' : ''}" data-filter="${t.key}">${t.label} <span class="count">${(counts[t.key] || []).length}</span></button>`).join('')}
        <span class="tag-mono" style="margin-left:auto">模式文件位于 mode/ 目录 · 支持热规则与按场景叠加</span>
      </div>
      <div class="modes-grid stagger">${cards}</div>`;
  },

  mount(el) {
    const rerender = () => window.__rerender && window.__rerender();
    el.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => { filter = b.dataset.filter; rerender(); }));
    el.querySelectorAll('[data-type]').forEach((b) => b.addEventListener('click', () => { filter = filter === b.dataset.type ? 'all' : b.dataset.type; rerender(); }));
    el.querySelectorAll('[data-toggle]').forEach((inp) => inp.addEventListener('change', () => {
      const id = inp.dataset.toggle;
      setModeEnabled(id, inp.checked);
      const m = store.state.modes.find((x) => x.id === id);
      addLog('info', 'mode', `${inp.checked ? '启用' : '停用'}模式：${m ? m.name : id}`);
      toast(`${m ? m.name : id} 已${inp.checked ? '启用' : '停用'}`, inp.checked ? 'ok' : 'info');
    }));
    el.querySelector('[data-act="reload"]')?.addEventListener('click', () => { addLog('info', 'mode', '模式列表为内置预设，暂不支持外部模式文件'); toast('模式列表为内置预设，暂不支持外部模式文件', 'info'); });
    el.querySelector('[data-act="go-scenes"]')?.addEventListener('click', () => { location.hash = '#/scenes'; });
    el.querySelector('[data-act="new-mode"]')?.addEventListener('click', () => { addLog('info', 'mode', '打开进程模式编辑器（尚未实现）'); toast('自定义模式编辑器尚未实现：可在「场景」里选择「指定进程」并填写要代理的进程', 'info'); });
  },
};
