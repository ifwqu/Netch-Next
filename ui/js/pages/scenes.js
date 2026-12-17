/* Scenes — loadout cards + inspector drawer */
import { icon } from '../icons.js';
import { MODE_TYPES, flagOf, parseProcessNames } from '../data.js';
import { store, toggleScene, addScene, updateScene, deleteScene, duplicateScene, addLog } from '../store.js';
import { esc, closeOverlay, confirmDialog, toast } from '../ui.js';
import { bridge } from '../bridge.js';
import { nodeOf, modesOf, nodeBox, latHtml, pageHead, modeBadgeLabel } from './_shared.js';

let filter = 'all';
const ICONS = ['zap', 'shield', 'gamepad', 'globe', 'rocket', 'flame', 'wifi', 'monitor', 'route', 'sparkles'];

function filtered(s) {
  if (filter === 'pinned') return s.scenes.filter((x) => x.pinned);
  return s.scenes;
}

export default {
  html(s) {
    const list = filtered(s);
    const activeId = s.engine.sceneId;
    const pinnedCount = s.scenes.filter((x) => x.pinned).length;

    const cards = list.map((sc) => {
      const n = nodeOf(s, sc);
      const isActive = activeId === sc.id && s.engine.phase !== 'idle';
      const modes = modesOf(s, sc);
      return `<article class="card scene-card ${isActive ? 'running' : ''}" data-id="${sc.id}">
        <div class="sc-head">
          <span class="sc-ico">${icon(sc.icon, 18)}</span>
          <div class="grow">
            <div class="sc-name">${esc(sc.name)}</div>
            <div class="sc-sub">${modes.length} 个模式组合${sc.pinned ? ' · 已固定托盘' : ''}</div>
          </div>
          <div class="right">
            ${isActive ? '<span class="badge badge-volt"><span class="dot dot-ok dot-pulse" style="width:5px;height:5px"></span>运行中</span>' : ''}
            ${sc.hotkey ? `<span class="kbd">${esc(sc.hotkey)}</span>` : ''}
          </div>
        </div>
        ${nodeBox(s, n)}
        <div class="wrap">${modes.map((m) => `<span class="badge ${(MODE_TYPES[m.type] || {}).badge || ''}">${icon((MODE_TYPES[m.type] || {}).icon || 'layers', 11)}${esc(modeBadgeLabel(m, sc))}</span>`).join('') || '<span class="badge badge-warn">未绑定模式</span>'}</div>
        <div class="sc-foot">
          <span class="used">${icon('clock', 12)}${isActive ? '刚刚使用' : esc(sc.lastUsed || '从未使用')}</span>
          <button class="btn btn-sm btn-icon ${sc.pinned ? 'btn-soft' : ''}" data-act="pin" title="${sc.pinned ? '取消固定' : '固定到托盘'}">${icon('pin', 14)}</button>
          <button class="btn btn-sm btn-icon" data-act="dup" title="复制场景">${icon('copy', 14)}</button>
          <button class="btn btn-sm btn-icon" data-act="edit" title="编辑场景">${icon('edit', 14)}</button>
          <button class="btn btn-sm btn-icon" data-act="del" title="删除场景">${icon('trash', 14)}</button>
          <button class="btn btn-sm ${isActive ? 'btn-soft' : 'btn-volt'}" data-act="toggle">${icon(isActive ? 'square' : 'power', 13)}${isActive ? '停止' : '启动'}</button>
        </div>
      </article>`;
    }).join('');

    const newCard = `<button class="scene-new-card" data-act="new">
      <span class="plus">${icon('plus', 19)}</span>
      <span>新建场景</span>
      <span class="tag-mono" style="font-size:10.5px">节点 + 模式 → 一键出击</span>
    </button>`;

    return `
      ${pageHead('场景', '把「节点 + 模式」组合成一张场景卡片：点击即启动，支持快捷键、托盘固定与多模式并发。',
    `<button class="btn btn-ghost" data-act="go-nodes">${icon('download', 15)}导入节点</button><button class="btn btn-volt" data-act="new">${icon('plus', 15)}新建场景</button>`)}
      <div class="chip-row">
        <button class="chip ${filter === 'all' ? 'active' : ''}" data-filter="all">全部 <span class="count">${s.scenes.length}</span></button>
        <button class="chip ${filter === 'pinned' ? 'active' : ''}" data-filter="pinned">${icon('pin', 13)}托盘固定 <span class="count">${pinnedCount}</span></button>
        <span class="tag-mono" style="margin-left:auto">提示：进程 / 网页 / 共享模式可并发叠加，TUN 模式与其它互斥</span>
      </div>
      <div class="scenes-grid stagger">
        ${cards}${filter === 'all' || list.length === 0 ? newCard : ''}
      </div>
      ${list.length === 0 ? `<div class="card empty"><div class="empty-ico">${icon('layers', 26)}</div><h3>还没有${filter === 'pinned' ? '固定在托盘的' : ''}场景</h3><p>新建一个场景，把节点与加速模式绑在一起，之后一键即可出击。</p><button class="btn btn-volt" data-act="new">${icon('plus', 15)}新建场景</button></div>` : ''}`;
  },

  mount(el) {
    el.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => { filter = b.dataset.filter; store.state && location.hash === '#/scenes' && window.__rerender && window.__rerender(); }));
    el.querySelectorAll('[data-act="new"]').forEach((b) => b.addEventListener('click', () => openSceneEditor(null)));
    el.querySelector('[data-act="go-nodes"]')?.addEventListener('click', () => { location.hash = '#/nodes'; });
    el.querySelectorAll('.scene-card').forEach((card) => {
      const id = card.dataset.id;
      card.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        const act = b.dataset.act;
        if (act === 'toggle') return toggleScene(id);
        if (act === 'edit') return openSceneEditor(id);
        if (act === 'dup') { duplicateScene(id); addLog('info', 'scene', '已复制场景'); toast('已复制场景'); return; }
        if (act === 'pin') {
          const sc = store.state.scenes.find((x) => x.id === id);
          if (sc) { updateScene(id, { pinned: !sc.pinned }); toast(sc.pinned ? '已固定到托盘' : '已取消托盘固定', 'info'); }
          return;
        }
        if (act === 'del') {
          const ok = await confirmDialog({ title: '删除场景？', message: '删除后该场景的节点与模式组合将不可恢复。', confirmText: '删除', danger: true });
          if (ok) { deleteScene(id); addLog('info', 'scene', '已删除场景'); toast('场景已删除', 'info'); }
        }
      }));
    });
  },
};

