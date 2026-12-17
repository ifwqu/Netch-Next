/* Overview — Mission Deck */
import { icon } from '../icons.js';
import { MODE_TYPES } from '../data.js';
import { bridge } from '../bridge.js';
import { store, toggleScene, activeScene, pingNode, fmtElapsed, latClass, latLabel, updateScene, addLog } from '../store.js';
import { esc, sparkPath, clamp, openOverlay, closeOverlay, toast } from '../ui.js';
import { nodeOf, modesOf, latHtml, SHORT_TYPE, modeBadgeLabel, fmtSpeed, connProc, connKindBadge } from './_shared.js';

const R = 104;
const C = 2 * Math.PI * R;

/* Browser preview keeps its demo wording; the installed app runs the real mihomo core. */
const IS_MOCK = bridge.isMock;
const RUN_TAG = IS_MOCK ? '加速中 · 演示引擎不接管流量' : '加速中 · 核心 mihomo 运行中';
const RUN_BADGE = IS_MOCK ? '演示引擎 · 无流量采集' : '实时遥测 · mihomo';
const RUN_CHART = IS_MOCK ? '演示引擎不采集真实流量 · 速率恒为 0' : '';
const RUN_CONN = IS_MOCK ? '当前为演示引擎，不采集真实连接 · 接入内核后将在这里显示实时连接' : '暂无活动连接 · 数据来自 mihomo 实时接口';

function miniConnRows(s, running) {
  if (!running) return '<tr><td colspan="4" style="text-align:center;color:var(--text-3);padding:26px 0;font-size:12px">加速未开始 · 启动场景后将在这里显示实时连接</td></tr>';
  if (IS_MOCK) return `<tr><td colspan="4" style="text-align:center;color:var(--text-3);padding:26px 0;font-size:12px">${RUN_CONN}</td></tr>`;
  const rows = (s.connections || []).slice(0, 4);
  if (!rows.length) return `<tr><td colspan="4" style="text-align:center;color:var(--text-3);padding:26px 0;font-size:12px">${RUN_CONN}</td></tr>`;
  return rows.map((c) => `<tr>
      <td><span class="mono" style="font-size:11.5px">${esc(connProc(c))}</span></td>
      <td class="mono" style="font-size:11.5px"><div class="truncate" style="max-width:150px" title="${esc(c.host)}">${esc(c.host)}${c.port ? ':' + esc(c.port) : ''}</div></td>
      <td>${connKindBadge(c.kind)}</td>
      <td class="mono" style="font-size:11px;white-space:nowrap">${fmtSpeed((c.downSpeed || 0) + (c.upSpeed || 0))}</td>
    </tr>`).join('');
}

/* Let the user pick / replace the node bound to a scene straight from the overview. */
function openNodePicker(sceneId) {
  const s = store.state;
  const sc = s.scenes.find((x) => x.id === sceneId);
  if (!sc) return;
  if (!s.nodes.length) { toast('还没有节点：先到「节点」页导入分享链接或订阅', 'warn'); return; }
  const items = s.nodes.map((n) => `<button type="button" class="pick-item ${n.id === sc.nodeId ? 'active' : ''}" data-pick-node="${esc(n.id)}">
      <span class="flag sm">${flagEmoji(n.cc)}</span>
      <span class="grow"><span style="display:block;font-weight:600">${esc(n.name)}</span><span class="pi-sub">${esc(n.address)}:${n.port} · ${esc(n.protocol)}${n.latency != null ? ` · ${n.latency} ms` : ' · 未测'}</span></span>
      <span class="pi-check">${icon('check', 15)}</span>
    </button>`).join('');
  openOverlay(`
    <div class="modal" style="width:min(470px,100%)">
      <div class="modal-head">
        <div><div class="eyebrow">SCENE NODE · 选择节点</div><h2>为「${esc(sc.name)}」选择节点</h2><p>选择后立即生效，场景的模式与目标进程保持不变。</p></div>
        <button class="btn btn-icon btn-ghost" data-close>${icon('x', 16)}</button>
      </div>
      <div class="modal-body"><div class="pick-list modal-pick">${items}</div></div>
    </div>`, {
    onMount(wrap) {
      wrap.querySelectorAll('[data-pick-node]').forEach((b) => b.addEventListener('click', () => {
        const id = b.dataset.pickNode;
        updateScene(sceneId, { nodeId: id });
        const nd = store.state.nodes.find((n) => n.id === id);
        addLog('info', 'scene', `场景「${sc.name}」已选择节点：${nd ? nd.name : id}`);
        closeOverlay();
        toast(`已选择节点「${nd ? nd.name : id}」`, 'ok');
      }));
    },
  });
}

