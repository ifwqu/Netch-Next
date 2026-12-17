/* Store — single source of truth, persistence, engine state machine, telemetry */

import { bridge, attachNativeEvents } from './bridge.js';
import { DEFAULT_SETTINGS, MODES } from './data.js';
import { toast } from './ui.js';

const subs = new Set();
let saveTimer = null;
let telemetryTimer = null;

export const store = {
  state: null,
  ready: false,
};

const hhmmss = (d = new Date()) => d.toTimeString().slice(0, 8);
const nowMs = () => Date.now();

export function subscribe(fn) { subs.add(fn); return () => subs.delete(fn); }
/* topic: undefined = 结构性变更（整页重渲染）；'telemetry' = 仅遥测数值变化（只做局部更新） */
export function notify(topic) { subs.forEach((fn) => { try { fn(store.state, topic); } catch (e) { console.error(e); } }); }

function persistable() {
  const s = store.state;
  /* `_pinging` / `_timeout` are per-session probe flags — never persist transient state. */
  const nodes = s.nodes.map((n) => {
    const copy = {};
    for (const k of Object.keys(n)) if (!k.startsWith('_')) copy[k] = n[k];
    return copy;
  });
  return { nodes, scenes: s.scenes, modes: s.modes, settings: s.settings, logs: s.logs, subscriptions: s.subscriptions || [] };
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { bridge.saveState(persistable()); }, 450);
}

export function update(fn) {
  fn(store.state);
  notify();
  scheduleSave();
}

/* ---------------- Theme ---------------- */
export function applyTheme() {
  const s = store.state.settings;
  const sysDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const theme = s.theme === 'auto' ? (sysDark ? 'dark' : 'light') : s.theme;
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.dataset.accent = s.accent || 'volt';
  root.dataset.motion = s.motion || 'full';
}

export function toggleTheme() {
  const cur = store.state.settings.theme;
  const next = cur === 'dark' ? 'light' : 'dark';
  update((s) => { s.settings.theme = next; });
  applyTheme();
}

/* ---------------- Logs ---------------- */
export function addLog(level, source, msg) {
  const entry = { ts: hhmmss(), level, source, msg };
  update((s) => {
    s.logs.push(entry);
    if (s.logs.length > 400) s.logs.splice(0, s.logs.length - 400);
  });
}

/* ---------------- Telemetry ---------------- */
const SERIES_LEN = 44;
function seedSeries(base = 0) {
  return Array.from({ length: SERIES_LEN }, () => base);
}

function resetTelemetry(s) {
  s.telemetry = {
    down: 0, up: 0, latency: null,
    downSeries: seedSeries(0), upSeries: seedSeries(0), latSeries: seedSeries(0),
  };
}

function startTelemetry() {
  stopTelemetry();
  /* The demo engine carries no traffic. Never invent samples: rates stay 0, and latency is
     whatever the node's real TCP probe returned (null → shown as "—"). The tick only keeps
     the elapsed timer and live widgets in sync. */
  telemetryTimer = setInterval(() => {
    const s = store.state;
    if (s.engine.phase !== 'running') return;
    const scene = activeScene();
    const node = scene && s.nodes.find((n) => n.id === scene.nodeId);
    const t = s.telemetry;
    if (bridge.isMock) {
      /* Browser preview: the mock engine carries no traffic, rates stay 0. */
      t.down = 0;
      t.up = 0;
      t.downSeries.push(0); t.downSeries.shift();
      t.upSeries.push(0); t.upSeries.shift();
    }
    t.latency = node && node.latency != null ? node.latency : null;
    t.latSeries.push(t.latency == null ? 0 : t.latency); t.latSeries.shift();
    notify('telemetry');
  }, 1000);
}
function stopTelemetry() {
  clearInterval(telemetryTimer);
  telemetryTimer = null;
}

/* ---------------- Engine ---------------- */
export function activeScene() {
  const s = store.state;
  return s.scenes.find((x) => x.id === s.engine.sceneId) || null;
}

