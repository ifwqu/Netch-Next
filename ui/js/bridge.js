/* Bridge — unified backend facade.
   In Tauri: talks to the Rust core through window.__TAURI__.
   In a plain browser: falls back to a local mock so the UI can be previewed anywhere. */

const T = typeof window !== 'undefined' ? window.__TAURI__ : null;
export const isMock = !T;

const listeners = { status: new Set(), log: new Set(), max: new Set(), telemetry: new Set() };
const emit = (k, v) => listeners[k].forEach((fn) => { try { fn(v); } catch (e) { console.error(e); } });

/* ---------------- Mock helpers ---------------- */
const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return Math.abs(h); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* Browser preview has no backend: every environment probe reports "not checked" instead of pretending to be ready. */
const MOCK_ENV = {
  elevated: false,
  platform: '浏览器预览（无 Tauri 后端）',
  checks: [
    { id: 'mihomo', label: '内核 · Mihomo', detail: '未检测（浏览器预览）', ok: false },
    { id: 'driver', label: '驱动 · nfdriver.sys', detail: '未检测（浏览器预览）', ok: false },
    { id: 'bfe', label: '服务 · BFE', detail: '未检测（浏览器预览）', ok: false },
    { id: 'wintun', label: '虚拟网卡 · WinTUN', detail: '未检测（浏览器预览）', ok: false },
    { id: 'npcap', label: '共享模式 · Npcap', detail: '未检测（浏览器预览）', ok: false },
    { id: 'sing-box', label: '内核 · sing-box', detail: '未检测（浏览器预览）', ok: false },
    { id: 'xray', label: '内核 · Xray-core', detail: '未检测（浏览器预览）', ok: false },
    { id: 'tun2socks', label: 'TUN 转发 · tun2socks', detail: '未检测（浏览器预览）', ok: false },
    { id: 'pcap2socks', label: '共享转发 · pcap2socks', detail: '未检测（浏览器预览）', ok: false },
    { id: 'aiodns', label: 'DNS · AioDNS 配置', detail: '未检测（浏览器预览）', ok: false },
    { id: 'geoip', label: 'GeoIP 数据库 · Country.mmdb', detail: '未检测（浏览器预览）', ok: false },
    { id: 'pac', label: 'PAC 规则表 · gfw / proxy / direct', detail: '未检测（浏览器预览）', ok: false },
  ],
};

/* Browser preview mirrors the Rust parser closely enough for UI tests:
   plain share links, Base64-wrapped subscription blobs, and Clash YAML detection. */
const CC_KEYWORDS = [['东京', 'JP'], ['日本', 'JP'], ['大阪', 'JP'], ['tokyo', 'JP'], ['japan', 'JP'], ['osaka', 'JP'],
  ['新加坡', 'SG'], ['狮城', 'SG'], ['singapore', 'SG'], ['香港', 'HK'], ['维港', 'HK'], ['hong kong', 'HK'],
  ['首尔', 'KR'], ['韩国', 'KR'], ['seoul', 'KR'], ['korea', 'KR'], ['台北', 'TW'], ['台湾', 'TW'], ['taipei', 'TW'], ['taiwan', 'TW'],
  ['洛杉矶', 'US'], ['美国', 'US'], ['西雅图', 'US'], ['los angeles', 'US'], ['usa', 'US'], ['圣何塞', 'US'], ['硅谷', 'US'],
  ['伦敦', 'GB'], ['英国', 'GB'], ['london', 'GB'], ['法兰克福', 'DE'], ['德国', 'DE'], ['frankfurt', 'DE'],
  ['悉尼', 'AU'], ['澳洲', 'AU'], ['sydney', 'AU'], ['孟买', 'IN'], ['印度', 'IN'], ['mumbai', 'IN'],
  ['巴黎', 'FR'], ['法国', 'FR'], ['paris', 'FR'], ['阿姆斯特丹', 'NL'], ['荷兰', 'NL'], ['多伦多', 'CA'], ['加拿大', 'CA']];
const CC_CODES = ['US', 'JP', 'SG', 'HK', 'KR', 'TW', 'UK', 'GB', 'DE', 'FR', 'NL', 'CA', 'AU', 'IN', 'RU', 'TR', 'BR', 'SE', 'FI', 'CH', 'IT', 'ES', 'PL', 'UA', 'AE', 'MY', 'TH', 'VN', 'PH', 'ID', 'MO'];

