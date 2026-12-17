/* Netch Next — app shell: dock, topbar, router, command palette, wizard */
import { icon } from './icons.js';
import { WIZARD_MODES, parseProcessNames } from './data.js';
import { bridge } from './bridge.js';
import {
  store, initStore, subscribe, applyTheme, toggleTheme, activeScene,
  toggleScene, pingAll, commitImport, previewImport, addScene, addLog,
} from './store.js';
import { esc, closeOverlay, toast, debounce, setOverlayCloser } from './ui.js';

import overview from './pages/overview.js';
import scenes from './pages/scenes.js';
import nodes from './pages/nodes.js';
import modes from './pages/modes.js';
import connections from './pages/connections.js';
import logs from './pages/logs.js';
import downloads from './pages/downloads.js';
import settings from './pages/settings.js';
import about from './pages/about.js';
import { openSceneEditor } from './pages/scenes.js';
import { openImportModal } from './pages/nodes.js';

window.__bridge = bridge;

const ROUTES = {
  overview: { title: '总览', crumb: 'OVERVIEW', icon: 'gauge', page: overview, nav: 'main' },
  scenes: { title: '场景', crumb: 'SCENES', icon: 'layers', page: scenes, nav: 'main' },
  nodes: { title: '节点', crumb: 'NODES', icon: 'globe', page: nodes, nav: 'main' },
  modes: { title: '模式', crumb: 'MODES', icon: 'sliders', page: modes, nav: 'main' },
  connections: { title: '连接', crumb: 'CONNECTIONS', icon: 'activity', page: connections, nav: 'main' },
  logs: { title: '日志', crumb: 'LOGS', icon: 'terminal', page: logs, nav: 'util' },
  downloads: { title: '下载', crumb: 'DOWNLOADS', icon: 'download', page: downloads, nav: 'util' },
  settings: { title: '设置', crumb: 'SETTINGS', icon: 'settings', page: settings, nav: 'util' },
  about: { title: '关于', crumb: 'ABOUT', icon: 'info', page: about, nav: 'util' },
};

let currentRoute = null;
let dockSig = '';