export async function startScene(id) {
  const s = store.state;
  if (s.engine.phase !== 'idle') return;
  const scene = s.scenes.find((x) => x.id === id);
  if (!scene) return;
  s.engine = { phase: 'starting', sceneId: id, startedAt: null, step: '准备启动', progress: 6 };
  notify();
  try {
    /* Flush pending state so the Rust core reads the latest scene / settings from disk. */
    await bridge.saveState(persistable());
    await bridge.engineStart(id);
  } catch (e) {
    s.engine = { phase: 'idle', sceneId: null, startedAt: null, step: '', progress: 0 };
    addLog('error', 'engine', '启动失败：' + (e && e.message ? e.message : String(e)));
    notify();
  }
}

export async function stopScene() {
  const s = store.state;
  if (s.engine.phase !== 'running' && s.engine.phase !== 'starting') return;
  s.engine.phase = 'stopping';
  s.engine.step = '正在停止';
  notify();
  try { await bridge.engineStop(); } catch (e) { addLog('error', 'engine', '停止失败：' + String(e)); }
}

export function toggleScene(id) {
  const s = store.state;
  if (s.engine.phase === 'idle') return startScene(id);
  if (s.engine.sceneId === id) return stopScene();
  const cur = s.scenes.find((x) => x.id === s.engine.sceneId);
  toast(s.engine.phase === 'stopping' ? '正在停止当前场景，请稍候…' : `「${cur ? cur.name : '当前场景'}」正在加速，请先停止后再切换`, 'warn');
}

/* ---------------- Latency ---------------- */
const pingBusy = new Set();
/* Hysteria2 and TUIC ride on QUIC (UDP). A TCP handshake to that port says nothing about the node,
   so these protocols are excluded from TCP latency probes instead of being reported as "timeout". */
export const UDP_ONLY_PROTOCOLS = new Set(['hysteria2', 'tuic']);
export const isUdpOnly = (node) => !!node && UDP_ONLY_PROTOCOLS.has(node.protocol);

/* 'ok' (measured) | 'timeout' (TCP probe failed) | 'udp' (not applicable) | 'idle' (never probed) */
export function latState(node) {
  if (!node) return 'idle';
  if (node.latency != null) return 'ok';
  if (node._timeout) return 'timeout';
  if (isUdpOnly(node)) return 'udp';
  return 'idle';
}

export async function pingNode(id) {
  const s = store.state;
  const node = s.nodes.find((n) => n.id === id);
  if (!node || pingBusy.has(id)) return;
  if (isUdpOnly(node)) {
    node.latency = null;
    node._timeout = false;
    notify();
    toast(`${node.name} 使用 ${node.protocol}（UDP/QUIC），TCP 握手测速不适用`, 'info');
    return;
  }
  /* Latency is a real TCP handshake done by the Rust core — the browser preview has no backend, so it refuses instead of inventing a number. */
  if (bridge.isMock) { toast('浏览器预览不发起真实 TCP 测速，请在安装后的应用中使用', 'warn'); return; }
  pingBusy.add(id);
  node._pinging = true;
  notify();
  try {
    node.latency = await bridge.pingNode(node.address, node.port, 2500);
    node._timeout = false;
  } catch {
    node.latency = null;
    node._timeout = true;
  } finally {
    node._pinging = false;
    pingBusy.delete(id);
    notify();
  }
}

export async function pingAll() {
  if (bridge.isMock) { toast('浏览器预览不发起真实 TCP 测速，请在安装后的应用中使用', 'warn'); return; }
  const all = store.state.nodes;
  if (!all.length) { toast('还没有节点，请先导入分享链接', 'info'); return; }
  const ids = all.filter((n) => !isUdpOnly(n)).map((n) => n.id);
  const skipped = all.length - ids.length;
  if (!ids.length) { toast('全部节点均为 UDP/QUIC 协议（hysteria2 / tuic），TCP 握手测速不适用', 'info'); return; }
  addLog('info', 'ping', `开始测速：${ids.length} 个节点${skipped ? `（跳过 ${skipped} 个 UDP/QUIC 节点）` : ''}`);
  const queue = [...ids];
  const workers = Array.from({ length: 6 }, async () => {
    while (queue.length) await pingNode(queue.shift());
  });
  await Promise.all(workers);
  const ok = store.state.nodes.filter((n) => ids.includes(n.id) && n.latency != null).length;
  addLog('ok', 'ping', `测速完成：${ok}/${ids.length} 个节点可用${skipped ? `，${skipped} 个 UDP 节点未测` : ''}`);
}

