/* Shared page helpers */
import { MODE_TYPES, flagOf } from '../data.js';
import { latClass, latLabel, latState } from '../store.js';
import { esc } from '../ui.js';

export const nodeOf = (s, scene) => (scene ? s.nodes.find((n) => n.id === scene.nodeId) || null : null);
export const modesOf = (s, scene) => (scene ? scene.modeIds.map((id) => s.modes.find((m) => m.id === id)).filter(Boolean) : []);
export const modeType = (modeId) => (modeId || '').split('/')[0] || 'process';
export const SHORT_TYPE = { process: '进程', tun: 'TUN', share: '共享', web: '网页' };

export function latHtml(ms, { bar = true, node = null } = {}) {
  const st = ms != null ? 'ok' : latState(node);
  const cls = latClass(ms);
  const width = ms == null ? 0 : Math.max(8, Math.min(100, Math.round(100 - Math.min(ms, 300) / 3)));
  return `<span class="lat ${cls}" data-lat="${st}">${bar ? `<span class="lat-bar"><i style="width:${width}%"></i></span>` : ''}<span>${latLabel(ms, node)}</span></span>`;
}

export function nodeBox(s, node) {
  if (!node) return `<div class="node-box"><div class="nb-main"><div class="nb-name t3">未选择节点</div></div></div>`;
  return `<div class="node-box">
    <span class="flag">${flagOf(node.cc)}</span>
    <div class="nb-main">
      <div class="nb-name">${node.name}</div>
      <div class="nb-addr">${node.address}:${node.port}</div>
    </div>
    <span class="proto">${node.protocol}</span>
    ${latHtml(node.latency, { bar: false, node })}
  </div>`;
}

/* Compact badge label for a mode: "进程 · TslGame.exe" / "进程 · 全局进程" / "TUN · 全局" / "共享 · 主机共享" / "网页 · PAC 绕过中国" */
export function modeBadgeLabel(m, scene) {
  if (m.type === 'process' && scene && Array.isArray(scene.processes) && scene.processes.length) {
    const p = scene.processes;
    const head = p.length > 2 ? `${p.slice(0, 2).join(' / ')} +${p.length - 2}` : p.join(' / ');
    return `进程 · ${head}`;
  }
  const short = m.name
    .replace(/^网页代理\s*·\s*/, '')
    .replace(/^TUN\s+/, '')
    .replace(/（[^）]*）/g, '')
    .trim();
  return `${SHORT_TYPE[m.type]} · ${short}`;
}

export function modeBadges(s, scene, max = 3) {
  const ms = modesOf(s, scene);
  const shown = ms.slice(0, max).map((m) => {
    const t = MODE_TYPES[m.type] || MODE_TYPES.process;
    return `<span class="badge ${t.badge}">${esc(modeBadgeLabel(m, scene))}</span>`;
  });
  if (ms.length > max) shown.push(`<span class="badge">+${ms.length - max}</span>`);
  return shown.join('');
}

export function pageHead(title, sub, actionsHtml = '') {
  return `<div class="page-head">
    <div><h1>${title}</h1>${sub ? `<p class="sub">${sub}</p>` : ''}</div>
    ${actionsHtml ? `<div class="page-actions">${actionsHtml}</div>` : ''}
  </div>`;
}

/* ---------------- live connection formatting (mihomo REST API rows) ---------------- */
export const fmtSpeed = (bps) => {
  const b = Number(bps) || 0;
  if (b >= 1048576) return (b / 1048576).toFixed(1) + ' MB/s';
  if (b >= 1024) return (b / 1024).toFixed(0) + ' KB/s';
  return Math.round(b) + ' B/s';
};
export const connProc = (c) => {
  const raw = (c && (c.process || c.processPath)) || '';
  return String(raw).split(/[\\/]/).pop() || '—';
};
export const connTime = (start) => {
  const t = Date.parse(start || '');
  return isFinite(t) ? new Date(t).toTimeString().slice(0, 8) : '--:--:--';
};
export const connDur = (start) => {
  const t = Date.parse(start || '');
  if (!isFinite(t)) return '—';
  const sec = Math.max(0, Math.floor((Date.now() - t) / 1000));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return (h ? h + ':' : '') + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
};
export const connKindBadge = (kind) => kind === 'proxy'
  ? '<span class="badge badge-volt">代理</span>'
  : kind === 'reject' ? '<span class="badge badge-danger">拦截</span>' : '<span class="badge">直连</span>';
