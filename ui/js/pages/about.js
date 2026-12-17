/* About — brand, environment, credits */
import { icon } from '../icons.js';
import { APP } from '../data.js';
import { esc } from '../ui.js';

const CREDITS = [
  ['Mihomo', '默认多协议代理核心 · 19 种协议与 UDP 转发'],
  ['sing-box', 'NaiveProxy / MASQUE 与扩展协议核心'],
  ['Xray-core', 'XHTTP / REALITY 等高级传输特性'],
  ['tun2socks', 'TUN 模式流量转发引擎'],
  ['pcap2socks', '局域网共享模式转发引擎'],
  ['NetFilter SDK', '进程模式内核驱动 nfdriver.sys'],
  ['WinTUN', 'TUN 模式三层虚拟网卡驱动'],
  ['Npcap', '共享模式抓包驱动'],
  ['Loyalsoldier/geoip', '出口国家与地区识别数据库'],
  ['v2ray-rules-dat', 'PAC 域名规则表数据源'],
  ['dnsmasq-china-list', 'AioDNS 国内域名分流列表'],
  ['NatTypeTester', 'RFC 5780 UDP NAT 检测参考'],
];

const LINKS = [
  ['GitHub 仓库', 'external', APP.repo],
  ['上游 Netch', 'external', APP.upstream],
  ['Telegram 频道', 'external', 'https://t.me/netch_channel'],
  ['Telegram 群组', 'external', 'https://t.me/netch_group'],
  ['问题反馈', 'alert', APP.repo + '/issues'],
];

export default {
  html(s) {
    const app = s.app || {};
    const info = [
      ['版本', 'v' + (app.version || APP.version) + ' · VOLT'],
      ['运行时', 'Tauri 2 · Rust（WebView2）'],
      ['平台', app.platform || 'Windows x64'],
      ['架构', app.arch || 'x86_64'],
      ['权限', app.elevated ? '管理员（已提升）' : '标准用户'],
      ['许可证', 'GPL-3.0 · 基于 Netch'],
    ];

    return `
      <section class="card about-hero page-enter">
        <div>
          <div class="about-brand">
            <span class="about-logo"><img src="logo.png" alt="" width="40" height="40" draggable="false" /></span>
            <div>
              <h1>Netch Next <span class="badge badge-volt badge-lg">v${esc(app.version || APP.version)}</span></h1>
              <div class="eyebrow" style="margin-top:6px">VOLT DESIGN SYSTEM · RUST REBUILD</div>
              <p class="about-tag">专为游戏加速打造的下一代 Netch 界面：飞行甲板式的总览、场景化一键出击、实时遥测与 Rust 原生核心。</p>
              <div class="about-actions">
                <button class="btn btn-volt" data-act="wizard">${icon('rocket', 15)}重新打开首次向导</button>
                <a class="btn btn-ghost" href="${APP.repo}" data-ext="${APP.repo}">${icon('external', 15)}GitHub 仓库</a>
                <a class="btn btn-ghost" href="${APP.upstream}" data-ext="${APP.upstream}">${icon('link', 15)}上游 Netch</a>
              </div>
            </div>
          </div>
        </div>
        <div class="about-info">
          ${info.map(([k, v]) => `<div class="ai-row"><span class="k">${k}</span><span class="v">${esc(v)}</span></div>`).join('')}
        </div>
      </section>

      <div class="card card-pad page-enter">
        <div class="card-head">
          <div class="card-title">${icon('palette', 16)}设计语言 · VOLT</div>
          <span class="card-hint">橙焰 × 中性灰 × 遥测 · 配色参考 FlClash</span>
        </div>
        <div class="credits-grid" style="grid-template-columns:repeat(auto-fill,minmax(230px,1fr))">
          <div class="credit"><div class="row" style="margin-bottom:6px"><span style="width:18px;height:18px;border-radius:6px;background:#F04D13"></span><span style="width:18px;height:18px;border-radius:6px;background:#0F0F10;border:1px solid var(--line-2)"></span><span style="width:18px;height:18px;border-radius:6px;background:#4DA3FF"></span></div><div class="cn">橙焰 Ember · #F04D13</div><div class="cr">主强调色（参考 FlClash 默认主色）：启动按钮、激活指示、遥测上行曲线；暖夜底上唯一的高饱和信号。</div></div>
          <div class="credit"><div class="cn">墨夜 Ink Night · #0F0F10</div><div class="cr">深色主题底色（中性炭黑），卡片 #1B1B1C + 1px 发丝描边；语义色取同款系统色：绿 #34C759 / 黄 #FFCC00 / 蓝 #0A84FF / 红 #FF453A。</div></div>
          <div class="credit"><div class="cn">雪白 Snow · #F4F4F5</div><div class="cr">浅色主题中性浅灰底 + 纯白卡片；橙红仅作填充色（配白色文字），文字强调改用深橙红 #B93A0B。</div></div>
          <div class="credit"><div class="cn">字体与节奏</div><div class="cr">MiSans / Inter 界面字体，JetBrains Mono 数字与等宽信息；4px 基线，18px 卡片圆角。</div></div>
        </div>
      </div>

      <div class="card card-pad page-enter">
        <div class="card-head">
          <div class="card-title">${icon('sparkles', 16)}致谢 · 开源组件</div>
          <span class="card-hint">各组件遵循各自许可证 · 详见 NOTICE.txt</span>
        </div>
        <div class="credits-grid">
          ${CREDITS.map(([n, r]) => `<div class="credit"><div class="cn">${esc(n)}</div><div class="cr">${esc(r)}</div></div>`).join('')}
        </div>
      </div>

      <div class="card card-pad page-enter">
        <div class="card-head"><div class="card-title">${icon('link', 16)}社区与链接</div></div>
        <div class="about-links">
          ${LINKS.map(([label, ic, url]) => `<a class="link-tile" href="${url}" data-ext="${url}">${icon(ic, 16)}${esc(label)}<span class="arrow">${icon('external', 13)}</span></a>`).join('')}
        </div>
      </div>`;
  },

  mount(el) {
    el.querySelector('[data-act="wizard"]')?.addEventListener('click', () => window.__openWizard && window.__openWizard());
    el.querySelectorAll('[data-ext]').forEach((a) => a.addEventListener('click', (e) => {
      e.preventDefault();
      window.__bridge.openExternal(a.dataset.ext);
    }));
  },
};