const heroScene = (s) => activeScene() || s.scenes.find((x) => x.pinned) || s.scenes[0] || null;

function ticks() {
  let out = '';
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2 - Math.PI / 2;
    const major = i % 6 === 0;
    const r1 = major ? 112.5 : 116;
    const r2 = 120.5;
    const x1 = 120 + Math.cos(a) * r1, y1 = 120 + Math.sin(a) * r1;
    const x2 = 120 + Math.cos(a) * r2, y2 = 120 + Math.sin(a) * r2;
    out += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="var(--text-3)" stroke-width="${major ? 1.6 : 1}" opacity="${major ? .6 : .28}" stroke-linecap="round"/>`;
  }
  return out;
}

function arcFrac(s) {
  const e = s.engine;
  if (e.phase === 'idle') return 0.24;
  if (e.phase === 'starting' || e.phase === 'stopping') return clamp((e.progress || 8) / 100, 0.06, 1);
  const lat = s.telemetry.latency;
  if (lat == null) return 0.24; /* unknown latency → neutral arc, never a fabricated number */
  return clamp(1 - (lat - 20) / 280, 0.2, 0.98);
}

function telemChart(s) {
  const w = 340, h = 92, pad = 6;
  const down = s.telemetry.downSeries, up = s.telemetry.upSeries;
  const max = Math.max(10, ...down) * 1.12;
  const d = sparkPath(down, w, h, pad, max);
  const u = sparkPath(up, w, h, pad, max);
  const area = `${d.line} L ${w - pad} ${h} L ${pad} ${h} Z`;
  const g1 = (h / 3).toFixed(1), g2 = ((h * 2) / 3).toFixed(1);
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id="telemDown" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="var(--cyan)" stop-opacity=".3"/>
        <stop offset="100%" stop-color="var(--cyan)" stop-opacity="0"/>
      </linearGradient>
    </defs>
    <line x1="${pad}" y1="${g1}" x2="${w - pad}" y2="${g1}" stroke="var(--line)" stroke-dasharray="3 5"/>
    <line x1="${pad}" y1="${g2}" x2="${w - pad}" y2="${g2}" stroke="var(--line)" stroke-dasharray="3 5"/>
    <path d="${area}" fill="url(#telemDown)"/>
    <path d="${d.line}" fill="none" stroke="var(--cyan)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
    <path d="${u.line}" fill="none" stroke="var(--volt)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
  </svg>`;
}

function stateInfo(s) {
  const e = s.engine;
  switch (e.phase) {
    case 'starting': return { pill: '启动中', pillCls: 'run', gState: '正在启动', gSub: `${e.progress || 0}% · ${e.step || '准备中'}`, gSubCls: 'gauge-sub live' };
    case 'running': return { pill: '已连接', pillCls: 'run', gState: '运行中', gSub: fmtElapsed(Date.now() - (e.startedAt || Date.now())), gSubCls: 'gauge-sub live' };
    case 'stopping': return { pill: '停止中', pillCls: '', gState: '正在停止', gSub: `${e.progress || 0}% · 回收资源`, gSubCls: 'gauge-sub' };
    default: return { pill: '待机中', pillCls: '', gState: '未连接', gSub: heroScene(s) ? '点击启动加速' : '尚未创建场景', gSubCls: 'gauge-sub' };
  }
}

