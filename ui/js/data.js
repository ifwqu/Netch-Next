/* Netch Next — static catalogs (no sample nodes / scenes / connections / logs live here) */

export const APP = { name: 'Netch Next', version: '0.4.12', repo: 'https://github.com/ifwqu/Netch-Next', upstream: 'https://github.com/ifwqu/Netch' };

export const flagOf = (cc) => {
  if (!cc || cc.length !== 2) return '🌐';
  return cc.toUpperCase().replace(/./g, (c) => String.fromCodePoint(127397 + c.charCodeAt(0)));
};

/* Built-in acceleration modes (configuration presets). No nodes, no endpoints. */
export const MODE_TYPES = {
  process: { key: 'process', label: '进程模式', en: 'PROCESS', icon: 'target', badge: 'badge-volt', desc: 'NetFilter 驱动按进程与目标 IP 拦截，PC 游戏首选，支持热规则与实时连接监控' },
  tun: { key: 'tun', label: 'TUN 模式', en: 'TUN', icon: 'route', badge: 'badge-cyan', desc: 'WinTUN 虚拟网卡 + tun2socks，接管全系统流量，适合难捕获的游戏与 UWP 应用' },
  share: { key: 'share', label: '共享模式', en: 'SHARE', icon: 'wifi', badge: 'badge-warn', desc: 'pcap2socks 抓包转发，让 PS / Xbox / Switch 等局域网主机共享加速' },
  web: { key: 'web', label: '网页代理', en: 'WEB', icon: 'globe', badge: '', desc: '本地混合端口 + WinINet / PAC 系统代理，免驱动，适合浏览器与日常网页' },
};

export const MODES = [
  { id: 'process/Custom', type: 'process', name: '指定进程', desc: '只代理场景里填写的进程名（如 TslGame.exe），其余流量直连；在场景编辑器中填写目标进程。', tags: ['按进程名', '精确匹配'], enabled: true, builtin: true },
  { id: 'process/Global', type: 'process', name: '全局进程', desc: '所有进程流量经由代理转发，适合排查问题与单机游戏。', tags: ['全进程', 'UDP'], enabled: true, builtin: true },
  { id: 'process/Game Collection', type: 'process', name: 'EA · Steam · PUBG · CS2', desc: '游戏规则合集，自动回溯子进程链并按目标 IP / CIDR 过滤。', tags: ['游戏合集', '热规则'], enabled: true, builtin: true },
  { id: 'process/Discord', type: 'process', name: 'Discord 语音', desc: '仅代理 Discord 语音与信令进程，降低语音延迟与丢包。', tags: ['语音', 'UDP'], enabled: true, builtin: true },
  { id: 'tun/Global TUN', type: 'tun', name: 'TUN 全局', desc: 'WinTUN 虚拟网卡接管全系统流量，内置 AioDNS（UDP / TCP / DoT / DoH）。', tags: ['全局', 'AioDNS', '需 AVX2'], enabled: true, builtin: true },
  { id: 'tun/Bypass LAN and China', type: 'tun', name: 'TUN 绕过局域网与中国', desc: '国内 IP 段与局域网直连，其余流量经 TUN 路由转发。', tags: ['分流', 'AioDNS'], enabled: true, builtin: true },
  { id: 'share/Console LAN', type: 'share', name: '主机共享（PS / Xbox / Switch）', desc: '通过 pcap2socks 抓包转发，让同一局域网下的游戏主机共享加速。', tags: ['需 Npcap', '需 VC++ x64'], enabled: true, builtin: true },
  { id: 'web/PAC (Bypass China)', type: 'web', name: '网页代理 · PAC 绕过中国', desc: '按 PAC 规则分流浏览器流量，国内直连、海外走代理，免驱动。', tags: ['PAC', '免驱动'], enabled: true, builtin: true },
  { id: 'web/Local Proxy Only', type: 'web', name: '网页代理 · 仅本地端口', desc: '仅开放本地混合端口 2080（HTTP / SOCKS5），供浏览器插件或其它软件手动使用。', tags: ['混合端口 2080'], enabled: true, builtin: true },
  { id: 'web/Global Web Proxy', type: 'web', name: '网页代理 · 全局', desc: '所有网页流量经系统代理转发，适合需要全局出口的网页场景。', tags: ['系统代理'], enabled: false, builtin: true },
];

/* Planned components for the downloads page (informational only — nothing is downloadable yet) */
export const PLANNED_COMPONENTS = [
  { name: 'Mihomo', role: '默认多协议核心 · 19 种协议 · UDP 转发 · 随安装包提供', icon: 'flame', check: 'mihomo' },
  { name: 'sing-box', role: 'NaiveProxy / MASQUE / 扩展协议核心 · 随安装包提供', icon: 'box', check: 'sing-box' },
  { name: 'Xray-core', role: 'XHTTP / REALITY 等高级传输特性核心 · 随安装包提供', icon: 'zap', check: 'xray' },
  { name: 'tun2socks', role: 'TUN 模式流量转发引擎（x86-64-v3 / AVX2）· 随安装包提供', icon: 'route', check: 'tun2socks' },
  { name: 'pcap2socks', role: '共享模式抓包转发引擎 · 随安装包提供', icon: 'wifi', check: 'pcap2socks' },
  { name: 'Npcap', role: '共享模式抓包驱动（需 WinPcap 兼容模式，因许可限制需自行安装）', icon: 'radio', check: 'npcap' },
  { name: 'GeoIP 数据库', role: 'Loyalsoldier/geoip Country.mmdb · 出口国家与地区识别 · 随安装包提供', icon: 'database', check: 'geoip' },
  { name: 'PAC 域名规则表', role: 'v2ray-rules-dat · gfw / proxy-list / direct-list · 随安装包提供', icon: 'globe', check: 'pac' },
  { name: 'AioDNS 国内域名表', role: 'dnsmasq-china-list · 国内域名直连分流 · 随安装包提供', icon: 'server', check: 'aiodns' },
];

/* Default preferences (first run). */
export const DEFAULT_SETTINGS = {
  theme: 'dark',
  accent: 'volt',
  motion: 'full',
  language: 'zh-CN',
  defaultCore: 'mihomo',
  autoCore: true,
  mixedPort: 2080,
  aiodns: true,
  aiodnsMode: 'DoH',
  closeToTray: true,
  minimizeToTray: true,
  autoConnect: false,
  launchAtLogin: false,
  systemProxy: false,
  hotkeysEnabled: true,
  customCorePath: '',
};

/* Onboarding wizard — mode choices */
export const WIZARD_MODES = [
  { id: 'process', icon: 'target', title: '进程模式', desc: '只代理指定进程，PC 游戏首选' },
  { id: 'tun', icon: 'route', title: 'TUN 模式', desc: '虚拟网卡接管全局，兼容性最好' },
  { id: 'web', icon: 'globe', title: '网页代理', desc: '免驱动，浏览器与日常网页' },
];

/* Parse process names typed by the user: split on commas / semicolons / whitespace, keep the file name part of paths, de-duplicate case-insensitively. */
export function parseProcessNames(raw) {
  const tokens = String(raw == null ? '' : raw)
    .split(/[\s,，;；、]+/)
    .map((x) => x.trim().replace(/^["']+|["']+$/g, ''))
    .map((x) => x.split(/[\\/]/).pop())
    .filter(Boolean);
  const out = [];
  for (const t of tokens) {
    if (t.length > 120) continue;
    if (!out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out;
}