const $ = (sel) => document.querySelector(sel);
const parseRoute = () => {
  const name = (location.hash || '').replace(/^#\/?/, '').split('?')[0] || 'overview';
  return ROUTES[name] ? name : 'overview';
};

/* ---------------- Dock ---------------- */
function dockItem(key) {
  const r = ROUTES[key];
  const running = store.state.engine.phase === 'running';
  return `<button class="dock-item ${currentRoute === key ? 'active' : ''}" data-route="${key}" title="${r.title}">
    ${key === 'overview' && running ? '<span class="dock-badge run"></span>' : ''}
    ${icon(r.icon, 20)}<span class="dock-lbl">${r.title}</span>
  </button>`;
}

function renderDock(force = false) {
  const sig = `${currentRoute}|${store.state.engine.phase}`;
  if (!force && sig === dockSig) return;
  dockSig = sig;
  const theme = store.state.settings.theme;
  const dark = document.documentElement.dataset.theme === 'dark';
  const dock = $('#dock');
  dock.innerHTML = `
    <div class="dock-logo" title="Netch Next"><img src="logo.png" alt="" width="22" height="22" draggable="false" /></div>
    <nav class="dock-nav">
      ${['overview', 'scenes', 'nodes', 'modes', 'connections'].map(dockItem).join('')}
      <div class="dock-divider"></div>
      ${['logs', 'downloads', 'settings', 'about'].map(dockItem).join('')}
    </nav>
    <div class="dock-foot">
      <button class="dock-item" id="dockTheme" title="切换深浅色主题（当前：${theme === 'auto' ? '跟随系统' : dark ? '曜石深色' : '晨雾浅色'}）">${icon(dark ? 'sun' : 'moon', 20)}<span class="dock-lbl">${theme === 'auto' ? '自动' : '主题'}</span></button>
    </div>`;
  dock.querySelectorAll('[data-route]').forEach((b) => b.addEventListener('click', () => { location.hash = '#/' + b.dataset.route; }));
  dock.querySelector('#dockTheme').addEventListener('click', () => { toggleTheme(); renderDock(true); renderTopbar(); });
}

/* ---------------- Topbar ---------------- */
function renderTopbar() {
  const r = ROUTES[currentRoute] || ROUTES.overview;
  const dark = document.documentElement.dataset.theme === 'dark';
  const tb = $('#topbar');
  tb.innerHTML = `
    <div class="tb-head" data-tauri-drag-region>
      <span class="tb-title" data-tauri-drag-region>${r.title}</span>
      <span class="tb-crumb" data-tauri-drag-region>NETCH <b>/</b> ${r.crumb}</span>
    </div>
    <div class="tb-spacer" data-tauri-drag-region></div>
    <button class="tb-cmd" id="cmdBtn" title="命令面板 (Ctrl+K)">${icon('search', 15)}<span class="tb-cmd-label">搜索或跳转…</span><span class="kbd">Ctrl K</span></button>
    <button class="tb-pill" id="tbStatus" title="引擎状态"></button>
    <button class="tb-icon" id="tbTheme" title="切换深浅色主题">${icon(dark ? 'sun' : 'moon', 17)}</button>
    <div class="tb-sep"></div>
    <div class="win-ctrls">
      <button class="win-btn" id="winMin" title="最小化">${icon('minus', 15)}</button>
      <button class="win-btn" id="winMax" title="最大化">${icon('square', 13)}</button>
      <button class="win-btn close" id="winClose" title="关闭">${icon('x', 15)}</button>
    </div>`;
  $('#cmdBtn').addEventListener('click', openPalette);
  $('#tbTheme').addEventListener('click', () => { toggleTheme(); renderDock(true); renderTopbar(); });
  $('#winMin').addEventListener('click', () => bridge.win.minimize());
  $('#winMax').addEventListener('click', () => bridge.win.toggleMaximize());
  $('#winClose').addEventListener('click', () => { if (store.state.settings.closeToTray) bridge.win.close(); else bridge.quit(); });
  updateTopbarStatus();
}

function updateTopbarStatus() {
  const el = $('#tbStatus');
  if (!el) return;
  const s = store.state;
  const e = s.engine;
  const running = e.phase === 'running';
  const map = { idle: '待机', starting: '启动中…', running: '加速中', stopping: '停止中…' };
  const lat = running ? s.telemetry.latency : null;
  el.className = `tb-pill ${running ? 'run' : ''}`;
  el.innerHTML = `<span class="dot"></span><span>${map[e.phase] || '待机'}</span>${lat ? `<span class="num">${lat} ms</span>` : ''}`;
}

/* ---------------- Router / render ---------------- */
function fullRerender() {
  const route = ROUTES[currentRoute];
  const stage = $('#stage');
  const root = stage.firstElementChild;
  if (!route || !root) return;
  const ae = document.activeElement;
  const id = ae && ae.id && root.contains(ae) ? ae.id : null;
  const ss = id ? ae.selectionStart : null;
  const se = id ? ae.selectionEnd : null;
  const scroll = stage.scrollTop;
  root.innerHTML = route.page.html(store.state);
  root.classList.add('no-anim');
  route.page.mount && route.page.mount(root);
  if (id) {
    const n = document.getElementById(id);
    if (n) { n.focus(); try { n.setSelectionRange(ss, se); } catch { /* not a text input */ } }
  }
  stage.scrollTop = scroll;
  updateTopbarStatus();
  renderDock();
}

window.__rerender = fullRerender;

function onStoreChange(s, topic) {
  const route = ROUTES[currentRoute];
  const stage = $('#stage');
  const root = stage.firstElementChild;
  if (!route || !root) return;
  /* Telemetry ticks only touch live numbers: let the page patch itself if it can,
     otherwise just refresh the topbar pill — never rebuild the whole page each second. */
  if (topic === 'telemetry') {
    if (route.page.patch) route.page.patch(root, store.state);
    updateTopbarStatus();
    return;
  }
  if (route.page.patch && route.page.patch(root, store.state)) {
    updateTopbarStatus();
    renderDock();
    return;
  }
  fullRerender();
}

function renderRoute(animate = true) {
  const name = parseRoute();
  const route = ROUTES[name];
  const stage = $('#stage');
  currentRoute = name;
  /* jump to top instantly — the stage has scroll-behavior:smooth, which would animate route changes */
  const prevBehavior = stage.style.scrollBehavior;
  stage.style.scrollBehavior = 'auto';
  stage.scrollTop = 0;
  stage.style.scrollBehavior = prevBehavior;
  stage.innerHTML = `<div class="page ${animate ? 'page-enter' : ''}">${route.page.html(store.state)}</div>`;
  route.page.mount && route.page.mount(stage.firstElementChild);
  renderDock();
  renderTopbar();
}

/* ---------------- Command palette ---------------- */
function paletteItems(query) {
  const s = store.state;
  const items = [];
  const q = query.trim().toLowerCase();
  const match = (t) => !q || t.toLowerCase().includes(q);
  for (const [key, r] of Object.entries(ROUTES)) {
    if (match(r.title + ' ' + r.crumb)) items.push({ group: '页面', icon: r.icon, label: `前往 ${r.title}`, sub: r.crumb, run: () => { location.hash = '#/' + key; } });
  }
  for (const sc of s.scenes) {
    if (match(sc.name)) {
      const active = s.engine.sceneId === sc.id && s.engine.phase !== 'idle';
      items.push({ group: '场景', icon: sc.icon, label: `${active ? '停止' : '启动'}「${sc.name}」`, sub: sc.hotkey || '场景', run: () => toggleScene(sc.id) });
    }
  }
  const acts = [
    { icon: 'moon', label: '切换深浅色主题', sub: '外观', run: () => { toggleTheme(); renderDock(true); renderTopbar(); } },
    { icon: 'refresh', label: '全部节点测速', sub: '节点', run: () => { location.hash = '#/nodes'; pingAll(); } },
    { icon: 'plus', label: '新建场景', sub: '场景', run: () => openSceneEditor(null) },
    { icon: 'download', label: '导入节点', sub: '节点', run: () => openImportModal() },
    { icon: 'rocket', label: '重新打开首次向导', sub: '引导', run: () => openWizard() },
    { icon: 'terminal', label: '打开日志', sub: '诊断', run: () => { location.hash = '#/logs'; } },
  ];
  for (const a of acts) if (match(a.label)) items.push({ group: '操作', ...a });
  return items;
}

function openPalette() {
  closeOverlay();
  const wrap = document.createElement('div');
  wrap.className = 'palette-wrap';
  wrap.innerHTML = `
    <div class="palette" role="dialog" aria-label="命令面板">
      <div class="palette-input">${icon('search', 17)}<input id="pal-input" placeholder="搜索页面、场景或操作…" autocomplete="off" spellcheck="false" /></div>
      <div class="palette-list" id="pal-list"></div>
      <div class="palette-foot"><span><span class="kbd">↑↓</span> 选择</span><span><span class="kbd">Enter</span> 执行</span><span><span class="kbd">Esc</span> 关闭</span></div>
    </div>`;
  document.body.appendChild(wrap);
  document.dispatchEvent(new CustomEvent('overlay:opened'));

  const input = wrap.querySelector('#pal-input');
  const listEl = wrap.querySelector('#pal-list');
  let items = [];
  let active = 0;

  const renderList = () => {
    const groups = [];
    items.forEach((it, idx) => {
      let g = groups.find((x) => x.name === it.group);
      if (!g) { g = { name: it.group, items: [] }; groups.push(g); }
      g.items.push({ ...it, idx });
    });
    listEl.innerHTML = groups.map((g) => `<div class="palette-group">${g.name}</div>` + g.items.map((it) => `<button class="palette-item ${it.idx === active ? 'active' : ''}" data-idx="${it.idx}">${icon(it.icon, 16)}<span>${esc(it.label)}</span><span class="pi-sub">${esc(it.sub || '')}</span></button>`).join('')).join('') || `<div class="palette-group">没有匹配项</div>`;
    listEl.querySelectorAll('[data-idx]').forEach((b) => {
      b.addEventListener('mouseenter', () => { active = Number(b.dataset.idx); renderList(); });
      b.addEventListener('click', () => runActive(Number(b.dataset.idx)));
    });
  };
  const refresh = () => {
    items = paletteItems(input.value);
    active = 0;
    renderList();
  };
  const close = () => { document.removeEventListener('keydown', onKey, true); wrap.remove(); document.dispatchEvent(new CustomEvent('overlay:closed')); };
  const runActive = (idx) => {
    const it = items[idx];
    if (!it) return;
    close();
    setTimeout(() => it.run(), 10);
  };
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(items.length - 1, active + 1); renderList(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); renderList(); }
    else if (e.key === 'Enter') { e.preventDefault(); runActive(active); }
  }
  input.addEventListener('input', refresh);
  document.addEventListener('keydown', onKey, true);
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(); });
  refresh();
  setTimeout(() => input.focus(), 30);
}