function guessCc(name, host) {
  const ln = String(name || '').toLowerCase();
  const lh = String(host || '').toLowerCase();
  for (const [k, cc] of CC_KEYWORDS) if (ln.includes(k) || lh.includes(k)) return cc;
  for (const tok of String(name || '').split(/[^A-Za-z0-9]+/)) {
    if ((tok.length === 2 || tok.length === 3) && !/[a-z]/.test(tok)) {
      const cc = tok === 'USA' ? 'US' : tok;
      if (CC_CODES.includes(cc)) return cc;
    }
  }
  const first = lh.split('.')[0] || '';
  if (first.length === 2 && first !== 'ww') {
    const up = first.toUpperCase();
    if (CC_CODES.includes(up)) return up;
  }
  for (const [tld, cc] of [['.jp', 'JP'], ['.sg', 'SG'], ['.kr', 'KR'], ['.hk', 'HK'], ['.tw', 'TW'], ['.de', 'DE'], ['.uk', 'GB'], ['.au', 'AU'], ['.in', 'IN'], ['.us', 'US']]) {
    if (lh.endsWith(tld)) return cc;
  }
  return 'UN';
}

function looksLikeClashYaml(text) {
  return String(text || '').split(/\r?\n/).slice(0, 80).some((l) => {
    const t = l.trimStart();
    return t.startsWith('proxies:') || t.startsWith('proxy-groups:') || t.startsWith('proxy-providers:') || t.startsWith('mixed-port:');
  });
}