/* ---------------- Nodes ---------------- */
function mergeNodes(nodes, { label = '导入', ignored = 0 } = {}) {
  const keyOf = (n) => n.address + ':' + n.port + ':' + n.protocol;
  const byKey = new Map(store.state.nodes.map((n) => [keyOf(n), n]));
  const fresh = [];
  let refreshed = 0;
  for (const n of nodes || []) {
    const cur = byKey.get(keyOf(n));
    if (!cur) { fresh.push(n); byKey.set(keyOf(n), n); continue; }
    /* Nodes imported before 0.4.3 carry no original share link; backfill it when the same node is imported again. */
    if (!cur.raw && n.raw) { cur.raw = n.raw; refreshed += 1; }
  }
  update((s) => { s.nodes.unshift(...fresh); });
  addLog('ok', 'import', `${label}完成：新增 ${fresh.length} 个节点${refreshed ? `，补全 ${refreshed} 个旧节点的原始链接` : ''}${ignored ? `，忽略 ${ignored} 行` : ''}`);
  return { added: fresh.length, refreshed, ignored };
}

/* ---------------- Subscriptions (grouped by source URL) ---------------- */
export function subHost(url) {
  try { return new URL(url).hostname || String(url || ''); } catch { return String(url || ''); }
}

function upsertSubscription(res, url, name) {
  const nodes = (res && res.nodes) || [];
  const ignored = ((res && res.ignored) || []).length;
  const host = subHost(url);
  let sub = store.state.subscriptions.find((x) => x.url === url);
  if (!sub) {
    sub = { id: 'sub-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name: (name || '').trim() || host, url, updatedAt: 0, format: '', bytes: 0 };
  } else if (name && name.trim() && name.trim() !== sub.name) {
    sub.name = name.trim();
    store.state.nodes.forEach((n) => { if (n.subId === sub.id) n.group = sub.name; });
  }
  sub.updatedAt = Date.now();
  sub.format = (res && res.format) || sub.format || '';
  sub.bytes = (res && res.bytes) || sub.bytes || 0;
  const keyOf = (n) => n.address + ':' + n.port + ':' + n.protocol;
  const mine = store.state.nodes.filter((n) => n.subId === sub.id);
  const own = new Map(mine.map((n) => [keyOf(n), n]));
  /* Legacy nodes imported before subscriptions existed (no subId) are adopted instead of duplicated. */
  const unassigned = new Map(store.state.nodes.filter((n) => !n.subId).map((n) => [keyOf(n), n]));
  const incomingKeys = new Set(nodes.map(keyOf));
  const fresh = [];
  let updated = 0;
  for (const inc of nodes) {
    const cur = own.get(keyOf(inc)) || unassigned.get(keyOf(inc));
    if (!cur) { fresh.push({ ...inc, subId: sub.id, group: sub.name }); continue; }
    /* Refresh in place, keeping the node id so scenes stay bound; keep the measured latency. */
    const keepLatency = cur.latency;
    Object.assign(cur, inc, { id: cur.id, subId: sub.id, group: sub.name, latency: keepLatency ?? null });
    updated += 1;
  }
  const removedNodes = mine.filter((n) => !incomingKeys.has(keyOf(n)));
  const removedIds = new Set(removedNodes.map((n) => n.id));
  update((st) => {
    if (!st.subscriptions.includes(sub)) st.subscriptions.push(sub);
    if (removedIds.size) st.nodes = st.nodes.filter((n) => !removedIds.has(n.id));
    if (fresh.length) st.nodes.unshift(...fresh);
    st.scenes.forEach((sc) => { if (removedIds.has(sc.nodeId)) sc.nodeId = st.nodes[0] ? st.nodes[0].id : ''; });
  });
  sub.count = store.state.nodes.filter((n) => n.subId === sub.id).length;
  return { added: fresh.length, updated, removed: removedNodes.length, ignored, sub };
}

/* Commit an already-parsed result (from either pasted text or a fetched subscription).
   Subscription URLs are stored as named groups; pasted links / Base64 content stay in「导入节点」. */
export function commitImport(res, { source = 'links', url = '', subName = '' } = {}) {
  if (res && res.clashYaml) {
    addLog('warn', 'import', '检测到 Clash / Mihomo YAML 配置，当前版本尚不支持转换');
    return { added: 0, updated: 0, removed: 0, ignored: 0, clashYaml: true };
  }
  const nodes = (res && res.nodes) || [];
  const ignored = ((res && res.ignored) || []).length;
  if (source === 'subscription') {
    addLog('info', 'import', `订阅拉取成功：${res.format === 'base64' ? 'Base64' : '明文'}格式，${res.bytes || 0} 字节，解析出 ${nodes.length} 个节点`);
  } else if (res && res.format === 'base64') {
    addLog('info', 'import', `已识别 Base64 订阅内容（${res.bytes || 0} 字节），解析出 ${nodes.length} 个节点`);
  }
  if (source === 'subscription' && url) {
    const existed = store.state.subscriptions.some((x) => x.url === url);
    const r = upsertSubscription(res, url, subName);
    if (existed) {
      addLog('ok', 'import', `订阅「${r.sub.name}」已更新：新增 ${r.added} 个节点，更新 ${r.updated} 个，移除 ${r.removed} 个${r.ignored ? `，忽略 ${r.ignored} 行` : ''}`);
    } else {
      addLog('ok', 'import', `订阅「${r.sub.name}」导入完成：${r.added} 个节点${r.ignored ? `，忽略 ${r.ignored} 行` : ''}`);
    }
    return { ...r, existed };
  }
  const m = mergeNodes(nodes, { label: source === 'subscription' ? '订阅导入' : '导入', ignored });
  return { ...m, updated: 0, removed: 0 };
}

export async function importLinks(text) {
  return commitImport(await bridge.importLinks(text), { source: 'links' });
}

export async function importSubscription(url, subName = '') {
  return commitImport(await bridge.fetchSubscription(url), { source: 'subscription', url, subName });
}

/* Re-fetch one subscription and reconcile its nodes (add / update / remove; keep node ids). */
export async function updateSubscription(id) {
  const sub = store.state.subscriptions.find((x) => x.id === id);
  if (!sub) throw new Error('订阅不存在');
  const res = await bridge.fetchSubscription(sub.url);
  if (res && res.clashYaml) throw new Error('该订阅返回 Clash / Mihomo YAML，当前版本暂不支持转换');
  const nodes = (res && res.nodes) || [];
  addLog('info', 'import', `更新订阅「${sub.name}」：拉取成功，${nodes.length} 个节点（${res.format === 'base64' ? 'Base64' : '明文'}格式，${res.bytes || 0} 字节）`);
  const r = upsertSubscription(res, sub.url, sub.name);
  addLog('ok', 'import', `订阅「${sub.name}」已更新：新增 ${r.added} 个节点，更新 ${r.updated} 个，移除 ${r.removed} 个`);
  return r;
}

export function deleteSubscription(id) {
  const sub = store.state.subscriptions.find((x) => x.id === id);
  if (!sub) return 0;
  const ids = new Set(store.state.nodes.filter((n) => n.subId === id).map((n) => n.id));
  update((s) => {
    s.nodes = s.nodes.filter((n) => !ids.has(n.id));
    s.scenes.forEach((sc) => { if (ids.has(sc.nodeId)) sc.nodeId = s.nodes[0] ? s.nodes[0].id : ''; });
    s.subscriptions = s.subscriptions.filter((x) => x.id !== id);
  });
  addLog('info', 'import', `已删除订阅「${sub.name}」及其 ${ids.size} 个节点`);
  return ids.size;
}

/* A single http(s) URL with no whitespace is treated as a subscription address. */
export function isSubscriptionUrl(text) {
  const t = String(text || '').trim();
  return /^https?:\/\/\S+$/i.test(t) && !/\s/.test(t);
}

/* Parse whatever the user pasted, without touching state:
   share links / Base64 subscription blob → Rust import_links; http(s) URL → Rust fetch_subscription. */
export async function previewImport(text) {
  const t = String(text || '').trim();
  if (isSubscriptionUrl(t)) return { kind: 'subscription', url: t, res: await bridge.fetchSubscription(t) };
  return { kind: 'links', res: await bridge.importLinks(t) };
}

export function deleteNode(id) {
  update((s) => {
    s.nodes = s.nodes.filter((n) => n.id !== id);
    s.scenes.forEach((sc) => { if (sc.nodeId === id) sc.nodeId = s.nodes[0] ? s.nodes[0].id : ''; });
  });
}

/* ---------------- Scenes ---------------- */
export function addScene(scene) {
  update((s) => { s.scenes.unshift(scene); });
}
export function updateScene(id, patch) {
  update((s) => { const sc = s.scenes.find((x) => x.id === id); if (sc) Object.assign(sc, patch); });
}
export function deleteScene(id) {
  update((s) => { s.scenes = s.scenes.filter((x) => x.id !== id); });
}
export function duplicateScene(id) {
  update((s) => {
    const sc = s.scenes.find((x) => x.id === id);
    if (!sc) return;
    s.scenes.unshift({ ...sc, id: 'sc-' + Math.random().toString(36).slice(2, 8), name: sc.name + ' 副本', hotkey: '', lastUsed: '从未使用' });
  });
}

/* ---------------- Settings / Downloads ---------------- */
export function setSetting(key, value) {
  update((s) => { s.settings[key] = value; });
  applyTheme();
}
export function setModeEnabled(id, enabled) {
  update((s) => { const m = s.modes.find((x) => x.id === id); if (m) m.enabled = enabled; });
}

/* ---------------- Init ---------------- */
export async function initStore() {
  const boot = await bridge.boot();
  const persisted = boot.state || {};
  const settings = { ...DEFAULT_SETTINGS, ...(persisted.settings || {}) };
  /* First run is empty: no nodes, no scenes. Everything in the lists comes from the user.
     Older 0.1.x builds shipped fabricated demo nodes flagged demo:true — drop them (and the scenes that pointed at them) on upgrade. */
  const persistedNodes = persisted.nodes || [];
  const demoIds = new Set(persistedNodes.filter((n) => n.demo === true).map((n) => n.id));
  const nodes = persistedNodes.filter((n) => !demoIds.has(n.id));
  const scenes = (persisted.scenes || [])
    .filter((sc) => !(demoIds.has(sc.nodeId) && !nodes.some((n) => n.id === sc.nodeId)))
    .map((sc) => ({ ...sc, processes: Array.isArray(sc.processes) ? sc.processes : [] }));
  /* Logs are session diagnostics; don't carry stale (possibly fabricated) entries across upgrades. */
  const logs = [];
  logs.push({ ts: hhmmss(), level: 'info', source: 'app', msg: `Netch Next ${(boot.app && boot.app.version) || '0.4.12'} 已启动` });
  const state = {
    app: boot.app,
    env: boot.env,
    nodes,
    subscriptions: Array.isArray(persisted.subscriptions) ? persisted.subscriptions : [],
    connections: [],
    scenes,
    modes: MODES.map((m) => ({ ...m, ...((persisted.modes || []).find((x) => x.id === m.id) || {}) })),
    settings,
    logs,
    engine: { phase: 'idle', sceneId: null, startedAt: null, step: '', progress: 0 },
    nat: null,
  };
  /* v0.4.12: old builds auto-named scenes as "NODE · 模式" — strip the node prefix and use the mode-based name. */
  let migratedName = false;
  state.scenes.forEach((sc) => {
    const n = state.nodes.find((x) => x.id === sc.nodeId);
    if (!n || typeof sc.name !== 'string') return;
    const prefix = `${n.name} · `;
    if (!sc.name.startsWith(prefix)) return;
    const suffix = sc.name.slice(prefix.length);
    if (!/^(进程模式|网页代理|TUN 模式|共享模式)/.test(suffix)) return;
    const labels = [...new Set((sc.modeIds || []).map((id) => {
      const m = state.modes.find((x) => x.id === id);
      return m ? m.name : '';
    }).filter(Boolean))];
    if (labels.length) {
      sc.name = (labels.slice(0, 2).join(' + ') + (labels.length > 2 ? ` +${labels.length - 2}` : '')).slice(0, 24);
      migratedName = true;
    }
  });
  state.telemetry = {};
  resetTelemetry(state);
  store.state = state;
  store.ready = true;
  if (migratedName) scheduleSave();
  applyTheme();
  if (settings.theme === 'auto' && window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { applyTheme(); notify(); });
  }

  bridge.onEngineStatus((ev) => {
    const s = store.state;
    if (ev.phase === 'starting') {
      s.engine.phase = 'starting';
      s.engine.step = ev.step || '正在启动';
      s.engine.progress = ev.progress || 0;
      if (ev.sceneId) s.engine.sceneId = ev.sceneId;
    } else if (ev.phase === 'running') {
      s.engine.phase = 'running';
      s.connections = [];
      s.engine.startedAt = ev.startedAt || nowMs();
      s.engine.step = '运行中';
      s.engine.progress = 100;
      const sc = s.scenes.find((x) => x.id === s.engine.sceneId);
      if (sc) sc.lastUsed = '刚刚';
      resetTelemetry(s);
      /* seed the first latency sample from the node so the hero / topbar show a number immediately */
      const nd = sc && s.nodes.find((n) => n.id === sc.nodeId);
      if (nd && nd.latency != null) s.telemetry.latency = nd.latency;
      startTelemetry();
    } else if (ev.phase === 'stopping') {
      s.engine.phase = 'stopping';
      s.engine.step = ev.step || '正在停止';
      s.engine.progress = ev.progress || 0;
    } else if (ev.phase === 'idle') {
      s.engine = { phase: 'idle', sceneId: null, startedAt: null, step: '', progress: 0 };
      s.connections = [];
      stopTelemetry();
      resetTelemetry(s);
    }
    notify();
  });
  bridge.onEngineLog((ev) => addLog(ev.level || 'info', ev.source || 'engine', ev.msg || ''));

  /* Live traffic + connection rows polled from the real core's REST API every second. */
  bridge.onTelemetry((ev) => {
    const s = store.state;
    if (!s || s.engine.phase !== 'running' || bridge.isMock) return;
    const mb = (bytes) => Math.round(((Number(bytes) || 0) / 1048576) * 100) / 100;
    const t = s.telemetry;
    t.down = mb(ev && ev.down);
    t.up = mb(ev && ev.up);
    t.downSeries.push(t.down); t.downSeries.shift();
    t.upSeries.push(t.up); t.upSeries.shift();
    s.connections = ev && Array.isArray(ev.connections) ? ev.connections : [];
    notify('telemetry');
  });

  await attachNativeEvents();
  return state;
}

export function fmtElapsed(ms) {
  if (!ms) return '00:00:00';
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = String(Math.floor(total / 3600)).padStart(2, '0');
  const m = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
  const s = String(total % 60).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

export function latClass(ms) {
  if (ms == null) return 'lat-none';
  if (ms < 80) return 'lat-good';
  if (ms < 160) return 'lat-mid';
  return 'lat-bad';
}
export function latLabel(ms, node = null) {
  if (ms != null) return ms + ' ms';
  const st = latState(node);
  if (st === 'timeout') return '超时';
  if (st === 'udp') return '不适用（UDP）';
  return '未测';
}