/* ---------------- First-run wizard ---------------- */
function openWizard() {
  closeOverlay();
  const s = store.state;
  const draft = {
    step: 1,
    type: 'process',
    name: '',
    nodeId: (s.nodes[0] || {}).id || '',
    imported: 0,
  };
  const wrap = document.createElement('div');
  wrap.className = 'overlay';
  document.body.appendChild(wrap);
  document.dispatchEvent(new CustomEvent('overlay:opened'));

  const close = () => { wrap.remove(); document.dispatchEvent(new CustomEvent('overlay:closed')); };
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(); });
  setOverlayCloser(close);

  const stepBar = () => `<div class="wiz-steps">
      ${[[1, '选择加速模式'], [2, '导入节点'], [3, '创建场景']].map(([n, l], i) => `${i ? '<span class="wiz-sep"></span>' : ''}<span class="wiz-step ${draft.step === n ? 'active' : draft.step > n ? 'done' : ''}"><span class="wn">${draft.step > n ? '✓' : n}</span>${l}</span>`).join('')}
    </div>`;

  const render = () => {
    let body = '';
    if (draft.step === 1) {
      body = `
        <div class="modal-head"><div><div class="eyebrow">WELCOME · 首次向导</div><h2>先选一个主要加速模式</h2><p>不同模式对应不同拦截机制，之后可以随时在「模式」页调整或叠加。</p></div></div>
        <div class="modal-body">
          ${stepBar()}
          <div class="wiz-options">${WIZARD_MODES.map((m) => `<button class="wiz-opt ${draft.type === m.id ? 'active' : ''}" data-type="${m.id}"><span class="wo-ico">${icon(m.icon, 15)}</span><span><span class="wo-t">${m.title}</span><span class="wo-d" style="display:block">${m.desc}</span></span></button>`).join('')}</div>
          <div class="help t3" style="font-size:11.5px">${draft.type === 'process' ? '进程模式：NetFilter 驱动按进程拦截，支持实时连接监控与热规则。' : draft.type === 'tun' ? 'TUN 模式：WinTUN 虚拟网卡 + tun2socks，需要 CPU 支持 AVX2。' : '网页代理：本地混合端口 2080 + 系统代理 / PAC，无需驱动。'}</div>
        </div>
        <div class="modal-foot"><button class="btn btn-ghost" data-close>稍后再说</button><button class="btn btn-volt" data-act="next">下一步 ${icon('arrow-right', 15)}</button></div>`;
    } else if (draft.step === 2) {
      const nodeCount = store.state.nodes.length;
      body = `
        <div class="modal-head"><div><div class="eyebrow">NODES · 导入节点</div><h2>粘贴分享链接或订阅导入节点</h2><p>解析与订阅拉取都在 Rust 侧完成：支持 vless / vmess / trojan / ss / ssr / hysteria2 / tuic / socks5 分享链接（每行一条）、Base64 订阅内容，以及单个 http(s) 订阅地址。</p></div></div>
        <div class="modal-body">
          ${stepBar()}
          <textarea class="textarea import-area" id="wiz-text" spellcheck="false" placeholder="vless://uuid@host:443?security=reality#东京 · 节点&#10;trojan://password@host:443#新加坡 · 节点&#10;或：https://example.com/sub?token=..."></textarea>
          <div class="row" style="gap:8px">
            <button class="btn btn-soft" data-act="import">${icon('download', 15)}解析并导入</button>
            ${draft.imported ? `<span class="badge badge-ok badge-lg">${icon('check', 12)}本次已导入 ${draft.imported} 个</span>` : nodeCount ? `<span class="tag-mono">已有 ${nodeCount} 个节点</span>` : '<span class="tag-mono">也可以直接跳过，稍后在「节点」页导入</span>'}
          </div>
          ${nodeCount ? `<div class="help t3" style="font-size:11.5px">当前已有节点：${esc(store.state.nodes.slice(0, 3).map((n) => n.name).join('、'))}${nodeCount > 3 ? ` 等 ${nodeCount} 个` : ''}</div>` : ''}
        </div>
        <div class="modal-foot"><button class="btn btn-ghost" data-act="back">上一步</button><button class="btn btn-volt" data-act="next">${nodeCount ? '下一步' : '跳过'} ${icon('arrow-right', 15)}</button></div>`;
    } else {
      const nodes = store.state.nodes;
      const isProc = draft.type === 'process';
      const fallbackMode = store.state.modes.find((m) => m.type === draft.type && m.enabled) || store.state.modes.find((m) => m.type === draft.type);
      const modeName = isProc ? '进程模式' : (fallbackMode ? fallbackMode.name : '—');
      body = `
        <div class="modal-head"><div><div class="eyebrow">SCENE · 创建场景</div><h2>把它变成一张场景卡片</h2><p>场景 = 节点 + 模式。创建后点击卡片即可一键启动。</p></div></div>
        <div class="modal-body">
          ${stepBar()}
          <div class="field"><label for="wiz-name">场景名称</label><input class="input" id="wiz-name" maxlength="24" placeholder="例如：游戏加速" value="${esc(draft.name)}" /></div>
          ${nodes.length ? `<div class="field"><label for="wiz-node">加速节点</label><div class="select-wrap"><select class="select" id="wiz-node">${nodes.map((n) => `<option value="${n.id}" ${n.id === draft.nodeId ? 'selected' : ''}>${esc(n.name)} · ${n.protocol} · ${esc(n.address)}</option>`).join('')}</select></div></div>`
      : `<div class="card empty" style="padding:20px 16px"><h3 style="font-size:13px">还没有可用的加速节点</h3><p style="font-size:12px">场景必须绑定一个节点。请返回上一步导入分享链接，或稍后在「节点」页导入。</p></div>`}
          ${isProc ? `<div class="field" id="wiz-proc-field">
            <label for="wiz-proc">只代理指定进程 <span class="t3" style="font-weight:400">· 可选</span></label>
            <input class="input mono" id="wiz-proc" placeholder="例如 TslGame.exe" maxlength="120" spellcheck="false" autocomplete="off" />
            <div class="help">填写进程名（多个用逗号分隔）→ 只代理这些进程，其余流量直连；留空 → 使用「全局进程」模式代理所有进程。创建后仍可在场景编辑器里修改。</div>
          </div>` : ''}
          <div class="field"><label>加速模式</label><div class="wrap"><span class="badge badge-volt badge-lg">${icon('zap', 12)}${esc(modeName)}</span><span class="tag-mono">之后可在场景编辑器中叠加更多模式</span></div></div>
        </div>
        <div class="modal-foot"><button class="btn btn-ghost" data-act="back">上一步</button><button class="btn btn-volt" data-act="finish" ${nodes.length ? '' : 'disabled'}>${icon('check', 15)}完成并创建</button></div>`;
    }
    wrap.innerHTML = `<div class="modal">${body}</div>`;
    wrap.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
    wrap.querySelectorAll('[data-type]').forEach((b) => b.addEventListener('click', () => { draft.type = b.dataset.type; render(); }));
    wrap.querySelector('[data-act="back"]')?.addEventListener('click', () => { draft.step -= 1; render(); });
    wrap.querySelector('[data-act="next"]')?.addEventListener('click', () => {
      const nameEl = wrap.querySelector('#wiz-name');
      if (nameEl) draft.name = nameEl.value;
      draft.step += 1; render();
    });
    wrap.querySelector('[data-act="import"]')?.addEventListener('click', async () => {
      const text = wrap.querySelector('#wiz-text').value;
      if (!text.trim()) { toast('请先粘贴分享链接、订阅内容或订阅地址', 'warn'); return; }
      try {
        const pre = await previewImport(text);
        if (pre.res && pre.res.clashYaml) { toast('检测到 Clash / Mihomo YAML 配置，当前版本暂不支持转换', 'warn'); return; }
        const res = commitImport(pre.res, { source: pre.kind === 'subscription' ? 'subscription' : 'links', url: pre.url || '' });
        draft.imported = res.added;
        if (!draft.nodeId && store.state.nodes[0]) draft.nodeId = store.state.nodes[0].id;
        if (res.added) toast(`已导入 ${res.added} 个节点`);
        else toast(res.ignored ? `没有新增节点（忽略 ${res.ignored} 行）` : '没有解析到新节点，可能已存在相同节点', 'warn');
        render();
      } catch (e) {
        const msg = e && e.message ? e.message : String(e);
        addLog('error', 'import', '解析失败：' + msg);
        toast('解析失败：' + msg, 'danger');
      }
    });
    wrap.querySelector('#wiz-name')?.addEventListener('input', (e) => { draft.name = e.target.value; e.target.style.borderColor = ''; });
    wrap.querySelector('#wiz-node')?.addEventListener('change', (e) => { draft.nodeId = e.target.value; });
    wrap.querySelector('[data-act="finish"]')?.addEventListener('click', () => {
      const nodeEl = wrap.querySelector('#wiz-node');
      if (!nodeEl) { toast('请先导入至少一个节点', 'warn'); return; }
      const nameEl = wrap.querySelector('#wiz-name');
      const name = (nameEl.value || '').trim();
      if (!name) { nameEl.focus(); nameEl.style.borderColor = 'var(--danger)'; toast('请填写场景名称', 'warn'); return; }
      const nodeId = nodeEl.value || draft.nodeId;
      const procs = draft.type === 'process' ? parseProcessNames((wrap.querySelector('#wiz-proc') || {}).value || '') : [];
      let mode;
      if (draft.type === 'process') {
        mode = procs.length
          ? (store.state.modes.find((m) => m.id === 'process/Custom') || store.state.modes.find((m) => m.type === 'process'))
          : (store.state.modes.find((m) => m.id === 'process/Global') || store.state.modes.find((m) => m.type === 'process'));
      } else {
        mode = store.state.modes.find((m) => m.type === draft.type && m.enabled) || store.state.modes.find((m) => m.type === draft.type);
      }
      if (!nodeId || !mode) { toast('缺少节点或模式', 'warn'); return; }
      const iconByType = { process: 'zap', tun: 'shield', web: 'globe', share: 'gamepad' };
      addScene({ id: 'sc-' + Math.random().toString(36).slice(2, 8), name, icon: iconByType[draft.type] || 'zap', nodeId, modeIds: [mode.id], processes: procs, hotkey: '', pinned: true, lastUsed: '从未使用' });
      addLog('ok', 'wizard', `首次向导完成：已创建场景「${name}」${procs.length ? ` · 只代理 ${procs.join(', ')}` : ''}`);
      close();
      location.hash = '#/scenes';
      toast(`场景「${name}」已创建，点击卡片即可启动`);
    });
  };
  render();
}