function decodeB64Text(input) {
  const cleaned = String(input || '').replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  if (!cleaned) return null;
  const padded = cleaned + '='.repeat((4 - (cleaned.length % 4)) % 4);
  try {
    const bin = atob(padded);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch { return null; }
}

function mockImport(text) {
  const raw = String(text || '').replace(/^\uFEFF/, '');
  const trimmed = raw.trim();
  if (!trimmed) return { nodes: [], ignored: [], format: 'empty', clashYaml: false, bytes: raw.length };
  if (looksLikeClashYaml(trimmed)) return { nodes: [], ignored: [], format: 'clash-yaml', clashYaml: true, bytes: raw.length };
  let source = trimmed;
  let format = 'plain';
  if (!trimmed.includes('://')) {
    const decoded = decodeB64Text(trimmed);
    if (decoded && looksLikeClashYaml(decoded)) return { nodes: [], ignored: [], format: 'clash-yaml', clashYaml: true, bytes: raw.length };
    if (decoded && decoded.includes('://')) { source = decoded.trim(); format = 'base64'; }
  }
  const nodes = [];
  const ignored = [];
  for (const line0 of source.split(/\r?\n/)) {
    const line = line0.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^([a-z0-9+.-]+):\/\//i);
    if (!m) { ignored.push(line.slice(0, 48)); continue; }
    const scheme = m[1].toLowerCase();
    const proto = ({ hy2: 'hysteria2', socks: 'socks5', ss: 'shadowsocks', ssr: 'shadowsocksr' })[scheme] || scheme;
    if (!['vless', 'vmess', 'trojan', 'shadowsocks', 'shadowsocksr', 'hysteria2', 'tuic', 'socks5'].includes(proto)) { ignored.push(line.slice(0, 48)); continue; }
    let name = '';
    const frag = line.split('#')[1];
    if (frag) { try { name = decodeURIComponent(frag); } catch { name = frag; } }
    const body = line.replace(/^[a-z0-9+.-]+:\/\//i, '').split(/[?#]/)[0];
    let host = '', port = 443, transport = 'TCP', tls = false, vmessJson = null;
    if (proto === 'vmess') {
      try {
        const j = JSON.parse(atob(body.replace(/-/g, '+').replace(/_/g, '/')));
        vmessJson = j;
        host = j.add || 'vmess.host'; port = Number(j.port) || 443; name = name || j.ps || '';
      } catch { ignored.push(line.slice(0, 48)); continue; }
    } else {
      const hp = body.split('@').pop().replace(/\/+$/, '');
      const i = hp.lastIndexOf(':');
      host = i >= 0 ? hp.slice(0, i) : hp; port = Number(hp.slice(i + 1)) || 443;
    }
    if (!host) { ignored.push(line.slice(0, 48)); continue; }
    /* transport / tls mirror the Rust transport_of() rules so the preview matches real imports */
    if (proto === 'vmess' && vmessJson) {
      const net = String(vmessJson.net || 'tcp').toLowerCase();
      tls = String(vmessJson.tls || '') === 'tls';
      transport = net === 'ws' ? 'WS' : net === 'grpc' ? 'gRPC' : (net === 'http' || net === 'h2') ? 'H2' : net === 'kcp' ? 'mKCP' : net === 'quic' ? 'QUIC' : tls ? 'TLS' : 'TCP';
    } else if (proto === 'vless' || proto === 'trojan') {
      const qp = {};
      const qs = line.split('#')[0].split('?')[1] || '';
      for (const pair of qs.split('&')) {
        if (!pair) continue;
        const i2 = pair.indexOf('=');
        const k = (i2 < 0 ? pair : pair.slice(0, i2)).toLowerCase();
        const v = i2 < 0 ? '' : pair.slice(i2 + 1);
        try { qp[k] = decodeURIComponent(v); } catch { qp[k] = v; }
      }
      const net = (qp.type || qp.net || 'tcp').toLowerCase();
      const sec = (qp.security || '').toLowerCase();
      tls = ['tls', 'reality', 'xtls'].includes(sec) || proto === 'trojan';
      transport = (net === 'ws' || net === 'websocket') ? 'WS' : net === 'grpc' ? 'gRPC' : (net === 'xhttp' || net === 'splithttp') ? 'XHTTP'
        : (net === 'http' || net === 'h2') ? 'H2' : net === 'kcp' ? 'mKCP' : net === 'quic' ? 'QUIC' : sec === 'reality' ? 'REALITY' : tls ? 'TLS' : 'TCP';
    } else if (proto === 'hysteria2' || proto === 'tuic') {
      transport = 'QUIC'; tls = true;
    } else if (proto === 'shadowsocks') {
      const pm = line.match(/[?&]plugin=([^&#]+)/);
      transport = pm ? (() => { try { return decodeURIComponent(pm[1]); } catch { return pm[1]; } })().split(';')[0] : 'AEAD';
    }
    nodes.push({
      id: 'imp-' + hash(host + port + name).toString(36),
      name: name || `${host}:${port}`,
      protocol: proto, address: host, port, group: '导入节点',
      cc: guessCc(name, host), latency: null, udp: true,
      transport, tls, demo: false, raw: line,
    });
  }
  return { nodes, ignored, format, clashYaml: false, bytes: raw.length };
}

/* ---------------- Public API ---------------- */
/* Rust sends ImportResult with serde camelCase; accept both spellings so an older backend still works. */
function normalizeImport(r) {
  if (!r || typeof r !== 'object') return r;
  return { ...r, clashYaml: !!(r.clashYaml || r.clash_yaml) };
}

export const bridge = {
  isMock,

  async boot() {
    if (isMock) {
      let state = null;
      try { const raw = localStorage.getItem('netch-next-state'); if (raw) state = JSON.parse(raw); } catch { /* ignore */ }
      return {
        app: { version: '0.4.13', platform: MOCK_ENV.platform, arch: '—', configDir: '', elevated: false },
        env: MOCK_ENV,
        state,
      };
    }
    return T.core.invoke('bootstrap');
  },

  async saveState(state) {
    if (isMock) {
      try { localStorage.setItem('netch-next-state', JSON.stringify(state)); } catch { /* ignore */ }
      return;
    }
    try { await T.core.invoke('save_state', { state }); } catch (e) { console.error('save_state failed', e); }
  },

  async importLinks(text) {
    if (isMock) { await sleep(220); return mockImport(text); }
    return normalizeImport(await T.core.invoke('import_links', { text }));
  },

  /* Subscription URLs are fetched by the Rust core (ureq + rustls). The browser preview has no
     network backend, so it refuses honestly instead of pretending the subscription was fetched. */
  async fetchSubscription(url) {
    if (isMock) {
      await sleep(220);
      throw new Error('浏览器预览不发起订阅拉取，请在安装后的应用中使用；也可以直接粘贴订阅返回的 Base64 内容');
    }
    return normalizeImport(await T.core.invoke('fetch_subscription', { url }));
  },

  async pingNode(address, port, timeoutMs = 2500) {
    /* no backend in the browser: refuse rather than fabricate a latency number */
    if (isMock) throw new Error('浏览器预览不发起真实 TCP 测速');
    return T.core.invoke('ping_node', { address, port, timeoutMs });
  },

  async engineStart(sceneId) {
    if (isMock) {
      emit('log', { level: 'info', source: 'engine', msg: `请求启动场景 ${sceneId}` });
      const steps = [
        [180, '检查运行环境与驱动', 18],
        [420, '分配单播 IP 与路由规则', 42],
        [560, '启动核心 mihomo', 68],
        [520, '建立隧道并验证出口', 92],
      ];
      for (const [ms, step, progress] of steps) {
        await sleep(ms);
        emit('status', { phase: 'starting', sceneId, step, progress });
        emit('log', { level: 'debug', source: 'engine', msg: step });
      }
      await sleep(240);
      emit('status', { phase: 'running', sceneId, startedAt: Date.now() });
      emit('log', { level: 'warn', source: 'engine', msg: '演示引擎已进入运行态：未加载内核驱动，未接管系统流量' });
      return;
    }
    return T.core.invoke('engine_start', { sceneId });
  },

  async engineStop() {
    if (isMock) {
      emit('status', { phase: 'stopping', step: '正在回收路由与驱动句柄', progress: 50 });
      await sleep(320);
      emit('status', { phase: 'stopping', step: '正在停止核心', progress: 85 });
      await sleep(260);
      emit('status', { phase: 'idle' });
      emit('log', { level: 'info', source: 'engine', msg: '演示引擎已停止' });
      return;
    }
    return T.core.invoke('engine_stop');
  },

  async natProbe() {
    /* STUN probing is implemented in Rust; the browser preview reports "not executed" instead of a fake NAT type. */
    if (isMock) {
      await sleep(320);
      return { ok: false, kind: '未执行（浏览器预览）', publicIp: '', publicPort: 0, rttMs: 0, detail: 'STUN 探测由 Rust 后端执行，浏览器预览不发起真实网络请求' };
    }
    const r = await T.core.invoke('nat_probe');
    /* Accept snake_case from older backends and expose one camelCase shape to the UI. */
    return {
      ...r,
      publicIp: r.publicIp ?? r.public_ip ?? '',
      publicPort: r.publicPort ?? r.public_port ?? 0,
      rttMs: r.rttMs ?? r.rtt_ms ?? 0,
    };
  },

  async openExternal(url) {
    if (isMock) { window.open(url, '_blank', 'noopener'); return; }
    await T.core.invoke('open_url', { url });
  },

  async openPath(path) {
    if (isMock) { return; }
    await T.core.invoke('open_path', { path });
  },

  /* Native folder picker (Rust dialog plugin) for "scan folder" in the scene editor. */
  async pickFolder() {
    if (isMock) return null;
    try {
      const selected = await T.core.invoke('plugin:dialog|open', { options: { directory: true, multiple: false, title: '选择要扫描的文件夹' } });
      return typeof selected === 'string' && selected ? selected : null;
    } catch (e) {
      throw new Error('无法打开文件夹选择器：' + (e && e.message ? e.message : String(e)));
    }
  },

  /* List .exe names under a folder (Rust scan_folder). The preview has no filesystem access and refuses. */
  async scanFolder(path) {
    if (isMock) throw new Error('浏览器预览无法扫描本机文件夹，请在安装后的应用中使用');
    return T.core.invoke('scan_folder', { path });
  },

  /* List running process image names (Rust list_processes) — reliable for Store apps under WindowsApps. */
  async listProcesses() {
    if (isMock) throw new Error('浏览器预览无法枚举本机进程，请在安装后的应用中使用');
    return T.core.invoke('list_processes');
  },

  async quit() {
    if (isMock) return;
    await T.core.invoke('quit_app');
  },

  onEngineStatus(fn) { listeners.status.add(fn); return () => listeners.status.delete(fn); },
  onEngineLog(fn) { listeners.log.add(fn); return () => listeners.log.delete(fn); },
  onTelemetry(fn) { listeners.telemetry.add(fn); return () => listeners.telemetry.delete(fn); },

  /* Window controls (custom titlebar) */
  win: {
    async minimize() { if (T) await T.window.getCurrentWindow().minimize(); },
    async toggleMaximize() { if (T) await T.window.getCurrentWindow().toggleMaximize(); },
    async close() { if (T) await T.window.getCurrentWindow().close(); },
    async show() { if (T) await T.window.getCurrentWindow().show(); },
    async isMaximized() { return T ? T.window.getCurrentWindow().isMaximized() : false; },
    async onResized(fn) {
      if (!T) return;
      await T.window.getCurrentWindow().onResized(async () => fn(await T.window.getCurrentWindow().isMaximized()));
    },
  },
};

/* Wire Rust-side events into the same listener sets */
export async function attachNativeEvents() {
  if (isMock) return;
  try {
    await T.event.listen('engine://status', (e) => emit('status', e.payload));
    await T.event.listen('engine://log', (e) => emit('log', e.payload));
    await T.event.listen('engine://telemetry', (e) => emit('telemetry', e.payload));
  } catch (e) { console.warn('event listen failed', e); }
}