/* ---------------- Scene inspector drawer ---------------- */
export function openSceneEditor(sceneId) {
  const s = store.state;
  const editing = sceneId ? s.scenes.find((x) => x.id === sceneId) : null;
  const draft = editing
    ? { ...JSON.parse(JSON.stringify(editing)), processes: Array.isArray(editing.processes) ? [...editing.processes] : [] }
    : { id: 'sc-' + Math.random().toString(36).slice(2, 8), name: '', icon: 'zap', nodeId: (s.nodes[0] || {}).id || '', modeIds: [], processes: [], hotkey: '', pinned: false, lastUsed: '从未使用' };
  let recording = false;

  const nodeItems = s.nodes.map((n) => `<button type="button" class="pick-item ${n.id === draft.nodeId ? 'active' : ''}" data-node="${n.id}">
      <span class="flag sm">${flagOf(n.cc)}</span>
      <span class="grow"><span style="display:block;font-weight:600">${esc(n.name)}</span><span class="pi-sub">${esc(n.address)}:${n.port}</span></span>
      <span class="proto">${n.protocol}</span>
      <span class="pi-check">${icon('check', 15)}</span>
    </button>`).join('');

  const modeButtons = s.modes.map((m) => {
    const t = MODE_TYPES[m.type] || MODE_TYPES.process;
    return `<button type="button" class="${draft.modeIds.includes(m.id) ? 'active' : ''}" data-mode="${esc(m.id)}" title="${esc(t.label)} · ${esc(m.desc)}">${icon(t.icon, 13)}${esc(m.name)}</button>`;
  }).join('');

  const wrap = document.createElement('div');
  wrap.className = 'drawer-wrap';
  wrap.innerHTML = `
    <aside class="drawer" role="dialog" aria-label="场景编辑器">
      <div class="drawer-head">
        <div><div class="eyebrow">SCENE INSPECTOR</div><h2>${editing ? '编辑场景' : '新建场景'}</h2></div>
        <button class="btn btn-icon btn-ghost" data-close title="关闭">${icon('x', 16)}</button>
      </div>
      <div class="drawer-body">
        <div class="field">
          <label for="sc-name">场景名称</label>
          <input class="input" id="sc-name" maxlength="24" placeholder="自动命名，例如：全局进程 / TUN 绕过局域网与中国" value="${esc(draft.name)}" />
          <div class="help">未手动改写时会按所选加速模式自动命名（不含节点信息），也可以直接输入。</div>
        </div>
        <div class="field">
          <label>场景图标</label>
          <div class="icon-picker">${ICONS.map((ic) => `<button type="button" class="icon-opt ${ic === draft.icon ? 'active' : ''}" data-icon="${ic}">${icon(ic, 17)}</button>`).join('')}</div>
        </div>
        <div class="field">
          <label>加速节点</label>
          <div class="pick-list" id="sc-nodes">${nodeItems || '<div class="t3" style="font-size:12px">暂无节点，请先导入节点</div>'}</div>
        </div>
        <div class="field">
          <label>加速模式 <span class="t3" style="font-weight:400">· 可多选叠加</span></label>
          <div class="mode-pick" id="sc-modes">${modeButtons}</div>
          <div class="help">进程 / 网页 / 共享模式可并发运行；TUN 模式可多选合并路由，但与其它三类互斥。进程模式选中后可在下方指定只代理哪些进程。</div>
        </div>
        <div class="field" id="sc-proc-field" hidden>
          <label for="sc-proc-input">目标进程 <span class="t3" style="font-weight:400">· 只代理这些进程，其余流量直连</span></label>
          <div class="proc-list" id="sc-proc-list"></div>
          <div class="hotkey-input">
            <input class="input mono" id="sc-proc-input" placeholder="进程名，例如 TslGame.exe" maxlength="120" spellcheck="false" autocomplete="off" />
            <button type="button" class="btn btn-sm btn-soft" data-act="add-proc">${icon('plus', 13)}添加</button>
          </div>
          <div class="scan-row">
            <button type="button" class="btn btn-sm btn-ghost" data-act="scan-folder">${icon('folder', 13)}扫描文件夹</button>
            <button type="button" class="btn btn-sm btn-soft" data-act="list-procs">${icon('activity', 13)}运行中的进程</button>
            <span class="t3" style="font-size:11px">商店应用在 WindowsApps 下，用「运行中的进程」或直接输入进程名</span>
          </div>
          <div class="scan-result" id="sc-scan-result" hidden></div>
          <div class="help">回车或逗号分隔可一次添加多个；也可直接粘贴完整路径（自动取文件名），用「扫描文件夹」按目录找 .exe，或用「运行中的进程」直接从正在运行的程序里勾选（商店应用推荐）。「指定进程」模式至少需要填写一个进程名；留空则按所选进程模式的默认范围生效（全局进程 = 所有进程）。</div>
        </div>
        <div class="field">
          <label>全局快捷键</label>
          <div class="hotkey-input">
            <input class="input" id="sc-hotkey" readonly placeholder="点击后按下组合键" value="${esc(draft.hotkey || '')}" />
            <button type="button" class="btn btn-sm btn-ghost" data-act="clear-hk">清除</button>
          </div>
          <div class="help">按下 Ctrl / Alt / Shift + 任意键录制，例如 Ctrl+Alt+1。</div>
        </div>
        <div class="row-between" style="padding:2px 0">
          <div><div class="sl" style="font-size:12.5px;font-weight:600">固定到托盘</div><div class="sd t3" style="font-size:11.5px">在托盘菜单中直接切换该场景</div></div>
          <label class="switch"><input type="checkbox" id="sc-pinned" ${draft.pinned ? 'checked' : ''} /><i></i></label>
        </div>
      </div>
      <div class="drawer-foot">
        <button class="btn btn-ghost" data-close style="flex:1">取消</button>
        <button class="btn btn-volt" data-act="save" style="flex:1.4">${icon('check', 15)}${editing ? '保存修改' : '创建场景'}</button>
      </div>
    </aside>`;

  closeOverlay();
  document.body.appendChild(wrap);
  document.dispatchEvent(new CustomEvent('overlay:opened'));

  const nameEl = wrap.querySelector('#sc-name');
  const hkEl = wrap.querySelector('#sc-hotkey');

  /* ---- auto scene name: derived from the selected modes only (never the node) until the user types ---- */
  let nameTouched = !!editing;
  const suggestName = () => {
    const labels = [...new Set(draft.modeIds.map((id) => {
      const m = s.modes.find((x) => x.id === id);
      return m ? m.name : '';
    }).filter(Boolean))];
    if (!labels.length) return '新场景';
    const joined = labels.slice(0, 2).join(' + ') + (labels.length > 2 ? ` +${labels.length - 2}` : '');
    return joined.slice(0, 24);
  };
  const syncName = () => { if (!nameTouched) nameEl.value = suggestName(); };
  nameEl.addEventListener('input', () => { nameTouched = nameEl.value.trim().length > 0; });
  syncName();

  const close = () => { document.removeEventListener('keydown', onKey, true); wrap.remove(); document.dispatchEvent(new CustomEvent('overlay:closed')); };
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(); });
  wrap.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));

  wrap.querySelectorAll('[data-icon]').forEach((b) => b.addEventListener('click', () => {
    draft.icon = b.dataset.icon;
    wrap.querySelectorAll('[data-icon]').forEach((x) => x.classList.toggle('active', x === b));
  }));
  wrap.querySelectorAll('[data-node]').forEach((b) => b.addEventListener('click', () => {
    draft.nodeId = b.dataset.node;
    wrap.querySelectorAll('[data-node]').forEach((x) => x.classList.toggle('active', x === b));
    syncName();
  }));
  /* ---- target processes: only proxy the processes the user names ---- */
  const procField = wrap.querySelector('#sc-proc-field');
  const procInput = wrap.querySelector('#sc-proc-input');
  const procList = wrap.querySelector('#sc-proc-list');
  const hasProcessMode = () => draft.modeIds.some((id) => String(id).startsWith('process/'));
  const hasCustomMode = () => draft.modeIds.includes('process/Custom');

  const renderProcs = () => {
    if (!draft.processes.length) {
      procList.innerHTML = `<span class="t3" style="font-size:11.5px">${hasCustomMode() ? '尚未指定进程（必填）' : '尚未指定进程 · 留空则按所选进程模式的默认范围生效'}</span>`;
      return;
    }
    procList.innerHTML = draft.processes.map((p, i) => `<span class="proc-chip"><span class="mono">${esc(p)}</span><button type="button" data-rm-proc="${i}" title="移除 ${esc(p)}">${icon('x', 11)}</button></span>`).join('');
    procList.querySelectorAll('[data-rm-proc]').forEach((b) => b.addEventListener('click', () => {
      draft.processes.splice(Number(b.dataset.rmProc), 1);
      renderProcs();
    }));
  };
  const syncProcField = () => {
    procField.hidden = !hasProcessMode();
    if (!procField.hidden) renderProcs();
  };
  const addProcInput = () => {
    const names = parseProcessNames(procInput.value);
    if (!names.length) { procInput.focus(); return; }
    let added = 0;
    for (const n of names) {
      if (!draft.processes.some((x) => x.toLowerCase() === n.toLowerCase())) { draft.processes.push(n); added += 1; }
    }
    procInput.value = '';
    procInput.style.borderColor = '';
    renderProcs();
    if (!added) toast('该进程已在列表中', 'info');
    procInput.focus();
  };
  procInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); addProcInput(); }
  });
  procInput.addEventListener('input', () => { procInput.style.borderColor = ''; });
  wrap.querySelector('[data-act="add-proc"]').addEventListener('click', addProcInput);
  syncProcField();

  /* ---- scan a folder for .exe files and add them as target processes ---- */
  const scanBox = wrap.querySelector('#sc-scan-result');
  let scanFound = [];
  let scanDir = '';
  let scanMode = 'folder'; /* 'folder' (.exe scan) | 'procs' (running processes) */
  const closeScan = () => { scanBox.hidden = true; scanBox.innerHTML = ''; scanFound = []; scanDir = ''; scanMode = 'folder'; };
  const updateScanCount = () => {
    const c = scanBox.querySelector('[data-scan-count]');
    if (c) c.textContent = String(scanFound.filter((x) => x.on).length);
  };
  const renderScan = () => {
    scanBox.hidden = false;
    const headText = scanMode === 'procs'
      ? `运行中的进程：共 ${scanFound.length} 个 · 已选 <span data-scan-count>${scanFound.filter((x) => x.on).length}</span> 个（只勾选需要走代理的程序）`
      : `在 <span class="mono">${esc(scanDir)}</span> 找到 ${scanFound.length} 个 .exe · 已选 <span data-scan-count>${scanFound.filter((x) => x.on).length}</span> 个`;
    scanBox.innerHTML = `
      <div class="scan-head"><span class="grow">${headText}</span><button type="button" class="btn btn-sm btn-ghost" data-act="scan-all">全选 / 反选</button></div>
      <div class="scan-list">${scanFound.map((x, i) => `<label class="scan-item ${x.on ? 'on' : ''}"><input type="checkbox" data-scan-i="${i}" ${x.on ? 'checked' : ''} /><span>${esc(x.name)}</span></label>`).join('')}</div>
      <div class="scan-foot"><button type="button" class="btn btn-sm btn-ghost" data-act="scan-cancel">取消</button><button type="button" class="btn btn-sm btn-volt" data-act="scan-add">${icon('plus', 13)}添加所选</button></div>`;
    scanBox.querySelectorAll('[data-scan-i]').forEach((cb) => cb.addEventListener('change', () => {
      const item = scanFound[Number(cb.dataset.scanI)];
      if (!item) return;
      item.on = cb.checked;
      cb.closest('.scan-item')?.classList.toggle('on', cb.checked);
      updateScanCount();
    }));
    scanBox.querySelector('[data-act="scan-all"]')?.addEventListener('click', () => {
      const allOn = scanFound.every((x) => x.on);
      scanFound.forEach((x) => { x.on = !allOn; });
      renderScan();
    });
    scanBox.querySelector('[data-act="scan-cancel"]')?.addEventListener('click', closeScan);
    scanBox.querySelector('[data-act="scan-add"]')?.addEventListener('click', () => {
      const modeWas = scanMode;
      let added = 0;
      for (const x of scanFound) {
        if (!x.on) continue;
        const nm = x.name;
        if (!draft.processes.some((p) => p.toLowerCase() === nm.toLowerCase())) { draft.processes.push(nm); added += 1; }
      }
      renderProcs();
      closeScan();
      if (added) toast(`已从${modeWas === 'procs' ? '运行中的进程' : '文件夹'}添加 ${added} 个进程`, 'ok');
      else toast('所选进程已全部在列表中', 'info');
    });
  };
  wrap.querySelector('[data-act="scan-folder"]').addEventListener('click', async () => {
    try {
      const dir = await bridge.pickFolder();
      if (!dir) return;
      const names = await bridge.scanFolder(dir);
      if (!names || !names.length) { closeScan(); toast('该文件夹下没有找到 .exe 文件', 'warn'); return; }
      scanMode = 'folder';
      scanDir = dir;
      scanFound = names.map((nm) => ({ name: nm, on: true }));
      renderScan();
    } catch (e) {
      closeScan();
      toast(`扫描文件夹失败：${e && e.message ? e.message : String(e)}`, 'danger');
    }
  });
  wrap.querySelector('[data-act="list-procs"]').addEventListener('click', async () => {
    try {
      const names = await bridge.listProcesses();
      if (!names || !names.length) { closeScan(); toast('没有枚举到运行中的进程', 'warn'); return; }
      scanMode = 'procs';
      scanDir = '';
      scanFound = names.map((nm) => ({ name: nm, on: false }));
      renderScan();
    } catch (e) {
      closeScan();
      toast(`枚举进程失败：${e && e.message ? e.message : String(e)}`, 'danger');
    }
  });

  wrap.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
    const id = b.dataset.mode;
    if (draft.modeIds.includes(id)) draft.modeIds = draft.modeIds.filter((x) => x !== id);
    else draft.modeIds.push(id);
    b.classList.toggle('active', draft.modeIds.includes(id));
    syncProcField();
    syncName();
    if (id === 'process/Custom' && draft.modeIds.includes(id)) setTimeout(() => procInput.focus(), 30);
  }));

  hkEl.addEventListener('click', () => {
    recording = true;
    hkEl.value = '';
    hkEl.placeholder = '请按下组合键…';
    hkEl.style.borderColor = 'var(--volt)';
  });
  wrap.querySelector('[data-act="clear-hk"]').addEventListener('click', () => { draft.hotkey = ''; hkEl.value = ''; recording = false; });
  wrap.querySelector('#sc-pinned').addEventListener('change', (e) => { draft.pinned = e.target.checked; });

  function onKey(e) {
    if (e.key === 'Escape') {
      if (recording) { recording = false; hkEl.value = draft.hotkey || ''; hkEl.placeholder = '点击后按下组合键'; hkEl.style.borderColor = ''; e.preventDefault(); e.stopPropagation(); }
      else close();
      return;
    }
    if (!recording) return;
    e.preventDefault(); e.stopPropagation();
    if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return;
    const parts = [];
    if (e.ctrlKey) parts.push('Ctrl');
    if (e.altKey) parts.push('Alt');
    if (e.shiftKey) parts.push('Shift');
    const k = e.key.length === 1 ? e.key.toUpperCase() : e.key;
    parts.push(k);
    draft.hotkey = parts.join('+');
    hkEl.value = draft.hotkey;
    hkEl.placeholder = '点击后按下组合键';
    hkEl.style.borderColor = '';
    recording = false;
  }
  document.addEventListener('keydown', onKey, true);

  wrap.querySelector('[data-act="save"]').addEventListener('click', () => {
    /* flush whatever is still sitting in the process input before validating */
    if (!procField.hidden && procInput.value.trim()) addProcInput();
    draft.name = nameEl.value.trim() || suggestName();
    nameEl.value = draft.name;
    if (!draft.name) { nameEl.focus(); nameEl.style.borderColor = 'var(--danger)'; toast('请填写场景名称', 'warn'); return; }
    if (!draft.nodeId) { toast('请选择一个加速节点', 'warn'); return; }
    if (!draft.modeIds.length) { toast('至少选择一个加速模式', 'warn'); return; }
    if (hasCustomMode() && !draft.processes.length) {
      procInput.focus();
      procInput.style.borderColor = 'var(--danger)';
      toast('「指定进程」模式需要填写至少一个进程名（例如 TslGame.exe）', 'warn');
      return;
    }
    if (editing) { updateScene(editing.id, draft); addLog('ok', 'scene', `场景「${draft.name}」已更新${draft.processes.length ? ` · 目标进程 ${draft.processes.join(', ')}` : ''}`); toast('场景已保存'); }
    else { addScene(draft); addLog('ok', 'scene', `已创建场景「${draft.name}」${draft.processes.length ? ` · 目标进程 ${draft.processes.join(', ')}` : ''}`); toast('场景已创建'); }
    close();
  });

  setTimeout(() => nameEl.focus(), 60);
}