window.__openWizard = openWizard;

/* ---------------- Global keys ---------------- */
function bindGlobalKeys() {
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openPalette();
    }
  });
}

/* ---------------- Boot ---------------- */
async function main() {
  await initStore();
  const params = new URLSearchParams(location.search);
  if (params.get('theme')) store.state.settings.theme = params.get('theme');
  if (params.get('accent')) store.state.settings.accent = params.get('accent');
  applyTheme();

  subscribe(onStoreChange);
  window.addEventListener('hashchange', () => renderRoute(true));
  renderRoute(false);
  bindGlobalKeys();
  $('#stage').addEventListener('scroll', () => {
    const p = ROUTES[currentRoute] && ROUTES[currentRoute].page;
    if (p && p.onScroll) p.onScroll($('#stage'));
  }, { passive: true });

  if (params.get('page')) {
    // allow ?page=logs style deep link for previews
    if (ROUTES[params.get('page')] && parseRoute() === 'overview' && !location.hash) { location.hash = '#/' + params.get('page'); }
  }
  const open = params.get('open');
  if (open === 'palette') setTimeout(openPalette, 80);
  if (open === 'wizard') setTimeout(openWizard, 80);
  if (open === 'editor') setTimeout(() => openSceneEditor(null), 80);
  if (open === 'import') setTimeout(openImportModal, 80);

  bridge.win.show();
  bridge.win.onResized(async (max) => {
    const btn = document.getElementById('winMax');
    if (btn) btn.innerHTML = icon(max ? 'restore' : 'square', 13);
  });
}

main().catch((e) => {
  console.error(e);
  document.getElementById('stage').innerHTML = `<div class="card empty" style="margin:40px auto;max-width:520px"><div class="empty-ico">${icon('alert', 26)}</div><h3>界面初始化失败</h3><p>${esc(String(e && e.message ? e.message : e))}</p></div>`;
});