function powerBtn(s) {
  const p = s.engine.phase;
  if (p === 'starting') return `<button class="power-btn" disabled title="正在启动">${icon('power', 28)}</button>`;
  if (p === 'stopping') return `<button class="power-btn" disabled title="正在停止">${icon('square', 22)}</button>`;
  if (p === 'running') return `<button class="power-btn" data-act="power" title="停止加速 (点击停止)">${icon('square', 22)}</button>`;
  const hs = heroScene(s);
  if (!hs) return `<button class="power-btn" disabled title="尚未创建场景">${icon('power', 28)}</button>`;
  if (!nodeOf(s, hs)) return `<button class="power-btn" disabled title="场景还没有选择节点">${icon('power', 28)}</button>`;
  return `<button class="power-btn" data-act="power" title="启动加速">${icon('power', 28)}</button>`;
}

export default {
  html(s) {
    const e = s.engine;
    const running = e.phase === 'running';
    const busy = e.phase === 'starting' || e.phase === 'stopping';
    const scene = heroScene(s);
    const node = nodeOf(s, scene);
    const ms = modesOf(s, scene);
    const st = stateInfo(s);
    const lat = running ? s.telemetry.latency : (node ? node.latency : null);
    const frac = arcFrac(s);
    const checks = (s.env && s.env.checks) || [];

    /* Hero */
    const hero = `<section class="card hero ${running ? 'running' : ''} ${e.phase === 'starting' ? 'starting' : ''}" data-live="hero">
      <span class="hero-tick tl"></span><span class="hero-tick tr"></span><span class="hero-tick bl"></span><span class="hero-tick br"></span>
      <div class="hero-left">
        <div class="hero-eyebrow">
          <span class="eyebrow">${running ? 'ACTIVE ROUTE' : 'STANDBY'} · ${running ? '当前航线' : '待命航线'}</span>
          <span class="hero-state" data-live="state-pill"><span class="dot ${running ? 'dot-ok dot-pulse' : ''}"></span>${st.pill}</span>
        </div>
        <div class="hero-name">${scene ? esc(scene.name) : '尚未创建场景'}</div>
        ${node ? `<div class="hero-node">
          <span class="flag lg">${flagEmoji(node.cc)}</span>
          <span class="nn">${esc(node.name)}</span>
          <span class="proto">${node.protocol}</span>
          <span class="na">${esc(node.address)}:${node.port}</span>
        </div>` : scene
            ? `<div class="hero-node"><span class="na">${s.nodes.length ? '场景还没有绑定节点' : '还没有节点：先到「节点」页导入分享链接'}</span>${s.nodes.length ? `<button class="btn btn-sm btn-soft" data-act="pick-node" data-scene-node="${esc(scene.id)}">${icon('route', 13)}选择节点</button>` : ''}</div>`
            : `<div class="hero-node"><span class="na">${s.nodes.length ? '前往「场景」页创建一个加速场景' : '还没有节点：先到「节点」页导入分享链接'}</span></div>`}
        <div class="hero-modes">${ms.map((m) => `<span class="badge badge-lg ${(MODE_TYPES[m.type] || {}).badge || ''}">${icon((MODE_TYPES[m.type] || {}).icon || 'layers', 12)}${esc(modeBadgeLabel(m, scene))}</span>`).join('')}</div>
        <div class="hero-stats">
          <div class="hstat"><div class="hl">当前延迟</div><div class="hv ${latClass(lat)}" data-live="lat">${lat == null ? '—' : lat}<small>${lat == null ? '' : 'ms'}</small></div></div>
          <div class="hstat"><div class="hl">下行速率</div><div class="hv cy"><span data-live="down">${running ? s.telemetry.down.toFixed(1) : '—'}</span><small>MB/s</small></div></div>
          <div class="hstat"><div class="hl">上行速率</div><div class="hv vt"><span data-live="up">${running ? s.telemetry.up.toFixed(1) : '—'}</span><small>MB/s</small></div></div>
        </div>
        <div class="hero-cta">
          ${running
    ? `<button class="btn btn-ghost btn-lg" data-act="power">${icon('square', 15)} 停止加速</button>`
    : busy
      ? `<button class="btn btn-volt btn-lg" disabled>${icon('power', 18)} ${e.phase === 'starting' ? '正在启动…' : '正在停止…'}</button>`
      : `<button class="btn btn-volt btn-lg" data-act="power" ${scene && node ? '' : 'disabled'}>${icon('power', 18)} 启动加速</button>`}
          ${!scene && !busy && !running ? `<a class="btn btn-soft btn-lg" href="#/scenes" data-nav="scenes">${icon('plus', 15)} 新建场景</a>` : ''}
          <button class="btn btn-ghost btn-lg" data-act="retest" ${node ? '' : 'disabled'} title="重新测量节点延迟">${icon('refresh', 15)} 重测延迟</button>
        </div>
      </div>
      <div class="gauge" aria-label="加速状态">
        <svg class="ring" viewBox="0 0 240 240">
          <circle class="ring-track" cx="120" cy="120" r="${R}" fill="none" stroke-width="9"/>
          <circle class="ring-arc" data-live="arc" cx="120" cy="120" r="${R}" fill="none" stroke-width="9"
            stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="${(C * (1 - frac)).toFixed(1)}"
            transform="rotate(-90 120 120)" opacity="${running ? 1 : e.phase === 'idle' ? 0.5 : 0.9}"/>
        </svg>
        <svg class="ring-ticks" viewBox="0 0 240 240">${ticks()}</svg>
        <svg class="ring-orbit" viewBox="0 0 240 240"><circle cx="120" cy="120" r="97" fill="none" stroke="var(--volt)" stroke-width="1.5" stroke-dasharray="2 9" opacity=".55"/></svg>
        <div class="gauge-core">
          ${powerBtn(s)}
          <div class="gauge-state" data-live="gauge-state">${st.gState}</div>
          <div class="${st.gSubCls}" data-live="gauge-sub">${st.gSub}</div>
        </div>
      </div>
    </section>`;

    /* Telemetry */
    const telem = `<section class="card telem">
      <div class="card-head" style="margin-bottom:6px">
        <div class="card-title">${icon('activity', 16)}实时遥测</div>
        <span class="badge ${running ? 'badge-warn' : ''}" data-live="telem-badge">${running ? RUN_BADGE : '待机'}</span>
      </div>
      <div class="telem-rates">
        <div class="rate down"><div class="rl"><i style="background:var(--cyan)"></i>下行</div><div class="rv"><span data-live="down2">${running ? s.telemetry.down.toFixed(1) : '0.0'}</span><small>MB/s</small></div></div>
        <div class="rate up"><div class="rl"><i style="background:var(--volt)"></i>上行</div><div class="rv"><span data-live="up2">${running ? s.telemetry.up.toFixed(1) : '0.0'}</span><small>MB/s</small></div></div>
      </div>
      <div class="telem-chart ${running ? '' : 'idle'}" data-live="chart">${telemChart(s)}${running ? (RUN_CHART ? `<div class="chart-empty">${RUN_CHART}</div>` : '') : '<div class="chart-empty">待机中 · 启动场景后开始采样</div>'}</div>
    </section>`;

    /* Health */
    const health = `<section class="card health">
      <div class="card-head" style="margin-bottom:4px">
        <div class="card-title">${icon('shield', 16)}运行环境</div>
        <a class="card-link" href="#/settings" data-nav="settings">自检详情${icon('chevron-right', 13)}</a>
      </div>
      <div class="health-list">
        ${checks.slice(0, 5).map((c) => `<div class="health-row ${c.ok ? 'ok' : 'warn'}"><span class="dot ${c.ok ? 'dot-ok' : 'dot-warn'}"></span><span class="hn">${esc(c.label)}</span><span class="hv">${esc(c.detail)}</span></div>`).join('')}
      </div>
    </section>`;

    /* Scene strip */
    const tiles = s.scenes.slice(0, 4).map((sc) => {
      const n = nodeOf(s, sc);
      const isActive = e.sceneId === sc.id && e.phase !== 'idle';
      const l = isActive && running ? s.telemetry.latency : (n ? n.latency : null);
      return `<div class="scene-tile ${isActive ? 'active' : ''}" data-scene="${sc.id}" role="button" tabindex="0" title="${isActive ? '点击停止' : '点击启动'} · ${esc(sc.name)}">
        <div class="st-top">
          <span class="st-ico">${icon(sc.icon, 16)}</span>
          ${isActive ? `<span class="st-live"><span class="dot dot-ok dot-pulse"></span>运行中</span>` : `<span class="st-lat ${latClass(l)}">${n ? latLabel(l, n) : '—'}</span>`}
        </div>
        <div class="st-name">${esc(sc.name)}</div>
        <button type="button" class="st-node" data-act="pick-node" data-scene-node="${esc(sc.id)}" title="点击选择 / 更换节点">
          <span class="flag sm">${flagEmoji(n ? n.cc : '')}</span><span class="truncate">${esc(n ? n.name : '未选择节点 · 点击选择')}</span>${icon('chevron-right', 12)}
        </button>
        <div class="st-modes">${modesOf(s, sc).slice(0, 2).map((m) => `<span class="badge ${(MODE_TYPES[m.type] || {}).badge || ''}">${SHORT_TYPE[m.type]}</span>`).join('')}${sc.modeIds.length > 2 ? `<span class="badge">+${sc.modeIds.length - 2}</span>` : ''}</div>
      </div>`;
    }).join('');

    const strip = `<div class="strip-head">
        <h2>${icon('layers', 15)}场景速启<span>QUICK LOADOUT</span></h2>
        <a class="card-link" href="#/scenes" data-nav="scenes">管理全部场景${icon('chevron-right', 13)}</a>
      </div>
      <div class="scene-strip">${tiles}
        <button class="scene-new" data-act="new-scene">${icon('plus', 18)}新建场景</button>
      </div>`;

    /* Bottom: connections + logs */
    const connRows = miniConnRows(s, running);

    const logs = s.logs.slice(-5).map((l) => `<div class="log-line ${l.level}"><span class="lt">${l.ts}</span><span class="ll">${levelLabel(l.level)}</span><span class="lm">${esc(l.msg)}</span></div>`).join('');

    return `
      <div class="page-head" style="min-height:0;margin-bottom:-2px">
        <div><h1>总览</h1><p class="sub">把每一毫秒当作航线来规划 · ${s.scenes.length} 个场景 · 已导入 ${s.nodes.length} 个节点</p></div>
        <div class="page-actions">
          <span class="tag-mono">${running ? RUN_TAG : '待命中'}</span>
        </div>
      </div>
      <div class="deck stagger">${hero}${`<div class="deck-side">${telem}${health}</div>`}</div>
      ${strip}
      <div class="deck-bottom stagger">
        <section class="card mini-conn">
          <div class="card-head" style="margin-bottom:6px"><div class="card-title">${icon('activity', 16)}实时连接</div><a class="card-link" href="#/connections" data-nav="connections">全部连接${icon('chevron-right', 13)}</a></div>
          <table class="tbl"><thead><tr><th>进程</th><th>目标</th><th>规则</th><th>速率</th></tr></thead><tbody data-live="mini-conn">${connRows}</tbody></table>
        </section>
        <section class="card mini-log">
          <div class="card-head" style="margin-bottom:6px"><div class="card-title">${icon('terminal', 16)}最近日志</div><a class="card-link" href="#/logs" data-nav="logs">打开日志${icon('chevron-right', 13)}</a></div>
          <div class="log-lines">${logs}</div>
        </section>
      </div>`;
  },

  mount(el) {
    const s = store.state;
    const scene = heroScene(s);
    /* both the Pulse Core button and the CTA button carry data-act="power" — bind every one of them */
    el.querySelectorAll('[data-act="power"]').forEach((b) => b.addEventListener('click', () => {
      if (!scene) return;
      toggleScene(scene.id);
    }));
    el.querySelector('[data-act="retest"]')?.addEventListener('click', () => {
      const n = nodeOf(s, scene);
      if (n) pingNode(n.id);
    });
    el.querySelector('[data-act="new-scene"]')?.addEventListener('click', () => { location.hash = '#/scenes'; });
    el.querySelectorAll('.scene-tile[data-scene]').forEach((t) => {
      t.addEventListener('click', () => toggleScene(t.dataset.scene));
      t.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggleScene(t.dataset.scene); } });
    });
    el.querySelectorAll('[data-act="pick-node"]').forEach((b) => b.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      openNodePicker(b.dataset.sceneNode);
    }));
  },

  patch(el, s) {
    const scene = heroScene(s);
    const sig = `${s.engine.phase}|${s.engine.sceneId || ''}|${scene ? scene.id : ''}|${scene ? (nodeOf(s, scene) || {}).latency : ''}|${scene ? (scene.processes || []).join(',') : ''}|${scene ? scene.name : ''}|${s.scenes.length}|${s.nodes.length}|${s.logs.length}`;
    if (el.dataset.sig !== sig) { el.dataset.sig = sig; return false; }
    const e = s.engine;
    const running = e.phase === 'running';
    const st = stateInfo(s);
    const set = (k, fn) => { const n = el.querySelector(`[data-live="${k}"]`); if (n) fn(n); };
    set('state-pill', (n) => { n.innerHTML = `<span class="dot ${running ? 'dot-ok dot-pulse' : ''}"></span>${st.pill}`; });
    set('gauge-state', (n) => { n.textContent = st.gState; });
    set('gauge-sub', (n) => { n.textContent = st.gSub; n.className = st.gSubCls; });
    set('arc', (n) => {
      const frac = arcFrac(s);
      n.setAttribute('stroke-dashoffset', (C * (1 - frac)).toFixed(1));
      n.setAttribute('opacity', running ? '1' : e.phase === 'idle' ? '.5' : '.9');
    });
    const latNode = nodeOf(s, scene);
    const lat = running ? s.telemetry.latency : (latNode ? latNode.latency : null);
    set('lat', (n) => { n.className = `hv ${latClass(lat)}`; n.innerHTML = `${lat == null ? '—' : lat}${lat == null ? '' : '<small>ms</small>'}`; });
    set('down', (n) => { n.textContent = running ? s.telemetry.down.toFixed(1) : '—'; });
    set('up', (n) => { n.textContent = running ? s.telemetry.up.toFixed(1) : '—'; });
    set('down2', (n) => { n.textContent = running ? s.telemetry.down.toFixed(1) : '0.0'; });
    set('up2', (n) => { n.textContent = running ? s.telemetry.up.toFixed(1) : '0.0'; });
    set('telem-badge', (n) => { n.className = `badge ${running ? 'badge-warn' : ''}`; n.textContent = running ? RUN_BADGE : '待机'; });
    set('chart', (n) => { n.className = `telem-chart ${running ? '' : 'idle'}`; n.innerHTML = telemChart(s) + (running ? (RUN_CHART ? `<div class="chart-empty">${RUN_CHART}</div>` : '') : '<div class="chart-empty">待机中 · 启动场景后开始采样</div>'); });
    set('mini-conn', (n) => { n.innerHTML = miniConnRows(s, running); });
    return true;
  },
};

function flagEmoji(cc) {
  if (!cc || cc.length !== 2) return '🌐';
  return cc.toUpperCase().replace(/./g, (c) => String.fromCodePoint(127397 + c.charCodeAt(0)));
}
function levelLabel(l) { return { info: 'INFO', warn: 'WARN', error: 'ERROR', debug: 'DEBUG', ok: 'OK' }[l] || 'INFO'; }
